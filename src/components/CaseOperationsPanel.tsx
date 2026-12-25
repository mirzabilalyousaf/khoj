import { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Circle,
  Clock,
  Compass,
  Loader2,
  MapPin,
  Plus,
  Users,
} from 'lucide-react';
import { apiFetch, ApiError } from '../lib/api';

interface PlaybookItem {
  id: string;
  phase: 'hour_1' | 'hour_6' | 'hour_24';
  title: string;
  guidance: string;
  completed_at: string | null;
  completed_by_name: string | null;
  sort_order: number;
}

interface SearchZone {
  id: string;
  label: string;
  area_description: string;
  assigned_team: string;
  status: 'planned' | 'in_progress' | 'searched' | 'needs_follow_up';
  notes: string;
  updated_at: string;
}

const PHASE_META: Record<PlaybookItem['phase'], { label: string; window: string }> = {
  hour_1: { label: 'First 1 Hour — Immediate Action', window: '0–60 min' },
  hour_6: { label: 'First 6 Hours — Expansion & Leads', window: '1–6 hrs' },
  hour_24: { label: 'First 24 Hours — Escalation & Review', window: '6–24 hrs' },
};

const ZONE_STATUS_LABELS: Record<SearchZone['status'], string> = {
  planned: 'Planned',
  in_progress: 'In progress',
  searched: 'Searched / Cleared',
  needs_follow_up: 'Needs follow-up',
};

