import { describe, it, expect } from 'vitest';
import { generateOutreachDraft } from '../shared/draft';
import { buildMimeMessage, sendViaGmailApi } from '../shared/outreach';
import type { Prospect } from '../shared/types';

function decodeBase64UrlToText(input: string): string {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(input.length / 4) * 4, '=');
  const binary = atob(padded);
  const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

const sampleBuyer: Prospect = {
  id: 'p-1',
  dedupeKey: 'lotus.example::houston',
  companyName: 'Lotus Imports',
  websiteUrl: 'https://lotus.example',
  websiteHost: 'lotus.example',
  sourceUrls: ['https://lotus.example/shop'],
  matchKind: 'direct',
  buyerTypeLabel: 'Retailer',
  locationText: 'Houston, TX',
  country: 'United States',
  locationStatus: 'confirmed',
  locationNote: 'Confirmed',
  matchReason: 'Lists singing bowls for retail sale.',
  evidenceSnippet: 'Retail store carrying singing bowls.',
  productQuery: 'singing bowls',
  checkedAt: '2027-01-01T00:00:00.000Z',
  contactAvailability: 'contacts_checked',
  emails: [],
  phones: [],
};

describe('outreach draft and Gmail MIME handling', () => {
  it('generates an editable draft personalized with product, buyer, and exporter details', () => {
    const draft = generateOutreachDraft(sampleBuyer, {
      senderName: 'Aarav Mehta',
      companyName: 'Kashi Metal Crafts',
      cityState: 'Varanasi, India',
      website: 'https://kashicrafts.in',
      phone: '+91 98765 43210',
    });

    expect(draft.subject).toContain('singing bowls');
    expect(draft.body).toContain('Lotus Imports');
    expect(draft.body).toContain('Kashi Metal Crafts');
    expect(draft.body).toContain('Varanasi, India');
  });

  it('builds a UTF-8 safe base64url MIME message with PDF attachment and strips header CRLF', () => {
    const pdfBytes = new TextEncoder().encode('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF');
    const encoded = buildMimeMessage({
      to: 'buyer@lotus.example\r\nBcc: evil@attacker.example',
      subject: 'Singing bowls catalog — ₹ pricing',
      body: 'Hello Lotus Imports — prices listed in ₹ / USD.',
      attachment: {
        filename: 'catalog.pdf',
        mimeType: 'application/pdf',
        data: pdfBytes,
      },
    });

    expect(encoded).not.toMatch(/[+/=]/);
    const raw = decodeBase64UrlToText(encoded);
    expect(raw).toContain('To: buyer@lotus.exampleBcc: evil@attacker.example');
    expect(raw).not.toContain('To: buyer@lotus.example\r\nBcc:');
    expect(raw).toContain('Content-Type: multipart/mixed;');
    expect(raw).toContain('filename="catalog.pdf"');
    expect(raw).toContain('Content-Type: application/pdf;');
  });

  it('records sent ONLY when Gmail returns ok with a non-empty message id', async () => {
    const sent = await sendViaGmailApi({
      accessToken: 'tok',
      rawMime: 'abc',
      fetchFn: async () => new Response(JSON.stringify({ id: '18f123abc' }), { status: 200 }),
    });
    expect(sent).toEqual({ outcome: 'sent', gmailMessageId: '18f123abc' });

    const missingId = await sendViaGmailApi({
      accessToken: 'tok',
      rawMime: 'abc',
      fetchFn: async () => new Response(JSON.stringify({}), { status: 200 }),
    });
    expect(missingId.outcome).toBe('failed');

    const failed = await sendViaGmailApi({
      accessToken: 'tok',
      rawMime: 'abc',
      fetchFn: async () =>
        new Response(JSON.stringify({ error: { message: 'Invalid grant' } }), { status: 401 }),
    });
    expect(failed.outcome).toBe('failed');
    if (failed.outcome === 'failed') {
      expect(failed.errorMessage).toContain('Invalid grant');
    }

    const uncertain = await sendViaGmailApi({
      accessToken: 'tok',
      rawMime: 'abc',
      fetchFn: async () => {
        throw new Error('Request timed out');
      },
    });
    expect(uncertain.outcome).toBe('uncertain');
    if (uncertain.outcome === 'uncertain') {
      expect(uncertain.errorMessage).toMatch(/Sent/i);
    }
  });
});
