import { extractEmailsFromText, extractPhonesFromText, checkEmailSyntax } from './contacts';
import { getBuyerDedupeKey, mergeProspectFields, normalizeWebsiteHost } from './dedupe';
import type {
  BuyerTypeFilter,
  LocationStatus,
  MatchKind,
  Prospect,
  SearchRequest,
  TavilyRawResult,
} from './types';
import { isSafePublicHttpUrl } from './validation';

export const EXCLUDED_DOMAINS = [
  'amazon.com',
  'amazon.co.uk',
  'amazon.de',
  'amazon.in',
  'ebay.com',
  'etsy.com',
  'alibaba.com',
  'aliexpress.com',
  'indiamart.com',
  'tradeindia.com',
  'yelp.com',
  'tripadvisor.com',
  'facebook.com',
  'instagram.com',
  'linkedin.com',
  'youtube.com',
  'tiktok.com',
  'pinterest.com',
  'reddit.com',
  'quora.com',
  'wikipedia.org',
  'x.com',
  'twitter.com',
  'walmart.com',
  'target.com',
  'wayfair.com',
  'yellowpages.com',
  'glassdoor.com',
];

const DIRECT_URL_SIGNALS = [
  '/shop',
  '/store',
  '/product',
  '/products',
  '/collection',
  '/collections',
  '/wholesale',
  '/catalog',
  '/catalogue',
  '/buy',
  '/dealer',
  '/distributor',
  '/importer',
  '/merchandise',
];

const DIRECT_TEXT_RE =
  /\b(retailer|retail\s+store|shop\s+our|wholesaler|wholesale|importer|distributor|stockist|dealer|for\s+sale|buy\s+|showroom|supplier|catalog(?:ue)?|order\s+online|merchant|stocks|stocking|carries|carrying|carry\s+|sell(?:s|ing)?|grosshandel|großhandel|einzelhandel|importeur)\b/i;

const SERVICE_OR_RELATED_RE =
  /\b(sound\s+therapy|sound\s+bath|wellness\s+studio|yoga\s+studio|meditation|spa|clinic|massage|session|sessions|classes|retreat|practitioner|healing|bookshop|bookstore|cafe|café|hotel|restaurant|studio|workshop|workshops|center|centre|salon|gym|gallery|academy|school|hospital|event|events|boutique)\b/i;

const EDITORIAL_URL_RE = /(\/wiki\/|\/encyclopedia\/|\/dictionary\/|\/definition\/|\/articles?\/history)/i;
const EDITORIAL_TITLE_RE = /\b(wikipedia|dictionary|history\s+of|what\s+is\s+a|how\s+to\s+make)\b/i;

const STOP_WORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'from',
  'in',
  'of',
  'to',
  'by',
  'or',
  'a',
  'an',
  'on',
  'at',
]);

const COUNTRY_ALIASES: Record<string, { terms: string[]; tlds: string[] }> = {
  'united states': { terms: ['united states', 'usa', 'u.s.', 'america', 'tx', 'texas', 'ca', 'california', 'ny', 'new york', 'fl', 'florida', 'il', 'illinois', 'co', 'colorado', 'wa', 'washington', 'ga', 'georgia', 'oh', 'ohio'], tlds: ['.us'] },
  usa: { terms: ['united states', 'usa', 'u.s.', 'america'], tlds: ['.us'] },
  us: { terms: ['united states', 'usa', 'u.s.', 'america'], tlds: ['.us'] },
  'united kingdom': { terms: ['united kingdom', 'uk', 'u.k.', 'britain', 'england', 'scotland', 'wales', 'london', 'manchester'], tlds: ['.uk'] },
  uk: { terms: ['united kingdom', 'uk', 'u.k.', 'britain', 'england', 'london'], tlds: ['.uk'] },
  germany: { terms: ['germany', 'deutschland', 'berlin', 'munich', 'hamburg', 'frankfurt', 'cologne', 'gmbh'], tlds: ['.de'] },
  france: { terms: ['france', 'paris', 'lyon', 'marseille', 'sarl', 'sas'], tlds: ['.fr'] },
  canada: { terms: ['canada', 'toronto', 'vancouver', 'montreal', 'calgary', 'ontario', 'bc'], tlds: ['.ca'] },
  australia: { terms: ['australia', 'sydney', 'melbourne', 'brisbane', 'perth', 'pty ltd'], tlds: ['.au'] },
  uae: { terms: ['uae', 'united arab emirates', 'dubai', 'abu dhabi', 'sharjah'], tlds: ['.ae'] },
  'united arab emirates': { terms: ['uae', 'united arab emirates', 'dubai', 'abu dhabi', 'sharjah'], tlds: ['.ae'] },
  netherlands: { terms: ['netherlands', 'holland', 'amsterdam', 'rotterdam', 'b.v.'], tlds: ['.nl'] },
  singapore: { terms: ['singapore', 'pte ltd'], tlds: ['.sg'] },
  japan: { terms: ['japan', 'tokyo', 'osaka', 'kyoto'], tlds: ['.jp'] },
  spain: { terms: ['spain', 'españa', 'madrid', 'barcelona'], tlds: ['.es'] },
  italy: { terms: ['italy', 'italia', 'milan', 'rome', 'florence'], tlds: ['.it'] },
};

