import { ArrowUpRight, Globe, MessageCircle, Share2 } from 'lucide-react';
import type { Language } from '../i18n';
import { KHOJ_OFFICIAL_CHANNELS } from '../lib/socialChannels';

interface SocialChannelsBarProps {
  lang: Language;
  compact?: boolean;
}

export function SocialChannelsBar({ lang, compact = false }: SocialChannelsBarProps) {
  return (
    <section
      aria-label={lang === 'ur' ? 'کھوج کے سرکاری سوشل چینلز' : 'Official KHOJ social channels'}
      className={`rounded-xl border border-line bg-panel ${compact ? 'p-4' : 'p-5 sm:p-6'} space-y-3.5`}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="space-y-0.5">
          <h3 className="text-sm font-semibold text-ink">
            {lang === 'ur' ? 'سرکاری عوامی آگاہی چینلز' : 'Official Public Awareness Channels'}
          </h3>
          <p className="text-xs text-muted leading-relaxed max-w-2xl">
            {lang === 'ur'
              ? 'صرف تصدیق شدہ اور منظور شدہ الرٹس یہاں شائع کیے جاتے ہیں۔ ذاتی نمبر اور حساس معلومات کبھی شائع نہیں کی جاتیں۔'
              : 'Only consent-verified, human-approved alerts are shared on these channels. Private phone numbers and sensitive details are excluded.'}
          </p>
        </div>
        <span className="text-[11px] text-muted whitespace-nowrap">
          {lang === 'ur' ? 'سرکاری لنکس' : 'Verified links'}
        </span>
      </div>

      <div className={`grid gap-3 ${compact ? 'sm:grid-cols-3' : 'md:grid-cols-3'}`}>
        {KHOJ_OFFICIAL_CHANNELS.map((ch) => {
          const Icon =
            ch.id === 'whatsapp_channel' ? MessageCircle : ch.id === 'instagram' ? Share2 : Globe;
          return (
            <a
              key={ch.id}
              href={ch.url}
              target="_blank"
              rel="noopener noreferrer"
              className="group rounded-lg border border-line bg-canvas hover:border-accent/50 hover:bg-accent-soft/25 p-3.5 flex items-center justify-between gap-3 transition-colors"
            >
              <div className="flex items-center gap-3 min-w-0">
                <span className="h-9 w-9 rounded-lg bg-accent-soft text-accent flex items-center justify-center shrink-0">
                  <Icon className="h-4 w-4" aria-hidden="true" />
                </span>
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-ink truncate">
                    {lang === 'ur' ? ch.labelUr : ch.label}
                  </div>
                  <div className="text-[11px] text-muted truncate">{ch.handle}</div>
                </div>
              </div>
              <ArrowUpRight
                className="h-4 w-4 text-muted group-hover:text-accent shrink-0 transition-colors"
                aria-hidden="true"
              />
            </a>
          );
        })}
      </div>
    </section>
  );
}
