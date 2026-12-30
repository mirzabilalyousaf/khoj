import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  Check,
  Copy,
  Crosshair,
  Eye,
  ImagePlus,
  Loader2,
  MapPin,
  MessageCircle,
  Mic,
  MicOff,
  Phone,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import { COPY, type Language } from '../i18n';
import { apiFetch, ApiError } from '../lib/api';
import { preparePhotoForSearch } from '../lib/imageUtils';
import { buildNavigationUrl } from '../lib/socialChannels';
import { requestSafeGeolocation } from '../lib/geolocation';
import { MapPinPicker } from './MapPinPicker';
import {
  isSpeechRecognitionSupported,
  startVoiceRecognition,
  type RecognitionHandle,
} from '../lib/voice';
import { EmptyState, SlideDrawer } from './../components/InteractivePrimitives';
import { CategoryIcon } from './CategoryIcon';
import {
  CATEGORY_LIST,
  formatCategoryDetailsSummary,
  getCategoryMeta,
  normalizeCategory,
  type CaseCategory,
  type CategoryDetails,
} from '../lib/categories';

interface PublicCaseItem {
  id: string;
  caseReference: string;
  category?: CaseCategory;
  reportType?: 'missing' | 'found';
  categoryDetails?: CategoryDetails;
  personLabel: string;
  approximateAge: string;
  generalArea: string;
  status: string;
  updatedAt: string;
  isProtectedMinor: boolean;
  directContactAvailable: boolean;
  availableContactMethodLabels: ('whatsapp' | 'call')[];
  hasPhoto?: boolean;
  photoUrl?: string | null;
}

interface SightingResult {
  sightingId: string;
  caseReference: string;
  sightingToken: string;
  verificationStatus: string;
  unverifiedWarning: string;
  contactOptions: {
    available: boolean;
    allowedMethods: ('whatsapp' | 'call')[];
    whatsappUrl: string | null;
    telUrl: string | null;
    reason: string | null;
  };
}

interface PhotoMatchItem extends PublicCaseItem {
  score: number;
  confidence: 'high' | 'moderate' | 'low';
  reasons: string[];
  matchedTraits: string[];
}

interface PhotoSearchResponse {
  analysis: {
    usedAi: boolean;
    model?: string;
    summary: string;
    estimatedAgeBand: string | null;
    clothingColors: string[];
    observableTraits: string[];
    searchKeywords: string[];
    caveat: string;
  };
  matches: PhotoMatchItem[];
  totalActiveCasesScanned: number;
}

