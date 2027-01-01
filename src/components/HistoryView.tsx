import type { OutreachRecord, SearchHistoryEntry } from '../../shared/types';

interface HistoryViewProps {
  searchHistory: SearchHistoryEntry[];
  outreachHistory: OutreachRecord[];
  onReopenSearch: (entry: SearchHistoryEntry) => void;
  onClearSearchHistory: () => void;
}

function outcomeDot(outcome: OutreachRecord['outcome']): { dot: string; label: string } {
  switch (outcome) {
    case 'sent':
      return { dot: 'bg-emerald-600', label: 'Sent' };
    case 'uncertain':
      return { dot: 'bg-amber-600', label: 'Uncertain — check Sent' };
    default:
      return { dot: 'bg-red-600', label: 'Failed' };
  }
}

export function HistoryView({
  searchHistory,
  outreachHistory,
  onReopenSearch,
  onClearSearchHistory,
}: HistoryViewProps) {
  return (
    <div className="space-y-10">
      <section className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-3 border-b border-[#E2E0D8] pb-4">
          <div>
            <h1 className="font-editorial text-[32px] font-medium leading-tight text-[#0C1B33]">
              Recent searches
            </h1>
            <p className="mt-1 text-[13px] text-[#42526B]">
              Saved locally in this browser profile. Re-open any snapshot offline.
            </p>
          </div>
          {searchHistory.length > 0 && (
            <button
              type="button"
              onClick={onClearSearchHistory}
              className="min-h-[36px] cursor-pointer border border-[#C6CBD4] bg-white px-3 py-1.5 text-[12px] font-medium text-[#42526B] hover:border-[#0C1B33] hover:text-[#0C1B33]"
            >
              Clear search history
            </button>
          )}
        </div>

        {searchHistory.length === 0 ? (
          <div className="border border-[#E2E0D8] bg-white px-5 py-7 text-[13px] text-[#42526B]">
            No past searches recorded yet. Run a search on Discover to save snapshots here.
          </div>
        ) : (
          <ul className="divide-y divide-[#E2E0D8] border border-[#E2E0D8] bg-white">
            {searchHistory.map((entry) => {
              const place = [entry.query.location, entry.query.country].filter(Boolean).join(', ');
              return (
                <li
                  key={entry.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5"
                >
                  <div>
                    <div className="text-[14px] font-semibold text-[#0C1B33]">
                      {entry.query.product}{' '}
                      <span className="font-normal text-[#6B788E]">in</span> {place}
                    </div>
                    <div className="font-meta mt-0.5 text-[11px] text-[#6B788E]">
                      {new Date(entry.checkedAt).toLocaleString(undefined, {
                        dateStyle: 'medium',
                        timeStyle: 'short',
                      })}{' '}
                      · Direct {entry.directCount} · Related {entry.relatedCount}
                      {entry.sourceLabel ? ` · ${entry.sourceLabel}` : ''}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onReopenSearch(entry)}
                    className="min-h-[36px] cursor-pointer border border-[#C6CBD4] bg-white px-3 py-1 text-[12px] font-medium text-[#0C1B33] hover:border-[#0C1B33]"
                  >
                    Open snapshot
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className="space-y-4">
        <div className="border-b border-[#E2E0D8] pb-4">
          <h2 className="font-editorial text-[26px] font-medium leading-tight text-[#0C1B33]">
            Outreach history
          </h2>
          <p className="mt-1 text-[13px] text-[#42526B]">
            Marked Sent only when Gmail accepts the request and returns a message ID.
          </p>
        </div>

        {outreachHistory.length === 0 ? (
          <div className="border border-[#E2E0D8] bg-white px-5 py-7 text-[13px] text-[#42526B]">
            No Gmail send attempts recorded in this browser profile yet.
          </div>
        ) : (
          <ul className="divide-y divide-[#E2E0D8] border border-[#E2E0D8] bg-white">
            {outreachHistory.map((rec) => {
              const status = outcomeDot(rec.outcome);
              return (
                <li key={rec.id} className="px-5 py-3.5">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-3">
                        <span className="text-[14px] font-semibold text-[#0C1B33]">
                          {rec.buyerName}
                        </span>
                        <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#0C1B33]">
                          <span className={`inline-block h-1.5 w-1.5 rounded-full ${status.dot}`} />
                          {status.label}
                        </span>
                      </div>
                      <p className="font-meta mt-0.5 break-all text-[11px] text-[#6B788E]">
                        {rec.to} · {rec.subject}
                        {rec.attachmentName ? ` · PDF: ${rec.attachmentName}` : ''}
                      </p>
                      <p className="mt-1 text-[12px] text-[#42526B]">
                        {rec.statusMessage}
                        {rec.gmailMessageId ? ` (Gmail ID: ${rec.gmailMessageId})` : ''}
                      </p>
                    </div>
                    <span className="font-meta shrink-0 text-[11px] text-[#6B788E]">
                      {new Date(rec.sentAt).toLocaleString(undefined, {
                        dateStyle: 'medium',
                        timeStyle: 'short',
                      })}
                    </span>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
