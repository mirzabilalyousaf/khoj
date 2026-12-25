import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Building2,
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Crosshair,
  Download,
  ImagePlus,
  Images,
  KeyRound,
  Loader2,
  Lock,
  MapPin,
  MessageCircle,
  MessageSquarePlus,
  Mic,
  MicOff,
  Phone,
  Printer,
  Search,
  SearchCheck,
  Send,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { COPY, type Language } from '../i18n';
import { apiFetch, ApiError } from '../lib/api';
import { preparePhotoForSearch } from '../lib/imageUtils';
import {
  enqueueOfflineReport,
  markOfflineReportHasPhoto,
  saveOfflinePhoto,
} from '../lib/pwa';
import {
  detectVoiceEnvironment,
  isMediaRecorderSupported,
  startCloudAudioCapture,
  startVoiceRecognition,
  type RecognitionHandle,
} from '../lib/voice';
import { SightingFinderPanel } from '../components/SightingFinderPanel';
import { ActiveAlertsFeed } from '../components/ActiveAlertsFeed';
import { WhatsAppShareCard } from '../components/WhatsAppShareCard';
import { QrCodeCard } from '../components/QrCodeCard';
import { CommunityImpactPanel } from '../components/CommunityImpactPanel';
import { SocialChannelsBar } from '../components/SocialChannelsBar';
import { MapPinPicker } from '../components/MapPinPicker';
import { requestSafeGeolocation } from '../lib/geolocation';
import { CategoryIcon } from '../components/CategoryIcon';
import {
  CATEGORY_LIST,
  DOCUMENT_TYPES,
  GENDER_OPTIONS,
  ITEM_TYPES,
  OWNERSHIP_PROOF_OPTIONS,
  PAKISTAN_CITIES,
  TRACKER_STATUS_OPTIONS,
  VEHICLE_TYPES,
  getCategoryDetailRows,
  getCategoryMeta,
  normalizeCategory,
  type CaseCategory,
  type CategoryDetails,
} from '../lib/categories';
import heroBackdrop from '../assets/images/khoj_hero_backdrop_1798110922661.jpg';

const PosterGeneratorModal = lazy(() =>
  import('../components/PosterGeneratorModal').then((m) => ({
    default: m.PosterGeneratorModal,
  })),
);

const DRAFT_KEY = 'khoj_public_report_draft_v1';

export type PublicPageId = 'home' | 'alerts' | 'report' | 'spotted' | 'status' | 'partner' | 'impact' | 'privacy';

interface PublicPortalViewProps {
  lang?: Language;
  activePage?: PublicPageId;
  onNavigatePage?: (page: PublicPageId, step?: 1 | 2 | 3 | 4) => void;
  requestedTab?: {
    tab: 'alerts' | 'report' | 'spotted' | 'status' | 'partner' | 'impact' | 'privacy';
    step?: 1 | 2 | 3 | 4;
    tick: number;
  } | null;
  onOpenDirectory?: () => void;
  onOpenEasyMode?: () => void;
  onNotify: (title: string, detail?: string, tone?: 'info' | 'success' | 'warning') => void;
}

interface StatusLookupResult {
  reportId: string;
  publicReference: string;
  status: string;
  statusNote: string;
  updatedAt: string;
  category?: CaseCategory;
  reportType?: 'missing' | 'found';
  linkedCaseStatus?: string | null;
  categoryDetails?: CategoryDetails;
  approvedUpdates: { timestamp: string; message: string }[];
  hasPhoto?: boolean;
  photoPublicConsent?: boolean;
  contactPreferences?: {
    directContactConsent: boolean;
    contactRevoked: boolean;
    contactMethods: ('whatsapp' | 'call')[];
    maskedPhone: string | null;
  };
}

const UNKNOWN_PROMPTS = [
  'Exact clothing color',
  'Time last seen',
  'Phone availability',
  'Traveling companion',
  'Intended destination',
  'Medical needs',
];

const WORKFLOW_STEPS = [
  {
    title: '01. Private Report Intake',
    detail: 'Family members submit known facts and explicitly mark unknown details. A one-time verification token is hashed with SHA-256 and never stored in plaintext.',
  },
  {
    title: '02. Structure & Preserve Unknowns',
    detail: 'Authorized responders review the narrative and optionally run structured extraction without guessing missing fields.',
  },
  {
    title: '03. Evidence & Conflict Assessment',
    detail: 'Separate records are cross-checked for duplicates, timestamp gaps, and contradictions while keeping source provenance intact.',
  },
  {
    title: '04. Human Prioritization & Tasks',
    detail: 'Responders decide which verification steps to accept, modify, or reject. AI suggestions are strictly advisory.',
  },
  {
    title: '05. Two-Person Approval Gate',
    detail: 'Sensitive actions such as public advisories or external escalations require two distinct supervisor signatures.',
  },
  {
    title: '06. Verified Reassessment',
    detail: 'Outcomes from institutional partner checks and family follow-ups loop back into the timeline to reduce uncertainty over time.',
  },
];

const STATUS_ORDER = ['received', 'under_review', 'additional_information_requested', 'closed'] as const;

