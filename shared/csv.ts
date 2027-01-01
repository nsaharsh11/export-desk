import type { SavedBuyer } from './types';

const FORMULA_START_RE = /^[\s]*[=+\-@\t\r]/;

export function sanitizeCsvCell(value: unknown): string {
  const raw = value === null || value === undefined ? '' : String(value);
  if (FORMULA_START_RE.test(raw)) {
    return `'${raw}`;
  }
  return raw;
}

function escapeCsvField(value: unknown): string {
  const safe = sanitizeCsvCell(value);
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

const CSV_HEADERS = [
  'Company',
  'Match Type',
  'Buyer Type',
  'Location',
  'Location Verification',
  'Country',
  'Website',
  'Product Searched',
  'Published Email',
  'Email Format Check',
  'Mail Domain Check',
  'Published Phone',
  'Reason for Match',
  'Source URLs',
  'Date Checked',
  'Notes',
];

export function exportBuyersToCsv(buyers: SavedBuyer[]): string {
  const lines: string[] = [CSV_HEADERS.map(escapeCsvField).join(',')];

  for (const buyer of buyers) {
    const primaryEmail = buyer.emails[0];
    const primaryPhone = buyer.phones[0];
    const row = [
      buyer.companyName,
      buyer.matchKind === 'direct' ? 'Direct match' : 'Related prospect',
      buyer.buyerTypeLabel,
      buyer.locationText,
      buyer.locationStatus === 'confirmed' ? 'Confirmed on page' : 'Uncertain — verify address',
      buyer.country,
      buyer.websiteUrl,
      buyer.productQuery,
      primaryEmail?.email ?? '',
      primaryEmail?.syntaxLabel ?? '',
      primaryEmail?.domainStatus ?? '',
      primaryPhone?.phone ?? '',
      buyer.matchReason,
      buyer.sourceUrls.join(' | '),
      buyer.checkedAt,
      buyer.notes ?? '',
    ];
    lines.push(row.map(escapeCsvField).join(','));
  }

  return lines.join('\r\n');
}
