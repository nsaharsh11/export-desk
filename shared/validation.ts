import type {
  BuyerTypeFilter,
  ManualResearchLink,
  SearchRequest,
} from './types';

const VALID_BUYER_TYPES = new Set<BuyerTypeFilter>([
  'any',
  'retailer',
  'wholesaler_importer',
  'distributor',
  'related_business',
]);

export type ValidationResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: string };

function cleanText(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return '';
  return value.replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

export function validateSearchInput(raw: unknown): ValidationResult<SearchRequest> {
  if (!raw || typeof raw !== 'object') {
    return { ok: false, error: 'Search payload must be a JSON object.' };
  }
  const input = raw as Record<string, unknown>;
  if (input.round !== undefined && input.round !== 0 && input.round !== 1 && input.round !== 2) {
    return { ok: false, error: 'Search expansion is limited to two additional rounds.' };
  }
  const product = cleanText(input.product, 120);
  const country = cleanText(input.country, 80);
  const location = cleanText(input.location, 80);
  const relatedTerms = cleanText(input.relatedTerms, 120);
  const rawBuyerType = cleanText(input.buyerType, 40) as BuyerTypeFilter;
  const buyerType: BuyerTypeFilter = VALID_BUYER_TYPES.has(rawBuyerType)
    ? rawBuyerType
    : 'any';

  if (product.length < 2) {
    return { ok: false, error: 'Enter a product name (at least 2 characters).' };
  }
  if (country.length < 2) {
    return { ok: false, error: 'Enter a target destination country (at least 2 characters).' };
  }

  return {
    ok: true,
    value: {
      product,
      country,
      ...(location ? { location } : {}),
      ...(relatedTerms ? { relatedTerms } : {}),
      buyerType,
      ...(input.round ? { round: input.round as number } : {}),
    },
  };
}

function isPrivateOrLoopbackIpv4(hostname: string): boolean {
  const match = hostname.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!match) return false;
  const octets = match.slice(1).map((n) => Number.parseInt(n, 10));
  if (octets.some((n) => n < 0 || n > 255)) return true;
  const [a, b] = octets;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  return false;
}

export function isSafePublicHttpUrl(value: string): boolean {
  if (typeof value !== 'string' || value.length > 2048) return false;
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
  if (parsed.username || parsed.password) return false;

  const host = parsed.hostname.toLowerCase();
  if (!host) return false;
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) {
    return false;
  }
  if (host === '::1' || host === '[::1]') return false;
  if (host.startsWith('[') && host.endsWith(']')) {
    const inner = host.slice(1, -1);
    if (
      inner === '::1' ||
      inner.startsWith('fe80:') ||
      inner.startsWith('fc') ||
      inner.startsWith('fd')
    ) {
      return false;
    }
  }
  if (isPrivateOrLoopbackIpv4(host)) return false;
  if (!host.includes('.') && !host.startsWith('[')) return false;
  return true;
}

export function buildManualResearchLinks(query: SearchRequest): ManualResearchLink[] {
  const place = [query.location, query.country].filter(Boolean).join(', ');
  const directQ = `${query.product} retailer OR wholesaler OR importer OR distributor ${place}`;
  const relatedHint = query.relatedTerms ? ` ${query.relatedTerms}` : ' business OR studio OR shop';
  const relatedQ = `${query.product}${relatedHint} ${place}`;
  const mapsQ = `${query.product} store ${place}`;

  return [
    {
      label: 'Search direct sellers & importers on Google',
      description: `Manual web search for retailers, wholesalers, and importers of ${query.product} in ${place}.`,
      url: `https://www.google.com/search?q=${encodeURIComponent(directQ)}`,
    },
    {
      label: 'Search related businesses on Google',
      description: `Manual web search for businesses that may use or stock ${query.product} in ${place}.`,
      url: `https://www.google.com/search?q=${encodeURIComponent(relatedQ)}`,
    },
    {
      label: 'Browse local businesses on Google Maps',
      description: `Check storefronts, addresses, and published phone numbers in ${place}.`,
      url: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(mapsQ)}`,
    },
  ];
}

export function buildBroadeningSuggestions(query: SearchRequest): string[] {
  const tips: string[] = [];
  if (query.location) {
    tips.push(`Remove the city/region filter ("${query.location}") to search all of ${query.country}.`);
  }
  tips.push(`Try broader or alternate wording for "${query.product}" (for example, material or trade name).`);
  tips.push('Add optional related business terms (such as store categories or end-use venues).');
  if (query.buyerType && query.buyerType !== 'any') {
    tips.push('Switch buyer type back to "Any buyer type" to avoid narrowing the results too early.');
  }
  return tips;
}
