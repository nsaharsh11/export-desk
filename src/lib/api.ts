import type {
  ContactCheckRequest,
  ContactCheckResponse,
  SearchRequest,
  SearchResponse,
} from '../../shared/types';
import { buildManualResearchLinks } from '../../shared/validation';
import { CONTACT_VERIFICATION_DISCLAIMER } from '../../shared/contacts';

export async function searchBuyers(
  req: SearchRequest,
  signal?: AbortSignal,
): Promise<SearchResponse> {
  const res = await fetch('/api/search', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(req),
    signal,
  });

  let data: SearchResponse | null = null;
  try {
    data = (await res.json()) as SearchResponse;
  } catch {
    data = null;
  }

  if (data && typeof data.status === 'string') {
    return data;
  }

  return {
    status: 'upstream_error',
    checkedAt: new Date().toISOString(),
    query: req,
    directMatches: [],
    relatedProspects: [],
    warnings: [],
    suggestions: [],
    message: `Unexpected server response (HTTP ${res.status}). Use the manual research links below.`,
    manualLinks: buildManualResearchLinks(req),
  };
}

export async function checkBuyerContacts(
  req: ContactCheckRequest,
  signal?: AbortSignal,
): Promise<ContactCheckResponse> {
  const res = await fetch('/api/contacts', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(req),
    signal,
  });

  let data: ContactCheckResponse | null = null;
  try {
    data = (await res.json()) as ContactCheckResponse;
  } catch {
    data = null;
  }

  if (data && typeof data.status === 'string') {
    return data;
  }

  return {
    status: 'upstream_error',
    checkedAt: new Date().toISOString(),
    websiteUrl: req.websiteUrl,
    emails: [],
    phones: [],
    disclaimer: CONTACT_VERIFICATION_DISCLAIMER,
    message: `Unexpected server response (HTTP ${res.status}). Visit the company website directly.`,
  };
}
