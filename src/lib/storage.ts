import { mergeProspectIntoSaved } from '../../shared/dedupe';
import type {
  ExporterProfile,
  OutreachDraft,
  OutreachRecord,
  Prospect,
  SavedBuyer,
  SearchHistoryEntry,
  StorageStatus,
} from '../../shared/types';

const DEFAULT_DB_NAME = 'india-export-buyer-finder';
const DB_VERSION = 1;

const STORES = {
  savedBuyers: 'savedBuyers',
  searchHistory: 'searchHistory',
  drafts: 'drafts',
  outreachHistory: 'outreachHistory',
  exporterProfile: 'exporterProfile',
} as const;

export const EMPTY_EXPORTER_PROFILE: ExporterProfile = {
  senderName: '',
  companyName: '',
  cityState: 'India',
  website: '',
  phone: '',
};

export interface PersistedState {
  status: StorageStatus;
  savedBuyers: SavedBuyer[];
  searchHistory: SearchHistoryEntry[];
  drafts: OutreachDraft[];
  outreachHistory: OutreachRecord[];
  exporterProfile: ExporterProfile;
}

export interface BuyerStore {
  loadAllState(): Promise<PersistedState>;
  saveBuyer(prospect: Prospect, notes?: string): Promise<{ buyers: SavedBuyer[]; merged: boolean; buyer: SavedBuyer }>;
  removeSavedBuyer(buyerId: string): Promise<SavedBuyer[]>;
  clearSavedBuyers(): Promise<void>;
  addSearchHistory(entry: SearchHistoryEntry): Promise<SearchHistoryEntry[]>;
  clearSearchHistory(): Promise<void>;
  saveDraft(draft: OutreachDraft): Promise<OutreachDraft[]>;
  deleteDraft(draftId: string): Promise<OutreachDraft[]>;
  recordOutreach(record: OutreachRecord): Promise<OutreachRecord[]>;
  saveExporterProfile(profile: ExporterProfile): Promise<ExporterProfile>;
}

interface StoreOptions {
  idbFactory?: IDBFactory;
  dbName?: string;
}

function requestToPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });
}

