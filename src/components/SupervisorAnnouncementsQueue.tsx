import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Check,
  CheckCircle2,
  Copy,
  Megaphone,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { apiFetch, ApiError } from '../lib/api';
import { KHOJ_OFFICIAL_CHANNELS } from '../lib/socialChannels';
import type { SocialAnnouncementRow } from './CaseAnnouncementsPanel';

export function SupervisorAnnouncementsQueue({
  realtimeTick,
  onNotify,
}: {
  realtimeTick: number;
  onNotify: (title: string, detail?: string, tone?: 'info' | 'success' | 'warning') => void;
}) {
  const [items, setItems] = useState<SocialAnnouncementRow[]>([]);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [postUrls, setPostUrls] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    try {
      const data = await apiFetch<SocialAnnouncementRow[]>('/announcements');
      setItems(Array.isArray(data) ? data : []);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, realtimeTick]);

  const handleReview = async (id: string, decision: 'approved' | 'rejected') => {
    try {
      await apiFetch(`/announcements/${id}/review`, {
        method: 'POST',
        body: { decision, confirmConsent: decision === 'approved' },
      });
      onNotify(
        decision === 'approved' ? 'Announcement approved' : 'Announcement rejected',
        decision === 'approved'
          ? 'Ready for manual posting to the official KHOJ channel.'
          : 'Announcement declined.',
        decision === 'approved' ? 'success' : 'warning',
      );
      await load();
    } catch (err) {
      onNotify('Review failed', err instanceof ApiError ? err.message : 'Unable to save decision.', 'warning');
    }
  };

  const handlePublishRecord = async (id: string) => {
    try {
      await apiFetch(`/announcements/${id}/mark-published`, {
        method: 'POST',
        body: { externalPostUrl: postUrls[id]?.trim() || undefined },
      });
      onNotify('Publication recorded', 'Case timeline and audit log updated.', 'success');
      await load();
    } catch (err) {
      onNotify('Failed', err instanceof ApiError ? err.message : 'Provide a valid URL or retry.', 'warning');
    }
  };

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId(null), 1500);
    } catch {
      // ignore
    }
  };

  if (items.length === 0) return null;

  return (
    <div className="rounded-xl border border-line bg-panel p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-ink flex items-center gap-2">
            <Megaphone className="h-4 w-4 text-accent" />
            <span>Public Awareness Announcements Queue</span>
          </h3>
          <p className="text-[11px] text-muted mt-0.5">
            Privacy-checked announcements awaiting supervisor approval or manual publishing confirmation.
          </p>
        </div>
        <span className="text-xs font-mono tabular-nums text-muted">
          {items.filter((i) => i.status === 'pending_approval').length} pending review
        </span>
      </div>

      <div className="space-y-3">
        {items.map((ann) => {
          const meta = KHOJ_OFFICIAL_CHANNELS.find((c) => c.id === ann.channel);
          return (
            <div key={ann.id} className="rounded-lg border border-line bg-canvas p-4 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="font-medium text-ink">
                  {ann.case_reference}
                  <span className="text-muted font-normal"> · {meta?.label || ann.channel} · {ann.status.replace(/_/g, ' ')}</span>
                </div>
                <span className="text-[11px] font-mono text-muted">
                  {new Date(ann.created_at).toLocaleString()}
                </span>
              </div>

              <pre className="whitespace-pre-wrap break-words font-sans text-xs leading-relaxed text-ink bg-panel border border-line rounded-lg p-3 max-h-40 overflow-y-auto">
                {ann.body_text}
              </pre>

              {!ann.consent_verified && ann.status === 'pending_approval' && (
                <div className="flex items-center gap-1.5 text-[11px] text-amber-warn">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                  <span>Consent was not checked during drafting; approving confirms authorized consent.</span>
                </div>
              )}

              {meta && (
                <div className="flex items-center gap-1.5 text-[11px] text-muted">
                  <ShieldCheck className="h-3.5 w-3.5 text-accent shrink-0" />
                  <span>{meta.automationNote}</span>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleCopy(ann.id, ann.body_text)}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-line bg-panel hover:bg-subtle text-xs font-medium text-ink cursor-pointer"
                >
                  {copiedId === ann.id ? <Check className="h-3.5 w-3.5 text-accent" /> : <Copy className="h-3.5 w-3.5" />}
                  <span>{copiedId === ann.id ? 'Copied' : 'Copy text'}</span>
                </button>
                {meta && (
                  <a
                    href={meta.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-line bg-panel hover:bg-subtle text-xs font-medium text-ink"
                  >
                    <span>Open {meta.label}</span>
                    <ArrowUpRight className="h-3.5 w-3.5" />
                  </a>
                )}
                {ann.status === 'pending_approval' && (
                  <>
                    <button
                      type="button"
                      onClick={() => void handleReview(ann.id, 'approved')}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-accent hover:bg-accent-hover text-white text-xs font-semibold cursor-pointer"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      <span>Approve</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleReview(ann.id, 'rejected')}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-coral-crit/40 text-coral-crit hover:bg-coral-crit/10 text-xs font-medium cursor-pointer"
                    >
                      <XCircle className="h-3.5 w-3.5" />
                      <span>Reject</span>
                    </button>
                  </>
                )}
              </div>

              {(ann.status === 'manual_ready' || ann.status === 'approved') && (
                <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-line/60">
                  <input
                    value={postUrls[ann.id] || ''}
                    onChange={(e) => setPostUrls((prev) => ({ ...prev, [ann.id]: e.target.value }))}
                    placeholder="Published post URL (optional https://...)"
                    className="flex-1 min-w-[200px] rounded-lg border border-line bg-panel px-3 py-1.5 text-xs text-ink outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => void handlePublishRecord(ann.id)}
                    className="px-3 py-1.5 rounded-lg border border-accent/40 bg-accent-soft text-accent text-xs font-semibold cursor-pointer"
                  >
                    Record published
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
