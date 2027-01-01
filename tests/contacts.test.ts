import { describe, it, expect } from 'vitest';
import {
  checkEmailSyntax,
  checkMailDomain,
  extractEmailsFromText,
  extractPhonesFromText,
  signContactToken,
  verifyContactToken,
} from '../shared/contacts';
import { isSafePublicHttpUrl, validateSearchInput } from '../shared/validation';

describe('contact extraction and verification helpers', () => {
  it('extracts published business emails and filters asset/placeholder addresses', () => {
    const text = `
      Contact us at wholesale@lotusbowls.com. Or visit our office!
      Ignore fake@example.com, hero@2x.png, err@sentry.io, and user@wixpress.com.
      Also reach buyers@LotusBowls.com, for orders.
    `;
    const emails = extractEmailsFromText(text);
    expect(emails).toEqual(['wholesale@lotusbowls.com', 'buyers@lotusbowls.com']);
  });

  it('extracts plausible phone numbers without capturing dates or tiny numbers', () => {
    const text = 'Published 2026-11-20. Call +1 (713) 555-0192 or 713.555.0144. Price $45.00.';
    const phones = extractPhonesFromText(text);
    expect(phones.length).toBeGreaterThanOrEqual(1);
    expect(phones.some((p) => p.includes('713') && p.includes('0192'))).toBe(true);
    expect(phones.some((p) => p.includes('2026'))).toBe(false);
  });

  it('validates email syntax separately from domain checks', () => {
    expect(checkEmailSyntax('buyer@company.com').syntaxStatus).toBe('valid');
    expect(checkEmailSyntax('not-an-email').syntaxStatus).toBe('invalid');
    expect(checkEmailSyntax('missing@nodot').syntaxStatus).toBe('invalid');
  });

  it('reports mx_found, no_mail_records, and lookup_failed distinctly', async () => {
    const mxRes = await checkMailDomain('company.com', async () =>
      new Response(
        JSON.stringify({ Status: 0, Answer: [{ type: 15, data: '10 mail.company.com.' }] }),
        { status: 200 },
      ),
    );
    expect(mxRes.status).toBe('mx_found');

    const nxRes = await checkMailDomain('nonexistent.invalid', async () =>
      new Response(JSON.stringify({ Status: 3 }), { status: 200 }),
    );
    expect(nxRes.status).toBe('no_mail_records');

    const failRes = await checkMailDomain('flaky.example', async () => {
      throw new Error('network down');
    });
    expect(failRes.status).toBe('lookup_failed');
  });

  it('signs and verifies HMAC contact tokens bound to exact website and source URLs', async () => {
    const payload = {
      websiteUrl: 'https://lotus.example',
      sourceUrls: ['https://lotus.example/shop'],
    };
    const token = await signContactToken(payload, 'test-secret-123');

    expect(await verifyContactToken(token, payload, 'test-secret-123')).toBe(true);
    expect(
      await verifyContactToken(
        token,
        { websiteUrl: 'https://attacker.example', sourceUrls: ['https://attacker.example'] },
        'test-secret-123',
      ),
    ).toBe(false);
    expect(await verifyContactToken('forged.token', payload, 'test-secret-123')).toBe(false);
  });

  it('rejects private/loopback URLs and validates search input cleanly', () => {
    expect(isSafePublicHttpUrl('https://lotus.example/shop')).toBe(true);
    expect(isSafePublicHttpUrl('http://127.0.0.1:8788/admin')).toBe(false);
    expect(isSafePublicHttpUrl('http://192.168.1.10/router')).toBe(false);
    expect(isSafePublicHttpUrl('http://localhost/secret')).toBe(false);
    expect(isSafePublicHttpUrl('javascript:alert(1)')).toBe(false);

    expect(validateSearchInput({ product: ' ', country: 'USA' }).ok).toBe(false);
    const valid = validateSearchInput({ product: '  brass lamps ', country: ' United Kingdom ', location: ' London ' });
    expect(valid.ok).toBe(true);
    if (valid.ok) {
      expect(valid.value.product).toBe('brass lamps');
      expect(valid.value.country).toBe('United Kingdom');
      expect(valid.value.location).toBe('London');
    }
  });
});