export function createBuyerStore(options: StoreOptions = {}): BuyerStore {
  const dbName = options.dbName ?? DEFAULT_DB_NAME;
  let dbPromise: Promise<IDBDatabase> | null = null;
  let memoryMode = false;
  let memoryWarning: string | undefined;

  // In-memory fallback used only when browser storage is blocked or unavailable
  const memory = {
    savedBuyers: [] as SavedBuyer[],
    searchHistory: [] as SearchHistoryEntry[],
    drafts: [] as OutreachDraft[],
    outreachHistory: [] as OutreachRecord[],
    exporterProfile: { ...EMPTY_EXPORTER_PROFILE },
  };

  function getStatus(): StorageStatus {
    return memoryMode
      ? {
          mode: 'memory_fallback',
          warning:
            memoryWarning ??
            'Browser storage is blocked or unavailable. Changes will be kept only until this tab closes; export CSV to keep your shortlist.',
        }
      : { mode: 'indexeddb' };
  }

  function enterMemoryFallback(err: unknown): void {
    memoryMode = true;
    const msg = err instanceof Error ? err.message : '';
    memoryWarning = msg
      ? `Browser storage is blocked or unavailable (${msg}). Changes stay only for this session — export CSV to save your shortlist.`
      : undefined;
  }

  async function openDb(): Promise<IDBDatabase | null> {
    if (memoryMode) return null;
    if (dbPromise) return dbPromise;

    const factory =
      options.idbFactory ?? (typeof indexedDB !== 'undefined' ? indexedDB : undefined);
    if (!factory) {
      enterMemoryFallback(new Error('IndexedDB unavailable'));
      return null;
    }

    try {
      dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
        let req: IDBOpenDBRequest;
        try {
          req = factory.open(dbName, DB_VERSION);
        } catch (err) {
          reject(err);
          return;
        }
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORES.savedBuyers)) {
            db.createObjectStore(STORES.savedBuyers, { keyPath: 'id' });
          }
          if (!db.objectStoreNames.contains(STORES.searchHistory)) {
            db.createObjectStore(STORES.searchHistory, { keyPath: 'id' });
          }
          if (!db.objectStoreNames.contains(STORES.drafts)) {
            db.createObjectStore(STORES.drafts, { keyPath: 'id' });
          }
          if (!db.objectStoreNames.contains(STORES.outreachHistory)) {
            db.createObjectStore(STORES.outreachHistory, { keyPath: 'id' });
          }
          if (!db.objectStoreNames.contains(STORES.exporterProfile)) {
            db.createObjectStore(STORES.exporterProfile, { keyPath: 'id' });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error ?? new Error('Unable to open IndexedDB'));
        req.onblocked = () => reject(new Error('IndexedDB blocked by another tab'));
      });
      return await dbPromise;
    } catch (err) {
      dbPromise = null;
      enterMemoryFallback(err);
      return null;
    }
  }

  async function getAll<T>(storeName: string): Promise<T[]> {
    const db = await openDb();
    if (!db) return [];
    const tx = db.transaction(storeName, 'readonly');
    const result = await requestToPromise<T[]>(tx.objectStore(storeName).getAll());
    await txDone(tx);
    return result;
  }

  return {
    async loadAllState(): Promise<PersistedState> {
      const db = await openDb();
      if (!db) {
        return {
          status: getStatus(),
          savedBuyers: [...memory.savedBuyers],
          searchHistory: [...memory.searchHistory],
          drafts: [...memory.drafts],
          outreachHistory: [...memory.outreachHistory],
          exporterProfile: { ...memory.exporterProfile },
        };
      }

      try {
        const [savedBuyers, searchHistory, drafts, outreachHistory, profiles] =
          await Promise.all([
            getAll<SavedBuyer>(STORES.savedBuyers),
            getAll<SearchHistoryEntry>(STORES.searchHistory),
            getAll<OutreachDraft>(STORES.drafts),
            getAll<OutreachRecord>(STORES.outreachHistory),
            getAll<ExporterProfile & { id: string }>(STORES.exporterProfile),
          ]);

        savedBuyers.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
        searchHistory.sort((a, b) => b.checkedAt.localeCompare(a.checkedAt));
        drafts.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
        outreachHistory.sort((a, b) => b.sentAt.localeCompare(a.sentAt));

        const profileRow = profiles.find((p) => p.id === 'default');
        const exporterProfile: ExporterProfile = profileRow
          ? {
              senderName: profileRow.senderName ?? '',
              companyName: profileRow.companyName ?? '',
              cityState: profileRow.cityState ?? 'India',
              website: profileRow.website ?? '',
              phone: profileRow.phone ?? '',
            }
          : { ...EMPTY_EXPORTER_PROFILE };

        memory.savedBuyers = savedBuyers;
        memory.searchHistory = searchHistory;
        memory.drafts = drafts;
        memory.outreachHistory = outreachHistory;
        memory.exporterProfile = exporterProfile;

        return {
          status: getStatus(),
          savedBuyers,
          searchHistory,
          drafts,
          outreachHistory,
          exporterProfile,
        };
      } catch (err) {
        enterMemoryFallback(err);
        return {
          status: getStatus(),
          savedBuyers: [...memory.savedBuyers],
          searchHistory: [...memory.searchHistory],
          drafts: [...memory.drafts],
          outreachHistory: [...memory.outreachHistory],
          exporterProfile: { ...memory.exporterProfile },
        };
      }
    },

    async saveBuyer(prospect, notes) {
      const db = await openDb();
      const current = db ? await getAll<SavedBuyer>(STORES.savedBuyers) : memory.savedBuyers;
      const result = mergeProspectIntoSaved(current, prospect, new Date().toISOString(), notes);
      memory.savedBuyers = result.list;

      if (db) {
        try {
          const tx = db.transaction(STORES.savedBuyers, 'readwrite');
          tx.objectStore(STORES.savedBuyers).put(result.buyer);
          await txDone(tx);
        } catch (err) {
          enterMemoryFallback(err);
        }
      }
      return { buyers: result.list, merged: result.merged, buyer: result.buyer };
    },

    async removeSavedBuyer(buyerId) {
      const db = await openDb();
      memory.savedBuyers = memory.savedBuyers.filter((b) => b.id !== buyerId);
      if (db) {
        try {
          const tx = db.transaction(STORES.savedBuyers, 'readwrite');
          tx.objectStore(STORES.savedBuyers).delete(buyerId);
          await txDone(tx);
        } catch (err) {
          enterMemoryFallback(err);
        }
      }
      return [...memory.savedBuyers];
    },

    async clearSavedBuyers() {
      const db = await openDb();
      memory.savedBuyers = [];
      if (db) {
        try {
          const tx = db.transaction(STORES.savedBuyers, 'readwrite');
          tx.objectStore(STORES.savedBuyers).clear();
          await txDone(tx);
        } catch (err) {
          enterMemoryFallback(err);
        }
      }
    },

    async addSearchHistory(entry) {
      const db = await openDb();
      const next = [entry, ...memory.searchHistory.filter((h) => h.id !== entry.id)].slice(0, 30);
      memory.searchHistory = next;
      if (db) {
        try {
          const tx = db.transaction(STORES.searchHistory, 'readwrite');
          const store = tx.objectStore(STORES.searchHistory);
          store.put(entry);
          await txDone(tx);
        } catch (err) {
          enterMemoryFallback(err);
        }
      }
      return [...next];
    },

    async clearSearchHistory() {
      const db = await openDb();
      memory.searchHistory = [];
      if (db) {
        try {
          const tx = db.transaction(STORES.searchHistory, 'readwrite');
          tx.objectStore(STORES.searchHistory).clear();
          await txDone(tx);
        } catch (err) {
          enterMemoryFallback(err);
        }
      }
    },

    async saveDraft(draft) {
      const db = await openDb();
      const next = [draft, ...memory.drafts.filter((d) => d.id !== draft.id)];
      next.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      memory.drafts = next;
      if (db) {
        try {
          const tx = db.transaction(STORES.drafts, 'readwrite');
          tx.objectStore(STORES.drafts).put(draft);
          await txDone(tx);
        } catch (err) {
          enterMemoryFallback(err);
        }
      }
      return [...next];
    },

    async deleteDraft(draftId) {
      const db = await openDb();
      memory.drafts = memory.drafts.filter((d) => d.id !== draftId);
      if (db) {
        try {
          const tx = db.transaction(STORES.drafts, 'readwrite');
          tx.objectStore(STORES.drafts).delete(draftId);
          await txDone(tx);
        } catch (err) {
          enterMemoryFallback(err);
        }
      }
      return [...memory.drafts];
    },

    async recordOutreach(record) {
      const db = await openDb();
      const next = [record, ...memory.outreachHistory.filter((r) => r.id !== record.id)];
      next.sort((a, b) => b.sentAt.localeCompare(a.sentAt));
      memory.outreachHistory = next;
      if (db) {
        try {
          const tx = db.transaction(STORES.outreachHistory, 'readwrite');
          tx.objectStore(STORES.outreachHistory).put(record);
          await txDone(tx);
        } catch (err) {
          enterMemoryFallback(err);
        }
      }
      return [...next];
    },

    async saveExporterProfile(profile) {
      const db = await openDb();
      memory.exporterProfile = { ...profile };
      if (db) {
        try {
          const tx = db.transaction(STORES.exporterProfile, 'readwrite');
          tx.objectStore(STORES.exporterProfile).put({ id: 'default', ...profile });
          await txDone(tx);
        } catch (err) {
          enterMemoryFallback(err);
        }
      }
      return { ...profile };
    },
  };
}

export const buyerStore = createBuyerStore();
