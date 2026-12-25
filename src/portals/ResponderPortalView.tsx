import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowUpRight,
  Building2,
  CheckCircle2,
  CheckSquare,
  Clock,
  Download,
  Edit3,
  FileText,
  FolderOpen,
  ImagePlus,
  Inbox,
  Layers,
  Loader2,
  Lock,
  MapPin,
  MessageCircle,
  PanelLeftClose,
  PanelLeftOpen,
  Phone,
  Plus,
  Printer,
  RefreshCw,
  Search,
  SearchCheck,
  Share2,
  ShieldCheck,
  Sparkles,
  Upload,
} from 'lucide-react';
import { apiFetch, ApiError, downloadPrivateAttachment, getAuthToken } from '../lib/api';
import { preparePhotoForSearch } from '../lib/imageUtils';
import { EvidenceMap, type MapEvidenceItem } from '../components/EvidenceMap';
import { AgentStudioPanel } from '../components/AgentStudioPanel';
import { DuplicateCheckModal } from '../components/DuplicateCheckPanel';
import { CaseOperationsPanel } from '../components/CaseOperationsPanel';
import { CaseClosureModal } from '../components/CaseClosureModal';
import { CaseAnnouncementsPanel } from '../components/CaseAnnouncementsPanel';
import { CategoryIcon } from '../components/CategoryIcon';
import { getCategoryDetailRows, getCategoryMeta, normalizeCategory } from '../lib/categories';

const PosterGeneratorModal = lazy(() =>
  import('../components/PosterGeneratorModal').then((m) => ({ default: m.PosterGeneratorModal })),
);
import {
  ActivityDensityBars,
  EmptyState,
  RadialGaugeRing,
  SegmentedBreakdown,
  SlideDrawer,
  WorkflowPipelineBar,
} from '../components/InteractivePrimitives';

interface UserInfo {
  id: string;
  fullName: string;
  role: string;
}

type SectionTarget = 'cases' | 'intake' | 'referrals' | 'tasks' | 'approvals' | 'institutions' | 'agents' | 'audit';

interface ResponderPortalViewProps {
  user: UserInfo | null;
  realtimeTick: number;
  selectedCaseId: string | null;
  onSelectCaseId: (id: string) => void;
  onNavigateSection?: (section: SectionTarget) => void;
  onOpenAuth: () => void;
  onNotify: (title: string, detail?: string, tone?: 'info' | 'success' | 'warning') => void;
}

type CaseTab = 'overview' | 'evidence' | 'assessments' | 'tasks' | 'referrals' | 'approvals' | 'timeline' | 'map';

const CASE_STATUS_ORDER = ['submitted', 'under_review', 'active', 'awaiting_information', 'resolved', 'closed'] as const;

const COMMON_UNKNOWNS = [
  'Exact time last seen',
  'Clothing description unconfirmed',
  'Travel destination unknown',
  'Phone status unknown',
  'Accompaniment unknown',
] as const;

function CaseSubjectPhoto({
  caseId,
  hasPhoto,
  photoVersion,
  alt,
  className = 'w-16 h-16 sm:w-20 sm:h-20 rounded-xl object-cover border border-line bg-subtle shrink-0',
}: {
  caseId: string;
  hasPhoto: boolean;
  photoVersion: number;
  alt: string;
  className?: string;
}) {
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

    fetch(`/api/v1/cases/${encodeURIComponent(caseId)}/photo?v=${photoVersion}`, { headers })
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
  }, [caseId, hasPhoto, photoVersion]);

  if (!hasPhoto || !src) {
    const fallbackSize = className.replace(/\bobject-\S+/g, '').trim();
    return (
      <div
        className={`${fallbackSize} border-dashed bg-subtle flex flex-col items-center justify-center text-muted shrink-0`}
        title="No subject photo attached"
      >
        <ImagePlus className="h-5 w-5 opacity-60" />
        <span className="text-[10px] mt-0.5">No photo</span>
      </div>
    );
  }

  return <img src={src} alt={alt} className={className} />;
}

function SightingAuthPhoto({
  sightingId,
  alt,
  className = 'w-full h-64 rounded-xl object-contain border border-line bg-subtle',
}: {
  sightingId: string;
  alt: string;
  className?: string;
}) {
  const [src, setSrc] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    let objectUrl: string | null = null;
    const token = getAuthToken();
    const headers: Record<string, string> = {};
    if (token) headers.Authorization = `Bearer ${token}`;

    fetch(`/api/v1/sightings/${encodeURIComponent(sightingId)}/photo`, { headers })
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
  }, [sightingId]);

  if (!src) {
    return (
      <div className="w-full h-64 rounded-xl border border-dashed border-line bg-subtle flex items-center justify-center text-xs text-muted">
        <Loader2 className="h-4 w-4 animate-spin me-2" /> Loading sighting photo...
      </div>
    );
  }

  return <img src={src} alt={alt} className={className} />;
}

