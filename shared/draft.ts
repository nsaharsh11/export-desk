import type { ExporterProfile, Prospect } from './types';

export function generateOutreachDraft(
  buyer: Prospect,
  exporter: ExporterProfile,
): { subject: string; body: string } {
  const product = buyer.productQuery || 'export products';
  const company = exporter.companyName.trim() || '[Your Company Name]';
  const sender = exporter.senderName.trim() || '[Your Name]';
  const origin = exporter.cityState.trim() || 'India';
  const contactLines = [
    exporter.website.trim() ? `Website: ${exporter.website.trim()}` : '',
    exporter.phone.trim() ? `Phone / WhatsApp: ${exporter.phone.trim()}` : '',
  ].filter(Boolean);

  const subject =
    buyer.matchKind === 'direct'
      ? `Wholesale ${product} supply from ${origin} — ${company}`
      : `${product} for ${buyer.companyName} — direct from ${company}, ${origin}`;

  const relevanceLine =
    buyer.matchKind === 'direct'
      ? `I came across ${buyer.companyName} (${buyer.websiteUrl}) and saw that you list or distribute ${product}.`
      : `I came across ${buyer.companyName} (${buyer.websiteUrl}) and thought our ${product} range could be relevant to your work.`;

  const bodyLines = [
    `Hello ${buyer.companyName} team,`,
    '',
    relevanceLine,
    '',
    `We are ${company}, an exporter based in ${origin} supplying ${product} for international buyers. If you are open to reviewing new suppliers, I would be happy to share our product catalog, MOQs, and export pricing (FOB/CIF).`,
    '',
    'Would you be interested in a brief introduction or sample details?',
    '',
    'Best regards,',
    sender,
    company,
    origin,
    ...contactLines,
  ];

  return {
    subject,
    body: bodyLines.join('\n'),
  };
}
