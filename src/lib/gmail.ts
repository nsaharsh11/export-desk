import {
  buildMimeMessage,
  sendViaGmailApi,
  type GmailSendResult,
  type MimeAttachment,
} from '../../shared/outreach';

const GMAIL_SEND_SCOPE = 'https://www.googleapis.com/auth/gmail.send';
const GIS_SCRIPT_URL = 'https://accounts.google.com/gsi/client';

interface GisTokenResponse {
  access_token?: string;
  expires_in?: number;
  error?: string;
  error_description?: string;
}

interface GisTokenClient {
  requestAccessToken(options?: { prompt?: string }): void;
}

interface GoogleAccountsGlobal {
  accounts?: {
    oauth2?: {
      initTokenClient(config: {
        client_id: string;
        scope: string;
        callback: (res: GisTokenResponse) => void;
        error_callback?: (err: { type?: string; message?: string }) => void;
      }): GisTokenClient;
      revoke?: (token: string, done: () => void) => void;
    };
  };
}

// Kept strictly in memory — never persisted to localStorage, sessionStorage, or IndexedDB
let inMemoryToken: string | null = null;
let tokenExpiresAt = 0;
let gisLoadPromise: Promise<void> | null = null;

export function getGoogleClientId(): string {
  return (import.meta.env.VITE_GOOGLE_CLIENT_ID ?? '').trim();
}

export function isGmailConfigured(): boolean {
  return getGoogleClientId().length > 0;
}

export function getGmailAuthState(): { connected: boolean; expiresAt: number | null } {
  if (!inMemoryToken || Date.now() >= tokenExpiresAt) {
    inMemoryToken = null;
    tokenExpiresAt = 0;
    return { connected: false, expiresAt: null };
  }
  return { connected: true, expiresAt: tokenExpiresAt };
}

function loadGisScript(): Promise<void> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('Google sign-in requires a browser environment.'));
  }
  const win = window as unknown as { google?: GoogleAccountsGlobal };
  if (win.google?.accounts?.oauth2) {
    return Promise.resolve();
  }
  if (gisLoadPromise) return gisLoadPromise;

  gisLoadPromise = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector(`script[src="${GIS_SCRIPT_URL}"]`);
    if (existing) {
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener('error', () => reject(new Error('Failed to load Google Identity Services.')), {
        once: true,
      });
      return;
    }
    const script = document.createElement('script');
    script.src = GIS_SCRIPT_URL;
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => {
      gisLoadPromise = null;
      reject(new Error('Failed to load Google Identity Services. Check network/ad-blocker settings.'));
    };
    document.head.appendChild(script);
  });
  return gisLoadPromise;
}

export async function connectGmail(): Promise<{ ok: true } | { ok: false; error: string }> {
  const clientId = getGoogleClientId();
  if (!clientId) {
    return {
      ok: false,
      error:
        'Gmail sending is not configured for this deployment (missing VITE_GOOGLE_CLIENT_ID). You can still edit and copy drafts.',
    };
  }

  try {
    await loadGisScript();
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Unable to load Google sign-in.',
    };
  }

  const win = window as unknown as { google?: GoogleAccountsGlobal };
  const oauth2 = win.google?.accounts?.oauth2;
  if (!oauth2) {
    return {
      ok: false,
      error: 'Google Identity Services did not initialize properly. You can still edit and copy drafts.',
    };
  }

  return new Promise((resolve) => {
    let settled = false;
    const finish = (result: { ok: true } | { ok: false; error: string }) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };

    const client = oauth2.initTokenClient({
      client_id: clientId,
      scope: GMAIL_SEND_SCOPE,
      callback: (response) => {
        if (response.error || !response.access_token) {
          finish({
            ok: false,
            error:
              response.error_description ||
              response.error ||
              'Authorization cancelled or no access token returned.',
          });
          return;
        }
        inMemoryToken = response.access_token;
        const expiresInSec = typeof response.expires_in === 'number' ? response.expires_in : 3500;
        tokenExpiresAt = Date.now() + Math.max(60, expiresInSec - 30) * 1000;
        finish({ ok: true });
      },
      error_callback: (err) => {
        if (err.type === 'popup_closed') {
          finish({ ok: false, error: 'Google sign-in popup was closed before completing authorization.' });
          return;
        }
        finish({
          ok: false,
          error: err.message || 'Google authorization failed. You can still edit and copy your draft.',
        });
      },
    });

    try {
      client.requestAccessToken({ prompt: 'consent' });
    } catch (err) {
      finish({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to open Google consent prompt.',
      });
    }
  });
}

export function disconnectGmail(): void {
  const token = inMemoryToken;
  inMemoryToken = null;
  tokenExpiresAt = 0;
  if (token && typeof window !== 'undefined') {
    const win = window as unknown as { google?: GoogleAccountsGlobal };
    win.google?.accounts?.oauth2?.revoke?.(token, () => {});
  }
}

export async function sendDraftViaGmail(params: {
  to: string;
  subject: string;
  body: string;
  attachment?: MimeAttachment;
}): Promise<GmailSendResult> {
  const state = getGmailAuthState();
  if (!state.connected || !inMemoryToken) {
    return {
      outcome: 'failed',
      errorMessage: 'Gmail is not connected. Connect your Gmail account with send-only permission before sending.',
    };
  }
  const rawMime = buildMimeMessage({
    to: params.to,
    subject: params.subject,
    body: params.body,
    attachment: params.attachment,
  });
  return sendViaGmailApi({ accessToken: inMemoryToken, rawMime });
}
