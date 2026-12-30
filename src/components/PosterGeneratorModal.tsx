import { useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import {
  Check,
  Copy,
  Download,
  Hash,
  ImagePlus,
  Loader2,
  MapPin,
  MessageCircle,
  Printer,
  Share2,
  ShieldAlert,
  Sparkles,
  X,
} from 'lucide-react';
import type { Language } from '../i18n';
import { apiFetch, getAuthToken } from '../lib/api';
import {
  getCategoryDetailRows,
  getCategoryMeta,
  normalizeCategory,
  type CaseCategory,
  type CategoryDetails,
} from '../lib/categories';

export interface PosterCaseData {
  reference: string;
  category?: CaseCategory | string | null;
  reportType?: 'missing' | 'found' | null;
  categoryDetails?: CategoryDetails | null;
  personName?: string | null;
  approximateAge?: string | null;
  lastKnownLocation?: string | null;
  lastKnownAt?: string | null;
  description?: string | null;
  initialPhotoUrl?: string | null;
  authPhotoCaseId?: string | null;
  hasSavedPhoto?: boolean;
}

interface PosterGeneratorModalProps {
  open: boolean;
  onClose: () => void;
  caseData: PosterCaseData;
  lang?: Language;
}

type PosterFormat = 'portrait_4_5' | 'instagram_post' | 'instagram_story';

interface SocialAlertResult {
  usedAi: boolean;
  model?: string;
  city: string;
  cityUr: string;
  platform: string;
  caption: string;
  hashtags: string[];
  suggestedTags: string[];
  safetyNote: string;
}

const CITY_MAP: Record<string, string> = {
  lahore: 'لاہور',
  karachi: 'کراچی',
  islamabad: 'اسلام آباد',
  rawalpindi: 'راولپنڈی',
  faisalabad: 'فیصل آباد',
  multan: 'ملتان',
  peshawar: 'پشاور',
  quetta: 'کوئٹہ',
  sialkot: 'سیالکوٹ',
  gujranwala: 'گوجرانوالہ',
  hyderabad: 'حیدرآباد',
  bahawalpur: 'بہاولپور',
  sargodha: 'سرگودھا',
  sukkur: 'سکھر',
  abbottabad: 'ایبٹ آباد',
};

function guessCityFromLocation(loc: string): string {
  const lower = (loc || '').toLowerCase();
  for (const key of Object.keys(CITY_MAP)) {
    if (lower.includes(key) || lower.includes(CITY_MAP[key])) {
      return key.charAt(0).toUpperCase() + key.slice(1);
    }
  }
  const firstPart = (loc || '').split(/[,·-]/)[0].trim();
  if (firstPart && firstPart.length <= 30 && !/unknown/i.test(firstPart)) {
    return firstPart;
  }
  return 'Pakistan';
}

function formatPosterDate(value?: string | null): string {
  if (!value) return 'Date unconfirmed';
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? 'Date unconfirmed' : d.toLocaleDateString();
}

export function PosterGeneratorModal({ open, onClose, caseData, lang = 'en' }: PosterGeneratorModalProps) {
  const [posterLang, setPosterLang] = useState<'both' | 'ur' | 'en'>('both');
  const [format, setFormat] = useState<PosterFormat>('instagram_post');
  const [displayName, setDisplayName] = useState(caseData.personName || 'Name Protected / Unknown');
  const [protectMinor, setProtectMinor] = useState(false);
  const [age, setAge] = useState(caseData.approximateAge || 'Unknown');
  const [city, setCity] = useState(() => guessCityFromLocation(caseData.lastKnownLocation || ''));
  const [location, setLocation] = useState(caseData.lastKnownLocation || 'Unknown area');
  const [lastSeenDate, setLastSeenDate] = useState(formatPosterDate(caseData.lastKnownAt));
  const [summary, setSummary] = useState((caseData.description || '').slice(0, 220));
  const [helpline, setHelpline] = useState('Police 15 · Rescue 1122 · Edhi 115 · Chhipa 1020');
  const [photoDataUrl, setPhotoDataUrl] = useState<string | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [downloading, setDownloading] = useState(false);
  const [sharingImage, setSharingImage] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  // AI Social Alert Kit state
  const [generatingSocial, setGeneratingSocial] = useState(false);
  const [socialError, setSocialError] = useState<string | null>(null);
  const [socialKit, setSocialKit] = useState<SocialAlertResult | null>(null);
  const [socialCaption, setSocialCaption] = useState('');
  const [copiedCaption, setCopiedCaption] = useState(false);
  const posterRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  useEffect(() => {
    if (!open) return;
    setDisplayName(caseData.personName || 'Name Protected / Unknown');
    setAge(caseData.approximateAge || 'Unknown');
    const loc = caseData.lastKnownLocation || 'Unknown area';
    setLocation(loc);
    setCity(guessCityFromLocation(loc));
    setLastSeenDate(formatPosterDate(caseData.lastKnownAt));
    setSummary((caseData.description || '').slice(0, 220));
    setSocialKit(null);
    setSocialCaption('');
    setSocialError(null);
    const numAge = Number((caseData.approximateAge || '').match(/\d{1,3}/)?.[0]);
    setProtectMinor(Number.isFinite(numAge) && numAge > 0 && numAge < 18);

    const lookupUrl = `${window.location.origin}/?tip=${encodeURIComponent(caseData.reference)}`;
    QRCode.toDataURL(lookupUrl, {
      width: 240,
      margin: 1,
      errorCorrectionLevel: 'M',
      color: { dark: '#163236', light: '#FFFFFF' },
    })
      .then(setQrDataUrl)
      .catch(() => setQrDataUrl(''));

    // Auto-load saved missing-person photo if provided
    let cancelled = false;
    if (caseData.initialPhotoUrl) {
      setPhotoDataUrl(caseData.initialPhotoUrl);
    } else if (caseData.authPhotoCaseId && caseData.hasSavedPhoto) {
      const token = getAuthToken();
      const headers: Record<string, string> = {};
      if (token) headers.Authorization = `Bearer ${token}`;
      fetch(`/api/v1/cases/${encodeURIComponent(caseData.authPhotoCaseId)}/photo`, { headers })
        .then((res) => (res.ok ? res.blob() : null))
        .then((blob) => {
          if (cancelled || !blob) return;
          const reader = new FileReader();
          reader.onload = () => {
            if (!cancelled && typeof reader.result === 'string') {
              setPhotoDataUrl(reader.result);
            }
          };
          reader.readAsDataURL(blob);
        })
        .catch(() => {
          // Leave blank if fetch fails
        });
    } else {
      setPhotoDataUrl(null);
    }
    return () => {
      cancelled = true;
    };
  }, [open, caseData]);

  if (!open) return null;

  const normalizedCat = normalizeCategory(caseData.category);
  const catMeta = getCategoryMeta(normalizedCat);
  const isFoundReport = caseData.reportType === 'found';
  const publicDetailRows = getCategoryDetailRows(normalizedCat, caseData.categoryDetails, {
    includePrivate: false,
  }).slice(0, 5);
  const headerAccent = isFoundReport ? '#1D6E68' : '#B9574F';
  const posterHeadingEn = isFoundReport
    ? `FOUND ${catMeta.shortEn.toUpperCase()} ALERT`
    : catMeta.posterTitleEn;
  const posterHeadingUr = isFoundReport
    ? `ملا ہوا / ملی ہوئی ${catMeta.shortUr}`
    : catMeta.posterTitleUr;
  const posterHeadingBoth = isFoundReport
    ? `FOUND ${catMeta.shortEn.toUpperCase()} · ملا ہوا ${catMeta.shortUr}`
    : `${catMeta.labelEn.toUpperCase()} · ${catMeta.labelUr}`;
  const finalName = protectMinor
    ? isFoundReport
      ? 'Found Minor (Identity Protected)'
      : 'Missing Minor (Identity Protected)'
    : displayName.trim() || 'Unknown';
  const cityLabel = (city || 'Pakistan').trim();
  const cityUr = CITY_MAP[cityLabel.toLowerCase()] || cityLabel;

  const handlePhotoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 8 * 1024 * 1024) {
      setSocialError('Please choose a JPG, PNG, or WebP photo under 8 MB.');
      return;
    }
    setSocialError(null);
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') setPhotoDataUrl(reader.result);
    };
    reader.readAsDataURL(file);
  };

  const drawWrappedText = (
    ctx: CanvasRenderingContext2D,
    text: string,
    x: number,
    y: number,
    maxWidth: number,
    lineHeight: number,
    maxLines = 4,
  ) => {
    const words = text.split(/\s+/).filter(Boolean);
    let line = '';
    let lineCount = 0;
    let curY = y;
    for (let i = 0; i < words.length; i += 1) {
      const test = line ? `${line} ${words[i]}` : words[i];
      if (ctx.measureText(test).width > maxWidth && line) {
        ctx.fillText(line, x, curY);
        curY += lineHeight;
        lineCount += 1;
        line = words[i];
        if (lineCount >= maxLines - 1) break;
      } else {
        line = test;
      }
    }
    if (line && lineCount < maxLines) {
      ctx.fillText(line, x, curY);
    }
  };

  const loadImage = (src: string) =>
    new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = src;
    });

  const renderPosterCanvas = async (): Promise<HTMLCanvasElement | null> => {
    const W = 1080;
    const H = format === 'instagram_post' ? 1080 : format === 'instagram_story' ? 1920 : 1350;
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    // Background
    ctx.fillStyle = '#F8FAFC';
    ctx.fillRect(0, 0, W, H);

    // Top urgent header bar
    const headerH = format === 'instagram_post' ? 175 : format === 'instagram_story' ? 280 : 210;
    ctx.fillStyle = '#163236';
    ctx.fillRect(0, 0, W, headerH);
    ctx.fillStyle = headerAccent;
    ctx.fillRect(0, headerH - 10, W, 12);

    // City targeted pill badge inside header
    const badgeText =
      posterLang === 'ur'
        ? `${cityUr} ${isFoundReport ? 'ملا' : 'الرٹ'} · ${cityLabel.toUpperCase()}`
        : `${cityLabel.toUpperCase()} ${isFoundReport ? 'FOUND' : 'ALERT'} · ${cityUr}`;
    const badgeY = format === 'instagram_story' ? 70 : 22;
    ctx.fillStyle = headerAccent;
    ctx.beginPath();
    ctx.roundRect(W / 2 - 210, badgeY, 420, 44, 22);
    ctx.fill();
    ctx.textAlign = 'center';
    ctx.fillStyle = '#FFFFFF';
    ctx.font = 'bold 21px "Public Sans", "Noto Sans Arabic", sans-serif';
    ctx.fillText(badgeText, W / 2, badgeY + 30, 390);

    // Header title
    const titleY = format === 'instagram_story' ? 185 : format === 'instagram_post' ? 120 : 128;
    ctx.fillStyle = '#FFFFFF';
    if (posterLang === 'ur') {
      ctx.font = `bold ${format === 'instagram_post' ? 46 : 58}px "Noto Sans Arabic", sans-serif`;
      ctx.fillText(posterHeadingUr, W / 2, titleY);
      ctx.fillStyle = '#8BD6D2';
      ctx.font = '600 22px "Public Sans", sans-serif';
      ctx.fillText('برائے مہربانی اس پیغام کو شیئر کر کے مدد کریں', W / 2, titleY + 38);
    } else if (posterLang === 'en') {
      ctx.font = `bold ${format === 'instagram_post' ? 44 : 54}px "Manrope", sans-serif`;
      ctx.fillText(posterHeadingEn, W / 2, titleY);
      ctx.fillStyle = '#8BD6D2';
      ctx.font = '600 21px "Public Sans", sans-serif';
      ctx.fillText(
        isFoundReport ? 'HELP REUNITE WITH VERIFIED OWNER / FAMILY' : 'PLEASE HELP LOCATE & SHARE RESPONSIBLY',
        W / 2,
        titleY + 36,
      );
    } else {
      ctx.font = `bold ${format === 'instagram_post' ? 38 : 46}px "Manrope", sans-serif`;
      ctx.fillText(posterHeadingBoth, W / 2, titleY);
      ctx.fillStyle = '#8BD6D2';
      ctx.font = '600 20px "Public Sans", sans-serif';
      ctx.fillText(`KHOJ ${cityLabel.toUpperCase()} COORDINATION ALERT · برائے مہربانی شیئر کریں`, W / 2, titleY + 36);
    }

    // Photo frame geometry adapted per format
    const photoSize = format === 'instagram_post' ? 340 : format === 'instagram_story' ? 620 : 460;
    const px = (W - photoSize) / 2;
    const py = format === 'instagram_post' ? 205 : format === 'instagram_story' ? 360 : 258;

    ctx.fillStyle = '#E2ECEB';
    ctx.fillRect(px - 8, py - 8, photoSize + 16, photoSize + 16);
    ctx.strokeStyle = '#1D6E68';
    ctx.lineWidth = 4;
    ctx.strokeRect(px - 8, py - 8, photoSize + 16, photoSize + 16);

    if (photoDataUrl) {
      try {
        const img = await loadImage(photoDataUrl);
        const scale = Math.max(photoSize / img.width, photoSize / img.height);
        const sw = photoSize / scale;
        const sh = photoSize / scale;
        const sx = (img.width - sw) / 2;
        const sy = (img.height - sh) / 2;
        ctx.drawImage(img, sx, sy, sw, sh, px, py, photoSize, photoSize);
      } catch {
        ctx.fillStyle = '#475569';
        ctx.font = '600 28px "Public Sans", sans-serif';
        ctx.fillText('PHOTO UNAVAILABLE', W / 2, py + photoSize / 2);
      }
    } else {
      ctx.fillStyle = '#D6E4E2';
      ctx.fillRect(px, py, photoSize, photoSize);
      ctx.fillStyle = '#335559';
      ctx.beginPath();
      ctx.arc(W / 2, py + photoSize * 0.37, photoSize * 0.16, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(W / 2, py + photoSize * 0.85, photoSize * 0.31, Math.PI, 0);
      ctx.fill();
      ctx.fillStyle = '#163236';
      ctx.font = 'bold 20px "Public Sans", sans-serif';
      ctx.fillText('NO PHOTO ATTACHED', W / 2, py + photoSize - 24);
    }

    // Subject name & ref
    const nameY = py + photoSize + (format === 'instagram_story' ? 92 : format === 'instagram_post' ? 56 : 75);
    ctx.textAlign = 'center';
    ctx.fillStyle = '#102026';
    ctx.font = `bold ${format === 'instagram_story' ? 54 : format === 'instagram_post' ? 40 : 46}px "Manrope", sans-serif`;
    ctx.fillText(finalName.slice(0, 38), W / 2, nameY, W - 120);

    ctx.fillStyle = '#1D6E68';
    ctx.font = `bold ${format === 'instagram_story' ? 28 : 24}px "IBM Plex Mono", monospace`;
    ctx.fillText(`REF: ${caseData.reference}  ·  ${cityLabel.toUpperCase()}`, W / 2, nameY + (format === 'instagram_story' ? 48 : 38), W - 120);

    // Details card (expands slightly when public-safe category details are present)
    const hasPublicDetails = publicDetailRows.length > 0;
    const cardY = nameY + (format === 'instagram_story' ? 84 : format === 'instagram_post' ? 54 : 68);
    const cardH = format === 'instagram_post'
      ? hasPublicDetails ? 236 : 190
      : format === 'instagram_story'
        ? hasPublicDetails ? 420 : 320
        : hasPublicDetails ? 290 : 220;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(68, cardY, W - 136, cardH);
    ctx.strokeStyle = '#CBD5E1';
    ctx.lineWidth = 2;
    ctx.strokeRect(68, cardY, W - 136, cardH);

    ctx.textAlign = 'left';
    ctx.fillStyle = '#52656B';
    ctx.font = 'bold 19px "Public Sans", sans-serif';
    ctx.fillText('AGE / عمر', 102, cardY + 36);
    ctx.fillText('DATE / تاریخ', 350, cardY + 36);
    ctx.fillText(isFoundReport ? 'FOUND AREA / مقام' : 'LAST SEEN AREA / آخری مقام', 640, cardY + 36);

    ctx.fillStyle = '#102026';
    ctx.font = 'bold 25px "Public Sans", sans-serif';
    ctx.fillText(age.slice(0, 18), 102, cardY + 72, 220);
    ctx.fillText(lastSeenDate.slice(0, 20), 350, cardY + 72, 260);
    ctx.fillText(location.slice(0, 28), 640, cardY + 72, 330);

    ctx.strokeStyle = '#E2E8F0';
    ctx.beginPath();
    ctx.moveTo(100, cardY + 94);
    ctx.lineTo(W - 100, cardY + 94);
    ctx.stroke();

    let nextTextY = cardY + (format === 'instagram_story' ? 136 : 126);
    if (hasPublicDetails) {
      const publicLine = publicDetailRows
        .map((row) => `${row.label}: ${row.value}`)
        .join('  ·  ');
      ctx.fillStyle = '#163236';
      ctx.font = `bold ${format === 'instagram_story' ? 22 : 18}px "Public Sans", sans-serif`;
      drawWrappedText(
        ctx,
        publicLine,
        102,
        nextTextY,
        W - 204,
        format === 'instagram_story' ? 32 : 25,
        format === 'instagram_story' ? 3 : 2,
      );
      nextTextY += format === 'instagram_story' ? 98 : 56;
      ctx.strokeStyle = '#F1F5F9';
      ctx.beginPath();
      ctx.moveTo(100, nextTextY - (format === 'instagram_story' ? 24 : 20));
      ctx.lineTo(W - 100, nextTextY - (format === 'instagram_story' ? 24 : 20));
      ctx.stroke();
    }

    ctx.fillStyle = '#334155';
    ctx.font = `500 ${format === 'instagram_story' ? 25 : 20}px "Public Sans", sans-serif`;
    drawWrappedText(
      ctx,
      summary || 'If you have verified information, contact official services below.',
      102,
      nextTextY,
      W - 204,
      format === 'instagram_story' ? 36 : 27,
      format === 'instagram_story' ? 3 : 2,
    );

    // Extra hashtags strip for Instagram Story format
    if (format === 'instagram_story') {
      const cityTag = cityLabel.replace(/[^a-zA-Z0-9]/g, '') || 'Pakistan';
      const tags = (socialKit?.hashtags || [`#MissingIn${cityTag}`, `#${cityTag}Alert`, '#FindThemPakistan', '#KHOJAlert']).slice(0, 5).join('  ');
      ctx.textAlign = 'center';
      ctx.fillStyle = '#1D6E68';
      ctx.font = 'bold 24px "Public Sans", sans-serif';
      ctx.fillText(tags, W / 2, H - 305, W - 100);
    }

    // Bottom Footer + QR code
    const footerH = format === 'instagram_story' ? 250 : format === 'instagram_post' ? 190 : 215;
    const footerY = H - footerH;
    ctx.fillStyle = '#163236';
    ctx.fillRect(0, footerY, W, footerH);

    ctx.textAlign = 'left';
    ctx.fillStyle = '#64C2BD';
    ctx.font = 'bold 21px "Public Sans", sans-serif';
    ctx.fillText('OFFICIAL HELPLINES (DO NOT SHARE PRIVATE NUMBERS)', 68, footerY + 48);
    ctx.fillStyle = '#FFFFFF';
    ctx.font = 'bold 28px "Public Sans", sans-serif';
    ctx.fillText(helpline.slice(0, 52), 68, footerY + 94, W - 290);
    ctx.fillStyle = '#B8CFD0';
    ctx.font = '500 19px "Public Sans", sans-serif';
    ctx.fillText('Scan QR to verify case status or submit a sighting safely via KHOJ.', 68, footerY + 138, W - 290);
    ctx.fillStyle = '#8BD6D2';
    ctx.font = '600 17px "Public Sans", sans-serif';
    ctx.fillText(`Zainab Alert: 1099 · Child Protection: 1121 · ${cityLabel} Alert`, 68, footerY + 170, W - 290);

    if (qrDataUrl) {
      try {
        const qrImg = await loadImage(qrDataUrl);
        const qSize = format === 'instagram_post' ? 136 : 154;
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(W - qSize - 68, footerY + (footerH - qSize - 16) / 2, qSize + 16, qSize + 16);
        ctx.drawImage(qrImg, W - qSize - 60, footerY + (footerH - qSize - 16) / 2 + 8, qSize, qSize);
      } catch {
        // ignore QR draw error
      }
    }

    return canvas;
  };

  const downloadPosterPng = async () => {
    setDownloading(true);
    try {
      const canvas = await renderPosterCanvas();
      if (!canvas) return;
      const url = canvas.toDataURL('image/png');
      const a = document.createElement('a');
      a.href = url;
      const slugCity = cityLabel.toLowerCase().replace(/[^a-z0-9]+/g, '_') || 'pakistan';
      a.download = `${caseData.reference}_${slugCity}_${format}.png`;
      a.click();
    } finally {
      setDownloading(false);
    }
  };

  const generateSocialAlert = async () => {
    setGeneratingSocial(true);
    setSocialError(null);
    try {
      const res = await apiFetch<SocialAlertResult>('/social/generate-alert', {
        method: 'POST',
        body: {
          caseReference: caseData.reference,
          displayName: finalName,
          protectMinor,
          approximateAge: age,
          city: cityLabel,
          locationText: location,
          lastSeenDate,
          description: summary,
          platform: format === 'instagram_story' ? 'instagram_story' : 'instagram_post',
          lang: posterLang,
        },
      });
      setSocialKit(res);
      setSocialCaption(res.caption);
    } catch (err) {
      setSocialError(err instanceof Error ? err.message : 'Could not generate caption. Please try again.');
    } finally {
      setGeneratingSocial(false);
    }
  };

  const copyFullCaption = async () => {
    const text = socialKit
      ? `${socialCaption || socialKit.caption}\n\n${socialKit.hashtags.join(' ')}\n\nSuggested tags: ${socialKit.suggestedTags.join(' ')}`
      : `${finalName} (${caseData.reference}) · ${cityLabel} · Last seen: ${location}. ${helpline}`;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedCaption(true);
      window.setTimeout(() => setCopiedCaption(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const sharePosterToSocial = async () => {
    setSharingImage(true);
    try {
      const url = `${window.location.origin}/?ref=${encodeURIComponent(caseData.reference)}`;
      const shareText = socialKit
        ? `${socialCaption || socialKit.caption}\n\n${socialKit.hashtags.join(' ')}`
        : `🚨 ${cityLabel.toUpperCase()} MISSING PERSON ALERT\n${finalName} (Age: ${age})\nLast seen: ${location}\nRef: ${caseData.reference}\nHelplines: ${helpline}`;

      if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
        const canvas = await renderPosterCanvas();
        if (canvas) {
          const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
          if (blob) {
            const file = new File([blob], `${caseData.reference}_${format}.png`, { type: 'image/png' });
            const canShareFiles = typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] });
            if (canShareFiles) {
              await navigator.share({ title: `${cityLabel} Alert — ${caseData.reference}`, text: shareText, files: [file] });
              return;
            }
          }
        }
        await navigator.share({ title: `${cityLabel} Alert — ${caseData.reference}`, text: shareText, url });
      }
    } catch {
      // user cancelled native share sheet
    } finally {
      setSharingImage(false);
    }
  };

  const whatsappShareUrl = `https://wa.me/?text=${encodeURIComponent(
    socialKit
      ? `${socialCaption || socialKit.caption}\n\n${socialKit.hashtags.join(' ')}\n${window.location.origin}/?ref=${encodeURIComponent(caseData.reference)}`
      : `KHOJ ${cityLabel.toUpperCase()} Missing Person Alert\nRef: ${caseData.reference}\nName: ${finalName}\nAge: ${age}\nLast Seen: ${location}\nHelplines: ${helpline}\nCheck status / report sighting: ${window.location.origin}/?ref=${encodeURIComponent(caseData.reference)}`,
  )}`;

  const previewAspect =
    format === 'instagram_post'
      ? 'max-w-[390px]'
      : format === 'instagram_story'
        ? 'max-w-[300px]'
        : 'max-w-[360px]';

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto"
      onClick={onClose}
    >
      <div
        className="w-full max-w-6xl rounded-2xl border border-line bg-panel shadow-2xl overflow-hidden my-auto max-h-[94vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-6 py-4 border-b border-line flex items-center justify-between gap-4 bg-subtle/40 shrink-0">
          <div>
            <h2 className="font-display text-base sm:text-lg font-bold text-ink">
              {lang === 'ur' ? 'سوشل میڈیا اور انسٹاگرام پوسٹر اسٹوڈیو' : 'Social Media & Instagram Poster Studio'}
            </h2>
            <p className="text-xs text-muted">
              {lang === 'ur'
                ? 'شہر کے مطابق انسٹاگرام پوسٹ، اسٹوری، اور AI کیپشن/ہیش ٹیگز تیار کریں — ذاتی فون نمبر محفوظ رہتے ہیں۔'
                : 'City-targeted Instagram Feed, Story & WhatsApp posters with AI captions and local hashtags. Reporter phone numbers are excluded.'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-muted hover:text-ink hover:bg-subtle cursor-pointer"
            aria-label="Close poster studio"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6 grid gap-6 lg:grid-cols-[360px_1fr]">
          {/* Controls */}
          <div className="space-y-4">
            {/* Format Selector */}
            <div className="space-y-1.5">
              <span className="text-[11px] font-semibold uppercase tracking-wide text-muted">Format</span>
              <div className="grid grid-cols-3 gap-1.5 p-1 rounded-lg bg-canvas border border-line">
                {(
                  [
                    ['instagram_post', 'IG 1:1'],
                    ['instagram_story', 'Story 9:16'],
                    ['portrait_4_5', 'Print 4:5'],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setFormat(id)}
                    className={`py-1.5 text-[11px] font-semibold rounded-md cursor-pointer transition-colors ${
                      format === id ? 'bg-navy text-white' : 'text-muted hover:text-ink'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {/* Language Selector */}
            <div className="flex gap-1.5 p-1 rounded-lg bg-canvas border border-line">
              {(['both', 'ur', 'en'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setPosterLang(m)}
                  className={`flex-1 py-1.5 text-xs font-semibold rounded-md cursor-pointer transition-colors ${
                    posterLang === m ? 'bg-accent text-white' : 'text-muted hover:text-ink'
                  }`}
                >
                  {m === 'both' ? 'UR + EN' : m === 'ur' ? 'اردو' : 'English'}
                </button>
              ))}
            </div>

            {/* Target City */}
            <label className="block space-y-1">
              <span className="text-xs font-medium text-ink flex items-center gap-1">
                <MapPin className="h-3.5 w-3.5 text-accent" />
                <span>Target city alert badge</span>
              </span>
              <input
                value={city}
                onChange={(e) => setCity(e.target.value)}
                placeholder="e.g. Lahore, Karachi, Islamabad"
                className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-xs font-medium text-ink">
                {photoDataUrl ? 'Subject photo loaded (replace if needed)' : 'Upload photo (stays local in browser)'}
              </span>
              <span className="flex items-center justify-center gap-2 rounded-lg border border-dashed border-line hover:border-accent bg-canvas py-2.5 text-xs font-medium text-muted hover:text-ink cursor-pointer transition-colors">
                <ImagePlus className="h-4 w-4 text-accent" />
                <span>{photoDataUrl ? 'Change photo' : 'Select photo (JPG / PNG / WebP)'}</span>
                <input type="file" accept="image/png,image/jpeg,image/webp" onChange={handlePhotoUpload} className="hidden" />
              </span>
            </label>

            <label className="flex items-center gap-2 text-xs text-ink cursor-pointer">
              <input
                type="checkbox"
                checked={protectMinor}
                onChange={(e) => setProtectMinor(e.target.checked)}
                className="accent-[#1D6E68]"
              />
              <ShieldAlert className="h-3.5 w-3.5 text-amber-warn" />
              <span>Minimize name (minor protection)</span>
            </label>

            {!protectMinor && (
              <label className="block space-y-1">
                <span className="text-xs font-medium text-ink">Display name</span>
                <input
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none"
                />
              </label>
            )}

            <div className="grid grid-cols-2 gap-3">
              <label className="block space-y-1">
                <span className="text-xs font-medium text-ink">Age</span>
                <input
                  value={age}
                  onChange={(e) => setAge(e.target.value)}
                  className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-xs font-medium text-ink">Last seen date</span>
                <input
                  value={lastSeenDate}
                  onChange={(e) => setLastSeenDate(e.target.value)}
                  className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none"
                />
              </label>
            </div>

            <label className="block space-y-1">
              <span className="text-xs font-medium text-ink">Last seen area</span>
              <input
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-xs font-medium text-ink">Short public description</span>
              <textarea
                rows={2}
                value={summary}
                onChange={(e) => setSummary(e.target.value)}
                className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-xs font-medium text-ink">Helpline banner</span>
              <input
                value={helpline}
                onChange={(e) => setHelpline(e.target.value)}
                className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none"
              />
            </label>
          </div>

          {/* Live Preview + AI City Social Caption Studio */}
          <div className="space-y-5">
            <div className="flex flex-col items-center justify-center bg-canvas/80 rounded-xl border border-line p-4">
              <div
                ref={posterRef}
                className={`w-full ${previewAspect} rounded-xl overflow-hidden shadow-xl border border-slate-300 bg-[#F8FAFC] text-[#102026] transition-all`}
              >
                <div
                  className={`bg-[#163236] border-b-4 ${isFoundReport ? 'border-[#1D6E68]' : 'border-[#B9574F]'} px-4 py-3 text-center space-y-1.5`}
                >
                  <div
                    className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full ${isFoundReport ? 'bg-[#1D6E68]' : 'bg-[#B9574F]'} text-white text-[10px] font-bold tracking-wide uppercase`}
                  >
                    <MapPin className="h-2.5 w-2.5" />
                    <span>
                      {cityLabel} {isFoundReport ? 'Found' : 'Alert'} · {cityUr}
                    </span>
                  </div>
                  <div className="font-display font-extrabold text-white text-base sm:text-lg tracking-wide">
                    {posterLang === 'ur'
                      ? posterHeadingUr
                      : posterLang === 'en'
                        ? posterHeadingEn
                        : posterHeadingBoth}
                  </div>
                  <div className="text-[10px] font-medium text-[#8BD6D2]">
                    {posterLang === 'ur'
                      ? 'برائے مہربانی اس پیغام کو شیئر کر کے مدد کریں'
                      : `KHOJ ${cityLabel.toUpperCase()} · ${isFoundReport ? 'Help Reunite Safely' : 'Share Responsibly'}`}
                  </div>
                </div>

                <div className={`${format === 'instagram_story' ? 'py-7 px-5 space-y-4' : 'p-4 space-y-2.5'} text-center`}>
                  <div
                    className={`mx-auto rounded-lg border-2 border-[#1D6E68] bg-[#E2ECEB] overflow-hidden flex items-center justify-center ${
                      format === 'instagram_post' ? 'h-32 w-32' : format === 'instagram_story' ? 'h-48 w-48' : 'h-40 w-40'
                    }`}
                  >
                    {photoDataUrl ? (
                      <img src={photoDataUrl} alt="Poster preview" className="h-full w-full object-cover" />
                    ) : (
                      <span className="text-[10px] font-semibold text-[#335559] px-3">No photo selected</span>
                    )}
                  </div>

                  <div>
                    <div className="font-display text-base font-extrabold text-[#102026]">{finalName}</div>
                    <div className="font-mono text-[11px] font-bold text-[#1D6E68] mt-0.5">
                      REF: {caseData.reference} · {cityLabel.toUpperCase()}
                    </div>
                  </div>

                  <div className="rounded-lg border border-slate-200 bg-white p-2.5 text-start space-y-1.5 text-[10.5px]">
                    <div className="grid grid-cols-3 gap-2">
                      <div>
                        <div className="text-[9px] uppercase font-semibold text-slate-500">Age</div>
                        <div className="font-bold text-slate-900 truncate">{age}</div>
                      </div>
                      <div>
                        <div className="text-[9px] uppercase font-semibold text-slate-500">Date</div>
                        <div className="font-bold text-slate-900 truncate">{lastSeenDate}</div>
                      </div>
                      <div>
                        <div className="text-[9px] uppercase font-semibold text-slate-500">
                          {isFoundReport ? 'Found Area' : 'Area'}
                        </div>
                        <div className="font-bold text-slate-900 truncate">{location}</div>
                      </div>
                    </div>
                    {publicDetailRows.length > 0 && (
                      <div className="flex flex-wrap gap-1 border-t border-slate-100 pt-1.5">
                        {publicDetailRows.map((row) => (
                          <span
                            key={row.key}
                            className="inline-flex items-center gap-1 rounded bg-slate-100 px-1.5 py-0.5 text-[9.5px] font-medium text-slate-800"
                          >
                            <span className="text-slate-500">{row.label}:</span>
                            <span className="font-bold truncate max-w-[120px]">{row.value}</span>
                          </span>
                        ))}
                      </div>
                    )}
                    <p className="text-slate-600 leading-snug border-t border-slate-100 pt-1.5 line-clamp-2">
                      {summary || 'If you have verified information, contact the official helplines below.'}
                    </p>
                  </div>

                  {format === 'instagram_story' && (
                    <div className="text-[10px] font-semibold text-[#1D6E68]">
                      {(socialKit?.hashtags || [`#MissingIn${cityLabel.replace(/[^a-zA-Z0-9]/g, '')}`, `#${cityLabel.replace(/[^a-zA-Z0-9]/g, '')}Alert`, '#KHOJAlert']).slice(0, 4).join(' ')}
                    </div>
                  )}
                </div>

                <div className="bg-[#163236] px-4 py-2.5 flex items-center justify-between gap-3 text-white">
                  <div className="min-w-0">
                    <div className="text-[9px] uppercase tracking-wider font-bold text-[#64C2BD]">
                      Official Helplines
                    </div>
                    <div className="text-[10.5px] font-bold leading-snug mt-0.5 truncate">{helpline}</div>
                    <div className="text-[9px] text-[#B8CFD0] mt-0.5">
                      Scan QR to verify status or report a sighting safely.
                    </div>
                  </div>
                  {qrDataUrl && (
                    <img
                      src={qrDataUrl}
                      alt="Case QR"
                      className="h-14 w-14 rounded bg-white p-1 shrink-0"
                    />
                  )}
                </div>
              </div>
            </div>

            {/* AI City-Targeted Social Caption & Hashtags Studio */}
            <div className="rounded-xl border border-accent/30 bg-accent-soft/20 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-bold text-ink flex items-center gap-1.5">
                    <Sparkles className="h-4 w-4 text-accent" />
                    <span>
                      {lang === 'ur'
                        ? `AI سوشل میڈیا کیپشن اور ہیش ٹیگز (${cityLabel})`
                        : `AI Instagram Caption & City Hashtags (${cityLabel})`}
                    </span>
                  </div>
                  <p className="text-[11px] text-muted mt-0.5">
                    {lang === 'ur'
                      ? 'شہر کے مطابق انسٹاگرام/واٹس ایپ کیپشن اور ٹیگ کرنے والے لوکل پیجز بنائیں۔ پوسٹ کرنے سے پہلے انسانی جانچ ضروری ہے۔'
                      : 'Generate a city-targeted Instagram caption, local hashtags, and civic accounts to tag. Human review required before posting.'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void generateSocialAlert()}
                  disabled={generatingSocial}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-accent hover:bg-accent-hover disabled:opacity-60 px-3.5 py-2 text-xs font-semibold text-white cursor-pointer shrink-0"
                >
                  {generatingSocial ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                  <span>{socialKit ? 'Regenerate' : 'Generate AI Caption'}</span>
                </button>
              </div>

              {socialError && (
                <div className="rounded-lg border border-coral-crit/40 bg-coral-crit/10 px-3 py-2 text-xs text-coral-crit">
                  {socialError}
                </div>
              )}

              {socialKit && (
                <div className="space-y-3 pt-1">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <span
                      className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 font-semibold ${
                        socialKit.usedAi
                          ? 'border-accent/35 bg-accent-soft text-accent'
                          : 'border-amber-warn/35 bg-amber-warn/10 text-amber-warn'
                      }`}
                    >
                      {socialKit.usedAi
                        ? `Live AI · ${socialKit.model || 'Gemini'}`
                        : lang === 'ur'
                          ? 'ٹیمپلیٹ فال بیک (لائیو AI دستیاب نہیں)'
                          : 'Template fallback (no live AI)'}
                    </span>
                    <span className="text-muted">
                      {lang === 'ur' ? 'انسانی جائزہ لازمی ہے' : 'Human review required before posting'}
                    </span>
                  </div>
                  <textarea
                    rows={5}
                    value={socialCaption}
                    onChange={(e) => setSocialCaption(e.target.value)}
                    className="w-full rounded-lg border border-line bg-panel px-3 py-2 text-xs text-ink outline-none leading-relaxed"
                  />
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-semibold text-muted flex items-center gap-1">
                      <Hash className="h-3 w-3 text-accent" />
                      <span>Local city hashtags</span>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {socialKit.hashtags.map((tag) => (
                        <span key={tag} className="px-2 py-0.5 rounded bg-panel border border-line text-[11px] font-mono text-accent">
                          {tag}
                        </span>
                      ))}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] pt-1">
                    <span className="text-muted">
                      Suggested tags: <span className="text-ink font-mono">{socialKit.suggestedTags.join(' ')}</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => void copyFullCaption()}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-line bg-panel hover:bg-subtle font-medium text-ink cursor-pointer"
                    >
                      {copiedCaption ? <Check className="h-3 w-3 text-accent" /> : <Copy className="h-3 w-3" />}
                      <span>{copiedCaption ? 'Copied!' : 'Copy Caption + Hashtags'}</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="px-6 py-4 border-t border-line bg-subtle/30 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <p className="text-[11px] text-muted">
            Privacy rule: Reporter phone numbers are never placed on posters. Human review required before posting to Instagram/social channels.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={async () => {
                const url = `${window.location.origin}/?ref=${encodeURIComponent(caseData.reference)}`;
                try {
                  await navigator.clipboard.writeText(url);
                  setCopiedLink(true);
                  window.setTimeout(() => setCopiedLink(false), 1800);
                } catch {
                  // ignore clipboard failure
                }
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-panel hover:bg-subtle px-3 py-2 text-xs font-medium text-ink cursor-pointer"
            >
              {copiedLink ? <Check className="h-3.5 w-3.5 text-accent" /> : <Copy className="h-3.5 w-3.5" />}
              <span>{copiedLink ? 'Copied' : 'Copy Link'}</span>
            </button>
            {typeof navigator !== 'undefined' && typeof navigator.share === 'function' && (
              <button
                type="button"
                disabled={sharingImage}
                onClick={() => void sharePosterToSocial()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-accent/40 bg-accent-soft/50 hover:bg-accent-soft px-3 py-2 text-xs font-semibold text-accent cursor-pointer"
              >
                {sharingImage ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Share2 className="h-3.5 w-3.5" />}
                <span>Share to Instagram / Apps</span>
              </button>
            )}
            <a
              href={whatsappShareUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-panel hover:bg-subtle px-3 py-2 text-xs font-medium text-ink"
            >
              <MessageCircle className="h-3.5 w-3.5 text-accent" />
              <span>WhatsApp</span>
            </a>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-panel hover:bg-subtle px-3 py-2 text-xs font-medium text-ink cursor-pointer"
            >
              <Printer className="h-3.5 w-3.5" />
              <span>Print</span>
            </button>
            <button
              type="button"
              disabled={downloading}
              onClick={() => void downloadPosterPng()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-accent hover:bg-accent-hover disabled:opacity-60 px-4 py-2 text-xs font-semibold text-white cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" />
              <span>
                {downloading
                  ? 'Rendering PNG...'
                  : format === 'instagram_post'
                    ? 'Download IG Post PNG'
                    : format === 'instagram_story'
                      ? 'Download Story PNG'
                      : 'Download Poster PNG'}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
