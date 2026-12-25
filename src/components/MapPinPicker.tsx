import { useState } from 'react';
import { Check, MapPin, X } from 'lucide-react';
import type { Language } from '../i18n';
import { EvidenceMap } from './EvidenceMap';
import { getCityCenter, type GeoCoords } from '../lib/geolocation';

interface MapPinPickerProps {
  open: boolean;
  lang: Language;
  initialCoords?: GeoCoords | null;
  cityHint?: string | null;
  onClose: () => void;
  onConfirm: (coords: GeoCoords) => void;
}

export function MapPinPicker({
  open,
  lang,
  initialCoords = null,
  cityHint,
  onClose,
  onConfirm,
}: MapPinPickerProps) {
  const [draft, setDraft] = useState<GeoCoords | null>(initialCoords);
  const center: [number, number] = initialCoords
    ? [initialCoords.lat, initialCoords.lng]
    : getCityCenter(cityHint);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 backdrop-blur-xs p-4"
      role="dialog"
      aria-modal="true"
      aria-label={lang === 'ur' ? 'نقشے پر مقام منتخب کریں' : 'Pin approximate location on map'}
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl rounded-xl border border-line bg-panel shadow-2xl overflow-hidden animate-panel"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3 border-b border-line flex items-center justify-between gap-2">
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-ink flex items-center gap-1.5">
              <MapPin className="h-4 w-4 text-accent shrink-0" />
              <span>{lang === 'ur' ? 'نقشے پر تقریباً مقام منتخب کریں' : 'Pin Approximate Location on Map'}</span>
            </h3>
            <p className="text-[11px] text-muted">
              {lang === 'ur'
                ? 'GPS کی ضرورت نہیں — نقشے پر کسی بھی جگہ کلک کریں۔ یہ پن صرف مجاز عملے کے لیے محفوظ ہوگا۔'
                : 'No GPS permission needed — click anywhere on the map. Coordinates are kept private for authorized responders.'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-muted hover:text-ink hover:bg-subtle cursor-pointer"
            aria-label="Close map picker"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-3 bg-canvas">
          <EvidenceMap
            center={center}
            evidence={[]}
            onSelect={() => {}}
            pickMode
            pickedCoords={draft}
            onPickCoords={(c) => setDraft(c)}
          />
        </div>

        <div className="px-4 py-3 border-t border-line flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-mono text-muted">
            {draft
              ? `${draft.lat.toFixed(4)}, ${draft.lng.toFixed(4)}`
              : lang === 'ur'
                ? 'پن لگانے کے لیے نقشے پر کلک کریں'
                : 'Click on the map to drop a pin'}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 text-xs font-medium rounded-lg border border-line text-ink hover:bg-subtle cursor-pointer"
            >
              {lang === 'ur' ? 'منسوخ کریں' : 'Cancel'}
            </button>
            <button
              type="button"
              disabled={!draft}
              onClick={() => {
                if (draft) {
                  onConfirm(draft);
                  onClose();
                }
              }}
              className="btn-primary-polish inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-accent hover:bg-accent-hover disabled:opacity-50 text-white cursor-pointer"
            >
              <Check className="h-3.5 w-3.5" />
              <span>{lang === 'ur' ? 'یہ مقام استعمال کریں' : 'Use this pin'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
