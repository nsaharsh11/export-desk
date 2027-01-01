import { useEffect } from 'react';
import { CONTACT_VERIFICATION_DISCLAIMER } from '../../shared/contacts';
import type { ContactCheckResponse, MailDomainStatus, Prospect } from '../../shared/types';

interface DetailPanelProps {
  prospect: Prospect;
  isSaved: boolean;
  isCheckingContacts: boolean;
  contactError: string | null;
  contactResponseMeta?: ContactCheckResponse | null;
  onClose: () => void;
  onToggleSave: (prospect: Prospect) => void;
  onCheckContacts: (prospect: Prospect) => void;
  onDraftEmail: (prospect: Prospect) => void;
}

function domainIndicator(status: MailDomainStatus): { dot: string; label: string } {
  switch (status) {
    case 'mx_found':
      return { dot: 'bg-emerald-600', label: 'MX published' };
    case 'a_record_only':
      return { dot: 'bg-amber-600', label: 'A record only' };
    case 'no_mail_records':
      return { dot: 'bg-red-600', label: 'No mail records' };
    case 'lookup_failed':
      return { dot: 'bg-amber-600', label: 'DNS lookup failed' };
    default:
      return { dot: 'bg-[#9AA5B4]', label: 'Not checked' };
  }
}

export function DetailPanel({
  prospect,
  isSaved,
  isCheckingContacts,
  contactError,
  contactResponseMeta,
  onClose,
  onToggleSave,
  onCheckContacts,
  onDraftEmail,
}: DetailPanelProps) {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const checkedDate = new Date(prospect.checkedAt).toLocaleString(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  });

  return (
    <div
      className="fixed inset-0 z-40 flex justify-end bg-[#0C1B33]/35"
      role="dialog"
      aria-modal="true"
      aria-label={`Details for ${prospect.companyName}`}
      onClick={onClose}
    >
      <aside
        className="flex h-full w-full flex-col border-l border-[#E2E0D8] bg-white lg:max-w-xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top bar */}
        <div className="flex min-h-[54px] items-center justify-between gap-3 border-b border-[#E2E0D8] px-5">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] cursor-pointer text-[13px] font-medium text-[#42526B] hover:text-[#0C1B33]"
          >
            ← Back to results
          </button>
          <span className="font-meta text-[10px] font-medium uppercase tracking-[0.12em] text-[#0C1B33]">
            {prospect.matchKind === 'direct' ? '● Direct match' : '○ Related prospect'}
          </span>
        </div>

        {/* Scrollable dossier body */}
        <div className="flex-1 divide-y divide-[#E2E0D8] overflow-y-auto px-5 sm:px-6">
          <header className="py-5">
            <h2 className="font-editorial text-[26px] font-medium leading-tight text-[#0C1B33]">
              {prospect.companyName}
            </h2>
            <p className="mt-1 text-[13px] text-[#42526B]">{prospect.buyerTypeLabel}</p>
            <a
              href={prospect.websiteUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="font-meta mt-2 inline-block break-all text-[12px] text-[#1752C8] hover:underline"
            >
              {prospect.websiteUrl} ↗
            </a>
          </header>

          <section className="py-5">
            <h3 className="font-meta text-[10px] font-medium uppercase tracking-[0.12em] text-[#6B788E]">
              Evidence &amp; fit
            </h3>
            <p className="mt-2 text-[14px] leading-relaxed text-[#0C1B33]">
              {prospect.matchReason}
            </p>
            {prospect.aiReview && !prospect.pageAssessments && (
              <p className="mt-2 text-xs font-medium text-slate-700">
                {prospect.aiReview === 'supported' ? 'AI found supporting source text' : 'AI review · Needs a manual source check'}
                {prospect.evidenceRefreshedAt
                  ? ` · Source fetched ${new Date(prospect.evidenceRefreshedAt).toLocaleDateString()}`
                  : ' · Search excerpt'}
              </p>
            )}
            {prospect.pageAssessments && (
              <ul aria-label="AI assessment by source page" className="mt-3 space-y-2">
                {prospect.pageAssessments.map((page) => (
                  <li key={page.url} className="border-l-2 border-[#C6CBD4] pl-3 text-xs text-[#42526B]">
                    <p>{page.status === 'supported' ? 'Supporting evidence in search excerpt'
                      : page.status === 'needs_review' ? 'Product or buyer fit needs review' : 'AI assessment unavailable'}</p>
                    {page.quote && <blockquote className="my-1">“{page.quote}”</blockquote>}
                    <a href={page.url} target="_blank" rel="noreferrer" className="break-all text-[#1752C8] underline">{page.url}</a>
                  </li>
                ))}
              </ul>
            )}
            {prospect.evidenceSnippet && (
              <blockquote className="mt-3 border-l-2 border-[#C6CBD4] pl-3.5 text-[12px] leading-relaxed text-[#42526B]">
                “{prospect.evidenceSnippet}”
              </blockquote>
            )}
            <p className="font-meta mt-3 text-[11px] text-[#6B788E]">
              Checked {checkedDate}
            </p>
          </section>

          <section className="py-5">
            <h3 className="font-meta text-[10px] font-medium uppercase tracking-[0.12em] text-[#6B788E]">
              Location
            </h3>
            <div className="mt-2 flex flex-wrap items-center gap-3">
              <span className="text-[14px] font-medium text-[#0C1B33]">
                {prospect.locationText}
              </span>
              <span className="inline-flex items-center gap-1.5 text-[12px] text-[#42526B]">
                <span
                  className={`inline-block h-1.5 w-1.5 rounded-full ${
                    prospect.locationStatus === 'confirmed' ? 'bg-emerald-600' : 'bg-amber-600'
                  }`}
                />
                {prospect.locationStatus === 'confirmed'
                  ? 'Evidenced in source'
                  : 'Uncertain — verify address'}
              </span>
            </div>
            <p className="mt-1 text-[12px] text-[#42526B]">{prospect.locationNote}</p>
          </section>

          <section className="py-5">
            <h3 className="font-meta text-[10px] font-medium uppercase tracking-[0.12em] text-[#6B788E]">
              Source links
            </h3>
            <ul className="mt-2 space-y-1.5">
              {prospect.sourceUrls.map((url) => (
                <li key={url}>
                  <a
                    href={url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-meta break-all text-[12px] text-[#1752C8] hover:underline"
                  >
                    {url} ↗
                  </a>
                </li>
              ))}
            </ul>
          </section>

          <section className="space-y-3 py-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-meta text-[10px] font-medium uppercase tracking-[0.12em] text-[#6B788E]">
                Public contacts
              </h3>
              <button
                type="button"
                disabled={isCheckingContacts || !prospect.contactToken}
                onClick={() => onCheckContacts(prospect)}
                className="min-h-[36px] cursor-pointer border border-[#C6CBD4] bg-white px-3 py-1 text-[12px] font-semibold text-[#0C1B33] hover:border-[#0C1B33] disabled:cursor-not-allowed disabled:opacity-50"
              >
                {isCheckingContacts ? 'Checking pages…' : 'Check public contacts'}
              </button>
            </div>

            {!prospect.contactToken && (
              <p className="text-[12px] text-[#6B788E]">
                Re-run the search to refresh contact-check authorization, or visit the website directly.
              </p>
            )}

            {contactError && (
              <p
                role="alert"
                className="border border-[#E2E0D8] border-l-2 border-l-amber-600 bg-[#FAF9F6] px-3 py-2 text-[12px] text-[#0C1B33]"
              >
                {contactError}
              </p>
            )}

            {prospect.emails.length > 0 && (
              <ul className="divide-y divide-[#E2E0D8] border border-[#E2E0D8]">
                {prospect.emails.map((item) => {
                  const mx = domainIndicator(item.domainStatus);
                  return (
                    <li key={item.email} className="p-3.5">
                      <div className="font-meta break-all text-[13px] font-medium text-[#0C1B33]">
                        {item.email}
                      </div>
                      <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-[11px] text-[#42526B]">
                        <span className="inline-flex items-center gap-1.5">
                          <span
                            className={`inline-block h-1.5 w-1.5 rounded-full ${
                              item.syntaxStatus === 'valid' ? 'bg-emerald-600' : 'bg-red-600'
                            }`}
                          />
                          Format: {item.syntaxLabel}
                        </span>
                        <span className="inline-flex items-center gap-1.5">
                          <span className={`inline-block h-1.5 w-1.5 rounded-full ${mx.dot}`} />
                          Mail domain: {mx.label}
                        </span>
                      </div>
                      <p className="mt-1 text-[11px] text-[#6B788E]">{item.domainDetail}</p>
                      <a
                        href={item.sourceUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-meta mt-1 inline-block break-all text-[11px] text-[#1752C8] hover:underline"
                      >
                        Source: {item.sourceUrl} ↗
                      </a>
                    </li>
                  );
                })}
              </ul>
            )}

            {prospect.phones.length > 0 && (
              <ul className="divide-y divide-[#E2E0D8] border border-[#E2E0D8]">
                {prospect.phones.map((item) => (
                  <li key={item.phone} className="px-3.5 py-2.5">
                    <div className="font-meta text-[13px] font-medium text-[#0C1B33]">
                      {item.phone}
                    </div>
                    <a
                      href={item.sourceUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-meta break-all text-[11px] text-[#1752C8] hover:underline"
                    >
                      Source: {item.sourceUrl} ↗
                    </a>
                  </li>
                ))}
              </ul>
            )}

            {prospect.emails.length === 0 && prospect.phones.length === 0 && (
              <div className="border border-[#E2E0D8] bg-[#FAF9F6] p-3.5 text-[12px] text-[#42526B]">
                {contactResponseMeta?.message ??
                  (prospect.contactAvailability === 'contacts_checked'
                    ? 'No published email or phone was found on the checked pages.'
                    : 'Run "Check public contacts" to scan published pages directly for email or phone details.')}
                <div className="mt-2">
                  <a
                    href={prospect.contactPageUrl ?? prospect.websiteUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-medium text-[#1752C8] hover:underline"
                  >
                    Open {prospect.contactPageUrl ? 'contact page' : 'company website'} ↗
                  </a>
                </div>
              </div>
            )}

            <p className="text-[11px] leading-relaxed text-[#6B788E]">
              {prospect.contactDisclaimer ?? CONTACT_VERIFICATION_DISCLAIMER}
            </p>
          </section>
        </div>

        {/* Sticky action bar */}
        <div className="flex gap-2.5 border-t border-[#E2E0D8] bg-[#FAF9F6] px-5 py-3.5">
          <button
            type="button"
            onClick={() => onToggleSave(prospect)}
            className={`min-h-[44px] flex-1 cursor-pointer border px-4 py-2 text-[13px] font-semibold transition-colors ${
              isSaved
                ? 'border-[#0C1B33] bg-[#0C1B33] text-white'
                : 'border-[#C6CBD4] bg-white text-[#0C1B33] hover:border-[#0C1B33]'
            }`}
          >
            {isSaved ? 'Saved in shortlist' : 'Save buyer'}
          </button>
          <button
            type="button"
            onClick={() => onDraftEmail(prospect)}
            className="min-h-[44px] flex-1 cursor-pointer bg-[#1752C8] px-4 py-2 text-[13px] font-semibold text-white transition-colors hover:bg-[#1241A1]"
          >
            Draft email
          </button>
        </div>
      </aside>
    </div>
  );
}
