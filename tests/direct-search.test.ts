import { describe, it, expect } from 'vitest';
import { extractFromHtml, fetchPublicHtml } from '../shared/html-extract';
import { inferOsmFilters, runDirectOsmSearch } from '../shared/direct-search';

describe('HTML extraction helper', () => {
  it('extracts title, meta description, visible text, mailto/tel links, JSON-LD, and same-origin contact link', () => {
    const html = `
      <!doctype html>
      <html>
        <head>
          <title>Lotus Imports &amp; Crafts — Houston</title>
          <meta name="description" content="Retailer stocking handmade brass singing bowls &amp; incense." />
          <script>var secret = "ignore@script.com";</script>
          <style>.hidden { color: red; }</style>
          <script type="application/ld+json">
            {"@type":"Store","email":"ldjson@lotusimports.test","telephone":"+1-713-555-0199"}
          </script>
        </head>
        <body>
          <h1>Lotus Imports</h1>
          <p>Visit our Houston showroom for singing bowls wholesale &amp; retail.</p>
          <a href="mailto:sales@lotusimports.test?subject=Hi">Email us</a>
          <a href="tel:+17135550101">Call us</a>
          <a href="/contact-us">Contact</a>
          <a href="https://external.example/contact">External</a>
        </body>
      </html>
    `;

    const extracted = extractFromHtml(html, 'https://lotusimports.test/shop');
    expect(extracted.title).toBe('Lotus Imports & Crafts — Houston');
    expect(extracted.description).toContain('handmade brass singing bowls');
    expect(extracted.text).not.toContain('var secret');
    expect(extracted.text).not.toContain('.hidden');
    expect(extracted.text).toContain('Houston showroom');
    expect(extracted.emails).toContain('sales@lotusimports.test');
    expect(extracted.emails).toContain('ldjson@lotusimports.test');
    expect(extracted.emails).not.toContain('ignore@script.com');
    expect(extracted.phones.some((p) => p.includes('713') && p.includes('0101'))).toBe(true);
    expect(extracted.phones.some((p) => p.includes('713') && p.includes('0199'))).toBe(true);
    expect(extracted.contactPageUrl).toBe('https://lotusimports.test/contact-us');
  });

  it('rejects private/loopback URLs and non-HTML responses in fetchPublicHtml', async () => {
    const blocked = await fetchPublicHtml('http://127.0.0.1:8788/admin', async () => {
      throw new Error('Must not fetch private URL');
    });
    expect(blocked).toBeNull();

    const pdf = await fetchPublicHtml('https://lotus.test/catalog.pdf', async () =>
      new Response('%PDF-1.4', { status: 200, headers: { 'content-type': 'application/pdf' } }),
    );
    expect(pdf).toBeNull();
  });
});

describe('OpenStreetMap product filter mapping', () => {
  it('uses anchored shop regexes so "art" never matches department_store or party', () => {
    const filters = inferOsmFilters('singing bowls', 'any');
    expect(filters.shopRegex.startsWith('^(')).toBe(true);
    expect(filters.shopRegex.endsWith(')$')).toBe(true);

    const re = new RegExp(filters.shopRegex, 'i');
    expect(re.test('gift')).toBe(true);
    expect(re.test('music')).toBe(true);
    expect(re.test('craft')).toBe(true);
    expect(re.test('department_store')).toBe(false);
    expect(re.test('party')).toBe(false);
  });

  it('maps textiles/bags and spices/tea to relevant anchored categories', () => {
    const bags = new RegExp(inferOsmFilters('cotton tote bags', 'any').shopRegex, 'i');
    expect(bags.test('clothes')).toBe(true);
    expect(bags.test('bag')).toBe(true);
    expect(bags.test('department_store')).toBe(false);

    const spices = new RegExp(inferOsmFilters('organic turmeric spices', 'any').shopRegex, 'i');
    expect(spices.test('spices')).toBe(true);
    expect(spices.test('organic')).toBe(true);
  });
});

describe('Direct OpenStreetMap + live site verification search', () => {
  it('geocodes with Nominatim, queries Overpass, checks homepages, and separates direct vs related', async () => {
    const result = await runDirectOsmSearch(
      { product: 'singing bowls', country: 'United States', location: 'Houston' },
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
                  id: 101,
                  tags: {
                    name: 'Sound & Brass Gifts',
                    shop: 'gift',
                    website: 'https://soundbrass.test',
                    'addr:city': 'Houston',
                    email: 'orders@soundbrass.test',
                  },
                },
                {
                  type: 'node',
                  id: 102,
                  tags: {
                    name: 'River Oaks Yoga Studio',
                    sport: 'yoga',
                    website: 'https://riveroaksyoga.test',
                    'addr:city': 'Houston',
                  },
                },
                {
                  type: 'node',
                  id: 103,
                  tags: {
                    name: 'Skip Social Only',
                    shop: 'gift',
                    website: 'https://www.facebook.com/skipme',
                  },
                },
              ],
            }),
            { status: 200 },
          );
        }
        if (url === 'https://soundbrass.test') {
          return new Response(
            '<html><head><title>Sound &amp; Brass Gifts</title></head><body>Shop handmade Tibetan singing bowls for sale in Houston, TX. Wholesale orders welcome.</body></html>',
            { status: 200, headers: { 'content-type': 'text/html' } },
          );
        }
        if (url === 'https://riveroaksyoga.test') {
          return new Response(
            '<html><head><title>River Oaks Yoga</title></head><body>We offer sound bath sessions using Tibetan singing bowls in Houston.</body></html>',
            { status: 200, headers: { 'content-type': 'text/html' } },
          );
        }
        return new Response('Not found', { status: 404 });
      },
      '2027-01-01T00:00:00.000Z',
    );

    expect(result.directMatches).toHaveLength(1);
    expect(result.directMatches[0].companyName).toBe('Sound & Brass Gifts');
    expect(result.directMatches[0].locationStatus).toBe('confirmed');
    expect(result.directMatches[0].emails[0].email).toBe('orders@soundbrass.test');
    expect(result.directMatches[0].sourceUrls).toContain('https://www.openstreetmap.org/node/101');

    expect(result.relatedProspects).toHaveLength(1);
    expect(result.relatedProspects[0].companyName).toBe('River Oaks Yoga Studio');
    expect(result.relatedProspects[0].matchKind).toBe('related');
    expect(result.relatedProspects[0].matchReason).toMatch(/no explicit/i);
  });
});
