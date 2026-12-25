import { useCallback, useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Eye,
  Images,
  Loader2,
  MapPin,
  MessageCircle,
  RefreshCw,
  Search,
  ShieldCheck,
  X,
} from 'lucide-react';
import type { Language } from '../i18n';
import { apiFetch } from '../lib/api';
import {
  CATEGORY_LIST,
  PAKISTAN_CITIES,
  formatCategoryDetailsSummary,
  getCategoryMeta,
  type CaseCategory,
  type CategoryDetails,
} from '../lib/categories';
import { CategoryIcon } from './CategoryIcon';
import { WhatsAppShareCard } from './WhatsAppShareCard';
import { SocialChannelsBar } from './SocialChannelsBar';

export interface ActiveAlertItem {
  id: string;
  caseReference: string;
  category: CaseCategory;
  reportType: 'missing' | 'found';
  categoryDetails?: CategoryDetails;
  personLabel: string;
  approximateAge: string;
  generalArea: string;
  status: string;
  updatedAt: string;
  isProtectedMinor: boolean;
  hasPhoto?: boolean;
  photoUrl?: string | null;
  extraPhotos?: { id: string; angleLabel: string; url: string }[];
  photoCount?: number;
}

interface ActiveAlertsFeedProps {
  lang: Language;
  onReportSighting: (caseRef: string) => void;
  onNotify: (title: string, detail?: string, tone?: 'info' | 'success' | 'warning') => void;
}

