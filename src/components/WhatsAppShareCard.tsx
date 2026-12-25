import { useMemo, useState } from 'react';
import { Check, Copy, ImagePlus, MessageCircle, ShieldCheck } from 'lucide-react';
import type { Language } from '../i18n';
import { getCategoryMeta, type CaseCategory, type CategoryDetails } from '../lib/categories';

export interface WhatsAppAlertPayload {
  reference: string;
  reportType?: 'missing' | 'found';
  category?: CaseCategory;
  personLabel?: string;
  approximateAge?: string;
  generalArea?: string;
  lastKnownAt?: string;
  categoryDetails?: CategoryDetails;
  isProtectedMinor?: boolean;
}

interface WhatsAppShareCardProps {
  alert: WhatsAppAlertPayload;
  lang: Language;
  compact?: boolean;
  onGeneratePoster?: () => void;
}

function buildPublicSafeDetailsLine(details: CategoryDetails | undefined): string[] {
  if (!details) return [];
  const lines: string[] = [];
  if (details.clothingLastWorn?.trim()) lines.push(`Clothing: ${details.clothingLastWorn.trim()}`);
  if (details.identifyingMark?.trim()) lines.push(`Marks: ${details.identifyingMark.trim()}`);
  if (details.gender?.trim()) lines.push(`Gender: ${details.gender.trim()}`);
  if (details.heightBuild?.trim()) lines.push(`Build: ${details.heightBuild.trim()}`);
  if (details.makeModel?.trim() || details.vehicleType?.trim()) {
    lines.push(
      `Vehicle: ${[details.color, details.makeModel || details.vehicleType].filter(Boolean).join(' ').trim()}`,
    );
  }
  if (details.plateNumber?.trim()) {
    const plate = details.plateNumber.trim();
    const safePlate = plate.length > 4 ? `•••${plate.slice(-4)}` : plate;
    lines.push(`Plate (masked): ${safePlate}`);
  }
  if (details.brandModel?.trim() || details.itemType?.trim()) {
    lines.push(
      `Item: ${[details.color, details.brandModel || details.itemType].filter(Boolean).join(' ').trim()}`,
    );
  }
  return lines;
}

export function buildWhatsAppAlertText(alert: WhatsAppAlertPayload, messageLang: Language): string {
  const isFound = alert.reportType === 'found';
  const catMeta = getCategoryMeta(alert.category || 'missing_person');
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const trackingUrl = `${origin}/status?ref=${encodeURIComponent(alert.reference)}`;
  const safeLabel = alert.isProtectedMinor
    ? messageLang === 'ur'
      ? 'کم عمر بچہ (حفاظت کی خاطر تفصیلات محدود)'
      : 'Protected minor case (details minimized)'
    : alert.personLabel?.trim() || (messageLang === 'ur' ? 'نامعلوم / زیرِ تصدیق' : 'Unconfirmed');
  const area = alert.generalArea?.trim() || (messageLang === 'ur' ? 'علاقہ نامعلوم' : 'Area unreported');
  const age = alert.approximateAge?.trim();
  const detailLines = buildPublicSafeDetailsLine(alert.categoryDetails);

  if (messageLang === 'ur') {
    return [
      isFound ? '✅ *کھوج الرٹ — ملا ہوا (FOUND)*' : '🚨 *کھوج الرٹ — گمشدہ (MISSING)*',
      `قسم: ${catMeta.labelUr}`,
      `تفصیل: ${safeLabel}`,
      age && age !== 'Unknown' ? `عمر / سال: ${age}` : null,
      `علاقہ: ${area}`,
      alert.lastKnownAt?.trim() ? `آخری بار دیکھا گیا: ${alert.lastKnownAt.trim()}` : null,
      detailLines.length > 0 ? detailLines.join(' · ') : null,
      '',
      `ریفرنس کوڈ: ${alert.reference}`,
      `محفوظ اطلاع یا ٹریکنگ: ${trackingUrl}`,
      'ہنگامی مدد: پولیس 15 · ریسکیو 1122 · ایدھی 115 · زینب الرٹ 1099',
      '(حفاظت کی خاطر ذاتی نمبر اور خفیہ ٹوکن شامل نہیں کیا گیا)',
    ]
      .filter((line): line is string => line !== null)
      .join('\n');
  }

  return [
    isFound ? '✅ *KHOJ ALERT — FOUND*' : '🚨 *KHOJ ALERT — MISSING*',
    `Category: ${catMeta.labelEn}`,
    `Subject: ${safeLabel}`,
    age && age !== 'Unknown' ? `Age / Year: ${age}` : null,
    `General area: ${area}`,
    alert.lastKnownAt?.trim() ? `Last seen: ${alert.lastKnownAt.trim()}` : null,
    detailLines.length > 0 ? detailLines.join(' · ') : null,
    '',
    `Reference: ${alert.reference}`,
    `Safe link / report tip: ${trackingUrl}`,
    'Helplines: Police 15 · Rescue 1122 · Edhi 115 · Zainab Alert 1099',
    '(Private phone numbers and verification tokens are excluded for safety)',
  ]
    .filter((line): line is string => line !== null)
    .join('\n');
}