export function SightingFinderPanel({
  lang = 'en',
  onNotify,
  selectedCategory,
  onCategoryChange,
}: {
  lang?: Language;
  onNotify: (title: string, detail?: string, tone?: 'info' | 'success' | 'warning') => void;
  selectedCategory?: 'all' | CaseCategory;
  onCategoryChange?: (next: 'all' | CaseCategory) => void;
}) {
  const t = COPY[lang];
  const [cases, setCases] = useState<PublicCaseItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [query, setQuery] = useState('');
  const [cityFilter, setCityFilter] = useState('all');
  const [filterMode, setFilterMode] = useState<'all' | 'direct' | 'minor'>('all');
  const [reportTypeFilter, setReportTypeFilter] = useState<'all' | 'missing' | 'found'>('all');
  const [internalCat, setInternalCat] = useState<'all' | CaseCategory>('all');
  const categoryFilter = selectedCategory ?? internalCat;
  const setCategoryFilter = (next: 'all' | CaseCategory) => {
    setInternalCat(next);
    onCategoryChange?.(next);
  };
  const [activeCase, setActiveCase] = useState<PublicCaseItem | null>(null);
  const [reunitedSummary, setReunitedSummary] = useState<{
    reunitedCount: number;
    activeCount: number;
    recentReunited: { caseReference: string; generalArea: string; resolvedAt: string }[];
  } | null>(null);

  // Sighting form
  const [finderName, setFinderName] = useState('');
  const [finderContact, setFinderContact] = useState('');
  const [locationText, setLocationText] = useState('');
  const [sightingTimeText, setSightingTimeText] = useState('');
  const [description, setDescription] = useState('');
  const [coords, setCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [locating, setLocating] = useState(false);
  const [mapPickerOpen, setMapPickerOpen] = useState(false);
  const [sightingPhotoDataUrl, setSightingPhotoDataUrl] = useState<string | null>(null);
  const [sightingPhotoMime, setSightingPhotoMime] = useState<'image/jpeg' | 'image/png' | 'image/webp'>('image/jpeg');
  const [sightingPhotoBusy, setSightingPhotoBusy] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<SightingResult | null>(null);
  const [copiedId, setCopiedId] = useState(false);
  const [launching, setLaunching] = useState<'whatsapp' | 'call' | null>(null);

  // Voice dictation for sighting observation textarea
  const [dictatingDesc, setDictatingDesc] = useState(false);
  const [descInterim, setDescInterim] = useState('');
  const descRecRef = useRef<RecognitionHandle | null>(null);

  // Search by Picture state
  const [photoDataUrl, setPhotoDataUrl] = useState<string | null>(null);
  const [photoMime, setPhotoMime] = useState<'image/jpeg' | 'image/png' | 'image/webp'>('image/jpeg');
  const [photoColors, setPhotoColors] = useState<string[]>([]);
  const [photoAreaHint, setPhotoAreaHint] = useState('');
  const [photoNotes, setPhotoNotes] = useState('');
  const [photoPreparing, setPhotoPreparing] = useState(false);
  const [photoSearching, setPhotoSearching] = useState(false);
  const [photoResult, setPhotoResult] = useState<PhotoSearchResponse | null>(null);
  const photoUploadRef = useRef<HTMLInputElement | null>(null);
  const photoCameraRef = useRef<HTMLInputElement | null>(null);

  const stopDescDictation = useCallback(() => {
    descRecRef.current?.stop();
    descRecRef.current = null;
    setDictatingDesc(false);
    setDescInterim('');
  }, []);

  useEffect(() => {
    if (!activeCase || result) {
      stopDescDictation();
    }
  }, [activeCase, result, stopDescDictation]);

  useEffect(() => () => stopDescDictation(), [stopDescDictation]);

  const toggleDescDictation = () => {
    if (dictatingDesc) {
      stopDescDictation();
      return;
    }
    if (!isSpeechRecognitionSupported()) {
      onNotify(
        lang === 'ur' ? 'وائس ڈکٹیشن دستیاب نہیں' : 'Voice dictation unavailable',
        lang === 'ur'
          ? 'اس براؤزر میں مائیک ٹائپنگ سپورٹ نہیں ہے۔ برائے مہربانی ٹائپ کریں۔'
          : 'This browser does not support speech recognition. Type manually instead.',
        'warning',
      );
      return;
    }
    const handle = startVoiceRecognition({
      lang,
      continuous: true,
      onStart: () => {
        setDictatingDesc(true);
        setDescInterim('');
      },
      onInterim: (text) => setDescInterim(text),
      onFinal: (text) => {
        if (!text) return;
        setDescription((prev) => (prev.trim() ? `${prev.trim()} ${text}` : text));
        setDescInterim('');
      },
      onError: (code) => {
        setDictatingDesc(false);
        setDescInterim('');
        descRecRef.current = null;
        if (code !== 'aborted' && code !== 'no-speech') {
          onNotify(
            lang === 'ur' ? 'مائیک ایرر' : 'Microphone error',
            code === 'not-allowed'
              ? lang === 'ur'
                ? 'برائے مہربانی مائیکروفون کی اجازت دیں۔'
                : 'Please allow microphone access in your browser.'
              : lang === 'ur'
                ? 'آواز ریکارڈ نہیں ہو سکی، دوبارہ کوشش کریں۔'
                : 'Could not capture speech. Please try again.',
            'warning',
          );
        }
      },
      onEnd: () => {
        setDictatingDesc(false);
        setDescInterim('');
        descRecRef.current = null;
      },
    });
    descRecRef.current = handle;
  };

  const loadCases = useCallback(async () => {
    setLoading(true);
    try {
      const [rows, summary] = await Promise.all([
        apiFetch<PublicCaseItem[]>('/public/cases'),
        apiFetch<{
          reunitedCount: number;
          activeCount: number;
          recentReunited: { caseReference: string; generalArea: string; resolvedAt: string }[];
        }>('/public/reunited-summary').catch(() => null),
      ]);
      setCases(rows);
      if (summary) setReunitedSummary(summary);
    } catch {
      setCases([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadCases();
  }, [loadCases]);

  const cityOptions = useMemo(() => {
    const knownCities = ['Lahore', 'Karachi', 'Islamabad', 'Rawalpindi', 'Faisalabad', 'Multan', 'Peshawar', 'Quetta', 'Sialkot', 'Gujranwala'];
    const found = new Set<string>();
    for (const c of cases) {
      const area = (c.generalArea || '').toLowerCase();
      for (const kc of knownCities) {
        if (area.includes(kc.toLowerCase())) found.add(kc);
      }
    }
    return [...found].sort();
  }, [cases]);

  const categoryCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const c of cases) {
      const cat = normalizeCategory(c.category);
      counts[cat] = (counts[cat] || 0) + 1;
    }
    return counts;
  }, [cases]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return cases.filter((c) => {
      const cat = normalizeCategory(c.category);
      const rType = c.reportType === 'found' ? 'found' : 'missing';
      const catOk = categoryFilter === 'all' || cat === categoryFilter;
      const typeOk = reportTypeFilter === 'all' || rType === reportTypeFilter;
      const modeOk =
        filterMode === 'all' ||
        (filterMode === 'direct' && c.directContactAvailable) ||
        (filterMode === 'minor' && c.isProtectedMinor);
      const cityOk =
        cityFilter === 'all' || (c.generalArea || '').toLowerCase().includes(cityFilter.toLowerCase());
      const detailText = formatCategoryDetailsSummary(cat, c.categoryDetails).join(' ').toLowerCase();
      const queryOk =
        !q ||
        c.caseReference.toLowerCase().includes(q) ||
        c.personLabel.toLowerCase().includes(q) ||
        c.generalArea.toLowerCase().includes(q) ||
        detailText.includes(q);
      return catOk && typeOk && modeOk && cityOk && queryOk;
    });
  }, [cases, query, filterMode, cityFilter, categoryFilter, reportTypeFilter]);

  const directCount = useMemo(() => cases.filter((c) => c.directContactAvailable).length, [cases]);
  const minorCount = useMemo(() => cases.filter((c) => c.isProtectedMinor).length, [cases]);
  const foundCount = useMemo(() => cases.filter((c) => c.reportType === 'found').length, [cases]);
  const missingCount = useMemo(() => cases.filter((c) => c.reportType !== 'found').length, [cases]);

  const copyReceiptId = async () => {
    if (!result) return;
    try {
      await navigator.clipboard.writeText(result.sightingId);
      setCopiedId(true);
      window.setTimeout(() => setCopiedId(false), 1600);
    } catch {
      // ignore clipboard errors
    }
  };

  const openSightingDrawer = (c: PublicCaseItem, prefill?: { area?: string; notes?: string }) => {
    setActiveCase(c);
    setResult(null);
    setFinderName('');
    setFinderContact('');
    setLocationText(prefill?.area || '');
    setSightingTimeText('');
    setDescription(prefill?.notes || '');
    setCoords(null);
    setSightingPhotoDataUrl(null);
  };

  const handleSightingPhotoSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      onNotify(
        lang === 'ur' ? 'تصویر کا فارمیٹ غلط ہے' : 'Unsupported image',
        lang === 'ur' ? 'JPG، PNG یا WebP تصویر منتخب کریں۔' : 'Choose a JPG, PNG, or WebP photo.',
        'warning',
      );
      return;
    }
    setSightingPhotoBusy(true);
    try {
      const prepared = await preparePhotoForSearch(file);
      setSightingPhotoDataUrl(prepared.dataUrl);
      setSightingPhotoMime(prepared.mimeType);
    } catch {
      onNotify('Could not read photo', 'Please try another image.', 'warning');
    } finally {
      setSightingPhotoBusy(false);
    }
  };

  const handleSelectPhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      onNotify(
        lang === 'ur' ? 'تصویر کا فارمیٹ غلط ہے' : 'Unsupported format',
        lang === 'ur' ? 'براہِ کرم JPG، PNG یا WebP تصویر منتخب کریں۔' : 'Please choose a JPG, PNG, or WebP photo.',
        'warning',
      );
      return;
    }
    setPhotoPreparing(true);
    setPhotoResult(null);
    try {
      const prepared = await preparePhotoForSearch(file);
      setPhotoDataUrl(prepared.dataUrl);
      setPhotoMime(prepared.mimeType);
      setPhotoColors(prepared.dominantColors);
    } catch {
      onNotify(
        lang === 'ur' ? 'تصویر لوڈ نہیں ہو سکی' : 'Could not read image',
        lang === 'ur' ? 'دوسری تصویر آزمائیں۔' : 'Please try another photo.',
        'warning',
      );
    } finally {
      setPhotoPreparing(false);
    }
  };

  const clearPhotoSearch = () => {
    setPhotoDataUrl(null);
    setPhotoColors([]);
    setPhotoAreaHint('');
    setPhotoNotes('');
    setPhotoResult(null);
  };

  const runPhotoSearch = async () => {
    if (!photoDataUrl) return;
    setPhotoSearching(true);
    try {
      const res = await apiFetch<PhotoSearchResponse>('/public/cases/photo-search', {
        method: 'POST',
        body: {
          imageBase64: photoDataUrl,
          imageMimeType: photoMime,
          areaHint: photoAreaHint.trim() || undefined,
          extraNotes: photoNotes.trim() || undefined,
          fallbackColors: photoColors,
          lang,
        },
      });
      setPhotoResult(res);
      onNotify(
        lang === 'ur' ? 'تصویری تلاش مکمل' : 'Photo search complete',
        lang === 'ur'
          ? `${res.totalActiveCasesScanned} فعال کیسز میں سے ${res.matches.length} ممکنہ مماثل کیس ملے۔`
          : `Found ${res.matches.length} possible match(es) across ${res.totalActiveCasesScanned} active case(s).`,
        res.matches.length > 0 ? 'success' : 'info',
      );
    } catch (err) {
      onNotify(
        lang === 'ur' ? 'تصویر سے تلاش ناکام' : 'Photo search failed',
        err instanceof ApiError ? err.message : lang === 'ur' ? 'دوبارہ کوشش کریں۔' : 'Please try again.',
        'warning',
      );
    } finally {
      setPhotoSearching(false);
    }
  };

  const captureLocation = () => {
    setLocating(true);
    requestSafeGeolocation(
      lang,
      ({ lat, lng }) => {
        setCoords({ lat, lng });
        if (!locationText.trim()) {
          setLocationText(`Near ${lat}, ${lng}`);
        }
        setLocating(false);
        onNotify(
          lang === 'ur' ? 'GPS پن لگ گیا' : 'Area pin attached',
          lang === 'ur'
            ? 'تقریباً GPS لوکیشن آپ کی نشاندہی میں شامل کر دی گئی ہے۔'
            : 'Approximate GPS coordinates added to your sighting.',
          'success',
        );
      },
      (err) => {
        setLocating(false);
        onNotify(err.title, err.detail, 'warning');
        if (err.code === 'denied' || err.code === 'unavailable') {
          setMapPickerOpen(true);
        }
      },
    );
  };

  const handleSubmitSighting = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeCase) return;
    setSubmitting(true);
    try {
      const res = await apiFetch<SightingResult>(
        `/public/cases/${encodeURIComponent(activeCase.caseReference)}/sightings`,
        {
          method: 'POST',
          body: {
            finderName: finderName.trim() || undefined,
            finderContact: finderContact.trim() || undefined,
            locationText: locationText.trim(),
            sightingTimeText: sightingTimeText.trim() || undefined,
            description: description.trim(),
            ...(coords ? { latitude: coords.lat, longitude: coords.lng } : {}),
            ...(sightingPhotoDataUrl
              ? { photoBase64: sightingPhotoDataUrl, photoMimeType: sightingPhotoMime }
              : {}),
          },
        },
      );
      setResult(res);
      onNotify('Sighting recorded', `Logged as unverified on ${res.caseReference}.`, 'success');
    } catch (err) {
      onNotify('Could not submit sighting', err instanceof ApiError ? err.message : 'Please try again.', 'warning');
    } finally {
      setSubmitting(false);
    }
  };

  const initiateContact = async (method: 'whatsapp' | 'call') => {
    if (!result) return;
    setLaunching(method);
    try {
      const res = await apiFetch<{ redirectUrl: string }>(
        `/public/sightings/${result.sightingId}/contact-event`,
        {
          method: 'POST',
          body: {
            sightingToken: result.sightingToken,
            method,
          },
        },
      );
      onNotify(
        method === 'whatsapp' ? 'Opening WhatsApp' : 'Opening phone dialer',
        'Contact initiation recorded on the case timeline.',
        'info',
      );
      if (method === 'whatsapp') {
        const a = document.createElement('a');
        a.href = res.redirectUrl;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        a.click();
      } else {
        window.location.href = res.redirectUrl;
      }
    } catch (err) {
      onNotify(
        'Contact blocked',
        err instanceof ApiError ? err.message : 'Reporter may have revoked contact permission.',
        'warning',
      );
    } finally {
      setLaunching(null);
    }
  };

  return (
    <div className="space-y-5 animate-panel">
      {/* Compact 3-Step Finder Workflow Strip */}
      <div className="rounded-xl border border-line bg-panel grid md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-line">
        {[
          { num: '01', title: t.sightingStep1Title, detail: t.sightingStep1Body },
          { num: '02', title: t.sightingStep2Title, detail: t.sightingStep2Body },
          { num: '03', title: t.sightingStep3Title, detail: t.sightingStep3Body },
        ].map((step) => (
          <div key={step.num} className="px-4 py-3.5 flex items-start gap-3">
            <span className="font-mono text-[11px] font-semibold text-accent tabular-nums mt-0.5 shrink-0">{step.num}</span>
            <div className="min-w-0">
              <div className="text-xs font-semibold text-ink">{step.title}</div>
              <p className="text-[11px] text-muted mt-0.5 leading-relaxed">{step.detail}</p>
            </div>
          </div>
        ))}
      </div>

      <div className="flex items-start gap-2.5 px-1 text-xs text-muted">
        <ShieldAlert className="h-4 w-4 text-amber-warn shrink-0 mt-0.5" />
        <p className="leading-relaxed">
          <strong className="font-semibold text-ink">{t.sightingNoticeTitle}</strong> {t.sightingNoticeBody}
        </p>
      </div>

      {/* Search by Picture / Camera Card */}
      <div className="rounded-xl border border-line bg-panel overflow-hidden">
        <div className="px-4 py-3.5 border-b border-line flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="h-8 w-8 rounded-lg bg-subtle text-accent flex items-center justify-center shrink-0">
              <Camera className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <h3 className="font-display text-sm font-semibold text-ink leading-tight">
                {lang === 'ur' ? 'تصویر دیکھ کر کیس تلاش کریں' : 'Find Case by Picture'}
              </h3>
              <p className="text-[11px] text-muted leading-tight mt-0.5">
                {lang === 'ur'
                  ? 'تصویر اپ لوڈ کریں یا کیمرے سے لیں — کپڑے، رنگ اور ظاہری نشانیوں سے ممکنہ کیس ڈھونڈے جائیں گے'
                  : 'Upload or snap a photo to find possible matching cases using non-biometric visual cues'}
              </p>
            </div>
          </div>
          {photoDataUrl && (
            <button
              type="button"
              onClick={clearPhotoSearch}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-line bg-panel hover:bg-subtle text-[11px] font-medium text-muted hover:text-ink cursor-pointer"
            >
              <X className="h-3 w-3" />
              <span>{lang === 'ur' ? 'صاف کریں' : 'Clear'}</span>
            </button>
          )}
        </div>

        <div className="p-4 space-y-4">
          <input
            ref={photoUploadRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            onChange={handleSelectPhoto}
            className="hidden"
          />
          <input
            ref={photoCameraRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            capture="environment"
            onChange={handleSelectPhoto}
            className="hidden"
          />

          {!photoDataUrl ? (
            <div className="rounded-xl border border-dashed border-line hover:border-accent/60 bg-canvas/70 p-5 flex flex-col sm:flex-row items-center justify-between gap-4 transition-colors">
              <div className="space-y-1 text-center sm:text-start">
                <div className="text-xs font-semibold text-ink">
                  {lang === 'ur' ? 'کسی شخص کی تصویر سے تلاش شروع کریں' : 'Search active cases from a photo'}
                </div>
                <p className="text-[11px] text-muted leading-relaxed">
                  {lang === 'ur'
                    ? 'تصویر محفوظ طور پر صرف تلاش کے لیے استعمال ہوتی ہے، عوامی لسٹ میں شائع نہیں کی جاتی۔'
                    : 'JPG, PNG, or WebP. Photos are resized locally for fast matching and never published publicly.'}
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={photoPreparing}
                  onClick={() => photoUploadRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-accent hover:bg-accent-hover disabled:opacity-60 text-white text-xs font-semibold cursor-pointer"
                >
                  {photoPreparing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ImagePlus className="h-3.5 w-3.5" />}
                  <span>{lang === 'ur' ? 'تصویر منتخب کریں' : 'Upload Photo'}</span>
                </button>
                <button
                  type="button"
                  disabled={photoPreparing}
                  onClick={() => photoCameraRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-line bg-panel hover:bg-subtle disabled:opacity-60 text-ink text-xs font-semibold cursor-pointer"
                >
                  <Camera className="h-3.5 w-3.5 text-accent" />
                  <span>{lang === 'ur' ? 'کیمرے سے لیں' : 'Take Photo'}</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="grid gap-4 sm:grid-cols-[120px_1fr] items-start">
              <div className="relative rounded-xl overflow-hidden border border-line bg-canvas aspect-square w-28 sm:w-full mx-auto">
                <img src={photoDataUrl} alt="Selected for search" className="h-full w-full object-cover" />
              </div>
              <div className="space-y-3 min-w-0">
                <div className="grid sm:grid-cols-2 gap-2.5">
                  <input
                    value={photoAreaHint}
                    onChange={(e) => setPhotoAreaHint(e.target.value)}
                    placeholder={lang === 'ur' ? 'علاقہ / شہر (اختیاری)' : 'Where seen? Area / city (optional)'}
                    className="rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none"
                  />
                  <input
                    value={photoNotes}
                    onChange={(e) => setPhotoNotes(e.target.value)}
                    placeholder={lang === 'ur' ? 'کپڑے یا نشانی (اختیاری)' : 'Extra clue e.g. blue shirt, glasses'}
                    className="rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none"
                  />
                </div>
                {photoColors.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 text-[10.5px] text-muted">
                    <span>{lang === 'ur' ? 'شناخت شدہ رنگ:' : 'Detected colors:'}</span>
                    {photoColors.map((col) => (
                      <span key={col} className="px-2 py-0.5 rounded-md border border-line bg-subtle text-ink capitalize">
                        {col}
                      </span>
                    ))}
                  </div>
                )}
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={photoSearching}
                    onClick={() => void runPhotoSearch()}
                    className="btn-primary-polish inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-accent hover:bg-accent-hover disabled:opacity-60 text-white text-xs font-semibold cursor-pointer"
                  >
                    {photoSearching ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                    <span>
                      {photoSearching
                        ? lang === 'ur'
                          ? 'تصویر دیکھ کر تلاش جاری ہے…'
                          : 'Scanning photo & matching…'
                        : lang === 'ur'
                          ? 'تصویر سے کیس تلاش کریں'
                          : 'Find Matching Cases'}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => photoUploadRef.current?.click()}
                    className="px-3 py-2 rounded-lg border border-line bg-canvas hover:bg-subtle text-xs font-medium text-ink cursor-pointer"
                  >
                    {lang === 'ur' ? 'تصویر بدلیں' : 'Change photo'}
                  </button>
                </div>
              </div>
            </div>
          )}

          {photoResult && (
            <div className="pt-3 border-t border-line space-y-3">
              <div className="rounded-lg border border-accent/25 bg-accent-soft/35 p-3 space-y-1.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-accent flex items-center gap-1.5">
                    <Sparkles className="h-3.5 w-3.5" />
                    <span>
                      {photoResult.analysis.usedAi
                        ? lang === 'ur'
                          ? `AI تصویری نشانیاں (${photoResult.analysis.model})`
                          : `Visual Cues Detected (${photoResult.analysis.model})`
                        : lang === 'ur'
                          ? 'رنگوں اور تفصیل سے تلاش (بغیر لائیو AI)'
                          : 'Color & Clue Match (deterministic fallback)'}
                    </span>
                  </span>
                  {photoResult.analysis.estimatedAgeBand && (
                    <span className="font-mono text-[10.5px] px-2 py-0.5 rounded bg-panel border border-line text-ink">
                      {lang === 'ur' ? `عمر تقریباً: ${photoResult.analysis.estimatedAgeBand}` : `Est. age: ${photoResult.analysis.estimatedAgeBand}`}
                    </span>
                  )}
                </div>
                {photoResult.analysis.summary && (
                  <p className="text-ink leading-relaxed">{photoResult.analysis.summary}</p>
                )}
                {(photoResult.analysis.clothingColors.length > 0 || photoResult.analysis.observableTraits.length > 0) && (
                  <div className="flex flex-wrap gap-1.5 pt-0.5">
                    {[...photoResult.analysis.clothingColors, ...photoResult.analysis.observableTraits]
                      .slice(0, 10)
                      .map((tr) => (
                        <span key={tr} className="px-2 py-0.5 rounded bg-panel border border-line text-[10.5px] text-ink capitalize">
                          {tr}
                        </span>
                      ))}
                  </div>
                )}
                <p className="text-[10.5px] text-muted italic">{photoResult.analysis.caveat}</p>
              </div>

              {photoResult.matches.length === 0 ? (
                <div className="rounded-lg border border-line bg-canvas p-4 text-center space-y-1">
                  <div className="text-xs font-semibold text-ink">
                    {lang === 'ur' ? 'ابھی کوئی ممکنہ مماثل کیس نہیں ملا' : 'No matching active cases found yet'}
                  </div>
                  <p className="text-[11px] text-muted">
                    {lang === 'ur'
                      ? 'علاقہ یا کپڑوں کی مختصر تفصیل لکھ کر دوبارہ کوشش کریں، یا نیچے تمام فعال کیسز دیکھیں۔'
                      : 'Try adding an area hint or clothing detail above, or browse all active cases below.'}
                  </p>
                </div>
              ) : (
                <div className="space-y-2">
                  <div className="text-xs font-semibold text-ink">
                    {lang === 'ur'
                      ? `${photoResult.matches.length} ممکنہ مماثل کیس (انسانی تصدیق لازمی)`
                      : `${photoResult.matches.length} possible matching case(s) — verify manually`}
                  </div>
                  {photoResult.matches.map((m) => (
                    <div
                      key={m.id}
                      className="rounded-lg border border-line bg-canvas p-3.5 flex flex-wrap items-center justify-between gap-3"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        {m.photoUrl ? (
                          <img
                            src={m.photoUrl}
                            alt={m.personLabel}
                            className="h-14 w-14 rounded-lg object-cover border border-line shrink-0 bg-subtle"
                          />
                        ) : (
                          <div className="h-14 w-14 rounded-lg border border-line bg-subtle flex items-center justify-center text-muted shrink-0">
                            <Eye className="h-5 w-5 opacity-60" />
                          </div>
                        )}
                        <div className="space-y-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2 text-xs">
                            <span className="font-mono font-bold text-accent">{m.caseReference}</span>
                            {m.reportType === 'found' && (
                              <span className="inline-flex items-center rounded border border-[#1D6E68]/40 bg-[#1D6E68]/15 px-1.5 py-0.5 text-[9.5px] font-bold uppercase text-[#1D6E68]">
                                {lang === 'ur' ? 'ملا ہوا' : 'FOUND'}
                              </span>
                            )}
                            <span
                              className={`text-[10px] font-mono font-bold px-1.5 py-0.5 rounded ${
                                m.confidence === 'high'
                                  ? 'bg-coral-crit/15 text-coral-crit'
                                  : m.confidence === 'moderate'
                                    ? 'bg-amber-warn/15 text-amber-warn'
                                    : 'bg-subtle text-muted'
                              }`}
                            >
                              {m.score}% {lang === 'ur' ? 'نشانیاں مماثل' : 'clue overlap'}
                            </span>
                            {m.isProtectedMinor && (
                              <span className="inline-flex items-center gap-1 text-[10.5px] font-medium text-amber-warn">
                                <ShieldCheck className="h-3 w-3" /> {lang === 'ur' ? 'محفوظ بچہ کیس' : 'Protected minor'}
                              </span>
                            )}
                          </div>
                          <div className="text-xs font-bold text-ink">{m.personLabel}</div>
                          <div className="text-[11px] text-muted">
                            {lang === 'ur' ? 'علاقہ:' : 'Area:'} <span className="text-ink">{m.generalArea}</span> · {lang === 'ur' ? 'عمر:' : 'Age:'} {m.approximateAge}
                          </div>
                          <div className="text-[11px] text-accent">{m.reasons.join(' · ')}</div>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          openSightingDrawer(m, {
                            area: photoAreaHint.trim(),
                            notes: [photoResult.analysis.summary, photoNotes.trim()].filter(Boolean).join(' '),
                          })
                        }
                        className="btn-primary-polish inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-accent hover:bg-accent-hover text-white text-xs font-semibold cursor-pointer shrink-0"
                      >
                        <Eye className="h-3.5 w-3.5" />
                        <span>{t.sightingBtnReport}</span>
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {reunitedSummary && reunitedSummary.reunitedCount > 0 && (
        <div className="rounded-xl border border-line bg-panel px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 text-ink">
            <ShieldCheck className="h-4 w-4 text-accent shrink-0" />
            <span>
              <strong className="font-semibold">
                {reunitedSummary.reunitedCount} {lang === 'ur' ? 'کیسز بحفاظت مکمل' : `safe return${reunitedSummary.reunitedCount === 1 ? '' : 's'} / resolved`}
              </strong>
              {' · '}
              <span className="text-muted">
                {lang === 'ur'
                  ? 'مکمل ہونے والے کیسز کی تصاویر رازداری کے لیے پبلک فہرست سے خود بخود ہٹا دی جاتی ہیں۔'
                  : 'Resolved case photos are automatically removed from public listings for privacy.'}
              </span>
            </span>
          </div>
          <span className="font-mono text-[11px] text-accent tabular-nums">
            {reunitedSummary.activeCount} {lang === 'ur' ? 'فعال کیسز' : 'active'}
          </span>
        </div>
      )}

      <div className="rounded-xl border border-line bg-panel overflow-hidden">
        {/* Category Filter Bar */}
        <div className="px-4 py-2.5 border-b border-line bg-subtle/30 flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setCategoryFilter('all')}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border transition-colors cursor-pointer whitespace-nowrap ${
              categoryFilter === 'all'
                ? 'border-accent bg-accent text-white'
                : 'border-line bg-panel text-muted hover:text-ink'
            }`}
          >
            <span>{lang === 'ur' ? 'تمام اقسام' : 'All categories'}</span>
            <span className="font-mono opacity-80">({cases.length})</span>
          </button>
          {CATEGORY_LIST.map((cat) => {
            const count = categoryCounts[cat.id] || 0;
            const active = categoryFilter === cat.id;
            return (
              <button
                key={cat.id}
                type="button"
                onClick={() => setCategoryFilter(active ? 'all' : cat.id)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'border-accent bg-accent-soft text-accent'
                    : 'border-line bg-panel text-muted hover:text-ink'
                }`}
              >
                <CategoryIcon category={cat.id} className="h-3.5 w-3.5 shrink-0" />
                <span>{lang === 'ur' ? cat.shortUr : cat.shortEn}</span>
                <span className="font-mono opacity-75">({count})</span>
              </button>
            );
          })}
        </div>

        <div className="px-4 py-3 border-b border-line flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 flex-1 min-w-[200px]">
            <Search className="h-4 w-4 text-muted shrink-0" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={
                lang === 'ur'
                  ? 'ریفرنس، نام، علاقہ یا نمبر پلیٹ تلاش کریں...'
                  : 'Search by reference, area, plate #, or item...'
              }
              className="w-full bg-transparent text-xs text-ink outline-none"
            />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {cityOptions.length > 0 && (
              <select
                aria-label="Filter by city"
                value={cityFilter}
                onChange={(e) => setCityFilter(e.target.value)}
                className="rounded-lg border border-line bg-canvas px-2.5 py-1.5 text-[11px] font-medium text-ink outline-none cursor-pointer"
              >
                <option value="all">{lang === 'ur' ? 'تمام شہر' : 'All cities'}</option>
                {cityOptions.map((city) => (
                  <option key={city} value={city}>
                    {city}
                  </option>
                ))}
              </select>
            )}
            <div className="flex items-center gap-0.5 p-0.5 rounded-lg bg-subtle border border-line/60 text-[11px]">
              {(
                [
                  ['all', lang === 'ur' ? `سب (${cases.length})` : `All (${cases.length})`],
                  ['missing', lang === 'ur' ? `گمشدہ (${missingCount})` : `Missing (${missingCount})`],
                  ['found', lang === 'ur' ? `ملا ہوا (${foundCount})` : `Found (${foundCount})`],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setReportTypeFilter(id)}
                  className={`px-2.5 py-1 rounded-md font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                    reportTypeFilter === id
                      ? id === 'found'
                        ? 'bg-[#1D6E68] text-white shadow-xs'
                        : 'bg-panel text-ink shadow-xs'
                      : 'text-muted hover:text-ink'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-0.5 p-0.5 rounded-lg bg-subtle border border-line/60 text-[11px]">
              {(
                [
                  ['all', `${t.sightingFilterAll} (${cases.length})`],
                  ['direct', `${t.sightingFilterDirect} (${directCount})`],
                  ['minor', `${t.sightingFilterMinor} (${minorCount})`],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setFilterMode(id)}
                  className={`px-2.5 py-1 rounded-md font-medium whitespace-nowrap transition-colors cursor-pointer ${
                    filterMode === id ? 'bg-panel text-ink shadow-xs' : 'text-muted hover:text-ink'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={loadCases}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-line bg-canvas text-xs font-medium text-ink hover:bg-subtle cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>{t.sightingRefresh}</span>
            </button>
          </div>
        </div>

        {filtered.length === 0 ? (
          <div className="p-6">
            <EmptyState
              icon={<Eye className="h-5 w-5" />}
              title={cases.length === 0 ? t.sightingEmptyTitle : t.sightingEmptyFilteredTitle}
              description={
                cases.length === 0
                  ? 'Once an authorized responder promotes an intake report into an active case, a minimized privacy-safe listing appears here so finders can submit sightings.'
                  : 'Clear the search text or switch filter tabs to view all active public cases.'
              }
              actionLabel={cases.length > 0 ? 'Show all cases' : undefined}
              onAction={
                cases.length > 0
                  ? () => {
                      setQuery('');
                      setFilterMode('all');
                      setReportTypeFilter('all');
                      setCategoryFilter('all');
                    }
                  : undefined
              }
            />
          </div>
        ) : (
          <div className="divide-y divide-line">
            {filtered.map((c) => {
              const cat = normalizeCategory(c.category);
              const cm = getCategoryMeta(cat);
              const detailChips = formatCategoryDetailsSummary(cat, c.categoryDetails);
              return (
                <div key={c.id} className="p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4 hover:bg-subtle/35 transition-colors">
                  <div className="flex items-center gap-3.5 min-w-0">
                    {c.photoUrl ? (
                      <img
                        src={c.photoUrl}
                        alt={c.personLabel}
                        className="h-16 w-16 rounded-xl object-cover border border-line shrink-0 bg-subtle"
                      />
                    ) : (
                      <div className={`h-16 w-16 rounded-xl border border-line flex items-center justify-center shrink-0 ${cm.iconBgIdle}`}>
                        <CategoryIcon category={cat} className="h-6 w-6 opacity-80" />
                      </div>
                    )}
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                        {c.reportType === 'found' && (
                          <span className="inline-flex items-center rounded bg-accent/12 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-accent">
                            {lang === 'ur' ? 'ملا ہوا' : 'FOUND'}
                          </span>
                        )}
                        <span className="font-mono font-semibold text-accent tabular-nums">{c.caseReference}</span>
                        <span className="text-line" aria-hidden="true">·</span>
                        <span className="text-ink font-medium">{lang === 'ur' ? cm.labelUr : cm.labelEn}</span>
                        <span className="text-line" aria-hidden="true">·</span>
                        <span className="capitalize text-muted">{c.status.replace(/_/g, ' ')}</span>
                        {c.isProtectedMinor && (
                          <>
                            <span className="text-line" aria-hidden="true">·</span>
                            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-warn">
                              <ShieldCheck className="h-3.5 w-3.5" /> Minor privacy
                            </span>
                          </>
                        )}
                      </div>
                      <h3 className="font-display text-sm font-bold text-ink truncate">{c.personLabel}</h3>
                      {detailChips.length > 0 && (
                        <p className="text-[11px] font-mono text-muted truncate">
                          {detailChips.join(' · ')}
                        </p>
                      )}
                      <p className="text-xs text-muted">
                        {c.generalArea} <span className="text-line" aria-hidden="true">·</span> {cm.isPerson ? 'Age' : 'Year / size'}: <span className="text-ink">{c.approximateAge}</span>
                        <span className="text-line mx-1.5" aria-hidden="true">·</span>
                        {c.directContactAvailable
                          ? `Direct contact (${c.availableContactMethodLabels.map((m) => (m === 'whatsapp' ? 'WhatsApp' : 'Call')).join(', ')})`
                          : 'Responder-reviewed'}
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => openSightingDrawer(c)}
                    className="btn-primary-polish inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-accent hover:bg-accent-hover text-white text-xs font-semibold cursor-pointer shrink-0 whitespace-nowrap"
                  >
                    <Eye className="h-4 w-4" />
                    <span>
                      {c.reportType === 'found'
                        ? cm.isPerson
                          ? lang === 'ur'
                            ? 'تصدیق / رابطہ کریں'
                            : 'Verify / Contact'
                          : lang === 'ur'
                            ? 'یہ میرا ہے / دعویٰ کریں'
                            : 'This Is Mine / Claim'
                        : lang === 'ur'
                          ? cm.sightingActionUr
                          : cm.sightingActionEn}
                    </span>
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Finder Sighting Submission & Authorized Contact Drawer */}
      <SlideDrawer
        open={Boolean(activeCase)}
        onClose={() => setActiveCase(null)}
        title={
          result
            ? 'Sighting logged — review contact options'
            : activeCase
              ? lang === 'ur'
                ? getCategoryMeta(activeCase.category).sightingActionUr
                : getCategoryMeta(activeCase.category).sightingActionEn
              : 'Submit Sighting'
        }
        subtitle={activeCase ? `${activeCase.caseReference} · ${activeCase.personLabel}` : undefined}
      >
        {!result ? (
          <form onSubmit={handleSubmitSighting} className="space-y-4">
            {activeCase?.photoUrl && (
              <div className="flex items-center gap-3 rounded-xl border border-line bg-canvas p-3">
                <img
                  src={activeCase.photoUrl}
                  alt={activeCase.personLabel}
                  className="h-16 w-16 rounded-lg object-cover border border-line shrink-0"
                />
                <div className="min-w-0 text-xs space-y-0.5">
                  <div className="font-mono font-semibold text-accent">{activeCase.caseReference}</div>
                  <div className="font-bold text-ink truncate">{activeCase.personLabel}</div>
                  <div className="text-[11px] text-muted">
                    {activeCase.generalArea} · {activeCase.approximateAge}
                  </div>
                </div>
              </div>
            )}
            <div className="rounded-lg border border-amber-warn/30 bg-subtle/50 p-3 flex items-start gap-2.5 text-xs text-ink">
              <AlertTriangle className="h-4 w-4 text-amber-warn shrink-0 mt-0.5" />
              <span>
                All sightings are recorded as <strong>unverified</strong> and reviewed by human responders. Do not put yourself at risk; contact official emergency services in urgent situations.
              </span>
            </div>

            <div className="space-y-2">
              <label className="block space-y-1">
                <span className="text-xs font-medium text-ink">
                  {activeCase
                    ? lang === 'ur'
                      ? `${getCategoryMeta(activeCase.category).sightingWhereUr} *`
                      : `${getCategoryMeta(activeCase.category).sightingWhereEn} *`
                    : 'Where did you spot them? *'}
                </span>
                <input
                  required
                  minLength={2}
                  value={locationText}
                  onChange={(e) => setLocationText(e.target.value)}
                  placeholder="Neighborhood, landmark, bus stop, or hospital name"
                  className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none"
                />
              </label>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  disabled={locating}
                  onClick={captureLocation}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium rounded-md border border-line bg-panel hover:bg-subtle text-ink disabled:opacity-60 cursor-pointer"
                >
                  {locating ? <Loader2 className="h-3 w-3 animate-spin text-accent" /> : <Crosshair className="h-3 w-3 text-accent" />}
                  <span>{locating ? (lang === 'ur' ? 'لوکیشن لی جا رہی ہے...' : 'Getting location...') : (lang === 'ur' ? 'میری لوکیشن (GPS)' : 'Attach approximate GPS pin')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setMapPickerOpen(true)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium rounded-md border border-line bg-panel hover:bg-subtle text-ink cursor-pointer"
                >
                  <MapPin className="h-3 w-3 text-accent" />
                  <span>{lang === 'ur' ? 'نقشے پر پن لگائیں' : 'Pin on Map'}</span>
                </button>
                {coords && (
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-mono text-accent">
                    <MapPin className="h-3 w-3" />
                    <span>{coords.lat}, {coords.lng}</span>
                    <button
                      type="button"
                      onClick={() => setCoords(null)}
                      className="text-muted hover:text-ink cursor-pointer"
                      aria-label="Remove GPS pin"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                )}
              </div>
            </div>

            <label className="block space-y-1">
              <span className="text-xs font-medium text-ink">Approximate date / time</span>
              <input
                value={sightingTimeText}
                onChange={(e) => setSightingTimeText(e.target.value)}
                placeholder="e.g., Today around 3:15 PM (optional)"
                className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none"
              />
            </label>

            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label htmlFor="khoj-sighting-desc" className="text-xs font-medium text-ink">
                  What did you observe? *
                </label>
                <button
                  type="button"
                  onClick={toggleDescDictation}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-[11px] font-medium transition-colors cursor-pointer ${
                    dictatingDesc
                      ? 'border-coral-crit/60 bg-coral-crit/10 text-coral-crit'
                      : 'border-line bg-panel hover:bg-subtle text-ink'
                  }`}
                >
                  {dictatingDesc ? (
                    <>
                      <MicOff className="h-3 w-3" />
                      <span>{lang === 'ur' ? 'رک جائیں' : 'Stop'}</span>
                    </>
                  ) : (
                    <>
                      <Mic className="h-3 w-3 text-accent" />
                      <span>{lang === 'ur' ? 'بول کر لکھیں' : 'Dictate'}</span>
                    </>
                  )}
                </button>
              </div>
              <textarea
                id="khoj-sighting-desc"
                required
                minLength={5}
                rows={4}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder={
                  lang === 'ur'
                    ? 'کپڑے، سمت یا کوئی واضح نشانی لکھیں یا بول کر بتائیں...'
                    : 'Describe clothing, direction of travel, or distinguishing context. Avoid assumptions.'
                }
                className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none"
              />
              {dictatingDesc && (
                <p className="text-[11px] text-accent font-medium animate-pulse">
                  {descInterim
                    ? `${lang === 'ur' ? 'سن رہا ہے:' : 'Listening:'} ${descInterim}`
                    : lang === 'ur'
                      ? 'سن رہا ہے... اردو یا انگریزی میں بولیں'
                      : 'Listening (en-PK)... speak now'}
                </p>
              )}
            </div>

            <div className="rounded-lg border border-line bg-subtle/40 p-3 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-medium text-ink">
                    {lang === 'ur' ? 'تصویر ساتھ لگائیں (اختیاری)' : 'Attach sighting photo (optional)'}
                  </div>
                  <p className="text-[11px] text-muted">
                    {lang === 'ur'
                      ? 'ریسپانڈر اصل تصویر کے ساتھ ملا کر انسانی تصدیق کرے گا۔'
                      : 'Shared privately with responders for side-by-side human verification.'}
                  </p>
                </div>
                <div className="flex items-center gap-1.5">
                  <label className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-line bg-panel hover:bg-subtle text-[11px] font-medium text-ink cursor-pointer">
                    {sightingPhotoBusy ? <Loader2 className="h-3 w-3 animate-spin text-accent" /> : <ImagePlus className="h-3 w-3 text-accent" />}
                    <span>{lang === 'ur' ? 'اپلوڈ' : 'Upload'}</span>
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      className="hidden"
                      onChange={handleSightingPhotoSelect}
                    />
                  </label>
                  <label className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-line bg-panel hover:bg-subtle text-[11px] font-medium text-ink cursor-pointer">
                    <Camera className="h-3 w-3 text-accent" />
                    <span>{lang === 'ur' ? 'کیمرہ' : 'Camera'}</span>
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      capture="environment"
                      className="hidden"
                      onChange={handleSightingPhotoSelect}
                    />
                  </label>
                </div>
              </div>
              {sightingPhotoDataUrl && (
                <div className="flex items-center gap-3 pt-1">
                  <img
                    src={sightingPhotoDataUrl}
                    alt="Sighting preview"
                    className="w-16 h-16 rounded-lg object-cover border border-line bg-panel shrink-0"
                  />
                  <div className="flex-1 text-[11px] text-muted">
                    {lang === 'ur' ? 'تصویر ساتھ لگ گئی ہے' : 'Photo attached for responder review'}
                  </div>
                  <button
                    type="button"
                    onClick={() => setSightingPhotoDataUrl(null)}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-line bg-panel text-[11px] text-muted hover:text-ink cursor-pointer"
                  >
                    <X className="h-3 w-3" />
                    <span>{lang === 'ur' ? 'ہٹائیں' : 'Remove'}</span>
                  </button>
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
              <label className="block space-y-1">
                <span className="text-xs font-medium text-ink">Your name (optional)</span>
                <input
                  value={finderName}
                  onChange={(e) => setFinderName(e.target.value)}
                  placeholder="Optional"
                  className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-xs font-medium text-ink">Your contact (optional)</span>
                <input
                  value={finderContact}
                  onChange={(e) => setFinderContact(e.target.value)}
                  placeholder="Phone or email"
                  className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none"
                />
              </label>
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-line">
              <button
                type="button"
                onClick={() => setActiveCase(null)}
                className="px-4 py-2 text-xs border border-line rounded-lg text-ink hover:bg-subtle cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="px-5 py-2 text-xs font-semibold text-white bg-accent hover:bg-accent-hover disabled:opacity-60 rounded-lg cursor-pointer"
              >
                {submitting ? 'Submitting...' : 'Submit sighting & check contact'}
              </button>
            </div>
          </form>
        ) : (
          <div className="space-y-4">
            <div className="rounded-lg border border-amber-warn/35 bg-subtle/60 p-3.5 flex items-start gap-2.5 text-xs text-ink">
              <AlertTriangle className="h-4 w-4 text-amber-warn shrink-0 mt-0.5" />
              <div>
                <div className="font-semibold">Unverified sighting warning</div>
                <p className="text-muted mt-0.5 leading-relaxed">{result.unverifiedWarning}</p>
              </div>
            </div>

            <div className="rounded-lg border border-line bg-canvas p-3.5 text-xs space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-muted">Sighting Receipt ID</span>
                <button
                  type="button"
                  onClick={copyReceiptId}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-accent hover:text-accent-hover cursor-pointer"
                >
                  {copiedId ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                  <span>{copiedId ? 'Copied' : 'Copy'}</span>
                </button>
              </div>
              <div className="font-mono font-semibold text-ink break-all">{result.sightingId}</div>
              <div className="text-muted pt-1 border-t border-line/70">
                Case Reference: <span className="font-mono text-ink">{result.caseReference}</span>
              </div>
              {(() => {
                const navUrl = buildNavigationUrl({
                  latitude: coords?.lat,
                  longitude: coords?.lng,
                  locationText,
                });
                if (!navUrl) return null;
                return (
                  <div className="pt-2 border-t border-line/70 space-y-1.5">
                    <a
                      href={navUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 text-xs font-semibold text-accent hover:text-accent-hover underline underline-offset-2"
                    >
                      <MapPin className="h-3.5 w-3.5 shrink-0" />
                      <span>
                        {lang === 'ur'
                          ? 'درج کردہ مقام تک نیویگیشن کھولیں'
                          : 'Open Navigation to Submitted Location'}
                      </span>
                    </a>
                    <p className="text-[10.5px] text-muted leading-relaxed">
                      {lang === 'ur'
                        ? 'رازداری: گمشدہ افراد کی لائیو لوکیشن عوامی طور پر ظاہر نہیں کی جاتی۔ یہ لنک صرف آپ کے درج کردہ مقام کے لیے ہے۔'
                        : 'Privacy: Live locations of missing or vulnerable people are never exposed publicly. This link opens directions only to the spot you submitted.'}
                    </p>
                  </div>
                );
              })()}
            </div>

            {result.contactOptions.available ? (
              <div className="space-y-3 pt-1">
                <p className="text-xs font-semibold text-ink">Authorized reporter contact options</p>
                <p className="text-xs text-muted leading-relaxed">
                  The reporter explicitly consented to direct sighting contact via the method(s) below. Tapping an option checks live permission and records the contact event on the case timeline.
                </p>

                {result.contactOptions.allowedMethods.includes('whatsapp') && (
                  <div className="rounded-lg border border-line bg-subtle/40 p-3 text-[11px] space-y-1">
                    <div className="font-medium text-ink">Pre-filled WhatsApp message preview</div>
                    <p className="font-mono text-muted whitespace-pre-line leading-relaxed">
                      {`KHOJ Sighting Alert (${result.caseReference})\nStatus: UNVERIFIED sighting submitted through KHOJ.\nReported area: ${locationText.trim().slice(0, 120) || 'Reported area'}`}
                    </p>
                  </div>
                )}

                <div className="space-y-2.5">
                  {result.contactOptions.allowedMethods.includes('whatsapp') && (
                    <button
                      type="button"
                      disabled={launching === 'whatsapp'}
                      onClick={() => initiateContact('whatsapp')}
                      className="btn-primary-polish w-full inline-flex items-center justify-center gap-2 px-4 py-3 rounded-lg bg-[#1D6E68] hover:bg-[#165853] disabled:opacity-60 text-white text-sm font-semibold cursor-pointer"
                    >
                      <MessageCircle className="h-4 w-4" />
                      <span>{launching === 'whatsapp' ? 'Authorizing...' : 'Contact via WhatsApp'}</span>
                    </button>
                  )}
                  {result.contactOptions.allowedMethods.includes('call') && (
                    <button
                      type="button"
                      disabled={launching === 'call'}
                      onClick={() => initiateContact('call')}
                      className="w-full inline-flex items-center justify-center gap-2 px-4 py-3 rounded-lg border border-accent bg-accent-soft/60 hover:bg-accent-soft text-ink text-sm font-semibold cursor-pointer transition-colors"
                    >
                      <Phone className="h-4 w-4 text-accent" />
                      <span>{launching === 'call' ? 'Authorizing...' : 'Call Reporter (SIM Dialer)'}</span>
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <div className="rounded-lg border border-line bg-subtle/40 p-4 text-xs text-muted leading-relaxed space-y-1">
                <p className="font-semibold text-ink">Direct reporter contact is unavailable</p>
                <p>{result.contactOptions.reason || 'Your sighting has been safely stored for authorized human responder review.'}</p>
              </div>
            )}

            <button
              type="button"
              onClick={() => setActiveCase(null)}
              className="w-full py-2 text-xs font-medium rounded-lg border border-line text-ink hover:bg-subtle cursor-pointer"
            >
              Done
            </button>
          </div>
        )}
      </SlideDrawer>
      <MapPinPicker
        open={mapPickerOpen}
        lang={lang}
        initialCoords={coords}
        cityHint={locationText || activeCase?.generalArea}
        onClose={() => setMapPickerOpen(false)}
        onConfirm={(next) => {
          setCoords(next);
          if (!locationText.trim()) {
            setLocationText(`Near ${next.lat}, ${next.lng}`);
          }
          onNotify(
            lang === 'ur' ? 'نقشے پر پن لگ گیا' : 'Map pin attached',
            lang === 'ur' ? 'تقریباً مقام آپ کی نشاندہی میں شامل ہو گیا۔' : 'Approximate coordinates attached to your sighting.',
            'success',
          );
        }}
      />
    </div>
  );
}
