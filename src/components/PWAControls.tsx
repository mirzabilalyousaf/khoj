import { useCallback, useEffect, useState } from 'react';
import { Download, RefreshCw, WifiOff, X } from 'lucide-react';
import { apiFetch } from '../lib/api';
import {
  countOfflinePhotos,
  deleteOfflinePhoto,
  getOfflinePhoto,
  getOfflineQueue,
  removeOfflineReport,
  useOnlineStatus,
  usePWAInstall,
} from '../lib/pwa';
import type { Language } from '../i18n';

export function PWAInstallButton({ lang = 'en' }: { lang?: Language }) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) return null;

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        className="inline-flex items-center gap-1.5 rounded-lg border border-accent/40 bg-accent-soft/70 hover:bg-accent-soft px-2.5 py-1.5 text-xs font-semibold text-accent cursor-pointer whitespace-nowrap transition-colors"
        title={lang === 'ur' ? 'ایپ انسٹال کریں' : 'Install KHOJ App'}
      >
        <Download className="h-3.5 w-3.5" />
        <span className="hidden xl:inline">{lang === 'ur' ? 'ایپ انسٹال کریں' : 'Install App'}</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-canvas hover:bg-subtle px-2.5 py-1.5 text-xs font-medium text-ink cursor-pointer whitespace-nowrap"
        >
          <Download className="h-3.5 w-3.5 text-accent" />
          <span className="hidden xl:inline">{lang === 'ur' ? 'انسٹال گائیڈ' : 'Install'}</span>
        </button>

        {showIOSGuide && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 backdrop-blur-xs p-4"
            onClick={() => setShowIOSGuide(false)}
          >
            <div
              className="w-full max-w-sm rounded-xl border border-line bg-panel p-6 shadow-2xl space-y-3"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between">
                <h3 className="text-base font-bold text-ink">
                  {lang === 'ur' ? 'آئی فون / آئی پیڈ پر انسٹال کریں' : 'Install KHOJ on iPhone / iPad'}
                </h3>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  className="p-1 text-muted hover:text-ink cursor-pointer"
                  aria-label="Close"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <p className="text-xs text-muted leading-relaxed">
                {lang === 'ur' ? (
                  <>
                    1. Safari میں نیچے <strong>Share</strong> بٹن دبائیں۔
                    <br />
                    2. نیچے سکرول کر کے <strong>Add to Home Screen</strong> منتخب کریں۔
                  </>
                ) : (
                  <>
                    1. Tap the <strong>Share</strong> button in Safari&apos;s toolbar.
                    <br />
                    2. Scroll down and select <strong>Add to Home Screen</strong>.
                  </>
                )}
              </p>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="w-full rounded-lg bg-accent hover:bg-accent-hover py-2 text-xs font-semibold text-white cursor-pointer"
              >
                {lang === 'ur' ? 'بند کریں' : 'Got it'}
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
}

