import { useState } from 'react';
import type { MatchKind, Prospect, SearchResponse } from '../../shared/types';

const RESULTS_PER_PAGE = 10;

interface ResultListProps {
  response: SearchResponse | null;
  isSearching: boolean;
  activeTab: MatchKind;
  savedKeys: Set<string>;
  onTabChange: (tab: MatchKind) => void;
  onSelectProspect: (prospect: Prospect) => void;
  onToggleSave: (prospect: Prospect) => void;
}

function contactIndicator(p: Prospect): { dot: string; text: string } {
  if (p.emails.length > 0 && p.phones.length > 0) {
    return { dot: 'bg-emerald-600', text: `${p.emails.length} email · ${p.phones.length} phone` };
  }
  if (p.emails.length > 0) {
    return { dot: 'bg-emerald-600', text: `${p.emails.length} email published` };
  }
  if (p.phones.length > 0) {
    return { dot: 'bg-[#42526B]', text: `${p.phones.length} phone published` };
  }
  if (p.contactAvailability === 'contacts_checked') {
    return { dot: 'bg-[#9AA5B4]', text: 'Website only' };
  }
  return { dot: 'bg-[#9AA5B4]', text: 'Unchecked · website' };
}

export function ResultList({
  response,
  isSearching,
  activeTab,
  savedKeys,
  onTabChange,
  onSelectProspect,
  onToggleSave,
}: ResultListProps) {
  const [pages, setPages] = useState<Record<MatchKind, number>>({ direct: 1, related: 1 });
  if (isSearching) {
    return (
      <div
        className="mt-10 border-t border-[#E2E0D8] pt-8"
        aria-live="polite"
      >
        <div className="flex items-center gap-3">
          <span className="inline-block h-2 w-2 animate-pulse rounded-full bg-[#1752C8]" />
          <p className="text-[14px] font-medium text-[#0C1B33]">
            Querying live public sources and inspecting business websites…
          </p>
        </div>
        <p className="font-meta mt-1.5 pl-5 text-[11px] text-[#6B788E]">
          Direct sellers and related venues are separated using verifiable page evidence.
        </p>
      </div>
    );
  }

  // First visit: calm editorial 3-column index — no dashed box, no counts, no demo data
  if (!response) {
    return (
      <div className="mt-12 border-t border-[#E2E0D8] pt-8">
        <div className="grid grid-cols-1 gap-8 md:grid-cols-3 md:gap-10">
          <div>
            <span className="font-meta text-[11px] text-[#6B788E]">01</span>
            <h2 className="mt-2 text-[14px] font-semibold text-[#0C1B33]">
              Direct vs. related matches
            </h2>
            <p className="mt-1.5 text-[13px] leading-relaxed text-[#42526B]">
              Retailers, wholesalers, and importers listing your product appear separately from
              related businesses that may use it.
            </p>
          </div>
          <div>
            <span className="font-meta text-[11px] text-[#6B788E]">02</span>
            <h2 className="mt-2 text-[14px] font-semibold text-[#0C1B33]">
              Public evidence &amp; contact checks
            </h2>
            <p className="mt-1.5 text-[13px] leading-relaxed text-[#42526B]">
              Every row links to its source page. On demand, published emails are checked separately
              for format and DNS mail records.
            </p>
          </div>
          <div>
            <span className="font-meta text-[11px] text-[#6B788E]">03</span>
            <h2 className="mt-2 text-[14px] font-semibold text-[#0C1B33]">
              Local shortlist &amp; outreach
            </h2>
            <p className="mt-1.5 text-[13px] leading-relaxed text-[#42526B]">
              Save buyers, export spreadsheet-safe CSV, and edit drafts without signing in. Connect
              Gmail only if you want to send directly.
            </p>
          </div>
        </div>
      </div>
    );
  }

  const isErrorStatus =
    response.status === 'source_not_configured' ||
    response.status === 'missing_key' ||
    response.status === 'invalid_key' ||
    response.status === 'quota_exhausted' ||
    response.status === 'rate_limited' ||
    response.status === 'upstream_error' ||
    response.status === 'invalid_request';

  if (isErrorStatus) {
    const titleByStatus: Record<string, string> = {
      source_not_configured: 'SearXNG needs configuration',
      missing_key: 'Search provider is not configured',
      invalid_key: 'Search API key was rejected',
      quota_exhausted: 'Free search allowance reached',
      rate_limited: 'Search rate limit reached',
      upstream_error: 'Live lookup could not be completed',
      invalid_request: 'Invalid search input',
    };

    return (
      <div className="mt-8 space-y-6">
        <div
          role="alert"
          className="border border-[#E2E0D8] border-l-2 border-l-amber-600 bg-white px-5 py-4"
        >
          <h2 className="text-[15px] font-semibold text-[#0C1B33]">
            {titleByStatus[response.status] ?? 'Unable to complete live search'}
          </h2>
          <p className="mt-1 text-[13px] leading-relaxed text-[#42526B]">{response.message}</p>
          <p className="font-meta mt-2 text-[11px] text-[#6B788E]">
            Your saved buyers, drafts, and history remain accessible in this browser profile.
          </p>
        </div>

        {response.manualLinks.length > 0 && (
          <div className="border border-[#E2E0D8] bg-white">
            <div className="border-b border-[#E2E0D8] px-5 py-2.5">
              <h3 className="font-meta text-[10px] font-medium uppercase tracking-[0.1em] text-[#6B788E]">
                Continue manually
              </h3>
            </div>
            <ul className="divide-y divide-[#E2E0D8]">
              {response.manualLinks.map((link) => (
                <li key={link.url} className="px-5 py-3.5">
                  <a
                    href={link.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 text-[14px] font-medium text-[#1752C8] hover:underline"
                  >
                    <span>{link.label}</span>
                    <span aria-hidden="true">↗</span>
                  </a>
                  <p className="mt-0.5 text-[12px] text-[#42526B]">{link.description}</p>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    );
  }

  const directCount = response.directMatches.length;
  const relatedCount = response.relatedProspects.length;
  const matches = activeTab === 'direct' ? response.directMatches : response.relatedProspects;
  const pageCount = Math.max(1, Math.ceil(matches.length / RESULTS_PER_PAGE));
  const page = Math.min(pages[activeTab], pageCount);
  const offset = (page - 1) * RESULTS_PER_PAGE;
  const items = matches.slice(offset, offset + RESULTS_PER_PAGE);
  const changePage = (nextPage: number) => setPages((current) => ({ ...current, [activeTab]: nextPage }));

  return (
    <div className="mt-8 space-y-5">
      {response.warnings.length > 0 && (
        <div
          role="status"
          className="border border-[#E2E0D8] border-l-2 border-l-amber-600 bg-white px-4 py-3 text-[13px] text-[#0C1B33]"
        >
          {response.warnings.map((w) => (
            <p key={w}>{w}</p>
          ))}
        </div>
      )}

      {/* Flush hairline result tab bar */}
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2 border-b border-[#E2E0D8]">
        <div className="flex items-center gap-6" role="tablist" aria-label="Result categories">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'direct'}
            onClick={() => onTabChange('direct')}
            className={`cursor-pointer border-b-2 pb-2.5 text-[13px] transition-colors ${
              activeTab === 'direct'
                ? 'border-[#0C1B33] font-semibold text-[#0C1B33]'
                : 'border-transparent font-medium text-[#6B788E] hover:text-[#0C1B33]'
            }`}
          >
            Direct matches{' '}
            <span className="font-meta ml-1 text-[11px]">{directCount}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'related'}
            onClick={() => onTabChange('related')}
            className={`cursor-pointer border-b-2 pb-2.5 text-[13px] transition-colors ${
              activeTab === 'related'
                ? 'border-[#0C1B33] font-semibold text-[#0C1B33]'
                : 'border-transparent font-medium text-[#6B788E] hover:text-[#0C1B33]'
            }`}
          >
            Related prospects{' '}
            <span className="font-meta ml-1 text-[11px]">{relatedCount}</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-3 pb-2.5 text-[11px] text-[#6B788E]">
          {response.sourceLabel && (
            <span className="font-meta text-[#42526B]">{response.sourceLabel}</span>
          )}
          <span className="hidden sm:inline" aria-hidden="true">·</span>
          <span>Does not confirm purchase intent</span>
        </div>
      </div>

      {response.status === 'empty' ? (
        <div className="border border-[#E2E0D8] bg-white p-6">
          <h2 className="text-[15px] font-semibold text-[#0C1B33]">
            No supported matches found
          </h2>
          <p className="mt-1 text-[13px] text-[#42526B]">
            Pages without clear product, business, or location evidence were omitted. Consider broadening the search:
          </p>
          <ul className="mt-3 list-disc space-y-1 pl-5 text-[13px] text-[#0C1B33]">
            {response.suggestions.map((tip) => (
              <li key={tip}>{tip}</li>
            ))}
          </ul>
          {response.manualLinks.length > 0 && (
            <div className="mt-5 border-t border-[#E2E0D8] pt-4">
              <h3 className="font-meta text-[10px] font-medium uppercase tracking-[0.1em] text-[#6B788E]">
                Manual research links
              </h3>
              <ul className="mt-2 space-y-1.5">
                {response.manualLinks.map((link) => (
                  <li key={link.url}>
                    <a
                      href={link.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-[13px] font-medium text-[#1752C8] hover:underline"
                    >
                      {link.label} ↗
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      ) : items.length === 0 ? (
        <div className="border border-[#E2E0D8] bg-white px-5 py-6 text-[13px] text-[#42526B]">
          No {activeTab === 'direct' ? 'direct matches' : 'related prospects'} appeared for this query.{' '}
          <button
            type="button"
            onClick={() => onTabChange(activeTab === 'direct' ? 'related' : 'direct')}
            className="cursor-pointer font-semibold text-[#1752C8] hover:underline"
          >
            View {activeTab === 'direct' ? `related prospects (${relatedCount})` : `direct matches (${directCount})`}
          </button>
        </div>
      ) : (
        <>
          {/* Desktop ledger table */}
          <div className="hidden overflow-hidden border border-[#E2E0D8] bg-white lg:block">
            <table className="w-full table-fixed text-left">
              <thead className="border-b border-[#E2E0D8] bg-[#FAF9F6]">
                <tr className="font-meta text-[10px] font-medium uppercase tracking-[0.1em] text-[#6B788E]">
                  <th className="w-[22%] px-4 py-3">Company</th>
                  <th className="w-[14%] px-3 py-3">Type</th>
                  <th className="w-[16%] px-3 py-3">Location</th>
                  <th className="w-[26%] px-3 py-3">Evidence of fit</th>
                  <th className="w-[14%] px-3 py-3">Contacts</th>
                  <th className="w-[8%] px-4 py-3 text-right">Save</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E0D8]">
                {items.map((p) => {
                  const isSaved = savedKeys.has(p.dedupeKey);
                  const contact = contactIndicator(p);
                  return (
                    <tr
                      key={p.id}
                      tabIndex={0}
                      onClick={() => onSelectProspect(p)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          onSelectProspect(p);
                        }
                      }}
                      className="cursor-pointer align-top transition-colors hover:bg-[#FAF9F6]"
                    >
                      <td className="px-4 py-4">
                        <div className="text-[14px] font-semibold text-[#0C1B33]">
                          {p.companyName}
                        </div>
                        <div className="font-meta mt-0.5 truncate text-[11px] text-[#6B788E]">
                          {p.websiteHost}
                        </div>
                      </td>
                      <td className="px-3 py-4 text-[13px] text-[#42526B]">
                        {p.buyerTypeLabel}
                      </td>
                      <td className="px-3 py-4">
                        <div className="text-[13px] text-[#0C1B33]">{p.locationText}</div>
                        {p.locationStatus === 'uncertain' && (
                          <div className="mt-1 flex items-center gap-1.5 text-[11px] text-amber-800">
                            <span className="inline-block h-1.5 w-1.5 rounded-full bg-amber-600" />
                            <span>Verify address</span>
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-4 text-[12px] leading-relaxed text-[#42526B]">
                        {p.pageAssessments && p.aiReview !== 'supported' ? 'Product fit needs review. ' : ''}
                        {p.matchReason}
                      </td>
                      <td className="px-3 py-4">
                        <div className="flex items-center gap-1.5 text-[12px] text-[#0C1B33]">
                          <span className={`inline-block h-1.5 w-1.5 shrink-0 rounded-full ${contact.dot}`} />
                          <span>{contact.text}</span>
                        </div>
                      </td>
                      <td className="px-4 py-4 text-right">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onToggleSave(p);
                          }}
                          className={`cursor-pointer border px-2.5 py-1 text-[12px] font-medium transition-colors ${
                            isSaved
                              ? 'border-[#0C1B33] bg-[#0C1B33] text-white'
                              : 'border-[#C6CBD4] bg-white text-[#0C1B33] hover:border-[#0C1B33]'
                          }`}
                        >
                          {isSaved ? 'Saved' : 'Save'}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Mobile hairline-divided list */}
          <ul className="divide-y divide-[#E2E0D8] border border-[#E2E0D8] bg-white lg:hidden">
            {items.map((p) => {
              const isSaved = savedKeys.has(p.dedupeKey);
              const contact = contactIndicator(p);
              return (
                <li key={p.id} className="p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h3 className="text-[15px] font-semibold text-[#0C1B33]">{p.companyName}</h3>
                      <p className="font-meta truncate text-[11px] text-[#6B788E]">{p.websiteHost}</p>
                    </div>
                    <span className="font-meta shrink-0 text-[10px] uppercase tracking-[0.08em] text-[#42526B]">
                      {p.buyerTypeLabel}
                    </span>
                  </div>

                  <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-[#42526B]">
                    <span>{p.locationText}</span>
                    {p.locationStatus === 'uncertain' && (
                      <span className="inline-flex items-center gap-1 text-amber-800">
                        <span className="inline-block h-1.5 w-1.5 rounded-full bg-amber-600" />
                        Verify address
                      </span>
                    )}
                    <span className="inline-flex items-center gap-1.5 text-[#0C1B33]">
                      <span className={`inline-block h-1.5 w-1.5 rounded-full ${contact.dot}`} />
                      {contact.text}
                    </span>
                  </div>

                  <p className="mt-2 text-[12px] leading-relaxed text-[#42526B]">
                    {p.pageAssessments && p.aiReview !== 'supported' ? 'Product fit needs review. ' : ''}
                    {p.matchReason}
                  </p>

                  <div className="mt-3.5 flex gap-2">
                    <button
                      type="button"
                      onClick={() => onSelectProspect(p)}
                      className="min-h-[44px] flex-1 cursor-pointer border border-[#C6CBD4] bg-white px-3 py-2 text-[13px] font-medium text-[#0C1B33] hover:border-[#0C1B33]"
                    >
                      Inspect source
                    </button>
                    <button
                      type="button"
                      onClick={() => onToggleSave(p)}
                      className={`min-h-[44px] cursor-pointer border px-4 py-2 text-[13px] font-medium ${
                        isSaved
                          ? 'border-[#0C1B33] bg-[#0C1B33] text-white'
                          : 'border-[#C6CBD4] bg-white text-[#0C1B33] hover:border-[#0C1B33]'
                      }`}
                    >
                      {isSaved ? 'Saved' : 'Save'}
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
          <nav aria-label={activeTab === 'direct' ? 'Direct matches pages' : 'Related prospects pages'}
            className="mt-3 flex flex-wrap items-center justify-between gap-2">
            <p role="status" className="text-sm text-[#42526B]">
              Showing {offset + 1}–{offset + items.length} of {matches.length}
            </p>
            {pageCount > 1 && (
              <div className="flex items-center gap-3">
                <button type="button" disabled={page === 1} onClick={() => changePage(page - 1)}
                  className="min-h-[44px] border border-[#C6CBD4] bg-white px-3 text-sm disabled:opacity-50">
                  Previous
                </button>
                <span className="text-sm text-[#42526B]">Page {page} of {pageCount}</span>
                <button type="button" disabled={page === pageCount} onClick={() => changePage(page + 1)}
                  className="min-h-[44px] border border-[#C6CBD4] bg-white px-3 text-sm disabled:opacity-50">
                  Next
                </button>
              </div>
            )}
          </nav>
        </>
      )}
    </div>
  );
}
