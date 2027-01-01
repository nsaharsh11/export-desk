import type { Prospect, SavedBuyer } from './types';

export function normalizeWebsiteHost(url: string): string {
  try {
    const parsed = new URL(url);
    return parsed.hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return url
      .toLowerCase()
      .replace(/^https?:\/\//, '')
      .replace(/^www\./, '')
      .split(/[/?#]/)[0]
      .trim();
  }
}

export function normalizeLocationKey(locationText: string, country: string): string {
  const combined = `${locationText || ''} ${country || ''}`.toLowerCase();
  return combined
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter((token, idx, arr) => token.length > 0 && arr.indexOf(token) === idx)
    .join('-');
}

export function getBuyerDedupeKey(
  websiteUrl: string,
  locationText: string,
  country: string,
): string {
  const host = normalizeWebsiteHost(websiteUrl);
  const loc = normalizeLocationKey(locationText, country) || 'unspecified';
  return `${host}::${loc}`;
}

function mergeUniqueStrings(a: string[], b: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of [...a, ...b]) {
    const cleaned = item.trim();
    if (!cleaned || seen.has(cleaned)) continue;
    seen.add(cleaned);
    out.push(cleaned);
  }
  return out;
}

function mergeEmails(existing: Prospect['emails'], incoming: Prospect['emails']): Prospect['emails'] {
  const map = new Map<string, Prospect['emails'][number]>();
  for (const item of existing) {
    map.set(item.email.toLowerCase(), item);
  }
  for (const item of incoming) {
    const key = item.email.toLowerCase();
    const prev = map.get(key);
    if (!prev || (prev.domainStatus === 'not_checked' && item.domainStatus !== 'not_checked')) {
      map.set(key, item);
    }
  }
  return Array.from(map.values());
}

function mergePhones(existing: Prospect['phones'], incoming: Prospect['phones']): Prospect['phones'] {
  const map = new Map<string, Prospect['phones'][number]>();
  for (const item of [...existing, ...incoming]) {
    const key = item.phone.replace(/\D+/g, '');
    if (key && !map.has(key)) {
      map.set(key, item);
    }
  }
  return Array.from(map.values());
}

export function mergeProspectFields(existing: Prospect, incoming: Prospect): Prospect {
  const preferDirect = existing.matchKind === 'direct' || incoming.matchKind === 'direct';
  const matchKind = preferDirect ? 'direct' : 'related';
  const chosenBase =
    incoming.matchKind === 'direct' && existing.matchKind === 'related' ? incoming : existing;
  const signedSources = [chosenBase, incoming, existing].find(
    (prospect) => prospect.contactToken && prospect.websiteUrl === chosenBase.websiteUrl,
  );
  const assessmentSources = [existing, incoming].filter((prospect) => prospect.matchKind === matchKind);
  const assessmentsByUrl = new Map(assessmentSources.flatMap((prospect) =>
    (prospect.pageAssessments ?? []).map((assessment) => [assessment.url, assessment] as const)));
  const pageAssessments = [...assessmentsByUrl.values()];

  const emails = mergeEmails(existing.emails, incoming.emails);
  const phones = mergePhones(existing.phones, incoming.phones);
  const contactAvailability =
    existing.contactAvailability === 'contacts_checked' ||
    incoming.contactAvailability === 'contacts_checked'
      ? 'contacts_checked'
      : emails.length > 0 || phones.length > 0
        ? 'snippet_contact'
        : 'website_only';

  return {
    ...chosenBase,
    id: existing.id,
    dedupeKey: existing.dedupeKey,
    matchKind,
    sourceUrls: signedSources?.sourceUrls ?? mergeUniqueStrings(existing.sourceUrls, incoming.sourceUrls),
    emails,
    phones,
    contactAvailability,
    contactPageUrl: incoming.contactPageUrl ?? existing.contactPageUrl,
    contactsCheckedAt: incoming.contactsCheckedAt ?? existing.contactsCheckedAt,
    contactDisclaimer: incoming.contactDisclaimer ?? existing.contactDisclaimer,
    contactToken: signedSources?.contactToken,
    ...(pageAssessments.length ? {
      pageAssessments,
      aiReview: pageAssessments.some((assessment) => assessment.status === 'supported' &&
        assessment.matchKind === matchKind) ? 'supported' : 'needs_review',
    } : {}),
    checkedAt: incoming.checkedAt > existing.checkedAt ? incoming.checkedAt : existing.checkedAt,
    locationStatus:
      existing.locationStatus === 'confirmed' || incoming.locationStatus === 'confirmed'
        ? 'confirmed'
        : 'uncertain',
    locationNote:
      existing.locationStatus === 'confirmed' ? existing.locationNote : incoming.locationNote,
  };
}

export function mergeProspectIntoSaved(
  existingList: SavedBuyer[],
  incoming: Prospect,
  nowIso: string = new Date().toISOString(),
  notes?: string,
): { list: SavedBuyer[]; merged: boolean; buyer: SavedBuyer } {
  const dedupeKey =
    incoming.dedupeKey ||
    getBuyerDedupeKey(incoming.websiteUrl, incoming.locationText, incoming.country);
  const normalizedIncoming: Prospect = { ...incoming, dedupeKey };

  const idx = existingList.findIndex((b) => b.dedupeKey === dedupeKey);
  if (idx >= 0) {
    const existing = existingList[idx];
    const mergedProspect = mergeProspectFields(existing, normalizedIncoming);
    const updated: SavedBuyer = {
      ...mergedProspect,
      savedAt: existing.savedAt,
      updatedAt: nowIso,
      notes: notes !== undefined ? notes : existing.notes,
    };
    const next = existingList.map((item, i) => (i === idx ? updated : item));
    next.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    return { list: next, merged: true, buyer: updated };
  }

  const created: SavedBuyer = {
    ...normalizedIncoming,
    savedAt: nowIso,
    updatedAt: nowIso,
    notes: notes ?? '',
  };
  const next = [created, ...existingList];
  next.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return { list: next, merged: false, buyer: created };
}

export interface RepeatedEmailEntry {
  buyerId: string;
  companyName: string;
  locationText: string;
}

export function findRepeatedEmails(
  savedBuyers: SavedBuyer[],
): Record<string, RepeatedEmailEntry[]> {
  const map = new Map<string, RepeatedEmailEntry[]>();
  for (const buyer of savedBuyers) {
    const seenForBuyer = new Set<string>();
    for (const c of buyer.emails) {
      const key = c.email.trim().toLowerCase();
      if (!key || seenForBuyer.has(key)) continue;
      seenForBuyer.add(key);
      const list = map.get(key) ?? [];
      list.push({
        buyerId: buyer.id,
        companyName: buyer.companyName,
        locationText: buyer.locationText,
      });
      map.set(key, list);
    }
  }

  const repeated: Record<string, RepeatedEmailEntry[]> = {};
  for (const [email, entries] of map.entries()) {
    if (entries.length > 1) {
      repeated[email] = entries;
    }
  }
  return repeated;
}
