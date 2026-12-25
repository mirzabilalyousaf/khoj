import { useEffect, useState } from 'react';
import { Camera, CheckCircle2, Crosshair, ImagePlus, Loader2, Send, ShieldAlert, X } from 'lucide-react';
import type { Language } from '../i18n';
import { apiFetch, ApiError } from '../lib/api';
import { preparePhotoForSearch } from '../lib/imageUtils';
import { requestSafeGeolocation } from '../lib/geolocation';

export function QuickQrTipModal({
  caseRef,
  lang = 'en',
  onClose,
  onNotify,
}: {
  caseRef: string;
  lang?: Language;
  onClose: () => void;
  onNotify: (title: string, detail?: string, tone?: 'info' | 'success' | 'warning') => void;
}) {
  const [locationText, setLocationText] = useState('');
  const [description, setDescription] = useState('');
  const [coords, setCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [gpsBusy, setGpsBusy] = useState(false);
  const [photo, setPhoto] = useState<string | null>(null);
  const [photoMime, setPhotoMime] = useState<'image/jpeg' | 'image/png' | 'image/webp'>('image/jpeg');
  const [photoBusy, setPhotoBusy] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [receiptId, setReceiptId] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const attachGps = () => {
    setGpsBusy(true);
    requestSafeGeolocation(
      lang,
      ({ lat, lng }) => {
        setCoords({ lat, lng });
        if (!locationText.trim()) setLocationText(`Near ${lat}, ${lng}`);
        setGpsBusy(false);
        onNotify(lang === 'ur' ? 'GPS پن لگ گیا' : 'GPS pin attached', undefined, 'success');
      },
      (err) => {
        setGpsBusy(false);
        onNotify(err.title, err.detail, 'warning');
      },
    );
  };

  const pickPhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setPhotoBusy(true);
    try {
      const prepared = await preparePhotoForSearch(file);
      setPhoto(prepared.dataUrl);
      setPhotoMime(prepared.mimeType);
    } catch {
      onNotify('Could not read photo', 'Try another image.', 'warning');
    } finally {
      setPhotoBusy(false);
    }
  };

  const submitTip = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setErr(null);
    try {
      const res = await apiFetch<{ sightingId: string }>(
        `/public/cases/${encodeURIComponent(caseRef)}/sightings`,
        {
          method: 'POST',
          body: {
            locationText: locationText.trim(),
            description: description.trim(),
            ...(coords ? { latitude: coords.lat, longitude: coords.lng } : {}),
            ...(photo ? { photoBase64: photo, photoMimeType: photoMime } : {}),
          },
        },
      );
      setReceiptId(res.sightingId);
      onNotify(
        lang === 'ur' ? 'فوری اطلاع پہنچ گئی' : 'Quick tip submitted',
        `${caseRef} — Sent privately for human verification.`,
        'success',
      );
    } catch (error) {
      setErr(error instanceof ApiError ? error.message : 'Unable to send tip right now.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4" onClick={onClose}>
      <div
        className="w-full max-w-md rounded-2xl border border-line bg-panel shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="bg-[#163236] px-5 py-4 flex items-center justify-between text-white">
          <div>
            <div className="text-[10px] font-mono uppercase tracking-wider text-[#64C2BD]">
              Quick Anonymous QR Tip
            </div>
            <h2 className="font-display text-lg font-bold">{caseRef}</h2>
          </div>
          <button type="button" onClick={onClose} className="p-1.5 rounded-lg hover:bg-white/10 cursor-pointer" aria-label="Close">
            <X className="h-4 w-4" />
          </button>
        </div>

        {receiptId ? (
          <div className="p-6 text-center space-y-4">
            <CheckCircle2 className="h-12 w-12 text-accent mx-auto" />
            <div className="space-y-1">
              <h3 className="font-display text-xl font-bold text-ink">
                {lang === 'ur' ? 'شکریہ! آپ کی اطلاع محفوظ ہو گئی' : 'Thank you — tip received'}
              </h3>
              <p className="text-xs text-muted">
                {lang === 'ur'
                  ? 'ریسپانڈر ٹیم فوری طور پر اس اطلاع کی انسانی تصدیق کرے گی۔'
                  : 'Authorized responders will review this unverified sighting immediately.'}
              </p>
            </div>
            <div className="rounded-lg bg-subtle px-3 py-2 font-mono text-xs text-ink break-all">
              Receipt: {receiptId}
            </div>
            <div className="rounded-xl border border-line bg-canvas p-3.5 text-start space-y-2">
              <div className="text-[11px] font-bold uppercase tracking-wider text-accent">
                {lang === 'ur' ? 'اب آگے کیا ہوگا؟' : 'What happens next'}
              </div>
              <ol className="space-y-1.5 text-[11px] text-ink leading-relaxed list-decimal list-inside">
                <li>
                  {lang === 'ur'
                    ? 'مجاز ریسپانڈر اس اطلاع کی انسانی تصدیق کرے گا (تصدیق کے بغیر عوامی اعلان نہیں ہوتا)۔'
                    : 'An authorized responder reviews this tip (no public release without human review).'}
                </li>
                <li>
                  {lang === 'ur'
                    ? 'کیس ریفرنس کوڈ کے ذریعے منظور شدہ اپ ڈیٹس محفوظ طریقے سے دیکھی جا سکتی ہیں۔'
                    : 'Track approved updates safely using the case reference code.'}
                </li>
                <li>
                  {lang === 'ur'
                    ? 'فوری خطرے کی صورت میں سیدھی کال کریں: 15 / 1122 / 115 / 1099۔'
                    : 'For immediate danger, call 15 / 1122 / 115 / 1099 directly.'}
                </li>
              </ol>
              <p className="text-[10.5px] text-muted pt-1 border-t border-line/60">
                {lang === 'ur'
                  ? 'نوٹ: خودکار SMS یا WhatsApp تصدیقی پیغامات کے لیے بیرونی میسجنگ گیٹ وے درکار ہے۔'
                  : 'Note: Automated SMS/WhatsApp confirmations require an external messaging gateway.'}
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="w-full rounded-xl bg-accent hover:bg-accent-hover text-white py-3 text-sm font-bold cursor-pointer"
            >
              {lang === 'ur' ? 'بند کریں' : 'Done'}
            </button>
          </div>
        ) : (
          <form onSubmit={submitTip} className="p-5 space-y-4">
            <div className="rounded-lg border border-amber-warn/35 bg-subtle/60 p-2.5 flex items-start gap-2 text-[11px] text-ink">
              <ShieldAlert className="h-4 w-4 text-amber-warn shrink-0 mt-0.5" />
              <span>
                {lang === 'ur'
                  ? 'لاگ ان ضروری نہیں۔ ہنگامی صورتحال میں فوری پولیس 15 یا ریسکیو 1122 پر کال کریں۔'
                  : 'No account needed. For urgent danger, call Police 15 or Rescue 1122 directly.'}
              </span>
            </div>

            {err && (
              <div className="rounded-lg border border-coral-crit/40 bg-coral-crit/10 p-2.5 text-xs text-coral-crit">
                {err}
              </div>
            )}

            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-semibold text-ink">
                  {lang === 'ur' ? 'کہاں دیکھا؟ *' : 'Where did you see them? *'}
                </label>
                <button
                  type="button"
                  onClick={attachGps}
                  disabled={gpsBusy}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-accent hover:underline cursor-pointer"
                >
                  {gpsBusy ? <Loader2 className="h-3 w-3 animate-spin" /> : <Crosshair className="h-3 w-3" />}
                  <span>{coords ? 'GPS pinned ✓' : 'Use GPS'}</span>
                </button>
              </div>
              <input
                required
                minLength={2}
                value={locationText}
                onChange={(e) => setLocationText(e.target.value)}
                placeholder={lang === 'ur' ? 'بس اسٹاپ، مارکیٹ یا علاقہ...' : 'Bus stand, landmark, or area...'}
                className="w-full rounded-xl border border-line bg-canvas px-3.5 py-2.5 text-sm text-ink outline-none"
              />
            </div>

            <label className="block space-y-1">
              <span className="text-xs font-semibold text-ink">
                {lang === 'ur' ? 'مختصر تفصیل *' : 'Quick note (clothing, direction) *'}
              </span>
              <textarea
                required
                minLength={5}
                rows={3}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder={lang === 'ur' ? 'کپڑوں کا رنگ یا کس طرف جا رہے تھے...' : 'Clothing color, time seen, direction of travel...'}
                className="w-full rounded-xl border border-line bg-canvas px-3.5 py-2.5 text-sm text-ink outline-none"
              />
            </label>

            <div className="flex items-center gap-2">
              <label className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl bg-navy text-white py-2.5 text-xs font-bold cursor-pointer">
                <Camera className="h-4 w-4 text-[#7CE0DB]" />
                <span>{lang === 'ur' ? 'کیمرہ تصویر' : 'Camera Photo'}</span>
                <input type="file" accept="image/jpeg,image/png,image/webp" capture="environment" className="hidden" onChange={pickPhoto} />
              </label>
              <label className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl border border-line bg-canvas hover:bg-subtle text-ink py-2.5 text-xs font-bold cursor-pointer">
                {photoBusy ? <Loader2 className="h-4 w-4 animate-spin text-accent" /> : <ImagePlus className="h-4 w-4 text-accent" />}
                <span>{lang === 'ur' ? 'گیلری' : 'Gallery'}</span>
                <input type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={pickPhoto} />
              </label>
            </div>

            {photo && (
              <div className="flex items-center gap-3 rounded-lg border border-line bg-subtle/40 p-2">
                <img src={photo} alt="Tip preview" className="w-12 h-12 rounded-lg object-cover border border-line" />
                <span className="flex-1 text-xs font-medium text-accent">Photo attached</span>
                <button type="button" onClick={() => setPhoto(null)} className="text-xs text-muted hover:text-ink cursor-pointer">
                  Remove
                </button>
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-accent hover:bg-accent-hover disabled:opacity-60 text-white py-3 text-sm font-bold cursor-pointer"
            >
              {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
              <span>{lang === 'ur' ? 'اطلاع بھیجیں (15 سیکنڈ)' : 'Send Tip Privately'}</span>
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