function buyerTypeQueryPhrase(buyerType?: BuyerTypeFilter): string {
  switch (buyerType) {
    case 'retailer':
      return 'retailer shop store stockist';
    case 'wholesaler_importer':
      return 'wholesaler importer wholesale';
    case 'distributor':
      return 'distributor supplier dealer';
    default:
      return 'retailer OR wholesaler OR importer OR distributor store';
  }
}

export function buildDirectQuery(query: SearchRequest): string {
  const place = [query.location, query.country].filter(Boolean).join(' ');
  const terms = buyerTypeQueryPhrase(query.buyerType);
  return `"${query.product}" (${terms}) ${place}`.trim();
}

export function buildRelatedQuery(query: SearchRequest): string {
  const place = [query.location, query.country].filter(Boolean).join(' ');
  if (query.relatedTerms && query.relatedTerms.trim()) {
    return `${query.relatedTerms.trim()} "${query.product}" OR business ${place}`.trim();
  }
  return `"${query.product}" studio OR wellness OR boutique OR hospitality OR business ${place}`.trim();
}

function isExcludedHost(host: string): boolean {
  return EXCLUDED_DOMAINS.some((domain) => host === domain || host.endsWith(`.${domain}`));
}

function extractProductTokens(product: string): string[] {
  return product
    .toLowerCase()
    .replace(/[^a-z0-9\s]+/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !STOP_WORDS.has(w))
    .map((w) => (w.length > 4 && w.endsWith('s') ? w.slice(0, -1) : w));
}

function hasExplicitProductEvidence(haystackLower: string, product: string): boolean {
  const phrase = product.toLowerCase().trim();
  if (phrase && haystackLower.includes(phrase)) return true;
  const tokens = extractProductTokens(product);
  if (tokens.length === 0) return false;
  return tokens.every((tok) => haystackLower.includes(tok));
}

function inferCompanyName(title: string, host: string): string {
  const cleaned = (title || '').replace(/\s+/g, ' ').trim();
  if (cleaned) {
    const split = cleaned.split(/\s+[|—–-]\s+/)[0].trim();
    if (split.length >= 2 && split.length <= 80) return split;
    if (cleaned.length <= 80) return cleaned;
  }
  const stem = host.split('.')[0] || host;
  return stem.charAt(0).toUpperCase() + stem.slice(1);
}

function inferBuyerTypeLabel(haystack: string, urlPath: string, matchKind: MatchKind): string {
  const text = `${haystack} ${urlPath}`.toLowerCase();
  if (matchKind === 'direct') {
    if (/\b(importer|importeur)\b/.test(text)) return 'Importer';
    if (/\b(wholesaler|wholesale|grosshandel|großhandel)\b/.test(text)) return 'Wholesaler';
    if (/\b(distributor|supplier|dealer)\b/.test(text)) return 'Distributor';
    return 'Retailer / Store';
  }
  if (/\b(sound\s+therapy|sound\s+bath|wellness|healing)\b/.test(text)) return 'Wellness / Therapy Studio';
  if (/\b(yoga|meditation|retreat)\b/.test(text)) return 'Yoga / Meditation Studio';
  if (/\b(bookshop|bookstore)\b/.test(text)) return 'Bookshop / Related Retail';
  if (/\b(spa|salon|massage|clinic)\b/.test(text)) return 'Spa / Service Provider';
  if (/\b(hotel|restaurant|cafe|café|hospitality)\b/.test(text)) return 'Hospitality / Venue';
  return 'Related Business';
}

