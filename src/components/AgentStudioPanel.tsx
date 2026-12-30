import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Code2,
  Copy,
  GitCompare,
  Loader2,
  MessageSquare,
  Plus,
  RefreshCw,
  Send,
  Settings2,
  Sparkles,
  Trash2,
  XCircle,
} from 'lucide-react';
import { apiFetch, ApiError } from '../lib/api';

interface ModelEntry {
  provider: 'gemini' | 'deepseek';
  model: string;
  label: string;
  tier: 'fast' | 'balanced' | 'reasoning';
  supportsMultimodal: boolean;
  configured: boolean;
}

interface AgentStudioPanelProps {
  caseId: string;
  caseReference: string;
  runs: any[];
  onRefresh: () => Promise<void>;
  onAcceptTask: (payload: {
    title: string;
    description?: string;
    priority: string;
    priorityReason?: string;
    supportingEvidenceIds?: string[];
    approvalLevel?: string;
    sourceAgentRunId?: string;
  }) => Promise<void>;
  onOpenEvidence?: (evidenceId: string) => void;
  onNotify: (title: string, detail?: string, tone?: 'info' | 'success' | 'warning') => void;
}

interface CopilotTurn {
  role: 'user' | 'assistant';
  text: string;
  meta?: {
    provider: string;
    model: string;
    durationMs: number;
    cited: string[];
    unknowns: string[];
    checks: string[];
    uncertaintyNote: string;
  };
}

const DEFAULT_MODELS: ModelEntry[] = [
  { provider: 'gemini', model: 'gemini-helium', label: 'Gemini Helium (Balanced)', tier: 'balanced', supportsMultimodal: true, configured: false },
  { provider: 'gemini', model: 'gemini-3.5-flash-lite', label: 'Gemini Flash Lite (Fast)', tier: 'fast', supportsMultimodal: true, configured: false },
  { provider: 'gemini', model: 'gemini-4-hydrogen', label: 'Gemini Hydrogen (Deep Synthesis)', tier: 'reasoning', supportsMultimodal: true, configured: false },
  { provider: 'deepseek', model: 'deepseek-chat', label: 'DeepSeek Chat (Adapter)', tier: 'balanced', supportsMultimodal: false, configured: false },
  { provider: 'deepseek', model: 'deepseek-reasoner', label: 'DeepSeek Reasoner (Adapter)', tier: 'reasoning', supportsMultimodal: false, configured: false },
];

function summarizeRunMetrics(run: any) {
  const list: any[] = run?.assessments || [];
  const ev = list.find((a) => a.agent_name === 'evidence_agent')?.result || {};
  const intake = list.find((a) => a.agent_name === 'intake_agent')?.result || {};
  const plan = list.find((a) => a.agent_name === 'planning_agent')?.result || {};
  return {
    contradictions: (ev.potential_contradictions || []).length,
    duplicates: (ev.potential_duplicates || []).length,
    missingFields: (intake.missing_fields || []).length,
    tasks: (plan.recommended_tasks || []).length,
    extracted: (intake.extracted_fields || []).length,
  };
}

