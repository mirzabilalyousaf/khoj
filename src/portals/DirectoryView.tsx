import { useCallback, useEffect, useState } from 'react';
import {
  Ambulance,
  Building2,
  Hospital,
  MapPin,
  MessageCircle,
  Phone,
  Plus,
  Search,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { apiFetch, ApiError } from '../lib/api';
import type { Language } from '../i18n';

interface UserInfo {
  id: string;
  fullName: string;
  role: string;
}

interface CenterItem {
  id: string;
  name: string;
  nameUr: string;
  category: 'police' | 'rescue' | 'hospital' | 'welfare' | 'child_protection' | 'ngo' | 'shelter' | 'transit';
  city: string;
  phone: string;
  whatsapp?: string;
  address: string;
  hours: string;
  verified: boolean;
  isNational?: boolean;
  source: 'official' | 'custom';
  lat?: number;
  lng?: number;
}

const CATEGORY_LABELS: Record<CenterItem['category'], string> = {
  police: 'Police',
  rescue: 'Rescue 1122',
  hospital: 'Hospital',
  welfare: 'Edhi / Chhipa',
  child_protection: 'Child Protection',
  ngo: 'NGO',
  shelter: 'Shelter',
  transit: 'Transit Desk',
};

export function DirectoryView({
  lang = 'en',
  user,
  onNotify,
}: {
  lang?: Language;
  user: UserInfo | null;
  onNotify: (title: string, detail?: string, tone?: 'info' | 'success' | 'warning') => void;
}) {
  const isStaff = user?.role === 'responder' || user?.role === 'supervisor' || user?.role === 'admin';
  const isAdminOrSup = user?.role === 'supervisor' || user?.role === 'admin';

  const [centers, setCenters] = useState<CenterItem[]>([]);
  const [cities, setCities] = useState<string[]>([]);
  const [city, setCity] = useState('all');
  const [category, setCategory] = useState('all');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(false);

  const [addOpen, setAddOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newCity, setNewCity] = useState('');
  const [newCat, setNewCat] = useState<CenterItem['category']>('hospital');
  const [newPhone, setNewPhone] = useState('');
  const [newAddress, setNewAddress] = useState('');
  const [saving, setSaving] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const copyPhone = async (id: string, phone: string) => {
    try {
      await navigator.clipboard.writeText(phone);
      setCopiedId(id);
      onNotify(lang === 'ur' ? 'نمبر کاپی ہو گیا' : 'Number copied', phone, 'success');
      window.setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
    } catch {
      onNotify('Copy unavailable', phone, 'info');
    }
  };

  const hasFilters = city !== 'all' || category !== 'all' || Boolean(search.trim());

  const resetFilters = () => {
    setCity('all');
    setCategory('all');
    setSearch('');
  };

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (city !== 'all') qs.set('city', city);
      if (category !== 'all') qs.set('category', category);
      if (search.trim()) qs.set('search', search.trim());
      const res = await apiFetch<{ centers: CenterItem[]; cities: string[] }>(`/directory?${qs.toString()}`);
      setCenters(res.centers);
      setCities(res.cities);
    } catch (err) {
      onNotify('Directory load failed', err instanceof ApiError ? err.message : 'Unable to fetch directory.', 'warning');
    } finally {
      setLoading(false);
    }
  }, [city, category, search, onNotify]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleAddCenter = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await apiFetch('/directory', {
        method: 'POST',
        body: {
          name: newName,
          city: newCity,
          category: newCat,
          phone: newPhone,
          address: newAddress,
        },
      });
      setAddOpen(false);
      setNewName('');
      setNewCity('');
      setNewPhone('');
      setNewAddress('');
      onNotify('Center added', 'Saved to KHOJ emergency directory.', 'success');
      void load();
    } catch (err) {
      onNotify('Save failed', err instanceof ApiError ? err.message : 'Please check inputs.', 'warning');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await apiFetch(`/directory/${id}`, { method: 'DELETE' });
      onNotify('Center removed', 'Custom directory entry deleted.', 'info');
      void load();
    } catch (err) {
      onNotify('Delete failed', err instanceof ApiError ? err.message : 'Unable to delete.', 'warning');
    }
  };

  return (
    <div className="space-y-6 animate-panel">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-accent">
            {lang === 'ur' ? 'پاکستان ایمرجنسی و ہسپتال ڈائریکٹری' : 'Verified Pakistan Response Directory'}
          </p>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-ink mt-1">
            {lang === 'ur' ? 'ہسپتال، ایدھی، ریسکیو اور پولیس سینٹرز' : 'Hospitals, Edhi / Rescue & Police Directory'}
          </h1>
          <p className="text-sm text-muted mt-1">
            {lang === 'ur'
              ? 'شہر یا ادارے کے لحاظ سے فوری کال، واٹس ایپ اور لوکیشن لنک حاصل کریں۔'
              : 'Quick city-filtered directory of official helplines, major public hospitals, welfare desks, and local partner centers.'}
          </p>
        </div>
        {isStaff && (
          <button
            type="button"
            onClick={() => setAddOpen(true)}
            className="btn-primary-polish inline-flex items-center gap-1.5 rounded-lg bg-accent hover:bg-accent-hover px-3.5 py-2 text-xs font-semibold text-white cursor-pointer whitespace-nowrap shrink-0"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>{lang === 'ur' ? 'مقامی سینٹر شامل کریں' : 'Add Local Center'}</span>
          </button>
        )}
      </div>

      {/* Filters & Interactive Category Tabs */}
      <div className="rounded-xl border border-line bg-panel p-4 space-y-3">
        <div className="grid gap-3 sm:grid-cols-[1fr_200px]">
          <label className="relative flex items-center">
            <Search className="h-4 w-4 text-muted absolute start-3" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={lang === 'ur' ? 'ہسپتال، شہر یا نمبر تلاش کریں...' : 'Search hospital, city, Edhi, or helpline...'}
              className="w-full rounded-lg border border-line bg-canvas ps-9 pe-3 py-2 text-xs text-ink outline-none"
            />
          </label>
          <select
            value={city}
            onChange={(e) => setCity(e.target.value)}
            className="rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none"
          >
            <option value="all">{lang === 'ur' ? 'تمام شہر' : 'All cities'}</option>
            {cities.map((c) => (
              <option key={c} value={c.toLowerCase()}>
                {c}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div className="flex flex-wrap items-center gap-1 p-1 bg-subtle/70 rounded-lg">
            {([['all', lang === 'ur' ? 'سب' : 'All'], ...Object.entries(CATEGORY_LABELS)] as [string, string][]).map(
              ([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setCategory(key)}
                  className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    category === key
                      ? 'bg-panel text-ink shadow-xs'
                      : 'text-muted hover:text-ink'
                  }`}
                >
                  {label}
                </button>
              ),
            )}
          </div>
          <div className="flex items-center gap-3 text-xs text-muted tabular-nums">
            <span>
              {loading
                ? lang === 'ur'
                  ? 'لوڈ ہو رہا ہے...'
                  : 'Loading...'
                : lang === 'ur'
                  ? `${centers.length} سینٹرز`
                  : `${centers.length} centers`}
            </span>
            {hasFilters && (
              <button
                type="button"
                onClick={resetFilters}
                className="text-accent hover:text-accent-hover font-medium cursor-pointer whitespace-nowrap"
              >
                {lang === 'ur' ? 'ری سیٹ' : 'Reset'}
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Directory Grid */}
      {loading && centers.length === 0 ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <div key={i} className="h-44 rounded-xl border border-line skeleton-shimmer" />
          ))}
        </div>
      ) : centers.length === 0 ? (
        <div className="py-16 text-center space-y-3 rounded-xl border border-line bg-panel">
          <p className="text-sm text-muted">
            {lang === 'ur' ? 'اس فلٹر کے لیے کوئی سینٹر نہیں ملا۔' : 'No matching centers found for this filter.'}
          </p>
          {hasFilters && (
            <button
              type="button"
              onClick={resetFilters}
              className="px-4 py-2 rounded-lg border border-line bg-canvas hover:bg-subtle text-xs font-medium text-ink cursor-pointer"
            >
              {lang === 'ur' ? 'تمام سینٹرز دکھائیں' : 'Show all centers'}
            </button>
          )}
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {centers.map((c) => {
            const Icon = c.category === 'hospital' ? Hospital : c.category === 'rescue' || c.category === 'welfare' ? Ambulance : Building2;
            const mapsUrl =
              typeof c.lat === 'number' && typeof c.lng === 'number'
                ? `https://www.google.com/maps/search/?api=1&query=${c.lat},${c.lng}`
                : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${c.name} ${c.city} Pakistan`)}`;
            const isCopied = copiedId === c.id;
            return (
              <div
                key={c.id}
                className="rounded-xl border border-line bg-panel p-4 flex flex-col justify-between gap-3 interactive-tile"
              >
                <div className="space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="h-9 w-9 rounded-lg bg-accent-soft text-accent flex items-center justify-center shrink-0">
                      <Icon className="h-4.5 w-4.5" />
                    </div>
                    <div className="flex items-center gap-2 text-xs text-muted">
                      {c.verified && (
                        <span className="inline-flex items-center gap-1 text-[11px] font-medium text-accent">
                          <ShieldCheck className="h-3.5 w-3.5" />
                          <span>{lang === 'ur' ? 'تصدیق شدہ' : 'Verified'}</span>
                        </span>
                      )}
                      {isAdminOrSup && c.source === 'custom' && (
                        <button
                          type="button"
                          onClick={() => void handleDelete(c.id)}
                          className="p-1 text-muted hover:text-coral-crit cursor-pointer"
                          title="Delete custom center"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                  <div>
                    <h3 className="text-sm font-bold text-ink leading-snug">
                      {lang === 'ur' ? c.nameUr || c.name : c.name}
                    </h3>
                    <p className="text-xs text-muted mt-0.5 flex flex-wrap items-center gap-1.5">
                      <span className="font-medium text-ink/80">{CATEGORY_LABELS[c.category]}</span>
                      <span aria-hidden="true">·</span>
                      <span>{c.city}</span>
                      <span aria-hidden="true">·</span>
                      <span>{c.hours}</span>
                    </p>
                  </div>
                  {c.address && <p className="text-[11px] text-muted leading-relaxed">{c.address}</p>}
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-line">
                  <a
                    href={`tel:${c.phone.replace(/[^\d+]/g, '')}`}
                    className="btn-primary-polish flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg bg-accent hover:bg-accent-hover text-white py-1.5 px-2.5 text-xs font-semibold whitespace-nowrap"
                  >
                    <Phone className="h-3.5 w-3.5" />
                    <span className="font-mono tabular-nums">{c.phone}</span>
                  </a>
                  <button
                    type="button"
                    onClick={() => void copyPhone(c.id, c.phone)}
                    className="inline-flex items-center justify-center rounded-lg border border-line bg-canvas hover:bg-subtle px-2 py-1.5 text-xs font-medium text-ink cursor-pointer"
                    title={lang === 'ur' ? 'نمبر کاپی کریں' : 'Copy number'}
                  >
                    {isCopied ? (lang === 'ur' ? 'کاپی ✓' : 'Copied') : (lang === 'ur' ? 'کاپی' : 'Copy')}
                  </button>
                  {c.whatsapp && (
                    <a
                      href={`https://wa.me/${c.whatsapp.replace(/[^\d]/g, '')}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center justify-center rounded-lg border border-line bg-canvas hover:bg-subtle p-1.5 text-accent"
                      title="WhatsApp"
                    >
                      <MessageCircle className="h-4 w-4" />
                    </a>
                  )}
                  <a
                    href={mapsUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center justify-center gap-1 rounded-lg border border-line bg-canvas hover:bg-subtle px-2.5 py-1.5 text-xs font-medium text-ink whitespace-nowrap"
                  >
                    <MapPin className="h-3.5 w-3.5 text-muted" />
                    <span>Map</span>
                  </a>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Add Local Center Modal */}
      {addOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setAddOpen(false)}
        >
          <div
            className="w-full max-w-md rounded-xl border border-line bg-panel p-6 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h2 className="font-display text-base font-bold text-ink">Add Local Emergency Center</h2>
              <button type="button" onClick={() => setAddOpen(false)} className="p-1 text-muted hover:text-ink cursor-pointer">
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleAddCenter} className="space-y-3">
              <input
                required
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="Center or hospital name"
                className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none"
              />
              <div className="grid grid-cols-2 gap-3">
                <input
                  required
                  value={newCity}
                  onChange={(e) => setNewCity(e.target.value)}
                  placeholder="City (e.g. Multan)"
                  className="rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none"
                />
                <select
                  value={newCat}
                  onChange={(e) => setNewCat(e.target.value as CenterItem['category'])}
                  className="rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none"
                >
                  {Object.entries(CATEGORY_LABELS).map(([k, label]) => (
                    <option key={k} value={k}>
                      {label}
                    </option>
                  ))}
                </select>
              </div>
              <input
                required
                value={newPhone}
                onChange={(e) => setNewPhone(e.target.value)}
                placeholder="Phone / Helpline"
                className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none"
              />
              <input
                value={newAddress}
                onChange={(e) => setNewAddress(e.target.value)}
                placeholder="Address or landmark (optional)"
                className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none"
              />
              <button
                type="submit"
                disabled={saving}
                className="w-full rounded-lg bg-accent hover:bg-accent-hover disabled:opacity-60 py-2.5 text-xs font-semibold text-white cursor-pointer"
              >
                {saving ? 'Saving...' : 'Save to Directory'}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
