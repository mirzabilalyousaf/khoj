import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { Download, QrCode } from 'lucide-react';
import type { Language } from '../i18n';

interface QrCodeCardProps {
  reference: string;
  lang?: Language;
  compact?: boolean;
  label?: string;
}

export function QrCodeCard({ reference, lang = 'en', compact = false, label }: QrCodeCardProps) {
  const [dataUrl, setDataUrl] = useState<string>('');
  const lookupUrl = `${window.location.origin}/?ref=${encodeURIComponent(reference)}`;

  useEffect(() => {
    let active = true;
    QRCode.toDataURL(lookupUrl, {
      width: compact ? 148 : 220,
      margin: 1,
      errorCorrectionLevel: 'M',
      color: {
        dark: '#163236',
        light: '#FFFFFF',
      },
    })
      .then((url) => {
        if (active) setDataUrl(url);
      })
      .catch(() => {
        if (active) setDataUrl('');
      });
    return () => {
      active = false;
    };
  }, [lookupUrl, compact]);

  const downloadQr = () => {
    if (!dataUrl) return;
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = `${reference}_QR.png`;
    a.click();
  };

  return (
    <div
      className={`rounded-xl border border-line bg-panel ${compact ? 'p-3 flex items-center gap-3' : 'p-4 flex flex-col sm:flex-row items-center gap-4'}`}
    >
      <div className="rounded-lg border border-line bg-white p-1.5 shrink-0">
        {dataUrl ? (
          <img
            src={dataUrl}
            alt={`QR code for ${reference}`}
            className={compact ? 'h-20 w-20 block' : 'h-28 w-28 block'}
          />
        ) : (
          <div className={`${compact ? 'h-20 w-20' : 'h-28 w-28'} flex items-center justify-center bg-subtle/60 rounded`}>
            <QrCode className="h-6 w-6 text-muted" />
          </div>
        )}
      </div>
      <div className="min-w-0 space-y-1.5 text-center sm:text-start">
        <div className="text-xs font-semibold text-ink">
          {label || (lang === 'ur' ? 'QR کیس ٹریکنگ کارڈ' : 'QR Case Tracking Card')}
        </div>
        <p className="text-[11px] text-muted leading-relaxed">
          {lang === 'ur'
            ? 'اسکین کرتے ہی کیس کی صورتحال کا صفحہ ریفرنس نمبر کے ساتھ کھل جائے گا۔ (ٹوکن محفوظ رہتا ہے اور QR میں شامل نہیں ہوتا)'
            : 'Scanning opens the Status Lookup page pre-filled with this reference ID. Your private token is never embedded in the QR.'}
        </p>
        <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2 pt-0.5">
          <code className="font-mono text-[11px] font-semibold text-accent bg-accent-soft/60 px-2 py-0.5 rounded">
            {reference}
          </code>
          {dataUrl && (
            <button
              type="button"
              onClick={downloadQr}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-ink border border-line bg-canvas hover:bg-subtle px-2 py-0.5 rounded cursor-pointer"
            >
              <Download className="h-3 w-3" />
              <span>{lang === 'ur' ? 'QR محفوظ کریں' : 'Save QR'}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
