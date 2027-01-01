import { describe, expect, it } from 'vitest';
import { handleSearchRequest, resetSearchGuardsForTests } from '../functions/api/search';
import { classifyTavilyResults } from '../shared/matching';
import { planBuyerSearch } from '../shared/search-plan';
import type { SearchResponse } from '../shared/types';

const query = { product: 'singing bowls', country: 'United States', location: 'Houston, Texas' };
const page = {
  title: 'Bowl Shop',
  url: 'https://shop.example.com/products/singing-bowls',
  content: 'Our Houston retail store stocks brass singing bowls for sale.',
};

function request(round?: number) {
  return new Request('https://app.example/api/search', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...query, round }),
  });
}

describe('expanded buyer research', () => {
  it('uses distinct queries for expansion and preserves the destination', () => {
    const first = planBuyerSearch(query);
    const expanded = planBuyerSearch({ ...query, round: 1 });
    expect(first).toHaveLength(4);
    expect(new Set([...first, ...expanded].map(({ text }) => text)).size).toBe(8);
    expect(expanded.every(({ text }) => text.includes(query.location))).toBe(true);
  });

  it('requests up to 20 pages per query and allows immediate expansion', async () => {
    resetSearchGuardsForTests();
    const fetchFn: typeof fetch = async (_url, options) => {
      expect(new Headers(options?.headers).get('X-Tavily-Access-Mode')).toBe('keyless');
      expect(JSON.parse(String(options?.body)).max_results).toBe(20);
      return Response.json({ results: [page] });
    };
    const result = await handleSearchRequest(request(), { SEARCH_PROVIDER: 'tavily_keyless' }, fetchFn);
    const body = await result.json() as SearchResponse;
    expect(body.sourceMode).toBe('tavily_keyless');
    expect(body.directMatches).toHaveLength(1);
    expect(body.pagesFound).toBe(1);
    expect(body.canSearchMore).toBe(true);
    const expanded = await handleSearchRequest(request(1), { SEARCH_PROVIDER: 'tavily_keyless' }, fetchFn);
    expect(expanded.status).toBe(200);
  });

  it('uses nearby OpenStreetMap businesses when keyless Tavily is throttled', async () => {
    resetSearchGuardsForTests();
    const fetchFn: typeof fetch = async (url) => {
      const location = String(url);
      if (location.includes('api.tavily.com')) return new Response(null, { status: 429 });
      if (location.includes('nominatim')) {
        return Response.json([{ lat: '29.76', lon: '-95.36', boundingbox: ['29.5', '30', '-95.6', '-95.1'] }]);
      }
      if (location.includes('overpass')) {
        return Response.json({ elements: [
          { type: 'node', id: 42, tags: { name: 'Bowl Shop', shop: 'music', website: 'https://shop.example.com' } },
          { type: 'node', id: 43, tags: { name: 'Generic Gift Shop', shop: 'gift', website: 'https://gifts.example.com' } },
        ] });
      }
      if (location.includes('gifts.example.com')) {
        return new Response('<html><title>Generic Gift Shop</title><body>We stock greeting cards.</body></html>', {
          headers: { 'Content-Type': 'text/html' },
        });
      }
      return new Response('<html><title>Bowl Shop</title><body>We run sound bath sessions with singing bowls.</body></html>', {
        headers: { 'Content-Type': 'text/html' },
      });
    };
    const response = await handleSearchRequest(request(), { SEARCH_PROVIDER: 'tavily_keyless' }, fetchFn);
    const result = await response.json() as SearchResponse;
    expect(response.status).toBe(200);
    expect(result.sourceMode).toBe('direct_osm');
    expect(result.directMatches).toHaveLength(0);
    expect(result.relatedProspects).toHaveLength(1);
    expect(result.relatedProspects[0].companyName).toBe('Bowl Shop');
    expect(result.relatedProspects[0].locationStatus).toBe('uncertain');
  });

  it('checks Groq claims against fresh source text and rejects invented quotations', async () => {
    for (const supported of [true, false]) {
      resetSearchGuardsForTests();
      const fetchFn: typeof fetch = async (url) => {
        if (String(url).endsWith('/extract')) {
          return Response.json({ results: [{ url: page.url, raw_content: page.content }] });
        }
        if (String(url).includes('api.groq.com')) {
          const quote = supported ? page.content : 'They import thousands of bowls each year.';
          return Response.json({ choices: [{ message: { content: JSON.stringify({
            reviews: [{ id: 0, source: 0, supported: true, quote }],
          }) } }] });
        }
        return Response.json({ results: [page] });
      };
      const result = await handleSearchRequest(request(), { SEARCH_PROVIDER: 'tavily_keyless', GROQ_API_KEY: 'test-only' }, fetchFn);
      const [buyer] = (await result.json() as SearchResponse).directMatches;
      expect(buyer.aiReview).toBe(supported ? 'supported' : 'needs_review');
      expect(Boolean(buyer.evidenceRefreshedAt)).toBe(supported);
    }
  });

  it('keeps a generic cafe out and does not confirm Houston from an Austin address', () => {
    const params = {
      ...query,
      checkedAt: '2027-01-01',
      directRaw: [{ ...page, content: 'Our Austin, Texas retail store stocks brass singing bowls for sale.' }],
      relatedRaw: [{ title: 'Cafe', url: 'https://cafe.example.com', content: 'Cafe in Houston, Texas.' }],
    };
    const result = classifyTavilyResults(params);
    expect(result.directMatches[0].locationStatus).toBe('uncertain');
    expect(result.relatedProspects).toHaveLength(0);
    expect(classifyTavilyResults({ ...params, buyerType: 'wholesaler_importer' }).directMatches).toHaveLength(0);
  });
});
