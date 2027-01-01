import type { EmailSyntaxStatus, MailDomainStatus } from './types';

export const CONTACT_VERIFICATION_DISCLAIMER =
  'Email format (syntax) and mail domain (MX/DNS) checks do not confirm that a mailbox exists or accepts email.';

const IGNORED_EMAIL_DOMAINS = new Set([
  'example.com',
  'example.org',
  'example.net',
  'yourdomain.com',
  'domain.com',
  'email.com',
  'test.com',
  'sentry.io',
  'sentry-next.wixpress.com',
  'wixpress.com',
  'wix.com',
  'googleapis.com',
  'w3.org',
  'schema.org',
  'cloudflare.com',
  'localhost',
]);

const ASSET_EXTENSION_RE = /\.(png|jpe?g|gif|svg|webp|ico|css|js|woff2?|ttf|map|pdf|zip)$/i;
const EMAIL_CANDIDATE_RE = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,24}/g;
const EMAIL_SYNTAX_RE =
  /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+$/;

export function extractEmailsFromText(text: string): string[] {
  if (!text) return [];
  const matches = text.match(EMAIL_CANDIDATE_RE) ?? [];
  const seen = new Set<string>();
  const out: string[] = [];

  for (const raw of matches) {
    const cleaned = raw.replace(/[.,;:!?)\]>'"]+$/g, '').trim().toLowerCase();
    if (!cleaned || ASSET_EXTENSION_RE.test(cleaned)) continue;
    if (cleaned.includes('@2x.') || cleaned.includes('@3x.')) continue;
    const at = cleaned.lastIndexOf('@');
    if (at <= 0) continue;
    const domain = cleaned.slice(at + 1);
    if (
      IGNORED_EMAIL_DOMAINS.has(domain) ||
      domain.endsWith('.sentry.io') ||
      domain.endsWith('.wixpress.com') ||
      domain.endsWith('.invalid')
    ) {
      continue;
    }
    if (!EMAIL_SYNTAX_RE.test(cleaned)) continue;
    if (seen.has(cleaned)) continue;
    seen.add(cleaned);
    out.push(cleaned);
  }
  return out;
}

const PHONE_CANDIDATE_RE =
  /(?:\+\d{1,3}[\s.-]?)?(?:\(\d{2,4}\)[\s.-]?|\d{2,4}[\s.-])\d{3,4}[\s.-]\d{3,4}(?:[\s.-]\d{1,4})?/g;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function extractPhonesFromText(text: string): string[] {
  if (!text) return [];
  const matches = text.match(PHONE_CANDIDATE_RE) ?? [];
  const seenDigits = new Set<string>();
  const out: string[] = [];

  for (const raw of matches) {
    const cleaned = raw.replace(/\s+/g, ' ').trim();
    if (!cleaned || ISO_DATE_RE.test(cleaned)) continue;
    const digits = cleaned.replace(/\D+/g, '');
    if (digits.length < 7 || digits.length > 15) continue;
    if (/^(\d)\1+$/.test(digits)) continue;
    if (digits.startsWith('202') && digits.length === 8) continue;
    if (seenDigits.has(digits)) continue;
    seenDigits.add(digits);
    out.push(cleaned);
  }
  return out;
}

export function checkEmailSyntax(email: string): {
  syntaxStatus: EmailSyntaxStatus;
  syntaxLabel: string;
} {
  const trimmed = (email || '').trim();
  if (trimmed.length <= 254 && EMAIL_SYNTAX_RE.test(trimmed)) {
    const domain = trimmed.slice(trimmed.lastIndexOf('@') + 1);
    const tld = domain.slice(domain.lastIndexOf('.') + 1);
    if (tld.length >= 2 && !/^\d+$/.test(tld)) {
      return { syntaxStatus: 'valid', syntaxLabel: 'Valid email format' };
    }
  }
  return { syntaxStatus: 'invalid', syntaxLabel: 'Invalid email format' };
}

interface DohResponse {
  Status?: number;
  Answer?: Array<{ type?: number; data?: string }>;
}

async function queryDoh(
  domain: string,
  type: 'MX' | 'A',
  fetchFn: typeof fetch,
): Promise<DohResponse> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4000);
  try {
    const url = `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(domain)}&type=${type}`;
    const res = await fetchFn(url, {
      headers: { Accept: 'application/dns-json' },
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`DoH HTTP ${res.status}`);
    }
    return (await res.json()) as DohResponse;
  } finally {
    clearTimeout(timer);
  }
}

export async function checkMailDomain(
  domain: string,
  fetchFn: typeof fetch = fetch,
): Promise<{ status: MailDomainStatus; detail: string }> {
  const normalized = (domain || '').trim().toLowerCase().replace(/\.$/, '');
  if (!normalized || !normalized.includes('.')) {
    return { status: 'no_mail_records', detail: 'Invalid domain name for DNS lookup.' };
  }

  try {
    const mxData = await queryDoh(normalized, 'MX', fetchFn);
    if (mxData.Status === 3) {
      return {
        status: 'no_mail_records',
        detail: 'Domain does not exist in DNS (NXDOMAIN).',
      };
    }
    const mxAnswers = (mxData.Answer ?? []).filter((a) => a.type === 15 && a.data);
    if (mxData.Status === 0 && mxAnswers.length > 0) {
      const sample = mxAnswers[0].data!.trim().replace(/\.$/, '');
      return {
        status: 'mx_found',
        detail: `MX record published (${sample}${mxAnswers.length > 1 ? ` +${mxAnswers.length - 1} more` : ''}).`,
      };
    }

    const aData = await queryDoh(normalized, 'A', fetchFn);
    const aAnswers = (aData.Answer ?? []).filter((a) => a.type === 1 && a.data);
    if (aData.Status === 0 && aAnswers.length > 0) {
      return {
        status: 'a_record_only',
        detail: 'No MX record published; domain has an A record only.',
      };
    }

    return {
      status: 'no_mail_records',
      detail: 'No MX or A mail records published for this domain.',
    };
  } catch {
    return {
      status: 'lookup_failed',
      detail: 'Mail domain DNS lookup failed or timed out. Retry later.',
    };
  }
}

export interface ContactTokenPayload {
  websiteUrl: string;
  sourceUrls: string[];
}

function canonicalPayload(payload: ContactTokenPayload): string {
  const uniqueSources = Array.from(new Set(payload.sourceUrls.map((u) => u.trim()).filter(Boolean))).sort();
  return JSON.stringify({
    websiteUrl: payload.websiteUrl.trim(),
    sourceUrls: uniqueSources,
  });
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function deriveHmacKey(secret: string): Promise<CryptoKey> {
  const enc = new TextEncoder();
  const digest = await crypto.subtle.digest('SHA-256', enc.encode(`contact-token::${secret}`));
  return crypto.subtle.importKey('raw', digest, { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
  ]);
}

export async function signContactToken(
  payload: ContactTokenPayload,
  secret: string,
): Promise<string> {
  const key = await deriveHmacKey(secret);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(canonicalPayload(payload)));
  return bytesToBase64Url(new Uint8Array(sig));
}

export async function verifyContactToken(
  token: string,
  expectedPayload: ContactTokenPayload,
  secret: string,
): Promise<boolean> {
  if (!token || typeof token !== 'string' || !secret) return false;
  const expected = await signContactToken(expectedPayload, secret);
  if (token.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < token.length; i++) {
    diff |= token.charCodeAt(i) ^ expected.charCodeAt(i);
  }
  return diff === 0;
}