export function CaseOperationsPanel({
  caseId,
  onNotify,
}: {
  caseId: string;
  onNotify: (title: string, detail?: string, tone?: 'info' | 'success' | 'warning') => void;
}) {
  const [playbook, setPlaybook] = useState<PlaybookItem[]>([]);
  const [zones, setZones] = useState<SearchZone[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [zoneLabel, setZoneLabel] = useState('');
  const [zoneArea, setZoneArea] = useState('');
  const [zoneTeam, setZoneTeam] = useState('');
  const [creatingZone, setCreatingZone] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [pb, zn] = await Promise.all([
        apiFetch<PlaybookItem[]>(`/cases/${caseId}/playbook`),
        apiFetch<SearchZone[]>(`/cases/${caseId}/search-zones`),
      ]);
      setPlaybook(pb);
      setZones(zn);
    } catch (err) {
      setLoadError(err instanceof ApiError ? err.message : 'Unable to load field operations data.');
    } finally {
      setLoading(false);
    }
  }, [caseId]);

  useEffect(() => {
    void load();
  }, [load]);

  const togglePlaybook = async (item: PlaybookItem) => {
    const nextDone = !item.completed_at;
    try {
      const updated = await apiFetch<PlaybookItem>(`/cases/${caseId}/playbook/${item.id}`, {
        method: 'PATCH',
        body: { completed: nextDone },
      });
      setPlaybook((prev) => prev.map((p) => (p.id === item.id ? updated : p)));
    } catch (err) {
      onNotify('Update failed', err instanceof ApiError ? err.message : 'Unable to update step.', 'warning');
    }
  };

  const addZone = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!zoneLabel.trim()) return;
    setCreatingZone(true);
    try {
      const row = await apiFetch<SearchZone>(`/cases/${caseId}/search-zones`, {
        method: 'POST',
        body: {
          label: zoneLabel.trim(),
          areaDescription: zoneArea.trim(),
          assignedTeam: zoneTeam.trim(),
        },
      });
      setZones((prev) => [row, ...prev]);
      setZoneLabel('');
      setZoneArea('');
      setZoneTeam('');
      onNotify('Search zone added', row.label, 'success');
    } catch (err) {
      onNotify('Zone failed', err instanceof ApiError ? err.message : 'Unable to create zone.', 'warning');
    } finally {
      setCreatingZone(false);
    }
  };

  const updateZoneStatus = async (zoneId: string, status: SearchZone['status']) => {
    try {
      const updated = await apiFetch<SearchZone>(`/search-zones/${zoneId}`, {
        method: 'PATCH',
        body: { status },
      });
      setZones((prev) => prev.map((z) => (z.id === zoneId ? updated : z)));
    } catch (err) {
      onNotify('Update failed', err instanceof ApiError ? err.message : 'Unable to update zone.', 'warning');
    }
  };

  const completedCount = playbook.filter((p) => p.completed_at).length;
  const pct = playbook.length > 0 ? Math.round((completedCount / playbook.length) * 100) : 0;

  return (
    <div className="grid gap-5 lg:grid-cols-2">
      {/* Golden Hour Playbook */}
      <div className="rounded-xl border border-line bg-panel overflow-hidden">
        <div className="px-5 py-3.5 border-b border-line flex items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-ink flex items-center gap-1.5">
              <Clock className="h-4 w-4 text-accent" />
              <span>First 24-Hour Golden Hour Playbook</span>
            </h3>
            <p className="text-[11px] text-muted">
              Standard field-response checklist so critical early hours are never missed.
            </p>
          </div>
          <span className="font-mono text-xs font-bold text-accent shrink-0">
            {completedCount}/{playbook.length} ({pct}%)
          </span>
        </div>
        <div className="h-1.5 bg-subtle">
          <div className="h-full bg-accent transition-all duration-300" style={{ width: `${pct}%` }} />
        </div>
        {loadError ? (
          <div className="p-6 text-center space-y-2 text-xs">
            <p className="text-coral-crit font-medium">{loadError}</p>
            <button
              type="button"
              onClick={() => void load()}
              className="px-3 py-1.5 rounded-lg border border-line bg-canvas hover:bg-subtle text-ink font-medium cursor-pointer"
            >
              Retry
            </button>
          </div>
        ) : loading && playbook.length === 0 ? (
          <div className="p-6 text-center text-xs text-muted flex items-center justify-center gap-2">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading playbook...
          </div>
        ) : (
          <div className="divide-y divide-line max-h-[420px] overflow-y-auto">
            {(['hour_1', 'hour_6', 'hour_24'] as const).map((phase) => {
              const items = playbook.filter((p) => p.phase === phase);
              if (items.length === 0) return null;
              return (
                <div key={phase} className="p-4 space-y-2.5">
                  <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wide text-muted">
                    <span>{PHASE_META[phase].label}</span>
                    <span className="font-mono text-accent">{PHASE_META[phase].window}</span>
                  </div>
                  <div className="space-y-2">
                    {items.map((item) => {
                      const done = Boolean(item.completed_at);
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => void togglePlaybook(item)}
                          className={`w-full text-start rounded-lg border px-3 py-2 flex items-start gap-2.5 transition-colors cursor-pointer ${
                            done
                              ? 'border-accent/35 bg-accent-soft/25'
                              : 'border-line bg-canvas hover:bg-subtle/50'
                          }`}
                        >
                          {done ? (
                            <CheckCircle2 className="h-4 w-4 text-accent shrink-0 mt-0.5" />
                          ) : (
                            <Circle className="h-4 w-4 text-muted shrink-0 mt-0.5" />
                          )}
                          <div className="min-w-0 flex-1">
                            <div className={`text-xs font-medium ${done ? 'line-through text-muted' : 'text-ink'}`}>
                              {item.title}
                            </div>
                            <p className="text-[11px] text-muted mt-0.5 leading-snug">{item.guidance}</p>
                            {done && item.completed_by_name && (
                              <div className="text-[10px] font-mono text-accent mt-1">
                                Done by {item.completed_by_name}
                              </div>
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Volunteer & Field Search Zones */}
      <div className="rounded-xl border border-line bg-panel overflow-hidden flex flex-col">
        <div className="px-5 py-3.5 border-b border-line">
          <h3 className="text-sm font-semibold text-ink flex items-center gap-1.5">
            <Compass className="h-4 w-4 text-accent" />
            <span>Field Search Zones &amp; Volunteer Sectors</span>
          </h3>
          <p className="text-[11px] text-muted">
            Assign local sectors to teams so areas are covered cleanly without duplicate searches.
          </p>
        </div>
        <form onSubmit={addZone} className="p-4 border-b border-line bg-subtle/30 space-y-2.5">
          <div className="grid gap-2 sm:grid-cols-2">
            <input
              required
              value={zoneLabel}
              onChange={(e) => setZoneLabel(e.target.value)}
              placeholder="Zone (e.g. Sector A — Liberty Market)"
              className="rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none"
            />
            <input
              value={zoneTeam}
              onChange={(e) => setZoneTeam(e.target.value)}
              placeholder="Assigned team / lead (optional)"
              className="rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none"
            />
          </div>
          <div className="flex gap-2">
            <input
              value={zoneArea}
              onChange={(e) => setZoneArea(e.target.value)}
              placeholder="Boundaries, landmarks, or CCTV spots to check..."
              className="flex-1 rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none"
            />
            <button
              type="submit"
              disabled={creatingZone}
              className="inline-flex items-center gap-1 px-3.5 py-2 rounded-lg bg-accent hover:bg-accent-hover disabled:opacity-60 text-white text-xs font-semibold cursor-pointer shrink-0"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Add zone</span>
            </button>
          </div>
        </form>
        <div className="divide-y divide-line flex-1 max-h-[340px] overflow-y-auto">
          {zones.length === 0 ? (
            <div className="p-8 text-center text-xs text-muted space-y-1">
              <MapPin className="h-5 w-5 mx-auto opacity-50" />
              <p>No search sectors assigned yet. Add the first sector above.</p>
            </div>
          ) : (
            zones.map((z) => (
              <div key={z.id} className="p-4 flex flex-wrap items-start justify-between gap-3 text-xs">
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="font-semibold text-ink">{z.label}</div>
                  {z.area_description && <p className="text-[11px] text-muted">{z.area_description}</p>}
                  {z.assigned_team && (
                    <div className="inline-flex items-center gap-1 text-[11px] text-accent font-medium">
                      <Users className="h-3 w-3" />
                      <span>{z.assigned_team}</span>
                    </div>
                  )}
                </div>
                <select
                  aria-label="Zone status"
                  value={z.status}
                  onChange={(e) => void updateZoneStatus(z.id, e.target.value as SearchZone['status'])}
                  className="rounded-md border border-line bg-canvas px-2 py-1 text-[11px] font-medium text-ink outline-none cursor-pointer"
                >
                  {(Object.keys(ZONE_STATUS_LABELS) as SearchZone['status'][]).map((s) => (
                    <option key={s} value={s}>
                      {ZONE_STATUS_LABELS[s]}
                    </option>
                  ))}
                </select>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