export function ActiveAlertsFeed({ lang, onReportSighting, onNotify }: ActiveAlertsFeedProps) {
  const [city, setCity] = useState('all');
  const [reportType, setReportType] = useState<'all' | 'missing' | 'found'>('all');
  const [category, setCategory] = useState<'all' | CaseCategory>('all');
  const [query, setQuery] = useState('');
  const [items, setItems] = useState<ActiveAlertItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [shareItem, setShareItem] = useState<ActiveAlertItem | null>(null);
  const [copiedRef, setCopiedRef] = useState<string | null>(null);

  const loadAlerts = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (city !== 'all') qs.set('city', city);
      if (reportType !== 'all') qs.set('reportType', reportType);
      if (category !== 'all') qs.set('category', category);
      if (query.trim()) qs.set('q', query.trim());
      const url = `/public/cases${qs.toString() ? `?${qs.toString()}` : ''}`;
      const data = await apiFetch<ActiveAlertItem[]>(url);
      setItems(Array.isArray(data) ? data : []);
    } catch {
      onNotify(
        lang === 'ur' ? 'الرٹس لوڈ نہیں ہو سکے' : 'Could not load alerts',
        lang === 'ur' ? 'انٹرنیٹ کنکشن چیک کر کے دوبارہ کوشش کریں۔' : 'Please check your connection and retry.',
        'warning',
      );
    } finally {
      setLoading(false);
    }
  }, [city, reportType, category, query, lang, onNotify]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadAlerts();
    }, query.trim() ? 250 : 0);
    return () => window.clearTimeout(timer);
  }, [loadAlerts, query]);

  const copyTrackingLink = async (ref: string) => {
    const url = `${window.location.origin}/status?ref=${encodeURIComponent(ref)}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedRef(ref);
      window.setTimeout(() => setCopiedRef(null), 1800);
    } catch {
      // ignore
    }
  };

  return (
    <div className="space-y-5">
      {/* Clean Single-Row Filter Bar */}
      <div className="rounded-xl border border-line bg-panel p-4 space-y-3">
        <div className="grid gap-3 md:grid-cols-12 items-end">
          <div className="md:col-span-4 space-y-1">
            <label htmlFor="alerts-search" className="text-[11px] font-medium text-muted">
              {lang === 'ur' ? 'تلاش (نام، علاقہ، ریفرنس)' : 'Search (name, area, reference)'}
            </label>
            <div className="relative">
              <Search className="h-3.5 w-3.5 text-muted absolute start-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="alerts-search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={lang === 'ur' ? 'مثلاً گلبرگ، KHOJ-...' : 'e.g. Gulberg, Honda, KHOJ-...'}
                className="w-full rounded-lg border border-line bg-canvas ps-8 pe-3 py-2 text-xs text-ink outline-none focus:border-accent"
              />
            </div>
          </div>

          <div className="md:col-span-3 space-y-1">
            <label htmlFor="alerts-city" className="text-[11px] font-medium text-muted">
              {lang === 'ur' ? 'شہر' : 'City'}
            </label>
            <select
              id="alerts-city"
              value={city}
              onChange={(e) => setCity(e.target.value)}
              className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none focus:border-accent"
            >
              <option value="all">{lang === 'ur' ? 'پورا پاکستان' : 'All Pakistan'}</option>
              {PAKISTAN_CITIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-3 space-y-1">
            <label htmlFor="alerts-cat" className="text-[11px] font-medium text-muted">
              {lang === 'ur' ? 'قسم' : 'Category'}
            </label>
            <select
              id="alerts-cat"
              value={category}
              onChange={(e) => setCategory(e.target.value as 'all' | CaseCategory)}
              className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none focus:border-accent"
            >
              <option value="all">{lang === 'ur' ? 'تمام اقسام' : 'All categories'}</option>
              {CATEGORY_LIST.map((cat) => (
                <option key={cat.id} value={cat.id}>
                  {lang === 'ur' ? cat.labelUr : cat.labelEn}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-2 flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => void loadAlerts()}
              className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg border border-line bg-canvas hover:bg-subtle px-3 py-2 text-xs font-medium text-ink cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>{lang === 'ur' ? 'ریفریش' : 'Refresh'}</span>
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2.5 border-t border-line/70">
          <div className="inline-flex items-center gap-1 text-xs">
            {(['all', 'missing', 'found'] as const).map((tp) => {
              const active = reportType === tp;
              return (
                <button
                  key={tp}
                  type="button"
                  onClick={() => setReportType(tp)}
                  className={`px-3 py-1 rounded-md font-medium cursor-pointer transition-colors ${
                    active
                      ? 'bg-accent text-white'
                      : 'text-muted hover:text-ink hover:bg-subtle'
                  }`}
                >
                  {tp === 'all'
                    ? lang === 'ur' ? 'سب' : 'All'
                    : tp === 'missing'
                      ? lang === 'ur' ? 'گمشدہ' : 'Missing'
                      : lang === 'ur' ? 'ملا ہوا' : 'Found'}
                </button>
              );
            })}
          </div>
          <div className="flex items-center gap-2 text-[11px] text-muted">
            <ShieldCheck className="h-3.5 w-3.5 text-accent" />
            <span>
              {loading
                ? lang === 'ur' ? 'لوڈ ہو رہا ہے...' : 'Loading alerts…'
                : `${items.length} ${lang === 'ur' ? 'عوامی طور پر محفوظ کیسز' : 'public-safe active alert'}${items.length === 1 ? '' : lang === 'ur' ? '' : 's'}`}
            </span>
          </div>
        </div>
      </div>

      {/* Results Grid */}
      {loading ? (
        <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <div key={i} className="h-44 rounded-xl border border-line skeleton-shimmer" />
          ))}
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-xl border border-line bg-panel px-6 py-12 text-center space-y-2">
          <p className="text-sm font-semibold text-ink">
            {lang === 'ur' ? 'اس فلٹر میں کوئی فعال الرٹ نہیں ملا' : 'No active alerts match these filters'}
          </p>
          <p className="text-xs text-muted">
            {lang === 'ur'
              ? 'شہر کو "پورا پاکستان" یا قسم کو "تمام" کر کے دوبارہ دیکھیں۔'
              : 'Try selecting All Pakistan or clearing your search filter.'}
          </p>
          {(city !== 'all' || category !== 'all' || reportType !== 'all' || query.trim()) && (
            <button
              type="button"
              onClick={() => {
                setCity('all');
                setCategory('all');
                setReportType('all');
                setQuery('');
              }}
              className="mt-2 inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-line bg-canvas hover:bg-subtle text-xs font-medium text-ink cursor-pointer"
            >
              {lang === 'ur' ? 'فلٹرز صاف کریں' : 'Clear filters'}
            </button>
          )}
        </div>
      ) : (
        <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
          {items.map((item) => {
            const catMeta = getCategoryMeta(item.category);
            const isFound = item.reportType === 'found';
            const detailSummary = formatCategoryDetailsSummary(item.category, item.categoryDetails).join(' · ');
            return (
              <article
                key={item.id}
                className="rounded-xl border border-line bg-panel p-4 flex flex-col gap-3 hover:border-accent/45 transition-colors"
              >
                <div className="flex items-start gap-3 min-w-0">
                  {item.photoUrl ? (
                    <div className="relative h-16 w-16 rounded-lg overflow-hidden border border-line bg-subtle shrink-0">
                      <img
                        src={item.photoUrl}
                        alt={item.personLabel}
                        className="h-full w-full object-cover"
                      />
                      {(item.photoCount || 1) > 1 && (
                        <span className="absolute bottom-1 end-1 inline-flex items-center gap-0.5 rounded bg-slate-950/75 px-1 py-0.5 text-[10px] font-mono text-white">
                          <Images className="h-2.5 w-2.5" />
                          {item.photoCount}
                        </span>
                      )}
                    </div>
                  ) : (
                    <div className="h-16 w-16 rounded-lg border border-line bg-subtle/70 flex items-center justify-center shrink-0 text-muted">
                      <CategoryIcon category={item.category} className="h-5 w-5" />
                    </div>
                  )}

                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                      <span
                        className={`font-semibold ${
                          isFound ? 'text-[#1D6E68]' : 'text-coral-crit'
                        }`}
                      >
                        {isFound ? (lang === 'ur' ? 'ملا ہوا' : 'FOUND') : lang === 'ur' ? 'گمشدہ' : 'MISSING'}
                      </span>
                      <span className="text-muted">·</span>
                      <span className="text-muted truncate">
                        {lang === 'ur' ? catMeta.labelUr : catMeta.labelEn}
                      </span>
                    </div>
                    <h3 className="text-sm font-semibold text-ink leading-snug line-clamp-2">
                      {item.personLabel}
                    </h3>
                    <div className="flex items-center gap-1 text-[11px] font-mono text-muted">
                      <span>{item.caseReference}</span>
                      {item.approximateAge && item.approximateAge !== 'Unknown' && (
                        <>
                          <span>·</span>
                          <span>{item.approximateAge}</span>
                        </>
                      )}
                    </div>
                  </div>
                </div>

                <div className="text-xs text-muted space-y-1 border-t border-line/60 pt-2.5">
                  <div className="flex items-start gap-1.5 text-ink">
                    <MapPin className="h-3.5 w-3.5 text-accent shrink-0 mt-0.5" />
                    <span className="line-clamp-1">{item.generalArea}</span>
                  </div>
                  {detailSummary && (
                    <p className="text-[11px] text-muted line-clamp-2">{detailSummary}</p>
                  )}
                  <p className="text-[11px] text-muted">
                    {lang === 'ur' ? 'اپ ڈیٹ:' : 'Updated'}{' '}
                    {new Date(item.updatedAt).toLocaleDateString()}
                  </p>
                </div>

                <div className="mt-auto flex flex-wrap items-center gap-1.5 pt-1">
                  <button
                    type="button"
                    onClick={() => setShareItem(item)}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-accent hover:bg-accent-hover text-white text-[11px] font-semibold cursor-pointer whitespace-nowrap"
                  >
                    <MessageCircle className="h-3.5 w-3.5" />
                    <span>{lang === 'ur' ? 'WhatsApp' : 'WhatsApp'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onReportSighting(item.caseReference)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-line bg-canvas hover:bg-subtle text-[11px] font-medium text-ink cursor-pointer whitespace-nowrap"
                  >
                    <Eye className="h-3.5 w-3.5 text-accent" />
                    <span>{lang === 'ur' ? 'دیکھا ہے' : 'Spotted'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void copyTrackingLink(item.caseReference)}
                    title={lang === 'ur' ? 'لنک کاپی کریں' : 'Copy tracking link'}
                    aria-label={lang === 'ur' ? 'لنک کاپی کریں' : 'Copy tracking link'}
                    className="inline-flex items-center justify-center p-1.5 rounded-lg border border-line bg-canvas hover:bg-subtle text-muted hover:text-ink cursor-pointer"
                  >
                    {copiedRef === item.caseReference ? (
                      <Check className="h-3.5 w-3.5 text-accent" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* WhatsApp Share Modal for any Alert Card */}
      {shareItem && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setShareItem(null)}
        >
          <div
            className="w-full max-w-lg rounded-2xl border border-line bg-panel shadow-2xl overflow-hidden animate-panel"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b border-line flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-sm font-semibold text-ink truncate">{shareItem.personLabel}</p>
                <p className="text-[11px] font-mono text-muted">{shareItem.caseReference}</p>
              </div>
              <button
                type="button"
                onClick={() => setShareItem(null)}
                className="p-1.5 rounded-lg hover:bg-subtle text-muted hover:text-ink cursor-pointer"
                aria-label="Close share dialog"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="p-4 space-y-3">
              {shareItem.photoUrl && shareItem.extraPhotos && shareItem.extraPhotos.length > 0 && (
                <div className="flex items-center gap-2 overflow-x-auto pb-1">
                  <img
                    src={shareItem.photoUrl}
                    alt={shareItem.personLabel}
                    className="h-16 w-16 rounded-lg object-cover border border-line shrink-0"
                  />
                  {shareItem.extraPhotos.map((ep) => (
                    <img
                      key={ep.id}
                      src={ep.url}
                      alt={ep.angleLabel}
                      title={ep.angleLabel}
                      className="h-16 w-16 rounded-lg object-cover border border-line shrink-0"
                    />
                  ))}
                </div>
              )}
              <WhatsAppShareCard
                lang={lang}
                compact
                alert={{
                  reference: shareItem.caseReference,
                  reportType: shareItem.reportType,
                  category: shareItem.category,
                  personLabel: shareItem.personLabel,
                  approximateAge: shareItem.approximateAge,
                  generalArea: shareItem.generalArea,
                  categoryDetails: shareItem.categoryDetails,
                  isProtectedMinor: shareItem.isProtectedMinor,
                }}
              />
            </div>
          </div>
        </div>
      )}

      <SocialChannelsBar lang={lang} compact />
    </div>
  );
}
