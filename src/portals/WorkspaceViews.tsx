import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowUpRight,
  Building2,
  CheckSquare,
  Inbox,
  Lock,
  Plus,
  RefreshCw,
  Search,
} from 'lucide-react';
import { apiFetch, ApiError } from '../lib/api';
import {
  CATEGORY_LIST,
  getCategoryDetailRows,
  getCategoryMeta,
  normalizeCategory,
} from '../lib/categories';
import { CategoryIcon } from '../components/CategoryIcon';
import { EmptyState, SkeletonRows, SlideDrawer } from '../components/InteractivePrimitives';

interface WorkspaceUser {
  id: string;
  fullName: string;
  role: string;
}

interface CommonProps {
  user: WorkspaceUser | null;
  realtimeTick: number;
  onOpenAuth: () => void;
  onNotify: (title: string, detail?: string, tone?: 'info' | 'success' | 'warning') => void;
}

function AuthGate({ title, description, onOpenAuth }: { title: string; description: string; onOpenAuth: () => void }) {
  return (
    <div className="max-w-xl mx-auto rounded-xl border border-line bg-panel p-8 text-center space-y-4 animate-panel mt-6">
      <Lock className="h-7 w-7 text-muted mx-auto" />
      <h2 className="text-lg font-semibold text-ink">{title}</h2>
      <p className="text-sm text-muted leading-relaxed">{description}</p>
      <button
        type="button"
        onClick={onOpenAuth}
        className="px-4 py-2 text-xs font-medium text-white bg-accent hover:bg-accent-hover rounded-lg cursor-pointer"
      >
        Sign in / Create account
      </button>
    </div>
  );
}