export function AgentStudioPanel({
  caseId,
  caseReference,
  runs,
  onRefresh,
  onAcceptTask,
  onOpenEvidence,
  onNotify,
}: AgentStudioPanelProps) {
  const [catalog, setCatalog] = useState<ModelEntry[]>(DEFAULT_MODELS);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [compareMode, setCompareMode] = useState(false);
  const [compareRunId, setCompareRunId] = useState<string | null>(null);
  const [focusedAgent, setFocusedAgent] = useState<string>('all');
  const [running, setRunning] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [lastTrace, setLastTrace] = useState<any[] | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Multi-model routing configuration
  const [primaryChoice, setPrimaryChoice] = useState('default');
  const [showRouting, setShowRouting] = useState(false);
  const [intakeChoice, setIntakeChoice] = useState('gemini:gemini-3.5-flash-lite');
  const [evidenceChoice, setEvidenceChoice] = useState('gemini:gemini-helium');
  const [planningChoice, setPlanningChoice] = useState('gemini:gemini-4-hydrogen');
  const [consensusMode, setConsensusMode] = useState(false);
  const [openJsonIds, setOpenJsonIds] = useState<Record<string, boolean>>({});

  // Grounded Case Copilot state
  const [question, setQuestion] = useState('');
  const [asking, setAsking] = useState(false);
  const [copilotError, setCopilotError] = useState<string | null>(null);
  const [turns, setTurns] = useState<CopilotTurn[]>([]);

  useEffect(() => {
    apiFetch<{ modelCatalog?: ModelEntry[] }>('/health')
      .then((h) => {
        if (h.modelCatalog?.length) setCatalog(h.modelCatalog);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    setTurns([]);
    setCopilotError(null);
    setSelectedRunId(null);
    setCompareRunId(null);
    setCompareMode(false);
    setFocusedAgent('all');
    setLastTrace(null);
    setErrorMsg(null);
  }, [caseId]);

  const activeRun = (selectedRunId ? runs.find((r) => r.id === selectedRunId) : runs[0]) ?? runs[0];
  const compareRun = compareRunId ? runs.find((r) => r.id === compareRunId) : runs[1];
  const assessments: any[] = activeRun?.assessments || [];
  const visibleAssessments = focusedAgent === 'all' ? assessments : assessments.filter((a) => a.agent_name === focusedAgent);
  const reviewedCount = assessments.filter((a) => a.human_review_status && a.human_review_status !== 'pending_review').length;

  const parseChoice = (val: string): { provider: 'gemini' | 'deepseek'; model: string } | undefined => {
    if (!val || val === 'default') return undefined;
    const [p, m] = val.split(':');
    if ((p === 'gemini' || p === 'deepseek') && m) return { provider: p, model: m };
    return undefined;
  };

  const runPipeline = async (triggerType: 'manual_reassessment' | 'task_outcome') => {
    if (running) return;
    setRunning(true);
    setErrorMsg(null);
    try {
      const primary = parseChoice(primaryChoice);
      const body: Record<string, unknown> = {
        triggerType,
        consensusMode,
        ...(primary ? { provider: primary.provider, model: primary.model } : {}),
      };
      if (showRouting) {
        body.agentRouting = {
          intake: parseChoice(intakeChoice),
          evidence: parseChoice(evidenceChoice),
          planning: parseChoice(planningChoice),
        };
      }
      const res = await apiFetch<any>(`/cases/${caseId}/agent-runs`, { method: 'POST', body });
      setLastTrace(res.stepTrace || null);
      setSelectedRunId(res.runId);
      setFocusedAgent('all');
      onNotify(
        'Multi-agent run succeeded',
        `${res.provider}/${res.model} · ${(res.durationMs / 1000).toFixed(2)}s`,
        'success',
      );
      await onRefresh();
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Multi-agent reassessment failed.';
      setErrorMsg(msg);
      if (err instanceof ApiError && Array.isArray((err.details as any)?.stepTrace)) {
        setLastTrace((err.details as any).stepTrace);
      }
      onNotify('Assessment unavailable', msg, 'warning');
      await onRefresh();
    } finally {
      setRunning(false);
    }
  };

  const retryRun = async (runId: string) => {
    setRunning(true);
    setErrorMsg(null);
    try {
      const res = await apiFetch<any>(`/agent-runs/${runId}/retry`, { method: 'POST' });
      setSelectedRunId(res.runId);
      setLastTrace(res.stepTrace || null);
      onNotify('Retry succeeded', `${res.provider}/${res.model}`, 'success');
      await onRefresh();
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Retry failed.';
      setErrorMsg(msg);
      onNotify('Retry failed', msg, 'warning');
      await onRefresh();
    } finally {
      setRunning(false);
    }
  };

  const reviewAssessment = async (assessmentId: string, status: 'accepted' | 'needs_revision' | 'rejected') => {
    try {
      await apiFetch(`/agent-assessments/${assessmentId}/review`, {
        method: 'POST',
        body: { status },
      });
      onNotify('Review recorded', `Assessment marked as ${status.replace(/_/g, ' ')}.`, 'success');
      await onRefresh();
    } catch (err) {
      onNotify('Review failed', err instanceof ApiError ? err.message : 'Unable to save review.', 'warning');
    }
  };

  const copyJson = async (id: string, data: unknown) => {
    try {
      await navigator.clipboard.writeText(JSON.stringify(data, null, 2));
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1500);
    } catch {
      // ignore
    }
  };

  const askCopilot = async (promptText?: string) => {
    const q = (promptText ?? question).trim();
    if (!q || asking) return;
    setAsking(true);
    setCopilotError(null);
    const historyPayload = turns.slice(-6).map((t) => ({ role: t.role, text: t.text }));
    setTurns((prev) => [...prev, { role: 'user', text: q }]);
    if (!promptText) setQuestion('');

    try {
      const primary = parseChoice(primaryChoice);
      const res = await apiFetch<any>(`/cases/${caseId}/agent-ask`, {
        method: 'POST',
        body: {
          question: q,
          history: historyPayload,
          ...(primary ? { provider: primary.provider, model: primary.model } : {}),
        },
      });
      setTurns((prev) => [
        ...prev,
        {
          role: 'assistant',
          text: res.response.answer,
          meta: {
            provider: res.provider,
            model: res.model,
            durationMs: res.durationMs,
            cited: res.response.cited_record_ids || [],
            unknowns: res.response.explicit_unknowns || [],
            checks: res.response.suggested_next_checks || [],
            uncertaintyNote: res.response.uncertainty_note || '',
          },
        },
      ]);
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Case copilot unavailable.';
      setCopilotError(msg);
      onNotify('Copilot unavailable', msg, 'warning');
    } finally {
      setAsking(false);
    }
  };

  const anyConfigured = catalog.some((m) => m.configured);

  const graphNodes = [
    { key: 'load_context', label: 'Load Context', filter: 'all' },
    { key: 'intake_agent', label: 'Intake Agent', filter: 'intake_agent' },
    { key: 'evidence_agent', label: 'Evidence Agent', filter: 'evidence_agent' },
    ...(consensusMode || assessments.some((a) => a.agent_name === 'consensus_agent')
      ? [{ key: 'consensus_cross_check', label: 'Dual-Model Check', filter: 'consensus_agent' }]
      : []),
    { key: 'planning_agent', label: 'Planning Agent', filter: 'planning_agent' },
    { key: 'persist', label: 'Validate & Persist', filter: 'all' },
  ];

  const getNodeState = (key: string) => {
    if (running) return 'running';
    if (lastTrace) {
      if (key === 'persist') {
        return activeRun?.workflow_status === 'succeeded' ? 'succeeded' : activeRun?.workflow_status === 'failed' ? 'failed' : 'idle';
      }
      const match = lastTrace.find((s) => s.node === key);
      return match?.status || 'idle';
    }
    if (!activeRun) return 'idle';
    if (activeRun.workflow_status === 'failed') return key === 'load_context' ? 'succeeded' : 'failed';
    if (key === 'load_context' || key === 'persist') return 'succeeded';
    if (key === 'consensus_cross_check') {
      return assessments.some((a) => a.agent_name === 'consensus_agent') ? 'succeeded' : 'idle';
    }
    return assessments.some((a) => a.agent_name === key) ? 'succeeded' : 'idle';
  };

  const reviewBadgeColor = (status: string) => {
    if (status === 'accepted') return 'text-accent';
    if (status === 'rejected') return 'text-coral-crit';
    if (status === 'needs_revision') return 'text-amber-warn';
    return 'text-muted';
  };

  return (
    <div className="space-y-5 animate-panel">
      {/* Multi-Model Control Header */}
      <div className="rounded-xl border border-line bg-panel p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-ink">Multi-Model Agentic Intelligence Studio</h2>
            <p className="text-xs text-muted mt-0.5">
              {anyConfigured ? 'API key configured (live calls depend on provider quota/billing)' : 'Awaiting server API key'} · Typed state-graph with per-agent model routing and schema validation. Outputs stay advisory until human review.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Select primary AI model"
              value={primaryChoice}
              onChange={(e) => setPrimaryChoice(e.target.value)}
              className="rounded-lg border border-line bg-canvas px-2.5 py-2 text-xs font-medium text-ink outline-none cursor-pointer"
            >
              <option value="default">Server default model</option>
              {catalog.map((m) => (
                <option key={`${m.provider}:${m.model}`} value={`${m.provider}:${m.model}`}>
                  {m.label} {m.configured ? '· Ready' : '· Unconfigured'}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => setShowRouting((v) => !v)}
              className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border rounded-lg cursor-pointer ${
                showRouting ? 'border-accent bg-accent-soft text-accent' : 'border-line text-ink hover:bg-subtle'
              }`}
            >
              <Settings2 className="h-3.5 w-3.5" />
              <span>Route Agents</span>
            </button>
            <button
              type="button"
              disabled={running}
              onClick={() => runPipeline('manual_reassessment')}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-accent hover:bg-accent-hover disabled:opacity-60 rounded-lg cursor-pointer"
            >
              {running ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
              <span>{running ? 'Running...' : 'Run reassessment'}</span>
            </button>
            <button
              type="button"
              disabled={running}
              onClick={() => runPipeline('task_outcome')}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border border-line rounded-lg text-ink hover:bg-subtle cursor-pointer"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>Planning only</span>
            </button>
          </div>
        </div>

        {/* Per-Agent Routing Matrix */}
        {showRouting && (
          <div className="rounded-lg border border-line bg-subtle/40 p-4 space-y-3 animate-panel">
            <div className="grid gap-3 sm:grid-cols-3 text-xs">
              <label className="space-y-1">
                <span className="font-medium text-ink">Intake Agent (structuring)</span>
                <select value={intakeChoice} onChange={(e) => setIntakeChoice(e.target.value)} className="w-full rounded border border-line bg-panel px-2.5 py-1.5 text-xs text-ink outline-none">
                  {catalog.map((m) => (
                    <option key={m.model} value={`${m.provider}:${m.model}`}>{m.label}</option>
                  ))}
                </select>
              </label>
              <label className="space-y-1">
                <span className="font-medium text-ink">Evidence Agent (conflicts)</span>
                <select value={evidenceChoice} onChange={(e) => setEvidenceChoice(e.target.value)} className="w-full rounded border border-line bg-panel px-2.5 py-1.5 text-xs text-ink outline-none">
                  {catalog.map((m) => (
                    <option key={m.model} value={`${m.provider}:${m.model}`}>{m.label}</option>
                  ))}
                </select>
              </label>
              <label className="space-y-1">
                <span className="font-medium text-ink">Planning Agent (tasks)</span>
                <select value={planningChoice} onChange={(e) => setPlanningChoice(e.target.value)} className="w-full rounded border border-line bg-panel px-2.5 py-1.5 text-xs text-ink outline-none">
                  {catalog.map((m) => (
                    <option key={m.model} value={`${m.provider}:${m.model}`}>{m.label}</option>
                  ))}
                </select>
              </label>
            </div>
            <label className="flex items-center gap-2 text-xs text-ink cursor-pointer">
              <input type="checkbox" checked={consensusMode} onChange={(e) => setConsensusMode(e.target.checked)} className="accent-[#287C78]" />
              <GitCompare className="h-3.5 w-3.5 text-accent" />
              <span>Enable dual-model consensus cross-check (runs independent second-opinion model on Evidence stage)</span>
            </label>
          </div>
        )}

        {/* Interactive State-Graph Node Filter */}
        <div className="flex items-center gap-1.5 overflow-x-auto pt-3 border-t border-line">
          {graphNodes.map((node, idx) => {
            const state = getNodeState(node.key);
            const traceEntry = lastTrace?.find((s) => s.node === node.key);
            const isSelected = focusedAgent === node.filter && node.filter !== 'all';
            return (
              <div key={node.key} className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setFocusedAgent((prev) => (prev === node.filter ? 'all' : node.filter))}
                  className={`rounded-lg border px-3 py-1.5 text-[11px] font-medium whitespace-nowrap text-start transition-colors cursor-pointer ${
                    isSelected
                      ? 'border-accent ring-1 ring-accent bg-accent-soft text-accent'
                      : state === 'succeeded'
                        ? 'border-accent/40 bg-accent-soft/50 text-accent hover:bg-accent-soft'
                        : state === 'failed'
                          ? 'border-coral-crit/50 bg-subtle/50 text-coral-crit'
                          : state === 'running'
                            ? 'border-amber-warn/60 bg-subtle/60 text-amber-warn'
                            : 'border-line bg-canvas text-muted hover:text-ink'
                  }`}
                >
                  <div>{node.label}</div>
                  {traceEntry ? (
                    <div className="font-mono text-[10px] opacity-80 tabular-nums">
                      {traceEntry.model} · {traceEntry.durationMs}ms
                    </div>
                  ) : null}
                </button>
                {idx < graphNodes.length - 1 ? <ArrowRight className="h-3 w-3 text-muted shrink-0" /> : null}
              </div>
            );
          })}
        </div>

        {errorMsg && (
          <div className="rounded-lg border border-coral-crit/40 bg-subtle/40 p-3.5 flex items-start gap-2 text-xs text-coral-crit">
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>{errorMsg} Manual case review remains fully available.</span>
          </div>
        )}
      </div>

      {/* Run History & Compare Toggle */}
      {runs.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2 overflow-x-auto">
            <span className="text-muted font-medium shrink-0">Runs:</span>
            {runs.slice(0, 8).map((r) => {
              const selected = r.id === activeRun?.id;
              return (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => {
                    setSelectedRunId(r.id);
                    setFocusedAgent('all');
                  }}
                  className={`px-2.5 py-1.5 rounded-md border font-mono whitespace-nowrap shrink-0 cursor-pointer ${
                    selected ? 'border-accent bg-accent-soft text-accent' : 'border-line bg-panel text-muted hover:text-ink'
                  }`}
                >
                  {r.id.slice(0, 6)} · {r.provider} · {r.workflow_status}
                </button>
              );
            })}
          </div>
          <div className="flex items-center gap-2">
            {runs.length >= 2 && (
              <button
                type="button"
                onClick={() => setCompareMode((v) => !v)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border font-medium cursor-pointer ${
                  compareMode ? 'border-accent bg-accent-soft text-accent' : 'border-line bg-panel text-ink hover:bg-subtle'
                }`}
              >
                <GitCompare className="h-3.5 w-3.5" />
                <span>{compareMode ? 'Close compare' : 'Compare runs'}</span>
              </button>
            )}
            {activeRun?.workflow_status === 'failed' && (
              <button
                type="button"
                disabled={running}
                onClick={() => retryRun(activeRun.id)}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md border border-line bg-panel text-ink hover:bg-subtle font-medium cursor-pointer"
              >
                <RefreshCw className="h-3 w-3" />
                <span>Retry failed run</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Side-by-Side Run Comparison Matrix */}
      {compareMode && activeRun && compareRun && (
        <div className="rounded-xl border border-line bg-panel overflow-x-auto animate-panel">
          <div className="px-5 py-3 border-b border-line flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-ink">Run Comparison</span>
            <select
              value={compareRun.id}
              onChange={(e) => setCompareRunId(e.target.value)}
              className="rounded border border-line bg-canvas px-2 py-1 font-mono text-xs text-ink outline-none"
            >
              {runs
                .filter((r) => r.id !== activeRun.id)
                .map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.id.slice(0, 6)} · {r.provider}/{r.model} · {r.workflow_status}
                  </option>
                ))}
            </select>
          </div>
          {(() => {
            const a = summarizeRunMetrics(activeRun);
            const b = summarizeRunMetrics(compareRun);
            const rows = [
              ['Provider / Model', `${activeRun.provider}/${activeRun.model}`, `${compareRun.provider}/${compareRun.model}`],
              ['Status', activeRun.workflow_status, compareRun.workflow_status],
              ['Duration', activeRun.duration_ms ? `${(activeRun.duration_ms / 1000).toFixed(2)}s` : '—', compareRun.duration_ms ? `${(compareRun.duration_ms / 1000).toFixed(2)}s` : '—'],
              ['Extracted fields', String(a.extracted), String(b.extracted)],
              ['Missing fields flagged', String(a.missingFields), String(b.missingFields)],
              ['Potential contradictions', String(a.contradictions), String(b.contradictions)],
              ['Potential duplicates', String(a.duplicates), String(b.duplicates)],
              ['Recommended tasks', String(a.tasks), String(b.tasks)],
            ];
            return (
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="border-b border-line bg-subtle/40 text-muted">
                    <th className="py-2.5 px-4 text-start font-medium">Metric</th>
                    <th className="py-2.5 px-4 text-start font-mono font-medium">Run {activeRun.id.slice(0, 6)}</th>
                    <th className="py-2.5 px-4 text-start font-mono font-medium">Run {compareRun.id.slice(0, 6)}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {rows.map(([label, v1, v2]) => (
                    <tr key={label}>
                      <td className="py-2 px-4 text-muted">{label}</td>
                      <td className="py-2 px-4 font-mono tabular-nums text-ink">{v1}</td>
                      <td className={`py-2 px-4 font-mono tabular-nums ${v1 !== v2 ? 'text-accent font-semibold' : 'text-ink'}`}>{v2}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            );
          })()}
        </div>
      )}

      {/* Selected Run Assessment Cards */}
      {activeRun && (
        <div className="rounded-xl border border-line bg-panel p-5 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-line text-xs">
            <span className="font-mono text-muted">
              Run {activeRun.id.slice(0, 8)} · {activeRun.provider}/{activeRun.model} · {activeRun.trigger_type} · {new Date(activeRun.started_at).toLocaleString()}
            </span>
            <div className="flex items-center gap-3">
              {assessments.length > 0 && (
                <span className="font-mono tabular-nums text-muted">
                  Reviewed {reviewedCount}/{assessments.length}
                </span>
              )}
              <span className={`font-semibold capitalize ${activeRun.workflow_status === 'succeeded' ? 'text-accent' : 'text-coral-crit'}`}>
                {activeRun.workflow_status}
                {activeRun.duration_ms ? ` · ${(activeRun.duration_ms / 1000).toFixed(2)}s` : ''}
              </span>
            </div>
          </div>

          {focusedAgent !== 'all' && (
            <div className="flex items-center justify-between text-xs text-muted">
              <span>Showing filtered node: <strong className="text-ink capitalize">{focusedAgent.replace(/_/g, ' ')}</strong></span>
              <button type="button" onClick={() => setFocusedAgent('all')} className="text-accent hover:underline cursor-pointer">
                Show all agents
              </button>
            </div>
          )}

          {activeRun.workflow_status === 'failed' ? (
            <div className="space-y-1">
              <div className="text-sm font-medium text-coral-crit">{activeRun.error_summary || 'Run failed.'}</div>
              {activeRun.error_code && <div className="text-xs font-mono text-muted">Code: {activeRun.error_code}</div>}
            </div>
          ) : (
            <div className="space-y-5">
              {visibleAssessments.map((a) => {
                const res = a.result || {};
                const jsonOpen = Boolean(openJsonIds[a.id]);
                return (
                  <div key={a.id} className="rounded-lg border border-line bg-canvas/50 p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-line">
                      <div>
                        <h3 className="text-sm font-semibold text-ink capitalize">
                          {a.agent_name.replace(/_/g, ' ')}
                        </h3>
                        <span className={`text-[11px] font-medium capitalize ${reviewBadgeColor(a.human_review_status)}`}>
                          Human review: {String(a.human_review_status || 'pending_review').replace(/_/g, ' ')}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button type="button" onClick={() => reviewAssessment(a.id, 'accepted')} className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded border border-line bg-panel hover:bg-subtle text-accent cursor-pointer">
                          <CheckCircle2 className="h-3 w-3" /> Accept
                        </button>
                        <button type="button" onClick={() => reviewAssessment(a.id, 'needs_revision')} className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded border border-line bg-panel hover:bg-subtle text-amber-warn cursor-pointer">
                          <AlertTriangle className="h-3 w-3" /> Flag
                        </button>
                        <button type="button" onClick={() => reviewAssessment(a.id, 'rejected')} className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded border border-line bg-panel hover:bg-subtle text-coral-crit cursor-pointer">
                          <XCircle className="h-3 w-3" /> Reject
                        </button>
                        <button type="button" onClick={() => setOpenJsonIds((p) => ({ ...p, [a.id]: !p[a.id] }))} className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-mono rounded border border-line bg-panel hover:bg-subtle text-muted cursor-pointer">
                          {jsonOpen ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
                          <Code2 className="h-3 w-3" /> JSON
                        </button>
                      </div>
                    </div>

                    {res.summary && <p className="text-sm text-ink leading-relaxed">{res.summary}</p>}

                    {/* Intake details as crisp table */}
                    {a.agent_name === 'intake_agent' && (
                      <div className="space-y-3 text-xs">
                        {(res.extracted_fields || []).length > 0 && (
                          <div className="overflow-x-auto rounded border border-line bg-panel">
                            <table className="w-full text-xs border-collapse">
                              <thead>
                                <tr className="border-b border-line bg-subtle/40 text-muted">
                                  <th className="py-2 px-3 text-start font-medium">Field</th>
                                  <th className="py-2 px-3 text-start font-medium">Extracted Value</th>
                                  <th className="py-2 px-3 text-start font-medium">Source Ref</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-line">
                                {res.extracted_fields.map((f: any, idx: number) => (
                                  <tr key={idx}>
                                    <td className="py-2 px-3 font-medium text-ink">{f.field_name}</td>
                                    <td className="py-2 px-3 text-ink">{f.value}</td>
                                    <td className="py-2 px-3 font-mono text-muted">{f.source_reference}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                        {(res.missing_fields || []).length > 0 && (
                          <div>
                            <div className="font-semibold text-amber-warn">Explicitly missing fields</div>
                            <ul className="list-disc ps-4 text-muted mt-1 space-y-0.5">
                              {res.missing_fields.map((m: string) => <li key={m}>{m}</li>)}
                            </ul>
                          </div>
                        )}
                        {(res.ambiguities || []).length > 0 && (
                          <div>
                            <div className="font-semibold text-ink">Ambiguities requiring clarification</div>
                            <ul className="list-disc ps-4 text-muted mt-1 space-y-0.5">
                              {res.ambiguities.map((m: string) => <li key={m}>{m}</li>)}
                            </ul>
                          </div>
                        )}
                      </div>
                    )}

                    {/* Evidence details */}
                    {a.agent_name === 'evidence_agent' && (
                      <div className="space-y-2.5 text-xs">
                        {[...(res.potential_contradictions || []), ...(res.potential_duplicates || []), ...(res.missing_information || [])].map((iss: any, i: number) => (
                          <div key={i} className="rounded border border-line bg-panel p-3 space-y-1">
                            <div className={`font-semibold capitalize ${iss.issue_type.includes('contradiction') || iss.issue_type.includes('conflict') ? 'text-coral-crit' : 'text-amber-warn'}`}>
                              {iss.issue_type.replace(/_/g, ' ')}
                            </div>
                            <div className="text-ink">{iss.explanation}</div>
                            {(iss.related_record_ids || []).length > 0 && (
                              <div className="flex flex-wrap gap-1.5 pt-0.5">
                                {iss.related_record_ids.map((rid: string) => (
                                  <button
                                    key={rid}
                                    type="button"
                                    onClick={() => onOpenEvidence?.(rid)}
                                    className="font-mono text-[11px] text-accent hover:underline cursor-pointer"
                                  >
                                    {rid}
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>
                        ))}
                        {(res.verification_questions || []).length > 0 && (
                          <div>
                            <div className="font-semibold text-ink">Verification questions for responder</div>
                            <ul className="list-disc ps-4 text-muted mt-1 space-y-0.5">
                              {res.verification_questions.map((q: string) => <li key={q}>{q}</li>)}
                            </ul>
                          </div>
                        )}
                      </div>
                    )}

                    {/* Dual-model consensus details */}
                    {a.agent_name === 'consensus_agent' && (
                      <div className="rounded border border-accent/40 bg-accent-soft/40 p-3 text-xs space-y-1.5">
                        <div className="font-semibold text-accent">
                          Second-opinion check: {res.secondaryProvider}/{res.secondaryModel}
                        </div>
                        <p className="text-ink">{res.agreementNote}</p>
                        <div className="font-mono text-muted tabular-nums">
                          Contradictions: {res.primaryContradictions} vs {res.secondaryContradictions} · Duplicates: {res.primaryDuplicates} vs {res.secondaryDuplicates}
                        </div>
                      </div>
                    )}

                    {/* Attachment inspection */}
                    {a.agent_name === 'attachment_agent' && (
                      <div className="space-y-2 text-xs">
                        <div className="font-mono text-muted">File: {res.filename}</div>
                        {(res.observed_details || []).length > 0 && (
                          <ul className="list-disc ps-4 text-muted space-y-0.5">
                            {res.observed_details.map((d: string) => <li key={d}>{d}</li>)}
                          </ul>
                        )}
                        {(res.uncertainties || []).length > 0 && (
                          <div className="text-amber-warn">Uncertainties: {res.uncertainties.join(' · ')}</div>
                        )}
                      </div>
                    )}

                    {/* Planning details */}
                    {a.agent_name === 'planning_agent' && (
                      <div className="space-y-3 text-xs">
                        <div className="divide-y divide-line border border-line rounded-lg overflow-hidden bg-panel">
                          {(res.recommended_tasks || []).map((pt: any, i: number) => (
                            <div key={i} className="p-3 flex flex-wrap items-center justify-between gap-3">
                              <div className="min-w-0 flex-1">
                                <div className="font-semibold text-ink">{pt.title}</div>
                                <div className="text-muted mt-0.5">
                                  {pt.priority} priority · Approval: {pt.approval_level} · Role: {pt.required_role} · {pt.priority_reason}
                                </div>
                              </div>
                              <button
                                type="button"
                                onClick={() =>
                                  onAcceptTask({
                                    title: pt.title,
                                    description: pt.description,
                                    priority: pt.priority,
                                    priorityReason: pt.priority_reason,
                                    supportingEvidenceIds: pt.supporting_evidence_ids || [],
                                    approvalLevel: pt.approval_level,
                                    sourceAgentRunId: activeRun.id,
                                  })
                                }
                                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium border border-line rounded-md bg-canvas text-ink hover:bg-subtle cursor-pointer"
                              >
                                <Plus className="h-3 w-3" />
                                <span>Accept task</span>
                              </button>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {(res.limitations || []).length > 0 && (
                      <div className="text-[11px] text-muted pt-1 border-t border-line/60">
                        Limitations: {res.limitations.join(' · ')}
                      </div>
                    )}

                    {jsonOpen && (
                      <div className="relative">
                        <button
                          type="button"
                          onClick={() => copyJson(a.id, res)}
                          className="absolute top-2 end-2 inline-flex items-center gap-1 px-2 py-1 rounded bg-white/10 hover:bg-white/20 text-[10px] font-mono text-white cursor-pointer"
                        >
                          {copiedId === a.id ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                          <span>{copiedId === a.id ? 'Copied' : 'Copy'}</span>
                        </button>
                        <pre className="rounded bg-navy text-[#E5F1F0] p-3 text-[11px] font-mono overflow-x-auto max-h-64">
                          {JSON.stringify(res, null, 2)}
                        </pre>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Grounded Case Copilot */}
      <div className="rounded-xl border border-line bg-panel p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <MessageSquare className="h-4 w-4 text-accent" />
            <h3 className="text-sm font-semibold text-ink">Grounded Case Copilot ({caseReference})</h3>
          </div>
          <div className="flex items-center gap-3 text-[11px] text-muted">
            <span>Scoped to minimized case records</span>
            {turns.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setTurns([]);
                  setCopilotError(null);
                }}
                className="inline-flex items-center gap-1 text-muted hover:text-ink cursor-pointer"
              >
                <Trash2 className="h-3 w-3" />
                <span>Clear</span>
              </button>
            )}
          </div>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {[
            'What contradictions or timestamp conflicts remain?',
            'List explicit unknowns we should verify next.',
            'Which referral checks should require supervisor sign-off?',
          ].map((preset) => (
            <button
              key={preset}
              type="button"
              disabled={asking}
              onClick={() => askCopilot(preset)}
              className="px-2.5 py-1.5 text-[11px] rounded-md border border-line bg-canvas text-ink hover:bg-subtle cursor-pointer"
            >
              {preset}
            </button>
          ))}
        </div>

        {turns.length > 0 && (
          <div className="space-y-3 max-h-80 overflow-y-auto pe-1">
            {turns.map((turn, idx) => (
              <div
                key={idx}
                className={`rounded-lg p-3.5 text-xs space-y-1.5 ${
                  turn.role === 'user'
                    ? 'bg-accent-soft/60 text-ink ms-8'
                    : 'border border-line bg-canvas text-ink me-8'
                }`}
              >
                <div className="font-semibold text-muted">
                  {turn.role === 'user' ? 'Responder' : `Copilot · ${turn.meta?.provider}/${turn.meta?.model}`}
                </div>
                <p className="leading-relaxed whitespace-pre-wrap">{turn.text}</p>
                {turn.meta && (
                  <div className="space-y-1 pt-2 border-t border-line text-[11px] text-muted">
                    {turn.meta.cited.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span>Cited refs:</span>
                        {turn.meta.cited.map((cid) => (
                          <button
                            key={cid}
                            type="button"
                            onClick={() => onOpenEvidence?.(cid)}
                            className="font-mono text-accent hover:underline cursor-pointer"
                          >
                            {cid}
                          </button>
                        ))}
                      </div>
                    )}
                    {turn.meta.unknowns.length > 0 && (
                      <div>Unknowns: {turn.meta.unknowns.join(' · ')}</div>
                    )}
                    <div className="italic">{turn.meta.uncertaintyNote}</div>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}

        {copilotError && (
          <div className="text-xs text-coral-crit rounded border border-coral-crit/30 bg-subtle/40 p-2.5">
            {copilotError}
          </div>
        )}

        <form
          onSubmit={(e) => {
            e.preventDefault();
            askCopilot();
          }}
          className="flex gap-2"
        >
          <input
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder="Ask a grounded question about this case's evidence or unknowns..."
            className="flex-1 rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none"
          />
          <button
            type="submit"
            disabled={asking || question.trim().length < 3}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-accent hover:bg-accent-hover disabled:opacity-60 rounded-lg cursor-pointer"
          >
            {asking ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
            <span>Ask</span>
          </button>
        </form>
      </div>
    </div>
  );
}
