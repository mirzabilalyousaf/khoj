import { useCallback, useEffect, useMemo, useState } from 'react';
import { Building2, CheckCircle2, Image as ImageIcon, Lock, RefreshCw, Search, Send } from 'lucide-react';
import { apiFetch, ApiError, getAuthToken } from '../lib/api';
import { EmptyState, SlideDrawer } from '../components/InteractivePrimitives';

interface PartnerUser {
  id: string;
  fullName: string;
  role: string;
  organizationId: string | null;
  organizationName: string | null;
  organizationStatus: string | null;
}

interface ReferralRow {
  id: string;
  organization_name: string;
  related_case_reference: string | null;
  direction: string;
  category: string;
  description: string;
  institution_location: string;
  status: string;
  approved_status_note: string;
  updated_at: string;
  has_case_photo?: boolean;
}

function ReferralCasePhoto({ referralId, hasPhoto }: { referralId: string; hasPhoto?: boolean }) {
  const [src, setSrc] = useState<string | null>(null);

  useEffect(() => {
    if (!hasPhoto) {
      setSrc(null);
      return;
    }
    let active = true;
    let objectUrl: string | null = null;
    const token = getAuthToken();
    const headers: Record<string, string> = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    fetch(`/api/v1/referrals/${encodeURIComponent(referralId)}/photo`, { headers })
      .then((res) => (res.ok ? res.blob() : null))
      .then((blob) => {
        if (!active || !blob) return;
        objectUrl = URL.createObjectURL(blob);
        setSrc(objectUrl);
      })
      .catch(() => {
        if (active) setSrc(null);
      });
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [referralId, hasPhoto]);

  if (!hasPhoto || !src) return null;

  return (
    <div className="flex items-center gap-3 rounded-lg border border-line bg-canvas p-2.5">
      <img
        src={src}
        alt="Authorized case subject photo"
        className="w-16 h-16 rounded-lg object-cover border border-line bg-subtle shrink-0"
      />
      <div className="space-y-0.5 text-[11px]">
        <div className="font-semibold text-ink">Authorized case reference photo</div>
        <p className="text-muted leading-snug">
          Shared with consent for active triage verification only. Do not redistribute externally.
        </p>
      </div>
    </div>
  );
}

interface PartnerPortalViewProps {
  user: PartnerUser | null;
  onOpenAuth: () => void;
  onNotify: (title: string, detail?: string, tone?: 'info' | 'success' | 'warning') => void;
}

export function PartnerPortalView({ user, onOpenAuth, onNotify }: PartnerPortalViewProps) {
  const [referrals, setReferrals] = useState<ReferralRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [selectedRef, setSelectedRef] = useState<ReferralRow | null>(null);

  const [relatedCaseRef, setRelatedCaseRef] = useState('');
  const [category, setCategory] = useState('Hospital Triage');
  const [department, setDepartment] = useState('');
  const [location, setLocation] = useState('');
  const [description, setDescription] = useState('');
  const [relevance, setRelevance] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const canUse = user?.role === 'partner_user';
  const isVerified = user?.organizationStatus === 'verified';

  const load = useCallback(async () => {
    if (!canUse) return;
    setLoading(true);
    try {
      const data = await apiFetch<ReferralRow[]>('/referrals');
      setReferrals(data);
    } catch (err) {
      onNotify('Unable to load referrals', err instanceof ApiError ? err.message : 'Request failed.', 'warning');
    } finally {
      setLoading(false);
    }
  }, [canUse, onNotify]);

  useEffect(() => {
    load();
  }, [load, user?.id]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return referrals.filter((r) => {
      const stOk = statusFilter === 'all' || r.status === statusFilter;
      const qOk =
        !q ||
        r.description.toLowerCase().includes(q) ||
        r.category.toLowerCase().includes(q) ||
        (r.related_case_reference || '').toLowerCase().includes(q);
      return stOk && qOk;
    });
  }, [referrals, search, statusFilter]);

  if (!canUse) {
    return (
      <div className="max-w-xl mx-auto rounded-xl border border-line bg-panel p-8 text-center space-y-4 animate-panel">
        <Lock className="h-7 w-7 text-muted mx-auto" />
        <h2 className="text-lg font-semibold text-ink">Partner institution session required</h2>
        <p className="text-sm text-muted leading-relaxed">
          Verified partner institutions can submit referrals and view only their own organization’s submissions and approved status notes.
        </p>
        <div className="flex flex-wrap justify-center gap-3 pt-2">
          <button
            type="button"
            onClick={onOpenAuth}
            className="px-4 py-2 text-xs font-medium text-white bg-accent hover:bg-accent-hover rounded-lg cursor-pointer"
          >
            Sign in / Create account
          </button>
        </div>
      </div>
    );
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      await apiFetch('/referrals', {
        method: 'POST',
        body: {
          relatedCaseReference: relatedCaseRef.trim() || undefined,
          category,
          department,
          institutionLocation: location,
          description,
          relevanceExplanation: relevance,
        },
      });
      setDescription('');
      setRelevance('');
      setLocation('');
      setDepartment('');
      onNotify('Referral submitted', 'Added to the authorized responder review queue.', 'success');
      await load();
    } catch (err) {
      onNotify('Submission blocked', err instanceof ApiError ? err.message : 'Failed to submit referral.', 'warning');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6 animate-panel">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-line pb-5">
        <div>
          <p className="text-[11px] font-medium uppercase tracking-[0.16em] text-muted flex items-center gap-2.5">
            <span className="h-px w-6 bg-muted/50 inline-block" />
            <span>Partner workspace</span>
          </p>
          <h1 className="font-display text-3xl font-bold text-ink mt-1.5 tracking-tight">
            {user.organizationName || 'Partner Organization'}
          </h1>
          <p className="text-sm text-muted mt-1 flex items-center gap-2">
            {isVerified ? (
              <span className="inline-flex items-center gap-1.5 text-accent font-medium">
                <CheckCircle2 className="h-4 w-4" /> Verified institution
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 text-amber-warn font-medium">
                <Lock className="h-4 w-4" /> Status: {user.organizationStatus || 'pending'} (referrals locked)
              </span>
            )}
            <span aria-hidden="true">·</span>
            <span>{user.fullName}</span>
          </p>
        </div>

        <button
          type="button"
          onClick={load}
          className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border border-line bg-panel rounded-lg text-ink hover:bg-subtle cursor-pointer"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh</span>
        </button>
      </div>

      {/* Live Org Referral Metrics */}
      <div className="grid grid-cols-2 sm:grid-cols-4 border border-line rounded-xl bg-panel divide-y sm:divide-y-0 sm:divide-x divide-line overflow-hidden">
        {[
          ['Total referrals', referrals.length],
          ['Submitted / checking', referrals.filter((r) => r.status === 'submitted' || r.status === 'under_review').length],
          ['Accepted', referrals.filter((r) => r.status === 'accepted_for_verification').length],
          ['Closed', referrals.filter((r) => r.status === 'closed').length],
        ].map(([label, val]) => (
          <div key={String(label)} className="p-4">
            <div className="text-[11px] text-muted">{label as string}</div>
            <div className="text-xl font-bold font-mono tabular-nums text-ink mt-0.5">{val as number}</div>
          </div>
        ))}
      </div>

      <div className="grid gap-6 lg:grid-cols-12">
        <div className="lg:col-span-5">
          <div className="rounded-xl border border-line bg-panel p-6 space-y-4">
            <div className="flex items-center gap-2">
              <Building2 className="h-4 w-4 text-accent" />
              <h2 className="text-sm font-semibold text-ink">Submit structured referral</h2>
            </div>

            {!isVerified ? (
              <div className="rounded-lg border border-amber-warn/40 bg-subtle/50 p-4 text-xs text-ink space-y-2">
                <div className="font-semibold text-amber-warn">Verification checklist</div>
                <ol className="space-y-1.5 text-muted list-decimal ps-4">
                  <li>Organization application received.</li>
                  <li>Supervisor verifies official credentials.</li>
                  <li>Referral submission unlocks automatically once verified.</li>
                </ol>
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="space-y-3.5">
                <label className="block space-y-1">
                  <span className="text-xs font-medium text-ink">Related case reference (optional)</span>
                  <input value={relatedCaseRef} onChange={(e) => setRelatedCaseRef(e.target.value)} className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs font-mono text-ink outline-none" />
                </label>
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="block space-y-1">
                    <span className="text-xs font-medium text-ink">Category</span>
                    <select value={category} onChange={(e) => setCategory(e.target.value)} className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none">
                      <option>Hospital Triage</option>
                      <option>Shelter Check</option>
                      <option>Transit Authority</option>
                      <option>Legal Aid</option>
                    </select>
                  </label>
                  <label className="block space-y-1">
                    <span className="text-xs font-medium text-ink">Department</span>
                    <input value={department} onChange={(e) => setDepartment(e.target.value)} placeholder="e.g. Admissions" className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none" />
                  </label>
                </div>
                <label className="block space-y-1">
                  <span className="text-xs font-medium text-ink">Institution location *</span>
                  <input required value={location} onChange={(e) => setLocation(e.target.value)} placeholder="Wing / branch location" className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none" />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs font-medium text-ink">Relevant observation description *</span>
                  <textarea required minLength={5} rows={3} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Share concise, non-identifying record details..." className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none" />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs font-medium text-ink">Relevance explanation</span>
                  <input value={relevance} onChange={(e) => setRelevance(e.target.value)} placeholder="Why this check may help verification" className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none" />
                </label>
                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-accent hover:bg-accent-hover rounded-lg cursor-pointer"
                >
                  <Send className="h-3.5 w-3.5" />
                  <span>{submitting ? 'Submitting...' : 'Submit referral'}</span>
                </button>
              </form>
            )}
          </div>
        </div>

        <div className="lg:col-span-7 rounded-xl border border-line bg-panel overflow-hidden">
          <div className="px-4 py-3 border-b border-line flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 flex-1 min-w-[180px]">
              <Search className="h-3.5 w-3.5 text-muted shrink-0" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search referrals..."
                className="w-full bg-transparent text-xs text-ink outline-none"
              />
            </div>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="rounded-md border border-line bg-canvas px-2.5 py-1 text-xs text-ink outline-none cursor-pointer"
            >
              <option value="all">All statuses</option>
              <option value="submitted">submitted</option>
              <option value="under_review">under_review</option>
              <option value="more_information_requested">more_information_requested</option>
              <option value="accepted_for_verification">accepted_for_verification</option>
              <option value="closed">closed</option>
            </select>
          </div>
          {filtered.length === 0 ? (
            <div className="p-6">
              <EmptyState
                icon={<Building2 className="h-5 w-5" />}
                title="No referrals found"
                description={`Submissions from ${user.organizationName || 'your organization'} will appear here with approved status updates.`}
              />
            </div>
          ) : (
            <div className="divide-y divide-line">
              {filtered.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => setSelectedRef(r)}
                  className="w-full p-5 text-start space-y-2 hover:bg-subtle/40 transition-colors cursor-pointer"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-mono text-muted inline-flex items-center gap-1.5">
                      <span>{r.related_case_reference || 'Unlinked'} · {r.direction} · {r.category}</span>
                      {r.has_case_photo && (
                        <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-accent-soft/60 text-accent font-sans text-[10px] font-medium">
                          <ImageIcon className="h-2.5 w-2.5" /> Photo
                        </span>
                      )}
                    </span>
                    <span className="font-semibold text-accent capitalize">
                      {r.status.replace(/_/g, ' ')}
                    </span>
                  </div>
                  <p className="text-sm text-ink line-clamp-2">{r.description}</p>
                  <div className="text-xs text-muted flex flex-wrap justify-between gap-2 pt-1">
                    <span className="truncate">{r.approved_status_note}</span>
                    <span className="font-mono tabular-nums shrink-0">{new Date(r.updated_at).toLocaleString()}</span>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Referral Detail Drawer */}
      <SlideDrawer
        open={Boolean(selectedRef)}
        onClose={() => setSelectedRef(null)}
        title={selectedRef?.category || ''}
        subtitle={selectedRef ? `${selectedRef.related_case_reference || 'Unlinked'} · ${selectedRef.direction}` : undefined}
      >
        {selectedRef && (
          <div className="space-y-4 text-xs">
            <ReferralCasePhoto referralId={selectedRef.id} hasPhoto={selectedRef.has_case_photo} />
            <dl className="divide-y divide-line border-y border-line">
              <div className="py-2.5 flex justify-between gap-4"><dt className="text-muted">Status</dt><dd className="font-semibold text-accent capitalize">{selectedRef.status.replace(/_/g, ' ')}</dd></div>
              <div className="py-2.5 flex justify-between gap-4"><dt className="text-muted">Location</dt><dd className="text-ink">{selectedRef.institution_location}</dd></div>
              <div className="py-2.5 flex justify-between gap-4"><dt className="text-muted">Updated</dt><dd className="font-mono tabular-nums text-ink">{new Date(selectedRef.updated_at).toLocaleString()}</dd></div>
            </dl>
            <div className="space-y-1">
              <div className="font-medium text-ink">Observation description</div>
              <p className="text-sm text-muted leading-relaxed">{selectedRef.description}</p>
            </div>
            <div className="space-y-1 pt-2 border-t border-line">
              <div className="font-medium text-ink">Approved status note</div>
              <p className="text-muted leading-relaxed">{selectedRef.approved_status_note}</p>
            </div>
          </div>
        )}
      </SlideDrawer>
    </div>
  );
}
