import { useState } from 'react';
import { exportBuyersToCsv } from '../../shared/csv';
import { findRepeatedEmails } from '../../shared/dedupe';
import type { SavedBuyer } from '../../shared/types';

interface SavedBuyersViewProps {
  buyers: SavedBuyer[];
  onInspect: (buyer: SavedBuyer) => void;
  onDraftEmail: (buyer: SavedBuyer) => void;
  onRemove: (buyerId: string) => void;
  onClearAll: () => void;
}

export function SavedBuyersView({
  buyers,
  onInspect,
  onDraftEmail,
  onRemove,
  onClearAll,
}: SavedBuyersViewProps) {
  const [confirmClear, setConfirmClear] = useState(false);
  const repeatedEmails = findRepeatedEmails(buyers);
  const repeatedKeys = Object.keys(repeatedEmails);

  const handleExportCsv = () => {
    const csv = exportBuyersToCsv(buyers);
    const blob = new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `shortlisted-buyers-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#E2E0D8] pb-5">
        <div>
          <h1 className="font-editorial text-[32px] font-medium leading-tight text-[#0C1B33]">
            Saved buyers{' '}
            <span className="font-meta text-[16px] font-normal text-[#6B788E]">({buyers.length})</span>
          </h1>
          <p className="mt-1 text-[13px] text-[#42526B]">
            Same website and location merge automatically; separate branches remain distinct rows.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={buyers.length === 0}
            onClick={handleExportCsv}
            className="min-h-[40px] cursor-pointer border border-[#C6CBD4] bg-white px-4 py-2 text-[13px] font-medium text-[#0C1B33] hover:border-[#0C1B33] disabled:cursor-not-allowed disabled:opacity-45"
          >
            Export CSV
          </button>
          {buyers.length > 0 && !confirmClear && (
            <button
              type="button"
              onClick={() => setConfirmClear(true)}
              className="min-h-[40px] cursor-pointer border border-[#E2E0D8] bg-white px-3.5 py-2 text-[13px] font-medium text-red-700 hover:border-red-700"
            >
              Clear all
            </button>
          )}
          {confirmClear && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  onClearAll();
                  setConfirmClear(false);
                }}
                className="min-h-[40px] cursor-pointer bg-red-700 px-3.5 py-2 text-[12px] font-semibold text-white hover:bg-red-800"
              >
                Confirm clear
              </button>
              <button
                type="button"
                onClick={() => setConfirmClear(false)}
                className="min-h-[40px] cursor-pointer border border-[#C6CBD4] bg-white px-3 py-2 text-[12px] font-medium text-[#42526B]"
              >
                Cancel
              </button>
            </div>
          )}
        </div>
      </div>

      <p className="border-l-2 border-[#C6CBD4] pl-3.5 text-[12px] leading-relaxed text-[#42526B]">
        Saved buyers, searches, drafts, and outreach history stay only in this browser profile.
        Clearing site data removes local records, and other devices do not sync. Export CSV for backups.
      </p>

      {repeatedKeys.length > 0 && (
        <div
          role="status"
          className="border border-[#E2E0D8] border-l-2 border-l-amber-600 bg-white px-4 py-3 text-[12px] text-[#0C1B33]"
        >
          <p className="font-semibold">Repeated email addresses detected before outreach</p>
          <ul className="mt-1 space-y-0.5 text-[#42526B]">
            {repeatedKeys.map((email) => (
              <li key={email}>
                <span className="font-meta text-[#0C1B33]">{email}</span> —{' '}
                {repeatedEmails[email].map((e) => `${e.companyName} (${e.locationText})`).join(', ')}
              </li>
            ))}
          </ul>
        </div>
      )}

      {buyers.length === 0 ? (
        <div className="border border-[#E2E0D8] bg-white px-6 py-10 text-center text-[13px] text-[#42526B]">
          Your shortlist is empty. Search for a product on Discover and save promising companies here.
        </div>
      ) : (
        <ul className="divide-y divide-[#E2E0D8] border border-[#E2E0D8] bg-white">
          {buyers.map((buyer) => {
            const primaryEmail = buyer.emails[0];
            const isRepeated =
              primaryEmail && Boolean(repeatedEmails[primaryEmail.email.toLowerCase()]);
            return (
              <li key={buyer.id} className="p-4 sm:px-5">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <h2 className="text-[15px] font-semibold text-[#0C1B33]">{buyer.companyName}</h2>
                      <span className="font-meta text-[10px] uppercase tracking-[0.08em] text-[#6B788E]">
                        {buyer.matchKind === 'direct' ? '● Direct' : '○ Related'}
                      </span>
                      {isRepeated && (
                        <span className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-800">
                          <span className="inline-block h-1.5 w-1.5 rounded-full bg-amber-600" />
                          Repeated email
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-[12px] text-[#42526B]">
                      {buyer.buyerTypeLabel} · {buyer.locationText} ·{' '}
                      <a
                        href={buyer.websiteUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-meta text-[#1752C8] hover:underline"
                      >
                        {buyer.websiteHost} ↗
                      </a>
                    </p>
                    <p className="font-meta mt-1 text-[11px] text-[#6B788E]">
                      {primaryEmail
                        ? `${primaryEmail.email} (${primaryEmail.syntaxLabel}, ${primaryEmail.domainStatus})`
                        : buyer.phones[0]
                          ? `${buyer.phones[0].phone}`
                          : 'No published email saved yet'}
                    </p>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => onInspect(buyer)}
                      className="min-h-[36px] cursor-pointer border border-[#C6CBD4] bg-white px-3 py-1 text-[12px] font-medium text-[#0C1B33] hover:border-[#0C1B33]"
                    >
                      Inspect
                    </button>
                    <button
                      type="button"
                      onClick={() => onDraftEmail(buyer)}
                      className="min-h-[36px] cursor-pointer bg-[#1752C8] px-3 py-1 text-[12px] font-semibold text-white hover:bg-[#1241A1]"
                    >
                      Draft email
                    </button>
                    <button
                      type="button"
                      onClick={() => onRemove(buyer.id)}
                      className="min-h-[36px] cursor-pointer border border-[#E2E0D8] bg-white px-3 py-1 text-[12px] font-medium text-[#6B788E] hover:border-red-700 hover:text-red-700"
                    >
                      Remove
                    </button>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