export function PublicPortalView({
  lang = 'en',
  activePage,
  onNavigatePage,
  requestedTab,
  onOpenDirectory,
  onOpenEasyMode,
  onNotify,
}: PublicPortalViewProps) {
  const t = COPY[lang];
  const [internalPage, setInternalPage] = useState<PublicPageId>('home');
  const tab: PublicPageId = activePage ?? internalPage;
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [draftLoaded, setDraftLoaded] = useState(false);
  const [heroImgOk, setHeroImgOk] = useState(true);
  const [findCategoryFilter, setFindCategoryFilter] = useState<'all' | CaseCategory>('all');
  const sectionAnchorRef = useRef<HTMLDivElement | null>(null);
  const categoriesAnchorRef = useRef<HTMLDivElement | null>(null);

  const setTab = (next: PublicPageId) => {
    setInternalPage(next);
    onNavigatePage?.(next);
  };

  const scrollToTop = () => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const scrollToCategories = () => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const openTabAndScroll = (nextTab: PublicPageId, nextStep?: 1 | 2 | 3 | 4) => {
    if (nextTab === 'report' && nextStep) {
      setStep(nextStep);
    }
    setInternalPage(nextTab);
    onNavigatePage?.(nextTab, nextStep);
    window.scrollTo({ top: 0, behavior: 'auto' });
  };

  // Sync tab & optional report wizard step requests coming from the Voice Assistant
  useEffect(() => {
    if (requestedTab) {
      setInternalPage(requestedTab.tab);
      if (requestedTab.tab === 'report' && requestedTab.step) {
        setStep(requestedTab.step);
      }
    }
  }, [requestedTab]);

  // Read ?ref=... query param (from QR Code tracking cards or shared links) to pre-fill Status Lookup
  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      const refParam = params.get('ref');
      if (refParam && /^KHOJ-/i.test(refParam.trim())) {
        setRefInput(refParam.trim().toUpperCase());
        setInternalPage('status');
        onNavigatePage?.('status');
      }
    } catch {
      // ignore
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Voice dictation state for Step 3 narrative
  const [dictatingNarrative, setDictatingNarrative] = useState(false);
  const [transcribingNarrative, setTranscribingNarrative] = useState(false);
  const [narrativeInterim, setNarrativeInterim] = useState('');
  const [voiceNotice, setVoiceNotice] = useState<string | null>(null);
  const narrativeRecRef = useRef<RecognitionHandle | null>(null);

  const stopNarrativeDictation = (discard = false) => {
    const active = narrativeRecRef.current;
    if (active) {
      if (discard && active.cancel) {
        active.cancel();
      } else {
        active.stop();
      }
    }
    if (discard) {
      narrativeRecRef.current = null;
      setTranscribingNarrative(false);
    }
    setDictatingNarrative(false);
    setNarrativeInterim('');
  };

  useEffect(() => {
    if (tab !== 'report' || step !== 3) {
      stopNarrativeDictation(true);
    }
  }, [tab, step]);

  useEffect(() => () => stopNarrativeDictation(true), []);

  const startNarrativeBrowserSpeech = (allowCloudFallback = true) => {
    const voiceEnv = detectVoiceEnvironment();
    if (!voiceEnv.hasSpeechRecognition) {
      if (allowCloudFallback && isMediaRecorderSupported()) {
        startNarrativeCloudCapture(false);
        return;
      }
      const msg = voiceEnv.isInAppBrowser
        ? `Voice typing may be blocked inside ${voiceEnv.browserName}. Type below, open this link in Chrome/Safari, or call 15 / 1122 / 115 / 1099. — ${voiceEnv.browserName} براؤزر میں وائس ٹائپنگ بند ہو سکتی ہے۔ نیچے لکھیں، Chrome/Safari میں کھولیں، یا 15 / 1122 پر کال کریں۔`
        : 'Voice typing is not supported in this browser. Please type below, open in Chrome/Safari, or call 15 / 1122 / 115 / 1099. — اس براؤزر میں وائس ٹائپنگ دستیاب نہیں۔ نیچے ٹائپ کریں، Chrome/Safari استعمال کریں، یا 15 / 1122 پر کال کریں۔';
      setVoiceNotice(msg);
      onNotify(
        lang === 'ur' ? 'وائس ڈکٹیشن دستیاب نہیں' : 'Voice dictation unavailable',
        voiceEnv.isInAppBrowser
          ? `${voiceEnv.browserName} in-app browser detected — type manually or open in Chrome/Safari.`
          : 'Type manually or open this page in Chrome/Safari.',
        'warning',
      );
      return;
    }
    const handle = startVoiceRecognition({
      lang,
      continuous: true,
      onStart: () => {
        setDictatingNarrative(true);
        setNarrativeInterim('');
        setVoiceNotice(null);
      },
      onInterim: (text) => setNarrativeInterim(text),
      onFinal: (text) => {
        if (!text) return;
        setContent((prev) => (prev.trim() ? `${prev.trim()} ${text}` : text));
        setNarrativeInterim('');
      },
      onError: (code) => {
        setDictatingNarrative(false);
        setNarrativeInterim('');
        narrativeRecRef.current = null;
        if (
          allowCloudFallback &&
          isMediaRecorderSupported() &&
          (code === 'language-not-supported' || code === 'network' || code === 'unsupported' || code === 'start_failed')
        ) {
          startNarrativeCloudCapture(false);
          return;
        }
        if (code !== 'aborted' && code !== 'no-speech') {
          const isDenied = code === 'not-allowed' || code === 'service-not-allowed';
          const msg = isDenied
            ? 'Microphone access is blocked. Please allow mic permission, type below, open in Chrome/Safari, or call 15 / 1122. — مائیکروفون کی اجازت بند ہے۔ اجازت دیں، نیچے لکھیں، یا 15 / 1122 پر کال کریں۔'
            : 'Could not capture speech right now. Please type below or open in Chrome/Safari. — آواز ریکارڈ نہیں ہو سکی۔ براہِ کرم نیچے لکھیں۔';
          setVoiceNotice(msg);
          onNotify(
            lang === 'ur' ? 'مائیک ایرر' : 'Microphone error',
            isDenied ? 'Allow microphone access or type manually.' : 'Could not capture speech. Please type manually.',
            'warning',
          );
        }
      },
      onEnd: () => {
        setDictatingNarrative(false);
        setNarrativeInterim('');
        narrativeRecRef.current = null;
      },
    });
    narrativeRecRef.current = handle;
  };

  const startNarrativeCloudCapture = (allowBrowserFallback = true) => {
    setVoiceNotice(null);
    const handle = startCloudAudioCapture({
      lang,
      autoStopOnSilence: false,
      onStart: () => {
        setDictatingNarrative(true);
        setTranscribingNarrative(false);
        setNarrativeInterim('');
      },
      onTranscribing: () => {
        setDictatingNarrative(false);
        setTranscribingNarrative(true);
      },
      onFinal: (text) => {
        setTranscribingNarrative(false);
        if (!text) return;
        setContent((prev) => (prev.trim() ? `${prev.trim()} ${text}` : text));
      },
      onError: (code) => {
        setDictatingNarrative(false);
        setTranscribingNarrative(false);
        narrativeRecRef.current = null;
        if (code === 'not-allowed') {
          setVoiceNotice('Microphone access is blocked. Please allow mic permission or type below. — مائیکروفون کی اجازت بند ہے۔ اجازت دیں یا نیچے لکھیں۔');
          return;
        }
        if (code === 'billing_required') {
          setVoiceNotice(
            lang === 'ur'
              ? 'سرور HD ٹرانسکرپشن کے لیے Settings > Secrets میں billing-enabled Gemini key ضروری ہے۔ برائے کرم Chrome/Safari میں براؤزر کا لائیو اردو مائیک استعمال کریں یا نیچے لکھیں۔'
              : 'Server HD transcription requires a billing-enabled Gemini key in Settings > Secrets. Please use Chrome/Safari live dictation or type below.',
          );
          return;
        }
        if ((code === 'unavailable' || code === 'cloud_failed') && allowBrowserFallback) {
          startNarrativeBrowserSpeech(false);
          return;
        }
        if (code === 'no-speech') {
          setVoiceNotice(lang === 'ur' ? 'کوئی آواز سنائی نہیں دی — دوبارہ بولیں۔' : 'No speech detected. Please try again.');
          return;
        }
        setVoiceNotice(
          lang === 'ur'
            ? 'آواز اردو تحریر میں تبدیل نہیں ہو سکی۔ دوبارہ کوشش کریں یا نیچے لکھیں۔'
            : 'Could not transcribe audio. Please try again or type below.',
        );
      },
      onEnd: () => {
        if (narrativeRecRef.current === handle) {
          setDictatingNarrative(false);
          setTranscribingNarrative(false);
          narrativeRecRef.current = null;
        }
      },
    });
    narrativeRecRef.current = handle;
  };

  const toggleNarrativeDictation = () => {
    if (transcribingNarrative) return;
    if (dictatingNarrative) {
      stopNarrativeDictation(false);
      return;
    }
    setVoiceNotice(null);
    // Start with live browser Web Speech (ur-PK -> ur-IN -> hi-IN) so Urdu text appears in real time
    // without losing audio when server Gemini billing is not enabled.
    startNarrativeBrowserSpeech(true);
  };

  // Report state
  const [category, setCategory] = useState<CaseCategory>('missing_person');
  const [reportType, setReportType] = useState<'missing' | 'found'>('missing');
  const [reportCoords, setReportCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [locatingReport, setLocatingReport] = useState(false);
  const [reportMapOpen, setReportMapOpen] = useState(false);
  const [categoryDetails, setCategoryDetails] = useState<CategoryDetails>({});
  const [reporterName, setReporterName] = useState('');
  const [reporterContact, setReporterContact] = useState('');
  const [relationship, setRelationship] = useState('Family member');
  const [contactPhone, setContactPhone] = useState('');
  const [contactMethods, setContactMethods] = useState<('whatsapp' | 'call')[]>(['whatsapp', 'call']);
  const [directContactConsent, setDirectContactConsent] = useState(false);
  const [personName, setPersonName] = useState('');
  const [age, setAge] = useState('');
  const [ageUnknown, setAgeUnknown] = useState(false);
  const [locationText, setLocationText] = useState('');
  const [locationUnknown, setLocationUnknown] = useState(false);
  const [lastKnownAt, setLastKnownAt] = useState('');
  const [content, setContent] = useState('');
  const [unknownInput, setUnknownInput] = useState('');
  const [unknowns, setUnknowns] = useState<string[]>([]);
  const [consent, setConsent] = useState(false);
  const [subjectPhoto, setSubjectPhoto] = useState<string | null>(null);
  const [subjectPhotoMime, setSubjectPhotoMime] = useState<'image/jpeg' | 'image/png' | 'image/webp'>('image/jpeg');
  const [extraPhotos, setExtraPhotos] = useState<
    { dataUrl: string; mimeType: 'image/jpeg' | 'image/png' | 'image/webp'; angleLabel: string }[]
  >([]);
  const [photoPublicConsent, setPhotoPublicConsent] = useState(true);
  const [photoLoading, setPhotoLoading] = useState(false);
  const reportPhotoInputRef = useRef<HTMLInputElement | null>(null);
  const extraPhotoInputRef = useRef<HTMLInputElement | null>(null);
  const reportCameraInputRef = useRef<HTMLInputElement | null>(null);
  const reportFormRef = useRef<HTMLFormElement | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<{ message: string; fixStep?: 1 | 3 } | null>(null);
  const [receipt, setReceipt] = useState<{
    publicReference: string;
    verificationToken: string;
    category?: CaseCategory;
    reportType?: 'missing' | 'found';
    categoryDetails?: CategoryDetails;
    personName?: string;
    approximateAge?: string;
    lastKnownLocation?: string;
    lastKnownAt?: string;
    description?: string;
  } | null>(null);
  const [posterOpen, setPosterOpen] = useState(false);
  const activeCatMeta = getCategoryMeta(category);
  const updateDetail = (key: keyof CategoryDetails, value: string) => {
    setCategoryDetails((prev) => ({ ...prev, [key]: value }));
  };
  const selectCategoryAndOpenDetails = (catId: CaseCategory) => {
    const nextMeta = getCategoryMeta(catId);
    const prevMeta = getCategoryMeta(category);
    setCategory(catId);
    if (prevMeta.isPerson !== nextMeta.isPerson) {
      setRelationship(nextMeta.isPerson ? 'Family member' : 'Owner');
    }
    setReceipt(null);
    setSubmitError(null);
    setStep(2);
    setTab('report');
    window.scrollTo({ top: 0, behavior: 'auto' });
  };
  const [dupChecking, setDupChecking] = useState(false);
  const [dupResult, setDupResult] = useState<{
    hasPossibleMatch: boolean;
    count: number;
    matches: {
      reference: string;
      reportType?: 'missing' | 'found';
      area: string;
      ageRange: string;
      score: number;
      minorProtected: boolean;
      reasons: string[];
    }[];
  } | null>(null);
  const [copied, setCopied] = useState<'ref' | 'tok' | null>(null);
  const [hasDraft, setHasDraft] = useState(false);
  const [draftSavedAt, setDraftSavedAt] = useState<string | null>(null);

  // Load any unsent local draft once on mount
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(DRAFT_KEY);
      if (raw) {
        const d = JSON.parse(raw);
        if (d.category) setCategory(normalizeCategory(d.category));
        if (d.reportType === 'found' || d.reportType === 'missing') setReportType(d.reportType);
        if (d.categoryDetails && typeof d.categoryDetails === 'object') setCategoryDetails(d.categoryDetails);
        if (d.reporterName) setReporterName(d.reporterName);
        if (d.reporterContact) setReporterContact(d.reporterContact);
        if (d.relationship) setRelationship(d.relationship);
        if (d.contactPhone) setContactPhone(d.contactPhone);
        if (Array.isArray(d.contactMethods)) setContactMethods(d.contactMethods);
        if (typeof d.directContactConsent === 'boolean') setDirectContactConsent(d.directContactConsent);
        if (d.personName) setPersonName(d.personName);
        if (d.age) setAge(d.age);
        if (typeof d.ageUnknown === 'boolean') setAgeUnknown(d.ageUnknown);
        if (d.locationText) setLocationText(d.locationText);
        if (typeof d.locationUnknown === 'boolean') setLocationUnknown(d.locationUnknown);
        if (d.lastKnownAt) setLastKnownAt(d.lastKnownAt);
        if (d.content) setContent(d.content);
        if (Array.isArray(d.unknowns)) setUnknowns(d.unknowns);
        if ([1, 2, 3, 4].includes(Number(d.step))) setStep(Number(d.step) as 1 | 2 | 3 | 4);
        if (typeof d.savedAt === 'string') setDraftSavedAt(d.savedAt);
        if (d.reporterName || d.personName || d.content || d.locationText) {
          setHasDraft(true);
        }
      }
    } catch {
      // ignore storage errors
    } finally {
      setDraftLoaded(true);
    }
  }, []);

  // Persist unsent draft locally so families on unstable connections don't lose progress
  useEffect(() => {
    if (!draftLoaded) return;
    const hasCategoryDetails = Object.values(categoryDetails).some(
      (v) => typeof v === 'string' && v.trim().length > 0,
    );
    const anyFilled = Boolean(
      reporterName.trim() ||
        reporterContact.trim() ||
        personName.trim() ||
        locationText.trim() ||
        content.trim() ||
        hasCategoryDetails,
    );
    try {
      if (anyFilled) {
        const savedAt = new Date().toISOString();
        window.localStorage.setItem(
          DRAFT_KEY,
          JSON.stringify({
            category,
            reportType,
            categoryDetails,
            reporterName,
            reporterContact,
            relationship,
            contactPhone,
            contactMethods,
            directContactConsent,
            personName,
            age,
            ageUnknown,
            locationText,
            locationUnknown,
            lastKnownAt,
            content,
            unknowns,
            step,
            savedAt,
          }),
        );
        setDraftSavedAt(savedAt);
        setHasDraft(true);
      } else {
        window.localStorage.removeItem(DRAFT_KEY);
        setDraftSavedAt(null);
        setHasDraft(false);
      }
    } catch {
      // ignore quota/private mode errors
    }
  }, [
    draftLoaded,
    category,
    reportType,
    categoryDetails,
    reporterName,
    reporterContact,
    relationship,
    contactPhone,
    contactMethods,
    directContactConsent,
    personName,
    age,
    ageUnknown,
    locationText,
    locationUnknown,
    lastKnownAt,
    content,
    unknowns,
    step,
  ]);

  const clearDraft = () => {
    setCategory('missing_person');
    setReportType('missing');
    setReportCoords(null);
    setCategoryDetails({});
    setReporterName('');
    setReporterContact('');
    setRelationship('Family member');
    setContactPhone('');
    setContactMethods(['whatsapp', 'call']);
    setDirectContactConsent(false);
    setPersonName('');
    setAge('');
    setAgeUnknown(false);
    setLocationText('');
    setLocationUnknown(false);
    setLastKnownAt('');
    setContent('');
    setUnknowns([]);
    setExtraPhotos([]);
    setSubjectPhoto(null);
    setConsent(false);
    setStep(1);
    setHasDraft(false);
    setDraftSavedAt(null);
    try {
      window.localStorage.removeItem(DRAFT_KEY);
    } catch {
      // ignore
    }
    onNotify('Draft cleared', 'Removed unsent report data from this device.', 'info');
  };

  // Status lookup state
  const [refInput, setRefInput] = useState('');
  const [tokenInput, setTokenInput] = useState('');
  const [lookingUp, setLookingUp] = useState(false);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [lookupData, setLookupData] = useState<StatusLookupResult | null>(null);
  const [followUp, setFollowUp] = useState('');
  const [sendingFollowUp, setSendingFollowUp] = useState(false);
  const [showRecoverConfirm, setShowRecoverConfirm] = useState(false);
  const [recoveryNote, setRecoveryNote] = useState('');
  const [markingRecovered, setMarkingRecovered] = useState(false);

  // Revocable contact preference editing state in Status Lookup
  const [prefPhone, setPrefPhone] = useState('');
  const [prefMethods, setPrefMethods] = useState<('whatsapp' | 'call')[]>([]);
  const [prefConsent, setPrefConsent] = useState(false);
  const [savingPrefs, setSavingPrefs] = useState(false);
  const [lookupPhotoConsent, setLookupPhotoConsent] = useState(true);
  const [lookupPhotoUploading, setLookupPhotoUploading] = useState(false);
  const [receiptPhotoUrl, setReceiptPhotoUrl] = useState<string | null>(null);

  // Partner application state
  const [orgName, setOrgName] = useState('');
  const [orgType, setOrgType] = useState<'hospital' | 'shelter' | 'transit' | 'ngo' | 'other'>('hospital');
  const [orgCity, setOrgCity] = useState('');
  const [orgEmail, setOrgEmail] = useState('');
  const [orgPhone, setOrgPhone] = useState('');
  const [orgSubmitted, setOrgSubmitted] = useState<string | null>(null);

  // Accordion state
  const [openFaq, setOpenFaq] = useState<number>(0);

  const combinedUnknowns = Array.from(
    new Set([
      ...(ageUnknown ? ['Age range unknown'] : []),
      ...(locationUnknown ? ['Last-known location unknown'] : []),
      ...unknowns,
    ]),
  );

  const knownCount = [
    reporterName.trim(),
    reporterContact.trim(),
    personName.trim(),
    !ageUnknown && age.trim(),
    !locationUnknown && locationText.trim(),
    lastKnownAt.trim(),
    content.trim().length >= 5 ? 'ok' : '',
  ].filter(Boolean).length;

  const validateStep = (s: number): string | null => {
    if (s === 1) {
      if (reporterName.trim().length < 2) {
        return lang === 'ur'
          ? 'برائے مہربانی اپنا نام درج کریں (کم از کم 2 حروف)۔'
          : 'Enter your name (at least 2 characters) to continue.';
      }
      if (reporterContact.trim().length < 3) {
        return lang === 'ur'
          ? 'درست فون نمبر یا ای میل درج کریں (کم از کم 3 حروف)۔'
          : 'Enter a contact email or phone number (at least 3 characters).';
      }
      if (directContactConsent || contactPhone.trim()) {
        const cleaned = contactPhone.trim().replace(/[\s\-().]/g, '');
        const normalized = cleaned.startsWith('00')
          ? `+${cleaned.slice(2)}`
          : /^03\d{9}$/.test(cleaned)
            ? `+92${cleaned.slice(1)}`
            : cleaned;
        if (directContactConsent && !normalized) {
          return lang === 'ur'
            ? 'ڈائریکٹ رابطے کے لیے فون نمبر درج کریں (مثال: 03001234567)۔'
            : 'Provide a phone number (e.g. 03001234567) when enabling direct contact.';
        }
        if (normalized && !/^\+?[1-9]\d{6,14}$/.test(normalized)) {
          return lang === 'ur'
            ? 'درست فون نمبر درج کریں (مثال: 03001234567 یا +923001234567)۔'
            : 'Enter a valid phone number (e.g. 03001234567 or +923001234567).';
        }
        if (directContactConsent && contactMethods.length === 0) {
          return lang === 'ur'
            ? 'برائے مہربانی واٹس ایپ یا سم کال میں سے کم از کم ایک طریقہ منتخب کریں۔'
            : 'Select WhatsApp, SIM Call, or both when enabling direct contact.';
        }
      }
    }
    if (s === 3) {
      if (content.trim().length < 5) {
        return lang === 'ur'
          ? 'برائے مہربانی واقعہ کی کم از کم 5 حروف کی تفصیل درج کریں۔'
          : 'Provide a brief description of circumstances (at least 5 characters).';
      }
    }
    return null;
  };

  const captureReportLocation = () => {
    setLocatingReport(true);
    requestSafeGeolocation(
      lang,
      ({ lat, lng }) => {
        setReportCoords({ lat, lng });
        setLocationUnknown(false);
        if (!locationText.trim()) {
          setLocationText(`Near ${lat}, ${lng}`);
        }
        setLocatingReport(false);
        onNotify(
          lang === 'ur' ? 'GPS پن لگ گیا' : 'GPS pin attached',
          lang === 'ur'
            ? 'تقریباً لوکیشن صرف عملے کی مدد کے لیے شامل کر دی گئی ہے۔'
            : 'Approximate coordinates saved for authorized responders only (never shown publicly).',
          'success',
        );
      },
      (err) => {
        setLocatingReport(false);
        onNotify(err.title, err.detail, 'warning');
        if (err.code === 'denied' || err.code === 'unavailable') {
          setReportMapOpen(true);
        }
      },
    );
  };

  const goNext = () => {
    setSubmitError(null);
    const err = validateStep(step);
    if (err) {
      onNotify(lang === 'ur' ? 'معلومات نامکمل ہیں' : 'Required detail missing', err, 'warning');
      return;
    }
    setStep((prev) => Math.min(4, prev + 1) as 1 | 2 | 3 | 4);
  };

  const handleSubmitReport = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError(null);
    const step1Err = validateStep(1);
    if (step1Err) {
      setSubmitError({ message: step1Err, fixStep: 1 });
      onNotify(lang === 'ur' ? 'معلومات نامکمل ہیں' : 'Required detail missing', step1Err, 'warning');
      return;
    }
    const step3Err = validateStep(3);
    if (step3Err) {
      setSubmitError({ message: step3Err, fixStep: 3 });
      onNotify(lang === 'ur' ? 'تفصیل نامکمل ہے' : 'Required detail missing', step3Err, 'warning');
      return;
    }
    if (!consent) {
      const msg =
        lang === 'ur'
          ? 'رپورٹ جمع کروانے سے پہلے نیچے پرائیویسی تصدیق کا باکس چیک کریں۔'
          : 'Check the privacy acknowledgement box above before submitting.';
      setSubmitError({ message: msg });
      onNotify(lang === 'ur' ? 'تصدیق لازمی ہے' : 'Privacy acknowledgement required', msg, 'warning');
      return;
    }
    setSubmitting(true);
    const cleanedDetails: CategoryDetails = Object.fromEntries(
      Object.entries(categoryDetails).filter(([, v]) => typeof v === 'string' && v.trim().length > 0),
    );
    const payload = {
      category,
      reportType,
      categoryDetails: cleanedDetails,
      reporterName: reporterName.trim(),
      reporterContact: reporterContact.trim(),
      relationship,
      personName: personName.trim() || undefined,
      approximateAge: ageUnknown ? 'Unknown' : age.trim() || 'Unknown',
      lastKnownLocationText: locationUnknown ? 'Unknown' : locationText.trim() || 'Unknown',
      lastKnownAt: lastKnownAt.trim() || undefined,
      originalContent: content.trim(),
      unknowns: combinedUnknowns,
      consentAcknowledged: true,
      contactPhone: contactPhone.trim() || undefined,
      contactMethods: directContactConsent ? contactMethods : [],
      directContactConsent,
      ...(reportCoords ? { latitude: reportCoords.lat, longitude: reportCoords.lng } : {}),
      ...(subjectPhoto ? { photoBase64: subjectPhoto, photoMimeType: subjectPhotoMime, photoPublicConsent } : {}),
      ...(extraPhotos.length > 0
        ? {
            extraPhotos: extraPhotos.map((p) => ({
              photoBase64: p.dataUrl,
              photoMimeType: p.mimeType,
              angleLabel: p.angleLabel,
            })),
          }
        : {}),
    };

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      const textPayload = {
        category: payload.category,
        categoryDetails: payload.categoryDetails,
        reporterName: payload.reporterName,
        reporterContact: payload.reporterContact,
        relationship: payload.relationship,
        personName: payload.personName,
        approximateAge: payload.approximateAge,
        lastKnownLocationText: payload.lastKnownLocationText,
        lastKnownAt: payload.lastKnownAt,
        originalContent: payload.originalContent,
        unknowns: payload.unknowns,
        consentAcknowledged: payload.consentAcknowledged,
        contactPhone: payload.contactPhone,
        contactMethods: payload.contactMethods,
        directContactConsent: payload.directContactConsent,
      };
      const queued = enqueueOfflineReport(
        textPayload,
        payload.personName || payload.lastKnownLocationText || 'Offline report',
      );
      let photoNote = '';
      if (subjectPhoto) {
        const photoRes = await saveOfflinePhoto(queued.id, {
          photoBase64: subjectPhoto,
          photoMimeType: subjectPhotoMime,
          photoPublicConsent,
        });
        if (photoRes.saved) {
          markOfflineReportHasPhoto(queued.id, true);
          photoNote =
            lang === 'ur'
              ? ' منسلک تصویر بھی آف لائن محفوظ کر لی گئی ہے۔'
              : ' Attached photo saved locally and will sync automatically.';
        } else {
          photoNote =
            photoRes.reason === 'too_large'
              ? lang === 'ur'
                ? ' تصویر 2MB سے بڑی تھی اس لیے محفوظ نہیں ہو سکی۔'
                : ' Photo exceeded the 2 MB offline cap and was not queued.'
              : photoRes.reason === 'limit_reached'
                ? lang === 'ur'
                  ? ' زیادہ سے زیادہ 5 آف لائن تصاویر محفوظ کی جا سکتی ہیں۔'
                  : ' Max 5 pending offline photos reached; report text was queued.'
                : lang === 'ur'
                  ? ' اس براؤزر میں آف لائن تصویر محفوظ نہیں ہو سکی۔'
                  : ' Offline photo storage unavailable; report text was queued.';
        }
      }
      setSubmitting(false);
      onNotify(
        lang === 'ur' ? 'رپورٹ آف لائن محفوظ ہو گئی' : 'Queued offline',
        (lang === 'ur'
          ? 'انٹرنیٹ بحال ہوتے ہی یہ رپورٹ خودکار طور پر بھیج دی جائے گی۔'
          : 'Saved on this device. It will auto-sync as soon as signal returns.') + photoNote,
        subjectPhoto && photoNote.includes('not ') ? 'warning' : 'info',
      );
      return;
    }

    try {
      const data = await apiFetch<{
        reportId: string;
        publicReference: string;
        verificationToken: string;
      }>('/public/reports', {
        method: 'POST',
        body: payload,
      });
      setSubmitError(null);
      setReceipt({
        publicReference: data.publicReference,
        verificationToken: data.verificationToken,
        category: payload.category,
        reportType: payload.reportType,
        categoryDetails: payload.categoryDetails,
        personName: payload.personName,
        approximateAge: payload.approximateAge,
        lastKnownLocation: payload.lastKnownLocationText,
        lastKnownAt: payload.lastKnownAt,
        description: payload.originalContent,
      });
      setReceiptPhotoUrl(subjectPhoto);
      onNotify(
        lang === 'ur' ? 'رپورٹ موصول ہو گئی' : 'Report received',
        `Reference ${data.publicReference} (${payload.reportType === 'found' ? 'FOUND · ' : ''}${activeCatMeta.labelEn}) queued for responder review.`,
        'success',
      );
      setContent('');
      setPersonName('');
      setAge('');
      setLocationText('');
      setReportCoords(null);
      setLastKnownAt('');
      setContactPhone('');
      setDirectContactConsent(false);
      setCategoryDetails({});
      setReportType('missing');
      setUnknowns([]);
      setSubjectPhoto(null);
      setExtraPhotos([]);
      setPhotoPublicConsent(true);
      setConsent(false);
      setDupResult(null);
      setStep(1);
      setHasDraft(false);
      setDraftSavedAt(null);
      try {
        window.localStorage.removeItem(DRAFT_KEY);
      } catch {
        // ignore
      }
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Unable to submit report.';
      setSubmitError({ message: msg });
      onNotify(lang === 'ur' ? 'رپورٹ جمع نہیں ہو سکی' : 'Submission failed', msg, 'warning');
    } finally {
      setSubmitting(false);
    }
  };

  const checkPublicDuplicates = async () => {
    setDupChecking(true);
    try {
      const cleanedDetails: CategoryDetails = Object.fromEntries(
        Object.entries(categoryDetails).filter(([, v]) => typeof v === 'string' && v.trim().length > 0),
      );
      const res = await apiFetch<{
        hasPossibleMatch: boolean;
        count: number;
        matches: {
          reference: string;
          reportType?: 'missing' | 'found';
          area: string;
          ageRange: string;
          score: number;
          minorProtected: boolean;
          reasons: string[];
        }[];
      }>('/public/reports/check-duplicates', {
        method: 'POST',
        body: {
          personName: personName.trim() || undefined,
          approximateAge: ageUnknown ? undefined : age.trim() || undefined,
          locationText: locationUnknown ? undefined : locationText.trim() || undefined,
          description: content.trim() || undefined,
          category,
          reportType,
          categoryDetails: cleanedDetails,
        },
      });
      setDupResult(res);
    } catch {
      onNotify('Check unavailable', 'Could not scan active cases right now.', 'warning');
    } finally {
      setDupChecking(false);
    }
  };

  const downloadReceipt = () => {
    if (!receipt) return;
    const text = [
      'KHOJ Missing-Person Report Receipt',
      '----------------------------------',
      `Public Reference: ${receipt.publicReference}`,
      `One-Time Verification Token: ${receipt.verificationToken}`,
      `Issued: ${new Date().toISOString()}`,
      '',
      'Store this file privately. The token is shown once and stored hashed.',
    ].join('\n');
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${receipt.publicReference}_receipt.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleLookup = async (e: React.FormEvent) => {
    e.preventDefault();
    setLookingUp(true);
    setLookupError(null);
    setLookupData(null);
    try {
      const data = await apiFetch<StatusLookupResult>('/public/reports/status', {
        method: 'POST',
        body: { publicReference: refInput, verificationToken: tokenInput },
      });
      setLookupData(data);
      setPrefMethods(data.contactPreferences?.contactMethods || []);
      setPrefConsent(Boolean(data.contactPreferences?.directContactConsent));
      setLookupPhotoConsent(data.photoPublicConsent ?? true);
      setPrefPhone('');
      setShowRecoverConfirm(false);
      setRecoveryNote('');
    } catch (err) {
      setLookupError(err instanceof ApiError ? err.message : 'Status lookup failed.');
    } finally {
      setLookingUp(false);
    }
  };

  const handleMarkRecovered = async () => {
    if (!lookupData) return;
    setMarkingRecovered(true);
    try {
      const res = await apiFetch<{
        status: string;
        statusNote: string;
        linkedCaseStatus: string | null;
        updatedAt: string;
      }>(`/public/reports/${lookupData.reportId}/mark-recovered`, {
        method: 'POST',
        body: {
          verificationToken: tokenInput.trim(),
          recoveryNote: recoveryNote.trim() || undefined,
        },
      });
      setLookupData((prev) =>
        prev
          ? {
              ...prev,
              status: res.status,
              statusNote: res.statusNote,
              linkedCaseStatus: res.linkedCaseStatus,
              updatedAt: res.updatedAt,
            }
          : prev,
      );
      setShowRecoverConfirm(false);
      setRecoveryNote('');
      onNotify(
        lang === 'ur' ? 'الحمدللہ — کیس بند کر دیا گیا' : 'Marked as recovered / closed',
        lang === 'ur'
          ? 'عوامی فہرست سے یہ کیس اور تصویر فوراً ہٹا دی گئی ہے۔'
          : 'Any active public listing and photo have been removed immediately.',
        'success',
      );
    } catch (err) {
      onNotify(
        lang === 'ur' ? 'اپ ڈیٹ ناکام' : 'Could not update status',
        err instanceof ApiError ? err.message : 'Please try again.',
        'warning',
      );
    } finally {
      setMarkingRecovered(false);
    }
  };

  const handleUpdateContactPrefs = async (revoke = false) => {
    if (!lookupData) return;
    setSavingPrefs(true);
    try {
      const updated = await apiFetch<{
        directContactConsent: boolean;
        contactRevoked: boolean;
        contactMethods: ('whatsapp' | 'call')[];
        maskedPhone: string | null;
      }>(`/public/reports/${lookupData.reportId}/contact-preferences`, {
        method: 'PATCH',
        body: {
          verificationToken: tokenInput,
          ...(prefPhone.trim() ? { contactPhone: prefPhone.trim() } : {}),
          contactMethods: prefMethods,
          directContactConsent: revoke ? false : prefConsent,
          revoke,
        },
      });
      setLookupData({ ...lookupData, contactPreferences: updated });
      setPrefConsent(updated.directContactConsent);
      setPrefMethods(updated.contactMethods);
      setPrefPhone('');
      onNotify(
        revoke ? 'Direct contact revoked' : 'Contact preferences saved',
        revoke
          ? 'Finders can no longer open WhatsApp or SIM Call links for this case.'
          : 'Your finder communication settings are updated.',
        revoke ? 'warning' : 'success',
      );
    } catch (err) {
      onNotify('Update failed', err instanceof ApiError ? err.message : 'Unable to update preferences.', 'warning');
    } finally {
      setSavingPrefs(false);
    }
  };

  const handleFollowUp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!lookupData || !followUp.trim()) return;
    setSendingFollowUp(true);
    try {
      await apiFetch(`/public/reports/${lookupData.reportId}/updates`, {
        method: 'POST',
        body: { verificationToken: tokenInput, updateText: followUp.trim() },
      });
      setFollowUp('');
      onNotify('Follow-up submitted', 'Your update has been queued for authorized responder review.', 'success');
    } catch (err) {
      onNotify('Update failed', err instanceof ApiError ? err.message : 'Unable to submit update.', 'warning');
    } finally {
      setSendingFollowUp(false);
    }
  };

  const handlePartnerApply = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiFetch<{ name: string }>('/organizations/apply', {
        method: 'POST',
        body: {
          name: orgName,
          organizationType: orgType,
          city: orgCity,
          contactEmail: orgEmail,
          contactPhone: orgPhone,
        },
      });
      setOrgSubmitted(res.name);
      setOrgName('');
      setOrgCity('');
      setOrgEmail('');
      setOrgPhone('');
      onNotify('Application queued', `${res.name} is awaiting supervisor verification.`, 'success');
    } catch (err) {
      onNotify('Application failed', err instanceof ApiError ? err.message : 'Please check inputs.', 'warning');
    }
  };

  const copyText = async (val: string, which: 'ref' | 'tok') => {
    try {
      await navigator.clipboard.writeText(val);
      setCopied(which);
      setTimeout(() => setCopied(null), 1500);
    } catch {
      // ignore
    }
  };

  const toggleUnknownChip = (label: string) => {
    setUnknowns((prev) => (prev.includes(label) ? prev.filter((x) => x !== label) : [...prev, label]));
  };

  const wizardSteps = [
    { id: 1 as const, label: t.wizardStep1 },
    { id: 2 as const, label: t.wizardStep2 },
    { id: 3 as const, label: t.wizardStep3 },
    { id: 4 as const, label: t.wizardStep4 },
  ];

  const activeStatusIdx = lookupData
    ? Math.max(0, STATUS_ORDER.indexOf(lookupData.status as (typeof STATUS_ORDER)[number]))
    : -1;

  const pageMeta: Record<Exclude<PublicPageId, 'home'>, { title: string; subtitle: string }> = {
    alerts: {
      title: lang === 'ur' ? 'فعال الرٹس فیڈ' : 'Active Alerts Feed',
      subtitle: lang === 'ur'
        ? 'شہر، قسم اور گمشدہ/ملا ہوا کے لحاظ سے عوامی طور پر محفوظ کیسز دیکھیں اور WhatsApp پر شیئر کریں۔'
        : 'Browse fresh public-safe missing & found cases filtered by city and category, and share alerts safely on WhatsApp.',
    },
    report: {
      title: lang === 'ur' ? 'گمشدہ یا ملا ہوا کی رپورٹ' : 'File a Report',
      subtitle: lang === 'ur'
        ? 'نجی اور انسانی نگرانی میں 4 مراحل کی رپورٹ — تفصیلات اور نامعلوم باتیں صاف درج کریں۔'
        : '4-step private intake wizard — share known facts and explicitly mark anything unknown.',
    },
    spotted: {
      title: lang === 'ur' ? 'کسی کو دیکھا یا کچھ ملا؟' : 'Spotted Someone / Found Something',
      subtitle: lang === 'ur'
        ? 'تصویر یا علاقے سے فعال کیسز تلاش کریں اور محفوظ اطلاع دیں۔'
        : 'Search active public listings by photo, area, or category and submit an unverified sighting.',
    },
    status: {
      title: lang === 'ur' ? 'رپورٹ کا اسٹیٹس چیک کریں' : 'Check Report Status',
      subtitle: lang === 'ur'
        ? 'اپنا ریفرنس کوڈ اور خفیہ ٹوکن درج کر کے اپ ڈیٹس یا واپسی کی تصدیق کریں۔'
        : 'Track approved updates, manage contact consent, or close a recovered case using your private token.',
    },
    partner: {
      title: lang === 'ur' ? 'ادارہ جاتی پارٹنر درخواست' : 'Partner Organization Application',
      subtitle: lang === 'ur'
        ? 'ہسپتال، شیلٹر، ایدھی/ریسکیو اور این جی اوز کے لیے تصدیق شدہ رسائی کی درخواست۔'
        : 'Apply for verified hospital, shelter, transit desk, or NGO referral coordination access.',
    },
    impact: {
      title: lang === 'ur' ? 'کمیونٹی و شفافیت' : 'Community & Transparency',
      subtitle: lang === 'ur'
        ? 'شہر کے لحاظ سے الرٹس، رضاکار اندراج اور مکمل شدہ کیسز کے محفوظ اعداد و شمار۔'
        : 'City-wise alert subscriptions, volunteer sign-up, and privacy-safe coordination metrics.',
    },
    privacy: {
      title: lang === 'ur' ? 'رازداری، تحفظ اور طریقہ کار' : 'Privacy, Safety & How It Works',
      subtitle: lang === 'ur'
        ? 'انسانی تصدیق، ڈیٹا تحفظ، اور ذمہ دار AI اصولوں کی مکمل تفصیل۔'
        : 'How human review, privacy protections, and uncertainty-aware workflows keep families safe.',
    },
  };

  return (
    <div className="space-y-6 animate-panel">
      {/* HOME PAGE — Focused Hero + 6 Category Cards + Secondary Links */}
      {tab === 'home' && (
        <div className="space-y-10">
          {/* Calm, trustworthy architectural hero */}
          <div className="grid gap-6 lg:grid-cols-12 pb-8 border-b border-line items-stretch">
            <div className="lg:col-span-8 flex flex-col justify-between gap-6">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-accent">
                  {t.publicEyebrow}
                </p>
                <h1 className="font-display text-3xl sm:text-[42px] font-bold tracking-tight text-ink mt-2.5 leading-[1.08] max-w-2xl">
                  {t.publicHeroTitle}
                </h1>
                <p className="text-sm sm:text-[15px] text-muted mt-3 max-w-xl leading-relaxed">
                  {t.publicHeroSubtitle}
                </p>
              </div>

              <div className="space-y-4">
                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => openTabAndScroll('report', 1)}
                    className="btn-primary-polish inline-flex items-center gap-2 rounded-lg bg-accent hover:bg-accent-hover px-5 py-2.5 text-sm font-semibold text-white cursor-pointer whitespace-nowrap"
                  >
                    <Send className="h-4 w-4 shrink-0" />
                    <span>{t.publicTabReport}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => openTabAndScroll('spotted')}
                    className="inline-flex items-center gap-2 rounded-lg border border-line bg-panel hover:bg-subtle px-5 py-2.5 text-sm font-medium text-ink cursor-pointer whitespace-nowrap transition-colors"
                  >
                    <SearchCheck className="h-4 w-4 text-accent shrink-0" />
                    <span>{t.publicTabSpotted}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => openTabAndScroll('status')}
                    className="inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2.5 text-sm font-medium text-muted hover:text-ink hover:bg-subtle/70 cursor-pointer whitespace-nowrap transition-colors"
                  >
                    <KeyRound className="h-3.5 w-3.5 shrink-0" />
                    <span>{t.publicTabStatus}</span>
                  </button>
                  {onOpenEasyMode && (
                    <button
                      type="button"
                      onClick={onOpenEasyMode}
                      className="inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2.5 text-sm font-medium text-accent hover:bg-accent-soft/60 cursor-pointer whitespace-nowrap transition-colors"
                    >
                      <Mic className="h-3.5 w-3.5 shrink-0" />
                      <span>{lang === 'ur' ? 'آسان موڈ' : 'Easy Mode'}</span>
                    </button>
                  )}
                </div>

                {/* Clean unboxed inline emergency helplines */}
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-muted pt-1">
                  <span className="inline-flex items-center gap-1 font-medium text-ink">
                    <Phone className="h-3 w-3 text-accent shrink-0" />
                    <span>{lang === 'ur' ? 'فوری ہیلپ لائن:' : 'Emergency:'}</span>
                  </span>
                  {[
                    { label: t.emergencyPolice, num: '15' },
                    { label: t.emergencyRescue, num: '1122' },
                    { label: t.emergencyEdhi, num: '115' },
                    { label: t.emergencyChhipa, num: '1020' },
                    { label: t.emergencyZainab, num: '1099' },
                    { label: t.emergencyChild, num: '1121' },
                  ].map((h, idx) => (
                    <span key={h.num} className="inline-flex items-center gap-3">
                      {idx > 0 && <span className="text-line" aria-hidden="true">·</span>}
                      <a
                        href={`tel:${h.num}`}
                        className="inline-flex items-center gap-1 hover:text-accent transition-colors whitespace-nowrap"
                      >
                        <span>{h.label}</span>
                        <span className="font-mono font-semibold text-ink tabular-nums">{h.num}</span>
                      </a>
                    </span>
                  ))}
                </div>
              </div>
            </div>

            <div className="lg:col-span-4 relative overflow-hidden rounded-2xl sidebar-surface text-white p-6 flex flex-col justify-between">
              {heroImgOk && (
                <img
                  src={heroBackdrop}
                  alt="KHOJ coordination desk with topographic city map"
                  referrerPolicy="no-referrer"
                  onError={() => setHeroImgOk(false)}
                  className="pointer-events-none absolute inset-0 h-full w-full object-cover opacity-28"
                />
              )}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#0D2124]/95 via-[#132E32]/86 to-[#163438]/80"
              />
              <div className="relative space-y-3">
                <div className="flex items-center gap-2 text-sm font-semibold text-white">
                  <ShieldCheck className="h-4 w-4 text-[#73CFCB] shrink-0" />
                  <span>{t.safeguardsTitle}</span>
                </div>
                <p className="text-xs text-[#D6E6E6] leading-relaxed">
                  {t.safeguardsBody}
                </p>
                <div className="pt-2 space-y-1.5 text-[11px] font-mono text-[#B7D5D6]">
                  <div>{t.safeguardsItem1}</div>
                  <div>{t.safeguardsItem2}</div>
                  <div>{t.safeguardsItem3}</div>
                </div>
              </div>
              <div className="relative mt-5 pt-4 border-t border-white/15 flex flex-wrap items-center justify-between gap-2 text-xs">
                <button
                  type="button"
                  onClick={() => openTabAndScroll('spotted')}
                  className="font-semibold text-[#7CE0DB] hover:text-white transition-colors cursor-pointer"
                >
                  {t.safeguardsCtaSighting}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (onOpenDirectory) onOpenDirectory();
                    else openTabAndScroll('status');
                  }}
                  className="inline-flex items-center gap-1 text-[#D2E4E5] hover:text-white transition-colors cursor-pointer"
                >
                  <Building2 className="h-3 w-3" />
                  <span>{onOpenDirectory ? (lang === 'ur' ? 'ہیلپ لائن ڈائریکٹری' : 'Directory') : t.safeguardsCtaStatus}</span>
                </button>
              </div>
            </div>
          </div>

          {/* 6 Category Cards — clicking any opens the dedicated /report page directly on Details */}
          <div ref={categoriesAnchorRef} className="space-y-4">
            <div className="flex flex-wrap items-end justify-between gap-2">
              <div>
                <h2 className="font-display text-lg font-bold text-ink">
                  {lang === 'ur' ? 'کس چیز کی رپورٹ کرنی ہے؟' : 'Start by choosing a category'}
                </h2>
                <p className="text-xs text-muted mt-0.5">
                  {lang === 'ur'
                    ? 'کسی بھی کارڈ پر کلک کریں — الگ رپورٹ صفحہ تفصیلات کے ساتھ کھل جائے گا۔'
                    : 'Click any card to open the dedicated report page directly on tailored details.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => openTabAndScroll('spotted')}
                className="inline-flex items-center gap-1 text-xs font-medium text-accent hover:underline cursor-pointer"
              >
                <span>{lang === 'ur' ? 'تمام فعال کیسز دیکھیں' : 'Browse active cases'}</span>
                <ArrowRight className="h-3.5 w-3.5 rtl:rotate-180" />
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
              {CATEGORY_LIST.map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => selectCategoryAndOpenDetails(cat.id)}
                  className="group rounded-xl border border-line bg-panel hover:border-accent/55 hover:bg-subtle/30 p-5 text-start flex items-start gap-4 cursor-pointer transition-colors"
                >
                  <span className="h-10 w-10 rounded-xl bg-subtle text-accent group-hover:bg-accent group-hover:text-white flex items-center justify-center shrink-0 transition-colors">
                    <CategoryIcon category={cat.id} className="h-5 w-5" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <div className="text-sm font-semibold text-ink">
                        {lang === 'ur' ? cat.labelUr : cat.labelEn}
                      </div>
                      <ArrowRight className="h-4 w-4 text-muted group-hover:text-accent shrink-0 rtl:rotate-180 transition-colors" />
                    </div>
                    <p className="text-xs text-muted leading-relaxed mt-1">
                      {lang === 'ur' ? cat.descUr : cat.descEn}
                    </p>
                  </div>
                </button>
              ))}
            </div>
          </div>

          {/* Quiet Secondary Page Links */}
          <div className="grid sm:grid-cols-3 gap-3 pt-4 border-t border-line">
            {([
              {
                id: 'impact' as PublicPageId,
                title: lang === 'ur' ? 'کمیونٹی و شفافیت' : 'Community & Impact',
                desc: lang === 'ur' ? 'شہر کے الرٹس اور رضاکار اندراج' : 'City alerts, volunteer sign-up & metrics',
              },
              {
                id: 'partner' as PublicPageId,
                title: lang === 'ur' ? 'ادارہ جاتی پارٹنر درخواست' : 'Partner Organizations',
                desc: lang === 'ur' ? 'ہسپتال، شیلٹر اور ریسکیو ڈیسک' : 'Apply for verified referral coordination',
              },
              {
                id: 'privacy' as PublicPageId,
                title: lang === 'ur' ? 'رازداری و حفاظتی اصول' : 'Privacy & Safeguards',
                desc: lang === 'ur' ? 'انسانی تصدیق اور محفوظ ڈیٹا' : 'How human review keeps families safe',
              },
            ]).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => openTabAndScroll(item.id)}
                className="group text-start rounded-xl border border-line bg-panel hover:border-accent/45 px-4 py-3.5 flex items-center justify-between gap-3 cursor-pointer transition-colors"
              >
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-ink">{item.title}</div>
                  <div className="text-xs text-muted mt-0.5 truncate">{item.desc}</div>
                </div>
                <ArrowRight className="h-4 w-4 text-muted group-hover:text-accent shrink-0 rtl:rotate-180 transition-colors" />
              </button>
            ))}
          </div>
        </div>
      )}

      {/* DEDICATED SUB-PAGE HEADER (Report, Spotted, Status, Partner, Impact, Privacy) */}
      {tab !== 'home' && (
        <div ref={sectionAnchorRef} className="pb-5 border-b border-line flex flex-wrap items-end justify-between gap-4">
          <div className="space-y-1.5 min-w-0">
            <button
              type="button"
              onClick={() => openTabAndScroll('home')}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-muted hover:text-accent cursor-pointer transition-colors"
            >
              <ArrowLeft className="h-3.5 w-3.5 rtl:rotate-180" />
              <span>{lang === 'ur' ? 'ہوم پر واپس جائیں' : 'Back to Home'}</span>
            </button>
            <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-ink">
              {pageMeta[tab].title}
            </h1>
            <p className="text-xs sm:text-sm text-muted max-w-2xl leading-relaxed">
              {pageMeta[tab].subtitle}
            </p>
          </div>
          {tab === 'report' && (
            <div className="flex flex-wrap items-center gap-1.5">
              {CATEGORY_LIST.map((cat) => {
                const selected = category === cat.id;
                return (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => selectCategoryAndOpenDetails(cat.id)}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-medium cursor-pointer transition-colors whitespace-nowrap ${
                      selected
                        ? 'border-accent bg-accent text-white'
                        : 'border-line bg-panel text-muted hover:text-ink hover:border-accent/40'
                    }`}
                  >
                    <CategoryIcon category={cat.id} className="h-3.5 w-3.5 shrink-0" />
                    <span>{lang === 'ur' ? cat.shortUr : cat.shortEn}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      <div>
      {/* Guided 4-Step Report Wizard */}
      {tab === 'report' && (
        <div className="grid gap-6 lg:grid-cols-12 items-start">
          <div className="lg:col-span-8">
            {receipt ? (
              <div className="rounded-xl border border-line bg-panel p-6 sm:p-8 space-y-6 animate-panel">
                <div className="flex items-start gap-3">
                  <CheckCircle2 className="h-6 w-6 text-accent shrink-0 mt-0.5" />
                  <div>
                    <h2 className="text-xl font-semibold text-ink">{t.receiptTitle}</h2>
                    <p className="text-sm text-muted mt-1">{t.receiptSubtitle}</p>
                  </div>
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="rounded-lg border border-line bg-subtle/60 p-4">
                    <div className="text-xs text-muted">{t.receiptRefLabel}</div>
                    <div className="mt-1 flex items-center justify-between gap-2">
                      <span className="font-mono text-sm font-semibold text-ink">{receipt.publicReference}</span>
                      <button
                        type="button"
                        onClick={() => copyText(receipt.publicReference, 'ref')}
                        className="inline-flex items-center gap-1 text-xs font-medium text-accent cursor-pointer"
                      >
                        {copied === 'ref' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                        <span>{copied === 'ref' ? (lang === 'ur' ? 'کاپی' : 'Copied') : lang === 'ur' ? 'کاپی کریں' : 'Copy'}</span>
                      </button>
                    </div>
                  </div>
                  <div className="rounded-lg border border-line bg-subtle/60 p-4">
                    <div className="text-xs text-muted">{t.receiptTokenLabel}</div>
                    <div className="mt-1 flex items-center justify-between gap-2">
                      <span className="font-mono text-sm font-semibold text-ink">{receipt.verificationToken}</span>
                      <button
                        type="button"
                        onClick={() => copyText(receipt.verificationToken, 'tok')}
                        className="inline-flex items-center gap-1 text-xs font-medium text-accent cursor-pointer"
                      >
                        {copied === 'tok' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                        <span>{copied === 'tok' ? (lang === 'ur' ? 'کاپی' : 'Copied') : lang === 'ur' ? 'کاپی کریں' : 'Copy'}</span>
                      </button>
                    </div>
                  </div>
                </div>
                <QrCodeCard reference={receipt.publicReference} lang={lang} />

                <div className="rounded-xl border border-line bg-canvas p-4 space-y-2.5">
                  <div className="text-xs font-bold uppercase tracking-wider text-accent">
                    {lang === 'ur' ? 'اب آگے کیا ہوگا؟' : 'What happens next'}
                  </div>
                  <ol className="space-y-1.5 text-xs text-ink leading-relaxed list-decimal list-inside">
                    <li>
                      {lang === 'ur'
                        ? 'مجاز ریسپانڈر آپ کی رپورٹ کا جائزہ لے گا (انسانی تصدیق کے بغیر عوامی اشاعت نہیں ہوتی)۔'
                        : 'An authorized responder reviews your report (no public release without human review).'}
                    </li>
                    <li>
                      {lang === 'ur'
                        ? 'اپنے ریفرنس کوڈ اور خفیہ ٹوکن کے ساتھ منظور شدہ اپ ڈیٹس محفوظ طریقے سے ٹریک کریں۔'
                        : 'Track approved status updates safely with your reference code and private verification token.'}
                    </li>
                    <li>
                      {lang === 'ur'
                        ? 'فوری خطرے کی صورت میں سیدھی کال کریں: پولیس 15، ریسکیو 1122، ایدھی 115، زینب الرٹ 1099۔'
                        : 'For immediate danger, call 15 / 1122 / 115 / 1099 directly.'}
                    </li>
                  </ol>
                  <p className="text-[11px] text-muted pt-1.5 border-t border-line/60">
                    {lang === 'ur'
                      ? 'نوٹ: خودکار SMS یا WhatsApp تصدیقی پیغامات کے لیے بیرونی میسجنگ گیٹ وے درکار ہے۔'
                      : 'Note: Automated SMS/WhatsApp confirmations require an external messaging gateway.'}
                  </p>
                </div>

                <div className="flex flex-wrap gap-2.5 print-hide">
                  <button
                    type="button"
                    onClick={() => {
                      setRefInput(receipt.publicReference);
                      setTokenInput(receipt.verificationToken);
                      setReceipt(null);
                      openTabAndScroll('status');
                    }}
                    className="btn-primary-polish px-4 py-2 text-xs sm:text-sm font-semibold text-white bg-accent hover:bg-accent-hover rounded-lg cursor-pointer"
                  >
                    {t.receiptOpenStatus}
                  </button>
                  <button
                    type="button"
                    onClick={() => setPosterOpen(true)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs sm:text-sm font-semibold border border-accent/50 bg-accent-soft/70 rounded-lg text-ink hover:bg-accent-soft cursor-pointer"
                  >
                    <ImagePlus className="h-4 w-4 text-accent" />
                    <span>{lang === 'ur' ? 'پوسٹر بنائیں (UR+EN)' : 'Generate Poster (UR+EN)'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={downloadReceipt}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs sm:text-sm font-medium border border-line rounded-lg text-ink hover:bg-subtle cursor-pointer"
                  >
                    <Download className="h-4 w-4" />
                    <span>{t.receiptDownload}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs sm:text-sm font-medium border border-line rounded-lg text-ink hover:bg-subtle cursor-pointer"
                  >
                    <Printer className="h-4 w-4" />
                    <span>{t.receiptPrint}</span>
                  </button>
                  <a
                    href={`https://wa.me/?text=${encodeURIComponent(
                      lang === 'ur'
                        ? `کھوج گمشدہ فرد رپورٹ ریفرنس: ${receipt.publicReference}\nٹریکنگ لنک: ${window.location.origin}/?ref=${encodeURIComponent(receipt.publicReference)}\n(حفاظت کی خاطر خفیہ ٹوکن شیئر نہیں کیا گیا)`
                        : `KHOJ Report Reference: ${receipt.publicReference}\nTrack safely: ${window.location.origin}/?ref=${encodeURIComponent(receipt.publicReference)}\n(Private verification token intentionally excluded for safety)`,
                    )}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs sm:text-sm font-medium border border-accent/40 bg-accent-soft/50 rounded-lg text-ink hover:bg-accent-soft cursor-pointer"
                  >
                    <MessageCircle className="h-4 w-4 text-accent" />
                    <span>{t.receiptShareSafe}</span>
                  </a>
                  <button
                    type="button"
                    onClick={() => setReceipt(null)}
                    className="px-3.5 py-2 text-xs sm:text-sm font-medium border border-line rounded-lg text-ink hover:bg-subtle cursor-pointer"
                  >
                    {t.receiptSubmitAnother}
                  </button>
                </div>

                {/* Rich WhatsApp Share Alert Card (EN / اردو) */}
                <div className="pt-2 print-hide">
                  <WhatsAppShareCard
                    lang={lang}
                    onGeneratePoster={() => setPosterOpen(true)}
                    alert={{
                      reference: receipt.publicReference,
                      reportType: receipt.reportType,
                      category: receipt.category,
                      personLabel: receipt.personName,
                      approximateAge: receipt.approximateAge,
                      generalArea: receipt.lastKnownLocation,
                      lastKnownAt: receipt.lastKnownAt,
                      categoryDetails: receipt.categoryDetails,
                      isProtectedMinor: receipt.category === 'missing_child',
                    }}
                  />
                </div>
              </div>
            ) : (
              <form ref={reportFormRef} onSubmit={handleSubmitReport} className="rounded-xl border border-line bg-panel overflow-hidden scroll-mt-32">
                {hasDraft && (
                  <div className="px-6 py-2.5 border-b border-line bg-accent-soft/40 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="text-ink font-medium">
                      {t.draftRestored}
                      {draftSavedAt && (
                        <span className="text-muted font-normal ms-2">
                          · {lang === 'ur' ? 'محفوظ وقت:' : 'Auto-saved'}{' '}
                          {new Date(draftSavedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                        </span>
                      )}
                    </span>
                    <button
                      type="button"
                      onClick={clearDraft}
                      className="inline-flex items-center gap-1 text-coral-crit hover:underline font-medium cursor-pointer"
                    >
                      <Trash2 className="h-3 w-3" />
                      <span>{t.clearDraft}</span>
                    </button>
                  </div>
                )}
                {/* Stepper Header with completion ticks & missing dots */}
                <div className="px-6 py-4 border-b border-line bg-subtle/35 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    {wizardSteps.map((ws) => {
                      const active = step === ws.id;
                      const hasDetailsFilled = Object.values(categoryDetails).some(
                        (v) => typeof v === 'string' && v.trim().length > 0,
                      );
                      const stepComplete =
                        ws.id === 1
                          ? reporterName.trim().length >= 2 && reporterContact.trim().length >= 3
                          : ws.id === 2
                            ? locationText.trim().length > 0 ||
                              locationUnknown ||
                              personName.trim().length > 0 ||
                              hasDetailsFilled
                            : ws.id === 3
                              ? content.trim().length >= 5
                              : consent;
                      const showMissingDot = !active && !stepComplete && (ws.id === 1 || ws.id === 3);
                      return (
                        <button
                          key={ws.id}
                          type="button"
                          onClick={() => setStep(ws.id)}
                          className={`inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
                            active
                              ? 'text-accent font-semibold'
                              : stepComplete
                                ? 'text-ink hover:text-accent'
                                : 'text-muted hover:text-ink'
                          }`}
                        >
                          {stepComplete ? (
                            <CheckCircle2 className="h-3.5 w-3.5 text-[#1D6E68] shrink-0" />
                          ) : showMissingDot ? (
                            <span
                              className="h-2 w-2 rounded-full bg-amber-warn shrink-0"
                              title={lang === 'ur' ? 'معلومات درکار ہیں' : 'Required info missing'}
                            />
                          ) : null}
                          <span>{ws.label}</span>
                        </button>
                      );
                    })}
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-subtle overflow-hidden">
                    <div
                      className="h-full bg-accent rounded-full transition-all duration-200"
                      style={{ width: `${(step / 4) * 100}%` }}
                    />
                  </div>
                </div>

                {/* Missing / Found Mode Toggle */}
                <div className="px-6 py-3 border-b border-line flex flex-wrap items-center justify-between gap-2.5">
                  <span className="text-[11px] font-medium text-muted">
                    {lang === 'ur' ? 'رپورٹ کی نوعیت' : 'Report type'}
                  </span>
                  <div className="inline-flex rounded-lg bg-subtle p-0.5 gap-0.5">
                    <button
                      type="button"
                      onClick={() => setReportType('missing')}
                      className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                        reportType === 'missing'
                          ? 'bg-panel text-ink shadow-xs'
                          : 'text-muted hover:text-ink'
                      }`}
                    >
                      {lang === 'ur' ? 'گمشدہ (میرا کھویا ہے)' : 'I Lost / Missing'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setReportType('found')}
                      className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                        reportType === 'found'
                          ? 'bg-accent text-white shadow-xs'
                          : 'text-muted hover:text-ink'
                      }`}
                    >
                      {lang === 'ur' ? 'مجھے ملا ہے (Found)' : 'I Found Something / Someone'}
                    </button>
                  </div>
                </div>

                <div className="p-6 sm:p-8 space-y-5 animate-panel">
                  {step === 1 && (
                    <>
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                          <h2 className="text-lg font-semibold text-ink">{t.step1Title}</h2>
                          <p className="text-xs text-muted mt-0.5">{t.step1Subtitle}</p>
                        </div>
                        <span className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-semibold ${activeCatMeta.badgeClass}`}>
                          <CategoryIcon category={category} className="h-3.5 w-3.5" />
                          <span>{lang === 'ur' ? activeCatMeta.labelUr : activeCatMeta.labelEn}</span>
                        </span>
                      </div>
                      <div className="grid gap-4 sm:grid-cols-2">
                        <label className="space-y-1">
                          <span className="text-xs font-medium text-ink">Your name *</span>
                          <input required value={reporterName} onChange={(e) => setReporterName(e.target.value)} placeholder="Reporter full name" className="w-full rounded-lg border border-line bg-canvas px-3 py-2.5 text-sm text-ink outline-none" />
                        </label>
                        <label className="space-y-1">
                          <span className="text-xs font-medium text-ink">Contact method (email or phone) *</span>
                          <input required value={reporterContact} onChange={(e) => setReporterContact(e.target.value)} placeholder="email@example.com or phone" className="w-full rounded-lg border border-line bg-canvas px-3 py-2.5 text-sm text-ink outline-none" />
                        </label>
                        <label className="space-y-1 sm:col-span-2">
                          <span className="text-xs font-medium text-ink">
                            {activeCatMeta.isPerson
                              ? lang === 'ur' ? 'گمشدہ فرد سے تعلق *' : 'Relationship to person *'
                              : lang === 'ur' ? 'گاڑی / سامان سے تعلق *' : 'Relationship to vehicle / item *'}
                          </span>
                          <select value={relationship} onChange={(e) => setRelationship(e.target.value)} className="w-full rounded-lg border border-line bg-canvas px-3 py-2.5 text-sm text-ink outline-none">
                            {activeCatMeta.isPerson ? (
                              <>
                                <option value="Family member">Family member</option>
                                <option value="Parent / Guardian">Parent / Guardian</option>
                                <option value="Sibling">Sibling</option>
                                <option value="Friend / Neighbor">Friend / Neighbor</option>
                                <option value="Caregiver / Institution">Caregiver / Institution</option>
                                <option value="Witness">Witness</option>
                              </>
                            ) : (
                              <>
                                <option value="Owner">Owner</option>
                                <option value="Family member">Family member</option>
                                <option value="Authorized driver / user">Authorized driver / user</option>
                                <option value="Employee / Business">Employee / Business</option>
                                <option value="Witness / Finder">Witness / Finder</option>
                              </>
                            )}
                          </select>
                        </label>
                      </div>

                      {/* Optional Direct Finder Contact & Consent Preferences */}
                      <div className="pt-5 border-t border-line space-y-3">
                        <div>
                          <div className="text-xs font-semibold text-ink">Direct sighting contact (optional &amp; revocable)</div>
                          <p className="text-[11px] text-muted mt-0.5 leading-relaxed">
                            Your phone number is <strong>never displayed publicly</strong>. If you opt in, people who submit a sighting can launch WhatsApp or SIM Call only after server-side permission checks.
                          </p>
                        </div>
                        <label className="block space-y-1">
                          <span className="text-xs font-medium text-ink">Phone number for sightings (WhatsApp / SIM)</span>
                          <input
                            type="tel"
                            value={contactPhone}
                            onChange={(e) => setContactPhone(e.target.value)}
                            placeholder="e.g., 03001234567 or +923001234567"
                            className="w-full rounded-lg border border-line bg-panel px-3 py-2 text-xs text-ink outline-none"
                          />
                        </label>
                        <div className="flex flex-wrap gap-3 text-xs">
                          <label className="inline-flex items-center gap-2 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={contactMethods.includes('whatsapp')}
                              onChange={() =>
                                setContactMethods((prev) =>
                                  prev.includes('whatsapp') ? prev.filter((m) => m !== 'whatsapp') : [...prev, 'whatsapp'],
                                )
                              }
                              className="accent-[#1D6E68]"
                            />
                            <MessageCircle className="h-3.5 w-3.5 text-accent" />
                            <span>Allow WhatsApp</span>
                          </label>
                          <label className="inline-flex items-center gap-2 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={contactMethods.includes('call')}
                              onChange={() =>
                                setContactMethods((prev) =>
                                  prev.includes('call') ? prev.filter((m) => m !== 'call') : [...prev, 'call'],
                                )
                              }
                              className="accent-[#1D6E68]"
                            />
                            <Phone className="h-3.5 w-3.5 text-accent" />
                            <span>Allow SIM Call</span>
                          </label>
                        </div>
                        <label className="flex items-start gap-2 text-xs text-ink cursor-pointer pt-1">
                          <input
                            type="checkbox"
                            checked={directContactConsent}
                            onChange={(e) => setDirectContactConsent(e.target.checked)}
                            className="mt-0.5 accent-[#1D6E68]"
                          />
                          <span>I explicitly consent to direct contact from finders who submit a relevant sighting. I can revoke this anytime via Check Status.</span>
                        </label>
                      </div>
                    </>
                  )}

                  {step === 2 && (
                    <>
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                          <h2 className="text-lg font-semibold text-ink">
                            {lang === 'ur' ? activeCatMeta.labelUr : activeCatMeta.labelEn} — {lang === 'ur' ? 'بنیادی تفصیلات اور مقام' : 'Details & last-known location'}
                          </h2>
                          <p className="text-xs text-muted mt-0.5">{t.step2Subtitle}</p>
                        </div>
                        <button
                          type="button"
                          onClick={scrollToCategories}
                          title={lang === 'ur' ? 'کیٹیگری تبدیل کرنے کے لیے کلک کریں' : 'Click to change category'}
                          className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-semibold cursor-pointer hover:opacity-85 transition-opacity ${activeCatMeta.badgeClass}`}
                        >
                          <CategoryIcon category={category} className="h-3.5 w-3.5" />
                          <span>{lang === 'ur' ? activeCatMeta.shortUr : activeCatMeta.shortEn}</span>
                          <span className="opacity-70 ms-0.5 text-[10px]">
                            ({lang === 'ur' ? 'تبدیل' : 'Change'})
                          </span>
                        </button>
                      </div>

                      {activeCatMeta.isPerson && (
                        <div className="pt-5 border-t border-line space-y-3.5">
                          <div className="text-xs font-semibold text-ink">
                            {lang === 'ur' ? 'شخص کی مزید پہچان اور تفصیلات' : 'Appearance & identifying details'}
                          </div>
                          <div className="grid gap-3 sm:grid-cols-2">
                            <label className="space-y-1">
                              <span className="text-xs font-medium text-ink">{lang === 'ur' ? 'جنس' : 'Gender'}</span>
                              <select value={categoryDetails.gender || ''} onChange={(e) => updateDetail('gender', e.target.value)} className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none">
                                <option value="">{lang === 'ur' ? 'منتخب کریں...' : 'Select gender...'}</option>
                                {GENDER_OPTIONS.map((g) => <option key={g} value={g}>{g}</option>)}
                              </select>
                            </label>
                            <label className="space-y-1">
                              <span className="text-xs font-medium text-ink">{lang === 'ur' ? 'قد / جسامت' : 'Height / build'}</span>
                              <input value={categoryDetails.heightBuild || ''} onChange={(e) => updateDetail('heightBuild', e.target.value)} placeholder="e.g. 5 ft 6 in, slim build" className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none" />
                            </label>
                            <label className="space-y-1">
                              <span className="text-xs font-medium text-ink">{lang === 'ur' ? 'آخری بار پہنے ہوئے کپڑے' : 'Clothing last worn'}</span>
                              <input value={categoryDetails.clothingLastWorn || ''} onChange={(e) => updateDetail('clothingLastWorn', e.target.value)} placeholder="e.g. Blue shalwar kameez, black jacket" className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none" />
                            </label>
                            <label className="space-y-1">
                              <span className="text-xs font-medium text-ink">{lang === 'ur' ? 'جوتے / چپل' : 'Footwear last worn'}</span>
                              <input value={categoryDetails.footwear || ''} onChange={(e) => updateDetail('footwear', e.target.value)} placeholder="e.g. White joggers, brown peshawari chappal" className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none" />
                            </label>
                            <label className="space-y-1 sm:col-span-2">
                              <span className="text-xs font-medium text-ink">{lang === 'ur' ? 'خاص نشان / زخم / عینک' : 'Identifying marks, scars, or glasses'}</span>
                              <input value={categoryDetails.identifyingMark || ''} onChange={(e) => updateDetail('identifyingMark', e.target.value)} placeholder="e.g. Glasses, scar on forehead, birthmark on right cheek" className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none" />
                            </label>
                            <label className="space-y-1 sm:col-span-2">
                              <span className="text-xs font-medium text-ink">{lang === 'ur' ? 'طبی حالت / خصوصی ضروریات' : 'Medical condition or special needs (optional)'}</span>
                              <input value={categoryDetails.medicalCondition || ''} onChange={(e) => updateDetail('medicalCondition', e.target.value)} placeholder="e.g. Diabetes, memory loss, speech difficulty, regular medication" className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none" />
                            </label>
                            <label className="space-y-1">
                              <span className="text-xs font-medium text-ink">{lang === 'ur' ? 'اسکول / کام کی جگہ' : 'School or workplace (optional)'}</span>
                              <input value={categoryDetails.schoolOrWorkplace || ''} onChange={(e) => updateDetail('schoolOrWorkplace', e.target.value)} placeholder="e.g. Govt High School / shop name" className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none" />
                            </label>
                            <label className="space-y-1">
                              <span className="text-xs font-medium text-ink">{lang === 'ur' ? 'گھر کا علاقہ / شہر' : 'Home area / city'}</span>
                              <input value={categoryDetails.homeCity || ''} onChange={(e) => updateDetail('homeCity', e.target.value)} placeholder="e.g. Gulberg, Lahore" className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none" />
                            </label>
                            <label className="space-y-1">
                              <span className="text-xs font-medium text-ink">{lang === 'ur' ? 'بولی جانے والی زبانیں' : 'Languages spoken'}</span>
                              <input value={categoryDetails.languagesSpoken || ''} onChange={(e) => updateDetail('languagesSpoken', e.target.value)} placeholder="e.g. Urdu, Punjabi, Pashto, Sindhi" className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none" />
                            </label>
                            <label className="space-y-1">
                              <span className="text-xs font-medium text-ink">{lang === 'ur' ? 'ہمراہ شخص کی تفصیل (اختیاری)' : 'Companion details (if with anyone)'}</span>
                              <input value={categoryDetails.companionDetails || ''} onChange={(e) => updateDetail('companionDetails', e.target.value)} placeholder="e.g. Alone, or with cousin/friend" className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none" />
                            </label>
                          </div>
                        </div>
                      )}

                      {category === 'missing_vehicle' && (
                        <div className="pt-5 border-t border-line space-y-4">
                          <div className="text-xs font-semibold text-ink">
                            {lang === 'ur' ? 'گاڑی کی تفصیلات' : 'Vehicle specifications'}
                          </div>
                          <div className="grid gap-3 sm:grid-cols-2">
                            <label className="space-y-1">
                              <span className="text-xs font-medium text-ink">{lang === 'ur' ? 'گاڑی کی قسم' : 'Vehicle type'}</span>
                              <select value={categoryDetails.vehicleType || ''} onChange={(e) => updateDetail('vehicleType', e.target.value)} className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none">
                                <option value="">{lang === 'ur' ? 'منتخب کریں...' : 'Select type...'}</option>
                                {VEHICLE_TYPES.map((vt) => <option key={vt} value={vt}>{vt}</option>)}
                              </select>
                            </label>
                            <label className="space-y-1">
                              <span className="text-xs font-medium text-ink">{lang === 'ur' ? 'رجسٹریشن نمبر پلیٹ' : 'Registration / Plate number'}</span>
                              <input value={categoryDetails.plateNumber || ''} onChange={(e) => updateDetail('plateNumber', e.target.value.toUpperCase())} placeholder="e.g. LEA-2024-123" className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs font-mono text-ink outline-none" />
                            </label>
                            <label className="space-y-1">
                              <span className="text-xs font-medium text-ink">{lang === 'ur' ? 'کمپنی / ماڈل' : 'Make & model'}</span>
                              <input value={categoryDetails.makeModel || ''} onChange={(e) => updateDetail('makeModel', e.target.value)} placeholder="e.g. Honda CD-70 / Corolla GLi" className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none" />
                            </label>
                            <label className="space-y-1">
                              <span className="text-xs font-medium text-ink">{lang === 'ur' ? 'رنگ' : 'Color'}</span>
                              <input value={categoryDetails.color || ''} onChange={(e) => updateDetail('color', e.target.value)} placeholder="e.g. White, Red, Black" className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none" />
                            </label>
                            <label className="space-y-1">
                              <span className="text-xs font-medium text-ink">{lang === 'ur' ? 'رجسٹریشن شہر' : 'Registration city'}</span>
                              <input value={categoryDetails.registrationCity || ''} onChange={(e) => updateDetail('registrationCity', e.target.value)} placeholder="e.g. Lahore, Islamabad, Karachi" className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none" />
                            </label>
                            <label className="space-y-1">
                              <span className="text-xs font-medium text-ink">{lang === 'ur' ? 'ماڈل سال' : 'Model year'}</span>
                              <input value={categoryDetails.modelYear || ''} onChange={(e) => updateDetail('modelYear', e.target.value)} placeholder="e.g. 2021" className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs font-mono text-ink outline-none" />
                            </label>
                            <label className="space-y-1">
                              <span className="text-xs font-medium text-ink">{lang === 'ur' ? 'انشورنس / ٹریکر اسٹیٹس' : 'Insurance or tracker status'}</span>
                              <select value={categoryDetails.trackerOrInsuranceStatus || ''} onChange={(e) => updateDetail('trackerOrInsuranceStatus', e.target.value)} className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none">
                                <option value="">{lang === 'ur' ? 'منتخب کریں...' : 'Select status...'}</option>
                                {TRACKER_STATUS_OPTIONS.map((opt) => <option key={opt} value={opt}>{opt}</option>)}
                              </select>
                            </label>
                            <label className="space-y-1">
                              <span className="text-xs font-medium text-ink">{lang === 'ur' ? 'آخری بار کس سمت جا رہی تھی؟' : 'Direction last seen heading'}</span>
                              <input value={categoryDetails.directionHeading || ''} onChange={(e) => updateDetail('directionHeading', e.target.value)} placeholder="e.g. Heading north toward Ring Road" className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none" />
                            </label>
                            <label className="space-y-1 sm:col-span-2">
                              <span className="text-xs font-medium text-ink">{lang === 'ur' ? 'حالت، ڈینٹ یا اضافی سامان' : 'Condition, dents, or aftermarket items'}</span>
                              <input value={categoryDetails.vehicleCondition || ''} onChange={(e) => updateDetail('vehicleCondition', e.target.value)} placeholder="e.g. Alloy rims, dent on left fender, roof rack, tinted glass" className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none" />
                            </label>
                            <label className="space-y-1 sm:col-span-2">
                              <span className="text-xs font-medium text-ink">{lang === 'ur' ? 'خاص نشانی / اسٹیکر (اختیاری)' : 'Unique mark / sticker (optional)'}</span>
                              <input value={categoryDetails.identifyingMark || ''} onChange={(e) => updateDetail('identifyingMark', e.target.value)} placeholder="e.g. Green sticker on rear windshield, broken side mirror" className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none" />
                            </label>
                          </div>

                          {/* Private / Staff-only Verification Subsection */}
                          <div className="rounded-lg bg-subtle/60 p-4 space-y-2.5">
                            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-amber-warn">
                              <Lock className="h-3.5 w-3.5 shrink-0" />
                              <span>
                                {lang === 'ur'
                                  ? 'نجی / صرف عملے کے لیے (عوامی لسٹ میں چھپا رہے گا)'
                                  : 'Private · Staff only (hidden from public listings)'}
                              </span>
                            </div>
                            <div className="grid gap-3 sm:grid-cols-2">
                              <label className="space-y-1">
                                <span className="text-xs font-medium text-ink">{lang === 'ur' ? 'چیسز نمبر (نجی)' : 'Chassis number'}</span>
                                <input value={categoryDetails.chassisNumber || ''} onChange={(e) => updateDetail('chassisNumber', e.target.value.toUpperCase())} placeholder="Private — staff verification only" className="w-full rounded-lg border border-line bg-panel px-3 py-2 text-xs font-mono text-ink outline-none" />
                              </label>
                              <label className="space-y-1">
                                <span className="text-xs font-medium text-ink">{lang === 'ur' ? 'انجن نمبر (نجی)' : 'Engine number'}</span>
                                <input value={categoryDetails.engineNumber || ''} onChange={(e) => updateDetail('engineNumber', e.target.value.toUpperCase())} placeholder="Private — staff verification only" className="w-full rounded-lg border border-line bg-panel px-3 py-2 text-xs font-mono text-ink outline-none" />
                              </label>
                              <label className="space-y-1 sm:col-span-2">
                                <span className="text-xs font-medium text-ink">{lang === 'ur' ? 'ایف آئی آر یا تھانہ حوالہ نمبر (نجی)' : 'FIR or police station reference (optional)'}</span>
                                <input value={categoryDetails.firReference || ''} onChange={(e) => updateDetail('firReference', e.target.value)} placeholder="e.g. FIR #123/2026 — Gulberg Police Station" className="w-full rounded-lg border border-line bg-panel px-3 py-2 text-xs text-ink outline-none" />
                              </label>
                            </div>
                          </div>
                        </div>
                      )}

                      {category === 'missing_belongings' && (
                        <div className="pt-5 border-t border-line space-y-4">
                          <div className="text-xs font-semibold text-ink">
                            {lang === 'ur' ? 'سامان کی تفصیلات' : 'Item details'}
                          </div>
                          <div className="grid gap-3 sm:grid-cols-2">
                            <label className="space-y-1">
                              <span className="text-xs font-medium text-ink">{lang === 'ur' ? 'سامان کی قسم' : 'Item type'}</span>
                              <select value={categoryDetails.itemType || ''} onChange={(e) => updateDetail('itemType', e.target.value)} className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none">
                                <option value="">{lang === 'ur' ? 'منتخب کریں...' : 'Select item type...'}</option>
                                {ITEM_TYPES.map((it) => <option key={it} value={it}>{it}</option>)}
                              </select>
                            </label>
                            <label className="space-y-1">
                              <span className="text-xs font-medium text-ink">{lang === 'ur' ? 'برانڈ / ماڈل' : 'Brand / model'}</span>
                              <input value={categoryDetails.brandModel || ''} onChange={(e) => updateDetail('brandModel', e.target.value)} placeholder="e.g. Samsung A54 / HP Laptop" className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none" />
                            </label>
                            <label className="space-y-1">
                              <span className="text-xs font-medium text-ink">{lang === 'ur' ? 'رنگ' : 'Color'}</span>
                              <input value={categoryDetails.color || ''} onChange={(e) => updateDetail('color', e.target.value)} placeholder="e.g. Black, Brown, Silver" className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none" />
                            </label>
                            <label className="space-y-1">
                              <span className="text-xs font-medium text-ink">{lang === 'ur' ? 'تخمینی مالیت' : 'Estimated value (optional)'}</span>
                              <input value={categoryDetails.estimatedValue || ''} onChange={(e) => updateDetail('estimatedValue', e.target.value)} placeholder="e.g. PKR 45,000" className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none" />
                            </label>
                            <label className="space-y-1 sm:col-span-2">
                              <span className="text-xs font-medium text-ink">{lang === 'ur' ? 'گم ہونے کی اصل جگہ (ٹیکسی / بازار / بس)' : 'Exact spot lost (e.g. taxi, rickshaw, market, bus)'}</span>
                              <input value={categoryDetails.exactSpotLost || ''} onChange={(e) => updateDetail('exactSpotLost', e.target.value)} placeholder="e.g. Left in white InDrive car near Liberty roundabout" className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none" />
                            </label>
                            <label className="space-y-1 sm:col-span-2">
                              <span className="text-xs font-medium text-ink">{lang === 'ur' ? 'بیگ یا پرس کے اندر موجود اشیاء' : 'Contents inside bag / wallet (optional)'}</span>
                              <input value={categoryDetails.contentsSummary || ''} onChange={(e) => updateDetail('contentsSummary', e.target.value)} placeholder="e.g. Charger, notebook, house keys, sunglasses" className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none" />
                            </label>
                            <label className="space-y-1">
                              <span className="text-xs font-medium text-ink">{lang === 'ur' ? 'ملکیت کا ثبوت / رسید' : 'Proof of ownership / receipt'}</span>
                              <select value={categoryDetails.proofOfOwnership || ''} onChange={(e) => updateDetail('proofOfOwnership', e.target.value)} className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none">
                                <option value="">{lang === 'ur' ? 'منتخب کریں...' : 'Select availability...'}</option>
                                {OWNERSHIP_PROOF_OPTIONS.map((opt) => <option key={opt} value={opt}>{opt}</option>)}
                              </select>
                            </label>
                            <label className="space-y-1">
                              <span className="text-xs font-medium text-ink">{lang === 'ur' ? 'انعام کی پیشکش (اختیاری)' : 'Reward offered note (optional)'}</span>
                              <input value={categoryDetails.rewardNote || ''} onChange={(e) => updateDetail('rewardNote', e.target.value)} placeholder="e.g. Reasonable reward for safe return" className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none" />
                            </label>
                            <label className="space-y-1 sm:col-span-2">
                              <span className="text-xs font-medium text-ink">{lang === 'ur' ? 'خاص نشانی / اسٹیکر / کیس' : 'Unique mark / sticker / case'}</span>
                              <input value={categoryDetails.identifyingMark || ''} onChange={(e) => updateDetail('identifyingMark', e.target.value)} placeholder="e.g. Blue silicone case, silver keychain" className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none" />
                            </label>
                          </div>

                          <div className="rounded-lg bg-subtle/60 p-4 space-y-2.5">
                            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-amber-warn">
                              <Lock className="h-3.5 w-3.5 shrink-0" />
                              <span>
                                {lang === 'ur'
                                  ? 'نجی / صرف عملے کے لیے (عوامی لسٹ میں چھپا رہے گا)'
                                  : 'Private · Staff only (hidden from public listings)'}
                              </span>
                            </div>
                            <div className="grid gap-3 sm:grid-cols-2">
                              <label className="space-y-1">
                                <span className="text-xs font-medium text-ink">{lang === 'ur' ? 'سیریل یا IMEI نمبر (نجی)' : 'Serial or IMEI number'}</span>
                                <input value={categoryDetails.serialOrImei || ''} onChange={(e) => updateDetail('serialOrImei', e.target.value)} placeholder="Private — never shown publicly" className="w-full rounded-lg border border-line bg-panel px-3 py-2 text-xs font-mono text-ink outline-none" />
                              </label>
                              <label className="space-y-1">
                                <span className="text-xs font-medium text-ink">{lang === 'ur' ? 'پولیس / ایف آئی آر حوالہ (اختیاری)' : 'Police / FIR reference (optional)'}</span>
                                <input value={categoryDetails.firReference || ''} onChange={(e) => updateDetail('firReference', e.target.value)} placeholder="e.g. Lost report #44/2026" className="w-full rounded-lg border border-line bg-panel px-3 py-2 text-xs text-ink outline-none" />
                              </label>
                            </div>
                          </div>
                        </div>
                      )}

                      {category === 'missing_documents' && (
                        <div className="pt-5 border-t border-line space-y-4">
                          <div className="text-xs font-semibold text-ink">
                            {lang === 'ur' ? 'دستاویزات کی تفصیلات' : 'Document details'}
                          </div>
                          <div className="grid gap-3 sm:grid-cols-2">
                            <label className="space-y-1">
                              <span className="text-xs font-medium text-ink">{lang === 'ur' ? 'دستاویز کی قسم' : 'Document type'}</span>
                              <select value={categoryDetails.documentType || ''} onChange={(e) => updateDetail('documentType', e.target.value)} className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none">
                                <option value="">{lang === 'ur' ? 'منتخب کریں...' : 'Select document type...'}</option>
                                {DOCUMENT_TYPES.map((dt) => <option key={dt} value={dt}>{dt}</option>)}
                              </select>
                            </label>
                            <label className="space-y-1">
                              <span className="text-xs font-medium text-ink">{lang === 'ur' ? 'جاری کنندہ ادارہ' : 'Issuing authority'}</span>
                              <input value={categoryDetails.issuingAuthority || ''} onChange={(e) => updateDetail('issuingAuthority', e.target.value)} placeholder="e.g. NADRA / Excise / University" className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none" />
                            </label>
                            <label className="space-y-1">
                              <span className="text-xs font-medium text-ink">{lang === 'ur' ? 'آخری 4 ہندسے (مکمل نمبر نہ لکھیں)' : 'Last 4 digits only (privacy safe)'}</span>
                              <input maxLength={4} value={categoryDetails.lastFourRef || ''} onChange={(e) => updateDetail('lastFourRef', e.target.value.replace(/[^a-zA-Z0-9]/g, '').slice(0, 4))} placeholder="e.g. 4821" className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs font-mono text-ink outline-none" />
                            </label>
                            <label className="space-y-1">
                              <span className="text-xs font-medium text-ink">{lang === 'ur' ? 'فائل / لفافے کا رنگ' : 'Folder / pouch color'}</span>
                              <input value={categoryDetails.color || ''} onChange={(e) => updateDetail('color', e.target.value)} placeholder="e.g. Clear plastic folder, brown envelope" className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none" />
                            </label>
                            <label className="space-y-1">
                              <span className="text-xs font-medium text-ink">{lang === 'ur' ? 'برانڈ / فائل لیبل (اختیاری)' : 'Brand / folder label (optional)'}</span>
                              <input value={categoryDetails.brandModel || ''} onChange={(e) => updateDetail('brandModel', e.target.value)} placeholder="e.g. Blue leather pouch" className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none" />
                            </label>
                            <label className="space-y-1">
                              <span className="text-xs font-medium text-ink">{lang === 'ur' ? 'تخمینی مالیت / فیس (اختیاری)' : 'Replacement value / note (optional)'}</span>
                              <input value={categoryDetails.estimatedValue || ''} onChange={(e) => updateDetail('estimatedValue', e.target.value)} placeholder="e.g. Original degree file" className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none" />
                            </label>
                            <label className="space-y-1 sm:col-span-2">
                              <span className="text-xs font-medium text-ink">{lang === 'ur' ? 'گم ہونے کی اصل جگہ (ٹیکسی / بازار / بس)' : 'Exact spot lost (e.g. taxi, photocopy shop, market)'}</span>
                              <input value={categoryDetails.exactSpotLost || ''} onChange={(e) => updateDetail('exactSpotLost', e.target.value)} placeholder="e.g. Left at photocopy counter near court gate" className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none" />
                            </label>
                            <label className="space-y-1 sm:col-span-2">
                              <span className="text-xs font-medium text-ink">{lang === 'ur' ? 'فائل یا پرس کے اندر دیگر کاغذات' : 'Other papers/items inside folder or wallet'}</span>
                              <input value={categoryDetails.contentsSummary || ''} onChange={(e) => updateDetail('contentsSummary', e.target.value)} placeholder="e.g. Matric certificate, 2 ATM cards, passport-size photos" className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none" />
                            </label>
                            <label className="space-y-1">
                              <span className="text-xs font-medium text-ink">{lang === 'ur' ? 'ملکیت کا ثبوت / کاپی موجود ہے؟' : 'Proof of ownership / photocopy available'}</span>
                              <select value={categoryDetails.proofOfOwnership || ''} onChange={(e) => updateDetail('proofOfOwnership', e.target.value)} className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none">
                                <option value="">{lang === 'ur' ? 'منتخب کریں...' : 'Select availability...'}</option>
                                {OWNERSHIP_PROOF_OPTIONS.map((opt) => <option key={opt} value={opt}>{opt}</option>)}
                              </select>
                            </label>
                            <label className="space-y-1">
                              <span className="text-xs font-medium text-ink">{lang === 'ur' ? 'انعام کی پیشکش (اختیاری)' : 'Reward offered note (optional)'}</span>
                              <input value={categoryDetails.rewardNote || ''} onChange={(e) => updateDetail('rewardNote', e.target.value)} placeholder="e.g. Reward for safe return" className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none" />
                            </label>
                          </div>

                          <div className="rounded-lg bg-subtle/60 p-4 space-y-2.5">
                            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-amber-warn">
                              <Lock className="h-3.5 w-3.5 shrink-0" />
                              <span>
                                {lang === 'ur'
                                  ? 'نجی / صرف عملے کے لیے (عوامی لسٹ میں چھپا رہے گا)'
                                  : 'Private · Staff only (hidden from public listings)'}
                              </span>
                            </div>
                            <div className="grid gap-3 sm:grid-cols-2">
                              <label className="space-y-1">
                                <span className="text-xs font-medium text-ink">{lang === 'ur' ? 'مکمل سیریل / حوالہ نمبر (نجی)' : 'Full serial / ref number (optional)'}</span>
                                <input value={categoryDetails.serialOrImei || ''} onChange={(e) => updateDetail('serialOrImei', e.target.value)} placeholder="Private — never shown publicly" className="w-full rounded-lg border border-line bg-panel px-3 py-2 text-xs font-mono text-ink outline-none" />
                              </label>
                              <label className="space-y-1">
                                <span className="text-xs font-medium text-ink">{lang === 'ur' ? 'پولیس گمشدگی رپورٹ حوالہ (نجی)' : 'Police / FIR reference (optional)'}</span>
                                <input value={categoryDetails.firReference || ''} onChange={(e) => updateDetail('firReference', e.target.value)} placeholder="e.g. DDR #89/2026" className="w-full rounded-lg border border-line bg-panel px-3 py-2 text-xs text-ink outline-none" />
                              </label>
                            </div>
                          </div>
                        </div>
                      )}

                      <div className="grid gap-4 sm:grid-cols-2">
                        <label className="space-y-1 sm:col-span-2">
                          <span className="text-xs font-medium text-ink">
                            {lang === 'ur' ? activeCatMeta.subjectLabelUr : activeCatMeta.subjectLabelEn}
                          </span>
                          <input
                            value={personName}
                            onChange={(e) => setPersonName(e.target.value)}
                            placeholder={lang === 'ur' ? activeCatMeta.subjectPlaceholderUr : activeCatMeta.subjectPlaceholderEn}
                            className="w-full rounded-lg border border-line bg-canvas px-3 py-2.5 text-sm text-ink outline-none"
                          />
                        </label>
                        <div className="space-y-1">
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-medium text-ink">
                              {lang === 'ur' ? activeCatMeta.ageLabelUr : activeCatMeta.ageLabelEn}
                            </span>
                            <label className="inline-flex items-center gap-1.5 text-xs text-muted cursor-pointer">
                              <input type="checkbox" checked={ageUnknown} onChange={(e) => setAgeUnknown(e.target.checked)} className="accent-[#287C78]" />
                              <span>Unknown</span>
                            </label>
                          </div>
                          <input
                            disabled={ageUnknown}
                            value={ageUnknown ? '' : age}
                            onChange={(e) => setAge(e.target.value)}
                            placeholder={ageUnknown ? 'Marked unknown' : lang === 'ur' ? activeCatMeta.agePlaceholderUr : activeCatMeta.agePlaceholderEn}
                            className="w-full rounded-lg border border-line bg-canvas px-3 py-2.5 text-sm text-ink disabled:opacity-50 outline-none"
                          />
                        </div>
                        <div className="space-y-1 sm:col-span-2">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-xs font-medium text-ink">
                              {reportType === 'found'
                                ? lang === 'ur' ? 'کس جگہ ملا؟ (علاقہ)' : 'Area where found'
                                : lang === 'ur' ? 'آخری معلوم علاقہ' : 'Last-known area'}
                            </span>
                            <div className="flex items-center gap-3">
                              <button
                                type="button"
                                disabled={locatingReport}
                                onClick={captureReportLocation}
                                className="inline-flex items-center gap-1 rounded-md border border-accent/40 bg-accent-soft/50 hover:bg-accent-soft px-2 py-0.5 text-[11px] font-semibold text-accent cursor-pointer disabled:opacity-60"
                              >
                                {locatingReport ? (
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                ) : (
                                  <Crosshair className="h-3 w-3" />
                                )}
                                <span>{lang === 'ur' ? 'میری لوکیشن (GPS)' : 'Use My Location (GPS)'}</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => setReportMapOpen(true)}
                                className="inline-flex items-center gap-1 rounded-md border border-line bg-canvas hover:bg-subtle px-2 py-0.5 text-[11px] font-medium text-ink cursor-pointer"
                              >
                                <MapPin className="h-3 w-3 text-accent" />
                                <span>{lang === 'ur' ? 'نقشے پر پن لگائیں' : 'Pin on Map'}</span>
                              </button>
                              <label className="inline-flex items-center gap-1.5 text-xs text-muted cursor-pointer">
                                <input type="checkbox" checked={locationUnknown} onChange={(e) => setLocationUnknown(e.target.checked)} className="accent-[#287C78]" />
                                <span>Unknown</span>
                              </label>
                            </div>
                          </div>
                          <div className="grid gap-2 sm:grid-cols-[170px_1fr]">
                            <select
                              aria-label={lang === 'ur' ? 'شہر منتخب کریں' : 'Select city'}
                              value={
                                (PAKISTAN_CITIES as readonly string[]).includes(
                                  (category === 'missing_vehicle'
                                    ? categoryDetails.registrationCity
                                    : categoryDetails.homeCity) || '',
                                )
                                  ? (category === 'missing_vehicle'
                                      ? categoryDetails.registrationCity
                                      : categoryDetails.homeCity) || ''
                                  : ''
                              }
                              onChange={(e) => {
                                const city = e.target.value;
                                if (!city) return;
                                const key = category === 'missing_vehicle' ? 'registrationCity' : 'homeCity';
                                updateDetail(key, city);
                                if (!locationText.trim() && city !== 'Other') {
                                  setLocationText(city);
                                  setLocationUnknown(false);
                                }
                              }}
                              className="w-full rounded-lg border border-line bg-canvas px-2.5 py-2.5 text-xs text-ink outline-none"
                            >
                              <option value="">{lang === 'ur' ? 'شہر منتخب کریں...' : 'Select city...'}</option>
                              {PAKISTAN_CITIES.map((city) => (
                                <option key={city} value={city}>
                                  {city}
                                </option>
                              ))}
                            </select>
                            <input
                              disabled={locationUnknown}
                              value={locationUnknown ? '' : locationText}
                              onChange={(e) => setLocationText(e.target.value)}
                              placeholder={locationUnknown ? 'Marked unknown' : 'General neighborhood or landmark'}
                              className="w-full rounded-lg border border-line bg-canvas px-3 py-2.5 text-sm text-ink disabled:opacity-50 outline-none"
                            />
                          </div>
                          {reportCoords && (
                            <div className="flex items-center justify-between gap-2 rounded-md border border-accent/30 bg-accent-soft/35 px-2.5 py-1 text-[11px] text-accent">
                              <span className="inline-flex items-center gap-1">
                                <MapPin className="h-3 w-3 shrink-0" />
                                <span>
                                  {lang === 'ur'
                                    ? `تقریباً GPS منسلک ہے (${reportCoords.lat}, ${reportCoords.lng}) — صرف عملے کے لیے`
                                    : `Approximate GPS attached (${reportCoords.lat}, ${reportCoords.lng}) · staff only`}
                                </span>
                              </span>
                              <button
                                type="button"
                                onClick={() => setReportCoords(null)}
                                className="text-muted hover:text-ink cursor-pointer"
                                aria-label="Remove GPS pin"
                              >
                                <X className="h-3 w-3" />
                              </button>
                            </div>
                          )}
                        </div>
                        <label className="space-y-1 sm:col-span-2">
                          <span className="text-xs font-medium text-ink">
                            {reportType === 'found'
                              ? lang === 'ur' ? 'ملنے کی تاریخ / وقت (اختیاری)' : 'Date / time found (optional)'
                              : lang === 'ur' ? 'آخری بار دیکھے جانے کی تاریخ / وقت (اختیاری)' : 'Last-known date / time (optional)'}
                          </span>
                          <input type="datetime-local" value={lastKnownAt} onChange={(e) => setLastKnownAt(e.target.value)} className="w-full rounded-lg border border-line bg-canvas px-3 py-2.5 text-sm text-ink outline-none" />
                        </label>

                        {/* Photo Upload / Camera Capture */}
                        <div className="sm:col-span-2 pt-5 border-t border-line space-y-3">
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div>
                              <div className="text-xs font-semibold text-ink flex items-center gap-1.5">
                                <Camera className="h-4 w-4 text-accent" />
                                <span>
                                  {activeCatMeta.isPerson
                                    ? lang === 'ur' ? 'گمشدہ فرد کی تصویر لگائیں' : 'Missing person photo (recommended)'
                                    : lang === 'ur' ? 'گاڑی یا سامان کی تصویر لگائیں' : 'Photo of vehicle / item (recommended)'}
                                </span>
                              </div>
                              <p className="text-[11px] text-muted mt-0.5 leading-relaxed">
                                {lang === 'ur'
                                  ? 'واضح تصویر اپ لوڈ کریں یا کیمرے سے لیں تاکہ لوگ پہچان کر اطلاع دے سکیں اور تصویری تلاش کام کرے۔'
                                  : 'Attach a clear photo so responders and finders can visually recognize and match sightings.'}
                              </p>
                            </div>
                          </div>

                          <input
                            ref={reportPhotoInputRef}
                            type="file"
                            accept="image/jpeg,image/png,image/webp"
                            className="hidden"
                            onChange={async (e) => {
                              const file = e.target.files?.[0];
                              e.target.value = '';
                              if (!file) return;
                              if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
                                onNotify(
                                  lang === 'ur' ? 'غلط فارمیٹ' : 'Unsupported format',
                                  lang === 'ur' ? 'JPG، PNG یا WebP تصویر منتخب کریں۔' : 'Please choose a JPG, PNG, or WebP photo.',
                                  'warning',
                                );
                                return;
                              }
                              setPhotoLoading(true);
                              try {
                                const prepared = await preparePhotoForSearch(file);
                                setSubjectPhoto(prepared.dataUrl);
                                setSubjectPhotoMime(prepared.mimeType);
                              } catch {
                                onNotify(
                                  lang === 'ur' ? 'تصویر لوڈ نہیں ہو سکی' : 'Could not read image',
                                  lang === 'ur' ? 'دوسری تصویر آزمائیں۔' : 'Please try another photo.',
                                  'warning',
                                );
                              } finally {
                                setPhotoLoading(false);
                              }
                            }}
                          />
                          <input
                            ref={reportCameraInputRef}
                            type="file"
                            accept="image/jpeg,image/png,image/webp"
                            capture="environment"
                            className="hidden"
                            onChange={async (e) => {
                              const file = e.target.files?.[0];
                              e.target.value = '';
                              if (!file) return;
                              setPhotoLoading(true);
                              try {
                                const prepared = await preparePhotoForSearch(file);
                                setSubjectPhoto(prepared.dataUrl);
                                setSubjectPhotoMime(prepared.mimeType);
                              } catch {
                                onNotify(
                                  lang === 'ur' ? 'تصویر لوڈ نہیں ہو سکی' : 'Could not read image',
                                  lang === 'ur' ? 'دوبارہ کوشش کریں۔' : 'Please try again.',
                                  'warning',
                                );
                              } finally {
                                setPhotoLoading(false);
                              }
                            }}
                          />

                          <input
                            ref={extraPhotoInputRef}
                            type="file"
                            accept="image/jpeg,image/png,image/webp"
                            className="hidden"
                            onChange={async (e) => {
                              const file = e.target.files?.[0];
                              e.target.value = '';
                              if (!file || extraPhotos.length >= 2) return;
                              if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
                                onNotify(
                                  lang === 'ur' ? 'غلط فارمیٹ' : 'Unsupported format',
                                  lang === 'ur' ? 'JPG، PNG یا WebP تصویر منتخب کریں۔' : 'Please choose a JPG, PNG, or WebP photo.',
                                  'warning',
                                );
                                return;
                              }
                              setPhotoLoading(true);
                              try {
                                const prepared = await preparePhotoForSearch(file);
                                const defaultAngle =
                                  extraPhotos.length === 0 ? 'Clothing / Full view' : 'Detail / Identifying angle';
                                setExtraPhotos((prev) =>
                                  prev.length < 2
                                    ? [...prev, { dataUrl: prepared.dataUrl, mimeType: prepared.mimeType, angleLabel: defaultAngle }]
                                    : prev,
                                );
                              } catch {
                                onNotify(
                                  lang === 'ur' ? 'تصویر لوڈ نہیں ہو سکی' : 'Could not read image',
                                  lang === 'ur' ? 'دوسری تصویر آزمائیں۔' : 'Please try another photo.',
                                  'warning',
                                );
                              } finally {
                                setPhotoLoading(false);
                              }
                            }}
                          />

                          {!subjectPhoto ? (
                            <div className="flex flex-wrap items-center gap-2">
                              <button
                                type="button"
                                disabled={photoLoading}
                                onClick={() => reportPhotoInputRef.current?.click()}
                                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-accent/40 bg-accent-soft/60 hover:bg-accent-soft text-xs font-semibold text-ink cursor-pointer disabled:opacity-60"
                              >
                                {photoLoading ? <Loader2 className="h-3.5 w-3.5 animate-spin text-accent" /> : <ImagePlus className="h-3.5 w-3.5 text-accent" />}
                                <span>{lang === 'ur' ? 'گیلری سے تصویر (3 تک)' : 'Upload photo (up to 3)'}</span>
                              </button>
                              <button
                                type="button"
                                disabled={photoLoading}
                                onClick={() => reportCameraInputRef.current?.click()}
                                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-line bg-panel hover:bg-subtle text-xs font-semibold text-ink cursor-pointer disabled:opacity-60"
                              >
                                <Camera className="h-3.5 w-3.5 text-accent" />
                                <span>{lang === 'ur' ? 'کیمرے سے لیں' : 'Take photo'}</span>
                              </button>
                            </div>
                          ) : (
                            <div className="space-y-3">
                              <div className="flex flex-wrap items-start gap-4">
                                <div className="relative h-24 w-24 rounded-xl overflow-hidden border border-line bg-panel shrink-0">
                                  <img src={subjectPhoto} alt="Primary subject preview" className="h-full w-full object-cover" />
                                  <span className="absolute bottom-1 start-1 rounded bg-slate-950/75 px-1.5 py-0.5 text-[9.5px] font-medium text-white">
                                    {lang === 'ur' ? 'بنیادی' : 'Primary'}
                                  </span>
                                </div>
                                <div className="flex-1 min-w-[180px] space-y-2.5">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <button
                                      type="button"
                                      onClick={() => reportPhotoInputRef.current?.click()}
                                      className="px-2.5 py-1.5 rounded-md border border-line bg-panel hover:bg-subtle text-[11px] font-medium text-ink cursor-pointer"
                                    >
                                      {lang === 'ur' ? 'تصویر بدلیں' : 'Change primary'}
                                    </button>
                                    {extraPhotos.length < 2 && (
                                      <button
                                        type="button"
                                        disabled={photoLoading}
                                        onClick={() => extraPhotoInputRef.current?.click()}
                                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-accent/40 bg-accent-soft/50 hover:bg-accent-soft text-[11px] font-semibold text-ink cursor-pointer"
                                      >
                                        <Images className="h-3 w-3 text-accent" />
                                        <span>
                                          {lang === 'ur'
                                            ? `مزید تصویر شامل کریں (${1 + extraPhotos.length}/3)`
                                            : `Add angle (${1 + extraPhotos.length}/3)`}
                                        </span>
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setSubjectPhoto(null);
                                        setExtraPhotos([]);
                                      }}
                                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-line bg-panel hover:bg-subtle text-[11px] font-medium text-coral-crit cursor-pointer"
                                    >
                                      <X className="h-3 w-3" />
                                      <span>{lang === 'ur' ? 'سب ہٹائیں' : 'Remove all'}</span>
                                    </button>
                                  </div>
                                  <label className="flex items-start gap-2 text-[11px] text-ink cursor-pointer">
                                    <input
                                      type="checkbox"
                                      checked={photoPublicConsent}
                                      onChange={(e) => setPhotoPublicConsent(e.target.checked)}
                                      className="mt-0.5 accent-[#287C78]"
                                    />
                                    <span className="leading-snug">
                                      {lang === 'ur'
                                        ? 'ان تصاویر کو عوامی "فعال الرٹس" اور تصویری تلاش میں دکھائیں تاکہ لوگ پہچان سکیں۔'
                                        : 'Display these photos on Active Alerts and "Spotted Someone" so finders can recognize them.'}
                                    </span>
                                  </label>
                                </div>
                              </div>

                              {/* Additional Angle Photos (Slots 2 & 3) */}
                              {extraPhotos.length > 0 && (
                                <div className="grid gap-2.5 sm:grid-cols-2 pt-2 border-t border-line/60">
                                  {extraPhotos.map((extra, idx) => (
                                    <div
                                      key={idx}
                                      className="flex items-center gap-2.5 rounded-lg border border-line bg-panel p-2"
                                    >
                                      <img
                                        src={extra.dataUrl}
                                        alt={`Extra angle ${idx + 2}`}
                                        className="h-14 w-14 rounded-md object-cover border border-line shrink-0"
                                      />
                                      <div className="flex-1 min-w-0 space-y-1">
                                        <select
                                          value={extra.angleLabel}
                                          onChange={(e) => {
                                            const val = e.target.value;
                                            setExtraPhotos((prev) =>
                                              prev.map((item, i) => (i === idx ? { ...item, angleLabel: val } : item)),
                                            );
                                          }}
                                          className="w-full rounded border border-line bg-canvas px-2 py-1 text-[11px] text-ink outline-none"
                                        >
                                          <option value="Clothing / Full view">
                                            {lang === 'ur' ? 'لباس / پورا منظر' : 'Clothing / Full view'}
                                          </option>
                                          <option value="Identifying mark">
                                            {lang === 'ur' ? 'شناختی نشان' : 'Identifying mark'}
                                          </option>
                                          <option value="Vehicle side / plate">
                                            {lang === 'ur' ? 'گاڑی کی سائیڈ / پلیٹ' : 'Vehicle side / plate'}
                                          </option>
                                          <option value="Detail / Identifying angle">
                                            {lang === 'ur' ? 'دیگر زاویہ' : 'Detail / Other angle'}
                                          </option>
                                        </select>
                                        <button
                                          type="button"
                                          onClick={() => setExtraPhotos((prev) => prev.filter((_, i) => i !== idx))}
                                          className="inline-flex items-center gap-1 text-[10.5px] text-coral-crit hover:underline cursor-pointer"
                                        >
                                          <X className="h-3 w-3" />
                                          <span>{lang === 'ur' ? 'ہٹائیں' : 'Remove'}</span>
                                        </button>
                                      </div>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    </>
                  )}

                  {step === 3 && (
                    <>
                      <div>
                        <h2 className="text-lg font-semibold text-ink">{t.step3Title}</h2>
                        <p className="text-xs text-muted mt-0.5">{t.step3Subtitle}</p>
                      </div>
                      <div className="space-y-1.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <label htmlFor="khoj-report-narrative" className="text-xs font-medium text-ink">
                            Descriptive narrative *
                          </label>
                          <button
                            type="button"
                            disabled={transcribingNarrative}
                            onClick={toggleNarrativeDictation}
                            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-[11px] font-medium transition-colors cursor-pointer disabled:opacity-60 ${
                              dictatingNarrative
                                ? 'border-coral-crit/60 bg-coral-crit/10 text-coral-crit'
                                : 'border-line bg-panel hover:bg-subtle text-ink'
                            }`}
                          >
                            {transcribingNarrative ? (
                              <>
                                <Loader2 className="h-3.5 w-3.5 animate-spin text-accent" />
                                <span>{lang === 'ur' ? 'اردو تحریر بن رہی ہے…' : 'Transcribing…'}</span>
                              </>
                            ) : dictatingNarrative ? (
                              <>
                                <MicOff className="h-3.5 w-3.5" />
                                <span>{lang === 'ur' ? 'رکیں اور اردو لکھیں' : 'Stop dictation'}</span>
                              </>
                            ) : (
                              <>
                                <Mic className="h-3.5 w-3.5 text-accent" />
                                <span>{lang === 'ur' ? 'اردو میں بول کر لکھیں' : 'Dictate (EN / اردو)'}</span>
                              </>
                            )}
                          </button>
                        </div>
                        <textarea
                          id="khoj-report-narrative"
                          required
                          minLength={5}
                          rows={5}
                          value={content}
                          onChange={(e) => setContent(e.target.value)}
                          placeholder={
                            lang === 'ur'
                              ? 'جو کچھ معلوم ہے لکھیں یا مائیک سے بول کر درج کریں...'
                              : 'Share what is known and note any uncertainty...'
                          }
                          className="w-full rounded-lg border border-line bg-canvas px-3 py-2.5 text-sm text-ink outline-none"
                        />
                        {dictatingNarrative && (
                          <p className="text-[11px] text-accent font-medium animate-pulse">
                            {narrativeInterim
                              ? `${lang === 'ur' ? 'سن رہا ہے:' : 'Listening:'} ${narrativeInterim}`
                              : lang === 'ur'
                                ? 'سن رہا ہوں (اردو)... اب بولیں، الفاظ خودبخود درج ہوں گے'
                                : 'Listening… speak now'}
                          </p>
                        )}
                        {transcribingNarrative && (
                          <p className="text-[11px] text-accent font-medium">
                            {lang === 'ur'
                              ? 'آپ کی آواز کو اردو تحریر میں تبدیل کیا جا رہا ہے…'
                              : 'Converting your voice to text…'}
                          </p>
                        )}
                        {voiceNotice && (
                          <div className="rounded-lg border border-amber-warn/40 bg-subtle px-3 py-2 text-[11px] text-ink leading-relaxed">
                            {voiceNotice}
                          </div>
                        )}
                      </div>
                      <div className="space-y-3 pt-2 border-t border-line">
                        <span className="text-xs font-medium text-ink block">Quick-mark unknown details</span>
                        <div className="flex flex-wrap gap-1.5">
                          {(activeCatMeta.unknownPrompts || UNKNOWN_PROMPTS).map((item) => {
                            const selected = unknowns.includes(item);
                            return (
                              <button
                                key={item}
                                type="button"
                                onClick={() => toggleUnknownChip(item)}
                                className={`px-3 py-1.5 text-xs font-medium rounded-md border transition-colors cursor-pointer ${
                                  selected
                                    ? 'border-accent bg-accent-soft text-accent'
                                    : 'border-line bg-canvas text-muted hover:text-ink'
                                }`}
                              >
                                {selected ? `✓ ${item}` : `+ ${item}`}
                              </button>
                            );
                          })}
                        </div>
                        <div className="flex gap-2">
                          <input
                            value={unknownInput}
                            onChange={(e) => setUnknownInput(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                if (unknownInput.trim()) {
                                  setUnknowns((prev) => Array.from(new Set([...prev, unknownInput.trim()])));
                                  setUnknownInput('');
                                }
                              }
                            }}
                            placeholder="Add another unconfirmed detail..."
                            className="flex-1 rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              if (unknownInput.trim()) {
                                setUnknowns((prev) => Array.from(new Set([...prev, unknownInput.trim()])));
                                setUnknownInput('');
                              }
                            }}
                            className="px-3.5 py-2 text-xs font-medium border border-line rounded-lg text-ink hover:bg-subtle cursor-pointer"
                          >
                            Add
                          </button>
                        </div>
                        {unknowns.filter((u) => !(activeCatMeta.unknownPrompts || UNKNOWN_PROMPTS).includes(u)).length > 0 && (
                          <div className="flex flex-wrap gap-2">
                            {unknowns
                              .filter((u) => !(activeCatMeta.unknownPrompts || UNKNOWN_PROMPTS).includes(u))
                              .map((u) => (
                                <button
                                  key={u}
                                  type="button"
                                  onClick={() => setUnknowns((prev) => prev.filter((item) => item !== u))}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs rounded-md bg-subtle text-ink cursor-pointer"
                                >
                                  <span>{u}</span>
                                  <X className="h-3 w-3 text-muted" />
                                </button>
                              ))}
                          </div>
                        )}
                      </div>
                    </>
                  )}

                  {step === 4 && (
                    <>
                      <div>
                        <h2 className="text-lg font-semibold text-ink">{t.step4Title}</h2>
                        <p className="text-xs text-muted mt-0.5">{t.step4Subtitle}</p>
                      </div>
                      {(reporterName.trim().length < 2 || reporterContact.trim().length < 3) && (
                        <div className="rounded-lg border border-amber-warn/40 bg-amber-warn/8 px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                          <span className="text-ink font-medium">
                            {lang === 'ur'
                              ? 'رپورٹ جمع کروانے سے پہلے مرحلہ 1 میں اپنا نام اور رابطہ نمبر درج کریں۔'
                              : 'Add your name and contact info in Step 1 before submitting.'}
                          </span>
                          <button
                            type="button"
                            onClick={() => setStep(1)}
                            className="font-semibold text-accent underline cursor-pointer whitespace-nowrap"
                          >
                            {lang === 'ur' ? 'مرحلہ 1 پر جائیں' : 'Fill Step 1'}
                          </button>
                        </div>
                      )}
                      <dl className="divide-y divide-line border border-line rounded-lg bg-canvas/50 text-xs">
                        <div className="px-4 py-2.5 flex justify-between items-center gap-4">
                          <dt className="text-muted">{lang === 'ur' ? 'کیٹیگری' : 'Category'}</dt>
                          <dd className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11px] font-semibold ${activeCatMeta.badgeClass}`}>
                            <CategoryIcon category={category} className="h-3 w-3" />
                            <span>{lang === 'ur' ? activeCatMeta.labelUr : activeCatMeta.labelEn}</span>
                          </dd>
                        </div>
                        {getCategoryDetailRows(category, categoryDetails, { includePrivate: true, lang }).map((row) => (
                          <div key={row.key} className="px-4 py-2.5 flex justify-between items-start gap-4">
                            <dt className="text-muted inline-flex items-center gap-1">
                              {row.isPrivate && <Lock className="h-3 w-3 text-amber-warn shrink-0" />}
                              <span>{row.label}</span>
                            </dt>
                            <dd className="text-ink font-medium text-end break-words max-w-[60%]">
                              {row.value}
                              {row.isPrivate && (
                                <span className="ms-1.5 text-[10px] font-semibold text-amber-warn">
                                  ({lang === 'ur' ? 'صرف عملہ' : 'staff only'})
                                </span>
                              )}
                            </dd>
                          </div>
                        ))}
                        <div className="px-4 py-2.5 flex justify-between gap-4"><dt className="text-muted">Reporter</dt><dd className="text-ink font-medium text-end">{reporterName ? `${reporterName} · ${relationship}` : 'Missing — complete Step 1'}</dd></div>
                        <div className="px-4 py-2.5 flex justify-between gap-4"><dt className="text-muted">Contact</dt><dd className="text-ink font-mono text-end">{reporterContact || 'Missing — complete Step 1'}</dd></div>
                        <div className="px-4 py-2.5 flex justify-between gap-4"><dt className="text-muted">{activeCatMeta.isPerson ? 'Subject' : 'Item / Vehicle'}</dt><dd className="text-ink font-medium text-end">{personName || 'Unknown'}</dd></div>
                        <div className="px-4 py-2.5 flex justify-between gap-4"><dt className="text-muted">{activeCatMeta.isPerson ? 'Age' : 'Year / Size'}</dt><dd className="text-ink text-end">{ageUnknown ? 'Explicitly unknown' : age || 'Unknown'}</dd></div>
                        <div className="px-4 py-2.5 flex justify-between gap-4"><dt className="text-muted">Last-known area</dt><dd className="text-ink text-end">{locationUnknown ? 'Explicitly unknown' : locationText || 'Unknown'}</dd></div>
                        <div className="px-4 py-2.5 flex justify-between gap-4"><dt className="text-muted">Last-known time</dt><dd className="text-ink font-mono text-end">{lastKnownAt || 'Not specified'}</dd></div>
                        <div className="px-4 py-2.5 flex justify-between gap-4">
                          <dt className="text-muted">Direct finder contact</dt>
                          <dd className="text-ink text-end font-medium">
                            {directContactConsent && contactMethods.length > 0
                              ? `Enabled (${contactMethods.map((m) => (m === 'whatsapp' ? 'WhatsApp' : 'SIM Call')).join(' & ')})`
                              : 'Disabled (responder review only)'}
                          </dd>
                        </div>
                        <div className="px-4 py-2.5 flex justify-between items-center gap-4">
                          <dt className="text-muted">{lang === 'ur' ? 'تصاویر' : 'Subject photos'}</dt>
                          <dd className="flex flex-wrap items-center justify-end gap-2 text-ink font-medium">
                            {subjectPhoto ? (
                              <>
                                <div className="flex items-center -space-x-1.5 rtl:space-x-reverse">
                                  <img src={subjectPhoto} alt="Attached primary" className="h-8 w-8 rounded-md object-cover border border-panel" />
                                  {extraPhotos.map((ep, i) => (
                                    <img key={i} src={ep.dataUrl} alt={`Extra ${i + 2}`} className="h-8 w-8 rounded-md object-cover border border-panel" />
                                  ))}
                                </div>
                                <span>
                                  {1 + extraPhotos.length}{' '}
                                  {photoPublicConsent
                                    ? lang === 'ur' ? 'منسلک (عوامی)' : 'attached (public)'
                                    : lang === 'ur' ? 'منسلک (صرف عملہ)' : 'attached (staff only)'}
                                </span>
                              </>
                            ) : (
                              <span className="text-muted font-normal">{lang === 'ur' ? 'کوئی تصویر نہیں' : 'None attached'}</span>
                            )}
                          </dd>
                        </div>
                      </dl>
                      <div className="space-y-1 text-xs">
                        <div className="font-medium text-ink">Narrative</div>
                        <p className="text-muted leading-relaxed bg-canvas/50 border border-line rounded-lg p-3">{content}</p>
                      </div>
                      {combinedUnknowns.length > 0 && (
                        <div className="text-xs text-muted">
                          <span className="font-medium text-ink">Marked unknown: </span>
                          {combinedUnknowns.join(' · ')}
                        </div>
                      )}

                      {/* Privacy-safe Duplicate Case Pre-Check */}
                      <div className="rounded-lg border border-line bg-canvas/60 p-3.5 space-y-2.5 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 font-medium text-ink">
                            <SearchCheck className="h-4 w-4 text-accent" />
                            <span>
                              {lang === 'ur'
                                ? 'پہلے سے درج شدہ کیسز کی جانچ (اختیاری)'
                                : 'Check for possible duplicate active cases (optional)'}
                            </span>
                          </div>
                          <button
                            type="button"
                            disabled={dupChecking}
                            onClick={() => void checkPublicDuplicates()}
                            className="px-2.5 py-1 rounded-md border border-line bg-panel hover:bg-subtle text-[11px] font-semibold text-accent cursor-pointer disabled:opacity-60"
                          >
                            {dupChecking
                              ? lang === 'ur' ? 'چیک ہو رہا ہے...' : 'Checking...'
                              : lang === 'ur' ? 'میچ چیک کریں' : 'Check matches'}
                          </button>
                        </div>
                        {dupResult && (
                          dupResult.hasPossibleMatch ? (
                            <div className="space-y-1.5">
                              <p className="text-[11px] text-amber-warn font-medium">
                                {dupResult.count} similar active case reference(s) found (minor identities stay protected):
                              </p>
                              {dupResult.matches.map((m) => {
                                const isCrossMatch = Boolean(m.reportType && m.reportType !== reportType);
                                return (
                                  <div
                                    key={m.reference}
                                    className={`rounded border px-2.5 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px] ${
                                      isCrossMatch
                                        ? 'border-[#1D6E68]/45 bg-[#1D6E68]/10'
                                        : 'border-amber-warn/30 bg-amber-warn/5'
                                    }`}
                                  >
                                    <div className="space-y-0.5">
                                      <div className="flex flex-wrap items-center gap-1.5">
                                        {isCrossMatch && (
                                          <span className="rounded bg-[#1D6E68] px-1.5 py-0.5 text-[9.5px] font-bold uppercase text-white">
                                            Missing ↔ Found
                                          </span>
                                        )}
                                        <strong className="font-mono text-ink">{m.reference}</strong>
                                        <span>· {m.area} · {m.ageRange}</span>
                                      </div>
                                      {m.reasons.length > 0 && (
                                        <div className="text-[10.5px] text-muted">{m.reasons.slice(0, 3).join(' · ')}</div>
                                      )}
                                    </div>
                                    <span className={`font-mono font-semibold ${isCrossMatch ? 'text-[#1D6E68]' : 'text-amber-warn'}`}>
                                      {m.score}%
                                    </span>
                                  </div>
                                );
                              })}
                            </div>
                          ) : (
                            <p className="text-[11px] text-accent">No similar active cases found — safe to submit this report.</p>
                          )
                        )}
                      </div>

                      <label className="flex items-start gap-2.5 text-xs text-muted cursor-pointer pt-2 border-t border-line">
                        <input
                          type="checkbox"
                          checked={consent}
                          onChange={(e) => {
                            setConsent(e.target.checked);
                            if (e.target.checked) setSubmitError(null);
                          }}
                          className="mt-0.5 accent-[#287C78]"
                        />
                        <span>
                          {lang === 'ur'
                            ? 'میں سمجھتا/سمجھتی ہوں کہ کسی بھی عوامی اپ ڈیٹ یا کارروائی سے پہلے مجاز انسانی ٹیم اس رپورٹ کا جائزہ لے گی۔'
                            : 'I understand that submitted reports are reviewed strictly by authorized human responders before any external action or public update.'}
                        </span>
                      </label>
                      {submitError && (
                        <div className="rounded-lg border border-coral-crit/45 bg-coral-crit/10 px-4 py-3 text-xs text-coral-crit flex flex-wrap items-center justify-between gap-2">
                          <span className="font-medium">{submitError.message}</span>
                          {submitError.fixStep && (
                            <button
                              type="button"
                              onClick={() => setStep(submitError.fixStep!)}
                              className="underline font-semibold cursor-pointer whitespace-nowrap"
                            >
                              {lang === 'ur' ? `مرحلہ ${submitError.fixStep} پر جائیں` : `Go to Step ${submitError.fixStep}`}
                            </button>
                          )}
                        </div>
                      )}
                    </>
                  )}
                </div>

                {/* Wizard Footer Controls */}
                <div className="px-6 py-4 border-t border-line bg-subtle/35 flex items-center justify-between gap-3">
                  <button
                    type="button"
                    disabled={step === 1}
                    onClick={() => setStep((prev) => Math.max(1, prev - 1) as 1 | 2 | 3 | 4)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg border border-line bg-panel text-ink hover:bg-subtle disabled:opacity-40 cursor-pointer"
                  >
                    <ArrowLeft className="h-3.5 w-3.5" />
                    <span>{t.btnBack}</span>
                  </button>
                  {step < 4 ? (
                    <button
                      type="button"
                      onClick={goNext}
                      className="btn-primary-polish inline-flex items-center gap-1.5 px-5 py-2 text-xs font-semibold rounded-lg bg-accent hover:bg-accent-hover text-white cursor-pointer"
                    >
                      <span>{t.btnContinue}</span>
                      <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                  ) : (
                    <button
                      type="submit"
                      disabled={submitting}
                      className="btn-primary-polish inline-flex items-center gap-2 px-5 py-2 text-xs font-semibold text-white bg-accent hover:bg-accent-hover disabled:opacity-60 rounded-lg cursor-pointer"
                    >
                      <Send className="h-3.5 w-3.5" />
                      <span>{submitting ? t.btnSubmitting : t.btnSubmitReport}</span>
                    </button>
                  )}
                </div>
              </form>
            )}
          </div>

          {/* Live Intake Summary Side Rail */}
          <aside className="lg:col-span-4 lg:sticky lg:top-28 rounded-xl border border-line bg-panel p-6 space-y-5">
            <div>
              <h3 className="text-sm font-semibold text-ink">{t.completenessTitle}</h3>
              <p className="text-xs text-muted mt-0.5">{t.completenessSubtitle}</p>
            </div>
            <div className="grid grid-cols-2 gap-4 py-3 border-y border-line">
              <div>
                <div className="text-xs text-muted">{t.completenessProvided}</div>
                <div className="text-2xl font-bold font-mono tabular-nums text-accent mt-0.5">{knownCount}/7</div>
              </div>
              <div>
                <div className="text-xs text-muted">{t.completenessUnknown}</div>
                <div className="text-2xl font-bold font-mono tabular-nums text-amber-warn mt-0.5">{combinedUnknowns.length}</div>
              </div>
            </div>
            <div className="space-y-2 text-xs">
              <div className="font-medium text-ink">{t.whatsNextTitle}</div>
              <ol className="space-y-2 text-muted leading-relaxed">
                <li>{t.whatsNext1}</li>
                <li>{t.whatsNext2}</li>
                <li>{t.whatsNext3}</li>
              </ol>
            </div>
          </aside>
        </div>
      )}

      {/* Active Alerts Feed — Public-Safe City/Category Browser */}
      {tab === 'alerts' && (
        <ActiveAlertsFeed
          lang={lang}
          onNotify={onNotify}
          onReportSighting={() => openTabAndScroll('spotted')}
        />
      )}

      {/* Finder Sighting Directory & "I Spotted This Person / Vehicle / Item" Workflow */}
      {tab === 'spotted' && (
        <SightingFinderPanel
          lang={lang}
          onNotify={onNotify}
          selectedCategory={findCategoryFilter}
          onCategoryChange={setFindCategoryFilter}
        />
      )}

      {/* Secure POST Status Lookup */}
      {tab === 'status' && (
        <div className="grid gap-6 lg:grid-cols-12">
          <form onSubmit={handleLookup} className="lg:col-span-5 rounded-xl border border-line bg-panel p-6 space-y-4 h-fit">
            <div className="flex items-center gap-2">
              <KeyRound className="h-4 w-4 text-accent" />
              <h2 className="text-base font-semibold text-ink">{t.statusTitle}</h2>
            </div>
            <p className="text-xs text-muted leading-relaxed">{t.statusSubtitle}</p>
            <label className="block space-y-1">
              <span className="text-xs font-medium text-ink">{t.statusRefLabel}</span>
              <input required value={refInput} onChange={(e) => setRefInput(e.target.value)} placeholder={t.statusRefLabel} className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-sm font-mono text-ink outline-none" />
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-medium text-ink">{t.statusTokenLabel}</span>
              <input required value={tokenInput} onChange={(e) => setTokenInput(e.target.value)} placeholder={t.statusTokenLabel} className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-sm font-mono text-ink outline-none" />
            </label>
            <button
              type="submit"
              disabled={lookingUp}
              className="btn-primary-polish inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-accent hover:bg-accent-hover rounded-lg cursor-pointer"
            >
              <Search className="h-4 w-4" />
              <span>{lookingUp ? t.statusBtnChecking : t.statusBtnCheck}</span>
            </button>
          </form>

          <div className="lg:col-span-7">
            {lookupError && (
              <div className="rounded-xl border border-coral-crit/40 bg-panel p-5 text-sm text-coral-crit">
                {lookupError}
              </div>
            )}
            {!lookupError && !lookupData && (
              <div className="rounded-xl border border-dashed border-line p-10 text-center text-sm text-muted">
                {t.statusEmptyHint}
              </div>
            )}
            {lookupData && (
              <div className="rounded-xl border border-line bg-panel p-6 space-y-6 animate-panel">
                <div className="flex flex-wrap items-start justify-between gap-2 pb-4 border-b border-line">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-mono text-muted">{lookupData.publicReference}</span>
                      {lookupData.reportType === 'found' && (
                        <span className="inline-flex items-center rounded-md border border-[#1D6E68]/45 bg-[#1D6E68]/15 px-2 py-0.5 text-[10.5px] font-bold uppercase text-[#1D6E68]">
                          {lang === 'ur' ? 'ملا ہوا' : 'FOUND'}
                        </span>
                      )}
                      {lookupData.category && (() => {
                        const cm = getCategoryMeta(lookupData.category);
                        return (
                          <span className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10.5px] font-semibold ${cm.badgeClass}`}>
                            <CategoryIcon category={lookupData.category} className="h-3 w-3" />
                            <span>{lang === 'ur' ? cm.labelUr : cm.labelEn}</span>
                          </span>
                        );
                      })()}
                    </div>
                    <h3 className="text-lg font-semibold text-ink mt-0.5 capitalize">
                      {lookupData.status.replace(/_/g, ' ')}
                    </h3>
                  </div>
                  <span className="text-xs font-mono tabular-nums text-muted">
                    {new Date(lookupData.updatedAt).toLocaleString()}
                  </span>
                </div>

                {/* Visual Status Stepper */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                  {STATUS_ORDER.map((st, idx) => {
                    const reached = idx <= activeStatusIdx;
                    return (
                      <div key={st} className="space-y-1.5">
                        <div className={`h-1.5 rounded-full ${reached ? 'bg-accent' : 'bg-subtle'}`} />
                        <div className={`capitalize truncate ${reached ? 'text-ink font-medium' : 'text-muted'}`}>
                          {st.replace(/_/g, ' ')}
                        </div>
                      </div>
                    );
                  })}
                </div>

                <p className="text-sm text-ink leading-relaxed">{lookupData.statusNote}</p>

                {lookupData.status !== 'closed' && (
                  <WhatsAppShareCard
                    lang={lang}
                    compact
                    alert={{
                      reference: lookupData.publicReference,
                      reportType: lookupData.reportType,
                      category: lookupData.category,
                      categoryDetails: lookupData.categoryDetails,
                      isProtectedMinor: lookupData.category === 'missing_child',
                    }}
                  />
                )}

                {/* Owner Self-Closure: "Alhamdulillah — Mil Gaya / Recovered" */}
                {lookupData.status !== 'closed' ? (
                  <div className="rounded-lg bg-subtle/60 p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="space-y-0.5">
                        <div className="text-xs font-bold text-[#1D6E68] flex items-center gap-1.5">
                          <CheckCircle2 className="h-4 w-4 shrink-0" />
                          <span>
                            {lang === 'ur'
                              ? 'الحمدللہ — مل گیا / واپس آ گیا؟'
                              : 'Found / Returned Safely? (Mil Gaya)'}
                          </span>
                        </div>
                        <p className="text-[11px] text-muted leading-snug">
                          {lang === 'ur'
                            ? 'اسے بند کرنے پر عوامی فہرست اور تصویر فوراً ہٹا دی جائے گی۔'
                            : 'Closing immediately hides any active public listing and photo for privacy.'}
                        </p>
                      </div>
                      {!showRecoverConfirm && (
                        <button
                          type="button"
                          onClick={() => setShowRecoverConfirm(true)}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-[#1D6E68] hover:bg-[#165752] px-3.5 py-2 text-xs font-semibold text-white cursor-pointer whitespace-nowrap"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          <span>{lang === 'ur' ? 'مل گیا / کیس بند کریں' : 'Mark as Recovered'}</span>
                        </button>
                      )}
                    </div>
                    {showRecoverConfirm && (
                      <div className="space-y-2.5 pt-2 border-t border-[#1D6E68]/20">
                        <input
                          value={recoveryNote}
                          onChange={(e) => setRecoveryNote(e.target.value)}
                          maxLength={500}
                          placeholder={
                            lang === 'ur'
                              ? 'اختیاری پیغام (مثلاً: الحمدللہ بخیریت مل گئے)'
                              : 'Optional closure note (e.g., returned safely with family)'
                          }
                          className="w-full rounded-lg border border-line bg-panel px-3 py-2 text-xs text-ink outline-none"
                        />
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            disabled={markingRecovered}
                            onClick={() => void handleMarkRecovered()}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-[#1D6E68] hover:bg-[#165752] disabled:opacity-60 px-4 py-2 text-xs font-semibold text-white cursor-pointer"
                          >
                            {markingRecovered ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
                            <span>{lang === 'ur' ? 'تصدیق کریں اور کیس بند کریں' : 'Confirm & Close Case'}</span>
                          </button>
                          <button
                            type="button"
                            disabled={markingRecovered}
                            onClick={() => {
                              setShowRecoverConfirm(false);
                              setRecoveryNote('');
                            }}
                            className="px-3 py-2 rounded-lg border border-line bg-panel hover:bg-subtle text-xs font-medium text-ink cursor-pointer"
                          >
                            {lang === 'ur' ? 'منسوخ کریں' : 'Cancel'}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="rounded-xl border border-[#1D6E68]/40 bg-[#1D6E68]/10 px-4 py-3 flex items-center gap-2.5 text-xs text-[#1D6E68] font-semibold">
                    <CheckCircle2 className="h-4 w-4 shrink-0" />
                    <span>
                      {lang === 'ur'
                        ? 'یہ کیس بند کر دیا گیا ہے اور عوامی فہرست سے ہٹا دیا گیا ہے۔'
                        : 'This report is closed and hidden from public listings.'}
                    </span>
                  </div>
                )}

                {lookupData.approvedUpdates.length > 0 && (
                  <div className="space-y-2.5 pt-4 border-t border-line">
                    <h4 className="text-xs font-semibold text-ink">Approved public updates</h4>
                    <ol className="space-y-2.5">
                      {lookupData.approvedUpdates.map((u, i) => (
                        <li key={i} className="text-xs border-b border-line pb-2.5 last:border-b-0">
                          <div className="font-mono text-muted tabular-nums">{new Date(u.timestamp).toLocaleString()}</div>
                          <div className="text-ink mt-0.5">{u.message}</div>
                        </li>
                      ))}
                    </ol>
                  </div>
                )}

                {/* Revocable Direct-Contact Preferences Manager */}
                <div className="pt-4 border-t border-line space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h4 className="text-xs font-semibold text-ink">Direct sighting contact permissions</h4>
                      <p className="text-[11px] text-muted mt-0.5">
                        {lookupData.contactPreferences?.contactRevoked
                          ? 'Permission revoked — no finder can open WhatsApp or SIM Call links.'
                          : lookupData.contactPreferences?.directContactConsent
                            ? `Active (${lookupData.contactPreferences.contactMethods.join(' & ')}) · Phone ${lookupData.contactPreferences.maskedPhone || 'hidden'}`
                            : 'Direct contact is currently disabled.'}
                      </p>
                    </div>
                  </div>
                  <div className="grid gap-2 sm:grid-cols-2">
                    <input
                      type="tel"
                      value={prefPhone}
                      onChange={(e) => setPrefPhone(e.target.value)}
                      placeholder="Update phone (e.g., +923001234567)"
                      className="rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none"
                    />
                    <div className="flex items-center gap-3 text-xs px-1">
                      <label className="inline-flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={prefMethods.includes('whatsapp')}
                          onChange={() =>
                            setPrefMethods((prev) =>
                              prev.includes('whatsapp') ? prev.filter((m) => m !== 'whatsapp') : [...prev, 'whatsapp'],
                            )
                          }
                          className="accent-[#1D6E68]"
                        />
                        <span>WhatsApp</span>
                      </label>
                      <label className="inline-flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={prefMethods.includes('call')}
                          onChange={() =>
                            setPrefMethods((prev) =>
                              prev.includes('call') ? prev.filter((m) => m !== 'call') : [...prev, 'call'],
                            )
                          }
                          className="accent-[#1D6E68]"
                        />
                        <span>SIM Call</span>
                      </label>
                    </div>
                  </div>
                  <label className="flex items-center gap-2 text-xs text-ink cursor-pointer">
                    <input
                      type="checkbox"
                      checked={prefConsent}
                      onChange={(e) => setPrefConsent(e.target.checked)}
                      className="accent-[#1D6E68]"
                    />
                    <span>Enable direct contact after sighting submission</span>
                  </label>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={savingPrefs}
                      onClick={() => handleUpdateContactPrefs(false)}
                      className="px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-accent hover:bg-accent-hover text-white disabled:opacity-60 cursor-pointer"
                    >
                      Save permissions
                    </button>
                    <button
                      type="button"
                      disabled={savingPrefs || lookupData.contactPreferences?.contactRevoked}
                      onClick={() => handleUpdateContactPrefs(true)}
                      className="px-3.5 py-1.5 text-xs font-medium rounded-lg border border-coral-crit/40 text-coral-crit hover:bg-subtle disabled:opacity-50 cursor-pointer"
                    >
                      Revoke direct contact
                    </button>
                  </div>
                </div>

                <div className="pt-4 border-t border-line space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="space-y-0.5">
                      <div className="text-xs font-semibold text-ink">
                        {lang === 'ur' ? 'گمشدہ شخص کی تصویر' : 'Missing person photo'}
                      </div>
                      <p className="text-[11px] text-muted">
                        {lookupData.hasPhoto
                          ? lang === 'ur'
                            ? 'تصویر محفوظ ہے۔ آپ نئی تصویر سے بدل سکتے ہیں۔'
                            : 'A photo is on file. You can upload a newer photo anytime.'
                          : lang === 'ur'
                            ? 'ابھی کوئی تصویر نہیں لگی۔ شناخت میں آسانی کے لیے تصویر لگائیں۔'
                            : 'No photo attached yet. Add a clear recent photo to help coordination.'}
                      </p>
                    </div>
                    <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-line bg-canvas hover:bg-subtle text-xs font-medium text-ink cursor-pointer">
                      {lookupPhotoUploading ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin text-accent" />
                      ) : (
                        <ImagePlus className="h-3.5 w-3.5 text-accent" />
                      )}
                      <span>
                        {lookupData.hasPhoto
                          ? lang === 'ur' ? 'تصویر بدلیں' : 'Replace photo'
                          : lang === 'ur' ? 'تصویر لگائیں' : 'Upload photo'}
                      </span>
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        className="hidden"
                        disabled={lookupPhotoUploading}
                        onChange={async (e) => {
                          const file = e.target.files?.[0];
                          e.target.value = '';
                          if (!file) return;
                          setLookupPhotoUploading(true);
                          try {
                            const prepared = await preparePhotoForSearch(file);
                            const updated = await apiFetch<{ hasPhoto: boolean; photoPublicConsent: boolean }>(
                              `/public/reports/${lookupData.reportId}/photo`,
                              {
                                method: 'POST',
                                body: {
                                  verificationToken: tokenInput.trim(),
                                  photoBase64: prepared.dataUrl,
                                  photoMimeType: prepared.mimeType,
                                  photoPublicConsent: lookupPhotoConsent,
                                },
                              },
                            );
                            setLookupData((prev) =>
                              prev
                                ? {
                                    ...prev,
                                    hasPhoto: updated.hasPhoto,
                                    photoPublicConsent: updated.photoPublicConsent,
                                  }
                                : prev,
                            );
                            onNotify(
                              lang === 'ur' ? 'تصویر محفوظ ہو گئی' : 'Photo updated',
                              lang === 'ur'
                                ? 'ریسپانڈر ٹیم کو اطلاع بھیج دی گئی ہے۔'
                                : 'Attached to your report and responder queue.',
                              'success',
                            );
                          } catch (err) {
                            onNotify(
                              lang === 'ur' ? 'تصویر اپلوڈ ناکام' : 'Photo upload failed',
                              err instanceof ApiError ? err.message : 'Please try another image.',
                              'warning',
                            );
                          } finally {
                            setLookupPhotoUploading(false);
                          }
                        }}
                      />
                    </label>
                  </div>
                  <label className="flex items-center gap-2 text-[11px] text-muted cursor-pointer">
                    <input
                      type="checkbox"
                      checked={lookupPhotoConsent}
                      onChange={(e) => setLookupPhotoConsent(e.target.checked)}
                      className="accent-[#1D6E68]"
                    />
                    <span>
                      {lang === 'ur'
                        ? 'اس تصویر کو پبلک "میں نے دیکھا" فہرست میں دکھانے کی اجازت دیں۔'
                        : 'Allow showing this photo on the public Spotted Someone directory (uncheck for staff only).'}
                    </span>
                  </label>
                </div>

                <form onSubmit={handleFollowUp} className="pt-4 border-t border-line space-y-2.5">
                  <label className="flex items-center gap-1.5 text-xs font-semibold text-ink">
                    <MessageSquarePlus className="h-4 w-4 text-accent" />
                    <span>Submit additional information</span>
                  </label>
                  <textarea
                    rows={2}
                    value={followUp}
                    onChange={(e) => setFollowUp(e.target.value)}
                    placeholder="Add a clarification for the assigned responder..."
                    className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none"
                  />
                  <button
                    type="submit"
                    disabled={sendingFollowUp}
                    className="px-4 py-2 text-xs font-medium border border-line rounded-lg text-ink hover:bg-subtle cursor-pointer"
                  >
                    {sendingFollowUp ? 'Sending...' : 'Send follow-up update'}
                  </button>
                </form>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Partner Application */}
      {tab === 'partner' && (
        <div className="max-w-2xl rounded-xl border border-line bg-panel p-6 sm:p-8 space-y-4">
          <div className="flex items-center gap-2">
            <Building2 className="h-5 w-5 text-accent" />
            <h2 className="text-lg font-semibold text-ink">{t.partnerTitle}</h2>
          </div>
          <p className="text-xs text-muted leading-relaxed">{t.partnerSubtitle}</p>
          {orgSubmitted && (
            <div className="rounded-lg border border-accent/40 bg-accent-soft p-3 text-xs text-ink">
              Application submitted for <strong>{orgSubmitted}</strong>. Supervisors can verify it in the Supervisor Portal.
            </div>
          )}
          <form onSubmit={handlePartnerApply} className="space-y-4">
            <label className="block space-y-1">
              <span className="text-xs font-medium text-ink">Organization name *</span>
              <input required value={orgName} onChange={(e) => setOrgName(e.target.value)} placeholder="e.g. City Care Emergency Desk" className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-sm text-ink outline-none" />
            </label>
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="block space-y-1">
                <span className="text-xs font-medium text-ink">Type</span>
                <select value={orgType} onChange={(e) => setOrgType(e.target.value as any)} className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-sm text-ink outline-none">
                  <option value="hospital">Hospital</option>
                  <option value="shelter">Shelter</option>
                  <option value="transit">Transit</option>
                  <option value="ngo">NGO</option>
                  <option value="other">Other</option>
                </select>
              </label>
              <label className="block space-y-1">
                <span className="text-xs font-medium text-ink">City *</span>
                <input required value={orgCity} onChange={(e) => setOrgCity(e.target.value)} placeholder="City" className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-sm text-ink outline-none" />
              </label>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="block space-y-1">
                <span className="text-xs font-medium text-ink">Official email *</span>
                <input required type="email" value={orgEmail} onChange={(e) => setOrgEmail(e.target.value)} placeholder="contact@organization.org" className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-sm text-ink outline-none" />
              </label>
              <label className="block space-y-1">
                <span className="text-xs font-medium text-ink">Phone (optional)</span>
                <input value={orgPhone} onChange={(e) => setOrgPhone(e.target.value)} placeholder="Official desk phone" className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-sm text-ink outline-none" />
              </label>
            </div>
            <button type="submit" className="btn-primary-polish px-5 py-2.5 text-sm font-medium text-white bg-accent hover:bg-accent-hover rounded-lg cursor-pointer">
              {t.partnerSubmitBtn}
            </button>
          </form>
        </div>
      )}

      {/* Privacy & Interactive Workflow Explorer */}
      {tab === 'impact' && (
        <CommunityImpactPanel lang={lang} onNotify={onNotify} />
      )}

      {tab === 'privacy' && (
        <div className="grid gap-6 lg:grid-cols-12 items-start">
          <div className="lg:col-span-7 rounded-xl border border-line bg-panel overflow-hidden">
            <div className="px-6 py-4 border-b border-line">
              <h2 className="text-base font-semibold text-ink">{t.privacyWorkflowTitle}</h2>
              <p className="text-xs text-muted mt-0.5">{t.privacyWorkflowSubtitle}</p>
            </div>
            <div className="divide-y divide-line">
              {WORKFLOW_STEPS.map((item, idx) => {
                const isOpen = openFaq === idx;
                return (
                  <div key={item.title}>
                    <button
                      type="button"
                      onClick={() => setOpenFaq(isOpen ? -1 : idx)}
                      className="w-full px-6 py-4 flex items-center justify-between text-start hover:bg-subtle/40 transition-colors cursor-pointer"
                    >
                      <span className="text-sm font-medium text-ink">{item.title}</span>
                      {isOpen ? (
                        <ChevronUp className="h-4 w-4 text-muted shrink-0" />
                      ) : (
                        <ChevronDown className="h-4 w-4 text-muted shrink-0" />
                      )}
                    </button>
                    {isOpen && (
                      <div className="px-6 pb-4 text-xs text-muted leading-relaxed animate-panel">
                        {item.detail}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          <aside className="lg:col-span-5 rounded-xl border border-line bg-panel p-6 space-y-4 text-xs text-muted leading-relaxed">
            <h2 className="text-base font-semibold text-ink">{t.privacyScopeTitle}</h2>
            <p>
              KHOJ is a human-supervised coordination layer that complements official missing-person and emergency services. It does not integrate with live government registries, CCTV networks, or facial recognition systems.
            </p>
            <p>
              All AI outputs are structured decision-support suggestions. They never establish identity, determine guilt, contact third parties, or release public advisories without human approval.
            </p>
            <p>
              Only authorized personnel can access submitted reports, private attachments, partner referrals, and audit logs.
            </p>
          </aside>
          <div className="lg:col-span-12">
            <SocialChannelsBar lang={lang} />
          </div>
        </div>
      )}
      </div>
      {receipt && posterOpen && (
        <Suspense fallback={null}>
          <PosterGeneratorModal
            open={posterOpen}
            onClose={() => setPosterOpen(false)}
            lang={lang}
            caseData={{
              reference: receipt.publicReference,
              category: receipt.category,
              reportType: receipt.reportType,
              categoryDetails: receipt.categoryDetails,
              personName: receipt.personName,
              approximateAge: receipt.approximateAge,
              lastKnownLocation: receipt.lastKnownLocation,
              lastKnownAt: receipt.lastKnownAt,
              description: receipt.description,
              initialPhotoUrl: receiptPhotoUrl,
            }}
          />
        </Suspense>
      )}
      <MapPinPicker
        open={reportMapOpen}
        lang={lang}
        initialCoords={reportCoords}
        cityHint={categoryDetails.homeCity || categoryDetails.registrationCity || locationText}
        onClose={() => setReportMapOpen(false)}
        onConfirm={(coords) => {
          setReportCoords(coords);
          setLocationUnknown(false);
          if (!locationText.trim()) {
            setLocationText(`Near ${coords.lat}, ${coords.lng}`);
          }
          onNotify(
            lang === 'ur' ? 'نقشے پر پن لگ گیا' : 'Map pin attached',
            lang === 'ur'
              ? 'تقریباً لوکیشن صرف مجاز عملے کے لیے محفوظ ہے۔'
              : 'Approximate pin saved for authorized responders only.',
            'success',
          );
        }}
      />
    </div>
  );
}
