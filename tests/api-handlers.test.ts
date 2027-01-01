import { describe, it, expect } from 'vitest';
import { handleSearchRequest, resetSearchGuardsForTests } from '../functions/api/search';
import { handleContactsRequest, resetContactsGuardsForTests } from '../functions/api/contacts';
import { signContactToken } from '../shared/contacts';

describe('POST /api/search handler', () => {
  it('uses zero-key direct OpenStreetMap + live site verification when no API keys are configured', async () => {
    resetSearchGuardsForTests();
    const res = await handleSearchRequest(
      new Request('https://app.example/api/search', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ product: 'singing bowls', country: 'United States', location: 'Houston' }),
      }),
      { SEARCH_PROVIDER: 'direct', CONTACT_TOKEN_SECRET: 'test-contact-secret' },
      async (input) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        if (url.includes('nominatim.openstreetmap.org')) {
          return new Response(
            JSON.stringify([
              {
                lat: '29.7589',
                lon: '-95.3677',
                display_name: 'Houston, Texas, United States',
                boundingbox: ['29.55', '30.11', '-95.90', '-95.01'],
              },
            ]),
            { status: 200 },
          );
        }
        if (url.includes('overpass-api.de')) {
          return new Response(
            JSON.stringify({
              elements: [
                {
                  type: 'node',
                  id: 201,
                  tags: {
                    name: 'Lotus Curios Houston',
                    shop: 'gift',
                    website: 'https://lotuscurios.test',
                    'addr:city': 'Houston',
                  },
                },
              ],
            }),
            { status: 200 },
          );
        }
        if (url === 'https://lotuscurios.test') {
          return new Response(
            '<html><head><title>Lotus Curios</title></head><body>Retail store selling singing bowls in Houston.</body></html>',
            { status: 200, headers: { 'content-type': 'text/html' } },
          );
        }
        return new Response('Not found', { status: 404 });
      },
    );

    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      status: string;
      sourceMode: string;
      directMatches: Array<{ contactToken?: string }>;
    };
    expect(body.status).toBe('ok');
    expect(body.sourceMode).toBe('direct_osm');
    expect(body.directMatches).toHaveLength(1);
    expect(body.directMatches[0].contactToken).toBeTruthy();
  });

  it('distinguishes missing API key when SEARCH_PROVIDER=tavily is explicitly forced without a key', async () => {
    resetSearchGuardsForTests();
    const res = await handleSearchRequest(
      new Request('https://app.example/api/search', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ product: 'singing bowls', country: 'United States', location: 'Houston' }),
      }),
      { SEARCH_PROVIDER: 'tavily' },
      async () => {
        throw new Error('Should not call fetch without key');
      },
    );

    expect(res.status).toBe(503);
    const body = (await res.json()) as { status: string; manualLinks: unknown[] };
    expect(body.status).toBe('missing_key');
    expect(body.manualLinks.length).toBeGreaterThanOrEqual(2);
  });

  it('supports self-hosted SearXNG JSON endpoint with zero API key', async () => {
    resetSearchGuardsForTests();
    const res = await handleSearchRequest(
      new Request('https://app.example/api/search', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ product: 'singing bowls', country: 'United States', location: 'Houston' }),
      }),
      { SEARXNG_URL: 'https://searx.example' },
      async () =>
        new Response(
          JSON.stringify({
            results: [
              {
                title: 'Bayou Bowls Shop — Houston',
                url: 'https://bayoubowls.test/shop/singing-bowls',
                content: 'Retail store in Houston, TX stocking singing bowls for sale.',
              },
            ],
          }),
          { status: 200 },
        ),
    );

    expect(res.status).toBe(200);
    const body = (await res.json()) as { status: string; sourceMode: string; directMatches: unknown[] };
    expect(body.status).toBe('ok');
    expect(body.sourceMode).toBe('searxng');
    expect(body.directMatches).toHaveLength(1);
  });

  it('supports Serper free Google Search API when SERPER_API_KEY is set', async () => {
    resetSearchGuardsForTests();
    const res = await handleSearchRequest(
      new Request('https://app.example/api/search', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ product: 'cotton tote bags', country: 'Germany', location: 'Berlin' }),
      }),
      { SEARCH_PROVIDER: 'serper', SERPER_API_KEY: 'serper-test-key' },
      async () =>
        new Response(
          JSON.stringify({
            organic: [
              {
                title: 'Berlin Pack Wholesale — Cotton Tote Bags',
                link: 'https://berlinpack.de/wholesale',
                snippet: 'Wholesale importer of cotton tote bags in Berlin, Germany.',
              },
            ],
          }),
          { status: 200 },
        ),
    );

    expect(res.status).toBe(200);
    const body = (await res.json()) as { status: string; sourceMode: string; directMatches: unknown[] };
    expect(body.status).toBe('ok');
    expect(body.sourceMode).toBe('serper');
    expect(body.directMatches).toHaveLength(1);
  });

  it('reports quota exhaustion after one keyless fallback', async () => {
    resetSearchGuardsForTests();
    let calls = 0;
    const res = await handleSearchRequest(
      new Request('https://app.example/api/search', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ product: 'brass lamps', country: 'Germany' }),
      }),
      { SEARCH_PROVIDER: 'tavily', TAVILY_API_KEY: 'tvly-test-key' },
      async () => {
        calls++;
        return new Response(JSON.stringify({ detail: 'Plan limit exceeded' }), { status: 432 });
      },
    );

    expect(calls).toBe(5);
    expect(res.status).toBe(429);
    const body = (await res.json()) as { status: string; manualLinks: unknown[] };
    expect(body.status).toBe('quota_exhausted');
    expect(body.manualLinks.length).toBeGreaterThan(0);
  });

  it('preserves successful Tavily query results on partial failure', async () => {
    resetSearchGuardsForTests();
    let callIdx = 0;
    const res = await handleSearchRequest(
      new Request('https://app.example/api/search', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ product: 'singing bowls', country: 'United States', location: 'Houston' }),
      }),
      { SEARCH_PROVIDER: 'tavily', TAVILY_API_KEY: 'tvly-test-key', CONTACT_TOKEN_SECRET: 'test-contact-secret' },
      async () => {
        callIdx++;
        if (callIdx === 1) {
          return new Response(
            JSON.stringify({
              results: [
                {
                  title: 'Lotus Imports — Singing Bowls Shop Houston',
                  url: 'https://lotus-houston.example/shop/singing-bowls',
                  content: 'Retail store and wholesale distributor in Houston, TX stocking singing bowls for sale.',
                },
              ],
            }),
            { status: 200 },
          );
        }
        return new Response('Rate limited', { status: 429 });
      },
    );

    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      status: string;
      directMatches: Array<{ contactToken?: string }>;
      warnings: string[];
    };
    expect(body.status).toBe('ok');
    expect(body.directMatches).toHaveLength(1);
    expect(body.directMatches[0].contactToken).toBeTruthy();
    expect(body.warnings.length).toBeGreaterThan(0);
  });
});

