import { describe, it, expect } from 'vitest';
import { exportBuyersToCsv, sanitizeCsvCell } from '../shared/csv';
import type { SavedBuyer } from '../shared/types';

describe('spreadsheet-safe CSV export', () => {
  it('prefixes formula injection characters with an apostrophe', () => {
    expect(sanitizeCsvCell('=CMD("calc")')).toBe("'=CMD(\"calc\")");
    expect(sanitizeCsvCell('+1-713-555-0199')).toBe("'+1-713-555-0199");
    expect(sanitizeCsvCell('-1+2')).toBe("'-1+2");
    expect(sanitizeCsvCell('@SUM(A1:A5)')).toBe("'@SUM(A1:A5)");
    expect(sanitizeCsvCell('  =1+1')).toBe("'  =1+1");
    expect(sanitizeCsvCell('Safe Company')).toBe('Safe Company');
  });

  it('exports RFC 4180 CSV with escaped quotes, newlines, and separate syntax/domain columns', () => {
    const buyer: SavedBuyer = {
      id: 'b-1',
      dedupeKey: 'lotus.example::houston',
      companyName: '=Lotus "Bowls", Inc.',
      websiteUrl: 'https://lotus.example',
      websiteHost: 'lotus.example',
      sourceUrls: ['https://lotus.example/shop'],
      matchKind: 'direct',
      buyerTypeLabel: 'Retailer',
      locationText: 'Houston, TX',
      country: 'United States',
      locationStatus: 'confirmed',
      locationNote: 'Confirmed on page',
      matchReason: 'Line 1\nLine 2',
      evidenceSnippet: 'Wholesale bowls',
      productQuery: 'singing bowls',
      checkedAt: '2027-01-01T00:00:00.000Z',
      contactAvailability: 'contacts_checked',
      emails: [
        {
          email: 'sales@lotus.example',
          sourceUrl: 'https://lotus.example/contact',
          syntaxStatus: 'valid',
          syntaxLabel: 'Valid email format',
          domainStatus: 'mx_found',
          domainDetail: 'MX found',
        },
      ],
      phones: [{ phone: '+1 713-555-0100', sourceUrl: 'https://lotus.example/contact' }],
      savedAt: '2027-01-01T00:00:00.000Z',
      updatedAt: '2027-01-01T00:00:00.000Z',
      notes: '',
    };

    const csv = exportBuyersToCsv([buyer]);
    expect(csv).toContain('Company,Match Type,Buyer Type,Location');
    expect(csv).toContain('"\'=Lotus ""Bowls"", Inc."');
    expect(csv).toContain('"Line 1\nLine 2"');
    expect(csv).toContain('sales@lotus.example');
    expect(csv).toContain('Valid email format');
    expect(csv).toContain('mx_found');
    expect(csv).toContain("'+1 713-555-0100");
  });

  it('returns headers only for an empty shortlist', () => {
    const csv = exportBuyersToCsv([]);
    expect(csv.trim().split('\n')).toHaveLength(1);
    expect(csv).toContain('Company');
  });
});
