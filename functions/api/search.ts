import { signContactToken } from '../../shared/contacts';
import { runDirectOsmSearch } from '../../shared/direct-search';
import { planBuyerSearch } from '../../shared/search-plan';
import { reviewBuyers } from './buyer-review';
import { assessMatchingPages, groqPageReviewer, type ReviewBatch } from './page-assessment';
import {
  buildDirectQuery,
  buildRelatedQuery,
  classifyTavilyResults,
  EXCLUDED_DOMAINS,
} from '../../shared/matching';
import type {
  Prospect,
  SearchRequest,
  SearchResponse,
  SearchSourceMode,
  TavilyRawResult,
} from '../../shared/types';
import {
  buildBroadeningSuggestions,
  buildManualResearchLinks,
  validateSearchInput,
} from '../../shared/validation';

export interface Env {
  TAVILY_API_KEY?: string;
  GROQ_API_KEY?: string;
  GROQ_MODEL?: string;
  SERPER_API_KEY?: string;
  SEARXNG_URL?: string;
  SEARXNG_ACCESS_CLIENT_ID?: string;
  SEARXNG_ACCESS_CLIENT_SECRET?: string;
  CONTACT_TOKEN_SECRET?: string;
  SEARCH_PROVIDER?: string;
}

const RATE_WINDOW_MS = 60_000;
const RATE_MAX_REQUESTS = 8;
const CACHE_TTL_MS = 5 * 60_000;
const CACHE_MAX_ENTRIES = 100;

const ipHits = new Map<string, number[]>();
const searchCache = new Map<string, { expiresAt: number; payload: SearchResponse }>();

export function resetSearchGuardsForTests(): void {
  ipHits.clear();
  searchCache.clear();
}

function getClientIp(request: Request): string {
  return (
    request.headers.get('CF-Connecting-IP') ||
    request.headers.get('X-Forwarded-For')?.split(',')[0].trim() ||
    'local'
  );
}

function retryAfterForSearch(ip: string, now = Date.now()): number {
  const recent = (ipHits.get(ip) ?? []).filter((ts) => now - ts < RATE_WINDOW_MS);
  if (recent.length >= RATE_MAX_REQUESTS) {
    return Math.ceil((recent[0] + RATE_WINDOW_MS - now) / 1000);
  }
  if (ipHits.size >= 1000) {
    for (const [key, hits] of ipHits) {
      if (now - (hits.at(-1) ?? 0) >= RATE_WINDOW_MS) ipHits.delete(key);
    }
  }
  recent.push(now);
  ipHits.set(ip, recent);
  return 0;
}

function normalizeCacheKey(q: SearchRequest, mode: SearchSourceMode): string {
  return [
    mode,
    q.product.toLowerCase(),
    q.country.toLowerCase(),
    (q.location ?? '').toLowerCase(),
    q.buyerType ?? 'any',
    (q.relatedTerms ?? '').toLowerCase(),
    String(q.round ?? 0),
  ].join('||');
}

function jsonResponse(body: SearchResponse, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

export function getTokenSecret(env: Env): string {
  return env.CONTACT_TOKEN_SECRET?.trim() ?? '';
}

type ProviderCallResult =
  | { ok: true; results: TavilyRawResult[] }
  | { ok: false; httpStatus: number; retryAfterSec?: number; message: string };

async function callTavilySearch(
  query: string,
  apiKey: string,
  fetchFn: typeof fetch,
): Promise<ProviderCallResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);
  try {
    const res = await fetchFn('https://api.tavily.com/search', {
      method: 'POST',
      headers: {
        ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : { 'X-Tavily-Access-Mode': 'keyless' }),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        query,
        search_depth: 'basic',
        topic: 'general',
        max_results: 20,
        include_answer: false,
        include_raw_content: false,
        include_images: false,
        exclude_domains: EXCLUDED_DOMAINS,
      }),
      signal: controller.signal,
    });

    if (!res.ok) {
      const retryHeader = res.headers.get('Retry-After');
      const retryAfterSec = retryHeader ? Number.parseInt(retryHeader, 10) : undefined;
      let detail = `Search provider returned HTTP ${res.status}.`;
      try {
        const errBody = (await res.json()) as { detail?: string | { error?: string }; error?: string };
        if (typeof errBody.detail === 'string') detail = errBody.detail;
        else if (typeof errBody.detail?.error === 'string') detail = errBody.detail.error;
        else if (typeof errBody.error === 'string') detail = errBody.error;
      } catch {
        // Ignore non-JSON error bodies
      }
      return {
        ok: false,
        httpStatus: res.status,
        retryAfterSec: Number.isFinite(retryAfterSec) ? retryAfterSec : undefined,
        message: detail,
      };
    }

    const data = (await res.json()) as { results?: TavilyRawResult[] };
    return { ok: true, results: Array.isArray(data.results) ? data.results : [] };
  } catch (err) {
    const detail = err instanceof Error ? err.message : 'Network error';
    return { ok: false, httpStatus: 502, message: `Search request failed: ${detail}` };
  } finally {
    clearTimeout(timer);
  }
}