export function WhatsAppShareCard({
  alert,
  lang,
  compact = false,
  onGeneratePoster,
}: WhatsAppShareCardProps) {
  const [msgLang, setMsgLang] = useState<Language>(lang);
  const [copied, setCopied] = useState(false);

  const message = useMemo(() => buildWhatsAppAlertText(alert, msgLang), [alert, msgLang]);
  const waHref = `https://wa.me/?text=${encodeURIComponent(message)}`;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(message);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <div className={`rounded-xl border border-line bg-canvas/55 ${compact ? 'p-3.5' : 'p-4'} space-y-3`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <MessageCircle className="h-4 w-4 text-accent shrink-0" />
          <span className="text-xs font-semibold text-ink">
            {lang === 'ur' ? 'WhatsApp شیئر الرٹ کارڈ' : 'WhatsApp Share Alert Card'}
          </span>
        </div>
        <div className="inline-flex items-center rounded-md border border-line bg-panel p-0.5 text-[11px]">
          <button
            type="button"
            onClick={() => setMsgLang('en')}
            className={`px-2 py-0.5 rounded font-medium cursor-pointer transition-colors ${
              msgLang === 'en' ? 'bg-accent text-white' : 'text-muted hover:text-ink'
            }`}
          >
            EN
          </button>
          <button
            type="button"
            onClick={() => setMsgLang('ur')}
            className={`px-2 py-0.5 rounded font-medium cursor-pointer transition-colors ${
              msgLang === 'ur' ? 'bg-accent text-white' : 'text-muted hover:text-ink'
            }`}
          >
            اردو
          </button>
        </div>
      </div>

      <pre
        dir={msgLang === 'ur' ? 'rtl' : 'ltr'}
        className="whitespace-pre-wrap break-words font-sans text-[12px] leading-relaxed text-ink bg-panel border border-line rounded-lg p-3 max-h-44 overflow-y-auto"
      >
        {message}
      </pre>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <a
            href={waHref}
            target="_blank"
            rel="noopener noreferrer"
            className="btn-primary-polish inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-accent hover:bg-accent-hover text-white text-xs font-semibold whitespace-nowrap cursor-pointer"
          >
            <MessageCircle className="h-3.5 w-3.5" />
            <span>{lang === 'ur' ? 'WhatsApp پر شیئر کریں' : 'Share on WhatsApp'}</span>
          </a>
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-line bg-panel hover:bg-subtle text-xs font-medium text-ink whitespace-nowrap cursor-pointer"
          >
            {copied ? <Check className="h-3.5 w-3.5 text-accent" /> : <Copy className="h-3.5 w-3.5" />}
            <span>{copied ? (lang === 'ur' ? 'کاپی ہو گیا' : 'Copied') : lang === 'ur' ? 'میسج کاپی کریں' : 'Copy message'}</span>
          </button>
          {onGeneratePoster && (
            <button
              type="button"
              onClick={onGeneratePoster}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-line bg-panel hover:bg-subtle text-xs font-medium text-ink whitespace-nowrap cursor-pointer"
            >
              <ImagePlus className="h-3.5 w-3.5 text-accent" />
              <span>{lang === 'ur' ? 'پوسٹر' : 'Poster'}</span>
            </button>
          )}
        </div>
        <span className="inline-flex items-center gap-1 text-[11px] text-muted">
          <ShieldCheck className="h-3.5 w-3.5 text-accent shrink-0" />
          <span>{lang === 'ur' ? 'پرائیویٹ ڈیٹا محفوظ' : 'Public-safe only'}</span>
        </span>
      </div>
    </div>
  );
}