export function OfflineStatusBanner({
  lang = 'en',
  onNotify,
}: {
  lang?: Language;
  onNotify: (title: string, detail?: string, tone?: 'info' | 'success' | 'warning') => void;
}) {
  const isOnline = useOnlineStatus();
  const [queueCount, setQueueCount] = useState(0);
  const [pendingPhotoCount, setPendingPhotoCount] = useState(0);
  const [syncing, setSyncing] = useState(false);

  const refreshQueue = useCallback(() => {
    const items = getOfflineQueue();
    setQueueCount(items.length);
    const taggedPhotos = items.filter((item) => item.hasPhoto).length;
    setPendingPhotoCount(taggedPhotos);
    void countOfflinePhotos().then((dbCount) => {
      if (dbCount > taggedPhotos) setPendingPhotoCount(dbCount);
    });
  }, []);

  useEffect(() => {
    refreshQueue();
    window.addEventListener('khoj-offline-queue-changed', refreshQueue);
    window.addEventListener('storage', refreshQueue);
    return () => {
      window.removeEventListener('khoj-offline-queue-changed', refreshQueue);
      window.removeEventListener('storage', refreshQueue);
    };
  }, [refreshQueue]);

  const syncNow = useCallback(async () => {
    const items = getOfflineQueue();
    if (!items.length || syncing || !navigator.onLine) return;
    setSyncing(true);
    let synced = 0;
    let syncedPhotos = 0;
    let failedPhotos = 0;
    const refs: string[] = [];
    for (const item of items) {
      try {
        const res = await apiFetch<{
          reportId: string;
          publicReference: string;
          verificationToken: string;
        }>('/public/reports', {
          method: 'POST',
          body: item.payload,
        });
        removeOfflineReport(item.id);
        synced += 1;
        refs.push(res.publicReference);

        // Immediately upload any queued photo blob from IndexedDB using the returned reportId & token
        const queuedPhoto = await getOfflinePhoto(item.id);
        if (queuedPhoto && res.reportId && res.verificationToken) {
          try {
            await apiFetch(`/public/reports/${encodeURIComponent(res.reportId)}/photo`, {
              method: 'POST',
              body: {
                verificationToken: res.verificationToken,
                photoBase64: queuedPhoto.photoBase64,
                photoMimeType: queuedPhoto.photoMimeType,
                photoPublicConsent: queuedPhoto.photoPublicConsent,
              },
            });
            await deleteOfflinePhoto(item.id);
            syncedPhotos += 1;
          } catch {
            failedPhotos += 1;
          }
        }
      } catch {
        // leave report in queue to retry later
      }
    }
    setSyncing(false);
    refreshQueue();
    if (synced > 0) {
      const photoNote =
        syncedPhotos > 0
          ? lang === 'ur'
            ? ` ${syncedPhotos} تصویر بھی منسلک ہو گئی۔`
            : ` ${syncedPhotos} photo(s) attached.`
          : '';
      const photoWarn =
        failedPhotos > 0
          ? lang === 'ur'
            ? ` (${failedPhotos} تصویر اپ لوڈ نہ ہو سکی — ریفرنس کے ساتھ دوبارہ منسلک کریں۔)`
            : ` (${failedPhotos} photo(s) could not upload — re-attach from Check Status.)`
          : '';
      onNotify(
        lang === 'ur' ? 'آف لائن رپورٹس سنک ہو گئیں' : 'Offline reports synced',
        `${synced} report(s) uploaded${refs.length ? `: ${refs.join(', ')}` : ''}.${photoNote}${photoWarn}`,
        failedPhotos > 0 ? 'warning' : 'success',
      );
    }
  }, [syncing, refreshQueue, onNotify, lang]);

  // Auto-sync whenever browser reconnects
  useEffect(() => {
    if (isOnline && queueCount > 0) {
      void syncNow();
    }
  }, [isOnline, queueCount, syncNow]);

  if (isOnline && queueCount === 0) return null;

  const photoStatusSuffix =
    pendingPhotoCount > 0
      ? lang === 'ur'
        ? ` · ${pendingPhotoCount} تصویر سنک کے انتظار میں`
        : ` · ${pendingPhotoCount} photo(s) waiting to sync`
      : '';

  return (
    <div
      role="status"
      className={`border-b px-4 sm:px-6 lg:px-8 py-2 flex flex-wrap items-center justify-between gap-2 text-xs ${
        isOnline
          ? 'bg-accent-soft/80 border-accent/30 text-ink'
          : 'bg-amber-warn/15 border-amber-warn/35 text-ink'
      }`}
    >
      <div className="flex items-center gap-2 font-medium">
        {isOnline ? (
          <RefreshCw className={`h-3.5 w-3.5 text-accent ${syncing ? 'animate-spin' : ''}`} />
        ) : (
          <WifiOff className="h-3.5 w-3.5 text-amber-warn" />
        )}
        <span>
          {!isOnline
            ? lang === 'ur'
              ? `آف لائن موڈ فعال ہے — رپورٹس اور تصاویر اس ڈیوائس پر محفوظ ہوں گی${queueCount ? ` (${queueCount} قطار میں)` : ''}${photoStatusSuffix}۔`
              : `Offline mode — reports and photos queue locally${queueCount ? ` (${queueCount} queued)` : ''}${photoStatusSuffix} until signal returns.`
            : lang === 'ur'
              ? `${queueCount} آف لائن رپورٹیں اپ لوڈ کے لیے تیار ہیں${photoStatusSuffix}۔`
              : `${queueCount} offline report(s) ready to sync to KHOJ${photoStatusSuffix}.`}
        </span>
      </div>
      {isOnline && queueCount > 0 && (
        <button
          type="button"
          disabled={syncing}
          onClick={() => void syncNow()}
          className="px-3 py-1 rounded-md bg-accent hover:bg-accent-hover disabled:opacity-60 text-white font-semibold cursor-pointer"
        >
          {syncing ? (lang === 'ur' ? 'سنک ہو رہا ہے...' : 'Syncing...') : lang === 'ur' ? 'اب سنک کریں' : 'Sync now'}
        </button>
      )}
    </div>
  );
}