export function ResponderPortalView({
  user,
  realtimeTick,
  selectedCaseId,
  onSelectCaseId,
  onNavigateSection,
  onOpenAuth,
  onNotify,
}: ResponderPortalViewProps) {
  const authorized = user?.role === 'responder' || user?.role === 'supervisor' || user?.role === 'admin';

  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [sidebarMode, setSidebarMode] = useState<'cases' | 'intake'>('cases');
  const [layoutMode, setLayoutMode] = useState<'split' | 'focus' | 'map'>('split');
  const [summary, setSummary] = useState<any | null>(null);
  const [cases, setCases] = useState<any[]>([]);
  const [reports, setReports] = useState<any[]>([]);
  const [search, setSearch] = useState('');
  const [caseStatusFilter, setCaseStatusFilter] = useState('all');
  const [activeTab, setActiveTab] = useState<CaseTab>('overview');

  // Selected case detail collections
  const [evidence, setEvidence] = useState<any[]>([]);
  const [tasks, setTasks] = useState<any[]>([]);
  const [referrals, setReferrals] = useState<any[]>([]);
  const [approvals, setApprovals] = useState<any[]>([]);
  const [agentRuns, setAgentRuns] = useState<any[]>([]);
  const [timeline, setTimeline] = useState<any[]>([]);
  const [sightings, setSightings] = useState<any[]>([]);
  const [orgs, setOrgs] = useState<any[]>([]);

  // Drawers & Modals
  const [inspectedEv, setInspectedEv] = useState<any | null>(null);
  const [inspectedTask, setInspectedTask] = useState<any | null>(null);
  const [editCaseOpen, setEditCaseOpen] = useState(false);
  const [editDesc, setEditDesc] = useState('');
  const [editLocation, setEditLocation] = useState('');
  const [editLocLabel, setEditLocLabel] = useState('reported');
  const [editUncertainty, setEditUncertainty] = useState('high');
  const [posterOpen, setPosterOpen] = useState(false);
  const [dupCheckOpen, setDupCheckOpen] = useState(false);
  const [lifecycleModal, setLifecycleModal] = useState<'resolve' | 'close' | 'reopen' | null>(null);

  // Evidence controls
  const [showAddEv, setShowAddEv] = useState(false);
  const [evTitle, setEvTitle] = useState('');
  const [evSource, setEvSource] = useState('');
  const [evType, setEvType] = useState('witness_statement');
  const [evLocLabel, setEvLocLabel] = useState('reported');
  const [evDesc, setEvDesc] = useState('');
  const [evFile, setEvFile] = useState<File | null>(null);
  const [evPreviewUrl, setEvPreviewUrl] = useState<string | null>(null);
  const [evCoords, setEvCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [evSearch, setEvSearch] = useState('');
  const [evStatusFilter, setEvStatusFilter] = useState('all');
  const [selectedEvIds, setSelectedEvIds] = useState<string[]>([]);
  const [dragOverUpload, setDragOverUpload] = useState(false);

  // Task controls
  const [taskTitle, setTaskTitle] = useState('');
  const [taskPriority, setTaskPriority] = useState('normal');
  const [taskFilterPriority, setTaskFilterPriority] = useState('all');
  const [dragTaskId, setDragTaskId] = useState<string | null>(null);
  const [dragOverCol, setDragOverCol] = useState<string | null>(null);

  // Timeline filter
  const [timelineFilter, setTimelineFilter] = useState('all');

  // Referral form
  const [refOrgId, setRefOrgId] = useState('');
  const [refCategory, setRefCategory] = useState('Hospital Triage');
  const [refLocation, setRefLocation] = useState('');
  const [refDesc, setRefDesc] = useState('');

  // Approval request form
  const [appAction, setAppAction] = useState('');
  const [appType, setAppType] = useState('public_advisory');
  const [appReason, setAppReason] = useState('');

  // Attachment AI inspection & new case form
  const [analyzingAttId, setAnalyzingAttId] = useState<string | null>(null);
  const [attAnalysis, setAttAnalysis] = useState<Record<string, any>>({});
  const [showNewCase, setShowNewCase] = useState(false);
  const [newCaseName, setNewCaseName] = useState('');
  const [newCaseAge, setNewCaseAge] = useState('');
  const [newCaseLoc, setNewCaseLoc] = useState('');
  const [newCaseLocLabel, setNewCaseLocLabel] = useState('reported');
  const [newCaseDesc, setNewCaseDesc] = useState('');
  const [newCaseUnknowns, setNewCaseUnknowns] = useState<string[]>([]);
  const [refreshing, setRefreshing] = useState(false);
  const [photoUploading, setPhotoUploading] = useState(false);
  const [photoVersion, setPhotoVersion] = useState(0);
  const [compareSighting, setCompareSighting] = useState<any | null>(null);

  useEffect(() => {
    if (!evFile || !evFile.type.startsWith('image/')) {
      setEvPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(evFile);
    setEvPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [evFile]);

  const loadWorkspaceLists = useCallback(async () => {
    if (!authorized) return;
    setRefreshing(true);
    try {
      const [sum, caseRows, rptRows, orgRows] = await Promise.all([
        apiFetch<any>('/dashboard/summary'),
        apiFetch<any[]>(`/cases?search=${encodeURIComponent(search)}`),
        apiFetch<any[]>('/reports'),
        apiFetch<any[]>('/admin/organizations'),
      ]);
      setSummary(sum);
      setCases(caseRows);
      setReports(rptRows);
      setOrgs(orgRows);
      const verified = orgRows.filter((o) => o.verification_status === 'verified');
      if (!refOrgId && verified.length) setRefOrgId(verified[0].id);
      if (!selectedCaseId && caseRows.length) {
        onSelectCaseId(caseRows[0].id);
      }
      if (caseRows.length === 0 && rptRows.some((r) => !r.linked_case_id)) {
        setSidebarMode('intake');
      }
    } catch (err) {
      onNotify('Load failed', err instanceof ApiError ? err.message : 'Unable to fetch responder data.', 'warning');
    } finally {
      setRefreshing(false);
    }
  }, [authorized, search, selectedCaseId, onSelectCaseId, onNotify, refOrgId]);

  const loadCaseDetails = useCallback(async () => {
    if (!authorized || !selectedCaseId) return;
    try {
      const [evRows, taskRows, refRows, appRows, runRows, tlRows, sightingRows] = await Promise.all([
        apiFetch<any[]>(`/cases/${selectedCaseId}/evidence`),
        apiFetch<any[]>(`/tasks?caseId=${selectedCaseId}`),
        apiFetch<any[]>(`/referrals?caseId=${selectedCaseId}`),
        apiFetch<any[]>(`/approvals?caseId=${selectedCaseId}`),
        apiFetch<any[]>(`/cases/${selectedCaseId}/agent-runs`),
        apiFetch<any[]>(`/cases/${selectedCaseId}/timeline`),
        apiFetch<any[]>(`/cases/${selectedCaseId}/sightings`),
      ]);
      setEvidence(evRows);
      setTasks(taskRows);
      setReferrals(refRows);
      setApprovals(appRows);
      setAgentRuns(runRows);
      setTimeline(tlRows);
      setSightings(sightingRows);
      setSelectedEvIds([]);
    } catch {
      // ignore if case not accessible
    }
  }, [authorized, selectedCaseId]);

  useEffect(() => {
    loadWorkspaceLists();
  }, [loadWorkspaceLists, user?.id, realtimeTick]);

  useEffect(() => {
    loadCaseDetails();
  }, [loadCaseDetails, user?.id, realtimeTick]);

  const filteredCases = useMemo(
    () =>
      cases.filter((c) => caseStatusFilter === 'all' || c.status === caseStatusFilter),
    [cases, caseStatusFilter],
  );

  const filteredEvidence = useMemo(() => {
    const q = evSearch.trim().toLowerCase();
    return evidence.filter((item) => {
      const statusOk = evStatusFilter === 'all' || item.verification_status === evStatusFilter;
      const queryOk =
        !q ||
        item.title.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q) ||
        item.source_label.toLowerCase().includes(q);
      return statusOk && queryOk;
    });
  }, [evidence, evSearch, evStatusFilter]);

  const filteredTasks = useMemo(
    () => tasks.filter((t) => taskFilterPriority === 'all' || t.priority === taskFilterPriority),
    [tasks, taskFilterPriority],
  );

  const timelineTypes = useMemo(
    () => Array.from(new Set(timeline.map((e) => e.event_type))),
    [timeline],
  );

  const filteredTimeline = useMemo(
    () => timeline.filter((e) => timelineFilter === 'all' || e.event_type === timelineFilter),
    [timeline, timelineFilter],
  );

  if (!authorized) {
    return (
      <div className="max-w-xl mx-auto rounded-xl border border-line bg-panel p-8 text-center space-y-4 animate-panel">
        <Lock className="h-7 w-7 text-muted mx-auto" />
        <h2 className="text-lg font-semibold text-ink">Authorized responder session required</h2>
        <p className="text-sm text-muted leading-relaxed">
          Case intelligence workspaces, evidence records, and multi-agent assessments are restricted to authorized responders, supervisors, and administrators.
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

  const activeCase = cases.find((c) => c.id === selectedCaseId) ?? cases[0];

  const openEditCase = () => {
    if (!activeCase) return;
    setEditDesc(activeCase.description || '');
    setEditLocation(activeCase.last_known_location_text || '');
    setEditLocLabel(activeCase.location_label || 'reported');
    setEditUncertainty(activeCase.uncertainty_level || 'high');
    setEditCaseOpen(true);
  };

  const saveCaseEdits = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeCase) return;
    try {
      await apiFetch(`/cases/${activeCase.id}`, {
        method: 'PATCH',
        body: {
          description: editDesc.trim(),
          lastKnownLocationText: editLocation.trim(),
          locationLabel: editLocLabel,
          uncertaintyLevel: editUncertainty,
          expectedVersion: activeCase.version,
        },
      });
      setEditCaseOpen(false);
      onNotify('Case details saved', activeCase.case_reference, 'success');
      await loadWorkspaceLists();
      await loadCaseDetails();
    } catch (err) {
      onNotify('Update failed', err instanceof ApiError ? err.message : 'Unable to save edits.', 'warning');
    }
  };

  const exportCaseBrief = () => {
    if (!activeCase) return;
    const lines = [
      `# KHOJ Case Brief — ${activeCase.case_reference}`,
      `Subject: ${activeCase.person_name}`,
      `Status: ${activeCase.status} | Uncertainty: ${activeCase.uncertainty_level} | Age: ${activeCase.approximate_age}`,
      `Last-known area: ${activeCase.last_known_location_text} (${activeCase.location_label})`,
      `Exported: ${new Date().toISOString()}`,
      '',
      '## Narrative',
      activeCase.description,
      '',
      '## Explicit Unknowns',
      ...((activeCase.unknowns || []).length ? activeCase.unknowns.map((u: string) => `- ${u}`) : ['- None logged']),
      '',
      `## Evidence (${evidence.length})`,
      ...evidence.map((e) => `- [${e.verification_status}] ${e.title} (${e.source_label}): ${e.description}`),
      '',
      `## Verification Tasks (${tasks.length})`,
      ...tasks.map((t) => `- [${t.status} | ${t.priority}] ${t.title} — ${t.priority_reason || ''}`),
      '',
      `## Referrals (${referrals.length})`,
      ...referrals.map((r) => `- [${r.status}] ${r.organization_name}: ${r.description}`),
    ].join('\n');
    const blob = new Blob([lines], { type: 'text/markdown;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${activeCase.case_reference}_brief.md`;
    a.click();
    URL.revokeObjectURL(url);
    onNotify('Case brief exported', `${activeCase.case_reference}_brief.md`, 'success');
  };

  const promoteReport = async (r: any) => {
    try {
      const created = await apiFetch<{ id: string; case_reference: string }>('/cases', {
        method: 'POST',
        body: {
          reportId: r.id,
          personName: r.person_name || 'Unconfirmed subject',
          approximateAge: r.approximate_age || 'Unknown',
          description: r.original_content,
          lastKnownLocationText: r.last_known_location_text || 'Unknown',
          locationLabel: 'reported',
          unknowns: r.unknowns || [],
        },
      });
      onNotify('Case created', `${created.case_reference} promoted from ${r.public_reference}.`, 'success');
      setSidebarMode('cases');
      await loadWorkspaceLists();
      onSelectCaseId(created.id);
      setActiveTab('overview');
    } catch (err) {
      onNotify('Promote failed', err instanceof ApiError ? err.message : 'Unable to create case.', 'warning');
    }
  };

  const handleAddEvidence = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeCase) return;
    try {
      const fd = new FormData();
      fd.append('title', evTitle);
      fd.append('sourceLabel', evSource);
      fd.append('sourceType', evType);
      fd.append('locationLabel', evLocLabel);
      fd.append('description', evDesc);
      if (evCoords) {
        fd.append('latitude', String(evCoords.lat));
        fd.append('longitude', String(evCoords.lng));
      }
      if (evFile) fd.append('file', evFile);
      await apiFetch(`/cases/${activeCase.id}/evidence`, { method: 'POST', formData: fd });
      setEvTitle('');
      setEvSource('');
      setEvDesc('');
      setEvFile(null);
      setEvCoords(null);
      setShowAddEv(false);
      onNotify('Evidence logged', 'Saved privately to case record.', 'success');
      await loadCaseDetails();
      await loadWorkspaceLists();
    } catch (err) {
      onNotify('Upload failed', err instanceof ApiError ? err.message : 'Unable to save evidence.', 'warning');
    }
  };

  const reviewEvidence = async (id: string, verificationStatus: string) => {
    try {
      await apiFetch(`/evidence/${id}/review`, {
        method: 'POST',
        body: { verificationStatus, reviewNotes: `Updated by ${user.fullName}.` },
      });
      onNotify('Evidence reviewed', `Status set to ${verificationStatus.replace(/_/g, ' ')}.`, 'success');
      await loadCaseDetails();
      if (inspectedEv?.id === id) {
        setInspectedEv({ ...inspectedEv, verification_status: verificationStatus });
      }
    } catch (err) {
      onNotify('Review failed', err instanceof ApiError ? err.message : 'Invalid transition.', 'warning');
    }
  };

  const batchReviewEvidence = async (status: string) => {
    if (!selectedEvIds.length) return;
    await Promise.all(
      selectedEvIds.map((id) =>
        apiFetch(`/evidence/${id}/review`, {
          method: 'POST',
          body: { verificationStatus: status, reviewNotes: `Batch updated by ${user.fullName}.` },
        }).catch(() => null),
      ),
    );
    onNotify('Batch review complete', `${selectedEvIds.length} record(s) set to ${status.replace(/_/g, ' ')}.`, 'success');
    await loadCaseDetails();
  };

  const analyzeAttachment = async (evidenceId: string, attachmentId: string, filename: string) => {
    setAnalyzingAttId(attachmentId);
    try {
      const res = await apiFetch<any>(`/evidence/${evidenceId}/attachments/${attachmentId}/analyze`, {
        method: 'POST',
      });
      setAttAnalysis((prev) => ({ ...prev, [attachmentId]: res.analysis }));
      onNotify('Attachment inspected', `${filename} analyzed by ${res.provider}/${res.model}.`, 'success');
      await loadCaseDetails();
    } catch (err) {
      onNotify('Analysis unavailable', err instanceof ApiError ? err.message : 'Unable to analyze file.', 'warning');
    } finally {
      setAnalyzingAttId(null);
    }
  };

  const reviewReferral = async (referralId: string, status: string) => {
    try {
      await apiFetch(`/referrals/${referralId}/review`, {
        method: 'POST',
        body: { status, reviewNotes: `Updated by ${user.fullName}.` },
      });
      onNotify('Referral updated', `Status set to ${status.replace(/_/g, ' ')}.`, 'success');
      await loadCaseDetails();
      await loadWorkspaceLists();
    } catch (err) {
      onNotify('Transition blocked', err instanceof ApiError ? err.message : 'Unable to update referral.', 'warning');
    }
  };

  const reviewSighting = async (sightingId: string, verificationStatus: string) => {
    try {
      await apiFetch(`/sightings/${sightingId}/review`, {
        method: 'PATCH',
        body: { verificationStatus },
      });
      onNotify('Sighting updated', `Status set to ${verificationStatus.replace(/_/g, ' ')}.`, 'success');
      await loadCaseDetails();
    } catch (err) {
      onNotify('Update failed', err instanceof ApiError ? err.message : 'Unable to update sighting.', 'warning');
    }
  };

  const copyShareableAlert = async () => {
    if (!activeCase) return;
    const ageNum = parseInt(String(activeCase.approximate_age || ''), 10);
    const isMinor = !Number.isNaN(ageNum) && ageNum < 18;
    const subjectLabel = isMinor ? 'Protected minor (identity minimized)' : activeCase.person_name || 'Unconfirmed subject';
    const text = [
      `KHOJ Missing-Person Coordination Alert (${activeCase.case_reference})`,
      `Subject: ${subjectLabel}`,
      `Approx. Age: ${activeCase.approximate_age || 'Unknown'}`,
      `Last-known Area: ${activeCase.last_known_location_text || 'Unreported'}`,
      `Status: ${activeCase.status.replace(/_/g, ' ')}`,
      '',
      'Please report any sighting safely via KHOJ Public Portal ("Spotted someone?") or contact official emergency services: Police 15 | Rescue 1122 | Edhi 115 | Child Helpline 1099.',
      'Note: Do not share unverified accusations or private phone numbers.',
    ].join('\n');
    try {
      await navigator.clipboard.writeText(text);
      onNotify('Alert text copied', isMinor ? 'Minor identity minimized for safety.' : 'Privacy-safe summary ready for WhatsApp/partners.', 'success');
    } catch {
      onNotify('Copy failed', 'Your browser blocked clipboard access.', 'warning');
    }
  };

  const createDirectCase = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const created = await apiFetch<{ id: string; case_reference: string }>('/cases', {
        method: 'POST',
        body: {
          personName: newCaseName.trim() || 'Unconfirmed subject',
          approximateAge: newCaseAge.trim() || 'Unknown',
          lastKnownLocationText: newCaseLoc.trim() || 'Unknown',
          locationLabel: newCaseLoc.trim() ? newCaseLocLabel : 'unknown',
          description: newCaseDesc.trim(),
          unknowns: newCaseUnknowns,
        },
      });
      setShowNewCase(false);
      setNewCaseName('');
      setNewCaseAge('');
      setNewCaseLoc('');
      setNewCaseLocLabel('reported');
      setNewCaseDesc('');
      setNewCaseUnknowns([]);
      onNotify('Case opened', created.case_reference, 'success');
      await loadWorkspaceLists();
      onSelectCaseId(created.id);
      setActiveTab('overview');
    } catch (err) {
      onNotify('Create failed', err instanceof ApiError ? err.message : 'Unable to create case.', 'warning');
    }
  };

  const addTask = async (payload: {
    title: string;
    description?: string;
    priority: string;
    priorityReason?: string;
    supportingEvidenceIds?: string[];
    approvalLevel?: string;
    sourceAgentRunId?: string;
  }) => {
    if (!activeCase) return;
    try {
      await apiFetch('/tasks', {
        method: 'POST',
        body: { caseId: activeCase.id, ...payload },
      });
      onNotify('Task created', payload.title, 'success');
      setTaskTitle('');
      await loadCaseDetails();
      await loadWorkspaceLists();
    } catch (err) {
      onNotify('Task failed', err instanceof ApiError ? err.message : 'Unable to add task.', 'warning');
    }
  };

  const moveTask = async (taskId: string, status: string) => {
    try {
      await apiFetch(`/tasks/${taskId}`, { method: 'PATCH', body: { status } });
      await loadCaseDetails();
      await loadWorkspaceLists();
      if (inspectedTask?.id === taskId) {
        setInspectedTask({ ...inspectedTask, status });
      }
    } catch (err) {
      onNotify('Transition blocked', err instanceof ApiError ? err.message : 'Action not permitted.', 'warning');
    }
  };

  const updateCaseStatus = async (status: string) => {
    if (!activeCase) return;
    try {
      await apiFetch(`/cases/${activeCase.id}`, {
        method: 'PATCH',
        body: { status, expectedVersion: activeCase.version },
      });
      onNotify('Case updated', `Status transitioned to ${status.replace(/_/g, ' ')}.`, 'success');
      await loadWorkspaceLists();
      await loadCaseDetails();
    } catch (err) {
      onNotify('Status change blocked', err instanceof ApiError ? err.message : 'Unable to update status.', 'warning');
    }
  };

  const verifiedOrgs = orgs.filter((o) => o.verification_status === 'verified');
  const openEvidenceById = (evId: string) => {
    const match = evidence.find((e) => e.id === evId);
    if (match) {
      setInspectedEv(match);
    } else {
      onNotify('Record not found', `Evidence ID ${evId} is not on this case.`, 'info');
    }
  };

  const kpiCards = [
    {
      label: 'Assigned cases',
      value: summary?.assignedCases ?? 0,
      topBar: 'bg-[#1D6E68]',
      iconBg: 'bg-[#E3F0EE] text-[#1D6E68] dark:bg-[#17363A] dark:text-[#64C2BD]',
      icon: Layers,
      onClick: () => setSidebarMode('cases'),
    },
    {
      label: 'Awaiting review',
      value: summary?.reportsAwaiting ?? 0,
      topBar: 'bg-[#B87932]',
      iconBg: 'bg-[#F8EFE2] text-[#B87932] dark:bg-[#3A2B18] dark:text-[#E5B06B]',
      icon: Clock,
      onClick: () => (onNavigateSection ? onNavigateSection('intake') : setSidebarMode('intake')),
    },
    {
      label: 'Evidence unreviewed',
      value: summary?.evidenceAwaiting ?? 0,
      topBar: 'bg-[#2B6E8C]',
      iconBg: 'bg-[#E5F0F5] text-[#2B6E8C] dark:bg-[#16303D] dark:text-[#7BB8D6]',
      icon: FileText,
      onClick: () => {
        setEvStatusFilter('unreviewed');
        setActiveTab('evidence');
      },
    },
    {
      label: 'Tasks in progress',
      value: summary?.tasksInProgress ?? 0,
      topBar: 'bg-[#526167]',
      iconBg: 'bg-[#EAECEF] text-[#526167] dark:bg-[#223138] dark:text-[#A9BCC3]',
      icon: CheckSquare,
      onClick: () => (onNavigateSection ? onNavigateSection('tasks') : setActiveTab('tasks')),
    },
    {
      label: 'Pending referrals',
      value: summary?.referralsAwaiting ?? 0,
      topBar: 'bg-[#7A6340]',
      iconBg: 'bg-[#F2EDE4] text-[#7A6340] dark:bg-[#332A1C] dark:text-[#D5BC94]',
      icon: Building2,
      onClick: () => (onNavigateSection ? onNavigateSection('referrals') : setActiveTab('referrals')),
    },
    {
      label: 'Pending approvals',
      value: summary?.pendingApprovals ?? 0,
      topBar: 'bg-[#1D6E68]',
      iconBg: 'bg-[#E3F0EE] text-[#1D6E68] dark:bg-[#17363A] dark:text-[#64C2BD]',
      icon: ShieldCheck,
      onClick: () => (onNavigateSection ? onNavigateSection('approvals') : setActiveTab('approvals')),
    },
  ];

  return (
    <div className="space-y-6 animate-panel">
      {/* Response Workspace Header (matches screenshot aesthetic + advanced controls) */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-[11px] font-medium uppercase tracking-[0.16em] text-muted flex items-center gap-2.5">
            <span className="h-px w-6 bg-muted/50 inline-block" />
            <span>Response workspace</span>
          </p>
          <h1 className="font-display text-3xl sm:text-[34px] font-bold text-ink mt-1.5 tracking-tight">
            Case intelligence
          </h1>
          <p className="text-sm text-muted mt-1 max-w-xl">
            Review case information, evidence and the next verification steps.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={loadWorkspaceLists}
            className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-lg border border-line bg-panel hover:bg-subtle text-xs font-medium text-ink transition-colors cursor-pointer"
            aria-label="Refresh workspace"
          >
            <RefreshCw className={`h-3.5 w-3.5 text-muted ${refreshing ? 'animate-spin' : ''}`} />
            <span className="hidden sm:inline">Refresh</span>
          </button>
          <button
            type="button"
            onClick={() => setShowNewCase(true)}
            className="btn-primary-polish inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-accent hover:bg-accent-hover text-white text-sm font-semibold cursor-pointer whitespace-nowrap"
          >
            <Plus className="h-4 w-4" />
            <span>Open a case</span>
          </button>
        </div>
      </div>

      {reports.filter((r) => !r.linked_case_id).length > 0 && (
        <div className="rounded-xl border border-amber-warn/40 bg-subtle/70 px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs text-ink">
            <strong>{reports.filter((r) => !r.linked_case_id).length} incoming public report(s) waiting</strong>
            <span className="text-muted ms-1.5">
              — promote a submitted report into an active case so it appears here and in Spotted Someone.
            </span>
          </div>
          <button
            type="button"
            onClick={() => (onNavigateSection ? onNavigateSection('intake') : setSidebarMode('intake'))}
            className="px-3.5 py-1.5 rounded-lg bg-accent hover:bg-accent-hover text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
          >
            Review incoming reports →
          </button>
        </div>
      )}

      {/* 6 Signature KPI Stat Cards */}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-4">
        {kpiCards.map((card) => {
          const Icon = card.icon;
          return (
            <button
              key={card.label}
              type="button"
              onClick={card.onClick}
              className="group relative overflow-hidden rounded-xl border border-line bg-panel p-5 text-start kpi-card-surface hover:border-accent/45 cursor-pointer"
            >
              <span className={`absolute top-0 inset-x-0 h-[3px] ${card.topBar}`} aria-hidden="true" />
              <div className="flex items-start justify-between gap-2">
                <span className={`h-9 w-9 rounded-lg flex items-center justify-center shrink-0 transition-transform duration-200 group-hover:scale-105 ${card.iconBg}`}>
                  <Icon className="h-[18px] w-[18px]" aria-hidden="true" />
                </span>
                <ArrowUpRight className="h-3.5 w-3.5 text-muted opacity-0 group-hover:opacity-100 transition-opacity" />
              </div>
              <div className="font-display text-3xl font-bold tabular-nums text-ink mt-4 leading-none">
                {card.value}
              </div>
              <div className="text-xs font-medium text-muted mt-2 leading-snug">
                {card.label}
              </div>
            </button>
          );
        })}
      </div>

      {/* Executive Operational Command Deck: Live 8-Stage Pipeline + Dual Readiness Rings */}
      <div className="grid gap-4 xl:grid-cols-12 items-stretch">
        <div className="xl:col-span-8 rounded-2xl border border-line bg-panel p-5 kpi-card-surface">
          <WorkflowPipelineBar
            title="Coordination pipeline"
            subtitle="Report → Structure → Assess → Prioritize → Review → Approve → Verify → Reassess"
            stages={[
              {
                id: 'report',
                label: 'Report',
                count: reports.length,
                accentColor: '#1D6E68',
                onClick: () => (onNavigateSection ? onNavigateSection('intake') : setSidebarMode('intake')),
              },
              {
                id: 'structure',
                label: 'Structure',
                count: cases.length,
                accentColor: '#2B6E8C',
                onClick: () => setSidebarMode('cases'),
              },
              {
                id: 'assess',
                label: 'Assess',
                count: agentRuns.length,
                accentColor: '#1D6E68',
                onClick: () => setActiveTab('assessments'),
              },
              {
                id: 'prioritize',
                label: 'Prioritize',
                count: tasks.filter((t) => ['proposed', 'assigned'].includes(t.status)).length,
                accentColor: '#B87932',
                onClick: () => setActiveTab('tasks'),
              },
              {
                id: 'review',
                label: 'Review',
                count: evidence.filter((e) => e.verification_status === 'unreviewed' || e.verification_status === 'unverified').length,
                accentColor: '#7A6340',
                onClick: () => setActiveTab('evidence'),
              },
              {
                id: 'approve',
                label: 'Approve',
                count: summary?.pendingApprovals ?? approvals.filter((a) => a.status === 'pending').length,
                accentColor: '#B9574F',
                onClick: () => (onNavigateSection ? onNavigateSection('approvals') : setActiveTab('approvals')),
              },
              {
                id: 'verify',
                label: 'Verify',
                count: summary?.referralsAwaiting ?? referrals.length,
                accentColor: '#2B6E8C',
                onClick: () => (onNavigateSection ? onNavigateSection('referrals') : setActiveTab('referrals')),
              },
              {
                id: 'reassess',
                label: 'Reassess',
                count: cases.filter((c) => c.status === 'resolved' || c.status === 'closed').length,
                accentColor: '#1D6E68',
                onClick: () => setActiveTab('timeline'),
              },
            ]}
          />
        </div>

        <div className="xl:col-span-4 rounded-2xl border border-line bg-panel p-5 kpi-card-surface flex flex-col justify-between gap-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-xs font-semibold uppercase tracking-[0.12em] text-muted">
              Active case readiness
            </h2>
            {activeCase ? (
              <span className="font-mono text-[11px] text-accent truncate max-w-[130px]">
                {activeCase.case_reference.replace('KHOJ-CASE-', '')}
              </span>
            ) : (
              <span className="text-[11px] text-muted">No case selected</span>
            )}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-1 2xl:grid-cols-2 gap-4">
            <RadialGaugeRing
              label="Evidence verified"
              value={evidence.filter((e) => e.verification_status === 'verified').length}
              total={evidence.length}
              strokeColor="#1D6E68"
              sublabel="Corroborated records"
            />
            <RadialGaugeRing
              label="Tasks completed"
              value={tasks.filter((t) => t.status === 'completed').length}
              total={tasks.length}
              strokeColor="#2B6E8C"
              sublabel="Closed verifications"
            />
          </div>
        </div>
      </div>

      {/* Main Split Workspace */}
      <div className="flex flex-col lg:flex-row gap-6 items-start">
        {/* Collapsible Left Sidebar */}
        {sidebarOpen && (
          <aside className="w-full lg:w-[290px] shrink-0 space-y-3">
            <div className="flex items-center gap-1 p-1 bg-subtle rounded-lg">
              <button
                type="button"
                onClick={() => setSidebarMode('cases')}
                className={`flex-1 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
                  sidebarMode === 'cases' ? 'bg-panel text-ink shadow-xs' : 'text-muted hover:text-ink'
                }`}
              >
                Cases ({cases.length})
              </button>
              <button
                type="button"
                onClick={() => setSidebarMode('intake')}
                className={`flex-1 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
                  sidebarMode === 'intake' ? 'bg-panel text-ink shadow-xs' : 'text-muted hover:text-ink'
                }`}
              >
                Intake ({reports.filter((r) => !r.linked_case_id).length})
              </button>
            </div>

            {sidebarMode === 'cases' ? (
              <div className="rounded-xl border border-line bg-panel overflow-hidden">
                <div className="p-3 border-b border-line flex items-center gap-2">
                  <Search className="h-3.5 w-3.5 text-muted shrink-0" />
                  <input
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search cases..."
                    className="w-full bg-transparent text-xs text-ink outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewCase(true)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-white bg-accent hover:bg-accent-hover rounded shrink-0 cursor-pointer"
                  >
                    <Plus className="h-3 w-3" /> New
                  </button>
                </div>
                <div className="px-3 py-2 border-b border-line bg-subtle/30">
                  <select
                    aria-label="Filter cases by status"
                    value={caseStatusFilter}
                    onChange={(e) => setCaseStatusFilter(e.target.value)}
                    className="w-full bg-transparent text-xs text-muted outline-none cursor-pointer"
                  >
                    <option value="all">All statuses</option>
                    {CASE_STATUS_ORDER.map((st) => (
                      <option key={st} value={st}>{st.replace(/_/g, ' ')}</option>
                    ))}
                  </select>
                </div>
                {filteredCases.length === 0 ? (
                  <div className="p-6 text-center text-xs text-muted space-y-2">
                    <FolderOpen className="h-5 w-5 mx-auto opacity-70" />
                    <p>No cases yet. Promote an intake report or click <strong>New</strong>.</p>
                  </div>
                ) : (
                  <div className="divide-y divide-line max-h-[540px] overflow-y-auto">
                    {filteredCases.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => onSelectCaseId(c.id)}
                        className={`w-full p-3.5 text-start transition-colors cursor-pointer ${
                          c.id === activeCase?.id ? 'bg-accent-soft/70' : 'hover:bg-subtle/60'
                        }`}
                      >
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-mono font-medium text-ink">{c.case_reference.replace('KHOJ-CASE-', '')}</span>
                          <span className={`font-medium capitalize ${c.uncertainty_level === 'high' ? 'text-coral-crit' : c.uncertainty_level === 'moderate' ? 'text-amber-warn' : 'text-accent'}`}>
                            {c.uncertainty_level}
                          </span>
                        </div>
                        <div className="text-sm font-medium text-ink mt-1 truncate">{c.person_name}</div>
                        <div className="text-xs text-muted truncate mt-0.5">{c.last_known_location_text} · {c.status.replace(/_/g, ' ')}</div>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <div className="rounded-xl border border-line bg-panel divide-y divide-line max-h-[580px] overflow-y-auto">
                {reports.length === 0 ? (
                  <div className="p-6 text-center text-xs text-muted space-y-2">
                    <Inbox className="h-5 w-5 mx-auto opacity-70" />
                    <p>No public intake reports waiting.</p>
                  </div>
                ) : (
                  reports.map((r) => (
                    <div key={r.id} className="p-4 space-y-2">
                      <div className="flex justify-between text-xs">
                        <span className="font-mono text-muted">{r.public_reference}</span>
                        <span className="text-accent font-medium capitalize">{r.status.replace(/_/g, ' ')}</span>
                      </div>
                      <div className="text-sm font-medium text-ink flex items-center gap-2">
                        <span className="truncate">{r.person_name || 'Unknown subject'}</span>
                        {r.has_photo && (
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-accent-soft text-accent text-[10px] font-semibold shrink-0">
                            <ImagePlus className="h-3 w-3" /> Photo
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-muted line-clamp-2">{r.original_content}</p>
                      {r.linked_case_reference ? (
                        <div className="text-[11px] font-mono text-muted">Linked: {r.linked_case_reference}</div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => promoteReport(r)}
                          className="px-3 py-1.5 text-xs font-medium text-white bg-accent hover:bg-accent-hover rounded-md cursor-pointer"
                        >
                          Create / promote case
                        </button>
                      )}
                    </div>
                  ))
                )}
              </div>
            )}
          </aside>
        )}

        {/* Right Case Workspace */}
        <section className="flex-1 w-full min-w-0 space-y-5">
          {!activeCase ? (
            <div className="space-y-3">
              <EmptyState
                icon={<FolderOpen className="h-5 w-5" />}
                title="No active case selected"
                description="Create your first missing-person coordination case directly, or promote an incoming report from the Public Intake queue."
                actionLabel="Create First Case"
                onAction={() => {
                  setSidebarOpen(true);
                  setSidebarMode('cases');
                  setShowNewCase(true);
                }}
              />
              {onNavigateSection && (
                <div className="flex justify-center">
                  <button
                    type="button"
                    onClick={() => onNavigateSection('intake')}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-panel hover:bg-subtle px-4 py-2 text-xs font-medium text-ink cursor-pointer"
                  >
                    <Inbox className="h-3.5 w-3.5 text-accent" />
                    <span>Review Public Report Intake Queue</span>
                  </button>
                </div>
              )}
            </div>
          ) : (
            <>
              <div className="relative overflow-hidden rounded-xl border border-line bg-panel p-5 space-y-4 kpi-card-surface">
                <span
                  className={`absolute top-0 inset-x-0 h-[3px] ${
                    activeCase.uncertainty_level === 'high'
                      ? 'bg-[#B9574F]'
                      : activeCase.uncertainty_level === 'moderate'
                        ? 'bg-[#B87932]'
                        : 'bg-[#1D6E68]'
                  }`}
                  aria-hidden="true"
                />
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="flex items-start gap-3 min-w-0">
                    <button
                      type="button"
                      onClick={() => setSidebarOpen((v) => !v)}
                      className="mt-1 p-1.5 rounded-lg border border-line bg-canvas text-muted hover:text-ink cursor-pointer shrink-0"
                      title={sidebarOpen ? 'Hide sidebar' : 'Show sidebar'}
                      aria-label={sidebarOpen ? 'Hide case sidebar' : 'Show case sidebar'}
                    >
                      {sidebarOpen ? <PanelLeftClose className="h-4 w-4" /> : <PanelLeftOpen className="h-4 w-4" />}
                    </button>
                    <CaseSubjectPhoto
                      caseId={activeCase.id}
                      hasPhoto={Boolean(activeCase.has_photo)}
                      photoVersion={photoVersion}
                      alt={activeCase.person_name || 'Missing person'}
                    />
                    <div className="min-w-0">
                      <div className="text-xs font-mono text-muted">
                        {activeCase.case_reference} · {activeCase.assigned_responder_name || 'Unassigned'} · v{activeCase.version}
                      </div>
                      <h1 className="text-xl sm:text-2xl font-bold text-ink mt-0.5 truncate">{activeCase.person_name}</h1>
                      <p className="text-xs sm:text-sm text-muted mt-0.5">
                        {activeCase.last_known_location_text} ({activeCase.location_label}) · Age {activeCase.approximate_age} · Uncertainty: <span className="capitalize text-ink font-medium">{activeCase.uncertainty_level}</span>
                      </p>
                      <div className="flex flex-wrap items-center gap-2 mt-2 print-hide">
                        <label className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-line bg-canvas hover:bg-subtle text-[11px] font-medium text-ink cursor-pointer">
                          {photoUploading ? <Loader2 className="h-3 w-3 animate-spin text-accent" /> : <ImagePlus className="h-3 w-3 text-accent" />}
                          <span>{activeCase.has_photo ? 'Replace photo' : 'Add photo'}</span>
                          <input
                            type="file"
                            accept="image/jpeg,image/png,image/webp"
                            className="hidden"
                            disabled={photoUploading}
                            onChange={async (e) => {
                              const file = e.target.files?.[0];
                              e.target.value = '';
                              if (!file) return;
                              setPhotoUploading(true);
                              try {
                                const prepared = await preparePhotoForSearch(file);
                                await apiFetch(`/cases/${activeCase.id}/photo`, {
                                  method: 'POST',
                                  body: {
                                    photoBase64: prepared.dataUrl,
                                    photoMimeType: prepared.mimeType,
                                    photoPublicConsent: activeCase.photo_public_consent ?? true,
                                  },
                                });
                                setPhotoVersion((v) => v + 1);
                                await loadWorkspaceLists();
                                onNotify('Photo saved', 'Subject photo attached to this case.', 'success');
                              } catch (err) {
                                onNotify('Photo upload failed', err instanceof ApiError ? err.message : 'Try another image.', 'warning');
                              } finally {
                                setPhotoUploading(false);
                              }
                            }}
                          />
                        </label>
                        {activeCase.has_photo && (
                          <button
                            type="button"
                            onClick={async () => {
                              const next = !activeCase.photo_public_consent;
                              try {
                                await apiFetch(`/cases/${activeCase.id}/photo-consent`, {
                                  method: 'PATCH',
                                  body: { photoPublicConsent: next },
                                });
                                await loadWorkspaceLists();
                                onNotify(
                                  next ? 'Photo now public' : 'Photo set private',
                                  next ? 'Visible on the public Spotted Someone list.' : 'Hidden from public listings (staff only).',
                                  'info',
                                );
                              } catch (err) {
                                onNotify('Update failed', err instanceof ApiError ? err.message : 'Unable to update visibility.', 'warning');
                              }
                            }}
                            className={`inline-flex items-center gap-1 px-2 py-1 rounded-md border text-[11px] font-medium cursor-pointer ${
                              activeCase.photo_public_consent
                                ? 'border-accent/40 bg-accent-soft/50 text-accent'
                                : 'border-line bg-canvas text-muted hover:text-ink'
                            }`}
                          >
                            {activeCase.photo_public_consent ? 'Public photo ON' : 'Staff only photo'}
                          </button>
                        )}
                        {(activeCase.status === 'resolved' || activeCase.status === 'closed') && (
                          <span className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-emerald-600/35 bg-emerald-50 dark:bg-emerald-950/30 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                            <CheckCircle2 className="h-3 w-3" />
                            <span>Safe return / {activeCase.status} — Public photo auto-hidden</span>
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 print-hide">
                    <div className="flex items-center p-0.5 rounded-lg bg-subtle border border-line/60">
                      {(
                        [
                          ['split', 'Split'],
                          ['focus', 'Focus'],
                          ['map', 'Map'],
                        ] as const
                      ).map(([mode, lbl]) => (
                        <button
                          key={mode}
                          type="button"
                          onClick={() => {
                            setLayoutMode(mode);
                            if (mode === 'focus') setSidebarOpen(false);
                            if (mode === 'split') setSidebarOpen(true);
                            if (mode === 'map') {
                              setSidebarOpen(false);
                              setActiveTab('map');
                            }
                          }}
                          className={`px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors cursor-pointer ${
                            layoutMode === mode ? 'bg-panel text-ink shadow-xs' : 'text-muted hover:text-ink'
                          }`}
                        >
                          {lbl}
                        </button>
                      ))}
                    </div>
                    <select
                      value={activeCase.status}
                      onChange={(e) => updateCaseStatus(e.target.value)}
                      className="rounded-lg border border-line bg-canvas px-3 py-2 text-xs font-medium text-ink outline-none cursor-pointer"
                    >
                      {CASE_STATUS_ORDER.map((st) => (
                        <option key={st} value={st}>{st.replace(/_/g, ' ')}</option>
                      ))}
                    </select>
                    {(user?.role === 'supervisor' || user?.role === 'admin') && (
                      activeCase.status === 'closed' || activeCase.status === 'resolved' ? (
                        <button
                          type="button"
                          onClick={() => setLifecycleModal('reopen')}
                          className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold border border-amber-warn/40 bg-amber-warn/10 rounded-lg text-amber-warn hover:bg-amber-warn/20 cursor-pointer whitespace-nowrap"
                        >
                          <RefreshCw className="h-3.5 w-3.5" />
                          <span>Reopen Case</span>
                        </button>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => setLifecycleModal('resolve')}
                            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold border border-accent/40 bg-accent-soft/60 rounded-lg text-accent hover:bg-accent-soft cursor-pointer whitespace-nowrap"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            <span>Mark Resolved</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setLifecycleModal('close')}
                            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold border border-line bg-canvas rounded-lg text-ink hover:bg-subtle cursor-pointer whitespace-nowrap"
                          >
                            <ShieldCheck className="h-3.5 w-3.5 text-muted" />
                            <span>Close Case</span>
                          </button>
                        </>
                      )
                    )}
                    <button
                      type="button"
                      onClick={openEditCase}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border border-line rounded-lg text-ink hover:bg-subtle cursor-pointer"
                    >
                      <Edit3 className="h-3.5 w-3.5" />
                      <span>Edit</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => window.print()}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border border-line rounded-lg text-ink hover:bg-subtle cursor-pointer"
                      title="Print official case brief"
                    >
                      <Printer className="h-3.5 w-3.5" />
                      <span className="hidden sm:inline">Print</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setDupCheckOpen(true)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border border-line rounded-lg text-ink hover:bg-subtle cursor-pointer"
                      title="Check for duplicate cases or analyze photo cues"
                    >
                      <SearchCheck className="h-3.5 w-3.5 text-accent" />
                      <span className="hidden sm:inline">Duplicates</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setPosterOpen(true)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border border-accent/40 bg-accent-soft/50 rounded-lg text-ink hover:bg-accent-soft cursor-pointer"
                      title="Generate Urdu + English printable missing person poster with QR"
                    >
                      <ImagePlus className="h-3.5 w-3.5 text-accent" />
                      <span className="hidden sm:inline">Poster</span>
                    </button>
                    <button
                      type="button"
                      onClick={copyShareableAlert}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border border-line rounded-lg text-ink hover:bg-subtle cursor-pointer"
                      title="Copy privacy-safe WhatsApp alert text"
                    >
                      <Share2 className="h-3.5 w-3.5" />
                      <span className="hidden sm:inline">Copy Alert</span>
                    </button>
                    <button
                      type="button"
                      onClick={exportCaseBrief}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border border-line rounded-lg text-ink hover:bg-subtle cursor-pointer"
                    >
                      <FileText className="h-3.5 w-3.5" />
                      <span>Export Brief</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveTab('assessments')}
                      className="btn-primary-polish inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-accent hover:bg-accent-hover rounded-lg cursor-pointer"
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      <span>Intelligence</span>
                    </button>
                  </div>
                </div>

                {/* Case Workspace Tabs */}
                <div className="flex items-center gap-1 overflow-x-auto border-t border-line pt-3">
                  {(
                    [
                      ['overview', 'Overview'],
                      ['evidence', `Evidence (${evidence.length})`],
                      ['assessments', 'Intelligence'],
                      ['tasks', `Tasks (${tasks.length})`],
                      ['referrals', `Referrals (${referrals.length})`],
                      ['approvals', `Approvals (${approvals.length})`],
                      ['timeline', sightings.length > 0 ? `Timeline (${sightings.length} sighting${sightings.length === 1 ? '' : 's'})` : 'Timeline'],
                      ['map', 'Map'],
                    ] as const
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setActiveTab(id)}
                      className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap shrink-0 cursor-pointer ${
                        activeTab === id ? 'bg-accent-soft text-accent' : 'text-muted hover:text-ink hover:bg-subtle'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Overview with Live Interactive Breakdown Bars */}
              {activeTab === 'overview' && (
                <div className="space-y-5 animate-panel">
                  <div className="grid gap-5 md:grid-cols-2 rounded-xl border border-line bg-panel p-5">
                    <SegmentedBreakdown
                      title="Evidence verification breakdown"
                      onSelectSegment={(key) => {
                        setEvStatusFilter(key);
                        setActiveTab('evidence');
                      }}
                      segments={[
                        { key: 'verified', label: 'Verified', value: evidence.filter((e) => e.verification_status === 'verified').length, colorClass: 'bg-accent', dotColor: '#287C78' },
                        { key: 'under_verification', label: 'Checking', value: evidence.filter((e) => e.verification_status === 'under_verification').length, colorClass: 'bg-amber-warn', dotColor: '#B87932' },
                        { key: 'unreviewed', label: 'Unreviewed', value: evidence.filter((e) => e.verification_status === 'unreviewed' || e.verification_status === 'unverified').length, colorClass: 'bg-slate-400', dotColor: '#94A3B8' },
                        { key: 'contradicted', label: 'Contradicted', value: evidence.filter((e) => e.verification_status === 'contradicted').length, colorClass: 'bg-coral-crit', dotColor: '#B9574F' },
                      ]}
                    />
                    <SegmentedBreakdown
                      title="Verification task progress"
                      onSelectSegment={() => setActiveTab('tasks')}
                      segments={[
                        { key: 'completed', label: 'Completed', value: tasks.filter((t) => t.status === 'completed').length, colorClass: 'bg-accent', dotColor: '#287C78' },
                        { key: 'in_progress', label: 'In progress', value: tasks.filter((t) => t.status === 'in_progress').length, colorClass: 'bg-amber-warn', dotColor: '#B87932' },
                        { key: 'assigned', label: 'Queued', value: tasks.filter((t) => ['proposed', 'assigned', 'pending_approval', 'approved'].includes(t.status)).length, colorClass: 'bg-slate-400', dotColor: '#94A3B8' },
                        { key: 'blocked', label: 'Blocked', value: tasks.filter((t) => t.status === 'blocked').length, colorClass: 'bg-coral-crit', dotColor: '#B9574F' },
                      ]}
                    />
                  </div>

                  <div className="grid gap-5 md:grid-cols-12">
                    <div className="md:col-span-7 rounded-xl border border-line bg-panel p-5 space-y-3 kpi-card-surface">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h2 className="text-sm font-semibold text-ink">Reported narrative</h2>
                        <span className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10.5px] font-semibold ${getCategoryMeta(activeCase.category).badgeClass}`}>
                          <CategoryIcon category={activeCase.category} className="h-3 w-3" />
                          <span>{getCategoryMeta(activeCase.category).labelEn}</span>
                        </span>
                      </div>
                      <p className="text-sm text-muted leading-relaxed">{activeCase.description}</p>
                      {getCategoryDetailRows(normalizeCategory(activeCase.category), activeCase.category_details, { includePrivate: true }).length > 0 && (
                        <dl className="pt-3 border-t border-line grid gap-x-6 gap-y-2 sm:grid-cols-2 text-xs">
                          {getCategoryDetailRows(normalizeCategory(activeCase.category), activeCase.category_details, { includePrivate: true }).map((row) => (
                            <div key={row.key} className="space-y-0.5">
                              <dt className="text-muted inline-flex items-center gap-1">
                                {row.isPrivate && <Lock className="h-3 w-3 text-amber-warn shrink-0" />}
                                <span>{row.label}</span>
                              </dt>
                              <dd className="text-ink font-medium break-words">
                                {row.value}
                                {row.isPrivate && (
                                  <span className="ms-1 text-[10px] font-semibold text-amber-warn">(staff only)</span>
                                )}
                              </dd>
                            </div>
                          ))}
                        </dl>
                      )}
                    </div>
                    <div className="md:col-span-5 rounded-xl border border-line bg-panel p-5 space-y-3 kpi-card-surface">
                      <h2 className="text-sm font-semibold text-ink">Explicit unknowns preserved</h2>
                      {(activeCase.unknowns || []).length === 0 ? (
                        <p className="text-xs text-muted">No explicit unknowns recorded on this case.</p>
                      ) : (
                        <ul className="space-y-1.5 text-xs list-disc ps-4">
                          {(activeCase.unknowns || []).map((u: string) => (
                            <li key={u} className="text-ink">{u}</li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </div>

                  {/* Interactive Activity Density & Uncertainty Confidence Matrix */}
                  <div className="grid gap-5 md:grid-cols-12">
                    <div className="md:col-span-6 rounded-xl border border-line bg-panel p-5 kpi-card-surface">
                      <ActivityDensityBars
                        title="Case event density (last 7 days)"
                        subtitle="Computed live from timeline audit timestamps."
                        timestamps={timeline.map((evt) => evt.created_at)}
                        accentColor="#1D6E68"
                      />
                    </div>
                    <div className="md:col-span-6 rounded-xl border border-line bg-panel p-5 space-y-3 kpi-card-surface">
                      <div className="flex items-baseline justify-between gap-2">
                        <h2 className="text-xs font-semibold text-ink">Uncertainty confidence matrix</h2>
                        <span className="text-[11px] text-muted">Click any cell to resolve</span>
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                        {[
                          {
                            label: 'Verified',
                            count: evidence.filter((e) => e.verification_status === 'verified').length,
                            tone: 'text-accent border-accent/25 bg-accent-soft/45',
                            onClick: () => {
                              setEvStatusFilter('verified');
                              setActiveTab('evidence');
                            },
                          },
                          {
                            label: 'Unreviewed',
                            count: evidence.filter((e) => e.verification_status === 'unreviewed' || e.verification_status === 'unverified').length,
                            tone: 'text-amber-warn border-amber-warn/30 bg-subtle/60',
                            onClick: () => {
                              setEvStatusFilter('unreviewed');
                              setActiveTab('evidence');
                            },
                          },
                          {
                            label: 'Contradicted',
                            count: evidence.filter((e) => e.verification_status === 'contradicted').length,
                            tone: 'text-coral-crit border-coral-crit/30 bg-subtle/60',
                            onClick: () => {
                              setEvStatusFilter('contradicted');
                              setActiveTab('evidence');
                            },
                          },
                          {
                            label: 'Unknowns',
                            count: (activeCase.unknowns || []).length,
                            tone: 'text-ink border-line bg-subtle/50',
                            onClick: () => openEditCase(),
                          },
                        ].map((cell) => (
                          <button
                            key={cell.label}
                            type="button"
                            onClick={cell.onClick}
                            className={`rounded-lg border p-3 text-start transition-transform hover:-translate-y-0.5 cursor-pointer ${cell.tone}`}
                          >
                            <div className="font-display text-2xl font-bold tabular-nums leading-none">
                              {cell.count}
                            </div>
                            <div className="text-[11px] font-medium mt-1.5 opacity-90">{cell.label}</div>
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* Evidence Ledger with Search, Filter, Bulk Review & Drag-Drop Upload */}
              {activeTab === 'evidence' && (
                <div className="rounded-xl border border-line bg-panel overflow-hidden animate-panel">
                  <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-b border-line">
                    <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[200px]">
                      <div className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg border border-line bg-canvas flex-1 max-w-xs">
                        <Search className="h-3.5 w-3.5 text-muted shrink-0" />
                        <input
                          value={evSearch}
                          onChange={(e) => setEvSearch(e.target.value)}
                          placeholder="Search evidence..."
                          className="w-full bg-transparent text-xs text-ink outline-none"
                        />
                      </div>
                      <select
                        value={evStatusFilter}
                        onChange={(e) => setEvStatusFilter(e.target.value)}
                        className="rounded-lg border border-line bg-canvas px-2.5 py-1.5 text-xs text-ink outline-none cursor-pointer"
                      >
                        <option value="all">All statuses</option>
                        <option value="unreviewed">unreviewed</option>
                        <option value="unverified">unverified</option>
                        <option value="under_verification">under_verification</option>
                        <option value="verified">verified</option>
                        <option value="contradicted">contradicted</option>
                        <option value="rejected">rejected</option>
                      </select>
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowAddEv((v) => !v)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-accent hover:bg-accent-hover rounded-lg cursor-pointer"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>Add evidence</span>
                    </button>
                  </div>

                  {selectedEvIds.length > 0 && (
                    <div className="px-4 py-2.5 border-b border-line bg-accent-soft/50 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-medium text-ink">{selectedEvIds.length} selected</span>
                      <div className="flex flex-wrap gap-2">
                        <button type="button" onClick={() => batchReviewEvidence('under_verification')} className="px-2.5 py-1 rounded border border-line bg-panel text-ink hover:bg-subtle cursor-pointer">
                          Mark checking
                        </button>
                        <button type="button" onClick={() => batchReviewEvidence('verified')} className="px-2.5 py-1 rounded bg-accent text-white font-medium cursor-pointer">
                          Mark verified
                        </button>
                        <button type="button" onClick={() => setSelectedEvIds([])} className="px-2 py-1 text-muted hover:text-ink cursor-pointer">
                          Clear
                        </button>
                      </div>
                    </div>
                  )}

                  {showAddEv && (
                    <form onSubmit={handleAddEvidence} className="p-4 border-b border-line bg-subtle/35 grid gap-3 sm:grid-cols-2">
                      <input required value={evTitle} onChange={(e) => setEvTitle(e.target.value)} placeholder="Title *" className="rounded-lg border border-line bg-panel px-3 py-2 text-xs text-ink outline-none" />
                      <input required value={evSource} onChange={(e) => setEvSource(e.target.value)} placeholder="Source label *" className="rounded-lg border border-line bg-panel px-3 py-2 text-xs text-ink outline-none" />
                      <select value={evType} onChange={(e) => setEvType(e.target.value)} className="rounded-lg border border-line bg-panel px-3 py-2 text-xs text-ink outline-none">
                        <option value="witness_statement">witness_statement</option>
                        <option value="hospital_log">hospital_log</option>
                        <option value="transit_receipt">transit_receipt</option>
                        <option value="shelter_check">shelter_check</option>
                        <option value="family_report">family_report</option>
                        <option value="follow_up">follow_up</option>
                      </select>
                      <select value={evLocLabel} onChange={(e) => setEvLocLabel(e.target.value)} className="rounded-lg border border-line bg-panel px-3 py-2 text-xs text-ink outline-none">
                        <option value="reported">reported location</option>
                        <option value="approximate">approximate location</option>
                        <option value="verified">verified location</option>
                        <option value="unknown">unknown location</option>
                      </select>
                      <input required value={evDesc} onChange={(e) => setEvDesc(e.target.value)} placeholder="Evidence description & provenance *" className="sm:col-span-2 rounded-lg border border-line bg-panel px-3 py-2 text-xs text-ink outline-none" />
                      <label
                        onDragOver={(e) => {
                          e.preventDefault();
                          setDragOverUpload(true);
                        }}
                        onDragLeave={() => setDragOverUpload(false)}
                        onDrop={(e) => {
                          e.preventDefault();
                          setDragOverUpload(false);
                          const f = e.dataTransfer.files?.[0];
                          if (f) setEvFile(f);
                        }}
                        className={`sm:col-span-2 rounded-lg border border-dashed p-4 flex items-center justify-between gap-3 text-xs cursor-pointer transition-colors ${
                          dragOverUpload ? 'border-accent bg-accent-soft/50' : 'border-line bg-panel hover:bg-subtle/40'
                        }`}
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          {evPreviewUrl ? (
                            <img src={evPreviewUrl} alt="Upload preview" className="h-10 w-10 rounded object-cover border border-line shrink-0" />
                          ) : (
                            <Upload className="h-4 w-4 text-muted shrink-0" />
                          )}
                          <span className="truncate text-muted">
                            {evFile ? evFile.name : 'Drop file here or click to attach (PNG, JPEG, PDF, TXT — max 5 MB)'}
                          </span>
                        </div>
                        <input type="file" className="hidden" onChange={(e) => setEvFile(e.target.files?.[0] || null)} />
                      </label>
                      <div className="sm:col-span-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="font-mono text-muted">
                          {evCoords ? `Coordinates: ${evCoords.lat}, ${evCoords.lng}` : 'Optional: pick coordinates on the Map tab'}
                        </span>
                        <div className="flex gap-2">
                          <button type="button" onClick={() => setShowAddEv(false)} className="px-3 py-1.5 text-xs border border-line rounded-md cursor-pointer">Cancel</button>
                          <button type="submit" className="px-4 py-1.5 text-xs font-medium text-white bg-accent rounded-md cursor-pointer">Save evidence</button>
                        </div>
                      </div>
                    </form>
                  )}

                  {filteredEvidence.length === 0 ? (
                    <div className="p-10 text-center text-xs text-muted">
                      No evidence records match the current filter.
                    </div>
                  ) : (
                    <div className="divide-y divide-line">
                      {filteredEvidence.map((item) => {
                        const checked = selectedEvIds.includes(item.id);
                        return (
                          <div key={item.id} className="p-4 flex flex-wrap items-start justify-between gap-4 hover:bg-subtle/40">
                            <div className="flex items-start gap-3 min-w-0 flex-1">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() =>
                                  setSelectedEvIds((prev) =>
                                    prev.includes(item.id) ? prev.filter((x) => x !== item.id) : [...prev, item.id],
                                  )
                                }
                                className="mt-1 accent-[#287C78] cursor-pointer"
                                aria-label={`Select ${item.title}`}
                              />
                              <div className="min-w-0 flex-1 space-y-1">
                                <div className="text-xs font-mono text-muted">
                                  {item.id.slice(0, 8)} · {item.source_label} · {item.location_label}
                                </div>
                                <div className="text-sm font-semibold text-ink">{item.title}</div>
                                <p className="text-xs text-muted">{item.description}</p>
                                {(item.attachments || []).length > 0 && (
                                  <div className="flex flex-col gap-1.5 pt-1">
                                    {item.attachments.map((att: any) => (
                                      <div key={att.id} className="space-y-1">
                                        <div className="flex flex-wrap items-center gap-3">
                                          <button
                                            type="button"
                                            onClick={() => downloadPrivateAttachment(att.id, att.original_filename)}
                                            className="inline-flex items-center gap-1 text-[11px] font-medium text-accent hover:underline cursor-pointer"
                                          >
                                            <Download className="h-3 w-3" />
                                            <span>{att.original_filename}</span>
                                          </button>
                                          <button
                                            type="button"
                                            disabled={analyzingAttId === att.id}
                                            onClick={() => analyzeAttachment(item.id, att.id, att.original_filename)}
                                            className="inline-flex items-center gap-1 text-[11px] font-medium text-ink hover:text-accent disabled:opacity-60 cursor-pointer"
                                          >
                                            {analyzingAttId === att.id ? (
                                              <Loader2 className="h-3 w-3 animate-spin" />
                                            ) : (
                                              <Sparkles className="h-3 w-3 text-accent" />
                                            )}
                                            <span>{analyzingAttId === att.id ? 'Inspecting...' : 'Inspect with AI'}</span>
                                          </button>
                                        </div>
                                        {attAnalysis[att.id] && (
                                          <div className="rounded border border-accent/30 bg-accent-soft/30 p-2.5 text-[11px] text-ink space-y-1">
                                            <div className="font-semibold text-accent">Advisory attachment inspection</div>
                                            <p>{attAnalysis[att.id].summary}</p>
                                          </div>
                                        )}
                                      </div>
                                    ))}
                                  </div>
                                )}
                              </div>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              <select
                                value={item.verification_status}
                                onChange={(e) => reviewEvidence(item.id, e.target.value)}
                                className="rounded-md border border-line bg-canvas px-2 py-1 text-xs font-medium text-ink outline-none cursor-pointer"
                              >
                                <option value="unreviewed">unreviewed</option>
                                <option value="unverified">unverified</option>
                                <option value="under_verification">under_verification</option>
                                <option value="verified">verified</option>
                                <option value="contradicted">contradicted</option>
                                <option value="rejected">rejected</option>
                              </select>
                              <button
                                type="button"
                                onClick={() => setInspectedEv(item)}
                                className="text-xs font-medium text-accent hover:underline cursor-pointer"
                              >
                                Details
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {/* Intelligence Studio */}
              {activeTab === 'assessments' && (
                <AgentStudioPanel
                  caseId={activeCase.id}
                  caseReference={activeCase.case_reference}
                  runs={agentRuns}
                  onRefresh={loadCaseDetails}
                  onAcceptTask={addTask}
                  onOpenEvidence={openEvidenceById}
                  onNotify={onNotify}
                />
              )}

              {/* Interactive Drag-and-Drop Tasks Kanban + Golden Hour Playbook & Search Zones */}
              {activeTab === 'tasks' && (
                <div className="space-y-5 animate-panel">
                  <CaseOperationsPanel caseId={activeCase.id} onNotify={onNotify} />
                  <div className="flex flex-wrap gap-2">
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (!taskTitle.trim()) return;
                        addTask({ title: taskTitle.trim(), priority: taskPriority });
                      }}
                      className="flex flex-wrap gap-2 flex-1"
                    >
                      <input value={taskTitle} onChange={(e) => setTaskTitle(e.target.value)} placeholder="Add verification task..." className="flex-1 min-w-[200px] rounded-lg border border-line bg-panel px-3 py-2 text-xs text-ink outline-none" />
                      <select value={taskPriority} onChange={(e) => setTaskPriority(e.target.value)} className="rounded-lg border border-line bg-panel px-3 py-2 text-xs text-ink outline-none">
                        <option value="low">low</option>
                        <option value="normal">normal</option>
                        <option value="high">high</option>
                        <option value="urgent">urgent</option>
                      </select>
                      <button type="submit" className="px-4 py-2 text-xs font-medium text-white bg-accent rounded-lg cursor-pointer">Add task</button>
                    </form>
                    <select
                      aria-label="Filter tasks by priority"
                      value={taskFilterPriority}
                      onChange={(e) => setTaskFilterPriority(e.target.value)}
                      className="rounded-lg border border-line bg-panel px-3 py-2 text-xs text-ink outline-none cursor-pointer"
                    >
                      <option value="all">All priorities</option>
                      <option value="urgent">Urgent</option>
                      <option value="high">High</option>
                      <option value="normal">Normal</option>
                      <option value="low">Low</option>
                    </select>
                  </div>

                  <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
                    {(['assigned', 'in_progress', 'blocked', 'completed'] as const).map((col) => {
                      const colItems = filteredTasks.filter((t) =>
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
                          className={`rounded-xl border p-3 min-h-[260px] space-y-2 transition-colors ${
                            isOver ? 'border-accent bg-accent-soft/40' : 'border-line bg-subtle/40'
                          }`}
                        >
                          <div className="flex justify-between text-xs font-semibold text-ink px-1 capitalize">
                            <span>{col.replace(/_/g, ' ')}</span>
                            <span className="font-mono tabular-nums text-muted">{colItems.length}</span>
                          </div>
                          {colItems.length === 0 ? (
                            <div className="py-10 text-center text-[11px] text-muted">Drop task here</div>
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
                                onClick={() => setInspectedTask(t)}
                                className="rounded-lg border border-line bg-panel p-3 space-y-1.5 cursor-grab active:cursor-grabbing hover:border-accent/50 transition-colors"
                              >
                                <div className="flex justify-between text-[11px]">
                                  <span className={`font-medium capitalize ${t.priority === 'urgent' || t.priority === 'high' ? 'text-coral-crit' : 'text-muted'}`}>{t.priority}</span>
                                  <span className="text-muted capitalize">{t.status.replace(/_/g, ' ')}</span>
                                </div>
                                <div className="text-xs font-medium text-ink">{t.title}</div>
                                {t.priority_reason ? <div className="text-[11px] text-muted line-clamp-2">{t.priority_reason}</div> : null}
                              </div>
                            ))
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Referrals */}
              {activeTab === 'referrals' && (
                <div className="grid gap-5 lg:grid-cols-12 animate-panel">
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      try {
                        await apiFetch('/referrals', {
                          method: 'POST',
                          body: {
                            organizationId: refOrgId,
                            caseId: activeCase.id,
                            relatedCaseReference: activeCase.case_reference,
                            category: refCategory,
                            institutionLocation: refLocation || 'Assigned desk',
                            description: refDesc,
                          },
                        });
                        setRefDesc('');
                        onNotify('Referral sent', 'Linked to verified partner institution.', 'success');
                        await loadCaseDetails();
                      } catch (err) {
                        onNotify('Referral blocked', err instanceof ApiError ? err.message : 'Unable to dispatch.', 'warning');
                      }
                    }}
                    className="lg:col-span-5 rounded-xl border border-line bg-panel p-5 space-y-3 h-fit"
                  >
                    <h2 className="text-sm font-semibold text-ink">Dispatch outbound referral</h2>
                    {verifiedOrgs.length === 0 ? (
                      <p className="text-xs text-muted">No verified partner organizations yet. Approve a partner in Governance first.</p>
                    ) : (
                      <>
                        <select value={refOrgId} onChange={(e) => setRefOrgId(e.target.value)} className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none">
                          {verifiedOrgs.map((o) => (
                            <option key={o.id} value={o.id}>{o.name}</option>
                          ))}
                        </select>
                        <input value={refCategory} onChange={(e) => setRefCategory(e.target.value)} className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none" />
                        <input value={refLocation} onChange={(e) => setRefLocation(e.target.value)} placeholder="Desk / wing location" className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none" />
                        <textarea required rows={3} value={refDesc} onChange={(e) => setRefDesc(e.target.value)} placeholder="Minimal scoped verification request..." className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none" />
                        <button type="submit" className="px-4 py-2 text-xs font-medium text-white bg-accent rounded-lg cursor-pointer">Send referral</button>
                      </>
                    )}
                  </form>

                  <div className="lg:col-span-7 rounded-xl border border-line bg-panel divide-y divide-line">
                    {referrals.length === 0 ? (
                      <p className="p-8 text-center text-sm text-muted">No referrals on this case.</p>
                    ) : (
                      referrals.map((r) => (
                        <div key={r.id} className="p-4 space-y-2">
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                            <span className="font-semibold text-ink">{r.organization_name} · {r.direction}</span>
                            <select
                              value={r.status}
                              onChange={(e) => reviewReferral(r.id, e.target.value)}
                              className="rounded border border-line bg-canvas px-2 py-1 text-[11px] font-medium text-ink outline-none cursor-pointer"
                            >
                              <option value="submitted">submitted</option>
                              <option value="under_review">under_review</option>
                              <option value="more_information_requested">more_information_requested</option>
                              <option value="accepted_for_verification">accepted_for_verification</option>
                              <option value="rejected">rejected</option>
                              <option value="closed">closed</option>
                            </select>
                          </div>
                          <p className="text-xs text-muted">{r.description}</p>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}

              {/* Approvals */}
              {activeTab === 'approvals' && (
                <div className="grid gap-5 lg:grid-cols-12 animate-panel">
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      try {
                        await apiFetch('/approvals', {
                          method: 'POST',
                          body: {
                            caseId: activeCase.id,
                            resourceType: appType,
                            resourceId: activeCase.id,
                            requestedAction: appAction,
                            reason: appReason,
                            requiredApprovals: 2,
                          },
                        });
                        setAppAction('');
                        setAppReason('');
                        onNotify('Approval requested', 'Queued for two distinct supervisor signatures.', 'success');
                        await loadCaseDetails();
                        await loadWorkspaceLists();
                      } catch (err) {
                        onNotify('Request failed', err instanceof ApiError ? err.message : 'Unable to submit.', 'warning');
                      }
                    }}
                    className="lg:col-span-5 rounded-xl border border-line bg-panel p-5 space-y-3 h-fit"
                  >
                    <h2 className="text-sm font-semibold text-ink">Request two-person approval</h2>
                    <input required value={appAction} onChange={(e) => setAppAction(e.target.value)} placeholder="Action requiring approval *" className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none" />
                    <select value={appType} onChange={(e) => setAppType(e.target.value)} className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none">
                      <option value="public_advisory">public_advisory</option>
                      <option value="referral_share">referral_share</option>
                      <option value="evidence_escalation">evidence_escalation</option>
                      <option value="case_closure">case_closure</option>
                    </select>
                    <textarea required rows={3} value={appReason} onChange={(e) => setAppReason(e.target.value)} placeholder="Justification & uncertainty context *" className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none" />
                    <button type="submit" className="px-4 py-2 text-xs font-medium text-white bg-accent rounded-lg cursor-pointer">Submit request</button>
                  </form>

                  <div className="lg:col-span-7 rounded-xl border border-line bg-panel divide-y divide-line">
                    {approvals.length === 0 ? (
                      <p className="p-8 text-center text-sm text-muted">No approval requests on this case.</p>
                    ) : (
                      approvals.map((a) => (
                        <div key={a.id} className="p-4 space-y-2">
                          <div className="flex justify-between text-xs">
                            <span className="font-semibold text-ink">{a.requested_action}</span>
                            <span className="font-mono tabular-nums text-muted capitalize">
                              {(a.decisions || []).filter((d: any) => d.decision === 'approved').length}/{a.required_approvals} · {a.status}
                            </span>
                          </div>
                          <p className="text-xs text-muted">{a.reason}</p>
                        </div>
                      ))
                    )}
                  </div>
                  <div className="lg:col-span-12">
                    <CaseAnnouncementsPanel
                      caseId={activeCase.id}
                      caseCategory={activeCase.category}
                      userRole={user?.role || 'responder'}
                      onNotify={onNotify}
                    />
                  </div>
                </div>
              )}

              {/* Filterable Timeline & Public Sightings Contact Log */}
              {activeTab === 'timeline' && (
                <div className="space-y-5 animate-panel">
                  <div className="rounded-xl border border-line bg-panel overflow-hidden">
                    <div className="px-5 py-3 border-b border-line flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h2 className="text-sm font-semibold text-ink">Public sightings &amp; contact log</h2>
                        <p className="text-[11px] text-muted">
                          Unverified sightings submitted via the Public Portal and direct-contact deep-link events (WhatsApp / SIM Call).
                        </p>
                      </div>
                      <span className="font-mono text-xs text-muted">{sightings.length} recorded</span>
                    </div>
                    {sightings.length === 0 ? (
                      <p className="p-6 text-center text-xs text-muted">No public sightings recorded for this case yet.</p>
                    ) : (
                      <div className="divide-y divide-line">
                        {sightings.map((s) => (
                          <div key={s.id} className="px-5 py-4 space-y-2 text-xs">
                            <div className="flex flex-wrap items-start justify-between gap-2">
                              <div>
                                <div className="font-semibold text-ink">
                                  {s.location_text}
                                  {s.sighting_time_text ? (
                                    <span className="font-normal text-muted"> · Noted {s.sighting_time_text}</span>
                                  ) : null}
                                </div>
                                <div className="text-[11px] text-muted mt-0.5">
                                  Submitted by <span className="text-ink font-medium">{s.finder_name || 'Anonymous finder'}</span>
                                  {s.finder_contact ? ` (${s.finder_contact})` : ''}
                                  {s.reviewed_by_name ? ` · Reviewed by ${s.reviewed_by_name}` : ''}
                                </div>
                              </div>
                              <div className="flex items-center gap-2">
                                <select
                                  aria-label="Sighting verification status"
                                  value={s.verification_status || 'unverified'}
                                  onChange={(e) => reviewSighting(s.id, e.target.value)}
                                  className="rounded-md border border-line bg-canvas px-2 py-1 text-[11px] font-medium text-ink outline-none cursor-pointer"
                                >
                                  <option value="unverified">Unverified</option>
                                  <option value="under_review">Under review</option>
                                  <option value="verified">Verified</option>
                                  <option value="dismissed">Dismissed</option>
                                </select>
                                <span className="font-mono tabular-nums text-muted text-[11px]">
                                  {new Date(s.created_at).toLocaleString()}
                                </span>
                              </div>
                            </div>
                            <p className="text-xs text-ink/90 leading-relaxed">{s.description}</p>
                            {s.has_photo && (
                              <div className="flex flex-wrap items-center gap-2 pt-1">
                                <button
                                  type="button"
                                  onClick={() => setCompareSighting(s)}
                                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-accent/40 bg-accent-soft/50 text-accent text-[11px] font-semibold hover:bg-accent-soft cursor-pointer"
                                >
                                  <SearchCheck className="h-3.5 w-3.5" />
                                  <span>Compare sighting photo side-by-side</span>
                                </button>
                              </div>
                            )}
                            <div className="flex flex-wrap items-center gap-3 pt-1 text-[11px]">
                              {typeof s.latitude === 'number' && typeof s.longitude === 'number' && (
                                <button
                                  type="button"
                                  onClick={() => setActiveTab('map')}
                                  className="inline-flex items-center gap-1 text-accent hover:underline font-mono cursor-pointer"
                                >
                                  <MapPin className="h-3.5 w-3.5" />
                                  <span>{s.latitude.toFixed(4)}, {s.longitude.toFixed(4)} · View map</span>
                                </button>
                              )}
                              <span
                                className={`inline-flex items-center gap-1.5 ${
                                  s.whatsapp_initiated_at ? 'text-[#1D6E68] dark:text-[#64C2BD] font-medium' : 'text-muted'
                                }`}
                              >
                                <MessageCircle className="h-3.5 w-3.5" />
                                {s.whatsapp_initiated_at
                                  ? `WhatsApp initiated ${new Date(s.whatsapp_initiated_at).toLocaleString()}`
                                  : 'WhatsApp not initiated'}
                              </span>
                              <span
                                className={`inline-flex items-center gap-1.5 ${
                                  s.call_initiated_at ? 'text-[#2B6E8C] dark:text-[#7BB8D6] font-medium' : 'text-muted'
                                }`}
                              >
                                <Phone className="h-3.5 w-3.5" />
                                {s.call_initiated_at
                                  ? `SIM call initiated ${new Date(s.call_initiated_at).toLocaleString()}`
                                  : 'SIM call not initiated'}
                              </span>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="rounded-xl border border-line bg-panel overflow-hidden">
                    <div className="px-5 py-3 border-b border-line flex flex-wrap items-center justify-between gap-2">
                      <h2 className="text-sm font-semibold text-ink">Case event history</h2>
                      <div className="flex flex-wrap gap-1">
                        <button
                          type="button"
                          onClick={() => setTimelineFilter('all')}
                          className={`px-2.5 py-1 text-xs rounded-md cursor-pointer ${timelineFilter === 'all' ? 'bg-accent-soft text-accent font-medium' : 'text-muted hover:text-ink'}`}
                        >
                          All
                        </button>
                        {timelineTypes.map((tp) => (
                          <button
                            key={tp}
                            type="button"
                            onClick={() => setTimelineFilter(tp)}
                            className={`px-2.5 py-1 text-xs rounded-md capitalize cursor-pointer ${timelineFilter === tp ? 'bg-accent-soft text-accent font-medium' : 'text-muted hover:text-ink'}`}
                          >
                            {tp.replace(/_/g, ' ')}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="divide-y divide-line">
                      {filteredTimeline.length === 0 ? (
                        <p className="p-8 text-center text-xs text-muted">No timeline events found.</p>
                      ) : (
                        filteredTimeline.map((evt) => (
                          <div key={evt.id} className="px-5 py-3.5 flex flex-wrap justify-between gap-2 text-xs">
                            <div>
                              <div className="text-muted capitalize">
                                {evt.event_type.replace(/_/g, ' ')} · <span className="text-ink font-medium">{evt.actor_label}</span>
                              </div>
                              <div className="text-sm text-ink mt-0.5">{evt.summary}</div>
                            </div>
                            <span className="font-mono tabular-nums text-muted">{new Date(evt.created_at).toLocaleString()}</span>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                </div>
              )}

              {/* Interactive Map with Coordinate Picker */}
              {activeTab === 'map' && (
                <EvidenceMap
                  center={[Number(activeCase.latitude || 31.52), Number(activeCase.longitude || 74.35)]}
                  evidence={evidence as MapEvidenceItem[]}
                  onSelect={(item) => setInspectedEv(evidence.find((e) => e.id === item.id) || item)}
                  pickMode={showAddEv}
                  pickedCoords={evCoords}
                  onPickCoords={(coords) => {
                    setEvCoords(coords);
                    onNotify('Coordinates captured', `${coords.lat}, ${coords.lng}`, 'info');
                  }}
                />
              )}
            </>
          )}
        </section>
      </div>

      {/* Evidence Detail Slide Drawer */}
      <SlideDrawer
        open={Boolean(inspectedEv)}
        onClose={() => setInspectedEv(null)}
        title={inspectedEv?.title || ''}
        subtitle={inspectedEv ? `${inspectedEv.id} · ${inspectedEv.source_type}` : undefined}
      >
        {inspectedEv && (
          <>
            <p className="text-sm text-ink leading-relaxed">{inspectedEv.description}</p>
            <div className="grid grid-cols-2 gap-3 py-3 border-y border-line text-xs">
              <div><div className="text-muted">Source</div><div className="font-medium text-ink">{inspectedEv.source_label}</div></div>
              <div><div className="text-muted">Location label</div><div className="font-medium capitalize text-ink">{inspectedEv.location_label}</div></div>
              <div><div className="text-muted">Status</div><div className="font-medium capitalize text-ink">{inspectedEv.verification_status?.replace(/_/g, ' ')}</div></div>
              <div><div className="text-muted">Reliability note</div><div className="font-medium text-ink">{inspectedEv.reliability_note}</div></div>
            </div>
            <div className="space-y-2">
              <div className="text-xs font-medium text-muted">Review decision</div>
              <div className="flex flex-wrap gap-2">
                {(['verified', 'contradicted', 'under_verification', 'rejected'] as const).map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => reviewEvidence(inspectedEv.id, st)}
                    className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium border border-line rounded-md hover:bg-subtle capitalize cursor-pointer"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5 text-accent" />
                    <span>{st.replace(/_/g, ' ')}</span>
                  </button>
                ))}
              </div>
            </div>
          </>
        )}
      </SlideDrawer>

      {/* Task Detail Slide Drawer */}
      <SlideDrawer
        open={Boolean(inspectedTask)}
        onClose={() => setInspectedTask(null)}
        title={inspectedTask?.title || ''}
        subtitle={inspectedTask ? `${inspectedTask.priority} priority · ${inspectedTask.approval_level || 'none'} approval` : undefined}
      >
        {inspectedTask && (
          <>
            <p className="text-sm text-ink leading-relaxed">{inspectedTask.description || inspectedTask.priority_reason || 'No description provided.'}</p>
            {inspectedTask.priority_reason && (
              <div className="text-xs text-muted border-y border-line py-3">
                <span className="font-medium text-ink">Priority rationale: </span>
                {inspectedTask.priority_reason}
              </div>
            )}
            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-muted">Task status</label>
              <select
                value={inspectedTask.status}
                onChange={(e) => moveTask(inspectedTask.id, e.target.value)}
                className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none"
              >
                <option value="proposed">proposed</option>
                <option value="assigned">assigned</option>
                <option value="in_progress">in_progress</option>
                <option value="blocked">blocked</option>
                <option value="completed">completed</option>
                <option value="rejected">rejected</option>
              </select>
            </div>
          </>
        )}
      </SlideDrawer>

      {/* Edit Case Details Drawer */}
      <SlideDrawer
        open={editCaseOpen}
        onClose={() => setEditCaseOpen(false)}
        title="Edit case details"
        subtitle={activeCase?.case_reference}
      >
        <form onSubmit={saveCaseEdits} className="space-y-4">
          <label className="block space-y-1">
            <span className="text-xs font-medium text-ink">Last-known location text</span>
            <input value={editLocation} onChange={(e) => setEditLocation(e.target.value)} className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none" />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="block space-y-1">
              <span className="text-xs font-medium text-ink">Location label</span>
              <select value={editLocLabel} onChange={(e) => setEditLocLabel(e.target.value)} className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none">
                <option value="reported">reported</option>
                <option value="approximate">approximate</option>
                <option value="verified">verified</option>
                <option value="unknown">unknown</option>
              </select>
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-medium text-ink">Uncertainty level</span>
              <select value={editUncertainty} onChange={(e) => setEditUncertainty(e.target.value)} className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none">
                <option value="low">low</option>
                <option value="moderate">moderate</option>
                <option value="high">high</option>
              </select>
            </label>
          </div>
          <label className="block space-y-1">
            <span className="text-xs font-medium text-ink">Case narrative</span>
            <textarea rows={5} value={editDesc} onChange={(e) => setEditDesc(e.target.value)} className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none" />
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setEditCaseOpen(false)} className="px-4 py-2 text-xs border border-line rounded-lg text-ink hover:bg-subtle cursor-pointer">Cancel</button>
            <button type="submit" className="px-4 py-2 text-xs font-medium text-white bg-accent hover:bg-accent-hover rounded-lg cursor-pointer">Save changes</button>
          </div>
        </form>
      </SlideDrawer>

      {/* Open a New Case Slide Drawer */}
      <SlideDrawer
        open={showNewCase}
        onClose={() => setShowNewCase(false)}
        title="Open a new case"
        subtitle="Create a coordinated response record with explicit uncertainty tracking."
      >
        <form onSubmit={createDirectCase} className="space-y-4">
          <label className="block space-y-1">
            <span className="text-xs font-medium text-ink">Subject name or temporary label *</span>
            <input
              required
              value={newCaseName}
              onChange={(e) => setNewCaseName(e.target.value)}
              placeholder="e.g., Unconfirmed adult male near station"
              className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-sm text-ink outline-none"
            />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="block space-y-1">
              <span className="text-xs font-medium text-ink">Approximate age</span>
              <input
                value={newCaseAge}
                onChange={(e) => setNewCaseAge(e.target.value)}
                placeholder="e.g., 30s or Unknown"
                className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-medium text-ink">Location certainty</span>
              <select
                value={newCaseLocLabel}
                onChange={(e) => setNewCaseLocLabel(e.target.value)}
                className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none"
              >
                <option value="reported">reported</option>
                <option value="approximate">approximate</option>
                <option value="verified">verified</option>
                <option value="unknown">unknown</option>
              </select>
            </label>
          </div>
          <label className="block space-y-1">
            <span className="text-xs font-medium text-ink">Last-known location or area</span>
            <input
              value={newCaseLoc}
              onChange={(e) => setNewCaseLoc(e.target.value)}
              placeholder="Area, landmark, or transit corridor"
              className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none"
            />
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-medium text-ink">Initial narrative &amp; source provenance *</span>
            <textarea
              required
              minLength={5}
              rows={4}
              value={newCaseDesc}
              onChange={(e) => setNewCaseDesc(e.target.value)}
              placeholder="Record facts separately from assumptions. Mention what still requires verification..."
              className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none"
            />
          </label>
          <div className="space-y-2">
            <span className="text-xs font-medium text-ink">Explicit unknowns (toggle any that apply)</span>
            <div className="flex flex-wrap gap-1.5">
              {COMMON_UNKNOWNS.map((u) => {
                const active = newCaseUnknowns.includes(u);
                return (
                  <button
                    key={u}
                    type="button"
                    onClick={() =>
                      setNewCaseUnknowns((prev) =>
                        prev.includes(u) ? prev.filter((item) => item !== u) : [...prev, u],
                      )
                    }
                    className={`px-2.5 py-1 text-[11px] rounded-md border transition-colors cursor-pointer ${
                      active
                        ? 'border-accent bg-accent-soft text-accent font-medium'
                        : 'border-line bg-canvas text-muted hover:text-ink'
                    }`}
                  >
                    {u}
                  </button>
                );
              })}
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-line">
            <button
              type="button"
              onClick={() => setShowNewCase(false)}
              className="px-4 py-2 text-xs border border-line rounded-lg text-ink hover:bg-subtle cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-5 py-2 text-xs font-semibold text-white bg-accent hover:bg-accent-hover rounded-lg cursor-pointer"
            >
              Open case
            </button>
          </div>
        </form>
      </SlideDrawer>

      {activeCase && (
        <>
          <SlideDrawer
            open={Boolean(compareSighting)}
            onClose={() => setCompareSighting(null)}
            title="Side-by-side photo comparison"
            subtitle={compareSighting ? `${activeCase.case_reference} · Sighting near ${compareSighting.location_text}` : undefined}
          >
            {compareSighting && (
              <div className="space-y-4 text-xs">
                <div className="rounded-lg border border-amber-warn/35 bg-subtle/60 p-3 text-ink leading-relaxed">
                  <strong className="font-semibold">Human verification required:</strong> Visual comparison supports triage only and never confirms identity automatically.
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-2">
                    <div className="text-[11px] font-semibold uppercase tracking-wide text-muted">
                      Official case photo
                    </div>
                    {activeCase.has_photo ? (
                      <CaseSubjectPhoto
                        caseId={activeCase.id}
                        hasPhoto={true}
                        photoVersion={photoVersion}
                        alt={activeCase.person_name || 'Case subject'}
                        className="w-full h-64 rounded-xl object-contain border border-line bg-subtle"
                      />
                    ) : (
                      <div className="h-64 rounded-xl border border-dashed border-line bg-subtle flex items-center justify-center text-muted px-4 text-center">
                        No official subject photo attached to this case yet.
                      </div>
                    )}
                    <div className="text-[11px] text-muted">
                      {activeCase.person_name} · Age {activeCase.approximate_age}
                    </div>
                  </div>
                  <div className="space-y-2">
                    <div className="text-[11px] font-semibold uppercase tracking-wide text-muted">
                      Reported sighting photo
                    </div>
                    <SightingAuthPhoto
                      sightingId={compareSighting.id}
                      alt="Reported sighting"
                    />
                    <div className="text-[11px] text-muted">
                      {compareSighting.location_text} · {new Date(compareSighting.created_at).toLocaleString()}
                    </div>
                  </div>
                </div>
                <div className="rounded-lg border border-line bg-canvas p-3 space-y-1">
                  <div className="font-semibold text-ink">Finder note</div>
                  <p className="text-muted leading-relaxed">{compareSighting.description}</p>
                </div>
                <div className="flex flex-wrap justify-end gap-2 pt-3 border-t border-line">
                  <button
                    type="button"
                    onClick={async () => {
                      await reviewSighting(compareSighting.id, 'dismissed');
                      setCompareSighting(null);
                    }}
                    className="px-3.5 py-2 rounded-lg border border-line text-ink hover:bg-subtle cursor-pointer"
                  >
                    Dismiss sighting
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await reviewSighting(compareSighting.id, 'under_review');
                      setCompareSighting(null);
                    }}
                    className="px-3.5 py-2 rounded-lg border border-accent/40 text-accent hover:bg-accent-soft/50 cursor-pointer"
                  >
                    Mark under review
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await reviewSighting(compareSighting.id, 'verified');
                      setCompareSighting(null);
                    }}
                    className="px-4 py-2 rounded-lg bg-accent hover:bg-accent-hover text-white font-semibold cursor-pointer"
                  >
                    Mark verified match
                  </button>
                </div>
              </div>
            )}
          </SlideDrawer>
          {posterOpen && (
            <Suspense fallback={null}>
              <PosterGeneratorModal
                open={posterOpen}
                onClose={() => setPosterOpen(false)}
                caseData={{
                  reference: activeCase.case_reference,
                  personName: activeCase.person_name,
                  approximateAge: activeCase.approximate_age,
                  lastKnownLocation: activeCase.last_known_location_text,
                  lastKnownAt: activeCase.last_known_at,
                  description: activeCase.description,
                  authPhotoCaseId: activeCase.id,
                  hasSavedPhoto: Boolean(activeCase.has_photo),
                }}
              />
            </Suspense>
          )}
          <DuplicateCheckModal
            open={dupCheckOpen}
            onClose={() => setDupCheckOpen(false)}
            excludeId={activeCase.id}
            initial={{
              personName: activeCase.person_name || '',
              approximateAge: activeCase.approximate_age || '',
              locationText: activeCase.last_known_location_text || '',
              description: activeCase.description || '',
            }}
            onOpenCase={(id) => onSelectCaseId(id)}
            onNotify={onNotify}
          />
          {lifecycleModal && (
            <CaseClosureModal
              open={Boolean(lifecycleModal)}
              mode={lifecycleModal}
              caseId={activeCase.id}
              caseReference={activeCase.case_reference}
              currentStatus={activeCase.status}
              onClose={() => setLifecycleModal(null)}
              onCompleted={async (res) => {
                onNotify('Case lifecycle updated', res.message, 'success');
                await loadCaseDetails();
                await loadWorkspaceLists();
              }}
            />
          )}
        </>
      )}
    </div>
  );
}
