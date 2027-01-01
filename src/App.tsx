import { useEffect, useMemo, useRef, useState } from 'react';
import { mergeProspectFields } from '../shared/dedupe';
import type {
  ContactCheckResponse,
  ExporterProfile,
  MatchKind,
  OutreachDraft,
  OutreachRecord,
  Prospect,
  SavedBuyer,
  SearchHistoryEntry,
  SearchRequest,
  SearchResponse,
  StorageStatus,
} from '../shared/types';
import { DetailPanel } from './components/DetailPanel';
import { HistoryView } from './components/HistoryView';
import { OutreachView } from './components/OutreachView';
import { ResultList } from './components/ResultList';
import { SavedBuyersView } from './components/SavedBuyersView';
import { SearchForm } from './components/SearchForm';
import { checkBuyerContacts, searchBuyers } from './lib/api';
import { buyerStore, EMPTY_EXPORTER_PROFILE } from './lib/storage';

type NavTab = 'discover' | 'saved' | 'outreach' | 'history';

const DEFAULT_QUERY: SearchRequest = {
  product: '',
  country: '',
  location: '',
  buyerType: 'any',
  relatedTerms: '',
};

export function App() {
  const [nav, setNav] = useState<NavTab>('discover');
  const [storageStatus, setStorageStatus] = useState<StorageStatus>({ mode: 'indexeddb' });
  const [savedBuyers, setSavedBuyers] = useState<SavedBuyer[]>([]);
  const [searchHistory, setSearchHistory] = useState<SearchHistoryEntry[]>([]);
  const [drafts, setDrafts] = useState<OutreachDraft[]>([]);
  const [outreachHistory, setOutreachHistory] = useState<OutreachRecord[]>([]);
  const [exporterProfile, setExporterProfile] = useState<ExporterProfile>(EMPTY_EXPORTER_PROFILE);

  const [currentQuery, setCurrentQuery] = useState<SearchRequest>(DEFAULT_QUERY);
  const [searchResponse, setSearchResponse] = useState<SearchResponse | null>(null);
  const [resultSet, setResultSet] = useState(0);
  const [activeTab, setActiveTab] = useState<MatchKind>('direct');
  const [isSearching, setIsSearching] = useState(false);
  const [searchNotice, setSearchNotice] = useState('');

  const [selectedProspect, setSelectedProspect] = useState<Prospect | null>(null);
  const [draftTargetBuyer, setDraftTargetBuyer] = useState<Prospect | null>(null);
  const [isCheckingContacts, setIsCheckingContacts] = useState(false);
  const [contactError, setContactError] = useState<string | null>(null);
  const [contactMeta, setContactMeta] = useState<ContactCheckResponse | null>(null);

  const searchSeqRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const discoverScrollRef = useRef(0);
  const searchPendingRef = useRef(false);

  useEffect(() => {
    let active = true;
    buyerStore.loadAllState().then((state) => {
      if (!active) return;
      setStorageStatus(state.status);
      setSavedBuyers(state.savedBuyers);
      setSearchHistory(state.searchHistory);
      setDrafts(state.drafts);
      setOutreachHistory(state.outreachHistory);
      setExporterProfile(state.exporterProfile);
    });
    return () => {
      active = false;
      abortRef.current?.abort();
    };
  }, []);

  const savedKeys = useMemo(() => new Set(savedBuyers.map((b) => b.dedupeKey)), [savedBuyers]);

  const handleSearch = async (query: SearchRequest) => {
    if (searchPendingRef.current) return;
    searchPendingRef.current = true;
    setSearchNotice('');
    const previous = query.round ? searchResponse : null;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const seq = ++searchSeqRef.current;

    setCurrentQuery(query);
    setIsSearching(true);
    setSelectedProspect(null);

    try {
      let response = await searchBuyers(query, controller.signal);
      if (seq !== searchSeqRef.current) return;
      if (previous && response.status !== 'ok' && response.status !== 'empty') {
        setSearchNotice(response.message ?? 'Expansion could not finish. Your current results are still available.');
        return;
      }
      if (previous) {
        const merged = new Map<string, Prospect>();
        for (const prospect of [
          ...previous.directMatches, ...response.directMatches,
          ...previous.relatedProspects, ...response.relatedProspects,
        ]) {
          const existing = merged.get(prospect.dedupeKey);
          if (!existing) merged.set(prospect.dedupeKey, prospect);
          else if (existing.matchKind === prospect.matchKind) {
            merged.set(prospect.dedupeKey, mergeProspectFields(existing, prospect));
          }
        }
        const matches = [...merged.values()];
        const previousCount = previous.directMatches.length + previous.relatedProspects.length;
        setSearchNotice(`Added ${Math.max(0, matches.length - previousCount)} new businesses.`);
        response = {
          ...response,
          status: matches.length ? 'ok' : 'empty',
          pagesFound: undefined,
          directMatches: matches.filter((p) => p.matchKind === 'direct'),
          relatedProspects: matches.filter((p) => p.matchKind === 'related'),
        };
      }

      setSearchResponse(response);
      if (!previous) {
        setResultSet((current) => current + 1);
        setActiveTab(response.directMatches.length > 0 || response.relatedProspects.length === 0
          ? 'direct'
          : 'related');
      }

      if (response.status === 'ok' || response.status === 'empty') {
        const entry: SearchHistoryEntry = {
          id: `srch-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          query,
          sourceMode: response.sourceMode,
          sourceLabel: response.sourceLabel,
          checkedAt: response.checkedAt,
          status: response.status,
          directCount: response.directMatches.length,
          relatedCount: response.relatedProspects.length,
          directMatches: response.directMatches,
          relatedProspects: response.relatedProspects,
          warnings: response.warnings,
          suggestions: response.suggestions,
          manualLinks: response.manualLinks,
        };
        const updated = await buyerStore.addSearchHistory(entry);
        if (seq === searchSeqRef.current) setSearchHistory(updated);
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      if (seq !== searchSeqRef.current) return;
      if (previous) {
        setSearchNotice('Expansion could not reach the search server. Your current results are still available.');
        return;
      }
      setSearchResponse({
        status: 'upstream_error',
        checkedAt: new Date().toISOString(),
        query,
        directMatches: [],
        relatedProspects: [],
        warnings: [],
        suggestions: [],
        message: 'Network error while reaching the search endpoint. Check your connection and retry.',
        manualLinks: [],
      });
    } finally {
      if (seq === searchSeqRef.current) {
        searchPendingRef.current = false;
        setIsSearching(false);
      }
    }
  };

  const openDetail = (prospect: Prospect) => {
    if (nav === 'discover') {
      discoverScrollRef.current = window.scrollY;
    }
    setContactError(null);
    setContactMeta(null);
    const existing = savedBuyers.find((b) => b.dedupeKey === prospect.dedupeKey);
    setSelectedProspect(existing ? mergeProspectFields(existing, prospect) : prospect);
  };

  const closeDetail = () => {
    setSelectedProspect(null);
    setContactError(null);
    setContactMeta(null);
    if (nav === 'discover') {
      const y = discoverScrollRef.current;
      window.requestAnimationFrame(() => window.scrollTo(0, y));
    }
  };

  const handleToggleSave = async (prospect: Prospect) => {
    const existing = savedBuyers.find((b) => b.dedupeKey === prospect.dedupeKey);
    if (existing) {
      const updated = await buyerStore.removeSavedBuyer(existing.id);
      setSavedBuyers(updated);
    } else {
      const result = await buyerStore.saveBuyer(prospect);
      setSavedBuyers(result.buyers);
    }
  };

  const handleCheckContacts = async (prospect: Prospect) => {
    if (!prospect.contactToken) return;
    setIsCheckingContacts(true);
    setContactError(null);
    setContactMeta(null);

    try {
      const res = await checkBuyerContacts({
        contactToken: prospect.contactToken,
        websiteUrl: prospect.websiteUrl,
        sourceUrls: prospect.sourceUrls,
      });
      setContactMeta(res);

      if (res.status === 'ok' || res.status === 'no_public_contacts') {
        const updatedProspect: Prospect = {
          ...prospect,
          emails: res.emails,
          phones: res.phones,
          contactAvailability: 'contacts_checked',
          contactPageUrl: res.contactPageUrl ?? prospect.contactPageUrl,
          contactsCheckedAt: res.checkedAt,
          contactDisclaimer: res.disclaimer,
        };

        setSelectedProspect(updatedProspect);
        setSearchResponse((prev) => {
          if (!prev) return prev;
          const patch = (list: Prospect[]) =>
            list.map((item) => (item.dedupeKey === updatedProspect.dedupeKey ? updatedProspect : item));
          return {
            ...prev,
            directMatches: patch(prev.directMatches),
            relatedProspects: patch(prev.relatedProspects),
          };
        });

        if (savedKeys.has(updatedProspect.dedupeKey)) {
          const saved = await buyerStore.saveBuyer(updatedProspect);
          setSavedBuyers(saved.buyers);
        }
      } else {
        setContactError(res.message ?? 'Could not check contacts on this website.');
      }
    } catch {
      setContactError('Network error while checking public contacts. Visit the website directly.');
    } finally {
      setIsCheckingContacts(false);
    }
  };

  const handleDraftEmail = (prospect: Prospect) => {
    setDraftTargetBuyer(prospect);
    setSelectedProspect(null);
    setNav('outreach');
    window.scrollTo(0, 0);
  };

  const handleReopenSearch = (entry: SearchHistoryEntry) => {
    setCurrentQuery(entry.query);
    setResultSet((current) => current + 1);
    setSearchResponse({
      status: entry.status,
      sourceMode: entry.sourceMode,
      sourceLabel: entry.sourceLabel,
      checkedAt: entry.checkedAt,
      query: entry.query,
      directMatches: entry.directMatches,
      relatedProspects: entry.relatedProspects,
      warnings: entry.warnings,
      suggestions: entry.suggestions,
      manualLinks: entry.manualLinks,
    });
    setActiveTab(entry.directCount > 0 ? 'direct' : 'related');
    setNav('discover');
    window.scrollTo(0, 0);
  };

  const navItems: Array<{ id: NavTab; label: string; count?: number }> = [
    { id: 'discover', label: 'Discover' },
    { id: 'saved', label: 'Saved buyers', count: savedBuyers.length > 0 ? savedBuyers.length : undefined },
    { id: 'outreach', label: 'Outreach' },
    { id: 'history', label: 'History' },
  ];

  return (
    <div className="flex min-h-screen flex-col bg-[#F8F7F4] text-[#0C1B33]">
      <header className="sticky top-0 z-30 border-b border-[#E2E0D8] bg-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-stretch justify-between gap-x-6 px-4 sm:px-6">
          <button
            type="button"
            onClick={() => setNav('discover')}
            className="flex min-h-[54px] cursor-pointer items-center text-left"
          >
            <span className="text-[15px] font-bold tracking-[-0.02em] text-[#0C1B33]">
              Export Desk
            </span>
          </button>

          <nav className="flex flex-nowrap items-stretch gap-3 overflow-x-auto sm:gap-5" aria-label="Main navigation">
            {navItems.map((item) => {
              const active = nav === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setNav(item.id)}
                  className={`flex min-h-[44px] shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap border-b-2 px-0.5 py-2 text-[12px] transition-colors sm:min-h-[54px] sm:gap-1.5 sm:px-0 sm:text-[13px] ${
                    active
                      ? 'border-[#0C1B33] font-semibold text-[#0C1B33]'
                      : 'border-transparent font-medium text-[#6B788E] hover:text-[#0C1B33]'
                  }`}
                >
                  <span>{item.label}</span>
                  {item.count !== undefined && (
                    <span className="font-meta text-[11px] text-[#42526B]">({item.count})</span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>
      </header>

      {storageStatus.mode === 'memory_fallback' && (
        <div
          role="alert"
          className="border-b border-[#E2E0D8] border-l-2 border-l-amber-600 bg-white px-4 py-2 text-center text-xs text-[#0C1B33]"
        >
          {storageStatus.warning}
        </div>
      )}

      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-8 sm:px-6 sm:py-10">
        {nav === 'discover' && (
          <div>
            <SearchForm
              initialQuery={currentQuery}
              isSearching={isSearching}
              onSubmit={handleSearch}
            />
            <ResultList
              key={resultSet}
              response={searchResponse}
              isSearching={isSearching}
              activeTab={activeTab}
              savedKeys={savedKeys}
              onTabChange={setActiveTab}
              onSelectProspect={openDetail}
              onToggleSave={handleToggleSave}
            />
            {searchNotice && <p role="status" className="mt-4 text-sm text-slate-700">{searchNotice}</p>}
            {searchResponse?.canSearchMore && (
              <div className="mt-5 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  disabled={isSearching}
                  onClick={() => void handleSearch({
                    ...searchResponse.query,
                    round: (searchResponse.query.round ?? 0) + 1,
                  })}
                  className="rounded border border-slate-400 px-4 py-2 text-sm font-medium text-slate-900 disabled:opacity-50"
                >
                  {isSearching ? 'Searching…' : 'Search more buyers'}
                </button>
                {searchResponse.pagesFound !== undefined && (
                  <span className="text-sm text-slate-600">
                    {searchResponse.pagesFound} source pages found in this round
                  </span>
                )}
              </div>
            )}
          </div>
        )}

        {nav === 'saved' && (
          <SavedBuyersView
            buyers={savedBuyers}
            onInspect={openDetail}
            onDraftEmail={handleDraftEmail}
            onRemove={async (id) => {
              const updated = await buyerStore.removeSavedBuyer(id);
              setSavedBuyers(updated);
            }}
            onClearAll={async () => {
              await buyerStore.clearSavedBuyers();
              setSavedBuyers([]);
            }}
          />
        )}

        {nav === 'outreach' && (
          <OutreachView
            buyers={savedBuyers}
            selectedBuyer={draftTargetBuyer}
            drafts={drafts}
            outreachHistory={outreachHistory}
            exporterProfile={exporterProfile}
            onSelectBuyer={(b) => setDraftTargetBuyer(b)}
            onSaveDraft={async (draft) => {
              const updated = await buyerStore.saveDraft(draft);
              setDrafts(updated);
            }}
            onSaveExporterProfile={async (profile) => {
              const saved = await buyerStore.saveExporterProfile(profile);
              setExporterProfile(saved);
            }}
            onRecordOutreach={async (rec) => {
              const updated = await buyerStore.recordOutreach(rec);
              setOutreachHistory(updated);
            }}
          />
        )}

        {nav === 'history' && (
          <HistoryView
            searchHistory={searchHistory}
            outreachHistory={outreachHistory}
            onReopenSearch={handleReopenSearch}
            onClearSearchHistory={async () => {
              await buyerStore.clearSearchHistory();
              setSearchHistory([]);
            }}
          />
        )}
      </main>

      <footer className="border-t border-[#E2E0D8] bg-[#F8F7F4]">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2 px-4 py-4 text-[12px] text-[#6B788E] sm:px-6">
          <span>Saved research stays strictly inside this browser profile.</span>
          <span>Public listings &amp; MX checks do not confirm buying intent or inbox delivery.</span>
        </div>
      </footer>

      {selectedProspect && (
        <DetailPanel
          prospect={selectedProspect}
          isSaved={savedKeys.has(selectedProspect.dedupeKey)}
          isCheckingContacts={isCheckingContacts}
          contactError={contactError}
          contactResponseMeta={contactMeta}
          onClose={closeDetail}
          onToggleSave={handleToggleSave}
          onCheckContacts={handleCheckContacts}
          onDraftEmail={handleDraftEmail}
        />
      )}
    </div>
  );
}

export default App;
