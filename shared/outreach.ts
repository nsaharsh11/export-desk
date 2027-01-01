import type { OutreachOutcome } from './types';

export interface MimeAttachment {
  filename: string;
  mimeType: string;
  data: Uint8Array;
}

export interface MimeMessageInput {
  to: string;
  subject: string;
  body: string;
  from?: string;
  attachment?: MimeAttachment;
}

function stripHeaderNewlines(value: string): string {
  return value.replace(/[\r\n]+/g, '').trim();
}

function sanitizeFilename(name: string): string {
  return name.replace(/["\\\r\n]+/g, '_').trim() || 'attachment.pdf';
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

function wrapBase64(b64: string, width = 76): string {
  const lines: string[] = [];
  for (let i = 0; i < b64.length; i += width) {
    lines.push(b64.slice(i, i + width));
  }
  return lines.join('\r\n');
}

function toBase64Url(str: string): string {
  const bytes = new TextEncoder().encode(str);
  return bytesToBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function encodeSubjectHeader(subject: string): string {
  const cleaned = stripHeaderNewlines(subject);
  if (/^[\x20-\x7E]*$/.test(cleaned)) {
    return cleaned;
  }
  const b64 = bytesToBase64(new TextEncoder().encode(cleaned));
  return `=?UTF-8?B?${b64}?=`;
}

export function buildMimeMessage(input: MimeMessageInput): string {
  const to = stripHeaderNewlines(input.to);
  const subject = encodeSubjectHeader(input.subject);
  const bodyB64 = wrapBase64(bytesToBase64(new TextEncoder().encode(input.body || '')));

  const headers: string[] = ['MIME-Version: 1.0', `To: ${to}`];
  if (input.from) {
    headers.push(`From: ${stripHeaderNewlines(input.from)}`);
  }
  headers.push(`Subject: ${subject}`);

  if (!input.attachment) {
    const raw = [
      ...headers,
      'Content-Type: text/plain; charset="UTF-8"',
      'Content-Transfer-Encoding: base64',
      '',
      bodyB64,
    ].join('\r\n');
    return toBase64Url(raw);
  }

  const boundary = `----=_Part_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  const filename = sanitizeFilename(input.attachment.filename);
  const mimeType = stripHeaderNewlines(input.attachment.mimeType || 'application/pdf');
  const fileB64 = wrapBase64(bytesToBase64(input.attachment.data));

  const raw = [
    ...headers,
    `Content-Type: multipart/mixed; boundary="${boundary}"`,
    '',
    `--${boundary}`,
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    bodyB64,
    '',
    `--${boundary}`,
    `Content-Type: ${mimeType}; name="${filename}"`,
    `Content-Disposition: attachment; filename="${filename}"`,
    'Content-Transfer-Encoding: base64',
    '',
    fileB64,
    '',
    `--${boundary}--`,
  ].join('\r\n');

  return toBase64Url(raw);
}

export type GmailSendResult =
  | { outcome: Extract<OutreachOutcome, 'sent'>; gmailMessageId: string }
  | { outcome: Extract<OutreachOutcome, 'failed'>; statusCode?: number; errorMessage: string }
  | { outcome: Extract<OutreachOutcome, 'uncertain'>; errorMessage: string };

export async function sendViaGmailApi(params: {
  accessToken: string;
  rawMime: string;
  fetchFn?: typeof fetch;
}): Promise<GmailSendResult> {
  const fetchFn = params.fetchFn ?? fetch;
  try {
    const res = await fetchFn('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${params.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ raw: params.rawMime }),
    });

    let data: { id?: unknown; error?: { message?: string } } | null = null;
    try {
      data = (await res.json()) as { id?: unknown; error?: { message?: string } };
    } catch {
      data = null;
    }

    if (res.ok && data && typeof data.id === 'string' && data.id.trim().length > 0) {
      return { outcome: 'sent', gmailMessageId: data.id.trim() };
    }

    const msg =
      data?.error?.message ||
      (res.ok
        ? 'Gmail returned an unexpected response without a message ID.'
        : `Gmail rejected the request (HTTP ${res.status}).`);

    return {
      outcome: 'failed',
      statusCode: res.status,
      errorMessage: msg,
    };
  } catch (err) {
    const detail = err instanceof Error ? err.message : 'Network error';
    return {
      outcome: 'uncertain',
      errorMessage: `Send outcome uncertain (${detail}). Check your Gmail Sent folder before retrying to avoid duplicate emails.`,
    };
  }
}
