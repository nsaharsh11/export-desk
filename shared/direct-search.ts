import { checkEmailSyntax, extractEmailsFromText, extractPhonesFromText } from './contacts';
import { getBuyerDedupeKey, mergeProspectFields, normalizeWebsiteHost } from './dedupe';
import { extractFromHtml, fetchPublicHtml } from './html-extract';
import { classifyTavilyResults, EXCLUDED_DOMAINS } from './matching';
import type { BuyerTypeFilter, Prospect, SearchRequest } from './types';
import { isSafePublicHttpUrl } from './validation';

const USER_AGENT = 'ExportBuyerFinder/1.0 (+https://github.com/export-buyer-finder)';
const MAX_HOMEPAGES_TO_FETCH = 16;

const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];

export interface OsmFilters {
  shopRegex: string;
  amenityRegex?: string;
  includeYoga: boolean;
  includeWholesale: boolean;
  label: string;
}

function anchor(tags: string[]): string {
  return `^(${Array.from(new Set(tags)).join('|')})$`;
}

export function inferOsmFilters(
  product: string,
  buyerType?: BuyerTypeFilter,
  relatedTerms?: string,
): OsmFilters {
  const text = `${product} ${relatedTerms ?? ''}`.toLowerCase();
  const isWholesaler = buyerType === 'wholesaler_importer' || buyerType === 'distributor';

  let shops: string[];
  let amenities: string[] = [];
  let includeYoga = false;
  let label = 'specialty retail & trade';

  if (/(singing\s*bowl|meditation|spiritual|incense|crystal|prayer|brass\s*bell|tibet|wellness|yoga|chakra|healing)/.test(text)) {
    shops = ['gift', 'music', 'musical_instrument', 'religion', 'esoteric', 'new_age', 'antiques', 'craft', 'interior_decoration', 'herbalist', 'tea'];
    amenities = ['spa', 'meditation'];
    includeYoga = true;
    label = 'gift, music, craft, wellness & yoga';
  } else if (/(tote|bag|textile|cotton|linen|apparel|garment|cloth|fabric|saree|scarf|stole|shawl|jute)/.test(text)) {
    shops = ['clothes', 'fabric', 'bag', 'fashion', 'boutique', 'gift', 'craft', 'books', 'tailor'];
    if (isWholesaler) shops = ['wholesale', 'clothes', 'fabric', 'bag', 'fashion', 'trade'];
    label = 'apparel, fabric, bag, craft & boutique';
  } else if (/(spice|turmeric|tea|coffee|rice|organic|food|herb|ayurved|honey|oil|pepper|cardamom|cashew|nut|snack)/.test(text)) {
    shops = ['spices', 'tea', 'coffee', 'health_food', 'organic', 'deli', 'grocery', 'supermarket', 'herbalist', 'farm'];
    amenities = ['cafe', 'restaurant'];
    label = 'spices, tea, organic, specialty food & cafes';
  } else if (/(decor|lamp|furniture|pottery|ceramic|carpet|rug|handicraft|wood|marble|brass|copper|homeware|vase|candle|pillow|cushion)/.test(text)) {
    shops = ['interior_decoration', 'furniture', 'houseware', 'lighting', 'antiques', 'craft', 'pottery', 'art', 'gift', 'carpet'];
    label = 'home decor, furniture, lighting & craft';
  } else if (/(jewel|silver|gem|bead|leather|shoe|belt|wallet|accessor|watch)/.test(text)) {
    shops = ['jewelry', 'leather', 'shoes', 'bag', 'boutique', 'gift', 'fashion_accessories', 'watches'];
    label = 'jewelry, leather, accessories & boutique';
  } else if (/(paper|stationery|notebook|journal|book|art\s*suppl)/.test(text)) {
    shops = ['stationery', 'books', 'art', 'craft', 'gift', 'copyshop'];
    label = 'stationery, books, art & gift';
  } else if (/(cosmetic|beauty|soap|essential\s*oil|skincare|perfume|attar)/.test(text)) {
    shops = ['cosmetics', 'perfumery', 'beauty', 'chemist', 'herbalist', 'gift', 'organic'];
    amenities = ['spa'];
    label = 'cosmetics, perfumery, herbal & spa';
  } else {
    shops = ['gift', 'craft', 'interior_decoration', 'boutique', 'wholesale', 'trade', 'art', 'antiques', 'music', 'herbalist', 'tea'];
    label = 'specialty retail & trade';
  }

  if (isWholesaler) {
    shops = ['wholesale', 'trade', ...shops];
  }

  return {
    shopRegex: anchor(shops),
    amenityRegex: amenities.length > 0 && buyerType !== 'wholesaler_importer' ? anchor(amenities) : undefined,
    includeYoga: includeYoga && buyerType !== 'wholesaler_importer',
    includeWholesale: isWholesaler,
    label,
  };
}

