import { describe, it, expect } from 'vitest';
import {
  findRepeatedEmails,
  getBuyerDedupeKey,
  mergeProspectIntoSaved,
  normalizeWebsiteHost,
} from '../shared/dedupe';
import type { Prospect, SavedBuyer } from '../shared/types';

function makeProspect(overrides: Partial<Prospect> = {}): Prospect {
  return {
    id: 'p-1',
    dedupeKey: getBuyerDedupeKey(
      overrides.websiteUrl ?? 'https://www.lotusimports.example/shop',
      overrides.locationText ?? 'Houston, TX',
      overrides.country ?? 'United States',
    ),
    companyName: 'Lotus Imports',
    websiteUrl: 'https://www.lotusimports.example/shop',
    websiteHost: normalizeWebsiteHost(overrides.websiteUrl ?? 'https://www.lotusimports.example/shop'),
    sourceUrls: ['https://www.lotusimports.example/shop'],
    matchKind: 'direct',
    buyerTypeLabel: 'Retailer / Store',
    locationText: 'Houston, TX',
    country: 'United States',
    locationStatus: 'confirmed',
    locationNote: 'Houston mentioned on source page.',
    matchReason: 'Explicit product listing and retail wording.',
    evidenceSnippet: 'Retail shop carrying singing bowls in Houston.',
    productQuery: 'singing bowls',
    checkedAt: '2027-01-01T00:00:00.000Z',
    contactAvailability: 'website_only',
    emails: [],
    phones: [],
    ...overrides,
  };
}

describe('deduplication and branch preservation', () => {
  it('merges duplicate listings for the same website and location', () => {
    const first = mergeProspectIntoSaved([], makeProspect({ id: 'p-1' }), '2027-01-01T00:00:00.000Z');
    expect(first.merged).toBe(false);
    expect(first.list).toHaveLength(1);

    const second = mergeProspectIntoSaved(
      first.list,
      makeProspect({
        id: 'p-2',
        websiteUrl: 'https://lotusimports.example/wholesale',
        sourceUrls: ['https://lotusimports.example/wholesale'],
        emails: [
          {
            email: 'sales@lotusimports.example',
            sourceUrl: 'https://lotusimports.example/contact',
            syntaxStatus: 'valid',
            syntaxLabel: 'Valid email format',
            domainStatus: 'mx_found',
            domainDetail: 'MX records found',
          },
        ],
        contactAvailability: 'contacts_checked',
      }),
      '2027-01-01T01:00:00.000Z',
    );

    expect(second.merged).toBe(true);
    expect(second.list).toHaveLength(1);
    expect(second.list[0].sourceUrls).toHaveLength(2);
    expect(second.list[0].emails).toHaveLength(1);
    expect(second.list[0].emails[0].email).toBe('sales@lotusimports.example');
  });

  it('preserves distinct branches sharing a website host in different locations', () => {
    const first = mergeProspectIntoSaved(
      [],
      makeProspect({ id: 'houston', locationText: 'Houston, TX' }),
      '2027-01-01T00:00:00.000Z',
    );
    const second = mergeProspectIntoSaved(
      first.list,
      makeProspect({ id: 'austin', locationText: 'Austin, TX' }),
      '2027-01-01T00:01:00.000Z',
    );

    expect(second.merged).toBe(false);
    expect(second.list).toHaveLength(2);
    expect(second.list.map((b) => b.locationText)).toEqual(['Austin, TX', 'Houston, TX']);
  });

  it('flags repeated email addresses across distinct saved buyers', () => {
    const buyerA: SavedBuyer = {
      ...makeProspect({ id: 'a', companyName: 'Store A', websiteUrl: 'https://a.example', locationText: 'Houston' }),
      savedAt: '2027-01-01T00:00:00.000Z',
      updatedAt: '2027-01-01T00:00:00.000Z',
      notes: '',
      emails: [
        {
          email: 'Info@SharedGroup.example',
          sourceUrl: 'https://a.example/contact',
          syntaxStatus: 'valid',
          syntaxLabel: 'Valid email format',
          domainStatus: 'mx_found',
          domainDetail: 'MX found',
        },
      ],
    };
    const buyerB: SavedBuyer = {
      ...makeProspect({ id: 'b', companyName: 'Store B', websiteUrl: 'https://b.example', locationText: 'Dallas' }),
      savedAt: '2027-01-01T00:00:00.000Z',
      updatedAt: '2027-01-01T00:00:00.000Z',
      notes: '',
      emails: [
        {
          email: 'info@sharedgroup.example',
          sourceUrl: 'https://b.example/contact',
          syntaxStatus: 'valid',
          syntaxLabel: 'Valid email format',
          domainStatus: 'mx_found',
          domainDetail: 'MX found',
        },
      ],
    };

    const repeated = findRepeatedEmails([buyerA, buyerB]);
    expect(Object.keys(repeated)).toEqual(['info@sharedgroup.example']);
    expect(repeated['info@sharedgroup.example']).toHaveLength(2);
  });
});
