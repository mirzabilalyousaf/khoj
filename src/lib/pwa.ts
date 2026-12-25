import { useEffect, useState } from 'react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState(false);
  const [isIOS, setIsIOS] = useState(false);

  useEffect(() => {
    const isStandalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true;
    setIsInstalled(isStandalone);

    const ua = window.navigator.userAgent.toLowerCase();
    setIsIOS(/iphone|ipad|ipod/.test(ua));

    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };

    const handleAppInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  }, []);

  const install = async () => {
    if (!deferredPrompt) return false;
    await deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === 'accepted') {
      setIsInstalled(true);
      setDeferredPrompt(null);
      return true;
    }
    return false;
  };

  return {
    isInstallable: Boolean(deferredPrompt),
    isInstalled,
    isIOS,
    install,
  };
}

export function useOnlineStatus() {
  const [isOnline, setIsOnline] = useState(typeof navigator !== 'undefined' ? navigator.onLine : true);

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  return isOnline;
}

export interface OfflineQueuedReport {
  id: string;
  queuedAt: string;
  payload: Record<string, unknown>;
  summary: string;
  hasPhoto?: boolean;
}

export interface OfflineQueuedPhoto {
  id: string;
  photoBase64: string;
  photoMimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  photoPublicConsent: boolean;
  savedAt: string;
}

const OFFLINE_QUEUE_KEY = 'khoj_offline_reports_v1';
const OFFLINE_MEDIA_DB = 'khoj_offline_media_v1';
const OFFLINE_PHOTOS_STORE = 'photos';
const MAX_OFFLINE_PHOTO_BYTES = 2 * 1024 * 1024;
const MAX_OFFLINE_PHOTOS = 5;

function notifyQueueChanged(): void {
  try {
    window.dispatchEvent(new Event('khoj-offline-queue-changed'));
  } catch {
    // ignore
  }
}

function estimateBase64Bytes(dataUrlOrBase64: string): number {
  const commaIdx = dataUrlOrBase64.indexOf(',');
  const raw = commaIdx >= 0 ? dataUrlOrBase64.slice(commaIdx + 1) : dataUrlOrBase64;
  return Math.floor((raw.length * 3) / 4);
}

function openMediaDb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    if (typeof window === 'undefined' || !('indexedDB' in window)) {
      resolve(null);
      return;
    }
    try {
      const req = window.indexedDB.open(OFFLINE_MEDIA_DB, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(OFFLINE_PHOTOS_STORE)) {
          db.createObjectStore(OFFLINE_PHOTOS_STORE, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function countOfflinePhotos(): Promise<number> {
  const db = await openMediaDb();
  if (!db) return 0;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(OFFLINE_PHOTOS_STORE, 'readonly');
      const req = tx.objectStore(OFFLINE_PHOTOS_STORE).count();
      req.onsuccess = () => {
        db.close();
        resolve(req.result || 0);
      };
      req.onerror = () => {
        db.close();
        resolve(0);
      };
    } catch {
      db.close();
      resolve(0);
    }
  });
}

export async function saveOfflinePhoto(
  id: string,
  photo: {
    photoBase64: string;
    photoMimeType: 'image/jpeg' | 'image/png' | 'image/webp';
    photoPublicConsent: boolean;
  },
): Promise<{ saved: boolean; reason?: 'unsupported' | 'too_large' | 'limit_reached' | 'error' }> {
  if (estimateBase64Bytes(photo.photoBase64) > MAX_OFFLINE_PHOTO_BYTES) {
    return { saved: false, reason: 'too_large' };
  }
  const existingCount = await countOfflinePhotos();
  if (existingCount >= MAX_OFFLINE_PHOTOS) {
    return { saved: false, reason: 'limit_reached' };
  }
  const db = await openMediaDb();
  if (!db) return { saved: false, reason: 'unsupported' };
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(OFFLINE_PHOTOS_STORE, 'readwrite');
      const record: OfflineQueuedPhoto = {
        id,
        photoBase64: photo.photoBase64,
        photoMimeType: photo.photoMimeType,
        photoPublicConsent: photo.photoPublicConsent,
        savedAt: new Date().toISOString(),
      };
      tx.objectStore(OFFLINE_PHOTOS_STORE).put(record);
      tx.oncomplete = () => {
        db.close();
        notifyQueueChanged();
        resolve({ saved: true });
      };
      tx.onerror = () => {
        db.close();
        resolve({ saved: false, reason: 'error' });
      };
    } catch {
      db.close();
      resolve({ saved: false, reason: 'error' });
    }
  });
}

export async function getOfflinePhoto(id: string): Promise<OfflineQueuedPhoto | null> {
  const db = await openMediaDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(OFFLINE_PHOTOS_STORE, 'readonly');
      const req = tx.objectStore(OFFLINE_PHOTOS_STORE).get(id);
      req.onsuccess = () => {
        db.close();
        resolve((req.result as OfflineQueuedPhoto | undefined) ?? null);
      };
      req.onerror = () => {
        db.close();
        resolve(null);
      };
    } catch {
      db.close();
      resolve(null);
    }
  });
}

export async function deleteOfflinePhoto(id: string): Promise<void> {
  const db = await openMediaDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(OFFLINE_PHOTOS_STORE, 'readwrite');
      tx.objectStore(OFFLINE_PHOTOS_STORE).delete(id);
      tx.oncomplete = () => {
        db.close();
        notifyQueueChanged();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

export function getOfflineQueue(): OfflineQueuedReport[] {
  try {
    const raw = window.localStorage.getItem(OFFLINE_QUEUE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function enqueueOfflineReport(
  payload: Record<string, unknown>,
  summary: string,
  options?: { hasPhoto?: boolean },
): OfflineQueuedReport {
  const item: OfflineQueuedReport = {
    id: `off-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    queuedAt: new Date().toISOString(),
    payload,
    summary,
    ...(options?.hasPhoto ? { hasPhoto: true } : {}),
  };
  const next = [...getOfflineQueue(), item];
  try {
    window.localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(next));
    notifyQueueChanged();
  } catch {
    // ignore storage errors
  }
  return item;
}

export function markOfflineReportHasPhoto(id: string, hasPhoto: boolean): void {
  const next = getOfflineQueue().map((item) =>
    item.id === id ? { ...item, hasPhoto } : item,
  );
  try {
    window.localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(next));
    notifyQueueChanged();
  } catch {
    // ignore
  }
}

export function removeOfflineReport(id: string): void {
  const next = getOfflineQueue().filter((item) => item.id !== id);
  try {
    window.localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(next));
    notifyQueueChanged();
  } catch {
    // ignore
  }
}
