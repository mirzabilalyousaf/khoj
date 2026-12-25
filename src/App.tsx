import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  BarChart3,
  Bell,
  Building2,
  CheckCheck,
  CheckSquare,
  ChevronRight,
  Eye,
  FilePlus2,
  Globe,
  HandHeart,
  History,
  Home,
  Inbox,
  KeyRound,
  Keyboard,
  Landmark,
  Layers,
  LogIn,
  LogOut,
  Megaphone,
  Menu,
  Mic,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  PhoneCall,
  Search,
  ShieldCheck,
  Sun,
  Users,
  Volume2,
  X,
} from 'lucide-react';
import { COPY, type Language } from './i18n';
import { apiFetch, ApiError, setAuthToken, subscribeRealtime } from './lib/api';
import { ToastStack, type ToastMessage } from './components/ToastStack';
import { ShortcutLegendModal, SlideDrawer } from './components/InteractivePrimitives';
import { VoiceAssistant, type PublicTabTarget } from './components/VoiceAssistant';
import { EasyModeView } from './components/EasyModeView';
import { OfflineStatusBanner, PWAInstallButton } from './components/PWAControls';
import { QuickQrTipModal } from './components/QuickQrTipModal';
import { PublicPortalView, type PublicPageId } from './portals/PublicPortalView';

const ResponderPortalView = lazy(() =>
  import('./portals/ResponderPortalView').then((m) => ({ default: m.ResponderPortalView })),
);
const SupervisorPortalView = lazy(() =>
  import('./portals/SupervisorPortalView').then((m) => ({ default: m.SupervisorPortalView })),
);
const PartnerPortalView = lazy(() =>
  import('./portals/PartnerPortalView').then((m) => ({ default: m.PartnerPortalView })),
);
const AnalyticsDashboardView = lazy(() =>
  import('./portals/AnalyticsDashboardView').then((m) => ({ default: m.AnalyticsDashboardView })),
);
const DirectoryView = lazy(() =>
  import('./portals/DirectoryView').then((m) => ({ default: m.DirectoryView })),
);
const ReportIntakeView = lazy(() =>
  import('./portals/WorkspaceViews').then((m) => ({ default: m.ReportIntakeView })),
);
const GlobalReferralsView = lazy(() =>
  import('./portals/WorkspaceViews').then((m) => ({ default: m.GlobalReferralsView })),
);
const GlobalTasksView = lazy(() =>
  import('./portals/WorkspaceViews').then((m) => ({ default: m.GlobalTasksView })),
);

type SectionId =
  | 'cases'
  | 'intake'
  | 'referrals'
  | 'tasks'
  | 'approvals'
  | 'analytics'
  | 'directory'
  | 'institutions'
  | 'volunteers'
  | 'agents'
  | 'audit'
  | 'users'
  | 'public'
  | 'partner';

interface AuthUser {
  id: string;
  email: string;
  fullName: string;
  role: string;
  accountStatus: string;
  organizationId: string | null;
  organizationName: string | null;
  organizationStatus: string | null;
  isDemo: boolean;
}

interface NotificationRow {
  id: string;
  title: string;
  body: string;
  severity: string;
  is_read: number;
  created_at: string;
}

interface PaletteCase {
  id: string;
  case_reference: string;
  person_name: string;
  status: string;
}

interface LiveSummary {
  assignedCases?: number;
  reportsAwaiting?: number;
  evidenceAwaiting?: number;
  tasksInProgress?: number;
  referralsAwaiting?: number;
  pendingApprovals?: number;
}

function roleDisplay(role: string): string {
  switch (role) {
    case 'responder':
      return 'Responder';
    case 'supervisor':
      return 'Supervisor';
    case 'admin':
      return 'Admin';
    case 'partner_user':
      return 'Partner';
    case 'public_user':
      return 'Public';
    default:
      return role;
  }
}

function KhojHexMark() {
  return (
    <svg
      width="34"
      height="34"
      viewBox="0 0 36 36"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className="shrink-0"
    >
      <path
        d="M18 2.5L31.5 10.25V25.75L18 33.5L4.5 25.75V10.25L18 2.5Z"
        stroke="#64C2BD"
        strokeWidth="2.1"
        fill="#1F4549"
      />
      <path
        d="M18 8.5L26 13.1V22.9L18 27.5L10 22.9V13.1L18 8.5Z"
        stroke="#8BD6D2"
        strokeWidth="1.5"
        fill="#163236"
      />
      <circle cx="18" cy="18" r="2.75" fill="#64C2BD" />
    </svg>
  );
}

const SECTION_META: Record<SectionId, { label: string; group: 'Workspace' | 'Portals' }> = {
  cases: { label: 'Case intelligence', group: 'Workspace' },
  intake: { label: 'Report intake', group: 'Workspace' },
  referrals: { label: 'Referrals', group: 'Workspace' },
  tasks: { label: 'Verification tasks', group: 'Workspace' },
  approvals: { label: 'Approval queue', group: 'Workspace' },
  analytics: { label: 'Analytics & SLA', group: 'Workspace' },
  directory: { label: 'Emergency directory', group: 'Portals' },
  institutions: { label: 'Institutions', group: 'Workspace' },
  volunteers: { label: 'Volunteers & Alerts', group: 'Workspace' },
  agents: { label: 'Agent monitoring', group: 'Workspace' },
  audit: { label: 'Audit history', group: 'Workspace' },
  public: { label: 'Public intake', group: 'Portals' },
  partner: { label: 'Partner portal', group: 'Portals' },
  users: { label: 'Users & access', group: 'Portals' },
};

const PUBLIC_PAGE_PATHS: Record<PublicPageId, string> = {
  home: '/',
  alerts: '/alerts',
  report: '/report',
  spotted: '/spotted',
  status: '/status',
  partner: '/partner',
  impact: '/impact',
  privacy: '/privacy',
};

const PUBLIC_PAGE_LABELS: Record<PublicPageId, { en: string; ur: string }> = {
  home: { en: 'Home', ur: 'ہوم' },
  alerts: { en: 'Active Alerts', ur: 'فعال الرٹس' },
  report: { en: 'File a Report', ur: 'رپورٹ درج کریں' },
  spotted: { en: 'Spotted Someone', ur: 'کسی کو دیکھا؟' },
  status: { en: 'Check Status', ur: 'اسٹیٹس چیک' },
  partner: { en: 'Partner Apply', ur: 'پارٹنر درخواست' },
  impact: { en: 'Community & Impact', ur: 'کمیونٹی و شفافیت' },
  privacy: { en: 'Privacy & Safety', ur: 'رازداری و تحفظ' },
};

function parseLocationRoute(): { section: SectionId; publicPage: PublicPageId } {
  try {
    const path = window.location.pathname.replace(/\/+$/, '') || '/';
    const params = new URLSearchParams(window.location.search);
    if (params.get('ref') && /^KHOJ-/i.test(params.get('ref')!.trim())) {
      return { section: 'public', publicPage: 'status' };
    }
    if (path === '/directory') return { section: 'directory', publicPage: 'home' };
    if (path === '/alerts') return { section: 'public', publicPage: 'alerts' };
    if (path === '/report') return { section: 'public', publicPage: 'report' };
    if (path === '/spotted') return { section: 'public', publicPage: 'spotted' };
    if (path === '/status') return { section: 'public', publicPage: 'status' };
    if (path === '/partner') return { section: 'public', publicPage: 'partner' };
    if (path === '/impact') return { section: 'public', publicPage: 'impact' };
    if (path === '/privacy') return { section: 'public', publicPage: 'privacy' };
    return { section: 'public', publicPage: 'home' };
  } catch {
    return { section: 'public', publicPage: 'home' };
  }
}

