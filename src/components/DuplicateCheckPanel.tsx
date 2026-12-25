import { useState } from 'react';
import { AlertTriangle, CheckCircle2, ImagePlus, Loader2, SearchCheck, Sparkles, X } from 'lucide-react';
import { apiFetch, ApiError } from '../lib/api';
import { preparePhotoForSearch } from '../lib/imageUtils';

interface MatchItem {
  id: string;
  reference: string;
  personName: string | null;
  approximateAge: string | null;
  locationText: string | null;
  status: string;
  score: number;
  confidence: 'high' | 'moderate' | 'low';
  reasons: string[];
  createdAt: string;
}

interface DuplicateResponse {
  caseMatches: MatchItem[];
  reportMatches: MatchItem[];
  totalMatches: number;
  aiPhotoAnalysis?: {
    used: boolean;
    model?: string;
    summary?: string;
    estimatedAgeBand?: string | null;
    clothingColors?: string[];
    observableTraits?: string[];
    caveat?: string;
  };
}

export function DuplicateCheckModal({
  open,
  onClose,
  initial,
  excludeId,
  onOpenCase,
  onNotify,
}: {
  open: boolean;
  onClose: () => void;
  initial: {
    personName?: string;
    approximateAge?: string;
    locationText?: string;
    description?: string;
  };
  excludeId?: string;
  onOpenCase: (caseId: string) => void;
  onNotify: (title: string, detail?: string, tone?: 'info' | 'success' | 'warning') => void;
}) {
  const [personName, setPersonName] = useState(initial.personName || '');
  const [age, setAge] = useState(initial.approximateAge || '');
  const [locationText, setLocationText] = useState(initial.locationText || '');
  const [description, setDescription] = useState(initial.description || '');
  const [photoBase64, setPhotoBase64] = useState<string | null>(null);
  const [photoMime, setPhotoMime] = useState<'image/jpeg' | 'image/png' | 'image/webp' | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<DuplicateResponse | null>(null);

  if (!open) return null;

  const handlePhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      onNotify('Unsupported format', 'Upload a JPG, PNG, or WebP image for photo match scanning.', 'warning');
      return;
    }
    try {
      const prepared = await preparePhotoForSearch(file);
      setPhotoBase64(prepared.dataUrl);
      setPhotoMime(prepared.mimeType);
    } catch {
      onNotify('Could not read photo', 'Please try another image file.', 'warning');
    }
  };

  const runCheck = async () => {
    setBusy(true);
    try {
      const res = await apiFetch<DuplicateResponse>('/cases/check-duplicates', {
        method: 'POST',
        body: {
          personName: personName.trim() || undefined,
          approximateAge: age.trim() || undefined,
          locationText: locationText.trim() || undefined,
          description: description.trim() || undefined,
          excludeId,
          ...(photoBase64 && photoMime ? { imageBase64: photoBase64, imageMimeType: photoMime } : {}),
        },
      });
      setResult(res);
    } catch (err) {
      onNotify('Duplicate check failed', err instanceof ApiError ? err.message : 'Unable to check duplicates.', 'warning');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl rounded-2xl border border-line bg-panel shadow-2xl overflow-hidden my-auto max-h-[90vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-6 py-4 border-b border-line bg-subtle/40 flex items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-bold text-ink flex items-center gap-2">
              <SearchCheck className="h-4 w-4 text-accent" />
              <span>Duplicate Case &amp; Photo Match Checker</span>
            </h2>
            <p className="text-xs text-muted">
              Compares name similarity, age band, area, narrative keywords, and optional non-biometric photo attributes across all cases &amp; intake reports.
            </p>
          </div>
          <button type="button" onClick={onClose} className="p-1.5 text-muted hover:text-ink cursor-pointer">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-4">
          <div className="grid sm:grid-cols-3 gap-3">
            <input
              value={personName}
              onChange={(e) => setPersonName(e.target.value)}
              placeholder="Name (optional)"
              className="rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none"
            />
            <input
              value={age}
              onChange={(e) => setAge(e.target.value)}
              placeholder="Approx age"
              className="rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none"
            />
            <input
              value={locationText}
              onChange={(e) => setLocationText(e.target.value)}
              placeholder="Area / city"
              className="rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none"
            />
          </div>
          <textarea
            rows={2}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Clothing, landmarks, or circumstances..."
            className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none"
          />
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              {photoBase64 && (
                <img
                  src={photoBase64}
                  alt="Search thumbnail"
                  className="h-10 w-10 rounded-lg object-cover border border-line shrink-0"
                />
              )}
              <label className="inline-flex items-center gap-2 rounded-lg border border-dashed border-line hover:border-accent bg-canvas px-3 py-2 text-xs text-muted hover:text-ink cursor-pointer">
                <ImagePlus className="h-4 w-4 text-accent" />
                <span>{photoBase64 ? 'Change photo' : 'Attach photo to match by visual cues'}</span>
                <input type="file" accept="image/jpeg,image/png,image/webp" onChange={handlePhoto} className="hidden" />
              </label>
              {photoBase64 && (
                <button
                  type="button"
                  onClick={() => {
                    setPhotoBase64(null);
                    setPhotoMime(null);
                  }}
                  className="p-1.5 rounded-md text-muted hover:text-ink cursor-pointer"
                  aria-label="Remove photo"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={() => void runCheck()}
              className="inline-flex items-center gap-2 rounded-lg bg-accent hover:bg-accent-hover disabled:opacity-60 px-4 py-2 text-xs font-semibold text-white cursor-pointer"
            >
              {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
              <span>{busy ? 'Scanning records...' : photoBase64 ? 'Scan photo & records' : 'Scan for duplicates'}</span>
            </button>
          </div>

          {result && (
            <div className="space-y-4 pt-3 border-t border-line">
              {result.aiPhotoAnalysis?.summary && (
                <div className="rounded-xl border border-accent/30 bg-accent-soft/40 p-3.5 space-y-1.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="font-semibold text-accent flex items-center gap-1.5">
                      <Sparkles className="h-3.5 w-3.5" />
                      <span>Photo Attribute Cues ({result.aiPhotoAnalysis.model})</span>
                    </div>
                    {result.aiPhotoAnalysis.estimatedAgeBand && (
                      <span className="font-mono text-[10.5px] px-2 py-0.5 rounded bg-panel border border-line text-ink">
                        Est. age: {result.aiPhotoAnalysis.estimatedAgeBand}
                      </span>
                    )}
                  </div>
                  <p className="text-ink leading-relaxed">{result.aiPhotoAnalysis.summary}</p>
                  {((result.aiPhotoAnalysis.clothingColors?.length ?? 0) > 0 ||
                    (result.aiPhotoAnalysis.observableTraits?.length ?? 0) > 0) && (
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {[...(result.aiPhotoAnalysis.clothingColors || []), ...(result.aiPhotoAnalysis.observableTraits || [])]
                        .slice(0, 10)
                        .map((tr) => (
                          <span key={tr} className="px-2 py-0.5 rounded bg-panel border border-line text-[11px] text-ink capitalize">
                            {tr}
                          </span>
                        ))}
                    </div>
                  )}
                  <p className="text-[10.5px] text-muted italic">{result.aiPhotoAnalysis.caveat}</p>
                </div>
              )}
              {!result.aiPhotoAnalysis?.used && result.aiPhotoAnalysis?.caveat && (
                <p className="text-[11px] text-muted italic">{result.aiPhotoAnalysis.caveat}</p>
              )}

              {result.totalMatches === 0 ? (
                <div className="rounded-xl border border-line bg-canvas p-5 text-center space-y-1">
                  <CheckCircle2 className="h-6 w-6 text-accent mx-auto" />
                  <div className="text-xs font-semibold text-ink">No duplicate candidates found</div>
                  <p className="text-[11px] text-muted">Safe to proceed as a distinct record.</p>
                </div>
              ) : (
                <div className="space-y-2.5">
                  <div className="text-xs font-semibold text-amber-warn flex items-center gap-1.5">
                    <AlertTriangle className="h-4 w-4" />
                    <span>{result.totalMatches} possible match(es) detected — verify manually</span>
                  </div>
                  {[...result.caseMatches.map((m) => ({ ...m, kind: 'case' as const })), ...result.reportMatches.map((m) => ({ ...m, kind: 'report' as const }))].map((m) => (
                    <div key={`${m.kind}-${m.id}`} className="rounded-lg border border-line bg-canvas p-3 flex items-start justify-between gap-3 text-xs">
                      <div className="min-w-0 space-y-1">
                        <div className="flex items-center gap-2">
                          <span className="font-mono font-bold text-ink">{m.reference}</span>
                          <span className="uppercase text-[10px] font-semibold px-1.5 py-0.5 rounded bg-subtle text-muted">
                            {m.kind}
                          </span>
                          <span
                            className={`text-[10px] font-mono font-bold px-1.5 py-0.5 rounded ${
                              m.confidence === 'high'
                                ? 'bg-coral-crit/15 text-coral-crit'
                                : m.confidence === 'moderate'
                                  ? 'bg-amber-warn/15 text-amber-warn'
                                  : 'bg-subtle text-muted'
                            }`}
                          >
                            {m.score}% match
                          </span>
                        </div>
                        <div className="text-ink font-medium">
                          {m.personName || 'Unnamed'} · Age {m.approximateAge || 'Unknown'} · {m.locationText || 'Unknown area'}
                        </div>
                        <div className="text-[11px] text-muted">{m.reasons.join(' · ')}</div>
                      </div>
                      {m.kind === 'case' && (
                        <button
                          type="button"
                          onClick={() => {
                            onOpenCase(m.id);
                            onClose();
                          }}
                          className="px-2.5 py-1.5 rounded-md border border-line bg-panel hover:bg-subtle text-[11px] font-semibold text-accent shrink-0 cursor-pointer"
                        >
                          Open case
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