function checkLocationEvidence(
  haystackLower: string,
  host: string,
  country: string,
  requestedLocation?: string,
): { status: LocationStatus; locationText: string; note: string } {
  const countryLower = country.toLowerCase().trim();
  const alias = COUNTRY_ALIASES[countryLower];
  const countryMatched =
    haystackLower.includes(countryLower) ||
    Boolean(alias && alias.terms.some((t) => new RegExp(`\\b${t.replace(/\./g, '\\.')}\\b`, 'i').test(haystackLower))) ||
    Boolean(alias && alias.tlds.some((tld) => host.endsWith(tld)));

  if (requestedLocation && requestedLocation.trim()) {
    const target = requestedLocation.split(',')[0].trim().toLowerCase();
    const escaped = target.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const cityMatched = Boolean(target) && new RegExp(`\\b${escaped}\\b`, 'i').test(haystackLower);

    if (cityMatched) {
      return {
        status: 'confirmed',
        locationText: `${requestedLocation.trim()}, ${country}`,
        note: `"${requestedLocation.trim()}" appears on the retrieved source page.`,
      };
    }
    return {
      status: 'uncertain',
      locationText: countryMatched ? `${country} (city unverified)` : 'Location unverified',
      note: `Source page does not clearly confirm "${requestedLocation.trim()}". Verify the company address before outreach.`,
    };
  }

  if (countryMatched) {
    return {
      status: 'confirmed',
      locationText: country,
      note: `Country context (${country}) is supported by the page content or domain.`,
    };
  }

  return {
    status: 'uncertain',
    locationText: 'Location unverified',
    note: `Source page does not explicitly confirm presence in ${country}. Verify address on the company website.`,
  };
}

function stableProspectId(dedupeKey: string, matchKind: MatchKind): string {
  const slug = dedupeKey.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').slice(0, 64);
  return `${matchKind}-${slug}`;
}

function buildSnippet(content: string): string {
  const cleaned = (content || '').replace(/\s+/g, ' ').trim();
  if (cleaned.length <= 240) return cleaned;
  return `${cleaned.slice(0, 237).trimEnd()}...`;
}

function hasRelatedTermsMatch(haystackLower: string, relatedTerms?: string): boolean {
  if (!relatedTerms || !relatedTerms.trim()) return false;
  const terms = relatedTerms
    .toLowerCase()
    .split(/[,;|]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 3);
  return terms.some((term) => {
    const stem = term.length > 4 && term.endsWith('s') ? term.slice(0, -1) : term;
    return haystackLower.includes(stem);
  });
}

export interface ClassifyParams {
  directRaw: TavilyRawResult[];
  relatedRaw: TavilyRawResult[];
  product: string;
  country: string;
  location?: string;
  buyerType?: BuyerTypeFilter;
  relatedTerms?: string;
  checkedAt: string;
}