async function callSearxngSearch(
  query: string,
  baseUrl: string,
  page: number,
  headers: Headers,
  fetchFn: typeof fetch,
): Promise<ProviderCallResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);
  try {
    const endpoint = new URL(baseUrl);
    if (!endpoint.pathname.replace(/\/+$/, '').endsWith('/search')) {
      endpoint.pathname = `${endpoint.pathname.replace(/\/+$/, '')}/search`;
    } else {
      endpoint.pathname = endpoint.pathname.replace(/\/+$/, '');
    }
    endpoint.search = new URLSearchParams({ q: query, format: 'json', pageno: String(page) }).toString();
    const res = await fetchFn(endpoint.toString(), {
      headers,
      redirect: 'manual',
      signal: controller.signal,
    });
    if (!res.ok) {
      const retryAfter = res.headers.get('Retry-After');
      const retryAfterSec = retryAfter && /^\d+$/.test(retryAfter) ? Number(retryAfter) : undefined;
      const message = res.status === 403
        ? 'SearXNG denied JSON search. Enable json in search.formats and check the instance or Cloudflare Access policy.'
        : res.status === 401
          ? 'SearXNG requires authentication. Check the server-side Cloudflare Access bindings.'
        : res.status >= 300 && res.status < 400
          ? 'SearXNG redirected the search request. Configure SEARXNG_URL with the final endpoint.'
          : `SearXNG returned HTTP ${res.status}.`;
      return { ok: false, httpStatus: res.status, retryAfterSec, message };
    }
    const data = (await res.json()) as {
      results?: unknown[];
      unresponsive_engines?: Array<[string, string]>;
    };
    if (!Array.isArray(data.results)) {
      return { ok: false, httpStatus: 502, message: 'SearXNG did not return a JSON results array. Check the configured endpoint.' };
    }
    const results = data.results.slice(0, 20).flatMap((entry): TavilyRawResult[] => {
      if (!entry || typeof entry !== 'object') return [];
      const item = entry as Record<string, unknown>;
      return typeof item.url === 'string' ? [{
        url: item.url,
        title: typeof item.title === 'string' ? item.title.slice(0, 300) : '',
        content: typeof item.content === 'string' ? item.content.slice(0, 1500) : '',
      }] : [];
    });
    if (!results.length && data.unresponsive_engines?.length) {
      return { ok: false, httpStatus: 502, message: 'SearXNG returned no pages and reported unavailable search engines.' };
    }
    return { ok: true, results };
  } catch (err) {
    return { ok: false, httpStatus: 502, message: err instanceof SyntaxError
      ? 'SearXNG returned an invalid JSON response. Check search.formats and the endpoint URL.'
      : 'Could not reach the SearXNG JSON endpoint. Check that it is running and reachable from this deployment.' };
  } finally {
    clearTimeout(timer);
  }
}

