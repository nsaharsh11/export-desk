import {
  checkEmailSyntax,
  checkMailDomain,
  CONTACT_VERIFICATION_DISCLAIMER,
  extractEmailsFromText,
  extractPhonesFromText,
  verifyContactToken,
} from '../../shared/contacts';
import { normalizeWebsiteHost } from '../../shared/dedupe';
import { extractFromHtml, fetchPublicHtml } from '../../shared/html-extract';
import type {
  ContactCheckResponse,
  EmailContact,
  PhoneContact,
} from '../../shared/types';
import { isSafePublicHttpUrl } from '../../shared/validation';
import { getTokenSecret, type Env } from './search';

const RATE_WINDOW_MS = 60_000;
const RATE_MAX_REQUESTS = 12;
const CACHE_TTL_MS = 10 * 60_000;
const MAX_EMAILS_TO_CHECK = 5;

const ipHits = new Map<string, number[]>();
const contactCache = new Map<string, { expiresAt: number; payload: ContactCheckResponse }>();

export function resetContactsGuardsForTests(): void {
  ipHits.clear();
  contactCache.clear();
}

function getClientIp(request: Request): string {
  return (
    request.headers.get('CF-Connecting-IP') ||
    request.headers.get('X-Forwarded-For')?.split(',')[0].trim() ||
    'local'
  );
}

function isRateLimited(ip: string, now = Date.now()): boolean {
  const recent = (ipHits.get(ip) ?? []).filter((ts) => now - ts < RATE_WINDOW_MS);
  if (recent.length >= RATE_MAX_REQUESTS) {
    ipHits.set(ip, recent);
    return true;
  }
  recent.push(now);
  ipHits.set(ip, recent);
  return false;
}

function jsonResponse(body: ContactCheckResponse, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

function buildCandidateUrls(websiteUrl: string, sourceUrls: string[]): string[] {
  const parsed = new URL(websiteUrl);
  const candidates: string[] = [];
  const pushUnique = (u: string) => {
    if (candidates.length >= 3) return;
    if (!isSafePublicHttpUrl(u)) return;
    try {
      const p = new URL(u);
      if (p.origin !== parsed.origin) return;
    } catch {
      return;
    }
    if (!candidates.includes(u)) candidates.push(u);
  };

  pushUnique(`${parsed.origin}/contact`);
  for (const src of sourceUrls) pushUnique(src);
  pushUnique(`${parsed.origin}/`);
  return candidates;
}

async function tryTavilyExtractFallback(
  urls: string[],
  apiKey: string,
  fetchFn: typeof fetch,
): Promise<Array<{ url: string; rawContent: string }>> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);
  try {
    const res = await fetchFn('https://api.tavily.com/extract', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        urls,
        extract_depth: 'basic',
        format: 'markdown',
        include_images: false,
      }),
      signal: controller.signal,
    });
    if (!res.ok) return [];
    const data = (await res.json()) as {
      results?: Array<{ url?: string; raw_content?: string }>;
    };
    return (data.results ?? []).map((item) => ({
      url: item.url ?? urls[0],
      rawContent: item.raw_content ?? '',
    }));
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

