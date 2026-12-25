import { useState } from 'react';
import { CheckCircle2, Loader2, RotateCcw, ShieldCheck, X } from 'lucide-react';
import { apiFetch, ApiError } from '../lib/api';

interface CaseClosureModalProps {
  open: boolean;
  mode: 'resolve' | 'close' | 'reopen';
  caseId: string;
  caseReference: string;
  currentStatus: string;
  onClose: () => void;
  onCompleted: (result: { status: string; message: string }) => void;
}

export function CaseClosureModal({
  open,
  mode,
  caseId,
  caseReference,
  currentStatus,
  onClose,
  onCompleted,
}: CaseClosureModalProps) {
  const [reason, setReason] = useState('');
  const [verificationSummary, setVerificationSummary] = useState('');
  const [publicUpdateNote, setPublicUpdateNote] = useState(
    mode === 'resolve'
      ? 'Case Update: The person reported in your case has been verified as found. Your case has been marked as resolved.'
      : 'Case Update: Your case has been formally closed following authorized review.',
  );
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const isReopen = mode === 'reopen';
  const title =
    mode === 'resolve'
      ? 'Mark Case as Resolved'
      : mode === 'close'
        ? 'Close Case Formally'
        : 'Reopen Case';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (reason.trim().length < 5) {
      setError('Please enter a clear reason (at least 5 characters).');
      return;
    }
    setSubmitting(true);
    try {
      if (isReopen) {
        await apiFetch(`/cases/${caseId}/reopen`, {
          method: 'POST',
          body: { reopenReason: reason.trim() },
        });
        onCompleted({
          status: 'active',
          message: `${caseReference} reopened and returned to active review.`,
        });
      } else {
        const outcome = mode === 'resolve' ? 'resolved' : 'closed';
        await apiFetch(`/cases/${caseId}/close`, {
          method: 'POST',
          body: {
            outcome,
            closureReason: reason.trim(),
            verificationSummary: verificationSummary.trim() || undefined,
            publicUpdateNote: publicUpdateNote.trim() || undefined,
          },
        });
        onCompleted({
          status: outcome,
          message:
            outcome === 'resolved'
              ? `${caseReference} marked as resolved. Reporter status lookup and staff notifications updated.`
              : `${caseReference} formally closed. Public photo auto-hidden and audit record saved.`,
        });
      }
      setReason('');
      setVerificationSummary('');
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to update case lifecycle.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 backdrop-blur-xs p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="case-lifecycle-modal-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg rounded-xl border border-line bg-panel shadow-2xl overflow-hidden animate-panel"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-line flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            {isReopen ? (
              <RotateCcw className="h-4.5 w-4.5 text-amber-warn shrink-0" />
            ) : (
              <CheckCircle2 className="h-4.5 w-4.5 text-accent shrink-0" />
            )}
            <div className="min-w-0">
              <h2 id="case-lifecycle-modal-title" className="text-sm font-semibold text-ink truncate">
                {title}
              </h2>
              <p className="text-[11px] font-mono text-muted truncate">
                {caseReference} · Current: {currentStatus.replace(/_/g, ' ')}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-muted hover:text-ink hover:bg-subtle cursor-pointer"
            aria-label="Close dialog"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          {error && (
            <div className="rounded-lg border border-coral-crit/35 bg-coral-crit/10 px-3 py-2 text-xs text-coral-crit">
              {error}
            </div>
          )}

          <label className="block space-y-1">
            <span className="text-xs font-medium text-ink">
              {isReopen ? 'Reason for reopening *' : 'Resolution / closure reason *'}
            </span>
            <textarea
              required
              rows={3}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder={
                isReopen
                  ? 'e.g. New verified sighting reported requiring follow-up review.'
                  : 'e.g. Verified reunited safely with family via hospital desk confirmation.'
              }
              className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none"
            />
          </label>

          {!isReopen && (
            <>
              <label className="block space-y-1">
                <span className="text-xs font-medium text-ink">Verification record (optional)</span>
                <textarea
                  rows={2}
                  value={verificationSummary}
                  onChange={(e) => setVerificationSummary(e.target.value)}
                  placeholder="Summarize how recovery or outcome was verified (no raw phone numbers)."
                  className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-xs font-medium text-ink">Reporter status update message</span>
                <textarea
                  rows={2}
                  value={publicUpdateNote}
                  onChange={(e) => setPublicUpdateNote(e.target.value)}
                  className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none"
                />
                <span className="block text-[11px] text-muted">
                  Shown to the original reporter on the secure token lookup page. Phone numbers/CNICs are auto-redacted.
                </span>
              </label>
            </>
          )}

          <div className="rounded-lg border border-line bg-subtle/40 p-3 flex items-start gap-2 text-[11px] text-muted">
            <ShieldCheck className="h-4 w-4 text-accent shrink-0 mt-0.5" />
            <span>
              {isReopen
                ? 'This action records your account ID, timestamp, and reason in the permanent audit log and notifies the assigned responder.'
                : 'This supervisor-only action updates the case timeline, logs an audit entry, notifies authorized responders, and hides public subject photos automatically.'}
            </span>
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-line">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-medium rounded-lg border border-line text-ink hover:bg-subtle cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className={`btn-primary-polish inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg text-white cursor-pointer disabled:opacity-60 ${
                isReopen ? 'bg-amber-warn hover:opacity-90' : 'bg-accent hover:bg-accent-hover'
              }`}
            >
              {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <span>
                {mode === 'resolve'
                  ? 'Confirm Resolved'
                  : mode === 'close'
                    ? 'Confirm Close Case'
                    : 'Confirm Reopen'}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