describe('POST /api/contacts handler (zero-key direct fetch)', () => {
  it('rejects unvalidated target URLs without a valid contactToken', async () => {
    resetContactsGuardsForTests();
    const res = await handleContactsRequest(
      new Request('https://app.example/api/contacts', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          contactToken: 'forged-token',
          websiteUrl: 'https://arbitrary.example',
          sourceUrls: ['https://arbitrary.example'],
        }),
      }),
      { CONTACT_TOKEN_SECRET: 'secret-abc' },
      async () => {
        throw new Error('Should not fetch for forged token');
      },
    );

    expect(res.status).toBe(403);
    const body = (await res.json()) as { status: string };
    expect(body.status).toBe('unauthorized_target');
  });

  it('extracts published contacts directly from HTML with zero API key and checks MX via DoH', async () => {
    resetContactsGuardsForTests();
    const websiteUrl = 'https://lotus-houston.example';
    const sourceUrls = ['https://lotus-houston.example'];
    const token = await signContactToken({ websiteUrl, sourceUrls }, 'secret-abc');

    const res = await handleContactsRequest(
      new Request('https://app.example/api/contacts', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ contactToken: token, websiteUrl, sourceUrls }),
      }),
      { CONTACT_TOKEN_SECRET: 'secret-abc' },
      async (input) => {
        const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        if (urlStr === 'https://lotus-houston.example/contact') {
          return new Response(
            '<html><body><a href="mailto:wholesale@lotus-houston.example">Email</a> <a href="tel:+17135550188">Call</a></body></html>',
            { status: 200, headers: { 'content-type': 'text/html' } },
          );
        }
        if (urlStr === 'https://lotus-houston.example' || urlStr === 'https://lotus-houston.example/') {
          return new Response(
            '<html><body><a href="/contact">Contact us</a></body></html>',
            { status: 200, headers: { 'content-type': 'text/html' } },
          );
        }
        if (urlStr.includes('cloudflare-dns.com')) {
          return new Response(
            JSON.stringify({ Status: 0, Answer: [{ type: 15, data: '10 mail.lotus-houston.example.' }] }),
            { status: 200 },
          );
        }
        return new Response('Not found', { status: 404 });
      },
    );

    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      status: string;
      emails: Array<{ email: string; syntaxStatus: string; domainStatus: string; sourceUrl: string }>;
      phones: Array<{ phone: string; sourceUrl: string }>;
      disclaimer: string;
    };
    expect(body.status).toBe('ok');
    expect(body.emails).toHaveLength(1);
    expect(body.emails[0].email).toBe('wholesale@lotus-houston.example');
    expect(body.emails[0].syntaxStatus).toBe('valid');
    expect(body.emails[0].domainStatus).toBe('mx_found');
    expect(body.emails[0].sourceUrl).toBe('https://lotus-houston.example/contact');
    expect(body.phones).toHaveLength(1);
    expect(body.disclaimer).toMatch(/do not confirm|accepts email/i);
  });

  it('handles missing public contact details gracefully and returns websiteUrl', async () => {
    resetContactsGuardsForTests();
    const websiteUrl = 'https://quietstore.example';
    const sourceUrls = ['https://quietstore.example/about'];
    const token = await signContactToken({ websiteUrl, sourceUrls }, 'secret-abc');

    const res = await handleContactsRequest(
      new Request('https://app.example/api/contacts', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ contactToken: token, websiteUrl, sourceUrls }),
      }),
      { CONTACT_TOKEN_SECRET: 'secret-abc' },
      async () =>
        new Response('<html><body>Handmade goods sold in-store only.</body></html>', {
          status: 200,
          headers: { 'content-type': 'text/html' },
        }),
    );

    expect(res.status).toBe(200);
    const body = (await res.json()) as { status: string; emails: unknown[]; websiteUrl: string };
    expect(body.status).toBe('no_public_contacts');
    expect(body.emails).toHaveLength(0);
    expect(body.websiteUrl).toBe(websiteUrl);
  });
});