async function callSerperSearch(
  query: string,
  apiKey: string,
  fetchFn: typeof fetch,
): Promise<ProviderCallResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);
  try {
    const res = await fetchFn('https://google.serper.dev/search', {
      method: 'POST',
      headers: {
        'X-API-KEY': apiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ q: query, num: 10 }),
      signal: controller.signal,
    });
    if (!res.ok) {
      return { ok: false, httpStatus: res.status, message: `Serper returned HTTP ${res.status}.` };
    }
    const data = (await res.json()) as {
      organic?: Array<{ title?: string; link?: string; snippet?: string }>;
    };
    const results: TavilyRawResult[] = Array.isArray(data.organic)
      ? data.organic.map((r) => ({ title: r.title, url: r.link, content: r.snippet }))
      : [];
    return { ok: true, results };
  } catch (err) {
    const detail = err instanceof Error ? err.message : 'Network error';
    return { ok: false, httpStatus: 502, message: `Serper request failed: ${detail}` };
  } finally {
    clearTimeout(timer);
  }
}

async function attachContactTokens(prospects: Prospect[], secret: string): Promise<Prospect[]> {
  if (!secret) return prospects;
  return Promise.all(
    prospects.map(async (p) => {
      const contactToken = await signContactToken(
        { websiteUrl: p.websiteUrl, sourceUrls: p.sourceUrls },
        secret,
      );
      return { ...p, contactToken };
    }),
  );
}

function selectProvider(env: Env): SearchSourceMode {
  const forced = (env.SEARCH_PROVIDER ?? '').trim().toLowerCase();
  if (forced === 'direct' || forced === 'direct_osm') return 'direct_osm';
  if (forced === 'tavily') return 'tavily';
  if (forced === 'tavily_keyless') return 'tavily_keyless';
  if (forced === 'searxng') return 'searxng';
  if (forced === 'serper') return 'serper';

  return 'searxng';
}

const SOURCE_LABELS: Record<SearchSourceMode, string> = {
  direct_osm: 'OpenStreetMap + live site check (no API key)',
  searxng: 'SearXNG web search (no API key)',
  serper: 'Serper web search',
  tavily: 'Tavily web search',
  tavily_keyless: 'Tavily keyless web search',
};

