import { extractEmailsFromText, extractPhonesFromText } from './contacts';
import { isSafePublicHttpUrl } from './validation';

export interface ExtractedHtmlData {
  title: string;
  description: string;
  text: string;
  emails: string[];
  phones: string[];
  contactPageUrl?: string;
}

const MAX_HTML_BYTES = 350_000;

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/gi, '&')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&ndash;/gi, '–')
    .replace(/&mdash;/gi, '—')
    .replace(/&#(\d+);/g, (_, num) => {
      const code = Number.parseInt(num, 10);
      return Number.isFinite(code) && code > 0 && code < 0x10ffff
        ? String.fromCodePoint(code)
        : ' ';
    });
}

function stripTagsToText(html: string): string {
  return decodeHtmlEntities(
    html
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
      .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, ' ')
      .replace(/<svg\b[^>]*>[\s\S]*?<\/svg>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' '),
  ).trim();
}

function extractJsonLdContacts(html: string): { emails: string[]; phones: string[] } {
  const emails: string[] = [];
  const phones: string[] = [];
  const blockRe = /<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let match: RegExpExecArray | null;
  while ((match = blockRe.exec(html)) !== null) {
    const raw = match[1];
    const emailRe = /"email"\s*:\s*"([^"]+)"/gi;
    let em: RegExpExecArray | null;
    while ((em = emailRe.exec(raw)) !== null) {
      emails.push(em[1].replace(/^mailto:/i, '').trim());
    }
    const telRe = /"telephone"\s*:\s*"([^"]+)"/gi;
    let tm: RegExpExecArray | null;
    while ((tm = telRe.exec(raw)) !== null) {
      phones.push(tm[1].trim());
    }
  }
  return { emails, phones };
}

function extractLinkContacts(html: string): { emails: string[]; phones: string[] } {
  const emails: string[] = [];
  const phones: string[] = [];

  const mailtoRe = /href\s*=\s*["']mailto:([^"'?#]+)/gi;
  let mm: RegExpExecArray | null;
  while ((mm = mailtoRe.exec(html)) !== null) {
    try {
      emails.push(decodeURIComponent(mm[1]).trim());
    } catch {
      emails.push(mm[1].trim());
    }
  }

  const telRe = /href\s*=\s*["']tel:([^"']+)/gi;
  let tm: RegExpExecArray | null;
  while ((tm = telRe.exec(html)) !== null) {
    try {
      phones.push(decodeURIComponent(tm[1]).trim());
    } catch {
      phones.push(tm[1].trim());
    }
  }

  return { emails, phones };
}

function findSameOriginContactLink(html: string, pageUrl: string): string | undefined {
  let base: URL;
  try {
    base = new URL(pageUrl);
  } catch {
    return undefined;
  }

  const hrefRe = /<a\b[^>]*href\s*=\s*["']([^"'#]+)["'][^>]*>/gi;
  let match: RegExpExecArray | null;
  let fallbackAbout: string | undefined;

  while ((match = hrefRe.exec(html)) !== null) {
    const href = match[1].trim();
    if (/^(mailto:|tel:|javascript:)/i.test(href)) continue;
    let resolved: URL;
    try {
      resolved = new URL(href, base);
    } catch {
      continue;
    }
    if (resolved.origin !== base.origin) continue;
    if (!isSafePublicHttpUrl(resolved.href)) continue;
    const path = resolved.pathname.toLowerCase();
    if (/\/(contact|contact-us|contactus|reach-us|get-in-touch|impressum)\b/.test(path)) {
      return resolved.href;
    }
    if (!fallbackAbout && /\/(about|about-us|wholesale|trade)\b/.test(path)) {
      fallbackAbout = resolved.href;
    }
  }

  return fallbackAbout;
}

export function extractFromHtml(html: string, pageUrl: string): ExtractedHtmlData {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? decodeHtmlEntities(titleMatch[1].replace(/\s+/g, ' ')).trim() : '';

  const descMatch =
    html.match(/<meta\b[^>]*name=["']description["'][^>]*content=["']([\s\S]*?)["'][^>]*>/i) ??
    html.match(/<meta\b[^>]*content=["']([\s\S]*?)["'][^>]*name=["']description["'][^>]*>/i);
  const description = descMatch ? decodeHtmlEntities(descMatch[1].replace(/\s+/g, ' ')).trim() : '';

  const text = stripTagsToText(html);
  const jsonLd = extractJsonLdContacts(html);
  const linkContacts = extractLinkContacts(html);

  const emailPool = [
    ...linkContacts.emails,
    ...jsonLd.emails,
    ...extractEmailsFromText(text),
  ];
  const emails = extractEmailsFromText(emailPool.join(' '));

  const seenPhoneDigits = new Set<string>();
  const phones: string[] = [];
  const pushPhone = (raw: string) => {
    const cleaned = raw.replace(/\s+/g, ' ').trim();
    const digits = cleaned.replace(/\D+/g, '');
    if (digits.length < 7 || digits.length > 15) return;
    if (seenPhoneDigits.has(digits)) return;
    seenPhoneDigits.add(digits);
    phones.push(cleaned);
  };
  for (const p of [...linkContacts.phones, ...jsonLd.phones, ...extractPhonesFromText(text)]) {
    pushPhone(p);
  }

  const contactPageUrl = findSameOriginContactLink(html, pageUrl);

  return {
    title,
    description,
    text,
    emails,
    phones,
    ...(contactPageUrl ? { contactPageUrl } : {}),
  };
}

export async function fetchPublicHtml(
  url: string,
  fetchFn: typeof fetch = fetch,
  timeoutMs = 3500,
): Promise<{ finalUrl: string; html: string } | null> {
  if (!isSafePublicHttpUrl(url)) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetchFn(url, {
      method: 'GET',
      redirect: 'follow',
      headers: {
        'User-Agent': 'ExportBuyerFinder/1.0 (+public-business-check)',
        Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.1',
      },
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const finalUrl = res.url && isSafePublicHttpUrl(res.url) ? res.url : url;
    const contentType = (res.headers.get('content-type') ?? '').toLowerCase();
    if (contentType && !contentType.includes('html') && !contentType.includes('text/plain')) {
      return null;
    }

    const rawText = await res.text();
    const html = rawText.length > MAX_HTML_BYTES ? rawText.slice(0, MAX_HTML_BYTES) : rawText;
    return { finalUrl, html };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
