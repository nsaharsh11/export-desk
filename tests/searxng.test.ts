import { describe, expect, it } from 'vitest';
import { handleSearchRequest, resetSearchGuardsForTests } from '../functions/api/search';
import type { SearchResponse } from '../shared/types';

const endpoint = { SEARXNG_URL: 'https://private-search.example/metasearch/' };
const selling = {
  url: 'https://bowls.example/products/singing-bowls',
  title: 'Bowls catalogue',
  content: 'Our Houston retail store stocks brass singing bowls for sale.',
};
const using = {
  url: 'https://bowls.example/services',
  title: 'Sound studio',
  content: 'Our Houston studio uses singing bowls in guided sound bath sessions.',
};
const nonmatch = { title: 'Cafe', url: 'https://cafe.example/', content: 'A cafe serving breakfast in Houston.' };

function request(round = 0) {
  return new Request('https://app.example/api/search', {
    method: 'POST',
    body: JSON.stringify({ product: 'singing bowls', country: 'United States', location: 'Houston', round }),
  });
}

describe('configured SearXNG Search API', () => {
  it('returns configuration guidance without contacting an external service', async () => {
    resetSearchGuardsForTests();
    const response = await handleSearchRequest(request(), {}, async () => {
      throw new Error('Unexpected upstream call');
    });
    expect(response.status).toBe(503);
    expect((await response.json() as SearchResponse).status).toBe('source_not_configured');
  });

  it('sends optional Access credentials only to the configured HTTPS search endpoint', async () => {
    resetSearchGuardsForTests();
    let calls = 0;
    const response = await handleSearchRequest(request(), {
      ...endpoint,
      SEARXNG_ACCESS_CLIENT_ID: 'fixture-id',
      SEARXNG_ACCESS_CLIENT_SECRET: 'fixture-secret',
    }, async (url, options) => {
      calls++;
      expect(new URL(String(url)).origin).toBe('https://private-search.example');
      expect(options?.redirect).toBe('manual');
      const headers = new Headers(options?.headers);
      expect(headers.get('CF-Access-Client-Id')).toBe('fixture-id');
      expect(headers.get('CF-Access-Client-Secret')).toBe('fixture-secret');
      return Response.json({ results: [selling] });
    });
    expect(calls).toBe(4);
    expect(response.status).toBe(200);
    expect(await response.text()).not.toContain('fixture-secret');
  });

  it.each([
    { ...endpoint, SEARXNG_ACCESS_CLIENT_ID: 'fixture-id' },
    { SEARXNG_URL: 'http://127.0.0.1:8080', SEARXNG_ACCESS_CLIENT_ID: 'fixture-id', SEARXNG_ACCESS_CLIENT_SECRET: 'fixture-secret' },
  ])('fails closed for incomplete or unencrypted Access configuration', async (env) => {
    resetSearchGuardsForTests();
    let called = false;
    const response = await handleSearchRequest(request(), env, async () => {
      called = true;
      return Response.json({ results: [] });
    });
    expect(called).toBe(false);
    expect(response.status).toBe(503);
    expect((await response.json() as SearchResponse).message).toContain('both server-side bindings and an HTTPS endpoint');
  });

  it('uses the configured subpath and requests the next upstream page for expansion', async () => {
    resetSearchGuardsForTests();
    const queries: string[] = [];
    const response = await handleSearchRequest(request(1), endpoint, async (url, options) => {
      const parsed = new URL(String(url));
      expect(parsed.origin).toBe('https://private-search.example');
      expect(parsed.pathname).toBe('/metasearch/search');
      expect(parsed.searchParams.get('format')).toBe('json');
      expect(parsed.searchParams.get('pageno')).toBe('2');
      expect(options?.redirect).toBe('manual');
      queries.push(parsed.searchParams.get('q') ?? '');
      return Response.json({ results: [selling, using, nonmatch] });
    }, async (pages) => {
      expect(pages).toHaveLength(2);
      return pages.map(({ id, match, excerpt }) => ({
        id, supported: true, quote: match === 'direct' ? 'A quote missing from the source' : excerpt,
      }));
    });
    const body = await response.json() as SearchResponse;
    expect(new Set(queries).size).toBe(4);
    expect(body.directMatches).toHaveLength(1);
    expect(body.relatedProspects).toHaveLength(0);
    expect(body.directMatches[0].pageAssessments).toMatchObject([
      { matchKind: 'direct', status: 'needs_review' },
      { matchKind: 'related', status: 'supported' },
    ]);
    expect(body.directMatches[0].aiReview).toBe('needs_review');
    expect(body.canSearchMore).toBe(true);
  });

  it.each([
    [302, 502, 'redirected the search request'],
    [403, 502, 'Enable json'],
    [429, 429, 'rate-limiting'],
    [200, 502, 'invalid JSON'],
  ])('explains upstream HTTP %s or malformed JSON', async (upstreamStatus, status, message) => {
    resetSearchGuardsForTests();
    const response = await handleSearchRequest(request(), endpoint, async () =>
      new Response('<html>Source error</html>', { status: upstreamStatus, headers: { 'Retry-After': '18' } }));
    expect(response.status).toBe(status);
    const body = await response.json() as SearchResponse;
    expect(body.message).toContain(message);
    if (upstreamStatus === 429) expect(body.retryAfterSec).toBe(18);
  });

  it('returns partial source results and marks an unavailable AI assessment', async () => {
    resetSearchGuardsForTests();
    const response = await handleSearchRequest(request(), endpoint, async (url) => {
      const text = new URL(String(url)).searchParams.get('q') ?? '';
      return text.includes('retail product')
        ? Response.json({ results: [selling] })
        : new Response(null, { status: 429 });
    }, async () => { throw new Error('AI service unavailable'); });
    const body = await response.json() as SearchResponse;
    expect(response.status).toBe(200);
    expect(body.warnings.join(' ')).toContain('3 of 4');
    expect(body.directMatches[0].pageAssessments).toMatchObject([{ status: 'unavailable' }]);
    expect(body.directMatches[0].aiReview).toBe('needs_review');
  });

  it('caps the third search round at 80 source pages and sends every match to AI', async () => {
    resetSearchGuardsForTests();
    let upstreamQueries = 0;
    const reviewed = new Set<string>();
    const response = await handleSearchRequest(request(2), endpoint, async (url) => {
      const params = new URL(String(url)).searchParams;
      const related = params.get('q')?.includes('professional services');
      expect(params.get('pageno')).toBe('3');
      const group = ++upstreamQueries;
      return Response.json({ results: Array.from({ length: 21 }, (_, row) => ({
        ...(related ? using : selling),
        url: `https://business-${group}-${row}.example/${related ? 'sessions' : 'products/singing-bowls'}`,
      })) });
    }, async (pages) => {
      expect(pages.length).toBeLessThanOrEqual(8);
      return pages.map(({ id, url, excerpt }) => {
        reviewed.add(url);
        return { id, supported: true, quote: excerpt };
      });
    });
    const body = await response.json() as SearchResponse;
    expect(upstreamQueries).toBe(4);
    expect(body.pagesFound).toBe(80);
    expect(body.directMatches).toHaveLength(60);
    expect(body.relatedProspects).toHaveLength(20);
    expect(reviewed.size).toBe(80);
    expect(body.canSearchMore).toBe(false);
  });
});
