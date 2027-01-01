import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import {
  checkEmailSyntax,
  CONTACT_VERIFICATION_DISCLAIMER,
} from '../../shared/contacts';
import { findRepeatedEmails } from '../../shared/dedupe';
import { generateOutreachDraft } from '../../shared/draft';
import type {
  ExporterProfile,
  OutreachDraft,
  OutreachRecord,
  Prospect,
  SavedBuyer,
} from '../../shared/types';
import {
  connectGmail,
  disconnectGmail,
  getGmailAuthState,
  isGmailConfigured,
  sendDraftViaGmail,
} from '../lib/gmail';

interface OutreachViewProps {
  buyers: SavedBuyer[];
  selectedBuyer: Prospect | null;
  drafts: OutreachDraft[];
  outreachHistory: OutreachRecord[];
  exporterProfile: ExporterProfile;
  onSelectBuyer: (buyer: Prospect) => void;
  onSaveDraft: (draft: OutreachDraft) => void;
  onSaveExporterProfile: (profile: ExporterProfile) => void;
  onRecordOutreach: (record: OutreachRecord) => void;
}

const MAX_PDF_BYTES = 10 * 1024 * 1024;

export function OutreachView({
  buyers,
  selectedBuyer,
  drafts,
  outreachHistory,
  exporterProfile,
  onSelectBuyer,
  onSaveDraft,
  onSaveExporterProfile,
  onRecordOutreach,
}: OutreachViewProps) {
  const activeBuyer = selectedBuyer ?? buyers[0] ?? null;
  const existingDraft = activeBuyer
    ? drafts.find((d) => d.buyerId === activeBuyer.id)
    : undefined;

  const [to, setTo] = useState('');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [copiedNotice, setCopiedNotice] = useState<string | null>(null);
  const [showExporterForm, setShowExporterForm] = useState(
    !exporterProfile.companyName.trim() || !exporterProfile.senderName.trim(),
  );
  const [profileDraft, setProfileDraft] = useState<ExporterProfile>(exporterProfile);

  const [attachedFile, setAttachedFile] = useState<File | null>(null);
  const [attachmentError, setAttachmentError] = useState<string | null>(null);
  const [reattachHint, setReattachHint] = useState<string | null>(null);

  const [gmailConnected, setGmailConnected] = useState(() => getGmailAuthState().connected);
  const [gmailBusy, setGmailBusy] = useState(false);
  const [gmailMessage, setGmailMessage] = useState<{ tone: 'ok' | 'warn' | 'err'; text: string } | null>(null);
  const [showConfirmModal, setShowConfirmModal] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const sendLockRef = useRef(false);

  const gmailConfigured = isGmailConfigured();

  useEffect(() => {
    setProfileDraft(exporterProfile);
  }, [exporterProfile]);

  useEffect(() => {
    if (!activeBuyer) {
      setTo('');
      setSubject('');
      setBody('');
      setReattachHint(null);
      return;
    }
    if (existingDraft) {
      setTo(existingDraft.to);
      setSubject(existingDraft.subject);
      setBody(existingDraft.body);
      setReattachHint(
        existingDraft.lastAttachmentName && !attachedFile
          ? existingDraft.lastAttachmentName
          : null,
      );
    } else {
      const generated = generateOutreachDraft(activeBuyer, exporterProfile);
      setTo(activeBuyer.emails[0]?.email ?? '');
      setSubject(generated.subject);
      setBody(generated.body);
      setReattachHint(null);
    }
    setGmailMessage(null);
    setShowConfirmModal(false);
  }, [activeBuyer?.id]);

  const handleSaveDraft = (overrideAttachmentName?: string) => {
    if (!activeBuyer) return;
    const draft: OutreachDraft = {
      id: existingDraft?.id ?? `draft-${activeBuyer.id}`,
      buyerId: activeBuyer.id,
      buyerName: activeBuyer.companyName,
      websiteUrl: activeBuyer.websiteUrl,
      to: to.trim(),
      subject,
      body,
      lastAttachmentName:
        overrideAttachmentName !== undefined
          ? overrideAttachmentName || undefined
          : attachedFile?.name ?? existingDraft?.lastAttachmentName,
      updatedAt: new Date().toISOString(),
    };
    onSaveDraft(draft);
    setSavedNotice('Draft saved locally.');
    window.setTimeout(() => setSavedNotice(null), 3000);
  };

  const handleRegenerate = () => {
    if (!activeBuyer) return;
    const generated = generateOutreachDraft(activeBuyer, profileDraft);
    setSubject(generated.subject);
    setBody(generated.body);
    setSavedNotice('Draft regenerated.');
    window.setTimeout(() => setSavedNotice(null), 3000);
  };

  const handleCopyDraft = async () => {
    const text = `To: ${to.trim() || '(no recipient)'}\nSubject: ${subject}\n\n${body}`;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedNotice('Copied to clipboard.');
    } catch {
      setCopiedNotice('Clipboard blocked — select text and copy manually.');
    }
    window.setTimeout(() => setCopiedNotice(null), 3500);
  };

  const handlePdfChange = (e: ChangeEvent<HTMLInputElement>) => {
    setAttachmentError(null);
    const file = e.target.files?.[0];
    if (!file) return;
    const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
    if (!isPdf) {
      setAttachmentError('Only PDF files are supported for attachments.');
      e.target.value = '';
      return;
    }
    if (file.size > MAX_PDF_BYTES) {
      setAttachmentError('PDF must be 10 MB or smaller.');
      e.target.value = '';
      return;
    }
    setAttachedFile(file);
    setReattachHint(null);
    handleSaveDraft(file.name);
  };

  const handleConnectGmail = async () => {
    setGmailBusy(true);
    setGmailMessage(null);
    const result = await connectGmail();
    setGmailBusy(false);
    if (result.ok) {
      setGmailConnected(true);
      setGmailMessage({
        tone: 'ok',
        text: 'Gmail connected with send-only permission. Token stays in memory only.',
      });
    } else {
      setGmailConnected(false);
      setGmailMessage({
        tone: 'warn',
        text: `${result.error} You can keep editing and copying drafts without signing in.`,
      });
    }
  };

  const handleDisconnectGmail = () => {
    disconnectGmail();
    setGmailConnected(false);
    setGmailMessage({ tone: 'ok', text: 'Gmail disconnected and in-memory token cleared.' });
  };

  const emailCheck = to.trim() ? checkEmailSyntax(to.trim()) : null;
  const matchedBuyerEmail = activeBuyer?.emails.find(
    (c) => c.email.toLowerCase() === to.trim().toLowerCase(),
  );
  const repeatedMap = findRepeatedEmails(buyers);
  const repeatedForRecipient = to.trim() ? repeatedMap[to.trim().toLowerCase()] : undefined;
  const previouslyContacted = to.trim()
    ? outreachHistory.find(
        (r) => r.to.toLowerCase() === to.trim().toLowerCase() && r.outcome === 'sent',
      )
    : undefined;

  const canOpenConfirm = Boolean(
    activeBuyer &&
      to.trim() &&
      emailCheck?.syntaxStatus === 'valid' &&
      subject.trim() &&
      body.trim() &&
      gmailConnected &&
      !isSending,
  );

  const handleConfirmSend = async () => {
    if (!activeBuyer || sendLockRef.current) return;
    sendLockRef.current = true;
    setIsSending(true);
    setGmailMessage(null);

    try {
      const attachment = attachedFile
        ? {
            filename: attachedFile.name,
            mimeType: 'application/pdf',
            data: new Uint8Array(await attachedFile.arrayBuffer()),
          }
        : undefined;

      const result = await sendDraftViaGmail({
        to: to.trim(),
        subject: subject.trim(),
        body,
        attachment,
      });

      const sentAt = new Date().toISOString();
      if (result.outcome === 'sent') {
        onRecordOutreach({
          id: `out-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          buyerId: activeBuyer.id,
          buyerName: activeBuyer.companyName,
          to: to.trim(),
          subject: subject.trim(),
          attachmentName: attachedFile?.name,
          outcome: 'sent',
          gmailMessageId: result.gmailMessageId,
          statusMessage: 'Accepted by Gmail.',
          sentAt,
        });
        setShowConfirmModal(false);
        setGmailMessage({
          tone: 'ok',
          text: `Sent via Gmail (ID: ${result.gmailMessageId}). Recorded in History.`,
        });
      } else if (result.outcome === 'failed') {
        onRecordOutreach({
          id: `out-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          buyerId: activeBuyer.id,
          buyerName: activeBuyer.companyName,
          to: to.trim(),
          subject: subject.trim(),
          attachmentName: attachedFile?.name,
          outcome: 'failed',
          statusMessage: result.errorMessage,
          sentAt,
        });
        setShowConfirmModal(false);
        setGmailMessage({
          tone: 'err',
          text: `Gmail rejected the message: ${result.errorMessage}`,
        });
      } else {
        onRecordOutreach({
          id: `out-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          buyerId: activeBuyer.id,
          buyerName: activeBuyer.companyName,
          to: to.trim(),
          subject: subject.trim(),
          attachmentName: attachedFile?.name,
          outcome: 'uncertain',
          statusMessage: result.errorMessage,
          sentAt,
        });
        setShowConfirmModal(false);
        setGmailMessage({ tone: 'warn', text: result.errorMessage });
      }
    } finally {
      setIsSending(false);
      sendLockRef.current = false;
    }
  };

  if (!activeBuyer) {
    return (
      <div className="space-y-6">
        <div className="border-b border-[#E2E0D8] pb-5">
          <h1 className="font-editorial text-[32px] font-medium leading-tight text-[#0C1B33]">
            Outreach drafts
          </h1>
          <p className="mt-1 text-[13px] text-[#42526B]">
            Prepare editable introductions without signing in.
          </p>
        </div>
        <div className="border border-[#E2E0D8] bg-white px-6 py-10 text-center text-[13px] text-[#42526B]">
          Open a company from Discover or Saved buyers and choose “Draft email” to start an introduction.
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#E2E0D8] pb-5">
        <div>
          <h1 className="font-editorial text-[32px] font-medium leading-tight text-[#0C1B33]">
            Outreach draft
          </h1>
          <p className="mt-1 text-[13px] text-[#42526B]">
            Edit, attach a product PDF, review the recipient, and copy without signing in.
          </p>
        </div>
        {buyers.length > 0 && (
          <div className="flex items-center gap-2">
            <label htmlFor="outreach-buyer-select" className="font-meta text-[10px] uppercase tracking-[0.1em] text-[#6B788E]">
              Recipient
            </label>
            <select
              id="outreach-buyer-select"
              value={activeBuyer.id}
              onChange={(e) => {
                const found = buyers.find((b) => b.id === e.target.value);
                if (found) onSelectBuyer(found);
              }}
              className="border border-[#C6CBD4] bg-white px-3 py-1.5 text-[13px] text-[#0C1B33]"
            >
              {!buyers.some((b) => b.id === activeBuyer.id) && (
                <option value={activeBuyer.id}>{activeBuyer.companyName} (unsaved)</option>
              )}
              {buyers.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.companyName} — {b.locationText}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {/* Exporter profile */}
      <section className="border border-[#E2E0D8] bg-white px-5 py-3.5">
        <div className="flex items-center justify-between">
          <h2 className="font-meta text-[10px] font-medium uppercase tracking-[0.1em] text-[#6B788E]">
            Your exporter details (saved locally)
          </h2>
          <button
            type="button"
            onClick={() => setShowExporterForm((prev) => !prev)}
            className="cursor-pointer text-[12px] font-medium text-[#1752C8] hover:underline"
          >
            {showExporterForm ? 'Hide' : 'Edit'}
          </button>
        </div>
        {showExporterForm && (
          <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            <input
              type="text"
              placeholder="Your name"
              value={profileDraft.senderName}
              onChange={(e) => setProfileDraft((p) => ({ ...p, senderName: e.target.value }))}
              className="border border-[#C6CBD4] bg-white px-3 py-1.5 text-[13px]"
            />
            <input
              type="text"
              placeholder="Company name"
              value={profileDraft.companyName}
              onChange={(e) => setProfileDraft((p) => ({ ...p, companyName: e.target.value }))}
              className="border border-[#C6CBD4] bg-white px-3 py-1.5 text-[13px]"
            />
            <input
              type="text"
              placeholder="City, State, India"
              value={profileDraft.cityState}
              onChange={(e) => setProfileDraft((p) => ({ ...p, cityState: e.target.value }))}
              className="border border-[#C6CBD4] bg-white px-3 py-1.5 text-[13px]"
            />
            <input
              type="text"
              placeholder="Website (optional)"
              value={profileDraft.website}
              onChange={(e) => setProfileDraft((p) => ({ ...p, website: e.target.value }))}
              className="border border-[#C6CBD4] bg-white px-3 py-1.5 text-[13px]"
            />
            <input
              type="text"
              placeholder="Phone / WhatsApp (optional)"
              value={profileDraft.phone}
              onChange={(e) => setProfileDraft((p) => ({ ...p, phone: e.target.value }))}
              className="border border-[#C6CBD4] bg-white px-3 py-1.5 text-[13px]"
            />
            <button
              type="button"
              onClick={() => {
                onSaveExporterProfile(profileDraft);
                setSavedNotice('Exporter details saved.');
                window.setTimeout(() => setSavedNotice(null), 2500);
              }}
              className="cursor-pointer border border-[#0C1B33] bg-white px-3 py-1.5 text-[13px] font-medium text-[#0C1B33] hover:bg-[#FAF9F6]"
            >
              Save details
            </button>
          </div>
        )}
      </section>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        {/* Draft composer */}
        <section className="space-y-4 border border-[#E2E0D8] bg-white p-5 lg:col-span-2">
          <div>
            <label htmlFor="draft-to" className="font-meta mb-1 block text-[10px] font-medium uppercase tracking-[0.1em] text-[#6B788E]">
              To (recipient email)
            </label>
            <input
              id="draft-to"
              type="email"
              value={to}
              onChange={(e) => setTo(e.target.value)}
              placeholder="Paste published buyer email (e.g., wholesale@company.com)"
              className="font-meta w-full border border-[#C6CBD4] bg-white px-3 py-2 text-[13px] text-[#0C1B33]"
            />
            <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-[#42526B]">
              {emailCheck && (
                <span className="inline-flex items-center gap-1.5">
                  <span
                    className={`inline-block h-1.5 w-1.5 rounded-full ${
                      emailCheck.syntaxStatus === 'valid' ? 'bg-emerald-600' : 'bg-red-600'
                    }`}
                  />
                  {emailCheck.syntaxLabel}
                </span>
              )}
              {matchedBuyerEmail && matchedBuyerEmail.domainStatus !== 'not_checked' && (
                <span className="inline-flex items-center gap-1.5">
                  <span
                    className={`inline-block h-1.5 w-1.5 rounded-full ${
                      matchedBuyerEmail.domainStatus === 'mx_found' ? 'bg-emerald-600' : 'bg-amber-600'
                    }`}
                  />
                  Mail domain: {matchedBuyerEmail.domainStatus}
                </span>
              )}
              {repeatedForRecipient && repeatedForRecipient.length > 1 && (
                <span className="inline-flex items-center gap-1.5 text-amber-800">
                  <span className="inline-block h-1.5 w-1.5 rounded-full bg-amber-600" />
                  Shared by {repeatedForRecipient.length} saved buyers
                </span>
              )}
              {previouslyContacted && (
                <span className="font-meta text-[#6B788E]">
                  Sent {new Date(previouslyContacted.sentAt).toLocaleDateString()}
                </span>
              )}
            </div>
            <p className="mt-1 text-[11px] text-[#6B788E]">{CONTACT_VERIFICATION_DISCLAIMER}</p>
          </div>

          <div>
            <label htmlFor="draft-subject" className="font-meta mb-1 block text-[10px] font-medium uppercase tracking-[0.1em] text-[#6B788E]">
              Subject
            </label>
            <input
              id="draft-subject"
              type="text"
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              className="w-full border border-[#C6CBD4] bg-white px-3 py-2 text-[14px] text-[#0C1B33]"
            />
          </div>

          <div>
            <div className="mb-1 flex items-center justify-between">
              <label htmlFor="draft-body" className="font-meta block text-[10px] font-medium uppercase tracking-[0.1em] text-[#6B788E]">
                Message
              </label>
              <button
                type="button"
                onClick={handleRegenerate}
                className="cursor-pointer text-[12px] font-medium text-[#1752C8] hover:underline"
              >
                Regenerate intro
              </button>
            </div>
            <textarea
              id="draft-body"
              rows={11}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              className="w-full border border-[#C6CBD4] bg-white px-3 py-2.5 text-[14px] leading-relaxed text-[#0C1B33]"
            />
          </div>

          {/* PDF attachment */}
          <div className="border border-[#E2E0D8] bg-[#FAF9F6] p-3.5">
            <label htmlFor="draft-pdf" className="font-meta block text-[10px] font-medium uppercase tracking-[0.1em] text-[#6B788E]">
              Product catalog PDF (optional · max 10 MB)
            </label>
            <input
              id="draft-pdf"
              type="file"
              accept="application/pdf,.pdf"
              onChange={handlePdfChange}
              className="mt-2 block w-full text-[12px] text-[#42526B] file:mr-3 file:cursor-pointer file:border file:border-[#C6CBD4] file:bg-white file:px-3 file:py-1 file:text-[12px] file:font-medium file:text-[#0C1B33] hover:file:border-[#0C1B33]"
            />
            {attachedFile && (
              <div className="mt-2 flex items-center justify-between gap-2 text-[12px] text-[#0C1B33]">
                <span className="font-meta">
                  {attachedFile.name} ({Math.round(attachedFile.size / 1024)} KB)
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setAttachedFile(null);
                    handleSaveDraft('');
                  }}
                  className="cursor-pointer text-red-700 hover:underline"
                >
                  Remove
                </button>
              </div>
            )}
            {reattachHint && !attachedFile && (
              <p className="mt-2 text-[12px] text-amber-800">
                Previously selected PDF “{reattachHint}” must be reattached after reload.
              </p>
            )}
            {attachmentError && (
              <p role="alert" className="mt-2 text-[12px] font-medium text-red-700">
                {attachmentError}
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            <button
              type="button"
              onClick={() => handleSaveDraft()}
              className="min-h-[40px] cursor-pointer border border-[#C6CBD4] bg-white px-4 py-2 text-[13px] font-medium text-[#0C1B33] hover:border-[#0C1B33]"
            >
              Save draft
            </button>
            <button
              type="button"
              onClick={handleCopyDraft}
              className="min-h-[40px] cursor-pointer border border-[#C6CBD4] bg-white px-4 py-2 text-[13px] font-medium text-[#0C1B33] hover:border-[#0C1B33]"
            >
              Copy email
            </button>
            {savedNotice && <span className="text-[12px] font-medium text-emerald-700">{savedNotice}</span>}
            {copiedNotice && <span className="text-[12px] font-medium text-[#1752C8]">{copiedNotice}</span>}
          </div>
        </section>

        {/* Optional Gmail panel */}
        <aside className="space-y-4 border border-[#E2E0D8] bg-white p-5">
          <div>
            <h2 className="font-meta text-[10px] font-medium uppercase tracking-[0.12em] text-[#6B788E]">
              Send via Gmail (optional)
            </h2>
            <p className="mt-2 text-[12px] leading-relaxed text-[#42526B]">
              Uses send-only permission (<code className="font-meta text-[11px]">gmail.send</code>).
              Tokens stay in memory only and clear on reload.
            </p>
          </div>

          <div className="flex items-center gap-2 border-y border-[#E2E0D8] py-2.5 text-[12px]">
            <span
              className={`inline-block h-1.5 w-1.5 rounded-full ${
                gmailConnected ? 'bg-emerald-600' : 'bg-[#9AA5B4]'
              }`}
            />
            <span className="font-medium text-[#0C1B33]">
              {gmailConnected ? 'Connected (in-memory)' : 'Not connected'}
            </span>
          </div>

          {!gmailConfigured ? (
            <p className="text-[12px] leading-relaxed text-[#42526B]">
              Set <code className="font-meta text-[11px]">VITE_GOOGLE_CLIENT_ID</code> to enable direct
              Gmail sending. Editing, PDF selection, and copy-to-clipboard work without signing in.
            </p>
          ) : !gmailConnected ? (
            <button
              type="button"
              disabled={gmailBusy}
              onClick={handleConnectGmail}
              className="min-h-[40px] w-full cursor-pointer border border-[#0C1B33] bg-white px-4 py-2 text-[13px] font-semibold text-[#0C1B33] hover:bg-[#FAF9F6] disabled:opacity-50"
            >
              {gmailBusy ? 'Connecting…' : 'Connect Gmail (send-only)'}
            </button>
          ) : (
            <button
              type="button"
              onClick={handleDisconnectGmail}
              className="min-h-[38px] w-full cursor-pointer border border-[#C6CBD4] bg-white px-3 py-1.5 text-[12px] font-medium text-[#42526B] hover:border-[#0C1B33]"
            >
              Disconnect Gmail
            </button>
          )}

          <button
            type="button"
            disabled={!canOpenConfirm}
            onClick={() => setShowConfirmModal(true)}
            className="min-h-[44px] w-full cursor-pointer bg-[#1752C8] px-4 py-2 text-[13px] font-semibold text-white transition-colors hover:bg-[#1241A1] disabled:cursor-not-allowed disabled:bg-[#B0C4EB]"
          >
            Review &amp; send via Gmail
          </button>

          <p className="text-[11px] leading-relaxed text-[#6B788E]">
            In Google OAuth testing mode, access may be limited to configured test users. Use “Copy
            email” anytime authorization is unavailable.
          </p>

          {gmailMessage && (
            <div
              role={gmailMessage.tone === 'err' ? 'alert' : 'status'}
              className={`border border-[#E2E0D8] border-l-2 bg-[#FAF9F6] px-3 py-2 text-[12px] text-[#0C1B33] ${
                gmailMessage.tone === 'ok'
                  ? 'border-l-emerald-600'
                  : gmailMessage.tone === 'warn'
                    ? 'border-l-amber-600'
                    : 'border-l-red-700'
              }`}
            >
              {gmailMessage.text}
            </div>
          )}
        </aside>
      </div>

      {/* Confirmation dialog */}
      {showConfirmModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0C1B33]/40 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Confirm email send"
        >
          <div className="w-full max-w-md space-y-4 border border-[#E2E0D8] bg-white p-6">
            <h2 className="font-editorial text-[22px] font-medium text-[#0C1B33]">
              Confirm email send
            </h2>
            <dl className="divide-y divide-[#E2E0D8] border-y border-[#E2E0D8] text-[13px]">
              <div className="py-2">
                <dt className="font-meta text-[10px] uppercase tracking-[0.1em] text-[#6B788E]">Recipient</dt>
                <dd className="font-meta mt-0.5 break-all text-[#0C1B33]">{to.trim()}</dd>
              </div>
              <div className="py-2">
                <dt className="font-meta text-[10px] uppercase tracking-[0.1em] text-[#6B788E]">Company</dt>
                <dd className="mt-0.5 text-[#0C1B33]">{activeBuyer.companyName}</dd>
              </div>
              <div className="py-2">
                <dt className="font-meta text-[10px] uppercase tracking-[0.1em] text-[#6B788E]">Subject</dt>
                <dd className="mt-0.5 text-[#0C1B33]">{subject.trim()}</dd>
              </div>
              <div className="py-2">
                <dt className="font-meta text-[10px] uppercase tracking-[0.1em] text-[#6B788E]">Attachment</dt>
                <dd className="font-meta mt-0.5 text-[12px] text-[#0C1B33]">
                  {attachedFile ? `${attachedFile.name} (${Math.round(attachedFile.size / 1024)} KB)` : 'None'}
                </dd>
              </div>
            </dl>
            <p className="text-[12px] leading-relaxed text-[#42526B]">
              Recorded as Sent only when Gmail accepts the request and returns a message ID.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={isSending}
                onClick={() => setShowConfirmModal(false)}
                className="min-h-[40px] cursor-pointer border border-[#C6CBD4] bg-white px-4 py-2 text-[13px] font-medium text-[#0C1B33]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isSending}
                onClick={handleConfirmSend}
                className="min-h-[40px] cursor-pointer bg-[#1752C8] px-4 py-2 text-[13px] font-semibold text-white hover:bg-[#1241A1] disabled:bg-[#7A9DE0]"
              >
                {isSending ? 'Sending…' : 'Confirm & send'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
