import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BellRing,
  Building2,
  Check,
  CheckCircle2,
  Copy,
  Download,
  HandHeart,
  Lock,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Users,
  XCircle,
} from 'lucide-react';
import { apiFetch, ApiError } from '../lib/api';
import {
  ActivityDensityBars,
  ConfirmDialog,
  DistributionBars,
  EmptyState,
  SkeletonRows,
  SlideDrawer,
} from '../components/InteractivePrimitives';
import { SupervisorAnnouncementsQueue } from '../components/SupervisorAnnouncementsQueue';

interface UserInfo {
  id: string;
  fullName: string;
  role: string;
}

type GovernanceTab = 'approvals' | 'partners' | 'volunteers' | 'users' | 'agents' | 'audit' | 'health';

interface VolunteerRow {
  id: string;
  full_name: string;
  city: string;
  area: string;
  phone: string;
  skills: string;
  availability: string;
  status: 'pending' | 'verified' | 'inactive';
  created_at: string;
}

interface AlertSummaryPayload {
  byCity: { city: string; contact_channel: string; count: number }[];
  gatewayConfigured: boolean;
}

interface SupervisorPortalViewProps {
  user: UserInfo | null;
  realtimeTick: number;
  forcedTab?: GovernanceTab;
  sectionTitle?: string;
  sectionSubtitle?: string;
  onOpenAuth: () => void;
  onNavigatePublic?: () => void;
  onNavigateCases?: () => void;
  onNotify: (title: string, detail?: string, tone?: 'info' | 'success' | 'warning') => void;
}

