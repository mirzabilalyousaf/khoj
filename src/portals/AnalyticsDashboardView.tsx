import { useCallback, useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import {
  AlertTriangle,
  BarChart3,
  BellRing,
  CheckCircle2,
  Clock,
  Download,
  MapPin,
  Printer,
  RefreshCw,
  ShieldAlert,
  TrendingUp,
} from 'lucide-react';
import { apiFetch, ApiError } from '../lib/api';

interface UserInfo {
  id: string;
  fullName: string;
  role: string;
}

interface AnalyticsPayload {
  kpis: {
    totalCases: number;
    activeCases: number;
    resolvedCases: number;
    pendingReports: number;
    totalReports: number;
    totalSightings: number;
    verifiedSightings: number;
    totalEvidence: number;
    avgHoursToCase: number;
    slaWarningCount: number;
    slaOverdueCount: number;
    pendingApprovals: number;
    openTasks: number;
  };
  byStatus: Record<string, number>;
  byUncertainty: Record<string, number>;
  dailyIntake: { date: string; reports: number; cases: number; sightings: number }[];
  areaHotspots: { area: string; count: number; cases: number; reports: number; sightings: number; lastSeenAt: string }[];
  geoPoints: { id: string; kind: 'case' | 'sighting' | 'evidence'; label: string; status: string; lat: number; lng: number }[];
  generatedAt: string;
}

interface SlaItem {
  resourceType: 'case' | 'report';
  resourceId: string;
  reference: string;
  label: string;
  area: string;
  status: string;
  hoursElapsed: number;
  severity: 'ok' | 'warning' | 'overdue';
  lastReminderAt: string | null;
  reminderCount: number;
}

interface SlaOverviewPayload {
  thresholds: { warningHours: number; overdueHours: number };
  summary: { totalOpen: number; overdue: number; warning: number; onTrack: number };
  items: SlaItem[];
}

function HotspotMap({
  points,
}: {
  points: AnalyticsPayload['geoPoints'];
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerRef = useRef<L.LayerGroup | null>(null);

  useEffect(() => {
    if (!ref.current || mapRef.current) return;
    const map = L.map(ref.current, { center: [30.3753, 69.3451], zoom: 5, zoomControl: true });
    L.tileLayer('https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png', {
      attribution: '&copy; OpenStreetMap &copy; CARTO',
      maxZoom: 18,
    }).addTo(map);
    layerRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;
    return () => {
      map.remove();
      mapRef.current = null;
      layerRef.current = null;
    };
  }, []);

  useEffect(() => {
    const group = layerRef.current;
    const map = mapRef.current;
    if (!group || !map) return;
    group.clearLayers();
    if (points.length === 0) return;

    points.forEach((p) => {
      const color = p.kind === 'case' ? '#B9574F' : p.kind === 'sighting' ? '#B87932' : '#287C78';
      L.circle([p.lat, p.lng], {
        radius: 1800,
        color,
        fillColor: color,
        fillOpacity: 0.16,
        weight: 1.5,
      }).addTo(group);
      L.circleMarker([p.lat, p.lng], {
        radius: 6,
        color: '#FFFFFF',
        weight: 1.5,
        fillColor: color,
        fillOpacity: 0.95,
      })
        .bindPopup(`<div style="font-size:12px"><strong>${p.label}</strong><br/>${p.kind} · ${p.status}</div>`)
        .addTo(group);
    });

    const bounds = L.latLngBounds(points.map((p) => [p.lat, p.lng]));
    map.fitBounds(bounds.pad(0.25), { maxZoom: 12 });
  }, [points]);

  return (
    <div className="relative rounded-xl border border-line overflow-hidden bg-canvas h-[300px]">
      <div ref={ref} className="h-full w-full z-0" />
      {points.length === 0 && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-canvas/55 backdrop-blur-[1px]">
          <div className="rounded-lg border border-line bg-panel px-4 py-2.5 text-xs text-muted shadow-xs">
            No geotagged points yet — add coordinates on cases, evidence, or sightings to populate the hotspot map.
          </div>
        </div>
      )}
    </div>
  );
}

export function AnalyticsDashboardView({
  user,
  realtimeTick,
  onOpenAuth,
  onOpenCase,
  onNavigateIntake,
  onNotify,
}: {
  user: UserInfo | null;
  realtimeTick: number;
  onOpenAuth: () => void;
  onOpenCase: (caseId: string) => void;
  onNavigateIntake?: () => void;
  onNotify: (title: string, detail?: string, tone?: 'info' | 'success' | 'warning') => void;
}) {
  const authorized = user?.role === 'responder' || user?.role === 'supervisor' || user?.role === 'admin';
  const [analytics, setAnalytics] = useState<AnalyticsPayload | null>(null);
  const [sla, setSla] = useState<SlaOverviewPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [remindingId, setRemindingId] = useState<string | null>(null);
  const [geoFilter, setGeoFilter] = useState<'all' | 'case' | 'sighting' | 'evidence'>('all');

  const load = useCallback(async () => {
    if (!authorized) return;
    setLoading(true);
    try {
      const [a, s] = await Promise.all([
        apiFetch<AnalyticsPayload>('/analytics'),
        apiFetch<SlaOverviewPayload>('/sla/overview'),
      ]);
      setAnalytics(a);
      setSla(s);
    } catch (err) {
      onNotify('Analytics load failed', err instanceof ApiError ? err.message : 'Unable to fetch analytics.', 'warning');
    } finally {
      setLoading(false);
    }
  }, [authorized, onNotify]);

  useEffect(() => {
    void load();
  }, [load, realtimeTick]);

  const sendReminder = async (item: SlaItem) => {
    const key = `${item.resourceType}:${item.resourceId}`;
    setRemindingId(key);
    try {
      await apiFetch('/sla/send-reminders', {
        method: 'POST',
        body: {
          resourceType: item.resourceType,
          resourceId: item.resourceId,
          severity: item.severity === 'overdue' ? 'overdue' : 'warning',
        },
      });
      onNotify('SLA reminder sent', `Alert dispatched to responders & supervisors for ${item.reference}.`, 'success');
      void load();
    } catch (err) {
      onNotify('Reminder failed', err instanceof ApiError ? err.message : 'Unable to send reminder.', 'warning');
    } finally {
      setRemindingId(null);
    }
  };

  if (!authorized) {
    return (
      <div className="max-w-lg mx-auto py-16 text-center space-y-4">
        <div className="h-12 w-12 rounded-xl bg-accent-soft text-accent flex items-center justify-center mx-auto">
          <BarChart3 className="h-6 w-6" />
        </div>
        <h1 className="font-display text-2xl font-bold text-ink">Analytics &amp; Hotspot Intelligence</h1>
        <p className="text-sm text-muted">Sign in with an authorized responder, supervisor, or admin account to view live case metrics, hotspots, and SLA follow-up reminders.</p>
        <button
          type="button"
          onClick={onOpenAuth}
          className="px-5 py-2.5 rounded-lg bg-accent hover:bg-accent-hover text-white text-sm font-semibold cursor-pointer"
        >
          Sign In to Workspace
        </button>
      </div>
    );
  }

  const maxDaily = Math.max(
    1,
    ...(analytics?.dailyIntake.map((d) => d.reports + d.cases + d.sightings) || [1]),
  );

  const exportAnalyticsCsv = () => {
    if (!analytics) return;
    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const lines: string[] = [
      ['Section', 'Metric / Date', 'Value 1', 'Value 2', 'Value 3'].map(esc).join(','),
      ['KPI', 'Total cases', analytics.kpis.totalCases, '', ''].map(esc).join(','),
      ['KPI', 'Active cases', analytics.kpis.activeCases, '', ''].map(esc).join(','),
      ['KPI', 'Resolved cases', analytics.kpis.resolvedCases, '', ''].map(esc).join(','),
      ['KPI', 'Pending reports', analytics.kpis.pendingReports, '', ''].map(esc).join(','),
      ['KPI', 'Avg triage (hrs)', analytics.kpis.avgHoursToCase, '', ''].map(esc).join(','),
      ['KPI', 'SLA overdue', analytics.kpis.slaOverdueCount, '', ''].map(esc).join(','),
      ...analytics.dailyIntake.map((d) =>
        ['Daily Intake', d.date, `reports=${d.reports}`, `cases=${d.cases}`, `sightings=${d.sightings}`].map(esc).join(','),
      ),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `khoj_analytics_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    onNotify('Analytics exported', 'Downloaded live operational CSV report.', 'success');
  };

  return (
    <div className="space-y-6 animate-panel">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-accent">
            Operational Intelligence
          </p>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-ink mt-1">
            Analytics, Hotspots &amp; SLA Reminders
          </h1>
          <p className="text-sm text-muted mt-1">
            Real-time trends across incoming reports, active cases, sightings, geographic clusters, and overdue follow-ups.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 print-hide">
          <button
            type="button"
            onClick={exportAnalyticsCsv}
            disabled={!analytics}
            className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-panel hover:bg-subtle disabled:opacity-50 px-3 py-2 text-xs font-medium text-ink cursor-pointer"
          >
            <Download className="h-3.5 w-3.5 text-accent" />
            <span>Export CSV</span>
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-panel hover:bg-subtle px-3 py-2 text-xs font-medium text-ink cursor-pointer"
          >
            <Printer className="h-3.5 w-3.5" />
            <span>Print Brief</span>
          </button>
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-panel hover:bg-subtle px-3 py-2 text-xs font-medium text-ink cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-6 gap-3">
        {[
          { label: 'Total cases', value: analytics?.kpis.totalCases ?? 0, tone: 'text-ink' },
          { label: 'Active cases', value: analytics?.kpis.activeCases ?? 0, tone: 'text-accent' },
          { label: 'Resolved', value: analytics?.kpis.resolvedCases ?? 0, tone: 'text-emerald-600 dark:text-emerald-400' },
          { label: 'Pending reports', value: analytics?.kpis.pendingReports ?? 0, tone: 'text-amber-warn' },
          { label: 'Avg triage (hrs)', value: analytics?.kpis.avgHoursToCase ?? 0, tone: 'text-ink' },
          { label: 'SLA overdue', value: analytics?.kpis.slaOverdueCount ?? 0, tone: 'text-coral-crit' },
        ].map((k) => (
          <div key={k.label} className="rounded-xl border border-line bg-panel p-4 interactive-tile">
            <div className="text-[11px] font-medium text-muted">{k.label}</div>
            <div className={`font-display text-2xl font-bold tabular-nums mt-1 ${k.tone}`}>{k.value}</div>
          </div>
        ))}
      </div>

      {!loading && analytics && analytics.kpis.totalCases === 0 && analytics.kpis.pendingReports === 0 && (
        <div className="rounded-xl border border-dashed border-line bg-panel p-5 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="space-y-0.5">
            <p className="font-semibold text-ink">No operational data recorded yet</p>
            <p className="text-muted">
              Promote an incoming public report or create your first active case to populate live trends, hotspot maps, and SLA tracking.
            </p>
          </div>
          {onNavigateIntake && (
            <button
              type="button"
              onClick={onNavigateIntake}
              className="px-3.5 py-2 rounded-lg bg-accent hover:bg-accent-hover text-white font-semibold cursor-pointer shrink-0"
            >
              Open Report Intake
            </button>
          )}
        </div>
      )}

      {/* Trend Chart + Status Breakdown */}
      <div className="grid gap-5 lg:grid-cols-[1fr_340px]">
        <div className="rounded-xl border border-line bg-panel p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-ink flex items-center gap-2">
                <TrendingUp className="h-4 w-4 text-accent" />
                <span>14-day intake &amp; activity trend</span>
              </h2>
              <p className="text-xs text-muted">Hover any bar for exact daily breakdown of reports, cases, and sightings.</p>
            </div>
            <div className="flex items-center gap-3 text-[11px] text-muted">
              <span className="inline-flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-xs bg-[#287C78]" /> Reports</span>
              <span className="inline-flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-xs bg-[#163236]" /> Cases</span>
              <span className="inline-flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-xs bg-[#B87932]" /> Sightings</span>
            </div>
          </div>
          <div className="h-48 flex items-end gap-1.5 pt-6 border-b border-line pb-2">
            {(analytics?.dailyIntake || []).map((d) => {
              const total = d.reports + d.cases + d.sightings;
              const hPct = total === 0 ? 4 : Math.max(12, Math.round((total / maxDaily) * 100));
              const rPct = total ? (d.reports / total) * 100 : 0;
              const cPct = total ? (d.cases / total) * 100 : 0;
              const sPct = total ? (d.sightings / total) * 100 : 0;
              return (
                <div
                  key={d.date}
                  className="relative flex-1 h-full flex flex-col justify-end items-center group cursor-pointer"
                  title={`${d.date}: ${d.reports} reports, ${d.cases} cases, ${d.sightings} sightings`}
                >
                  <div className="pointer-events-none opacity-0 group-hover:opacity-100 transition-opacity absolute -top-1 px-1.5 py-0.5 rounded bg-navy text-white font-mono text-[10px] whitespace-nowrap shadow-md z-10 tabular-nums">
                    {d.date.slice(5)}: {total}
                  </div>
                  <div
                    className={`w-full max-w-[28px] rounded-t overflow-hidden flex flex-col justify-end transition-all group-hover:brightness-110 group-hover:scale-x-105 ${total === 0 ? 'bg-subtle' : ''}`}
                    style={{ height: `${hPct}%` }}
                  >
                    {total > 0 && (
                      <>
                        <div style={{ height: `${sPct}%` }} className="bg-[#B87932] w-full" />
                        <div style={{ height: `${cPct}%` }} className="bg-[#163236] dark:bg-[#64C2BD] w-full" />
                        <div style={{ height: `${rPct}%` }} className="bg-[#287C78] w-full" />
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
          <div className="flex justify-between text-[10px] font-mono text-muted">
            <span>{analytics?.dailyIntake[0]?.date || ''}</span>
            <span>{analytics?.dailyIntake[analytics.dailyIntake.length - 1]?.date || ''}</span>
          </div>
        </div>

        <div className="rounded-xl border border-line bg-panel p-5 space-y-4">
          <h2 className="text-sm font-semibold text-ink">Case uncertainty &amp; sightings</h2>
          <div className="space-y-3 text-xs">
            {(['high', 'moderate', 'low'] as const).map((lvl) => {
              const count = analytics?.byUncertainty[lvl] ?? 0;
              const pct = analytics?.kpis.totalCases ? Math.round((count / analytics.kpis.totalCases) * 100) : 0;
              const barColor = lvl === 'high' ? 'bg-coral-crit' : lvl === 'moderate' ? 'bg-amber-warn' : 'bg-accent';
              return (
                <div key={lvl} className="space-y-1">
                  <div className="flex justify-between">
                    <span className="capitalize font-medium text-ink">{lvl} uncertainty</span>
                    <span className="font-mono text-muted tabular-nums">{count} ({pct}%)</span>
                  </div>
                  <div className="h-2 rounded-full bg-subtle overflow-hidden">
                    <div className={`h-full ${barColor} rounded-full`} style={{ width: `${pct}%` }} />
                  </div>
                </div>
              );
            })}
          </div>
          <div className="pt-3 border-t border-line grid grid-cols-2 gap-3 text-xs">
            <div className="rounded-lg bg-canvas p-3 border border-line">
              <div className="text-muted">Sightings</div>
              <div className="font-display text-lg font-bold text-ink mt-0.5">{analytics?.kpis.totalSightings ?? 0}</div>
              <div className="text-[11px] text-accent">{analytics?.kpis.verifiedSightings ?? 0} verified</div>
            </div>
            <div className="rounded-lg bg-canvas p-3 border border-line">
              <div className="text-muted">Open Tasks</div>
              <div className="font-display text-lg font-bold text-ink mt-0.5">{analytics?.kpis.openTasks ?? 0}</div>
              <div className="text-[11px] text-amber-warn">{analytics?.kpis.pendingApprovals ?? 0} approvals</div>
            </div>
          </div>
        </div>
      </div>

      {/* Hotspot Map + Ranked Areas */}
      <div className="grid gap-5 lg:grid-cols-[1fr_360px]">
        <div className="rounded-xl border border-line bg-panel p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-ink flex items-center gap-2">
                <MapPin className="h-4 w-4 text-accent" />
                <span>Geographic hotspot map</span>
              </h2>
              <p className="text-xs text-muted">Filter pinned cases, sightings, and evidence points live.</p>
            </div>
            <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-subtle/70">
              {([
                ['all', 'All'],
                ['case', 'Cases'],
                ['sighting', 'Sightings'],
                ['evidence', 'Evidence'],
              ] as const).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setGeoFilter(key)}
                  className={`px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    geoFilter === key ? 'bg-panel text-ink shadow-xs' : 'text-muted hover:text-ink'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          <HotspotMap
            points={(analytics?.geoPoints || []).filter((p) => geoFilter === 'all' || p.kind === geoFilter)}
          />
        </div>

        <div className="rounded-xl border border-line bg-panel p-5 space-y-3">
          <h2 className="text-sm font-semibold text-ink">Top reported areas</h2>
          {(analytics?.areaHotspots.length ?? 0) === 0 ? (
            <p className="py-10 text-center text-xs text-muted">No area clusters yet. Locations appear automatically as reports and sightings come in.</p>
          ) : (
            <div className="divide-y divide-line">
              {analytics?.areaHotspots.map((a) => (
                <div key={a.area} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <div className="font-semibold text-ink truncate">{a.area}</div>
                    <div className="text-[11px] text-muted">
                      {a.cases} cases · {a.reports} pending · {a.sightings} sightings
                    </div>
                  </div>
                  <span className="font-mono font-bold text-accent bg-accent-soft/70 px-2 py-0.5 rounded tabular-nums shrink-0">
                    {a.count}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* SLA & Follow-up Reminders */}
      <div className="rounded-xl border border-line bg-panel p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-ink flex items-center gap-2">
              <BellRing className="h-4 w-4 text-amber-warn" />
              <span>SLA &amp; Follow-up Reminders</span>
            </h2>
            <p className="text-xs text-muted">
              Escalates open items at 24h (warning) and 48h (overdue). Sending a reminder dispatches real in-app notifications to responders &amp; supervisors and writes an audit entry.
            </p>
          </div>
          <div className="flex items-center gap-2 text-xs font-mono">
            <span className="px-2 py-1 rounded bg-coral-crit/15 text-coral-crit font-semibold">
              {sla?.summary.overdue ?? 0} overdue
            </span>
            <span className="px-2 py-1 rounded bg-amber-warn/15 text-amber-warn font-semibold">
              {sla?.summary.warning ?? 0} warning
            </span>
            <span className="px-2 py-1 rounded bg-accent-soft text-accent font-semibold">
              {sla?.summary.onTrack ?? 0} on track
            </span>
          </div>
        </div>

        {(sla?.items.length ?? 0) === 0 ? (
          <div className="py-8 text-center text-xs text-muted flex flex-col items-center gap-2">
            <CheckCircle2 className="h-6 w-6 text-accent" />
            <span>All clear — no open reports or cases waiting for follow-up.</span>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-start">
              <thead>
                <tr className="border-b border-line text-muted text-[11px] uppercase tracking-wider">
                  <th className="py-2.5 text-start font-medium">Reference</th>
                  <th className="py-2.5 text-start font-medium">Type</th>
                  <th className="py-2.5 text-start font-medium">Area</th>
                  <th className="py-2.5 text-start font-medium">Elapsed</th>
                  <th className="py-2.5 text-start font-medium">Status</th>
                  <th className="py-2.5 text-end font-medium">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {sla?.items.map((item) => {
                  const key = `${item.resourceType}:${item.resourceId}`;
                  return (
                    <tr key={key} className="hover:bg-subtle/40">
                      <td className="py-3 font-mono font-semibold text-ink">
                        {item.resourceType === 'case' ? (
                          <button
                            type="button"
                            onClick={() => onOpenCase(item.resourceId)}
                            className="text-accent hover:underline cursor-pointer"
                          >
                            {item.reference}
                          </button>
                        ) : (
                          item.reference
                        )}
                      </td>
                      <td className="py-3 capitalize text-muted">{item.resourceType}</td>
                      <td className="py-3 text-ink">{item.area}</td>
                      <td className="py-3 font-mono tabular-nums">
                        <span
                          className={`inline-flex items-center gap-1 font-semibold ${
                            item.severity === 'overdue'
                              ? 'text-coral-crit'
                              : item.severity === 'warning'
                                ? 'text-amber-warn'
                                : 'text-muted'
                          }`}
                        >
                          {item.severity === 'overdue' ? (
                            <ShieldAlert className="h-3.5 w-3.5" />
                          ) : item.severity === 'warning' ? (
                            <AlertTriangle className="h-3.5 w-3.5" />
                          ) : (
                            <Clock className="h-3.5 w-3.5" />
                          )}
                          {item.hoursElapsed}h
                        </span>
                      </td>
                      <td className="py-3 text-muted">
                        <span className="capitalize">{item.status.replace(/_/g, ' ')}</span>
                        {item.reminderCount > 0 && (
                          <span className="block text-[10px] text-accent">
                            {item.reminderCount} reminder(s) sent
                          </span>
                        )}
                      </td>
                      <td className="py-3 text-end">
                        <button
                          type="button"
                          disabled={remindingId === key}
                          onClick={() => void sendReminder(item)}
                          className="inline-flex items-center gap-1 rounded-md border border-line bg-canvas hover:bg-subtle px-2.5 py-1.5 text-[11px] font-semibold text-ink cursor-pointer disabled:opacity-60"
                        >
                          <BellRing className="h-3 w-3 text-accent" />
                          <span>{remindingId === key ? 'Sending...' : 'Send reminder'}</span>
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
