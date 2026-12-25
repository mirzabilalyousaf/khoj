import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Check,
  CheckCircle2,
  Copy,
  Loader2,
  Megaphone,
  Send,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { apiFetch, ApiError } from '../lib/api';
import { KHOJ_OFFICIAL_CHANNELS, type SocialChannelId } from '../lib/socialChannels';

interface PrivacyCheck {
  id: string;
  label: string;
  passed: boolean;
  detail: string;
}

export interface SocialAnnouncementRow {
  id: string;
  case_id: string;
  case_reference: string;
  channel: SocialChannelId;
  template_type: string;
  headline: string;
  body_text: string;
  privacy_checks: PrivacyCheck[];
  consent_verified: boolean;
  status: string;
  created_by_name?: string;
  approved_by_name?: string;
  approved_at?: string | null;
  published_at?: string | null;
  external_post_url?: string | null;
  review_notes?: string | null;
  created_at: string;
}

interface CaseAnnouncementsPanelProps {
  caseId: string;
  caseCategory?: string;
  userRole: string;
  onNotify: (title: string, detail?: string, tone?: 'info' | 'success' | 'warning') => void;
}

export function CaseAnnouncementsPanel({
  caseId,
  caseCategory = 'missing_person',
  userRole,
  onNotify,
}: CaseAnnouncementsPanelProps) {
  const [rows, setRows] = useState<SocialAnnouncementRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [channel, setChannel] = useState<SocialChannelId>('whatsapp_channel');
  const [consentVerified, setConsentVerified] = useState(false);
  const [drafting, setDrafting] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [postUrls, setPostUrls] = useState<Record<string, string>>({});

  const isSupervisor = userRole === 'supervisor' || userRole === 'admin';
  const isRestrictedCategory =
    caseCategory === 'unidentified_deceased' ||
    caseCategory === 'unidentified_patient' ||
    caseCategory === 'hospital_patient';

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiFetch<SocialAnnouncementRow[]>(`/cases/${caseId}/announcements`);
      setRows(Array.isArray(data) ? data : []);
    } catch {
      // ignore silently if unauthorized
    } finally {
      setLoading(false);
    }
  }, [caseId]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleDraft = async () => {
    setDrafting(true);
    try {
      await apiFetch(`/cases/${caseId}/announcements/draft`, {
        method: 'POST',
        body: { channel, consentVerified },
      });
      onNotify(
        'Announcement drafted',
        'Privacy checks executed. Queued for supervisor review before publishing.',
        'success',
      );
      await load();
    } catch (err) {
      onNotify('Draft blocked', err instanceof ApiError ? err.message : 'Unable to create draft.', 'warning');
    } finally {
      setDrafting(false);
    }
  };

  const handleReview = async (id: string, decision: 'approved' | 'rejected') => {
    try {
      await apiFetch(`/announcements/${id}/review`, {
        method: 'POST',
        body: { decision, confirmConsent: decision === 'approved' },
      });
      onNotify(
        decision === 'approved' ? 'Approved for manual publish' : 'Announcement rejected',
        decision === 'approved'
          ? 'Copy the safe text and post to the official KHOJ channel.'
          : 'The announcement will not be published.',
        decision === 'approved' ? 'success' : 'warning',
      );
      await load();
    } catch (err) {
      onNotify('Review failed', err instanceof ApiError ? err.message : 'Unable to review announcement.', 'warning');
    }
  };

  const handleMarkPublished = async (id: string) => {
    try {
      await apiFetch(`/announcements/${id}/mark-published`, {
        method: 'POST',
        body: { externalPostUrl: postUrls[id]?.trim() || undefined },
      });
      onNotify('Publication recorded', 'Timeline and audit log updated.', 'success');
      await load();
    } catch (err) {
      onNotify('Could not record', err instanceof ApiError ? err.message : 'Invalid URL or status.', 'warning');
    }
  };

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId(null), 1600);
    } catch {
      // ignore
    }
  };

  return (
    <div className="rounded-xl border border-line bg-panel overflow-hidden">
      <div className="px-5 py-4 border-b border-line flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-ink flex items-center gap-2">
            <Megaphone className="h-4 w-4 text-accent" />
            <span>Public Awareness Announcements</span>
          </h3>
          <p className="text-[11px] text-muted mt-0.5">
            Privacy-checked drafts require supervisor approval before manual posting to official KHOJ channels.
          </p>
        </div>
      </div>

      <div className="p-5 space-y-4">
        {isRestrictedCategory ? (
          <div className="rounded-lg border border-amber-warn/40 bg-subtle/50 p-3.5 flex items-start gap-2.5 text-xs text-ink">
            <AlertTriangle className="h-4 w-4 text-amber-warn shrink-0 mt-0.5" />
            <div>
              <div className="font-semibold">Excluded from public posting by default</div>
              <p className="text-muted mt-0.5">
                Confidential hospital patient and unidentified deceased-person cases are blocked from public social announcement drafting.
              </p>
            </div>
          </div>
        ) : (
          <div className="rounded-lg border border-line bg-canvas p-4 space-y-3">
            <div className="flex flex-wrap items-end gap-3">
              <label className="space-y-1 flex-1 min-w-[180px]">
                <span className="text-[11px] font-medium text-muted">Target official channel</span>
                <select
                  value={channel}
                  onChange={(e) => setChannel(e.target.value as SocialChannelId)}
                  className="w-full rounded-lg border border-line bg-panel px-3 py-2 text-xs text-ink outline-none"
                >
                  {KHOJ_OFFICIAL_CHANNELS.map((ch) => (
                    <option key={ch.id} value={ch.id}>
                      {ch.label} ({ch.handle})
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                disabled={drafting}
                onClick={handleDraft}
                className="btn-primary-polish inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-accent hover:bg-accent-hover disabled:opacity-60 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
              >
                {drafting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
                <span>Draft safe announcement</span>
              </button>
            </div>
            <label className="inline-flex items-center gap-2 text-xs text-ink cursor-pointer">
              <input
                type="checkbox"
                checked={consentVerified}
                onChange={(e) => setConsentVerified(e.target.checked)}
                className="rounded border-line accent-accent"
              />
              <span>Reporter / guardian or authorized institutional consent has been verified for public sharing.</span>
            </label>
          </div>
        )}

        {loading && rows.length === 0 ? (
          <div className="py-6 text-center text-xs text-muted flex items-center justify-center gap-2">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading announcements…
          </div>
        ) : rows.length === 0 ? (
          <p className="text-xs text-muted py-2">
            No social announcements drafted for this case yet.
          </p>
        ) : (
          <div className="space-y-3">
            {rows.map((ann) => {
              const meta = KHOJ_OFFICIAL_CHANNELS.find((c) => c.id === ann.channel);
              return (
                <div key={ann.id} className="rounded-lg border border-line bg-canvas/60 p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="font-medium text-ink">
                      {meta?.label || ann.channel}
                      <span className="text-muted font-normal"> · {ann.case_reference} · {ann.status.replace(/_/g, ' ')}</span>
                    </div>
                    <span className="text-[11px] font-mono text-muted">
                      {new Date(ann.created_at).toLocaleString()}
                    </span>
                  </div>

                  <pre className="whitespace-pre-wrap break-words font-sans text-xs leading-relaxed text-ink bg-panel border border-line rounded-lg p-3">
                    {ann.body_text}
                  </pre>

                  {ann.privacy_checks?.length > 0 && (
                    <div className="space-y-1">
                      {ann.privacy_checks.map((chk) => (
                        <div key={chk.id} className="flex items-start gap-2 text-[11px]">
                          {chk.passed ? (
                            <CheckCircle2 className="h-3.5 w-3.5 text-accent shrink-0 mt-0.5" />
                          ) : (
                            <AlertTriangle className="h-3.5 w-3.5 text-amber-warn shrink-0 mt-0.5" />
                          )}
                          <span className="text-muted">
                            <strong className="text-ink font-medium">{chk.label}:</strong> {chk.detail}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}

                  {meta && (
                    <p className="text-[11px] text-muted flex items-start gap-1.5">
                      <ShieldCheck className="h-3.5 w-3.5 text-accent shrink-0 mt-0.5" />
                      <span>{meta.automationNote}</span>
                    </p>
                  )}

                  <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-line/70">
                    <button
                      type="button"
                      onClick={() => void handleCopy(ann.id, ann.body_text)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-line bg-panel hover:bg-subtle text-xs font-medium text-ink cursor-pointer"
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

                    {isSupervisor && ann.status === 'pending_approval' && (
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

                  {isSupervisor && (ann.status === 'manual_ready' || ann.status === 'approved') && (
                    <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-line/70">
                      <input
                        value={postUrls[ann.id] || ''}
                        onChange={(e) => setPostUrls((prev) => ({ ...prev, [ann.id]: e.target.value }))}
                        placeholder="Optional published post URL (https://...)"
                        className="flex-1 min-w-[200px] rounded-lg border border-line bg-panel px-3 py-1.5 text-xs text-ink outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => void handleMarkPublished(ann.id)}
                        className="px-3 py-1.5 rounded-lg border border-accent/40 bg-accent-soft text-accent text-xs font-semibold hover:bg-accent/15 cursor-pointer whitespace-nowrap"
                      >
                        Record as published
                      </button>
                    </div>
                  )}

                  {ann.status === 'published' && (
                    <div className="text-[11px] text-accent flex flex-wrap items-center gap-2">
                      <span>Published {ann.published_at ? new Date(ann.published_at).toLocaleString() : ''}</span>
                      {ann.external_post_url && (
                        <a
                          href={ann.external_post_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="underline inline-flex items-center gap-0.5"
                        >
                          View post <ArrowUpRight className="h-3 w-3" />
                        </a>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