export function classifyTavilyResults(params: ClassifyParams): {
  directMatches: Prospect[];
  relatedProspects: Prospect[];
  sourceFits: Map<string, { match: MatchKind; role: string }>;
} {
  const { directRaw, relatedRaw, product, country, location, buyerType, relatedTerms, checkedAt } = params;
  const directByKey = new Map<string, Prospect>();
  const relatedByKey = new Map<string, Prospect>();
  const sourceFits = new Map<string, { match: MatchKind; role: string }>();

  const processItem = (item: TavilyRawResult, originQuery: 'direct' | 'related') => {
    const url = (item.url || '').trim();
    if (!url || !isSafePublicHttpUrl(url)) return;

    let parsedUrl: URL;
    try {
      parsedUrl = new URL(url);
    } catch {
      return;
    }

    const host = normalizeWebsiteHost(url);
    if (isExcludedHost(host)) return;

    const urlPath = parsedUrl.pathname.toLowerCase();
    const title = (item.title || '').trim();
    const content = (item.content || '').trim();
    const haystack = `${title} ${content}`;
    const haystackLower = `${title} ${content} ${url}`.toLowerCase();

    const hasDirectUrlSignal = DIRECT_URL_SIGNALS.some((sig) => urlPath.includes(sig));
    const hasDirectTextSignal = DIRECT_TEXT_RE.test(content);
    const hasDirectSignal = hasDirectUrlSignal || hasDirectTextSignal;
    const hasServiceSignal = SERVICE_OR_RELATED_RE.test(haystack);

    // Filter out obvious encyclopedias and non-commercial editorial articles
    if ((EDITORIAL_URL_RE.test(urlPath) || EDITORIAL_TITLE_RE.test(title)) && !hasDirectSignal) {
      return;
    }

    const explicitProduct = hasExplicitProductEvidence(haystackLower, product) ||
      (/^singing bowls?$/i.test(product) && /\b(?:crystal|quartz|tibetan) sound bowls?\b/i.test(haystack));
    const relatedTermHit = hasRelatedTermsMatch(haystackLower, relatedTerms);
    const productUseSignal = /^singing bowls?$/i.test(product) &&
      /\bsound (?:bath|healing|bowl meditation)\b/i.test(haystack);

    let matchKind: MatchKind | null = null;
    let matchReason = '';

    if (explicitProduct && hasDirectSignal) {
      matchKind = 'direct';
      const evidenceParts: string[] = [];
      if (hasDirectUrlSignal) evidenceParts.push('product/store URL path');
      if (hasDirectTextSignal) evidenceParts.push('retail/wholesale/import wording');
      matchReason = `Explicit listing for "${product}" with ${evidenceParts.join(' and ')} on the source page. Does not confirm purchase intent.`;
    } else if (explicitProduct && hasServiceSignal) {
      matchKind = 'related';
      matchReason = `Related business activity referencing "${product}" with no explicit retail, wholesale, or import listing evidence on this page.`;
    } else if (originQuery === 'related' && (relatedTermHit || productUseSignal)) {
      matchKind = 'related';
      matchReason = relatedTermHit
        ? `Related business category matching your refined terms (${relatedTerms}). No explicit "${product}" purchase or listing evidence shown.`
        : `Related business activity that may use or stock "${product}". No explicit retail or import listing confirmed.`;
    } else if (hasServiceSignal && !explicitProduct && originQuery === 'direct') {
      // Unrelated service result returned in direct query with no product mention — omit
      return;
    } else {
      // Unsupported match — omit rather than guessing
      return;
    }

    const buyerTypeLabel = inferBuyerTypeLabel(haystack, urlPath, matchKind);
    const requestedRoleMatches = {
      any: true,
      retailer: matchKind === 'direct' && /\b(retail(?:er)?|store|stockist|shop)\b/i.test(haystack),
      wholesaler_importer: matchKind === 'direct' && /\b(wholesal(?:e|er)|import(?:er|eur)|grosshandel|großhandel)\b/i.test(haystack),
      distributor: matchKind === 'direct' && /\b(distributor|dealer|distribution)\b/i.test(haystack),
      related_business: matchKind === 'related',
    };
    if (!requestedRoleMatches[buyerType ?? 'any']) return;
    sourceFits.set(url, { match: matchKind, role: buyerTypeLabel });

    const locCheck = checkLocationEvidence(haystackLower, host, country, location);
    const dedupeKey = getBuyerDedupeKey(url, locCheck.locationText, country);
    const snippetEmails = extractEmailsFromText(content);
    const snippetPhones = extractPhonesFromText(content);

    const prospect: Prospect = {
      id: stableProspectId(dedupeKey, matchKind),
      dedupeKey,
      companyName: inferCompanyName(title, host),
      websiteUrl: `${parsedUrl.origin}${parsedUrl.pathname === '/' ? '' : parsedUrl.pathname}`,
      websiteHost: host,
      sourceUrls: [url],
      matchKind,
      buyerTypeLabel,
      locationText: locCheck.locationText,
      country,
      ...(location ? { requestedLocation: location } : {}),
      locationStatus: locCheck.status,
      locationNote: locCheck.note,
      matchReason,
      evidenceSnippet: buildSnippet(content || title),
      productQuery: product,
      checkedAt,
      contactAvailability:
        snippetEmails.length > 0 || snippetPhones.length > 0 ? 'snippet_contact' : 'website_only',
      emails: snippetEmails.map((email) => {
        const syntax = checkEmailSyntax(email);
        return {
          email,
          sourceUrl: url,
          syntaxStatus: syntax.syntaxStatus,
          syntaxLabel: syntax.syntaxLabel,
          domainStatus: 'not_checked',
          domainDetail: 'Mail domain (MX) not checked yet.',
        };
      }),
      phones: snippetPhones.map((phone) => ({ phone, sourceUrl: url })),
    };

    if (matchKind === 'direct') {
      const existing = directByKey.get(dedupeKey);
      directByKey.set(dedupeKey, existing ? mergeProspectFields(existing, prospect) : prospect);
      // If upgraded from related to direct, remove duplicate from related
      if (relatedByKey.has(dedupeKey)) {
        const prevRelated = relatedByKey.get(dedupeKey)!;
        directByKey.set(dedupeKey, mergeProspectFields(directByKey.get(dedupeKey)!, prevRelated));
        relatedByKey.delete(dedupeKey);
      }
    } else {
      const direct = directByKey.get(dedupeKey);
      if (direct) {
        directByKey.set(dedupeKey, mergeProspectFields(direct, prospect));
      } else {
        const existing = relatedByKey.get(dedupeKey);
        relatedByKey.set(dedupeKey, existing ? mergeProspectFields(existing, prospect) : prospect);
      }
    }
  };

  for (const item of directRaw) processItem(item, 'direct');
  for (const item of relatedRaw) processItem(item, 'related');

  const sortByLocation = (a: Prospect, b: Prospect) => {
    if (a.locationStatus !== b.locationStatus) {
      return a.locationStatus === 'confirmed' ? -1 : 1;
    }
    return a.companyName.localeCompare(b.companyName);
  };

  return {
    directMatches: Array.from(directByKey.values()).sort(sortByLocation),
    relatedProspects: Array.from(relatedByKey.values()).sort(sortByLocation),
    sourceFits,
  };
}