export function SupervisorPortalView({
  user,
  realtimeTick,
  forcedTab,
  sectionTitle,
  sectionSubtitle,
  onOpenAuth,
  onNavigatePublic,
  onNavigateCases,
  onNotify,
}: SupervisorPortalViewProps) {
  const [internalTab, setInternalTab] = useState<GovernanceTab>('approvals');
  const tab = forcedTab ?? internalTab;
  const setTab = (next: GovernanceTab) => {
    if (!forcedTab) setInternalTab(next);
  };
  const [approvals, setApprovals] = useState<any[]>([]);
  const [orgs, setOrgs] = useState<any[]>([]);
  const [users, setUsers] = useState<any[]>([]);
  const [runs, setRuns] = useState<any[]>([]);
  const [audit, setAudit] = useState<any[]>([]);
  const [health, setHealth] = useState<any | null>(null);
  const [volunteers, setVolunteers] = useState<VolunteerRow[]>([]);
  const [volunteerCity, setVolunteerCity] = useState('');
  const [alertSummary, setAlertSummary] = useState<AlertSummaryPayload | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [auditQuery, setAuditQuery] = useState('');
  const [auditOutcome, setAuditOutcome] = useState('all');
  const [userSearch, setUserSearch] = useState('');
  const [userRoleFilter, setUserRoleFilter] = useState('all');
  const [loading, setLoading] = useState(false);

  // Interactive drawers & confirm dialog
  const [inspectedAudit, setInspectedAudit] = useState<any | null>(null);
  const [pendingSuspend, setPendingSuspend] = useState<any | null>(null);
  const [copiedId, setCopiedId] = useState(false);

  const authorized = user?.role === 'supervisor' || user?.role === 'admin';

  const loadAll = useCallback(async () => {
    if (!authorized) return;
    setLoading(true);
    try {
      const [appData, orgData, userData, runData, auditData, healthData, volData, subData] = await Promise.all([
        apiFetch<any[]>('/approvals'),
        apiFetch<any[]>('/admin/organizations'),
        apiFetch<any[]>('/admin/users'),
        apiFetch<any[]>('/admin/agent-runs'),
        apiFetch<any[]>(`/admin/audit-logs?outcome=${auditOutcome}&search=${encodeURIComponent(auditQuery)}`),
        apiFetch<any>('/admin/system-health'),
        apiFetch<VolunteerRow[]>(volunteerCity ? `/volunteers?city=${encodeURIComponent(volunteerCity)}` : '/volunteers'),
        apiFetch<AlertSummaryPayload>('/alerts/subscriptions/summary'),
      ]);
      setApprovals(appData);
      setOrgs(orgData);
      setUsers(userData);
      setRuns(runData);
      setAudit(auditData);
      setHealth(healthData);
      setVolunteers(volData);
      setAlertSummary(subData);
    } catch (err) {
      onNotify('Governance load error', err instanceof ApiError ? err.message : 'Unable to fetch records.', 'warning');
    } finally {
      setLoading(false);
    }
  }, [authorized, auditOutcome, auditQuery, volunteerCity, onNotify]);

  useEffect(() => {
    loadAll();
  }, [loadAll, user?.id, realtimeTick]);

  const filteredUsers = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    return users.filter((u) => {
      const roleOk = userRoleFilter === 'all' || u.role === userRoleFilter;
      const queryOk = !q || u.full_name.toLowerCase().includes(q) || u.email.toLowerCase().includes(q);
      return roleOk && queryOk;
    });
  }, [users, userSearch, userRoleFilter]);

  if (!authorized) {
    return (
      <div className="max-w-xl mx-auto rounded-xl border border-line bg-panel p-8 text-center space-y-4 animate-panel">
        <Lock className="h-7 w-7 text-muted mx-auto" />
        <h2 className="text-lg font-semibold text-ink">Supervisor or Admin access required</h2>
        <p className="text-sm text-muted leading-relaxed">
          Governance queues, two-person approvals, partner verification, and immutable audit logs are restricted server-side.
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

  const handleDecision = async (approvalId: string, decision: 'approved' | 'rejected' | 'changes_requested') => {
    try {
      const res = await apiFetch<{ status: string; approvedCount: number; requiredApprovals: number }>(
        `/approvals/${approvalId}/decisions`,
        {
          method: 'POST',
          body: {
            decision,
            reason: notes[approvalId]?.trim() || 'Reviewed scope, provenance, and proportionality.',
          },
        },
      );
      setNotes((prev) => ({ ...prev, [approvalId]: '' }));
      onNotify(
        `Decision recorded (${res.approvedCount}/${res.requiredApprovals})`,
        `Approval status is now ${res.status}.`,
        decision === 'rejected' ? 'warning' : 'success',
      );
      await loadAll();
    } catch (err) {
      onNotify('Decision blocked', err instanceof ApiError ? err.message : 'Unable to record decision.', 'warning');
      await loadAll();
    }
  };

  const handleVerifyOrg = async (orgId: string, status: string) => {
    try {
      await apiFetch(`/admin/organizations/${orgId}/verify`, {
        method: 'POST',
        body: { status, notes: `Updated to ${status} by ${user.fullName}.` },
      });
      onNotify('Institution updated', `Verification status set to ${status}.`, 'success');
      await loadAll();
    } catch (err) {
      onNotify('Update failed', err instanceof ApiError ? err.message : 'Action denied.', 'warning');
    }
  };

  const handleUpdateUser = async (userId: string, updates: { role?: string; accountStatus?: string }) => {
    try {
      await apiFetch(`/admin/users/${userId}`, { method: 'PATCH', body: updates });
      onNotify('User updated', 'Access permissions saved.', 'success');
      setPendingSuspend(null);
      await loadAll();
    } catch (err) {
      onNotify('Admin only', err instanceof ApiError ? err.message : 'Permission denied.', 'warning');
    }
  };

  const handleVolunteerStatus = async (volunteerId: string, status: 'pending' | 'verified' | 'inactive') => {
    try {
      await apiFetch(`/volunteers/${volunteerId}`, { method: 'PATCH', body: { status } });
      onNotify('Volunteer updated', `Status changed to ${status}.`, status === 'verified' ? 'success' : 'info');
      await loadAll();
    } catch (err) {
      onNotify('Update failed', err instanceof ApiError ? err.message : 'Unable to update volunteer.', 'warning');
    }
  };

  const exportCsv = () => {
    const header = ['Timestamp', 'Actor', 'Role', 'Action', 'Resource', 'Outcome', 'RequestID'];
    const rows = audit.map((r) => [
      r.created_at,
      r.actor_label,
      r.actor_role,
      r.action,
      `${r.resource_type}:${r.resource_id}`,
      r.outcome,
      r.request_id,
    ]);
    const csv = [header, ...rows]
      .map((line) => line.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(','))
      .join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'khoj_audit_log.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  const copyReqId = async (val: string) => {
    try {
      await navigator.clipboard.writeText(val);
      setCopiedId(true);
      setTimeout(() => setCopiedId(false), 1500);
    } catch {
      // ignore
    }
  };

  const pendingApprovals = approvals.filter((a) => a.status === 'pending').length;
  const pendingOrgs = orgs.filter((o) => o.verification_status === 'pending').length;
  const pendingVolunteers = volunteers.filter((v) => v.status === 'pending').length;
  const totalAlertSubs = (alertSummary?.byCity || []).reduce((acc, row) => acc + Number(row.count || 0), 0);

  return (
    <div className="space-y-6 animate-panel">
      {/* Header & Optional Tabs */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-[11px] font-medium uppercase tracking-widest text-muted flex items-center gap-2">
            <span className="h-px w-5 bg-muted/50 inline-block" />
            Governance workspace
          </p>
          <h1 className="text-3xl font-bold text-ink mt-1.5 tracking-tight">
            {sectionTitle || 'Approvals, verification & audit trail'}
          </h1>
          <p className="text-sm text-muted mt-1">
            {sectionSubtitle || `Signed in as ${user.fullName} · ${user.role}`}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!forcedTab && (
            <div className="flex flex-wrap items-center gap-1 p-1 bg-subtle rounded-lg">
              {[
                ['approvals', `Approvals (${pendingApprovals})`],
                ['partners', `Partners (${pendingOrgs})`],
                ['volunteers', `Volunteers (${pendingVolunteers})`],
                ['users', `Users (${users.length})`],
                ['agents', `AI Runs (${runs.length})`],
                ['audit', 'Audit Log'],
                ['health', 'System Health'],
              ].map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setTab(id as GovernanceTab)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap cursor-pointer ${
                    tab === id ? 'bg-panel text-ink shadow-xs' : 'text-muted hover:text-ink'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
          <button
            type="button"
            onClick={loadAll}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-line bg-panel text-ink hover:bg-subtle cursor-pointer"
            aria-label="Refresh governance data"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Live Governance Analytics Strip */}
      <div className="grid gap-5 md:grid-cols-3 rounded-xl border border-line bg-panel p-5 kpi-card-surface">
        <DistributionBars
          title="Approval queue"
          onSelect={() => setTab('approvals')}
          items={[
            { label: 'pending', value: pendingApprovals, color: '#B87932' },
            { label: 'approved', value: approvals.filter((a) => a.status === 'approved').length, color: '#287C78' },
            { label: 'rejected', value: approvals.filter((a) => a.status === 'rejected').length, color: '#B9574F' },
          ]}
        />
        <DistributionBars
          title="Partner institutions"
          onSelect={() => setTab('partners')}
          items={[
            { label: 'verified', value: orgs.filter((o) => o.verification_status === 'verified').length, color: '#287C78' },
            { label: 'pending', value: pendingOrgs, color: '#B87932' },
            { label: 'suspended', value: orgs.filter((o) => o.verification_status === 'suspended').length, color: '#B9574F' },
          ]}
        />
        <DistributionBars
          title="AI workflow runs"
          onSelect={() => setTab('agents')}
          items={[
            { label: 'succeeded', value: runs.filter((r) => r.workflow_status === 'succeeded').length, color: '#287C78' },
            { label: 'failed', value: runs.filter((r) => r.workflow_status === 'failed').length, color: '#B9574F' },
            { label: 'running', value: runs.filter((r) => r.workflow_status === 'running').length, color: '#B87932' },
          ]}
        />
      </div>

      {/* Approvals */}
      {tab === 'approvals' && (
        <div className="space-y-4">
          {approvals.length === 0 ? (
            <EmptyState
              icon={<ShieldCheck className="h-5 w-5" />}
              title="No approval requests yet"
              description="When responders submit a public advisory, external escalation, or case closure request, it appears here for two-person supervisor review."
              actionLabel={onNavigateCases ? 'Open Case Intelligence' : undefined}
              onAction={onNavigateCases}
            />
          ) : (
            approvals.map((app) => {
              const approvedCount = (app.decisions || []).filter((d: any) => d.decision === 'approved').length;
              const alreadyDecided = (app.decisions || []).some((d: any) => d.approver_id === user.id);
              return (
                <div key={app.id} className="rounded-xl border border-line bg-panel p-6 space-y-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="text-xs font-mono text-muted">
                        {app.case_reference || app.resource_id} · {app.resource_type.replace(/_/g, ' ')} · Requested by {app.requested_by_name} · Sensitivity: {app.sensitivity_level}
                      </div>
                      <h2 className="text-lg font-semibold text-ink mt-1">{app.requested_action}</h2>
                      <p className="text-sm text-muted mt-1">{app.reason}</p>
                    </div>
                    <div className="text-end shrink-0">
                      <div className={`text-sm font-semibold capitalize ${app.status === 'approved' ? 'text-accent' : app.status === 'rejected' ? 'text-coral-crit' : 'text-amber-warn'}`}>
                        {app.status.replace(/_/g, ' ')}
                      </div>
                      <div className="text-xs font-mono tabular-nums text-muted mt-0.5">
                        {approvedCount} / {app.required_approvals} distinct approvals
                      </div>
                    </div>
                  </div>

                  {/* Two-person slot progress bar */}
                  <div className="grid gap-3 sm:grid-cols-2 pt-3 border-t border-line">
                    {Array.from({ length: app.required_approvals }).map((_, idx) => {
                      const d = (app.decisions || [])[idx];
                      return (
                        <div key={idx} className="rounded-lg border border-line bg-subtle/40 px-4 py-3 text-xs">
                          <div className="flex items-center justify-between">
                            <span className="font-medium text-ink">Approver slot {idx + 1}</span>
                            {d ? (
                              <span className={d.decision === 'approved' ? 'text-accent font-medium' : 'text-coral-crit font-medium'}>
                                {d.decision.replace(/_/g, ' ')}
                              </span>
                            ) : (
                              <span className="text-muted">Awaiting distinct supervisor</span>
                            )}
                          </div>
                          {d && (
                            <div className="text-muted mt-1">
                              <span className="text-ink font-medium">{d.approver_name}</span> · {new Date(d.decided_at).toLocaleString()}
                              <div className="mt-0.5 italic">“{d.reason}”</div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  {app.status === 'pending' && (
                    <div className="space-y-2.5 pt-2">
                      {alreadyDecided && (
                        <div className="flex items-center gap-2 text-xs text-amber-warn">
                          <AlertTriangle className="h-3.5 w-3.5" />
                          <span>You already recorded a decision. A second distinct supervisor must sign to complete dual approval.</span>
                        </div>
                      )}
                      <div className="flex flex-wrap gap-1.5">
                        {['Verified provenance and scope.', 'Proportional for public release.', 'Needs additional corroboration.'].map((tpl) => (
                          <button
                            key={tpl}
                            type="button"
                            onClick={() => setNotes((p) => ({ ...p, [app.id]: tpl }))}
                            className="px-2.5 py-1 text-[11px] rounded border border-line bg-canvas text-muted hover:text-ink cursor-pointer"
                          >
                            {tpl}
                          </button>
                        ))}
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <input
                          value={notes[app.id] || ''}
                          onChange={(e) => setNotes((p) => ({ ...p, [app.id]: e.target.value }))}
                          placeholder="Decision rationale (persisted to audit log)..."
                          className="flex-1 min-w-[220px] rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => handleDecision(app.id, 'approved')}
                          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-accent hover:bg-accent-hover rounded-lg cursor-pointer"
                        >
                          <ShieldCheck className="h-3.5 w-3.5" />
                          <span>{alreadyDecided ? 'Re-submit (blocked)' : 'Approve & sign'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDecision(app.id, 'rejected')}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium border border-line rounded-lg text-coral-crit hover:bg-subtle cursor-pointer"
                        >
                          <XCircle className="h-3.5 w-3.5" />
                          <span>Reject</span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}
          <SupervisorAnnouncementsQueue realtimeTick={realtimeTick} onNotify={onNotify} />
        </div>
      )}

      {/* Partner Verification */}
      {tab === 'partners' && (
        orgs.length === 0 ? (
          <EmptyState
            icon={<Building2 className="h-5 w-5" />}
            title="No partner institutions registered"
            description="Hospitals, shelters, transit desks, and NGOs can apply through the Public Portal. Applications appear here for verification."
            actionLabel={onNavigatePublic ? 'Open Public Portal' : undefined}
            onAction={onNavigatePublic}
          />
        ) : (
          <div className="rounded-xl border border-line bg-panel overflow-x-auto">
            <table className="w-full text-sm border-collapse">
              <thead>
                <tr className="border-b border-line bg-subtle/50 text-xs text-muted">
                  <th className="py-3 px-4 text-start font-medium">Organization</th>
                  <th className="py-3 px-4 text-start font-medium">Type</th>
                  <th className="py-3 px-4 text-start font-medium">City</th>
                  <th className="py-3 px-4 text-start font-medium">Status</th>
                  <th className="py-3 px-4 text-end font-medium">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {orgs.map((o) => (
                  <tr key={o.id} className="hover:bg-subtle/40">
                    <td className="py-3 px-4">
                      <div className="font-medium text-ink">{o.name}</div>
                      <div className="text-xs text-muted">{o.contact_email}</div>
                    </td>
                    <td className="py-3 px-4 text-xs text-muted capitalize">{o.organization_type}</td>
                    <td className="py-3 px-4 text-xs text-muted">{o.city}</td>
                    <td className="py-3 px-4 text-xs font-medium capitalize">
                      <span className={o.verification_status === 'verified' ? 'text-accent' : o.verification_status === 'suspended' ? 'text-coral-crit' : 'text-amber-warn'}>
                        {o.verification_status.replace(/_/g, ' ')}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-end">
                      <div className="inline-flex gap-2">
                        {o.verification_status !== 'verified' && (
                          <button
                            type="button"
                            onClick={() => handleVerifyOrg(o.id, 'verified')}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-white bg-accent hover:bg-accent-hover rounded-md cursor-pointer"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            <span>Verify</span>
                          </button>
                        )}
                        {o.verification_status !== 'suspended' && (
                          <button
                            type="button"
                            onClick={() => handleVerifyOrg(o.id, 'suspended')}
                            className="px-2.5 py-1 text-xs border border-line rounded-md text-ink hover:bg-subtle cursor-pointer"
                          >
                            Suspend
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      )}

      {/* Community Volunteers & City-Wise Alert Subscriptions */}
      {tab === 'volunteers' && (
        <div className="space-y-6">
          {/* City-Wise Alert Subscriptions Summary (Aggregate Only — Zero PII) */}
          <div className="rounded-xl border border-line bg-panel overflow-hidden kpi-card-surface">
            <div className="px-5 py-4 border-b border-line flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-ink flex items-center gap-2">
                  <BellRing className="h-4 w-4 text-accent" />
                  <span>City-Wise Alert Subscriptions ({totalAlertSubs})</span>
                </h2>
                <p className="text-xs text-muted mt-0.5">
                  Aggregate opt-in counts by city and channel. Individual phone numbers and emails are intentionally hidden here.
                </p>
              </div>
              <span
                className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border ${
                  alertSummary?.gatewayConfigured
                    ? 'border-accent/40 bg-accent-soft text-accent'
                    : 'border-amber-warn/40 bg-amber-warn/10 text-amber-warn'
                }`}
              >
                {alertSummary?.gatewayConfigured
                  ? 'SMS/WhatsApp gateway connected'
                  : 'External SMS/WhatsApp gateway not connected'}
              </span>
            </div>
            {(alertSummary?.byCity || []).length === 0 ? (
              <div className="p-6 text-center text-xs text-muted space-y-2">
                <p>No city alert subscriptions yet. Citizens can opt in from the Public Portal → Community &amp; Impact tab.</p>
                {onNavigatePublic && (
                  <button
                    type="button"
                    onClick={onNavigatePublic}
                    className="px-3 py-1.5 rounded-lg border border-line bg-canvas hover:bg-subtle text-ink font-medium cursor-pointer"
                  >
                    Open Public Portal
                  </button>
                )}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-line bg-subtle/50 text-muted">
                      <th className="py-2.5 px-4 text-start font-medium">City</th>
                      <th className="py-2.5 px-4 text-start font-medium">Channel</th>
                      <th className="py-2.5 px-4 text-end font-medium">Subscribers</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {(alertSummary?.byCity || []).map((row) => (
                      <tr key={`${row.city}:${row.contact_channel}`} className="hover:bg-subtle/40">
                        <td className="py-2.5 px-4 font-medium text-ink">{row.city}</td>
                        <td className="py-2.5 px-4 uppercase font-mono text-muted">{row.contact_channel}</td>
                        <td className="py-2.5 px-4 text-end font-mono font-bold tabular-nums text-accent">{row.count}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Volunteer Verification Table */}
          <div className="rounded-xl border border-line bg-panel overflow-hidden kpi-card-surface">
            <div className="px-5 py-4 border-b border-line flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-ink flex items-center gap-2">
                  <HandHeart className="h-4 w-4 text-accent" />
                  <span>Volunteer Verification Queue ({volunteers.length})</span>
                </h2>
                <p className="text-xs text-muted mt-0.5">
                  Verify trusted community helpers before assigning field search sectors or outreach tasks.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <input
                  value={volunteerCity}
                  onChange={(e) => setVolunteerCity(e.target.value)}
                  placeholder="Filter by city..."
                  className="rounded-lg border border-line bg-canvas px-3 py-1.5 text-xs text-ink outline-none w-44"
                />
                {volunteerCity && (
                  <button
                    type="button"
                    onClick={() => setVolunteerCity('')}
                    className="text-xs text-muted hover:text-ink cursor-pointer"
                  >
                    Clear
                  </button>
                )}
              </div>
            </div>

            {volunteers.length === 0 ? (
              <EmptyState
                icon={<HandHeart className="h-5 w-5" />}
                title="No volunteer applications yet"
                description="Community members can register in the Public Portal under Community & Impact. New applications appear here as pending until verified by a supervisor."
                actionLabel={onNavigatePublic ? 'Open Community & Impact' : undefined}
                onAction={onNavigatePublic}
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm border-collapse">
                  <thead>
                    <tr className="border-b border-line bg-subtle/50 text-xs text-muted">
                      <th className="py-3 px-4 text-start font-medium">Volunteer</th>
                      <th className="py-3 px-4 text-start font-medium">City / Area</th>
                      <th className="py-3 px-4 text-start font-medium">Skills &amp; Availability</th>
                      <th className="py-3 px-4 text-start font-medium">Status</th>
                      <th className="py-3 px-4 text-end font-medium">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {volunteers.map((v) => (
                      <tr key={v.id} className="hover:bg-subtle/40 text-xs">
                        <td className="py-3 px-4">
                          <div className="font-medium text-ink">{v.full_name}</div>
                          <div className="font-mono text-muted">{v.phone}</div>
                        </td>
                        <td className="py-3 px-4 text-ink">
                          <div>{v.city}</div>
                          {v.area && <div className="text-muted">{v.area}</div>}
                        </td>
                        <td className="py-3 px-4 text-muted">
                          <div>{v.skills || 'General assistance'}</div>
                          <div className="capitalize text-[11px]">{v.availability}</div>
                        </td>
                        <td className="py-3 px-4 font-medium capitalize">
                          <span
                            className={
                              v.status === 'verified'
                                ? 'text-accent'
                                : v.status === 'inactive'
                                  ? 'text-coral-crit'
                                  : 'text-amber-warn'
                            }
                          >
                            {v.status}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-end">
                          <div className="inline-flex gap-1.5">
                            {v.status !== 'verified' && (
                              <button
                                type="button"
                                onClick={() => void handleVolunteerStatus(v.id, 'verified')}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-white bg-accent hover:bg-accent-hover rounded-md cursor-pointer"
                              >
                                <CheckCircle2 className="h-3.5 w-3.5" />
                                <span>Verify</span>
                              </button>
                            )}
                            {v.status !== 'inactive' && (
                              <button
                                type="button"
                                onClick={() => void handleVolunteerStatus(v.id, 'inactive')}
                                className="px-2.5 py-1 text-xs border border-line rounded-md text-ink hover:bg-subtle cursor-pointer"
                              >
                                Deactivate
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Users with Search & Role Filter */}
      {tab === 'users' && (
        <div className="rounded-xl border border-line bg-panel overflow-hidden">
          <div className="px-4 py-3 border-b border-line flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 flex-1 min-w-[200px]">
              <Search className="h-4 w-4 text-muted shrink-0" />
              <input
                value={userSearch}
                onChange={(e) => setUserSearch(e.target.value)}
                placeholder="Search users by name or email..."
                className="w-full bg-transparent text-xs text-ink outline-none"
              />
            </div>
            <select
              value={userRoleFilter}
              onChange={(e) => setUserRoleFilter(e.target.value)}
              className="rounded-lg border border-line bg-canvas px-2.5 py-1.5 text-xs text-ink outline-none cursor-pointer"
            >
              <option value="all">All roles</option>
              <option value="admin">admin</option>
              <option value="supervisor">supervisor</option>
              <option value="responder">responder</option>
              <option value="partner_user">partner_user</option>
              <option value="public_user">public_user</option>
            </select>
          </div>
          {loading ? (
            <SkeletonRows rows={3} />
          ) : filteredUsers.length === 0 ? (
            <div className="p-8 text-center text-xs text-muted flex flex-col items-center gap-2">
              <Users className="h-5 w-5 opacity-70" />
              <span>No users match your search.</span>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm border-collapse">
                <thead>
                  <tr className="border-b border-line bg-subtle/50 text-xs text-muted">
                    <th className="py-3 px-4 text-start font-medium">User</th>
                    <th className="py-3 px-4 text-start font-medium">Organization</th>
                    <th className="py-3 px-4 text-start font-medium">Role</th>
                    <th className="py-3 px-4 text-end font-medium">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {filteredUsers.map((u) => (
                    <tr key={u.id} className="hover:bg-subtle/40">
                      <td className="py-3 px-4">
                        <div className="font-medium text-ink">{u.full_name}</div>
                        <div className="text-xs font-mono text-muted">{u.email}</div>
                      </td>
                      <td className="py-3 px-4 text-xs text-muted">{u.organization_name || '—'}</td>
                      <td className="py-3 px-4">
                        {user.role === 'admin' ? (
                          <select
                            value={u.role}
                            onChange={(e) => handleUpdateUser(u.id, { role: e.target.value })}
                            className="rounded-md border border-line bg-canvas px-2 py-1 text-xs text-ink outline-none"
                          >
                            <option value="public_user">public_user</option>
                            <option value="responder">responder</option>
                            <option value="supervisor">supervisor</option>
                            <option value="admin">admin</option>
                            <option value="partner_user">partner_user</option>
                          </select>
                        ) : (
                          <span className="text-xs font-mono text-muted">{u.role}</span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-end text-xs">
                        {user.role === 'admin' ? (
                          <button
                            type="button"
                            onClick={() => {
                              if (u.account_status === 'active') {
                                setPendingSuspend(u);
                              } else {
                                handleUpdateUser(u.id, { accountStatus: 'active' });
                              }
                            }}
                            className={`font-medium cursor-pointer hover:underline ${u.account_status === 'active' ? 'text-accent' : 'text-coral-crit'}`}
                          >
                            {u.account_status}
                          </button>
                        ) : (
                          <span className="text-muted capitalize">{u.account_status}</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Agent Runs + Live Telemetry Strip */}
      {tab === 'agents' && (
        <div className="space-y-5">
          {(() => {
            const total = runs.length;
            const succeeded = runs.filter((r) => r.workflow_status === 'succeeded').length;
            const rate = total > 0 ? Math.round((succeeded / total) * 100) : 0;
            const timed = runs.filter((r) => Number(r.duration_ms) > 0);
            const avgSec = timed.length > 0 ? (timed.reduce((s, r) => s + Number(r.duration_ms), 0) / timed.length / 1000).toFixed(2) : '0.00';
            return (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="relative overflow-hidden rounded-xl border border-line bg-panel p-4 kpi-card-surface">
                  <span className="absolute top-0 inset-x-0 h-[3px] bg-[#1D6E68]" aria-hidden="true" />
                  <div className="text-xs font-medium text-muted">Total executions</div>
                  <div className="font-display text-2xl font-bold tabular-nums text-ink mt-1.5">{total}</div>
                </div>
                <div className="relative overflow-hidden rounded-xl border border-line bg-panel p-4 kpi-card-surface">
                  <span className="absolute top-0 inset-x-0 h-[3px] bg-[#2B6E8C]" aria-hidden="true" />
                  <div className="text-xs font-medium text-muted">Success rate</div>
                  <div className="font-display text-2xl font-bold tabular-nums text-ink mt-1.5">{rate}%</div>
                </div>
                <div className="relative overflow-hidden rounded-xl border border-line bg-panel p-4 kpi-card-surface">
                  <span className="absolute top-0 inset-x-0 h-[3px] bg-[#B87932]" aria-hidden="true" />
                  <div className="text-xs font-medium text-muted">Mean latency</div>
                  <div className="font-display text-2xl font-bold tabular-nums text-ink mt-1.5">{avgSec}s</div>
                </div>
              </div>
            );
          })()}

          {runs.length === 0 ? (
            <EmptyState
              icon={<Sparkles className="h-5 w-5" />}
              title="No AI workflow runs yet"
              description="Multi-model assessments executed inside responder case workspaces appear here with latency, provider, and error provenance."
              actionLabel={onNavigateCases ? 'Open Case Intelligence' : undefined}
              onAction={onNavigateCases}
            />
          ) : (
            <div className="rounded-xl border border-line bg-panel overflow-x-auto kpi-card-surface">
            <table className="w-full text-sm border-collapse">
              <thead>
                <tr className="border-b border-line bg-subtle/50 text-xs text-muted">
                  <th className="py-3 px-4 text-start font-medium">Started</th>
                  <th className="py-3 px-4 text-start font-medium">Case</th>
                  <th className="py-3 px-4 text-start font-medium">Provider / Model</th>
                  <th className="py-3 px-4 text-start font-medium">Status</th>
                  <th className="py-3 px-4 text-start font-medium">Summary / Error</th>
                  <th className="py-3 px-4 text-end font-medium">Duration</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {runs.map((r) => (
                  <tr key={r.id} className="hover:bg-subtle/40 text-xs">
                    <td className="py-3 px-4 font-mono tabular-nums text-muted whitespace-nowrap">
                      {new Date(r.started_at).toLocaleString()}
                    </td>
                    <td className="py-3 px-4 font-mono text-ink">{r.case_reference || r.case_id}</td>
                    <td className="py-3 px-4 text-muted">
                      {r.provider} · <span className="font-mono">{r.model}</span>
                    </td>
                    <td className="py-3 px-4 font-medium capitalize">
                      <span className={r.workflow_status === 'succeeded' ? 'text-accent' : r.workflow_status === 'failed' ? 'text-coral-crit' : 'text-amber-warn'}>
                        {r.workflow_status}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-muted max-w-sm truncate">{r.result_summary || r.error_summary || '—'}</td>
                    <td className="py-3 px-4 text-end font-mono tabular-nums text-muted whitespace-nowrap">
                      {r.workflow_status === 'failed' ? (
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              await apiFetch(`/agent-runs/${r.id}/retry`, { method: 'POST' });
                              onNotify('Retry succeeded', `Run ${r.id.slice(0, 6)} re-executed.`, 'success');
                            } catch (err) {
                              onNotify('Retry failed', err instanceof ApiError ? err.message : 'Unable to retry.', 'warning');
                            } finally {
                              await loadAll();
                            }
                          }}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded border border-line text-ink hover:bg-subtle font-sans cursor-pointer"
                        >
                          <RefreshCw className="h-3 w-3" /> Retry
                        </button>
                      ) : r.duration_ms ? (
                        `${(r.duration_ms / 1000).toFixed(2)}s`
                      ) : (
                        '—'
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          )}
        </div>
      )}

      {/* Audit Log with Live Event Density Chart & Click-to-Inspect Drawer */}
      {tab === 'audit' && (
        <div className="space-y-5">
          <div className="rounded-xl border border-line bg-panel p-5 kpi-card-surface">
            <ActivityDensityBars
              title="Immutable audit activity (last 7 days)"
              subtitle="Live count of recorded governance, access, and state-change events."
              timestamps={audit.map((a) => a.created_at)}
              accentColor="#2B6E8C"
            />
          </div>
          <div className="rounded-xl border border-line bg-panel overflow-hidden kpi-card-surface">
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-b border-line">
            <div className="flex items-center gap-2 flex-1 min-w-[200px]">
              <Search className="h-4 w-4 text-muted shrink-0" />
              <input
                value={auditQuery}
                onChange={(e) => setAuditQuery(e.target.value)}
                placeholder="Filter audit trail..."
                className="w-full bg-transparent text-xs text-ink outline-none"
              />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1 p-0.5 bg-subtle rounded-lg">
                {['all', 'allowed', 'updated', 'denied', 'failed'].map((o) => (
                  <button
                    key={o}
                    type="button"
                    onClick={() => setAuditOutcome(o)}
                    className={`px-2.5 py-1 text-xs font-medium rounded-md capitalize cursor-pointer ${
                      auditOutcome === o ? 'bg-panel text-ink shadow-xs' : 'text-muted hover:text-ink'
                    }`}
                  >
                    {o}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={exportCsv}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-line rounded-lg text-ink hover:bg-subtle cursor-pointer"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Export CSV</span>
              </button>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="border-b border-line bg-subtle/50 text-muted">
                  <th className="py-2.5 px-4 text-start font-medium">Timestamp</th>
                  <th className="py-2.5 px-4 text-start font-medium">Actor</th>
                  <th className="py-2.5 px-4 text-start font-medium">Action</th>
                  <th className="py-2.5 px-4 text-start font-medium">Resource</th>
                  <th className="py-2.5 px-4 text-end font-medium">Outcome</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {audit.map((a) => (
                  <tr
                    key={a.id}
                    onClick={() => setInspectedAudit(a)}
                    className="hover:bg-subtle/50 cursor-pointer transition-colors"
                  >
                    <td className="py-2.5 px-4 font-mono tabular-nums text-muted whitespace-nowrap">
                      {new Date(a.created_at).toLocaleString()}
                    </td>
                    <td className="py-2.5 px-4">
                      <span className="font-medium text-ink">{a.actor_label}</span>
                      <span className="text-muted"> · {a.actor_role}</span>
                    </td>
                    <td className="py-2.5 px-4 text-ink">{a.action}</td>
                    <td className="py-2.5 px-4 font-mono text-muted">{a.resource_type}:{a.resource_id}</td>
                    <td className="py-2.5 px-4 text-end font-medium capitalize">
                      <span className={a.outcome === 'denied' || a.outcome === 'failed' ? 'text-coral-crit' : a.outcome === 'updated' ? 'text-accent' : 'text-ink'}>
                        {a.outcome}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          </div>
        </div>
      )}

      {/* System Health (also shown beneath Agent monitoring for unified observability) */}
      {(tab === 'health' || tab === 'agents') && health && (
        <div className="grid gap-5 md:grid-cols-2">
          <div className="rounded-xl border border-line bg-panel p-5 space-y-3">
            <h2 className="text-sm font-semibold text-ink">AI Provider Adapters</h2>
            <div className="divide-y divide-line">
              {health.providers.map((p: any) => (
                <div key={p.provider} className="py-3 flex items-center justify-between text-xs">
                  <div>
                    <div className="font-semibold text-ink capitalize">
                      {p.provider} {p.active ? '(Active primary)' : '(Optional adapter)'}
                    </div>
                    <div className="font-mono text-muted mt-0.5">{p.model}</div>
                  </div>
                  <span className={`font-medium capitalize ${p.configured ? 'text-accent' : 'text-amber-warn'}`}>
                    {p.configured ? 'Configured' : 'Key not set'}
                  </span>
                </div>
              ))}
            </div>
            <div className="pt-2 border-t border-line text-xs text-muted">
              Fallback policy: <strong className="text-ink">{health.fallbackEnabled ? 'Explicitly enabled' : 'Disabled (default)'}</strong>
            </div>
          </div>

          <div className="rounded-xl border border-line bg-panel p-5 space-y-3">
            <h2 className="text-sm font-semibold text-ink">Database &amp; Runtime</h2>
            <dl className="divide-y divide-line text-xs">
              <div className="py-2.5 flex justify-between"><dt className="text-muted">Engine</dt><dd className="font-mono text-ink">SQLite (WAL, FK ON)</dd></div>
              <div className="py-2.5 flex justify-between"><dt className="text-muted">Cases stored</dt><dd className="font-mono tabular-nums text-ink">{health.counts.cases}</dd></div>
              <div className="py-2.5 flex justify-between"><dt className="text-muted">Evidence records</dt><dd className="font-mono tabular-nums text-ink">{health.counts.evidence}</dd></div>
              <div className="py-2.5 flex justify-between"><dt className="text-muted">Agent runs persisted</dt><dd className="font-mono tabular-nums text-ink">{health.counts.agentRuns}</dd></div>
              <div className="py-2.5 flex justify-between"><dt className="text-muted">Audit events</dt><dd className="font-mono tabular-nums text-ink">{health.counts.auditLogs}</dd></div>
            </dl>
          </div>

          {(health.modelCatalog || []).length > 0 && (
            <div className="md:col-span-2 rounded-xl border border-line bg-panel overflow-x-auto">
              <div className="px-5 py-3.5 border-b border-line flex items-center justify-between">
                <h2 className="text-sm font-semibold text-ink">Multi-Model Routing Catalog</h2>
                <span className="text-xs text-muted">Configured via server-side environment secrets</span>
              </div>
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="border-b border-line bg-subtle/50 text-muted">
                    <th className="py-2.5 px-4 text-start font-medium">Model</th>
                    <th className="py-2.5 px-4 text-start font-medium">Provider</th>
                    <th className="py-2.5 px-4 text-start font-medium">Tier</th>
                    <th className="py-2.5 px-4 text-start font-medium">Multimodal</th>
                    <th className="py-2.5 px-4 text-end font-medium">Readiness</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {health.modelCatalog.map((m: any) => (
                    <tr key={`${m.provider}:${m.model}`}>
                      <td className="py-2.5 px-4 font-medium text-ink">{m.label} <span className="font-mono text-muted">({m.model})</span></td>
                      <td className="py-2.5 px-4 capitalize text-muted">{m.provider}</td>
                      <td className="py-2.5 px-4 capitalize text-muted">{m.tier}</td>
                      <td className="py-2.5 px-4 text-muted">{m.supportsMultimodal ? 'Image / PDF / Text' : 'Text JSON only'}</td>
                      <td className={`py-2.5 px-4 text-end font-medium ${m.configured ? 'text-accent' : 'text-amber-warn'}`}>
                        {m.configured ? 'Ready' : 'Key not set'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Audit Log Inspector Drawer */}
      <SlideDrawer
        open={Boolean(inspectedAudit)}
        onClose={() => setInspectedAudit(null)}
        title={inspectedAudit?.action || ''}
        subtitle={inspectedAudit ? `${inspectedAudit.outcome} · ${new Date(inspectedAudit.created_at).toLocaleString()}` : undefined}
      >
        {inspectedAudit && (
          <div className="space-y-4 text-xs">
            <dl className="divide-y divide-line border-y border-line">
              <div className="py-2.5 flex justify-between gap-4"><dt className="text-muted">Actor</dt><dd className="text-ink font-medium">{inspectedAudit.actor_label} ({inspectedAudit.actor_role})</dd></div>
              <div className="py-2.5 flex justify-between gap-4"><dt className="text-muted">Resource</dt><dd className="font-mono text-ink">{inspectedAudit.resource_type}:{inspectedAudit.resource_id}</dd></div>
              <div className="py-2.5 flex items-center justify-between gap-4">
                <dt className="text-muted">Request ID</dt>
                <dd className="flex items-center gap-2 font-mono text-ink">
                  <span className="truncate max-w-[200px]">{inspectedAudit.request_id}</span>
                  <button type="button" onClick={() => copyReqId(inspectedAudit.request_id)} className="text-accent cursor-pointer">
                    {copiedId ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  </button>
                </dd>
              </div>
            </dl>
            <div className="space-y-1.5">
              <div className="font-medium text-ink">Raw audit record</div>
              <pre className="rounded-lg bg-navy text-[#E5F1F0] p-3 text-[11px] font-mono overflow-x-auto">
                {JSON.stringify(inspectedAudit, null, 2)}
              </pre>
            </div>
          </div>
        )}
      </SlideDrawer>

      {/* Confirm User Suspension Modal */}
      <ConfirmDialog
        open={Boolean(pendingSuspend)}
        title="Suspend user account?"
        description={`Suspending ${pendingSuspend?.full_name || 'this account'} will immediately revoke their active access across KHOJ portals.`}
        confirmLabel="Suspend account"
        tone="danger"
        onCancel={() => setPendingSuspend(null)}
        onConfirm={() => {
          if (pendingSuspend) {
            void handleUpdateUser(pendingSuspend.id, { accountStatus: 'suspended' });
          }
        }}
      />
    </div>
  );
}