/* 1. Report Intake Queue View */
export function ReportIntakeView({
  user,
  realtimeTick,
  onOpenAuth,
  onNotify,
  onOpenCase,
  onOpenPublicIntake,
}: CommonProps & {
  onOpenCase: (caseId: string) => void;
  onOpenPublicIntake: () => void;
}) {
  const authorized = user?.role === 'responder' || user?.role === 'supervisor' || user?.role === 'admin';
  const [reports, setReports] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [selected, setSelected] = useState<any | null>(null);

  const load = useCallback(async () => {
    if (!authorized) return;
    setLoading(true);
    try {
      const rows = await apiFetch<any[]>('/reports');
      setReports(rows);
    } catch (err) {
      onNotify('Load failed', err instanceof ApiError ? err.message : 'Unable to fetch reports.', 'warning');
    } finally {
      setLoading(false);
    }
  }, [authorized, onNotify]);

  useEffect(() => {
    load();
  }, [load, user?.id, realtimeTick]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return reports.filter((r) => {
      const cat = normalizeCategory(r.category);
      const stOk = statusFilter === 'all' || r.status === statusFilter;
      const catOk = categoryFilter === 'all' || cat === categoryFilter;
      const qOk =
        !q ||
        (r.public_reference || '').toLowerCase().includes(q) ||
        (r.person_name || '').toLowerCase().includes(q) ||
        (r.original_content || '').toLowerCase().includes(q);
      return stOk && catOk && qOk;
    });
  }, [reports, search, statusFilter, categoryFilter]);

  if (!authorized) {
    return (
      <AuthGate
        title="Authorized responder session required"
        description="Incoming public intake reports contain private contact details and are restricted to authorized responders, supervisors, and administrators."
        onOpenAuth={onOpenAuth}
      />
    );
  }

  const promoteReport = async (r: any) => {
    try {
      const created = await apiFetch<{ id: string; case_reference: string }>('/cases', {
        method: 'POST',
        body: {
          reportId: r.id,
          category: normalizeCategory(r.category),
          reportType: r.report_type === 'found' ? 'found' : 'missing',
          categoryDetails: r.category_details || {},
          personName: r.person_name || 'Unconfirmed subject',
          approximateAge: r.approximate_age || 'Unknown',
          description: r.original_content,
          lastKnownLocationText: r.last_known_location_text || 'Unknown',
          locationLabel: 'reported',
          unknowns: r.unknowns || [],
        },
      });
      onNotify('Case opened', `${created.case_reference} promoted from ${r.public_reference}.`, 'success');
      setSelected(null);
      await load();
      onOpenCase(created.id);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'CASE_ALREADY_EXISTS' && typeof err.details.existingCaseId === 'string') {
        onNotify('Case already open', err.message, 'info');
        setSelected(null);
        await load();
        onOpenCase(err.details.existingCaseId);
        return;
      }
      onNotify('Promote failed', err instanceof ApiError ? err.message : 'Unable to create case.', 'warning');
    }
  };

  return (
    <div className="space-y-6 animate-panel">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-[11px] font-medium uppercase tracking-widest text-muted flex items-center gap-2">
            <span className="h-px w-5 bg-muted/50 inline-block" />
            Response workspace
          </p>
          <h1 className="text-3xl font-bold text-ink mt-1.5 tracking-tight">Report intake</h1>
          <p className="text-sm text-muted mt-1">
            Review incoming family submissions and promote verified reports into active coordinated cases.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={load}
            className="p-2.5 rounded-lg border border-line bg-panel text-ink hover:bg-subtle cursor-pointer"
            aria-label="Refresh reports"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
          <button
            type="button"
            onClick={onOpenPublicIntake}
            className="btn-primary-polish inline-flex items-center gap-1.5 px-4 py-2.5 text-sm font-semibold text-white bg-accent hover:bg-accent-hover rounded-lg cursor-pointer whitespace-nowrap"
          >
            <Plus className="h-4 w-4" />
            <span>Submit intake report</span>
          </button>
        </div>
      </div>

      {/* Live Intake Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        {[
          { label: 'Total received', val: reports.length, bar: 'bg-[#1D6E68]' },
          { label: 'Pending triage', val: reports.filter((r) => !r.linked_case_id).length, bar: 'bg-[#B87932]' },
          { label: 'Promoted to case', val: reports.filter((r) => Boolean(r.linked_case_id)).length, bar: 'bg-[#2B6E8C]' },
        ].map((item) => (
          <div key={item.label} className="relative overflow-hidden rounded-xl border border-line bg-panel p-4 kpi-card-surface">
            <span className={`absolute top-0 inset-x-0 h-[3px] ${item.bar}`} aria-hidden="true" />
            <div className="text-xs font-medium text-muted">{item.label}</div>
            <div className="font-display text-2xl font-bold tabular-nums text-ink mt-1.5">{item.val}</div>
          </div>
        ))}
      </div>

      <div className="rounded-xl border border-line bg-panel overflow-hidden">
        <div className="px-4 py-3 border-b border-line flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 flex-1 min-w-[200px]">
            <Search className="h-4 w-4 text-muted shrink-0" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by reference, name, or narrative..."
              className="w-full bg-transparent text-xs text-ink outline-none"
            />
          </div>
          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            className="rounded-lg border border-line bg-canvas px-2.5 py-1.5 text-xs text-ink outline-none cursor-pointer"
          >
            <option value="all">All categories</option>
            {CATEGORY_LIST.map((cat) => (
              <option key={cat.id} value={cat.id}>
                {cat.labelEn}
              </option>
            ))}
          </select>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="rounded-lg border border-line bg-canvas px-2.5 py-1.5 text-xs text-ink outline-none cursor-pointer"
          >
            <option value="all">All statuses</option>
            <option value="received">received</option>
            <option value="under_review">under_review</option>
            <option value="additional_information_requested">additional_information_requested</option>
            <option value="closed">closed</option>
          </select>
        </div>

        {loading ? (
          <SkeletonRows rows={4} />
        ) : filtered.length === 0 ? (
          <div className="p-6">
            <EmptyState
              icon={<Inbox className="h-5 w-5" />}
              title="No intake reports waiting"
              description="When a family member submits a report through the Public Portal, it arrives here ready for human triage."
              actionLabel="Open Public Intake Form"
              onAction={onOpenPublicIntake}
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="border-b border-line bg-subtle/45 text-muted">
                  <th className="py-3 px-4 text-start font-medium">Reference</th>
                  <th className="py-3 px-4 text-start font-medium">Subject</th>
                  <th className="py-3 px-4 text-start font-medium">Last-known area</th>
                  <th className="py-3 px-4 text-start font-medium">Status</th>
                  <th className="py-3 px-4 text-end font-medium">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {filtered.map((r) => {
                  const cm = getCategoryMeta(r.category);
                  return (
                    <tr key={r.id} onClick={() => setSelected(r)} className="hover:bg-subtle/40 cursor-pointer">
                      <td className="py-3 px-4 font-mono text-ink whitespace-nowrap">
                        <div>{r.public_reference}</div>
                        <div className="mt-1 flex flex-wrap items-center gap-1">
                          {r.report_type === 'found' && (
                            <span className="inline-flex items-center rounded border border-[#1D6E68]/40 bg-[#1D6E68]/15 px-1.5 py-0.5 text-[9.5px] font-sans font-bold uppercase tracking-wide text-[#1D6E68]">
                              FOUND
                            </span>
                          )}
                          <span className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-sans font-semibold ${cm.badgeClass}`}>
                            <CategoryIcon category={r.category} className="h-2.5 w-2.5" />
                            <span>{cm.shortEn}</span>
                          </span>
                        </div>
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-medium text-ink">{r.person_name || 'Unknown subject'}</div>
                        <div className="text-muted truncate max-w-xs">{r.original_content}</div>
                      </td>
                      <td className="py-3 px-4 text-muted">{r.last_known_location_text || 'Unknown'}</td>
                      <td className="py-3 px-4 font-medium capitalize text-accent">{r.status.replace(/_/g, ' ')}</td>
                    <td className="py-3 px-4 text-end whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                      {r.linked_case_id ? (
                        <button
                          type="button"
                          onClick={() => onOpenCase(r.linked_case_id)}
                          className="inline-flex items-center gap-1 text-accent font-medium hover:underline cursor-pointer"
                        >
                          <span>Open case</span>
                          <ArrowUpRight className="h-3.5 w-3.5" />
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => promoteReport(r)}
                          className="px-3 py-1.5 rounded-md bg-accent hover:bg-accent-hover text-white font-medium cursor-pointer"
                        >
                          Promote to case
                        </button>
                      )}
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <SlideDrawer
        open={Boolean(selected)}
        onClose={() => setSelected(null)}
        title={selected?.person_name || 'Unknown subject'}
        subtitle={selected ? `${selected.public_reference} · ${selected.status.replace(/_/g, ' ')}` : undefined}
        footer={
          selected && !selected.linked_case_id ? (
            <button
              type="button"
              onClick={() => promoteReport(selected)}
              className="w-full py-2.5 text-xs font-semibold rounded-lg bg-accent hover:bg-accent-hover text-white cursor-pointer"
            >
              Promote report to active case
            </button>
          ) : undefined
        }
      >
        {selected && (
          <div className="space-y-4 text-xs">
            <dl className="divide-y divide-line border-y border-line">
              <div className="py-2.5 flex justify-between items-center gap-4">
                <dt className="text-muted">Type / Category</dt>
                <dd className="flex items-center gap-1.5">
                  {selected.report_type === 'found' && (
                    <span className="inline-flex items-center rounded border border-[#1D6E68]/40 bg-[#1D6E68]/15 px-2 py-0.5 text-[10.5px] font-bold uppercase text-[#1D6E68]">
                      FOUND
                    </span>
                  )}
                  <span className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11px] font-semibold ${getCategoryMeta(selected.category).badgeClass}`}>
                    <CategoryIcon category={selected.category} className="h-3 w-3" />
                    <span>{getCategoryMeta(selected.category).labelEn}</span>
                  </span>
                </dd>
              </div>
              {typeof selected.latitude === 'number' && typeof selected.longitude === 'number' && (
                <div className="py-2.5 flex justify-between items-center gap-4">
                  <dt className="text-muted inline-flex items-center gap-1">
                    <Lock className="h-3 w-3 text-amber-warn shrink-0" />
                    <span>Approx. GPS</span>
                  </dt>
                  <dd className="font-mono text-ink text-[11px]">
                    {selected.latitude.toFixed(4)}, {selected.longitude.toFixed(4)}
                    <span className="ms-1 text-[10px] font-semibold text-amber-warn">(staff only)</span>
                  </dd>
                </div>
              )}
              {getCategoryDetailRows(normalizeCategory(selected.category), selected.category_details, { includePrivate: true }).map((row) => (
                <div key={row.key} className="py-2.5 flex justify-between items-start gap-4">
                  <dt className="text-muted inline-flex items-center gap-1">
                    {row.isPrivate && <Lock className="h-3 w-3 text-amber-warn shrink-0" />}
                    <span>{row.label}</span>
                  </dt>
                  <dd className="text-ink font-medium text-end break-words max-w-[60%]">
                    {row.value}
                    {row.isPrivate && (
                      <span className="ms-1 text-[10px] font-semibold text-amber-warn">(staff only)</span>
                    )}
                  </dd>
                </div>
              ))}
              <div className="py-2.5 flex justify-between gap-4"><dt className="text-muted">Reporter</dt><dd className="text-ink font-medium">{selected.reporter_name} · {selected.relationship}</dd></div>
              <div className="py-2.5 flex justify-between gap-4"><dt className="text-muted">Contact</dt><dd className="font-mono text-ink">{selected.reporter_contact}</dd></div>
              <div className="py-2.5 flex justify-between gap-4"><dt className="text-muted">{getCategoryMeta(selected.category).isPerson ? 'Age' : 'Year / Size'}</dt><dd className="text-ink">{selected.approximate_age || 'Unknown'}</dd></div>
              <div className="py-2.5 flex justify-between gap-4"><dt className="text-muted">Location</dt><dd className="text-ink">{selected.last_known_location_text || 'Unknown'}</dd></div>
            </dl>
            <div>
              <div className="font-medium text-ink mb-1">Narrative</div>
              <p className="text-sm text-muted leading-relaxed">{selected.original_content}</p>
            </div>
            {(selected.unknowns || []).length > 0 && (
              <div>
                <div className="font-medium text-ink mb-1">Explicitly unknown</div>
                <ul className="list-disc ps-4 text-muted space-y-1">
                  {selected.unknowns.map((u: string) => <li key={u}>{u}</li>)}
                </ul>
              </div>
            )}
          </div>
        )}
      </SlideDrawer>
    </div>
  );
}

/* 2. Global Cross-Case Referrals View */
export function GlobalReferralsView({
  user,
  realtimeTick,
  onOpenAuth,
  onNotify,
  onOpenCase,
}: CommonProps & { onOpenCase: (caseId: string) => void }) {
  const authorized = user?.role === 'responder' || user?.role === 'supervisor' || user?.role === 'admin';
  const [referrals, setReferrals] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');

  const load = useCallback(async () => {
    if (!authorized) return;
    setLoading(true);
    try {
      const rows = await apiFetch<any[]>('/referrals');
      setReferrals(rows);
    } catch (err) {
      onNotify('Load failed', err instanceof ApiError ? err.message : 'Unable to fetch referrals.', 'warning');
    } finally {
      setLoading(false);
    }
  }, [authorized, onNotify]);

  useEffect(() => {
    load();
  }, [load, user?.id, realtimeTick]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return referrals.filter((r) => {
      const stOk = statusFilter === 'all' || r.status === statusFilter;
      const qOk =
        !q ||
        (r.organization_name || '').toLowerCase().includes(q) ||
        (r.description || '').toLowerCase().includes(q) ||
        (r.related_case_reference || '').toLowerCase().includes(q);
      return stOk && qOk;
    });
  }, [referrals, search, statusFilter]);

  if (!authorized) {
    return (
      <AuthGate
        title="Authorized staff session required"
        description="Cross-case institutional referrals are restricted to authorized responders, supervisors, and administrators."
        onOpenAuth={onOpenAuth}
      />
    );
  }

  const updateStatus = async (id: string, status: string) => {
    try {
      await apiFetch(`/referrals/${id}/review`, {
        method: 'POST',
        body: { status, reviewNotes: `Updated by ${user.fullName}.` },
      });
      onNotify('Referral updated', `Status set to ${status.replace(/_/g, ' ')}.`, 'success');
      await load();
    } catch (err) {
      onNotify('Update blocked', err instanceof ApiError ? err.message : 'Invalid transition.', 'warning');
    }
  };

  return (
    <div className="space-y-6 animate-panel">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-[11px] font-medium uppercase tracking-widest text-muted flex items-center gap-2">
            <span className="h-px w-5 bg-muted/50 inline-block" />
            Response workspace
          </p>
          <h1 className="text-3xl font-bold text-ink mt-1.5 tracking-tight">Referrals</h1>
          <p className="text-sm text-muted mt-1">
            Review inbound and outbound verification requests across verified partner institutions.
          </p>
        </div>
        <button
          type="button"
          onClick={load}
          className="p-2.5 rounded-lg border border-line bg-panel text-ink hover:bg-subtle cursor-pointer"
          aria-label="Refresh referrals"
        >
          <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      {/* Live Referrals Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        {[
          { label: 'Total referrals', val: referrals.length, bar: 'bg-[#1D6E68]' },
          { label: 'Awaiting review', val: referrals.filter((r) => r.status === 'submitted' || r.status === 'under_review').length, bar: 'bg-[#B87932]' },
          { label: 'Accepted for verification', val: referrals.filter((r) => r.status === 'accepted_for_verification').length, bar: 'bg-[#2B6E8C]' },
        ].map((item) => (
          <div key={item.label} className="relative overflow-hidden rounded-xl border border-line bg-panel p-4 kpi-card-surface">
            <span className={`absolute top-0 inset-x-0 h-[3px] ${item.bar}`} aria-hidden="true" />
            <div className="text-xs font-medium text-muted">{item.label}</div>
            <div className="font-display text-2xl font-bold tabular-nums text-ink mt-1.5">{item.val}</div>
          </div>
        ))}
      </div>

      <div className="rounded-xl border border-line bg-panel overflow-hidden">
        <div className="px-4 py-3 border-b border-line flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 flex-1 min-w-[200px]">
            <Search className="h-4 w-4 text-muted shrink-0" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search organization, case reference, or description..."
              className="w-full bg-transparent text-xs text-ink outline-none"
            />
          </div>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="rounded-lg border border-line bg-canvas px-2.5 py-1.5 text-xs text-ink outline-none cursor-pointer"
          >
            <option value="all">All statuses</option>
            <option value="submitted">submitted</option>
            <option value="under_review">under_review</option>
            <option value="more_information_requested">more_information_requested</option>
            <option value="accepted_for_verification">accepted_for_verification</option>
            <option value="rejected">rejected</option>
            <option value="closed">closed</option>
          </select>
        </div>
        {loading ? (
          <SkeletonRows rows={4} />
        ) : filtered.length === 0 ? (
          <div className="p-6">
            <EmptyState
              icon={<Building2 className="h-5 w-5" />}
              title="No referrals in queue"
              description="Inbound referrals from verified hospitals, shelters, and NGOs appear here alongside outbound desk requests."
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="border-b border-line bg-subtle/45 text-muted">
                  <th className="py-3 px-4 text-start font-medium">Organization</th>
                  <th className="py-3 px-4 text-start font-medium">Case</th>
                  <th className="py-3 px-4 text-start font-medium">Details</th>
                  <th className="py-3 px-4 text-end font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {filtered.map((r) => (
                  <tr key={r.id} className="hover:bg-subtle/40">
                    <td className="py-3 px-4">
                      <div className="font-medium text-ink">{r.organization_name}</div>
                      <div className="text-muted capitalize">{r.direction} · {r.category}</div>
                    </td>
                    <td className="py-3 px-4 font-mono">
                      {r.case_id ? (
                        <button
                          type="button"
                          onClick={() => onOpenCase(r.case_id)}
                          className="text-accent hover:underline cursor-pointer"
                        >
                          {r.related_case_reference || r.case_id.slice(0, 8)}
                        </button>
                      ) : (
                        <span className="text-muted">Unlinked</span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-muted max-w-sm truncate">{r.description}</td>
                    <td className="py-3 px-4 text-end">
                      <select
                        value={r.status}
                        onChange={(e) => updateStatus(r.id, e.target.value)}
                        className="rounded border border-line bg-canvas px-2 py-1 text-xs font-medium text-ink outline-none cursor-pointer"
                      >
                        <option value="submitted">submitted</option>
                        <option value="under_review">under_review</option>
                        <option value="more_information_requested">more_information_requested</option>
                        <option value="accepted_for_verification">accepted_for_verification</option>
                        <option value="rejected">rejected</option>
                        <option value="closed">closed</option>
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

/* 3. Global All-Cases Verification Tasks Kanban View */
export function GlobalTasksView({
  user,
  realtimeTick,
  onOpenAuth,
  onNotify,
  onOpenCase,
}: CommonProps & { onOpenCase: (caseId: string) => void }) {
  const authorized = user?.role === 'responder' || user?.role === 'supervisor' || user?.role === 'admin';
  const [tasks, setTasks] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [priorityFilter, setPriorityFilter] = useState('all');
  const [dragTaskId, setDragTaskId] = useState<string | null>(null);
  const [dragOverCol, setDragOverCol] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!authorized) return;
    setLoading(true);
    try {
      const rows = await apiFetch<any[]>('/tasks');
      setTasks(rows);
    } catch (err) {
      onNotify('Load failed', err instanceof ApiError ? err.message : 'Unable to fetch tasks.', 'warning');
    } finally {
      setLoading(false);
    }
  }, [authorized, onNotify]);

  useEffect(() => {
    load();
  }, [load, user?.id, realtimeTick]);

  const moveTask = async (taskId: string, status: string) => {
    try {
      await apiFetch(`/tasks/${taskId}`, { method: 'PATCH', body: { status } });
      await load();
    } catch (err) {
      onNotify('Transition blocked', err instanceof ApiError ? err.message : 'Invalid transition.', 'warning');
    }
  };

  if (!authorized) {
    return (
      <AuthGate
        title="Authorized staff session required"
        description="Verification tasks are restricted to authorized responders, supervisors, and administrators."
        onOpenAuth={onOpenAuth}
      />
    );
  }

  const filtered = tasks.filter((t) => priorityFilter === 'all' || t.priority === priorityFilter);

  return (
    <div className="space-y-6 animate-panel">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-[11px] font-medium uppercase tracking-widest text-muted flex items-center gap-2">
            <span className="h-px w-5 bg-muted/50 inline-block" />
            Response workspace
          </p>
          <h1 className="text-3xl font-bold text-ink mt-1.5 tracking-tight">Verification tasks</h1>
          <p className="text-sm text-muted mt-1">
            Drag tasks across stages to track verification progress across all active cases.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <select
            value={priorityFilter}
            onChange={(e) => setPriorityFilter(e.target.value)}
            className="rounded-lg border border-line bg-panel px-3 py-2 text-xs text-ink outline-none cursor-pointer"
          >
            <option value="all">All priorities</option>
            <option value="urgent">Urgent</option>
            <option value="high">High</option>
            <option value="normal">Normal</option>
            <option value="low">Low</option>
          </select>
          <button
            type="button"
            onClick={load}
            className="p-2 rounded-lg border border-line bg-panel text-ink hover:bg-subtle cursor-pointer"
            aria-label="Refresh tasks"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Live Tasks Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {[
          { label: 'Total tasks', val: tasks.length, bar: 'bg-[#1D6E68]' },
          { label: 'In progress', val: tasks.filter((t) => t.status === 'in_progress').length, bar: 'bg-[#2B6E8C]' },
          { label: 'Urgent / high', val: tasks.filter((t) => t.priority === 'urgent' || t.priority === 'high').length, bar: 'bg-[#B9574F]' },
          { label: 'Completed', val: tasks.filter((t) => t.status === 'completed').length, bar: 'bg-[#1D6E68]' },
        ].map((item) => (
          <div key={item.label} className="relative overflow-hidden rounded-xl border border-line bg-panel p-4 kpi-card-surface">
            <span className={`absolute top-0 inset-x-0 h-[3px] ${item.bar}`} aria-hidden="true" />
            <div className="text-xs font-medium text-muted">{item.label}</div>
            <div className="font-display text-2xl font-bold tabular-nums text-ink mt-1.5">{item.val}</div>
          </div>
        ))}
      </div>

      {!loading && tasks.length === 0 ? (
        <EmptyState
          icon={<CheckSquare className="h-5 w-5" />}
          title="No verification tasks yet"
          description="Create tasks manually inside any case or accept recommendations from the Multi-Model Agent Studio."
        />
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          {(['assigned', 'in_progress', 'blocked', 'completed'] as const).map((col) => {
            const colItems = filtered.filter((t) =>
              col === 'assigned'
                ? ['assigned', 'proposed', 'pending_approval', 'approved'].includes(t.status)
                : t.status === col,
            );
            const isOver = dragOverCol === col;
            return (
              <div
                key={col}
                onDragOver={(e) => {
                  e.preventDefault();
                  if (dragOverCol !== col) setDragOverCol(col);
                }}
                onDragLeave={() => setDragOverCol(null)}
                onDrop={() => {
                  setDragOverCol(null);
                  if (dragTaskId) {
                    moveTask(dragTaskId, col);
                    setDragTaskId(null);
                  }
                }}
                className={`rounded-xl border p-3.5 min-h-[300px] space-y-2.5 transition-colors ${
                  isOver ? 'border-accent bg-accent-soft/40' : 'border-line bg-panel/70'
                }`}
              >
                <div className="flex items-center justify-between text-xs font-semibold text-ink px-1 capitalize">
                  <span>{col.replace(/_/g, ' ')}</span>
                  <span className="font-mono tabular-nums text-muted">{colItems.length}</span>
                </div>
                {colItems.length === 0 ? (
                  <div className="py-12 text-center text-[11px] text-muted">Drop task here</div>
                ) : (
                  colItems.map((t) => (
                    <div
                      key={t.id}
                      draggable
                      onDragStart={() => setDragTaskId(t.id)}
                      onDragEnd={() => {
                        setDragTaskId(null);
                        setDragOverCol(null);
                      }}
                      className="rounded-lg border border-line bg-panel p-3.5 space-y-1.5 cursor-grab active:cursor-grabbing hover:border-accent/50 transition-colors"
                    >
                      <div className="flex items-center justify-between text-[11px]">
                        <span className={`font-medium capitalize ${t.priority === 'urgent' || t.priority === 'high' ? 'text-coral-crit' : 'text-muted'}`}>
                          {t.priority}
                        </span>
                        {t.case_id && (
                          <button
                            type="button"
                            onClick={() => onOpenCase(t.case_id)}
                            className="font-mono text-accent hover:underline cursor-pointer"
                          >
                            {t.case_reference?.replace('KHOJ-CASE-', '') || 'Case'}
                          </button>
                        )}
                      </div>
                      <div className="text-xs font-medium text-ink">{t.title}</div>
                      {t.priority_reason ? <p className="text-[11px] text-muted line-clamp-2">{t.priority_reason}</p> : null}
                    </div>
                  ))
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
