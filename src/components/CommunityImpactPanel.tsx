import { useCallback, useEffect, useState } from 'react';
import {
  BellRing,
  CheckCircle2,
  HandHeart,
  Loader2,
  ShieldCheck,
  Users,
} from 'lucide-react';
import type { Language } from '../i18n';
import { apiFetch, ApiError } from '../lib/api';

interface ImpactStats {
  activeCases: number;
  resolvedCases: number;
  totalReports: number;
  totalSightings: number;
  verifiedPartners: number;
  verifiedVolunteers: number;
  alertSubscribers: number;
  avgTriageHours: number;
}

const CITIES = ['Lahore', 'Karachi', 'Islamabad', 'Rawalpindi', 'Faisalabad', 'Multan', 'Peshawar', 'Quetta', 'Sialkot', 'Gujranwala'];

export function CommunityImpactPanel({
  lang = 'en',
  onNotify,
}: {
  lang?: Language;
  onNotify: (title: string, detail?: string, tone?: 'info' | 'success' | 'warning') => void;
}) {
  const [stats, setStats] = useState<ImpactStats | null>(null);
  const [loading, setLoading] = useState(false);

  // Volunteer signup state
  const [vName, setVName] = useState('');
  const [vCity, setVCity] = useState('Lahore');
  const [vArea, setVArea] = useState('');
  const [vPhone, setVPhone] = useState('');
  const [vSkills, setVSkills] = useState('');
  const [vAvail, setVAvail] = useState('weekends');
  const [vBusy, setVBusy] = useState(false);
  const [vDone, setVDone] = useState(false);

  // City alert subscription state
  const [aChannel, setAChannel] = useState<'whatsapp' | 'sms' | 'email' | 'push'>('whatsapp');
  const [aContact, setAContact] = useState('');
  const [aCity, setACity] = useState('Lahore');
  const [aConsent, setAConsent] = useState(true);
  const [aBusy, setABusy] = useState(false);
  const [aDone, setADone] = useState(false);

  const loadStats = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiFetch<ImpactStats>('/public/impact-stats');
      setStats(data);
    } catch {
      // keep silent
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadStats();
  }, [loadStats]);

  const submitVolunteer = async (e: React.FormEvent) => {
    e.preventDefault();
    setVBusy(true);
    try {
      await apiFetch('/public/volunteers/register', {
        method: 'POST',
        body: {
          fullName: vName.trim(),
          city: vCity,
          area: vArea.trim(),
          phone: vPhone.trim(),
          skills: vSkills.trim(),
          availability: vAvail,
        },
      });
      setVDone(true);
      setVName('');
      setVArea('');
      setVPhone('');
      setVSkills('');
      onNotify(
        lang === 'ur' ? 'رضاکار درخواست موصول ہو گئی' : 'Volunteer application received',
        lang === 'ur' ? 'سپروائزر تصدیق کے بعد رابطہ کریں گے۔' : 'A supervisor will verify your details before assigning field zones.',
        'success',
      );
      void loadStats();
    } catch (err) {
      onNotify('Registration failed', err instanceof ApiError ? err.message : 'Check your details and try again.', 'warning');
    } finally {
      setVBusy(false);
    }
  };

  const submitSubscription = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!aConsent) return;
    setABusy(true);
    try {
      await apiFetch('/public/alerts/subscribe', {
        method: 'POST',
        body: {
          contactChannel: aChannel,
          contactValue: aContact.trim(),
          city: aCity,
          consentGiven: true,
        },
      });
      setADone(true);
      setAContact('');
      onNotify(
        lang === 'ur' ? 'سٹی الرٹ سبسکرپشن محفوظ ہو گئی' : 'City alert subscribed',
        lang === 'ur' ? `${aCity} کے الرٹس کے لیے درج کر لیا گیا ہے۔` : `Registered for ${aCity} missing-person alerts.`,
        'success',
      );
      void loadStats();
    } catch (err) {
      onNotify('Subscription failed', err instanceof ApiError ? err.message : 'Enter a valid phone or email.', 'warning');
    } finally {
      setABusy(false);
    }
  };

  const kpis = [
    { label: lang === 'ur' ? 'بحفاظت واپسی / مکمل کیسز' : 'Safe returns / Resolved', value: stats?.resolvedCases ?? 0, tone: 'text-emerald-600 dark:text-emerald-400' },
    { label: lang === 'ur' ? 'فعال کیسز' : 'Active cases', value: stats?.activeCases ?? 0, tone: 'text-accent' },
    { label: lang === 'ur' ? 'موصول رپورٹس' : 'Reports received', value: stats?.totalReports ?? 0, tone: 'text-ink' },
    { label: lang === 'ur' ? 'پبلک اطلاعات' : 'Sightings logged', value: stats?.totalSightings ?? 0, tone: 'text-ink' },
    { label: lang === 'ur' ? 'تصدیق شدہ ادارے' : 'Verified partner orgs', value: stats?.verifiedPartners ?? 0, tone: 'text-accent' },
    { label: lang === 'ur' ? 'تصدیق شدہ رضاکار' : 'Verified volunteers', value: stats?.verifiedVolunteers ?? 0, tone: 'text-ink' },
    { label: lang === 'ur' ? 'شہر الرٹ سبسکرائبرز' : 'City alert subscribers', value: stats?.alertSubscribers ?? 0, tone: 'text-ink' },
    { label: lang === 'ur' ? 'اوسط رسپانس وقت (گھنٹے)' : 'Avg triage time (hrs)', value: stats?.avgTriageHours ?? 0, tone: 'text-amber-warn' },
  ];

  return (
    <div className="space-y-8 animate-panel">
      {/* Transparency & Impact Metrics */}
      <section className="rounded-2xl border border-line bg-panel overflow-hidden">
        <div className="px-6 py-5 border-b border-line flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-accent flex items-center gap-1.5">
              <ShieldCheck className="h-3.5 w-3.5" />
              <span>{lang === 'ur' ? 'شفافیت اور اعتماد' : 'Public Transparency & Impact'}</span>
            </p>
            <h2 className="font-display text-xl sm:text-2xl font-bold text-ink mt-1">
              {lang === 'ur' ? 'لائیو پلیٹ فارم کارکردگی اور کمیونٹی نیٹ ورک' : 'Live Coordination Metrics & Trust Summary'}
            </h2>
            <p className="text-xs text-muted mt-1">
              {lang === 'ur'
                ? 'تمام اعداد و شمار بغیر کسی ذاتی معلومات یا نام کے براہِ راست محفوظ ڈیٹا بیس سے دکھائے جا رہے ہیں۔'
                : 'Aggregated operational totals only — zero names, phone numbers, or private case details are ever exposed.'}
            </p>
          </div>
          {loading && <Loader2 className="h-4 w-4 animate-spin text-muted" />}
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-px bg-line">
          {kpis.map((item) => (
            <div key={item.label} className="bg-panel p-5 space-y-1">
              <div className="text-[11px] text-muted">{item.label}</div>
              <div className={`font-display text-2xl sm:text-3xl font-extrabold font-mono tabular-nums ${item.tone}`}>
                {item.value}
              </div>
            </div>
          ))}
        </div>
      </section>

      <div className="grid gap-6 lg:grid-cols-2">
        {/* Volunteer Network Signup */}
        <section className="rounded-2xl border border-line bg-panel p-6 space-y-4">
          <div className="flex items-start gap-3">
            <div className="h-10 w-10 rounded-xl bg-accent-soft text-accent flex items-center justify-center shrink-0">
              <HandHeart className="h-5 w-5" />
            </div>
            <div>
              <h3 className="font-display text-lg font-bold text-ink">
                {lang === 'ur' ? 'کمیونٹی رضاکار بنیں' : 'Join the Local Volunteer Network'}
              </h3>
              <p className="text-xs text-muted mt-0.5 leading-relaxed">
                {lang === 'ur'
                  ? 'اپنے شہر میں تصدیق کے بعد محفوظ تلاش، اسپتال چیک اور آگاہی مہم میں مدد کریں۔'
                  : 'Register to assist verified responders with area sweeps, poster outreach, and shelter checks after supervisor review.'}
              </p>
            </div>
          </div>

          {vDone && (
            <div className="rounded-lg border border-accent/40 bg-accent-soft/40 p-3 text-xs text-ink flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 text-accent shrink-0" />
              <span>
                {lang === 'ur'
                  ? 'شکریہ! آپ کی رضاکار درخواست تصدیق کے لیے موصول ہو گئی ہے۔'
                  : 'Thank you! Your application is queued for supervisor verification.'}
              </span>
            </div>
          )}

          <form onSubmit={submitVolunteer} className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block space-y-1">
                <span className="text-xs font-medium text-ink">Full name *</span>
                <input required value={vName} onChange={(e) => setVName(e.target.value)} className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none" />
              </label>
              <label className="block space-y-1">
                <span className="text-xs font-medium text-ink">Phone / WhatsApp *</span>
                <input required value={vPhone} onChange={(e) => setVPhone(e.target.value)} placeholder="03XX-XXXXXXX" className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none" />
              </label>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block space-y-1">
                <span className="text-xs font-medium text-ink">City *</span>
                <select value={vCity} onChange={(e) => setVCity(e.target.value)} className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none">
                  {CITIES.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
              </label>
              <label className="block space-y-1">
                <span className="text-xs font-medium text-ink">Neighborhood / Area</span>
                <input value={vArea} onChange={(e) => setVArea(e.target.value)} placeholder="e.g. Gulberg, Clifton" className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none" />
              </label>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block space-y-1">
                <span className="text-xs font-medium text-ink">Skills / How you can help</span>
                <input value={vSkills} onChange={(e) => setVSkills(e.target.value)} placeholder="e.g. First aid, local driver, outreach" className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none" />
              </label>
              <label className="block space-y-1">
                <span className="text-xs font-medium text-ink">Availability</span>
                <select value={vAvail} onChange={(e) => setVAvail(e.target.value)} className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none">
                  <option value="flexible">Flexible / Urgent calls</option>
                  <option value="weekdays">Weekdays</option>
                  <option value="weekends">Weekends</option>
                </select>
              </label>
            </div>
            <button
              type="submit"
              disabled={vBusy}
              className="inline-flex items-center gap-1.5 rounded-lg bg-accent hover:bg-accent-hover disabled:opacity-60 px-4 py-2.5 text-xs font-semibold text-white cursor-pointer"
            >
              {vBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Users className="h-3.5 w-3.5" />}
              <span>{lang === 'ur' ? 'رضاکار درخواست جمع کریں' : 'Submit Volunteer Application'}</span>
            </button>
          </form>
        </section>

        {/* City Alert Subscriptions */}
        <section className="rounded-2xl border border-line bg-panel p-6 space-y-4">
          <div className="flex items-start gap-3">
            <div className="h-10 w-10 rounded-xl bg-accent-soft text-accent flex items-center justify-center shrink-0">
              <BellRing className="h-5 w-5" />
            </div>
            <div>
              <h3 className="font-display text-lg font-bold text-ink">
                {lang === 'ur' ? 'اپنے شہر کے الرٹس حاصل کریں' : 'Subscribe to City-Wise Emergency Alerts'}
              </h3>
              <p className="text-xs text-muted mt-0.5 leading-relaxed">
                {lang === 'ur'
                  ? 'جب آپ کے شہر میں تصدیق شدہ گمشدہ فرد کا الرٹ جاری ہو تو اطلاع پانے کے لیے رجسٹر کریں۔ (آٹو SMS/WhatsApp ڈلیوری ایکسٹرنل گیٹ وے کنکشن کے بعد فعال ہوتی ہے)'
                  : 'Opt in to receive verified alerts for your city. Automated SMS/WhatsApp broadcasts dispatch once external messaging gateways are connected by the operator.'}
              </p>
            </div>
          </div>

          {aDone && (
            <div className="rounded-lg border border-accent/40 bg-accent-soft/40 p-3 text-xs text-ink flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 text-accent shrink-0" />
              <span>
                {lang === 'ur'
                  ? 'آپ کی الرٹ سبسکرپشن محفوظ ہو گئی ہے۔'
                  : 'Alert subscription saved privately. Contact details are never shown publicly.'}
              </span>
            </div>
          )}

          <form onSubmit={submitSubscription} className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block space-y-1">
                <span className="text-xs font-medium text-ink">City *</span>
                <select value={aCity} onChange={(e) => setACity(e.target.value)} className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none">
                  {CITIES.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
              </label>
              <label className="block space-y-1">
                <span className="text-xs font-medium text-ink">Alert channel *</span>
                <select
                  value={aChannel}
                  onChange={(e) => setAChannel(e.target.value as 'whatsapp' | 'sms' | 'email' | 'push')}
                  className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none"
                >
                  <option value="whatsapp">WhatsApp</option>
                  <option value="sms">SMS</option>
                  <option value="email">Email</option>
                  <option value="push">Web Push</option>
                </select>
              </label>
            </div>
            <label className="block space-y-1">
              <span className="text-xs font-medium text-ink">
                {aChannel === 'email' ? 'Email address *' : 'Phone number or device contact *'}
              </span>
              <input
                required
                value={aContact}
                onChange={(e) => setAContact(e.target.value)}
                placeholder={aChannel === 'email' ? 'name@example.com' : '03XX-XXXXXXX'}
                className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none"
              />
            </label>
            <label className="flex items-start gap-2 text-xs text-muted cursor-pointer">
              <input
                type="checkbox"
                checked={aConsent}
                onChange={(e) => setAConsent(e.target.checked)}
                className="mt-0.5 accent-[#1D6E68]"
              />
              <span>
                {lang === 'ur'
                  ? 'میں صرف تصدیق شدہ گمشدہ افراد کے سٹی الرٹس حاصل کرنے کی اجازت دیتا/دیتی ہوں۔'
                  : 'I consent to receive verified missing-person alerts only for my selected city.'}
              </span>
            </label>
            <button
              type="submit"
              disabled={aBusy || !aConsent}
              className="inline-flex items-center gap-1.5 rounded-lg bg-navy hover:opacity-95 disabled:opacity-60 px-4 py-2.5 text-xs font-semibold text-white cursor-pointer"
            >
              {aBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <BellRing className="h-3.5 w-3.5" />}
              <span>{lang === 'ur' ? 'الرٹ سبسکرائب کریں' : 'Subscribe to City Alerts'}</span>
            </button>
          </form>
        </section>
      </div>
    </div>
  );
}