export async function handleSearchRequest(
  request: Request,
  env: Env,
  fetchFn: typeof fetch = fetch,
  fixtureReviewer?: ReviewBatch,
): Promise<Response> {
  const checkedAt = new Date().toISOString();

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return jsonResponse(
      {
        status: 'invalid_request',
        checkedAt,
        query: { product: '', country: '' },
        directMatches: [],
        relatedProspects: [],
        warnings: [],
        suggestions: [],
        message: 'Invalid JSON request body.',
        manualLinks: [],
      },
      400,
    );
  }

  const validated = validateSearchInput(rawBody);
  if (!validated.ok) {
    return jsonResponse(
      {
        status: 'invalid_request',
        checkedAt,
        query: { product: '', country: '' },
        directMatches: [],
        relatedProspects: [],
        warnings: [],
        suggestions: [],
        message: validated.error,
        manualLinks: [],
      },
      400,
    );
  }

  const query = validated.value;
  const manualLinks = buildManualResearchLinks(query);
  const mode = selectProvider(env);
  const sourceLabel = SOURCE_LABELS[mode];

  // Explicit forced provider missing its config -> return clear missing_key response
  if (mode === 'tavily' && !(env.TAVILY_API_KEY ?? '').trim()) {
    return jsonResponse(
      {
        status: 'missing_key',
        sourceMode: mode,
        sourceLabel,
        checkedAt,
        query,
        directMatches: [],
        relatedProspects: [],
        warnings: [],
        suggestions: [],
        message:
          'Tavily mode is explicitly selected, but TAVILY_API_KEY is not configured. Add the key or unset SEARCH_PROVIDER to use zero-key direct discovery.',
        manualLinks,
      },
      503,
    );
  }

  if (mode === 'serper' && !(env.SERPER_API_KEY ?? '').trim()) {
    return jsonResponse(
      {
        status: 'missing_key',
        sourceMode: mode,
        sourceLabel,
        checkedAt,
        query,
        directMatches: [],
        relatedProspects: [],
        warnings: [],
        suggestions: [],
        message: 'Serper mode is selected, but SERPER_API_KEY is missing.',
        manualLinks,
      },
      503,
    );
  }

  const searxEndpoint = env.SEARXNG_URL?.trim();
  const searchHeaders = new Headers({ Accept: 'application/json' });
  let searxConfigured = false;
  let searxConfigMessage = 'Configure SEARXNG_URL with your own HTTP or HTTPS SearXNG JSON endpoint. Use a base URL or /search URL without credentials or query parameters.';
  if (mode === 'searxng' && searxEndpoint) {
    try {
      const url = new URL(searxEndpoint);
      searxConfigured = ['http:', 'https:'].includes(url.protocol) && !url.username &&
        !url.password && !url.search && !url.hash;
      const accessId = env.SEARXNG_ACCESS_CLIENT_ID?.trim();
      const accessSecret = env.SEARXNG_ACCESS_CLIENT_SECRET?.trim();
      if (searxConfigured && (accessId || accessSecret)) {
        if (!accessId || !accessSecret || url.protocol !== 'https:') {
          searxConfigured = false;
          searxConfigMessage = 'Cloudflare Access for SearXNG requires both server-side bindings and an HTTPS endpoint.';
        } else {
          searchHeaders.set('CF-Access-Client-Id', accessId);
          searchHeaders.set('CF-Access-Client-Secret', accessSecret);
        }
      }
    } catch {
      // The configuration error below is shown without exposing the endpoint.
      searxConfigured = false;
    }
  }
  if (mode === 'searxng' && !searxConfigured) {
    return jsonResponse(
      {
        status: 'source_not_configured',
        sourceMode: mode,
        sourceLabel,
        checkedAt,
        query,
        directMatches: [],
        relatedProspects: [],
        warnings: [],
        suggestions: [],
        message: searxConfigMessage,
        manualLinks,
      },
      503,
    );
  }

  const cacheKey = normalizeCacheKey(query, mode);
  const cached = searchCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return jsonResponse(cached.payload, 200);
  }

  const retryAfter = retryAfterForSearch(getClientIp(request));
  if (retryAfter) {
    return jsonResponse(
      {
        status: 'rate_limited',
        sourceMode: mode,
        sourceLabel,
        checkedAt,
        query,
        directMatches: [],
        relatedProspects: [],
        warnings: [],
        suggestions: [],
        retryAfterSec: retryAfter,
        message: 'Please wait before starting another search.',
        manualLinks,
      },
      429,
    );
  }

  const tokenSecret = getTokenSecret(env);

  async function searchLocalBusinesses(fallbackWarning?: string): Promise<Response | undefined> {
    try {
      const osmResult = await runDirectOsmSearch(query, fetchFn, checkedAt);
      const [directMatches, relatedProspects] = await Promise.all([
        attachContactTokens(osmResult.directMatches, tokenSecret),
        attachContactTokens(osmResult.relatedProspects, tokenSecret),
      ]);
      const isEmpty = directMatches.length === 0 && relatedProspects.length === 0;
      const payload: SearchResponse = {
        status: isEmpty ? 'empty' : 'ok',
        sourceMode: 'direct_osm',
        sourceLabel: SOURCE_LABELS.direct_osm,
        checkedAt,
        query,
        directMatches,
        relatedProspects,
        warnings: fallbackWarning ? [fallbackWarning, ...osmResult.warnings] : osmResult.warnings,
        suggestions: isEmpty ? buildBroadeningSuggestions(query) : [],
        manualLinks,
      };
      if (searchCache.size >= CACHE_MAX_ENTRIES) {
        const oldest = searchCache.keys().next().value;
        if (oldest) searchCache.delete(oldest);
      }
      if (fallbackWarning && isEmpty) return undefined;
      searchCache.set(cacheKey, { expiresAt: Date.now() + (fallbackWarning ? 30_000 : CACHE_TTL_MS), payload });
      return jsonResponse(payload, 200);
    } catch (err) {
      if (fallbackWarning) return undefined;
      const detail = err instanceof Error ? err.message : 'OpenStreetMap request failed';
      return jsonResponse(
        {
          status: 'upstream_error',
          sourceMode: mode,
          sourceLabel,
          checkedAt,
          query,
          directMatches: [],
          relatedProspects: [],
          warnings: [],
          suggestions: [],
          message: `Direct OpenStreetMap lookup failed (${detail}). Retry shortly or use the manual search links below.`,
          manualLinks,
        },
        502,
      );
    }
  }
  if (mode === 'direct_osm') return (await searchLocalBusinesses())!;

  // Full web search providers (SearXNG / Serper / Tavily)
  const runOne = (q: string) => {
    if (mode === 'searxng') return callSearxngSearch(q, searxEndpoint!, (query.round ?? 0) + 1, searchHeaders, fetchFn);
    if (mode === 'serper') return callSerperSearch(q, env.SERPER_API_KEY!.trim(), fetchFn);
    return callTavilySearch(q, mode === 'tavily' ? env.TAVILY_API_KEY!.trim() : '', fetchFn);
  };

  const isTavily = mode === 'tavily' || mode === 'tavily_keyless';
  const jobs = isTavily || mode === 'searxng'
    ? planBuyerSearch(mode === 'searxng' ? { ...query, round: 0 } : query) : [
    { text: buildDirectQuery(query), related: false },
    { text: buildRelatedQuery(query), related: true },
  ];
  const calls = await Promise.all(jobs.map(async (job) => ({
    ...job, result: await runOne(job.text),
  })));
  const failed = calls.flatMap(({ result }) => result.ok ? [] : [result]);
  const warnings: string[] = [];
  let keylessFallback = false;
  if (mode === 'tavily' && failed.length === calls.length &&
      failed.every(({ httpStatus }) => [429, 432, 433].includes(httpStatus))) {
    const result = await callTavilySearch(jobs[0].text, '', fetchFn);
    if (result.ok) {
      calls[0].result = result;
      keylessFallback = true;
      warnings.push('Account search was limited. Showing a smaller batch from keyless Tavily.');
    }
  }

  if (calls.every(({ result }) => !result.ok)) {
    if (isTavily && query.location && !query.round) {
      const fallback = await searchLocalBusinesses(
        'Tavily is unavailable. Showing local businesses with relevant website evidence.',
      );
      if (fallback) return fallback;
    }
    const failedSource = mode === 'searxng'
      ? failed.find((failure) => failure.httpStatus === 403)?.message ?? failed[0]?.message
      : query.location && !query.round && isTavily
      ? 'Tavily and OpenStreetMap returned no results for this search. Use the manual research links to check this market.'
      : 'Live web search is unavailable. Use the manual research links or try a specific city.';
    const statuses = failed.map(({ httpStatus }) => httpStatus);
    if (statuses.includes(432) || statuses.includes(433)) {
      return jsonResponse(
        {
          status: 'quota_exhausted',
          sourceMode: mode,
          sourceLabel,
          checkedAt,
          query,
          directMatches: [],
          relatedProspects: [],
          warnings: [],
          suggestions: [],
          message: failedSource,
          manualLinks,
        },
        429,
      );
    }
    if (statuses.includes(429)) {
      return jsonResponse(
        {
          status: 'rate_limited',
          sourceMode: mode,
          sourceLabel,
          checkedAt,
          query,
          directMatches: [],
          relatedProspects: [],
          warnings: [],
          suggestions: [],
          retryAfterSec: failed.find((failure) => failure.retryAfterSec)?.retryAfterSec ?? 30,
          message: mode === 'searxng' ? 'Your SearXNG instance is rate-limiting searches. Try again later.' : failedSource,
          manualLinks,
        },
        429,
      );
    }
    if (mode !== 'searxng' && (statuses.includes(401) || statuses.includes(403))) {
      return jsonResponse(
        {
          status: 'invalid_key',
          sourceMode: mode,
          sourceLabel,
          checkedAt,
          query,
          directMatches: [],
          relatedProspects: [],
          warnings: [],
          suggestions: [],
          message: 'The configured search API key was rejected by the provider. Verify server secrets.',
          manualLinks,
        },
        503,
      );
    }
    return jsonResponse(
      {
        status: 'upstream_error',
        sourceMode: mode,
        sourceLabel,
        checkedAt,
        query,
        directMatches: [],
        relatedProspects: [],
        warnings: [],
        suggestions: [],
        message: failedSource,
        manualLinks,
      },
      502,
    );
  }

  const missingCount = calls.filter(({ result }) => !result.ok).length;
  if (missingCount) {
    warnings.push(`${missingCount} of ${calls.length} searches were unavailable. Results cover the completed searches.`);
    if (mode === 'searxng') for (const message of new Set(failed.map(({ message }) => message))) warnings.push(message);
  }
  const collect = (related: boolean) => calls.flatMap((job) =>
    job.related === related && job.result.ok ? job.result.results : [],
  );
  const directRaw = collect(false);
  const relatedRaw = collect(true);
  const pages = [...directRaw, ...relatedRaw];

  const classified = classifyTavilyResults({
    directRaw,
    relatedRaw,
    product: query.product,
    country: query.country,
    location: query.location,
    buyerType: query.buyerType,
    relatedTerms: query.relatedTerms,
    checkedAt,
  });
  if (isTavily && query.location && !query.round &&
      classified.directMatches.length === 0 && classified.relatedProspects.length === 0) {
    const fallback = await searchLocalBusinesses(
      'Tavily found no supported matches. Showing local businesses with relevant website evidence.',
    );
    if (fallback) return fallback;
  }
  const prospects = [...classified.directMatches, ...classified.relatedProspects];
  const model = env.GROQ_MODEL?.trim() || 'openai/gpt-oss-20b';
  const review = mode === 'searxng'
    ? { prospects: await assessMatchingPages(
        prospects, pages, query,
        fixtureReviewer ?? (env.GROQ_API_KEY?.trim()
          ? groqPageReviewer(model, `Bearer ${env.GROQ_API_KEY.trim()}`, fetchFn)
          : undefined),
        classified.sourceFits,
      ) }
    : await reviewBuyers(
    prospects,
    pages,
    query,
    env.GROQ_API_KEY?.trim() ?? '',
    model,
    fetchFn,
    isTavily ? (mode === 'tavily' && !keylessFallback ? env.TAVILY_API_KEY!.trim() : '') : undefined,
  );
  if (review.warning) warnings.push(review.warning);

  const [directMatches, relatedProspects] = await Promise.all([
    attachContactTokens(review.prospects.filter((item) => item.matchKind === 'direct'), tokenSecret),
    attachContactTokens(review.prospects.filter((item) => item.matchKind === 'related'), tokenSecret),
  ]);

  const isEmpty = directMatches.length === 0 && relatedProspects.length === 0;
  const payload: SearchResponse = {
    status: isEmpty ? 'empty' : 'ok',
    sourceMode: keylessFallback ? 'tavily_keyless' : mode,
    sourceLabel: keylessFallback ? SOURCE_LABELS.tavily_keyless : sourceLabel,
    checkedAt,
    query,
    directMatches,
    relatedProspects,
    warnings,
    pagesFound: new Set(pages.flatMap((page) => page.url ? [page.url] : [])).size,
    canSearchMore: (isTavily || (mode === 'searxng' && pages.length > 0)) &&
      (query.round ?? 0) < 2 && !keylessFallback,
    suggestions: isEmpty ? buildBroadeningSuggestions(query) : [],
    manualLinks,
  };

  if (searchCache.size >= CACHE_MAX_ENTRIES) {
    const oldest = searchCache.keys().next().value;
    if (oldest) searchCache.delete(oldest);
  }
  searchCache.set(cacheKey, { expiresAt: Date.now() + CACHE_TTL_MS, payload });

  return jsonResponse(payload, 200);
}

export const onRequestPost: PagesFunction<Env> = async (context) => {
  return handleSearchRequest(context.request, context.env);
};