interface NominatimHit {
  lat?: string;
  lon?: string;
  display_name?: string;
  boundingbox?: [string, string, string, string];
}

interface OverpassElement {
  type: 'node' | 'way' | 'relation';
  id: number;
  tags?: Record<string, string>;
}

function isExcludedWebsite(url: string): boolean {
  const host = normalizeWebsiteHost(url);
  return EXCLUDED_DOMAINS.some((d) => host === d || host.endsWith(`.${d}`));
}

function normalizeUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  return isSafePublicHttpUrl(withScheme) ? withScheme : null;
}

function buildOverpassQuery(
  bbox: [number, number, number, number],
  filters: OsmFilters,
  product: string,
): string {
  const [south, west, north, east] = bbox;
  const bb = `${south.toFixed(4)},${west.toFixed(4)},${north.toFixed(4)},${east.toFixed(4)}`;
  const clauses: string[] = [];

  clauses.push(`nwr["shop"~"${filters.shopRegex}"]["website"][!"brand:wikidata"](${bb});`);
  if (filters.includeWholesale) {
    clauses.push(`nwr["office"~"^(company|trading|import|export)$"]["website"](${bb});`);
  }
  if (filters.amenityRegex) {
    clauses.push(`nwr["amenity"~"${filters.amenityRegex}"]["website"][!"brand:wikidata"](${bb});`);
  }
  if (filters.includeYoga) {
    clauses.push(`nwr["sport"="yoga"]["website"][!"brand:wikidata"](${bb});`);
  }

  // Also check explicit product keyword in business name when reasonable
  const safeToken = product.trim().replace(/[^a-zA-Z0-9\s]/g, '').split(/\s+/).find((w) => w.length >= 4);
  if (safeToken) {
    clauses.push(`nwr["name"~"${safeToken}",i]["website"](${bb});`);
  }

  return `[out:json][timeout:12];(${clauses.join('')});out center tags 24;`;
}

async function queryOverpass(
  overpassQuery: string,
  fetchFn: typeof fetch,
): Promise<OverpassElement[]> {
  let lastError: Error | null = null;
  for (const endpoint of OVERPASS_ENDPOINTS) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 14_000);
    try {
      const body = new URLSearchParams({ data: overpassQuery }).toString();
      const res = await fetchFn(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          'User-Agent': USER_AGENT,
        },
        body,
        signal: controller.signal,
      });
      if (!res.ok) {
        lastError = new Error(`Overpass HTTP ${res.status}`);
        continue;
      }
      const data = (await res.json()) as { elements?: OverpassElement[] };
      return Array.isArray(data.elements) ? data.elements : [];
    } catch (err) {
      lastError = err instanceof Error ? err : new Error('Overpass request failed');
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastError ?? new Error('All Overpass API endpoints failed.');
}

export interface DirectOsmResult {
  directMatches: Prospect[];
  relatedProspects: Prospect[];
  warnings: string[];
}

