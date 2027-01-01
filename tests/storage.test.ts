import { describe, it, expect, beforeEach } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { createBuyerStore } from '../src/lib/storage';
import type { Prospect } from '../shared/types';

function makeProspect(overrides: Partial<Prospect> = {}): Prospect {
  return {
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
    matchReason: 'Retail store stocking singing bowls.',
    evidenceSnippet: 'Wholesale singing bowls',
    productQuery: 'singing bowls',
    checkedAt: '2027-01-01T00:00:00.000Z',
    contactAvailability: 'website_only',
    emails: [],
    phones: [],
    ...overrides,
  };
}

describe('IndexedDB storage and blocked-storage fallback', () => {
  let factory: IDBFactory;

  beforeEach(() => {
    factory = new IDBFactory();
  });

  it('merges duplicate saves, persists across reopen, and isolates separate browser profiles', async () => {
    const storeA = createBuyerStore({ idbFactory: factory, dbName: 'profile-a' });
    const first = await storeA.saveBuyer(makeProspect());
    expect(first.merged).toBe(false);
    expect(first.buyers).toHaveLength(1);

    const second = await storeA.saveBuyer(
      makeProspect({ id: 'p-dup', sourceUrls: ['https://lotus.example/wholesale'] }),
    );
    expect(second.merged).toBe(true);
    expect(second.buyers).toHaveLength(1);
    expect(second.buyers[0].sourceUrls).toHaveLength(2);

    await storeA.saveDraft({
      id: 'draft-1',
      buyerId: second.buyers[0].id,
      buyerName: 'Lotus Imports',
      websiteUrl: 'https://lotus.example',
      to: 'sales@lotus.example',
      subject: 'Wholesale inquiry',
      body: 'Hello team',
      lastAttachmentName: 'brochure.pdf',
      updatedAt: '2027-01-01T00:05:00.000Z',
    });

    // Reopen same database (simulating page reload)
    const reopened = createBuyerStore({ idbFactory: factory, dbName: 'profile-a' });
    const state = await reopened.loadAllState();
    expect(state.status.mode).toBe('indexeddb');
    expect(state.savedBuyers).toHaveLength(1);
    expect(state.drafts).toHaveLength(1);
    expect(state.drafts[0].lastAttachmentName).toBe('brochure.pdf');

    // Separate database (simulating a fresh browser profile) starts empty
    const profileB = createBuyerStore({ idbFactory: factory, dbName: 'profile-b' });
    const stateB = await profileB.loadAllState();
    expect(stateB.savedBuyers).toEqual([]);
    expect(stateB.drafts).toEqual([]);
    expect(stateB.searchHistory).toEqual([]);
    expect(stateB.outreachHistory).toEqual([]);
  });

  it('falls back cleanly to in-memory storage when IndexedDB is blocked', async () => {
    const blockedFactory = {
      open() {
        throw new Error('SecurityError: IndexedDB access denied');
      },
    } as unknown as IDBFactory;

    const store = createBuyerStore({ idbFactory: blockedFactory, dbName: 'blocked' });
    const state = await store.loadAllState();
    expect(state.status.mode).toBe('memory_fallback');
    expect(state.status.warning).toMatch(/blocked|unavailable/i);

    const saved = await store.saveBuyer(makeProspect());
    expect(saved.buyers).toHaveLength(1);
    const reloaded = await store.loadAllState();
    expect(reloaded.savedBuyers).toHaveLength(1);
  });
});