export async function handleContactsRequest(
  request: Request,
  env: Env,
  fetchFn: typeof fetch = fetch,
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
        websiteUrl: '',
        emails: [],
        phones: [],
        disclaimer: CONTACT_VERIFICATION_DISCLAIMER,
        message: 'Invalid JSON request body.',
      },
      400,
    );
  }

  const body = (rawBody ?? {}) as Record<string, unknown>;
  const websiteUrl = typeof body.websiteUrl === 'string' ? body.websiteUrl.trim() : '';
  const contactToken = typeof body.contactToken === 'string' ? body.contactToken.trim() : '';
  const sourceUrls = Array.isArray(body.sourceUrls)
    ? body.sourceUrls.filter((u): u is string => typeof u === 'string').map((u) => u.trim())
    : [];

  if (!websiteUrl || !isSafePublicHttpUrl(websiteUrl) || sourceUrls.length === 0) {
    return jsonResponse(
      {
        status: 'invalid_request',
        checkedAt,
        websiteUrl,
        emails: [],
        phones: [],
        disclaimer: CONTACT_VERIFICATION_DISCLAIMER,
        message: 'Provide a valid public website URL and source URL list.',
      },
      400,
    );
  }

  if (sourceUrls.some((u) => !isSafePublicHttpUrl(u))) {
    return jsonResponse(
      {
        status: 'invalid_request',
        checkedAt,
        websiteUrl,
        emails: [],
        phones: [],
        disclaimer: CONTACT_VERIFICATION_DISCLAIMER,
        message: 'All source URLs must be safe public HTTP/HTTPS addresses.',
      },
      400,
    );
  }

  const tokenSecret = getTokenSecret(env);
  const authorized = Boolean(tokenSecret) && await verifyContactToken(
    contactToken,
    { websiteUrl, sourceUrls },
    tokenSecret,
  );
  if (!authorized) {
    return jsonResponse(
      {
        status: 'unauthorized_target',
        checkedAt,
        websiteUrl,
        emails: [],
        phones: [],
        disclaimer: CONTACT_VERIFICATION_DISCLAIMER,
        message: 'Contact checks are restricted to validated search results.',
      },
      403,
    );
  }

  const host = normalizeWebsiteHost(websiteUrl);
  const cached = contactCache.get(host);
  if (cached && cached.expiresAt > Date.now()) {
    return jsonResponse(cached.payload, 200);
  }

  if (isRateLimited(getClientIp(request))) {
    return jsonResponse(
      {
        status: 'rate_limited',
        checkedAt,
        websiteUrl,
        emails: [],
        phones: [],
        retryAfterSec: 60,
        disclaimer: CONTACT_VERIFICATION_DISCLAIMER,
        message: 'Too many contact checks in a short window. Please wait a minute before retrying.',
      },
      429,
    );
  }

  // Primary zero-key path: fetch up to 3 same-origin public pages directly
  const candidates = buildCandidateUrls(websiteUrl, sourceUrls);
  const emailSources = new Map<string, string>();
  const phoneMap = new Map<string, PhoneContact>();
  let contactPageUrl: string | undefined;

  const recordExtracted = (pageUrl: string, emailsFound: string[], phonesFound: string[]) => {
    for (const email of emailsFound) {
      if (!emailSources.has(email) && emailSources.size < MAX_EMAILS_TO_CHECK) {
        emailSources.set(email, pageUrl);
      }
    }
    for (const phone of phonesFound) {
      const key = phone.replace(/\D+/g, '');
      if (key && !phoneMap.has(key) && phoneMap.size < 5) {
        phoneMap.set(key, { phone, sourceUrl: pageUrl });
      }
    }
  };

  const fetchedPages = await Promise.all(
    candidates.map(async (u) => ({ requestedUrl: u, page: await fetchPublicHtml(u, fetchFn, 5000) })),
  );

  for (const entry of fetchedPages) {
    if (!entry.page) continue;
    const parsed = extractFromHtml(entry.page.html, entry.page.finalUrl);
    if (!contactPageUrl && parsed.contactPageUrl) {
      contactPageUrl = parsed.contactPageUrl;
    }
    recordExtracted(entry.page.finalUrl, parsed.emails, parsed.phones);
  }

  // Follow one discovered contact/about link if no emails were found yet
  if (
    emailSources.size === 0 &&
    contactPageUrl &&
    !candidates.includes(contactPageUrl) &&
    isSafePublicHttpUrl(contactPageUrl)
  ) {
    const extra = await fetchPublicHtml(contactPageUrl, fetchFn, 5000);
    if (extra) {
      const parsed = extractFromHtml(extra.html, extra.finalUrl);
      recordExtracted(extra.finalUrl, parsed.emails, parsed.phones);
    }
  }

  // Optional Tavily Extract fallback only if direct fetch found nothing AND a Tavily key is configured
  const tavilyKey = (env.TAVILY_API_KEY ?? '').trim();
  if (emailSources.size === 0 && phoneMap.size === 0 && tavilyKey) {
    const fallbackItems = await tryTavilyExtractFallback(candidates, tavilyKey, fetchFn);
    for (const item of fallbackItems) {
      recordExtracted(
        item.url,
        extractEmailsFromText(item.rawContent),
        extractPhonesFromText(item.rawContent),
      );
    }
  }

  // Run separate email syntax + DNS MX/A checks via Cloudflare DoH
  const emails: EmailContact[] = await Promise.all(
    Array.from(emailSources.entries()).map(async ([email, srcUrl]) => {
      const syntax = checkEmailSyntax(email);
      const domain = email.slice(email.lastIndexOf('@') + 1);
      const dns =
        syntax.syntaxStatus === 'valid'
          ? await checkMailDomain(domain, fetchFn)
          : { status: 'not_checked' as const, detail: 'Skipped because email format is invalid.' };
      return {
        email,
        sourceUrl: srcUrl,
        syntaxStatus: syntax.syntaxStatus,
        syntaxLabel: syntax.syntaxLabel,
        domainStatus: dns.status,
        domainDetail: dns.detail,
      };
    }),
  );

  const phones = Array.from(phoneMap.values());
  const payload: ContactCheckResponse = {
    status: emails.length > 0 || phones.length > 0 ? 'ok' : 'no_public_contacts',
    checkedAt,
    websiteUrl,
    emails,
    phones,
    ...(contactPageUrl ? { contactPageUrl } : {}),
    disclaimer: CONTACT_VERIFICATION_DISCLAIMER,
    message:
      emails.length === 0 && phones.length === 0
        ? 'No public email or phone was found on the checked pages. Visit the company website directly to confirm contact options.'
        : undefined,
  };

  contactCache.set(host, { expiresAt: Date.now() + CACHE_TTL_MS, payload });
  return jsonResponse(payload, 200);
}

export const onRequestPost: PagesFunction<Env> = async (context) => {
  return handleContactsRequest(context.request, context.env);
};