export async function runDirectOsmSearch(
  query: SearchRequest,
  fetchFn: typeof fetch = fetch,
  checkedAt: string = new Date().toISOString(),
): Promise<DirectOsmResult> {
  const warnings: string[] = [];
  const placeQuery = [query.location, query.country].filter(Boolean).join(', ');

  // 1. Geocode destination with Nominatim (free, zero key)
  const nomUrl = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(placeQuery)}&format=json&limit=1`;
  const nomRes = await fetchFn(nomUrl, {
    headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
    signal: AbortSignal.timeout(7_000),
  });
  if (!nomRes.ok) {
    throw new Error(`OpenStreetMap geocoding returned HTTP ${nomRes.status}.`);
  }
  const hits = (await nomRes.json()) as NominatimHit[];
  if (!Array.isArray(hits) || hits.length === 0 || !hits[0].boundingbox) {
    return {
      directMatches: [],
      relatedProspects: [],
      warnings: [`Could not locate "${placeQuery}" on OpenStreetMap. Check spelling or try a nearby major city.`],
    };
  }

  const hit = hits[0];
  let south = Number.parseFloat(hit.boundingbox![0]);
  let north = Number.parseFloat(hit.boundingbox![1]);
  let west = Number.parseFloat(hit.boundingbox![2]);
  let east = Number.parseFloat(hit.boundingbox![3]);
  const lat = Number.parseFloat(hit.lat ?? String((south + north) / 2));
  const lon = Number.parseFloat(hit.lon ?? String((west + east) / 2));

  // Clamp very large country-level bounding boxes so Overpass stays fast & reliable
  const MAX_HALF_SPAN = 0.65;
  if (north - south > MAX_HALF_SPAN * 2 || east - west > MAX_HALF_SPAN * 2) {
    south = lat - MAX_HALF_SPAN;
    north = lat + MAX_HALF_SPAN;
    west = lon - MAX_HALF_SPAN;
    east = lon + MAX_HALF_SPAN;
    warnings.push(
      `Direct mode searched the main metro area around ${placeQuery}. Add a specific city/region (e.g., Houston, Berlin, London) for targeted results.`,
    );
  }

  // 2. Query Overpass for independent businesses with public websites
  const filters = inferOsmFilters(query.product, query.buyerType, query.relatedTerms);
  const overpassQuery = buildOverpassQuery([south, west, north, east], filters, query.product);
  const elements = await queryOverpass(overpassQuery, fetchFn);

  // Deduplicate by website host and drop social/marketplace links
  interface Candidate {
    osmUrl: string;
    name: string;
    websiteUrl: string;
    websiteHost: string;
    city: string;
    osmEmail?: string;
    osmPhone?: string;
  }

  const seenHosts = new Set<string>();
  const candidates: Candidate[] = [];

  for (const el of elements) {
    const tags = el.tags ?? {};
    const name = (tags.name ?? '').trim();
    const rawSite = tags.website ?? tags['contact:website'] ?? '';
    if (!name || !rawSite) continue;
    const websiteUrl = normalizeUrl(rawSite);
    if (!websiteUrl || isExcludedWebsite(websiteUrl)) continue;
    const host = normalizeWebsiteHost(websiteUrl);
    if (!host || seenHosts.has(host)) continue;
    seenHosts.add(host);

    candidates.push({
      osmUrl: `https://www.openstreetmap.org/${el.type}/${el.id}`,
      name,
      websiteUrl,
      websiteHost: host,
      city: tags['addr:city'] ?? '',
      osmEmail: tags.email ?? tags['contact:email'],
      osmPhone: tags.phone ?? tags['contact:phone'],
    });
    if (candidates.length >= MAX_HOMEPAGES_TO_FETCH) break;
  }

  // 3. Fetch candidate homepages directly in parallel to inspect live product/trade wording
  const enriched = await Promise.all(
    candidates.map(async (c) => {
      const page = await fetchPublicHtml(c.websiteUrl, fetchFn, 3500);
      const parsed = page ? extractFromHtml(page.html, page.finalUrl) : null;
      return parsed && page ? { candidate: c, parsed, finalUrl: page.finalUrl } : null;
    }),
  );

  const directMap = new Map<string, Prospect>();
  const relatedMap = new Map<string, Prospect>();

  for (const item of enriched) {
    if (!item) continue;
    const { candidate: c, parsed, finalUrl } = item;
    const combinedText = [
      parsed.description,
      parsed.text.slice(0, 1200),
    ]
      .filter(Boolean)
      .join(' ');

    // Run through the exact same direct-vs-related classifier used for search engines
    const classified = classifyTavilyResults({
      directRaw: [],
      relatedRaw: [
        {
          title: parsed.title,
          url: finalUrl,
          content: combinedText,
        },
      ],
      product: query.product,
      country: query.country,
      location: query.location,
      buyerType: query.buyerType,
      relatedTerms: query.relatedTerms,
      checkedAt,
    });

    const osmEmails = c.osmEmail ? extractEmailsFromText(c.osmEmail) : [];
    const osmPhones = c.osmPhone ? extractPhonesFromText(c.osmPhone) : [];

    const buildEmails = (base: Prospect['emails']): Prospect['emails'] => {
      const seen = new Set(base.map((e) => e.email.toLowerCase()));
      const out = [...base];
      for (const em of osmEmails) {
        if (seen.has(em.toLowerCase())) continue;
        seen.add(em.toLowerCase());
        const syntax = checkEmailSyntax(em);
        out.push({
          email: em,
          sourceUrl: c.osmUrl,
          syntaxStatus: syntax.syntaxStatus,
          syntaxLabel: syntax.syntaxLabel,
          domainStatus: 'not_checked',
          domainDetail: 'Mail domain (MX) not checked yet.',
        });
      }
      return out;
    };

    const buildPhones = (base: Prospect['phones']): Prospect['phones'] => {
      const seen = new Set(base.map((p) => p.phone.replace(/\D+/g, '')));
      const out = [...base];
      for (const ph of osmPhones) {
        const key = ph.replace(/\D+/g, '');
        if (!key || seen.has(key)) continue;
        seen.add(key);
        out.push({ phone: ph, sourceUrl: c.osmUrl });
      }
      return out;
    };

    const attachOsmMeta = (p: Prospect): Prospect => {
      const emails = buildEmails(p.emails);
      const phones = buildPhones(p.phones);
      const sources = Array.from(new Set([finalUrl, c.osmUrl, ...p.sourceUrls]));
      const locationText = c.city ? `${c.city}, ${query.country}` : p.locationText;
      const dedupeKey = getBuyerDedupeKey(finalUrl, locationText, query.country);
      return {
        ...p,
        companyName: c.name,
        dedupeKey,
        locationText,
        locationStatus: c.city ? 'confirmed' : p.locationStatus,
        locationNote: c.city
          ? `Address city "${c.city}" listed in OpenStreetMap.`
          : p.locationNote,
        sourceUrls: sources,
        contactPageUrl: parsed?.contactPageUrl ?? p.contactPageUrl,
        emails,
        phones,
        contactAvailability: emails.length > 0 || phones.length > 0 ? 'snippet_contact' : 'website_only',
      };
    };

    if (classified.directMatches.length > 0) {
      const p = attachOsmMeta(classified.directMatches[0]);
      const prev = directMap.get(p.dedupeKey);
      directMap.set(p.dedupeKey, prev ? mergeProspectFields(prev, p) : p);
      relatedMap.delete(p.dedupeKey);
      continue;
    }

    if (classified.relatedProspects.length > 0) {
      const p = attachOsmMeta(classified.relatedProspects[0]);
      if (!directMap.has(p.dedupeKey)) {
        const prev = relatedMap.get(p.dedupeKey);
        relatedMap.set(p.dedupeKey, prev ? mergeProspectFields(prev, p) : p);
      }
    }
  }

  return {
    directMatches: Array.from(directMap.values()),
    relatedProspects: Array.from(relatedMap.values()),
    warnings,
  };
}