export default function App() {
  const initialRoute = useMemo(() => parseLocationRoute(), []);
  const [section, setSection] = useState<SectionId>(initialRoute.section);
  const [publicPage, setPublicPage] = useState<PublicPageId>(initialRoute.publicPage);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('khoj_sidebar_collapsed') === '1';
    } catch {
      return false;
    }
  });
  const [lang, setLang] = useState<Language>(() => {
    try {
      return window.localStorage.getItem('khoj_lang') === 'ur' ? 'ur' : 'en';
    } catch {
      return 'en';
    }
  });
  const [dark, setDark] = useState<boolean>(() => {
    try {
      const saved = window.localStorage.getItem('khoj_theme');
      if (saved === 'dark') return true;
      if (saved === 'light') return false;
      return Boolean(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
    } catch {
      return false;
    }
  });
  const [easyMode, setEasyMode] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('khoj_easy_mode') === '1';
    } catch {
      return false;
    }
  });
  const t = COPY[lang];

  const updateEasyMode = useCallback((next: boolean) => {
    setEasyMode(next);
    try {
      window.localStorage.setItem('khoj_easy_mode', next ? '1' : '0');
    } catch {
      // ignore storage restrictions
    }
  }, []);

  const [needsBootstrap, setNeedsBootstrap] = useState(false);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [initializing, setInitializing] = useState(true);
  const [realtimeLive, setRealtimeLive] = useState(false);

  const toggleSidebarCollapse = useCallback(() => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem('khoj_sidebar_collapsed', next ? '1' : '0');
      } catch {
        // ignore storage restrictions
      }
      return next;
    });
  }, []);

  const [selectedCaseId, setSelectedCaseId] = useState<string | null>(null);
  const [publicTabRequest, setPublicTabRequest] = useState<{
    tab: PublicTabTarget;
    step?: 1 | 2 | 3 | 4;
    tick: number;
  } | null>(null);
  const [realtimeTick, setRealtimeTick] = useState(0);
  const [summary, setSummary] = useState<LiveSummary | null>(null);

  const [notifications, setNotifications] = useState<NotificationRow[]>([]);
  const [notifOpen, setNotifOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login');
  const [authName, setAuthName] = useState('');
  const [authEmail, setAuthEmail] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [paletteOpen, setPaletteOpen] = useState(false);
  const [qrTipRef, setQrTipRef] = useState<string | null>(() => {
    try {
      const tip = new URLSearchParams(window.location.search).get('tip');
      return tip && tip.trim().length >= 3 ? tip.trim() : null;
    } catch {
      return null;
    }
  });
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [paletteQuery, setPaletteQuery] = useState('');
  const [paletteCases, setPaletteCases] = useState<PaletteCase[]>([]);
  const [paletteIndex, setPaletteIndex] = useState(0);
  const accountRef = useRef<HTMLDivElement | null>(null);

  const notify = useCallback(
    (title: string, detail?: string, tone: 'info' | 'success' | 'warning' = 'info') => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setToasts((prev) => [...prev.slice(-3), { id, title, detail, tone }]);
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((item) => item.id !== id));
      }, 4500);
    },
    [],
  );

  const openPublicPage = useCallback((page: PublicPageId, step?: 1 | 2 | 3 | 4) => {
    setPublicPage(page);
    setSection('public');
    setMobileNavOpen(false);
    if (page !== 'home' && step) {
      setPublicTabRequest({ tab: page as PublicTabTarget, step, tick: Date.now() });
    }
    try {
      const targetPath = PUBLIC_PAGE_PATHS[page];
      if (window.location.pathname !== targetPath) {
        window.history.pushState({}, '', targetPath);
      }
    } catch {
      // ignore history restrictions
    }
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, []);

  const navigate = useCallback((target: SectionId) => {
    if (target === 'public') {
      openPublicPage('home');
      return;
    }
    setSection(target);
    setMobileNavOpen(false);
    if (target === 'directory') {
      try {
        if (window.location.pathname !== '/directory') {
          window.history.pushState({}, '', '/directory');
        }
      } catch {
        // ignore history restrictions
      }
    }
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, [openPublicPage]);

  // Sync browser Back/Forward navigation with active page
  useEffect(() => {
    const onPopState = () => {
      const route = parseLocationRoute();
      setSection(route.section);
      setPublicPage(route.publicPage);
      window.scrollTo({ top: 0, behavior: 'auto' });
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const openCaseById = useCallback((caseId: string) => {
    setSelectedCaseId(caseId);
    setSection('cases');
    setMobileNavOpen(false);
  }, []);

  // Language / RTL sync + persistence
  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'ur' ? 'rtl' : 'ltr';
    try {
      window.localStorage.setItem('khoj_lang', lang);
    } catch {
      // ignore
    }
  }, [lang]);

  // Theme sync + persistence
  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
    try {
      window.localStorage.setItem('khoj_theme', dark ? 'dark' : 'light');
    } catch {
      // ignore
    }
  }, [dark]);

  // Outside click closes account dropdown
  useEffect(() => {
    if (!accountOpen) return;
    const onDown = (e: MouseEvent) => {
      if (accountRef.current && !accountRef.current.contains(e.target as Node)) {
        setAccountOpen(false);
      }
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [accountOpen]);

  // Global keyboard shortcuts (Ctrl/Cmd+K, ?, [, Escape)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const typing =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((open) => !open);
        setPaletteQuery('');
        setPaletteIndex(0);
      } else if (!typing && e.key === '?') {
        e.preventDefault();
        setShortcutsOpen((open) => !open);
      } else if (!typing && e.key === '[') {
        e.preventDefault();
        toggleSidebarCollapse();
      } else if (e.key === 'Escape') {
        setPaletteOpen(false);
        setShortcutsOpen(false);
        setAccountOpen(false);
        setMobileNavOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [toggleSidebarCollapse]);

  // Load real cases for Command Palette when authorized user opens it
  useEffect(() => {
    if (!paletteOpen) return;
    const canSeeCases = user && (user.role === 'responder' || user.role === 'supervisor' || user.role === 'admin');
    if (!canSeeCases) {
      setPaletteCases([]);
      return;
    }
    apiFetch<PaletteCase[]>('/cases')
      .then((rows) => setPaletteCases(rows.slice(0, 12)))
      .catch(() => setPaletteCases([]));
  }, [paletteOpen, user]);

  const loadNotifications = useCallback(async () => {
    try {
      const data = await apiFetch<NotificationRow[]>('/notifications');
      setNotifications(data);
    } catch {
      // ignore if signed out
    }
  }, []);

  const loadSidebarSummary = useCallback(async () => {
    const authorized = user && (user.role === 'responder' || user.role === 'supervisor' || user.role === 'admin');
    if (!authorized) {
      setSummary(null);
      return;
    }
    try {
      const data = await apiFetch<LiveSummary>('/dashboard/summary');
      setSummary(data);
    } catch {
      // ignore
    }
  }, [user]);

  const openAuthModal = useCallback(
    (mode?: 'login' | 'register') => {
      setAuthMode(mode ?? (needsBootstrap ? 'register' : 'login'));
      setAuthError(null);
      setAuthModalOpen(true);
    },
    [needsBootstrap],
  );

  // Initial health check
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const health = await apiFetch<{ needsBootstrap?: boolean }>('/health');
        if (!active) return;
        setNeedsBootstrap(Boolean(health.needsBootstrap));
      } catch {
        if (active) {
          notify('Backend unavailable', 'Unable to reach KHOJ API service.', 'warning');
        }
      } finally {
        if (active) setInitializing(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [notify]);

  // Authenticated SSE subscription + live summary badges
  useEffect(() => {
    if (!user) {
      setNotifications([]);
      setSummary(null);
      setRealtimeLive(false);
      return;
    }
    loadNotifications();
    loadSidebarSummary();

    const unsubscribe = subscribeRealtime((eventType) => {
      if (eventType === 'connected') {
        setRealtimeLive(true);
        return;
      }
      setRealtimeTick((n) => n + 1);
      if (eventType === 'notification' || eventType === 'report_received' || eventType === 'approval_updated') {
        loadNotifications();
      }
    });

    return () => {
      setRealtimeLive(false);
      unsubscribe();
    };
  }, [user, loadNotifications, loadSidebarSummary]);

  useEffect(() => {
    if (user) {
      loadSidebarSummary();
    }
  }, [realtimeTick, user, loadSidebarSummary]);

  const handleMarkRead = async (id: string) => {
    try {
      await apiFetch(`/notifications/${id}/read`, { method: 'POST' });
      setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, is_read: 1 } : n)));
    } catch {
      // ignore
    }
  };

  const handleMarkAllRead = async () => {
    const unread = notifications.filter((n) => !n.is_read);
    await Promise.all(
      unread.map((n) => apiFetch(`/notifications/${n.id}/read`, { method: 'POST' }).catch(() => null)),
    );
    setNotifications((prev) => prev.map((n) => ({ ...n, is_read: 1 })));
  };

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setAuthBusy(true);
    try {
      const path = authMode === 'login' ? '/auth/login' : '/auth/register';
      const body =
        authMode === 'login'
          ? { email: authEmail, password: authPassword }
          : { fullName: authName, email: authEmail, password: authPassword };
      const res = await apiFetch<{ token: string; user: AuthUser }>(path, { method: 'POST', body });
      setAuthToken(res.token);
      setUser(res.user);
      if (authMode === 'register') {
        setNeedsBootstrap(false);
      }
      setAuthModalOpen(false);
      setAuthPassword('');
      setRealtimeTick((n) => n + 1);
      if (res.user.role === 'admin' || res.user.role === 'supervisor' || res.user.role === 'responder') {
        setSection('cases');
      } else if (res.user.role === 'partner_user') {
        setSection('partner');
      }
      notify(
        authMode === 'login' ? 'Signed in' : res.user.role === 'admin' ? 'Admin account created' : 'Account created',
        `${res.user.fullName} · ${roleDisplay(res.user.role)}`,
        'success',
      );
    } catch (err) {
      setAuthError(err instanceof ApiError ? err.message : 'Authentication failed.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleLogout = async () => {
    try {
      await apiFetch('/auth/logout', { method: 'POST' });
    } catch {
      // clear local token regardless
    }
    setAuthToken(null);
    setUser(null);
    setSummary(null);
    setNotifications([]);
    setNotifOpen(false);
    setAccountOpen(false);
    setSelectedCaseId(null);
    setSection('public');
    setRealtimeTick((n) => n + 1);
    notify('Signed out', 'Session cleared from memory.', 'info');
  };

  const unreadCount = notifications.filter((n) => !n.is_read).length;

  const workspaceNav: { id: SectionId; label: string; icon: typeof Layers; badge?: number }[] = [
    { id: 'cases', label: t.navCases, icon: Layers, badge: summary?.assignedCases },
    { id: 'intake', label: t.navIntake, icon: Inbox, badge: summary?.reportsAwaiting },
    { id: 'referrals', label: t.navReferrals, icon: Building2, badge: summary?.referralsAwaiting },
    { id: 'tasks', label: t.navTasks, icon: CheckSquare, badge: summary?.tasksInProgress },
    { id: 'approvals', label: t.navApprovals, icon: ShieldCheck, badge: summary?.pendingApprovals },
    { id: 'analytics', label: t.navAnalytics, icon: BarChart3 },
    { id: 'institutions', label: t.navInstitutions, icon: Landmark },
    ...(user?.role === 'supervisor' || user?.role === 'admin'
      ? [{ id: 'volunteers' as SectionId, label: lang === 'ur' ? 'رضاکار و الرٹس' : 'Volunteers & Alerts', icon: HandHeart }]
      : []),
    { id: 'agents', label: t.navAgents, icon: Activity },
    { id: 'audit', label: t.navAudit, icon: History },
  ];

  const publicPageNav: { id: PublicPageId; label: string; icon: typeof Home }[] = [
    { id: 'home', label: lang === 'ur' ? PUBLIC_PAGE_LABELS.home.ur : PUBLIC_PAGE_LABELS.home.en, icon: Home },
    { id: 'alerts', label: lang === 'ur' ? PUBLIC_PAGE_LABELS.alerts.ur : PUBLIC_PAGE_LABELS.alerts.en, icon: Megaphone },
    { id: 'report', label: lang === 'ur' ? PUBLIC_PAGE_LABELS.report.ur : PUBLIC_PAGE_LABELS.report.en, icon: FilePlus2 },
    { id: 'spotted', label: lang === 'ur' ? PUBLIC_PAGE_LABELS.spotted.ur : PUBLIC_PAGE_LABELS.spotted.en, icon: Eye },
    { id: 'status', label: lang === 'ur' ? PUBLIC_PAGE_LABELS.status.ur : PUBLIC_PAGE_LABELS.status.en, icon: KeyRound },
    { id: 'impact', label: lang === 'ur' ? PUBLIC_PAGE_LABELS.impact.ur : PUBLIC_PAGE_LABELS.impact.en, icon: HandHeart },
    { id: 'partner', label: lang === 'ur' ? PUBLIC_PAGE_LABELS.partner.ur : PUBLIC_PAGE_LABELS.partner.en, icon: Building2 },
    { id: 'privacy', label: lang === 'ur' ? PUBLIC_PAGE_LABELS.privacy.ur : PUBLIC_PAGE_LABELS.privacy.en, icon: ShieldCheck },
  ];

  const portalNav: { id: SectionId; label: string; icon: typeof Globe }[] = [
    { id: 'directory', label: t.navDirectory, icon: PhoneCall },
    { id: 'partner', label: t.navPartner, icon: Building2 },
    { id: 'users', label: t.navUsers, icon: Users },
  ];

  const paletteItems = useMemo(() => {
    const base = [
      ...Object.entries(SECTION_META).map(([id, meta]) => ({
        id: `nav-${id}`,
        label: meta.label,
        group: meta.group,
        run: () => navigate(id as SectionId),
      })),
      ...paletteCases.map((c) => ({
        id: `c-${c.id}`,
        label: `${c.case_reference} · ${c.person_name}`,
        group: 'Case',
        run: () => openCaseById(c.id),
      })),
      {
        id: 'pref-lang',
        label: `Switch language to ${lang === 'en' ? 'Urdu (RTL)' : 'English (LTR)'}`,
        group: 'Preference',
        run: () => setLang((p) => (p === 'en' ? 'ur' : 'en')),
      },
      {
        id: 'pref-easy',
        label: easyMode ? 'Exit Easy Mode (Full Website)' : 'Open Easy Mode (آسان موڈ — Big Buttons & Voice)',
        group: 'Preference',
        run: () => updateEasyMode(!easyMode),
      },
      {
        id: 'pref-theme',
        label: `Switch theme to ${dark ? 'Light' : 'Dark'}`,
        group: 'Preference',
        run: () => setDark((d) => !d),
      },
      user
        ? { id: 'acc-out', label: 'Sign Out', group: 'Account', run: () => void handleLogout() }
        : {
            id: 'acc-in',
            label: needsBootstrap ? 'Setup Initial Admin Account' : 'Sign In / Create Account',
            group: 'Account',
            run: () => openAuthModal(),
          },
    ];
    const q = paletteQuery.trim().toLowerCase();
    if (!q) return base;
    return base.filter(
      (item) => item.label.toLowerCase().includes(q) || item.group.toLowerCase().includes(q),
    );
  }, [paletteCases, paletteQuery, lang, dark, user, needsBootstrap, openAuthModal, navigate, openCaseById]);

  useEffect(() => {
    setPaletteIndex(0);
  }, [paletteQuery]);

  const activeMeta = SECTION_META[section];
  const localizedNavLabel =
    section === 'public'
      ? lang === 'ur'
        ? PUBLIC_PAGE_LABELS[publicPage].ur
        : PUBLIC_PAGE_LABELS[publicPage].en
      : [...workspaceNav, ...portalNav].find((item) => item.id === section)?.label || activeMeta.label;
  const localizedGroupLabel =
    section === 'public'
      ? lang === 'ur'
        ? 'عوامی پورٹل'
        : 'Public'
      : activeMeta.group === 'Workspace'
        ? t.navGroupWorkspace
        : t.navGroupPortals;
  const userInitial = user?.fullName?.trim()?.[0]?.toUpperCase() || 'A';

  const renderSidebarContent = (collapsed = false) => (
    <div className="flex flex-col h-full">
      {/* Brand Header */}
      <div className={`${collapsed ? 'px-3 justify-center' : 'px-5 justify-between'} pt-6 pb-5 flex items-center gap-2`}>
        <button
          type="button"
          onClick={() => navigate(user ? 'cases' : 'public')}
          className="flex items-center gap-3 text-start cursor-pointer"
          title="KHOJ Response Platform"
        >
          <KhojHexMark />
          {!collapsed && (
            <div className="leading-none">
              <div className="font-display font-bold text-[19px] tracking-[0.06em] text-white">KHOJ</div>
              <div className="text-[9.5px] font-medium tracking-[0.18em] text-[#8FB0B2] uppercase mt-1">
                Response Platform
              </div>
            </div>
          )}
        </button>
        {!collapsed && (
          <button
            type="button"
            onClick={() => setMobileNavOpen(false)}
            className="lg:hidden p-1.5 rounded-md text-[#9BB7B9] hover:text-white cursor-pointer"
            aria-label="Close navigation menu"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      {/* Navigation Lists — Public pages first for visitors, Workspace first for signed-in staff */}
      <nav className={`flex-1 overflow-y-auto sidebar-scroll ${collapsed ? 'px-2' : 'px-3'} pb-4 space-y-6`} aria-label="Workspace navigation">
        {(() => {
          const publicGroup = (
            <div key="public-pages">
              {!collapsed && (
                <p className="px-3 mb-2 text-[10px] font-semibold uppercase tracking-[0.18em] text-[#7D9FA2]">
                  {lang === 'ur' ? 'عوامی صفحات' : 'Pages'}
                </p>
              )}
              <div className="space-y-1">
                {publicPageNav.map((item) => {
                  const Icon = item.icon;
                  const active = section === 'public' && publicPage === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      title={collapsed ? item.label : undefined}
                      onClick={() => openPublicPage(item.id)}
                      className={`relative w-full flex items-center ${collapsed ? 'justify-center px-2' : 'justify-between px-3'} gap-2.5 py-2.5 rounded-lg text-[13.5px] font-medium transition-all cursor-pointer ${
                        active
                          ? 'bg-[#26494D] text-white shadow-xs ring-1 ring-white/10'
                          : 'text-[#B8CFD0] hover:bg-white/6 hover:text-white'
                      }`}
                    >
                      {active && (
                        <span
                          className="absolute start-0 top-2 bottom-2 w-[3px] rounded-e-full bg-[#64C2BD]"
                          aria-hidden="true"
                        />
                      )}
                      <span className={`flex items-center ${collapsed ? 'justify-center' : 'gap-3'} min-w-0`}>
                        <Icon
                          className={`h-[17px] w-[17px] shrink-0 ${active ? 'text-[#73CFCB]' : 'text-[#89A8AA]'}`}
                          aria-hidden="true"
                        />
                        {!collapsed && <span className="truncate">{item.label}</span>}
                      </span>
                      {!collapsed && active && (
                        <ChevronRight className="h-4 w-4 text-[#9AC0C2] shrink-0" aria-hidden="true" />
                      )}
                    </button>
                  );
                })}
                <button
                  type="button"
                  title={collapsed ? t.navDirectory : undefined}
                  onClick={() => navigate('directory')}
                  className={`relative w-full flex items-center ${collapsed ? 'justify-center px-2' : 'justify-between px-3'} gap-2.5 py-2.5 rounded-lg text-[13.5px] font-medium transition-all cursor-pointer ${
                    section === 'directory'
                      ? 'bg-[#26494D] text-white shadow-xs ring-1 ring-white/10'
                      : 'text-[#B8CFD0] hover:bg-white/6 hover:text-white'
                  }`}
                >
                  {section === 'directory' && (
                    <span
                      className="absolute start-0 top-2 bottom-2 w-[3px] rounded-e-full bg-[#64C2BD]"
                      aria-hidden="true"
                    />
                  )}
                  <span className={`flex items-center ${collapsed ? 'justify-center' : 'gap-3'} min-w-0`}>
                    <PhoneCall
                      className={`h-[17px] w-[17px] shrink-0 ${section === 'directory' ? 'text-[#73CFCB]' : 'text-[#89A8AA]'}`}
                      aria-hidden="true"
                    />
                    {!collapsed && <span className="truncate">{t.navDirectory}</span>}
                  </span>
                  {!collapsed && section === 'directory' && (
                    <ChevronRight className="h-4 w-4 text-[#9AC0C2] shrink-0" aria-hidden="true" />
                  )}
                </button>
              </div>
            </div>
          );

          const workspaceGroup = (
            <div key="staff-workspace">
              {!collapsed && (
                <p className="px-3 mb-2 text-[10px] font-semibold uppercase tracking-[0.18em] text-[#7D9FA2]">
                  {t.navGroupWorkspace}
                </p>
              )}
              <div className="space-y-1">
                {workspaceNav.map((item) => {
                  const Icon = item.icon;
                  const active = section === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      title={collapsed ? item.label : undefined}
                      onClick={() => navigate(item.id)}
                      className={`relative w-full flex items-center ${collapsed ? 'justify-center px-2' : 'justify-between px-3'} gap-2.5 py-2.5 rounded-lg text-[13.5px] font-medium transition-all cursor-pointer ${
                        active
                          ? 'bg-[#26494D] text-white shadow-xs ring-1 ring-white/10'
                          : 'text-[#B8CFD0] hover:bg-white/6 hover:text-white'
                      }`}
                    >
                      {active && (
                        <span
                          className="absolute start-0 top-2 bottom-2 w-[3px] rounded-e-full bg-[#64C2BD]"
                          aria-hidden="true"
                        />
                      )}
                      <span className={`flex items-center ${collapsed ? 'justify-center' : 'gap-3'} min-w-0`}>
                        <Icon
                          className={`h-[17px] w-[17px] shrink-0 ${active ? 'text-[#73CFCB]' : 'text-[#89A8AA]'}`}
                          aria-hidden="true"
                        />
                        {!collapsed && <span className="truncate">{item.label}</span>}
                      </span>
                      {!collapsed && (
                        active ? (
                          <ChevronRight className="h-4 w-4 text-[#9AC0C2] shrink-0" aria-hidden="true" />
                        ) : item.badge && item.badge > 0 ? (
                          <span className="text-[11px] font-mono tabular-nums px-1.5 py-0.5 rounded bg-white/10 text-[#DCECEB] shrink-0">
                            {item.badge}
                          </span>
                        ) : null
                      )}
                    </button>
                  );
                })}
                {portalNav
                  .filter((p) => p.id !== 'directory')
                  .map((item) => {
                    const Icon = item.icon;
                    const active = section === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        title={collapsed ? item.label : undefined}
                        onClick={() => navigate(item.id)}
                        className={`relative w-full flex items-center ${collapsed ? 'justify-center px-2' : 'justify-between px-3'} gap-2.5 py-2.5 rounded-lg text-[13.5px] font-medium transition-all cursor-pointer ${
                          active
                            ? 'bg-[#26494D] text-white shadow-xs ring-1 ring-white/10'
                            : 'text-[#B8CFD0] hover:bg-white/6 hover:text-white'
                        }`}
                      >
                        {active && (
                          <span
                            className="absolute start-0 top-2 bottom-2 w-[3px] rounded-e-full bg-[#64C2BD]"
                            aria-hidden="true"
                          />
                        )}
                        <span className={`flex items-center ${collapsed ? 'justify-center' : 'gap-3'} min-w-0`}>
                          <Icon
                            className={`h-[17px] w-[17px] shrink-0 ${active ? 'text-[#73CFCB]' : 'text-[#89A8AA]'}`}
                            aria-hidden="true"
                          />
                          {!collapsed && <span className="truncate">{item.label}</span>}
                        </span>
                        {!collapsed && active && (
                          <ChevronRight className="h-4 w-4 text-[#9AC0C2] shrink-0" aria-hidden="true" />
                        )}
                      </button>
                    );
                  })}
              </div>
            </div>
          );

          return user ? [workspaceGroup, publicGroup] : [publicGroup, workspaceGroup];
        })()}
      </nav>

      {/* Bottom Account Card + Live SSE indicator */}
      <div className="p-3 border-t border-white/10 space-y-2">
        {user ? (
          collapsed ? (
            <button
              type="button"
              onClick={handleLogout}
              title={`${user.fullName} · ${roleDisplay(user.role)} (Click to sign out)`}
              className="mx-auto h-9 w-9 rounded-lg bg-[#287C78] hover:bg-[#1F6460] text-white text-xs font-bold flex items-center justify-center cursor-pointer transition-colors"
            >
              {userInitial}
            </button>
          ) : (
            <div className="rounded-lg bg-white/6 px-3 py-2.5 space-y-2">
              <div className="flex items-center justify-between gap-2.5">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="h-8 w-8 rounded-md bg-[#287C78] text-white text-xs font-bold flex items-center justify-center shrink-0">
                    {userInitial}
                  </span>
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-white truncate">{user.fullName}</div>
                    <div className="text-[11px] text-[#9BB7B9] truncate">{roleDisplay(user.role)}</div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleLogout}
                  className="p-1.5 rounded text-[#9BB7B9] hover:text-white hover:bg-white/10 cursor-pointer shrink-0"
                  title="Sign out"
                  aria-label="Sign out"
                >
                  <LogOut className="h-3.5 w-3.5" />
                </button>
              </div>
              <div className="flex items-center gap-2 text-[10.5px] font-mono text-[#9ABEC0] pt-1.5 border-t border-white/8">
                <span className={`relative h-2 w-2 rounded-full ${realtimeLive ? 'bg-[#64C2BD] text-[#64C2BD] live-dot-ring' : 'bg-[#89A8AA]/60'}`} />
                <span>{realtimeLive ? 'Realtime stream active' : 'Stream connecting'}</span>
              </div>
            </div>
          )
        ) : (
          <button
            type="button"
            title={needsBootstrap ? 'Setup Initial Admin' : 'Sign In'}
            onClick={() => openAuthModal()}
            className="w-full flex items-center justify-center gap-2 rounded-lg bg-[#287C78] hover:bg-[#1F6460] text-white py-2.5 text-xs font-semibold transition-colors cursor-pointer"
          >
            <LogIn className="h-3.5 w-3.5 shrink-0" />
            {!collapsed && <span>{needsBootstrap ? t.setupAdmin : t.signIn}</span>}
          </button>
        )}
      </div>
    </div>
  );

  if (easyMode) {
    return (
      <>
        <EasyModeView
          lang={lang}
          onSetLang={setLang}
          onExit={() => updateEasyMode(false)}
          onOpenSpotted={() => {
            updateEasyMode(false);
            openPublicPage('spotted');
          }}
          onOpenDirectory={() => {
            updateEasyMode(false);
            navigate('directory');
          }}
          onNotify={notify}
        />
        <VoiceAssistant
          lang={lang}
          onSetLang={setLang}
          onSetTheme={setDark}
          onToggleTheme={() => setDark((prev) => !prev)}
          onNavigate={(target) => {
            updateEasyMode(false);
            navigate(target);
          }}
          onOpenPublicTab={(tab, step) => {
            updateEasyMode(false);
            openPublicPage(tab, step);
          }}
          onOpenAuth={() => {
            updateEasyMode(false);
            openAuthModal();
          }}
          onOpenPalette={() => {
            updateEasyMode(false);
            setPaletteOpen(true);
            setPaletteQuery('');
            setPaletteIndex(0);
          }}
          onToggleSidebar={toggleSidebarCollapse}
          isSignedIn={Boolean(user)}
          userRole={user ? roleDisplay(user.role) : null}
          summary={summary}
        />
        {qrTipRef && (
          <QuickQrTipModal
            caseRef={qrTipRef}
            lang={lang}
            onClose={() => {
              setQrTipRef(null);
              try {
                const url = new URL(window.location.href);
                url.searchParams.delete('tip');
                window.history.replaceState({}, '', url.toString());
              } catch {
                // ignore history error
              }
            }}
            onNotify={notify}
          />
        )}
        <ToastStack
          toasts={toasts}
          onDismiss={(id) => setToasts((prev) => prev.filter((item) => item.id !== id))}
        />
      </>
    );
  }

  return (
    <div className="min-h-screen flex bg-canvas-grid text-ink">
      {/* Persistent Collapsible Desktop Left Sidebar */}
      <aside
        className={`hidden lg:flex lg:shrink-0 lg:flex-col sidebar-surface text-[#E8F0EE] sticky top-0 h-screen border-e border-white/8 select-none shadow-[4px_0_24px_-16px_rgba(16,32,38,0.45)] transition-[width] duration-200 ease-out ${
          sidebarCollapsed ? 'lg:w-[76px]' : 'lg:w-[252px]'
        }`}
      >
        {renderSidebarContent(sidebarCollapsed)}
      </aside>

      {/* Mobile Slide-Over Sidebar */}
      {mobileNavOpen && (
        <div
          className="fixed inset-0 z-50 lg:hidden bg-slate-950/55 backdrop-blur-xs flex"
          onClick={() => setMobileNavOpen(false)}
        >
          <aside
            className="w-[264px] max-w-[85vw] h-full sidebar-surface text-[#E8F0EE] shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            {renderSidebarContent(false)}
          </aside>
        </div>
      )}

      {/* Right Main Shell */}
      <div className="flex-1 min-w-0 flex flex-col min-h-screen">
        {/* Clean Minimal Top Header Bar */}
        <header className="sticky top-0 z-30 h-14 border-b border-line/80 bg-panel/92 backdrop-blur-md px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-4">
          {/* Left: Mobile menu / Desktop collapse + Breadcrumb */}
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              className="lg:hidden p-2 -ms-1 rounded-lg hover:bg-subtle text-ink cursor-pointer shrink-0 transition-colors"
              aria-label="Open navigation menu"
            >
              <Menu className="h-4.5 w-4.5" />
            </button>
            <button
              type="button"
              onClick={toggleSidebarCollapse}
              className="hidden lg:inline-flex items-center justify-center p-2 -ms-1 rounded-lg hover:bg-subtle text-muted hover:text-ink cursor-pointer shrink-0 transition-colors"
              aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            >
              {sidebarCollapsed ? <PanelLeftOpen className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}
            </button>
            <div className="flex items-center gap-1.5 text-sm min-w-0">
              <span className="text-muted hidden sm:inline truncate">{localizedGroupLabel}</span>
              <ChevronRight className="h-3.5 w-3.5 text-muted/60 hidden sm:inline shrink-0" aria-hidden="true" />
              <span className="font-display font-semibold text-ink truncate">{localizedNavLabel}</span>
            </div>
          </div>

          {/* Right: Quiet Utility Controls + Single Primary Action */}
          <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                setPaletteOpen(true);
                setPaletteQuery('');
                setPaletteIndex(0);
              }}
              className="hidden md:inline-flex items-center gap-2 rounded-lg bg-subtle/75 hover:bg-subtle px-2.5 py-1.5 text-xs text-muted hover:text-ink cursor-pointer whitespace-nowrap transition-colors"
              title="Quick jump (Ctrl+K / Cmd+K)"
            >
              <Search className="h-3.5 w-3.5" />
              <span>{t.searchPlaceholder}</span>
              <kbd className="font-mono text-[10px] opacity-70">⌘K</kbd>
            </button>

            <PWAInstallButton lang={lang} />

            <button
              type="button"
              onClick={() => updateEasyMode(true)}
              className="inline-flex items-center gap-1.5 rounded-lg hover:bg-accent-soft px-2.5 py-1.5 text-xs font-semibold text-accent cursor-pointer whitespace-nowrap transition-colors"
              title="Switch to Easy Mode with big picture buttons and voice guidance"
            >
              <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">{lang === 'ur' ? 'آسان موڈ' : 'Easy Mode'}</span>
            </button>

            <button
              type="button"
              onClick={() => setLang((prev) => (prev === 'en' ? 'ur' : 'en'))}
              className="inline-flex items-center gap-1 rounded-lg hover:bg-subtle px-2 py-1.5 text-xs font-medium text-muted hover:text-ink cursor-pointer whitespace-nowrap transition-colors"
              title="Toggle English / Urdu (RTL)"
            >
              <Globe className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{lang === 'en' ? 'UR' : 'EN'}</span>
            </button>

            <button
              type="button"
              onClick={() => setShortcutsOpen(true)}
              className="hidden xl:inline-flex items-center justify-center rounded-lg hover:bg-subtle h-8 w-8 text-muted hover:text-ink cursor-pointer transition-colors"
              aria-label="Keyboard shortcuts"
              title="Keyboard shortcuts (?)"
            >
              <Keyboard className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={() => setDark((prev) => !prev)}
              className="inline-flex items-center justify-center rounded-lg hover:bg-subtle h-8 w-8 text-muted hover:text-ink cursor-pointer transition-colors"
              aria-label={dark ? 'Switch to light theme' : 'Switch to dark theme'}
              title={dark ? 'Switch to light theme' : 'Switch to dark theme'}
            >
              {dark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>

            <button
              type="button"
              onClick={() => (user ? setNotifOpen(true) : openAuthModal())}
              className="relative inline-flex items-center justify-center rounded-lg hover:bg-subtle h-8 w-8 text-muted hover:text-ink cursor-pointer transition-colors"
              aria-label="Notifications"
            >
              <Bell className="h-4 w-4" />
              {unreadCount > 0 && (
                <span className="absolute top-1 end-1 min-w-[14px] h-3.5 px-1 rounded-full bg-accent text-white text-[9px] font-mono font-bold flex items-center justify-center">
                  {unreadCount}
                </span>
              )}
            </button>

            <span className="mx-1 h-4 w-px bg-line hidden sm:inline-block" aria-hidden="true" />

            {user ? (
              <div className="relative" ref={accountRef}>
                <button
                  type="button"
                  onClick={() => setAccountOpen((open) => !open)}
                  className="h-8 w-8 rounded-lg bg-accent hover:bg-accent-hover text-white text-xs font-bold flex items-center justify-center cursor-pointer transition-colors"
                  aria-label="Open account menu"
                  title={`${user.fullName} · ${roleDisplay(user.role)}`}
                >
                  {userInitial}
                </button>
                {accountOpen && (
                  <div className="absolute end-0 mt-2 w-60 rounded-xl border border-line bg-panel shadow-xl z-40 overflow-hidden animate-panel">
                    <div className="px-4 py-3 border-b border-line bg-subtle/40">
                      <p className="text-xs font-semibold text-ink truncate">{user.fullName}</p>
                      <p className="text-[11px] font-mono text-muted truncate">{user.email}</p>
                      <p className="text-[11px] text-accent font-medium mt-0.5">
                        {roleDisplay(user.role)}
                        {user.organizationName ? ` · ${user.organizationName}` : ''}
                      </p>
                    </div>
                    <div className="p-1.5 space-y-0.5">
                      <button
                        type="button"
                        onClick={() => {
                          navigate('cases');
                          setAccountOpen(false);
                        }}
                        className="w-full px-3 py-2 text-start text-xs rounded-lg text-ink hover:bg-subtle cursor-pointer"
                      >
                        Case intelligence
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          navigate('public');
                          setAccountOpen(false);
                        }}
                        className="w-full px-3 py-2 text-start text-xs rounded-lg text-ink hover:bg-subtle cursor-pointer"
                      >
                        Public intake portal
                      </button>
                      <div className="border-t border-line my-1" />
                      <button
                        type="button"
                        onClick={handleLogout}
                        className="w-full px-3 py-2 flex items-center gap-2 text-start text-xs rounded-lg text-coral-crit hover:bg-subtle cursor-pointer"
                      >
                        <LogOut className="h-3.5 w-3.5" />
                        <span>Sign out</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <button
                type="button"
                onClick={() => openAuthModal()}
                className="btn-primary-polish px-3.5 py-1.5 rounded-lg bg-accent hover:bg-accent-hover text-white text-xs font-semibold whitespace-nowrap cursor-pointer"
              >
                {needsBootstrap ? 'Setup Admin' : 'Sign In'}
              </button>
            )}
          </div>
        </header>

        {/* Always-Visible Slim Top Page Navigation Bar */}
        <nav
          aria-label={lang === 'ur' ? 'صفحات کی نیویگیشن' : 'Page navigation'}
          className="sticky top-14 z-20 h-11 border-b border-line bg-panel/95 backdrop-blur-md px-3 sm:px-6 lg:px-8 flex items-center gap-0.5 sm:gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden print-hide"
        >
          {publicPageNav.slice(0, 5).map((item) => {
            const Icon = item.icon;
            const active = section === 'public' && publicPage === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => openPublicPage(item.id)}
                className={`relative h-full inline-flex items-center gap-1.5 px-2.5 sm:px-3 text-xs whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                  active
                    ? 'font-semibold text-accent'
                    : 'font-medium text-muted hover:text-ink'
                }`}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{item.label}</span>
                {active && (
                  <span
                    className="absolute inset-x-2 bottom-0 h-[2px] rounded-t-full bg-accent"
                    aria-hidden="true"
                  />
                )}
              </button>
            );
          })}

          <button
            type="button"
            onClick={() => navigate('directory')}
            className={`relative h-full inline-flex items-center gap-1.5 px-2.5 sm:px-3 text-xs whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
              section === 'directory'
                ? 'font-semibold text-accent'
                : 'font-medium text-muted hover:text-ink'
            }`}
          >
            <PhoneCall className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{t.navDirectory}</span>
            {section === 'directory' && (
              <span
                className="absolute inset-x-2 bottom-0 h-[2px] rounded-t-full bg-accent"
                aria-hidden="true"
              />
            )}
          </button>

          {publicPageNav.slice(5).map((item) => {
            const Icon = item.icon;
            const active = section === 'public' && publicPage === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => openPublicPage(item.id)}
                className={`relative h-full inline-flex items-center gap-1.5 px-2.5 sm:px-3 text-xs whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                  active
                    ? 'font-semibold text-accent'
                    : 'font-medium text-muted hover:text-ink'
                }`}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{item.label}</span>
                {active && (
                  <span
                    className="absolute inset-x-2 bottom-0 h-[2px] rounded-t-full bg-accent"
                    aria-hidden="true"
                  />
                )}
              </button>
            );
          })}
        </nav>

        <OfflineStatusBanner lang={lang} onNotify={notify} />

        {/* Main Workspace Canvas */}
        <main className="flex-1 w-full max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8 pb-20 lg:pb-8">
          {initializing ? (
            <div className="space-y-6 animate-panel">
              <div className="grid gap-6 lg:grid-cols-12">
                <div className="lg:col-span-8 h-48 rounded-2xl border border-line skeleton-shimmer" />
                <div className="lg:col-span-4 h-48 rounded-2xl border border-line skeleton-shimmer" />
              </div>
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                {[0, 1, 2, 3].map((i) => (
                  <div key={i} className="h-28 rounded-xl border border-line skeleton-shimmer" />
                ))}
              </div>
            </div>
          ) : (
            <Suspense
              fallback={
                <div className="space-y-6 animate-panel">
                  <div className="h-32 rounded-2xl border border-line skeleton-shimmer" />
                  <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                    {[0, 1, 2, 3].map((i) => (
                      <div key={i} className="h-24 rounded-xl border border-line skeleton-shimmer" />
                    ))}
                  </div>
                </div>
              }
            >
              {section === 'cases' ? (
                <ResponderPortalView
                  user={user}
                  realtimeTick={realtimeTick}
                  selectedCaseId={selectedCaseId}
                  onSelectCaseId={setSelectedCaseId}
                  onNavigateSection={(target) => navigate(target)}
                  onOpenAuth={openAuthModal}
                  onNotify={notify}
                />
              ) : section === 'intake' ? (
                <ReportIntakeView
                  user={user}
                  realtimeTick={realtimeTick}
                  onOpenAuth={openAuthModal}
                  onNotify={notify}
                  onOpenCase={openCaseById}
                  onOpenPublicIntake={() => navigate('public')}
                />
              ) : section === 'referrals' ? (
                <GlobalReferralsView
                  user={user}
                  realtimeTick={realtimeTick}
                  onOpenAuth={openAuthModal}
                  onNotify={notify}
                  onOpenCase={openCaseById}
                />
              ) : section === 'tasks' ? (
                <GlobalTasksView
                  user={user}
                  realtimeTick={realtimeTick}
                  onOpenAuth={openAuthModal}
                  onNotify={notify}
                  onOpenCase={openCaseById}
                />
              ) : section === 'approvals' ? (
                <SupervisorPortalView
                  user={user}
                  realtimeTick={realtimeTick}
                  forcedTab="approvals"
                  sectionTitle="Approval queue"
                  sectionSubtitle="Two-person supervisor review for high-impact escalations, advisories, and closures."
                  onOpenAuth={openAuthModal}
                  onNavigatePublic={() => navigate('public')}
                  onNavigateCases={() => navigate('cases')}
                  onNotify={notify}
                />
              ) : section === 'institutions' ? (
                <SupervisorPortalView
                  user={user}
                  realtimeTick={realtimeTick}
                  forcedTab="partners"
                  sectionTitle="Institutions"
                  sectionSubtitle="Verify, monitor, or suspend hospitals, shelters, transit desks, and NGO partners."
                  onOpenAuth={openAuthModal}
                  onNavigatePublic={() => navigate('public')}
                  onNavigateCases={() => navigate('cases')}
                  onNotify={notify}
                />
              ) : section === 'volunteers' ? (
                <SupervisorPortalView
                  user={user}
                  realtimeTick={realtimeTick}
                  forcedTab="volunteers"
                  sectionTitle="Volunteers & city alerts"
                  sectionSubtitle="Verify local community volunteers and monitor aggregate city-wise alert opt-ins."
                  onOpenAuth={openAuthModal}
                  onNavigatePublic={() => openPublicPage('impact')}
                  onNavigateCases={() => navigate('cases')}
                  onNotify={notify}
                />
              ) : section === 'agents' ? (
                <SupervisorPortalView
                  user={user}
                  realtimeTick={realtimeTick}
                  forcedTab="agents"
                  sectionTitle="Agent monitoring"
                  sectionSubtitle="Track multi-model AI runs, provider readiness, retries, and model routing health."
                  onOpenAuth={openAuthModal}
                  onNavigatePublic={() => navigate('public')}
                  onNavigateCases={() => navigate('cases')}
                  onNotify={notify}
                />
              ) : section === 'audit' ? (
                <SupervisorPortalView
                  user={user}
                  realtimeTick={realtimeTick}
                  forcedTab="audit"
                  sectionTitle="Audit history"
                  sectionSubtitle="Inspect immutable action logs, access denials, and export verified compliance CSV records."
                  onOpenAuth={openAuthModal}
                  onNavigatePublic={() => navigate('public')}
                  onNavigateCases={() => navigate('cases')}
                  onNotify={notify}
                />
              ) : section === 'users' ? (
                <SupervisorPortalView
                  user={user}
                  realtimeTick={realtimeTick}
                  forcedTab="users"
                  sectionTitle="Users & access"
                  sectionSubtitle="Manage authorized roles, organization links, and account status across KHOJ."
                  onOpenAuth={openAuthModal}
                  onNavigatePublic={() => navigate('public')}
                  onNavigateCases={() => navigate('cases')}
                  onNotify={notify}
                />
              ) : section === 'analytics' ? (
                <AnalyticsDashboardView
                  user={user}
                  realtimeTick={realtimeTick}
                  onOpenAuth={openAuthModal}
                  onOpenCase={openCaseById}
                  onNavigateIntake={() => navigate('intake')}
                  onNotify={notify}
                />
              ) : section === 'directory' ? (
                <DirectoryView lang={lang} user={user} onNotify={notify} />
              ) : section === 'partner' ? (
                <PartnerPortalView
                  user={user}
                  onOpenAuth={openAuthModal}
                  onNotify={notify}
                />
              ) : (
                <PublicPortalView
                  lang={lang}
                  activePage={publicPage}
                  onNavigatePage={openPublicPage}
                  requestedTab={publicTabRequest}
                  onOpenDirectory={() => navigate('directory')}
                  onOpenEasyMode={() => updateEasyMode(true)}
                  onNotify={notify}
                />
              )}
            </Suspense>
          )}
        </main>

        {/* Interactive Footer */}
        <footer className="border-t border-line/90 bg-panel/75 backdrop-blur-xs px-4 sm:px-6 lg:px-8 py-4 pb-20 lg:pb-4 flex flex-wrap items-center justify-between gap-3 text-xs text-muted">
          <p>
            <span className="font-semibold text-ink">KHOJ</span> · Human-supervised decision-support and coordination layer.
          </p>
          <div className="flex flex-wrap items-center gap-4">
            <button
              type="button"
              onClick={() => openPublicPage('home')}
              className="hover:text-accent transition-colors cursor-pointer whitespace-nowrap"
            >
              {lang === 'ur' ? 'ہوم' : 'Home'}
            </button>
            <button
              type="button"
              onClick={() => openPublicPage('alerts')}
              className="hover:text-accent transition-colors cursor-pointer whitespace-nowrap"
            >
              {lang === 'ur' ? 'فعال الرٹس' : 'Alerts'}
            </button>
            <button
              type="button"
              onClick={() => openPublicPage('report')}
              className="hover:text-accent transition-colors cursor-pointer whitespace-nowrap"
            >
              {lang === 'ur' ? 'رپورٹ' : 'Report'}
            </button>
            <button
              type="button"
              onClick={() => openPublicPage('spotted')}
              className="hover:text-accent transition-colors cursor-pointer whitespace-nowrap"
            >
              {lang === 'ur' ? 'کسی کو دیکھا؟' : 'Spotted'}
            </button>
            <button
              type="button"
              onClick={() => openPublicPage('status')}
              className="hover:text-accent transition-colors cursor-pointer whitespace-nowrap"
            >
              {lang === 'ur' ? 'اسٹیٹس' : 'Status'}
            </button>
            <button
              type="button"
              onClick={() => openPublicPage('privacy')}
              className="hover:text-accent transition-colors cursor-pointer whitespace-nowrap"
            >
              {lang === 'ur' ? 'رازداری' : 'Privacy'}
            </button>
            <button
              type="button"
              onClick={() => navigate('directory')}
              className="hover:text-accent transition-colors cursor-pointer whitespace-nowrap"
            >
              {lang === 'ur' ? 'ڈائریکٹری' : 'Directory'}
            </button>
            <button
              type="button"
              onClick={() => window.dispatchEvent(new CustomEvent('khoj:open-voice'))}
              className="hover:text-accent transition-colors cursor-pointer whitespace-nowrap"
            >
              {lang === 'ur' ? 'اردو وائس' : 'Voice assistant'}
            </button>
            <button
              type="button"
              onClick={() => setShortcutsOpen(true)}
              className="hover:text-accent transition-colors cursor-pointer whitespace-nowrap"
            >
              {lang === 'ur' ? 'شارٹ کٹس' : 'Shortcuts'}
            </button>
            <span className="font-mono text-[11px] tabular-nums">Team Prompt Pilots</span>
          </div>
        </footer>

        {/* Compact Mobile Bottom Quick-Action Dock */}
        <nav
          aria-label="Mobile quick navigation"
          className="lg:hidden fixed bottom-0 inset-x-0 z-30 border-t border-line bg-panel/95 backdrop-blur-md px-1.5 py-1.5 flex items-center justify-around shadow-[0_-4px_16px_-10px_rgba(16,32,38,0.2)]"
        >
          {([
            { key: 'home', label: lang === 'ur' ? 'ہوم' : 'Home', icon: Home, active: section === 'public' && publicPage === 'home', run: () => openPublicPage('home') },
            { key: 'report', label: lang === 'ur' ? 'رپورٹ' : 'Report', icon: FilePlus2, active: section === 'public' && publicPage === 'report', run: () => openPublicPage('report') },
            { key: 'spotted', label: lang === 'ur' ? 'تلاش' : 'Spotted', icon: Eye, active: section === 'public' && publicPage === 'spotted', run: () => openPublicPage('spotted') },
            { key: 'status', label: lang === 'ur' ? 'اسٹیٹس' : 'Status', icon: KeyRound, active: section === 'public' && publicPage === 'status', run: () => openPublicPage('status') },
          ] as const).map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.key}
                type="button"
                onClick={item.run}
                className={`flex flex-col items-center justify-center gap-0.5 px-2.5 py-1 rounded-lg text-[10.5px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  item.active ? 'text-accent' : 'text-muted hover:text-ink'
                }`}
              >
                <Icon className="h-4.5 w-4.5" />
                <span>{item.label}</span>
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => window.dispatchEvent(new CustomEvent('khoj:open-voice'))}
            className="flex flex-col items-center justify-center gap-0.5 px-2.5 py-1 rounded-lg text-[10.5px] font-medium text-accent hover:text-accent-hover cursor-pointer whitespace-nowrap"
          >
            <Mic className="h-4.5 w-4.5" />
            <span>{lang === 'ur' ? 'آواز' : 'Voice'}</span>
          </button>
        </nav>
      </div>

      {/* Notifications Slide-Over Drawer */}
      <SlideDrawer
        open={notifOpen}
        onClose={() => setNotifOpen(false)}
        title="Notifications"
        subtitle={`${unreadCount} unread · ${notifications.length} total`}
        widthClass="max-w-md"
        footer={
          unreadCount > 0 ? (
            <button
              type="button"
              onClick={handleMarkAllRead}
              className="w-full py-2 text-xs font-medium rounded-lg border border-line bg-panel text-ink hover:bg-subtle cursor-pointer"
            >
              Mark all as read
            </button>
          ) : undefined
        }
      >
        {notifications.length === 0 ? (
          <p className="py-12 text-center text-xs text-muted">No notifications yet.</p>
        ) : (
          <div className="divide-y divide-line -mx-6 -my-6">
            {notifications.map((n) => (
              <div
                key={n.id}
                className={`px-6 py-4 text-xs ${n.is_read ? 'opacity-70' : 'bg-accent-soft/35'}`}
              >
                <div className="flex items-start justify-between gap-3">
                  <p className="font-semibold text-ink">{n.title}</p>
                  {!n.is_read ? (
                    <button
                      type="button"
                      onClick={() => handleMarkRead(n.id)}
                      className="text-accent hover:text-accent-hover shrink-0 cursor-pointer"
                      title="Mark as read"
                    >
                      <CheckCheck className="h-4 w-4" />
                    </button>
                  ) : null}
                </div>
                <p className="text-muted mt-1 leading-relaxed">{n.body}</p>
                <p className="font-mono text-[11px] text-muted mt-1.5 tabular-nums">
                  {new Date(n.created_at).toLocaleString()}
                </p>
              </div>
            ))}
          </div>
        )}
      </SlideDrawer>

      {/* Sign In / Register Modal */}
      {authModalOpen ? (
        <div
          className="fixed inset-0 z-50 bg-slate-950/45 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setAuthModalOpen(false)}
        >
          <div
            className="w-full max-w-md rounded-xl border border-line bg-panel p-6 shadow-2xl animate-panel"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-3">
              <h2 className="font-display text-lg font-bold text-ink">
                {authMode === 'login'
                  ? 'Sign In to KHOJ'
                  : needsBootstrap
                    ? 'Create Initial Administrator Account'
                    : 'Create Public Account'}
              </h2>
              <button
                type="button"
                onClick={() => setAuthModalOpen(false)}
                className="p-1 rounded text-muted hover:text-ink cursor-pointer"
                aria-label="Close sign in dialog"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-xs text-muted mb-4 leading-relaxed">
              {authMode === 'register' && needsBootstrap
                ? 'No administrator exists yet. The first account registered becomes the platform Administrator. Subsequent registrations create standard public accounts.'
                : 'Session tokens are verified by the backend and kept only in memory for this tab.'}
            </p>
            <form onSubmit={handleAuthSubmit} className="space-y-3">
              {authMode === 'register' ? (
                <div>
                  <label className="block text-xs font-medium text-ink mb-1">Full Name</label>
                  <input
                    required
                    value={authName}
                    onChange={(e) => setAuthName(e.target.value)}
                    className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-sm text-ink outline-none"
                    placeholder="Your name"
                  />
                </div>
              ) : null}
              <div>
                <label className="block text-xs font-medium text-ink mb-1">Email</label>
                <input
                  required
                  type="email"
                  value={authEmail}
                  onChange={(e) => setAuthEmail(e.target.value)}
                  className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-sm text-ink outline-none"
                  placeholder="name@example.org"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-ink mb-1">Password</label>
                <input
                  required
                  type="password"
                  minLength={authMode === 'register' ? 8 : 6}
                  value={authPassword}
                  onChange={(e) => setAuthPassword(e.target.value)}
                  className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-sm text-ink outline-none"
                  placeholder={authMode === 'register' ? 'Minimum 8 characters' : 'Password'}
                />
              </div>
              {authError ? <p className="text-xs text-coral-crit font-medium">{authError}</p> : null}
              <button
                type="submit"
                disabled={authBusy}
                className="w-full rounded-lg bg-accent hover:bg-accent-hover disabled:opacity-60 text-white py-2.5 text-sm font-semibold cursor-pointer"
              >
                {authBusy ? 'Please wait...' : authMode === 'login' ? 'Sign In' : 'Create Account'}
              </button>
            </form>
            <div className="mt-4 pt-3 border-t border-line flex items-center justify-between text-xs text-muted">
              <button
                type="button"
                onClick={() => {
                  setAuthMode(authMode === 'login' ? 'register' : 'login');
                  setAuthError(null);
                }}
                className="text-accent hover:text-accent-hover font-medium cursor-pointer"
              >
                {authMode === 'login'
                  ? needsBootstrap
                    ? 'First run? Create Admin account'
                    : 'Need a public account? Register'
                  : 'Already have an account? Sign in'}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Keyboard-Navigable Command Palette (Ctrl+K / Cmd+K) */}
      {paletteOpen ? (
        <div
          className="fixed inset-0 z-50 bg-slate-950/45 backdrop-blur-xs flex items-start justify-center pt-20 p-4"
          onClick={() => setPaletteOpen(false)}
        >
          <div
            className="w-full max-w-lg rounded-xl border border-line bg-panel shadow-2xl overflow-hidden animate-panel"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-2.5 px-4 py-3 border-b border-line">
              <Search className="h-4 w-4 text-muted shrink-0" />
              <input
                autoFocus
                value={paletteQuery}
                onChange={(e) => setPaletteQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    setPaletteIndex((i) => Math.min(paletteItems.length - 1, i + 1));
                  } else if (e.key === 'ArrowUp') {
                    e.preventDefault();
                    setPaletteIndex((i) => Math.max(0, i - 1));
                  } else if (e.key === 'Enter' && paletteItems[paletteIndex]) {
                    e.preventDefault();
                    paletteItems[paletteIndex].run();
                    setPaletteOpen(false);
                  }
                }}
                placeholder="Jump to workspace section, live case, or setting..."
                className="w-full bg-transparent text-sm text-ink outline-none"
              />
              <button
                type="button"
                onClick={() => setPaletteOpen(false)}
                className="text-xs font-mono text-muted hover:text-ink cursor-pointer"
              >
                ESC
              </button>
            </div>
            <div className="max-h-80 overflow-y-auto divide-y divide-line">
              {paletteItems.length === 0 ? (
                <p className="p-6 text-center text-xs text-muted">No matching commands or cases.</p>
              ) : (
                paletteItems.map((item, idx) => (
                  <button
                    key={item.id}
                    type="button"
                    onMouseEnter={() => setPaletteIndex(idx)}
                    onClick={() => {
                      item.run();
                      setPaletteOpen(false);
                    }}
                    className={`w-full px-4 py-2.5 flex items-center justify-between text-start text-xs cursor-pointer transition-colors ${
                      idx === paletteIndex ? 'bg-accent-soft/70 text-ink' : 'hover:bg-subtle/60 text-ink'
                    }`}
                  >
                    <span className="font-medium truncate">{item.label}</span>
                    <span className="text-[11px] font-mono text-muted ms-3 shrink-0">{item.group}</span>
                  </button>
                ))
              )}
            </div>
            <div className="px-4 py-2 border-t border-line bg-subtle/40 flex items-center justify-between text-[11px] text-muted">
              <span>Use arrow keys to navigate</span>
              <span className="font-mono">Enter to select · Esc to close</span>
            </div>
          </div>
        </div>
      ) : null}

      <ShortcutLegendModal
        open={shortcutsOpen}
        onClose={() => setShortcutsOpen(false)}
        items={[
          { keys: ['⌘', 'K'], label: 'Open Command Palette' },
          { keys: ['Alt', 'V'], label: 'Toggle bilingual Voice Assistant' },
          { keys: ['['], label: 'Collapse or expand sidebar' },
          { keys: ['?'], label: 'Show keyboard shortcuts' },
          { keys: ['↑', '↓'], label: 'Navigate command palette' },
          { keys: ['Enter'], label: 'Select highlighted command' },
          { keys: ['Esc'], label: 'Close active drawer or modal' },
        ]}
      />

      <VoiceAssistant
        lang={lang}
        onSetLang={setLang}
        onSetTheme={setDark}
        onToggleTheme={() => setDark((prev) => !prev)}
        onNavigate={navigate}
        onOpenPublicTab={(tab, step) => openPublicPage(tab, step)}
        onOpenAuth={() => openAuthModal()}
        onOpenPalette={() => {
          setPaletteOpen(true);
          setPaletteQuery('');
          setPaletteIndex(0);
        }}
        onToggleSidebar={toggleSidebarCollapse}
        isSignedIn={Boolean(user)}
        userRole={user ? roleDisplay(user.role) : null}
        summary={summary}
      />

      {qrTipRef && (
        <QuickQrTipModal
          caseRef={qrTipRef}
          lang={lang}
          onClose={() => {
            setQrTipRef(null);
            try {
              const url = new URL(window.location.href);
              url.searchParams.delete('tip');
              window.history.replaceState({}, '', url.toString());
            } catch {
              // ignore history error
            }
          }}
          onNotify={notify}
        />
      )}

      <ToastStack
        toasts={toasts}
        onDismiss={(id) => setToasts((prev) => prev.filter((item) => item.id !== id))}
      />
    </div>
  );
}
