import type { Language } from '../i18n';
import { ApiError, apiFetch } from './api';

// Minimal TypeScript declarations for Web Speech API (SpeechRecognition)
interface SpeechRecognitionResultLike {
  readonly isFinal: boolean;
  readonly [index: number]: { readonly transcript: string; readonly confidence: number };
}

interface SpeechRecognitionEventLike {
  readonly resultIndex: number;
  readonly results: {
    readonly length: number;
    readonly [index: number]: SpeechRecognitionResultLike;
  };
}

interface SpeechRecognitionErrorEventLike {
  readonly error: string;
}

export interface SpeechRecognitionInstance {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionInstance;

export type SpeechRate = 0.85 | 1.0 | 1.15;
export type VoiceMode = 'fast' | 'neural';

const VOICE_PREFS_KEY = 'khoj_voice_prefs_v1';

export interface VoicePrefs {
  muted: boolean;
  rate: SpeechRate;
  continuousChat: boolean;
  voiceMode: VoiceMode;
}

// Track active HTMLAudioElement, abort controller, client cache, and sequence ID
// so Stop or newer speech immediately cancels in-flight TTS
let activeAudio: HTMLAudioElement | null = null;
let activeTtsAbort: AbortController | null = null;
let browserEndTimer: number | null = null;
let speechSeq = 0;
let cachedVoices: SpeechSynthesisVoice[] = [];
let voicesListenerAttached = false;
const ttsClientCache = new Map<string, { dataUrl: string; engine: 'neural' | 'browser' }>();

function ensureVoicesLoaded(): SpeechSynthesisVoice[] {
  if (!isSpeechSynthesisSupported()) return [];
  const list = window.speechSynthesis.getVoices();
  if (list.length > 0) cachedVoices = list;
  if (!voicesListenerAttached && typeof window.speechSynthesis.addEventListener === 'function') {
    voicesListenerAttached = true;
    window.speechSynthesis.addEventListener('voiceschanged', () => {
      cachedVoices = window.speechSynthesis.getVoices();
    });
  }
  return cachedVoices.length > 0 ? cachedVoices : list;
}

export function preloadVoices(): void {
  ensureVoicesLoaded();
}

export function loadVoicePrefs(): VoicePrefs {
  try {
    const raw = window.localStorage.getItem(VOICE_PREFS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      const rate: SpeechRate =
        parsed.rate === 0.85 || parsed.rate === 1.15 || parsed.rate === 1.0 ? parsed.rate : 1.0;
      const voiceMode: VoiceMode = parsed.voiceMode === 'neural' ? 'neural' : 'fast';
      return {
        muted: Boolean(parsed.muted),
        rate,
        continuousChat: typeof parsed.continuousChat === 'boolean' ? parsed.continuousChat : true,
        voiceMode,
      };
    }
  } catch {
    // ignore storage restrictions
  }
  return { muted: false, rate: 1.0, continuousChat: true, voiceMode: 'fast' };
}

export function saveVoicePrefs(prefs: VoicePrefs): void {
  try {
    window.localStorage.setItem(VOICE_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // ignore storage restrictions
  }
}

export function detectTextLanguage(text: string, fallback: Language): Language {
  if (/[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]/.test(text)) {
    return 'ur';
  }
  return fallback;
}

export function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

export function isSpeechRecognitionSupported(): boolean {
  return Boolean(getSpeechRecognitionCtor());
}

export function isMediaRecorderSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices?.getUserMedia) &&
    typeof MediaRecorder !== 'undefined'
  );
}

export function isSpeechSynthesisSupported(): boolean {
  return typeof window !== 'undefined' && 'speechSynthesis' in window && typeof SpeechSynthesisUtterance !== 'undefined';
}

export interface VoiceEnvironment {
  isInAppBrowser: boolean;
  browserName: string | null;
  hasSpeechRecognition: boolean;
  hasMediaRecorder: boolean;
  canUseVoice: boolean;
}

export function detectVoiceEnvironment(): VoiceEnvironment {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
  let browserName: string | null = null;
  if (/WhatsApp/i.test(ua)) browserName = 'WhatsApp';
  else if (/Instagram/i.test(ua)) browserName = 'Instagram';
  else if (/FBAN|FBAV/i.test(ua)) browserName = 'Facebook';
  else if (/Line\//i.test(ua)) browserName = 'LINE';
  else if (/MicroMessenger/i.test(ua)) browserName = 'WeChat';

  const hasSpeechRecognition = isSpeechRecognitionSupported();
  const hasMediaRecorder = isMediaRecorderSupported();
  return {
    isInAppBrowser: Boolean(browserName),
    browserName,
    hasSpeechRecognition,
    hasMediaRecorder,
    canUseVoice: hasSpeechRecognition || hasMediaRecorder,
  };
}

export function getVoiceLocale(lang: Language): string {
  return lang === 'ur' ? 'ur-PK' : 'en-US';
}

export function hasLocalUrduVoice(): boolean {
  const voices = ensureVoicesLoaded();
  return voices.some((v) => {
    const l = v.lang.toLowerCase();
    return l.startsWith('ur') || l.startsWith('hi');
  });
}

export function stopSpeaking(): void {
  speechSeq += 1;
  if (activeTtsAbort) {
    try {
      activeTtsAbort.abort();
    } catch {
      // ignore
    }
    activeTtsAbort = null;
  }
  if (browserEndTimer !== null) {
    window.clearTimeout(browserEndTimer);
    browserEndTimer = null;
  }
  if (activeAudio) {
    try {
      activeAudio.pause();
      activeAudio.currentTime = 0;
    } catch {
      // ignore
    }
    activeAudio = null;
  }
  if (!isSpeechSynthesisSupported()) return;
  try {
    window.speechSynthesis.cancel();
  } catch {
    // ignore
  }
}

function speakWithBrowser(
  text: string,
  lang: Language,
  seq: number,
  opts?: { rate?: SpeechRate; onStart?: () => void; onEnd?: () => void },
): void {
  if (!isSpeechSynthesisSupported() || !text.trim()) {
    if (seq === speechSeq) opts?.onEnd?.();
    return;
  }
  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    if (browserEndTimer !== null) {
      window.clearTimeout(browserEndTimer);
      browserEndTimer = null;
    }
    if (seq === speechSeq) opts?.onEnd?.();
  };
  try {
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    const targetLocale = getVoiceLocale(lang);
    const baseRate = opts?.rate ?? 1.0;
    utterance.lang = targetLocale;
    utterance.rate = lang === 'ur' ? Math.max(0.85, Number((baseRate * 0.98).toFixed(2))) : baseRate;
    utterance.pitch = 1.0;

    // Fallback voice chain for Urdu: ur-PK -> ur-IN -> ur -> hi-IN (closest spoken match) -> ar
    const voices = ensureVoicesLoaded();
    let chosen: SpeechSynthesisVoice | undefined;
    if (lang === 'ur') {
      chosen =
        voices.find((v) => v.lang.toLowerCase() === 'ur-pk') ||
        voices.find((v) => v.lang.toLowerCase() === 'ur-in') ||
        voices.find((v) => v.lang.toLowerCase().startsWith('ur')) ||
        voices.find((v) => v.lang.toLowerCase() === 'hi-in') ||
        voices.find((v) => v.lang.toLowerCase().startsWith('hi')) ||
        voices.find((v) => v.lang.toLowerCase().startsWith('ar'));
    } else {
      chosen =
        voices.find((v) => v.lang.toLowerCase() === 'en-pk') ||
        voices.find((v) => v.lang.toLowerCase() === 'en-gb') ||
        voices.find((v) => v.lang.toLowerCase() === 'en-us') ||
        voices.find((v) => v.lang.toLowerCase().startsWith('en'));
    }
    if (chosen) utterance.voice = chosen;

    utterance.onstart = () => {
      if (seq === speechSeq) opts?.onStart?.();
    };
    utterance.onend = finish;
    utterance.onerror = finish;

    // Guard against Chromium occasionally dropping SpeechSynthesis onend in continuous chat
    const estMs = Math.max(4500, Math.min(25000, Math.round((text.length * 105) / Math.max(0.75, utterance.rate))));
    browserEndTimer = window.setTimeout(finish, estMs);

    if (typeof window.speechSynthesis.resume === 'function') {
      window.speechSynthesis.resume();
    }
    window.speechSynthesis.speak(utterance);
  } catch {
    finish();
  }
}

function playCachedAudio(
  dataUrl: string,
  seq: number,
  engine: 'neural' | 'browser',
  fallbackText: string,
  lang: Language,
  opts?: {
    rate?: SpeechRate;
    onStart?: () => void;
    onEnd?: () => void;
    onEngine?: (engine: 'neural' | 'browser') => void;
  },
): void {
  const audio = new Audio(dataUrl);
  audio.playbackRate = opts?.rate ?? 1.0;
  activeAudio = audio;
  opts?.onEngine?.(engine);
  audio.onplay = () => {
    if (seq === speechSeq) opts?.onStart?.();
  };
  audio.onended = () => {
    if (activeAudio === audio) activeAudio = null;
    if (seq === speechSeq) opts?.onEnd?.();
  };
  audio.onerror = () => {
    if (activeAudio === audio) activeAudio = null;
    if (seq !== speechSeq) return;
    opts?.onEngine?.('browser');
    speakWithBrowser(fallbackText, lang, seq, opts);
  };
  audio.play().catch(() => {
    if (activeAudio === audio) activeAudio = null;
    if (seq !== speechSeq) return;
    opts?.onEngine?.('browser');
    speakWithBrowser(fallbackText, lang, seq, opts);
  });
}

function rememberClientAudio(key: string, dataUrl: string, engine: 'neural' | 'browser'): void {
  if (ttsClientCache.size >= 60) {
    const firstKey = ttsClientCache.keys().next().value;
    if (firstKey) ttsClientCache.delete(firstKey);
  }
  ttsClientCache.set(key, { dataUrl, engine });
}

/**
 * Low-latency speech playback:
 * - Instant 0ms replay from client cache
 * - Fast mode speaks immediately via browser SpeechSynthesis when a native voice is available,
 *   or uses parallel server MP3 TTS for Urdu devices missing a local Urdu pack
 * - Neural mode tries Gemini Neural TTS with a short abort timeout and falls back gracefully
 */
export function speakText(
  text: string,
  lang: Language,
  opts?: {
    rate?: SpeechRate;
    mode?: VoiceMode;
    onStart?: () => void;
    onEnd?: () => void;
    onEngine?: (engine: 'neural' | 'browser') => void;
  },
): void {
  const cleaned = text.trim();
  if (!cleaned) {
    opts?.onEnd?.();
    return;
  }
  stopSpeaking();
  const seq = speechSeq;
  const mode: VoiceMode = opts?.mode ?? 'fast';
  const snippet = cleaned.slice(0, 580);
  const cacheKey = `${lang}:${mode}:${snippet}`;

  // 1. Instant 0ms playback if already cached client-side
  const cached =
    ttsClientCache.get(cacheKey) ||
    ttsClientCache.get(`${lang}:neural:${snippet}`) ||
    (mode === 'fast' ? ttsClientCache.get(`${lang}:fast:${snippet}`) : undefined);
  if (cached) {
    playCachedAudio(cached.dataUrl, seq, cached.engine, cleaned, lang, opts);
    return;
  }

  // 2. Fast mode: zero-network-latency browser speech whenever a suitable local voice exists
  if (mode === 'fast' && isSpeechSynthesisSupported() && (lang === 'en' || hasLocalUrduVoice())) {
    opts?.onEngine?.('browser');
    speakWithBrowser(cleaned, lang, seq, opts);
    return;
  }

  // 3. Server TTS (parallel fast MP3 or Gemini Neural) with tight abort timeout
  const controller = new AbortController();
  activeTtsAbort = controller;
  const timeoutId = window.setTimeout(() => controller.abort(), mode === 'fast' ? 2800 : 3400);

  apiFetch<{ audioBase64: string; mimeType: string; model?: string }>('/voice/tts', {
    method: 'POST',
    body: { text: snippet, lang, fast: mode === 'fast' },
    signal: controller.signal,
  })
    .then((res) => {
      window.clearTimeout(timeoutId);
      if (activeTtsAbort === controller) activeTtsAbort = null;
      if (seq !== speechSeq) return;
      if (!res?.audioBase64) throw new Error('empty');
      const dataUrl = `data:${res.mimeType || 'audio/mpeg'};base64,${res.audioBase64}`;
      const eng: 'neural' | 'browser' = res.model === 'gemini-3.8-flash-lite-tts' ? 'neural' : 'browser';
      rememberClientAudio(cacheKey, dataUrl, eng);
      playCachedAudio(dataUrl, seq, eng, cleaned, lang, opts);
    })
    .catch(() => {
      window.clearTimeout(timeoutId);
      if (activeTtsAbort === controller) activeTtsAbort = null;
      if (seq !== speechSeq) return;
      opts?.onEngine?.('browser');
      speakWithBrowser(cleaned, lang, seq, opts);
    });
}

export interface RecognitionHandle {
  stop: () => void;
  cancel?: () => void;
}

/**
 * Starts browser Web Speech recognition with:
 * - automatic ur-PK -> ur-IN fallback on language-not-supported
 * - interim commit fallback on onend when Chrome never emits isFinal for Urdu
 */
export function startVoiceRecognition(params: {
  lang: Language;
  continuous?: boolean;
  silenceCommitMs?: number;
  onInterim?: (text: string) => void;
  onFinal: (text: string) => void;
  onError?: (code: string) => void;
  onStart?: () => void;
  onEnd?: () => void;
}): RecognitionHandle | null {
  const Ctor = getSpeechRecognitionCtor();
  if (!Ctor) {
    params.onError?.('unsupported');
    return null;
  }

  let currentRec: SpeechRecognitionInstance | null = null;
  let stoppedByUser = false;
  let cancelledByUser = false;
  let commitPendingInterim: (() => void) | null = null;
  const localeChain = params.lang === 'ur' ? ['ur-PK', 'ur-IN', 'hi-IN'] : ['en-US', 'en-GB'];
  let localeIndex = 0;
  let silenceTimer: number | null = null;

  const clearSilenceTimer = () => {
    if (silenceTimer !== null) {
      window.clearTimeout(silenceTimer);
      silenceTimer = null;
    }
  };

  const launch = (locale: string) => {
    const rec = new Ctor();
    currentRec = rec;
    rec.lang = locale;
    rec.continuous = Boolean(params.continuous);
    rec.interimResults = true;
    rec.maxAlternatives = 1;

    let emittedFinal = false;
    let latestInterim = '';
    let finalBuffer = '';

    const emitTurnFinal = (text: string) => {
      const cleaned = text.trim();
      if (!cleaned || emittedFinal) return;
      emittedFinal = true;
      clearSilenceTimer();
      params.onFinal(cleaned);
    };

    rec.onstart = () => {
      if (rec !== currentRec) return;
      params.onStart?.();
    };
    rec.onerror = (event) => {
      if (rec !== currentRec) return;
      clearSilenceTimer();
      const code = event.error || 'unknown';
      // Retry through locale fallback chain (ur-PK -> ur-IN -> hi-IN / en-US -> en-GB)
      if (code === 'language-not-supported' && localeIndex + 1 < localeChain.length && !stoppedByUser) {
        localeIndex += 1;
        launch(localeChain[localeIndex]);
        return;
      }
      params.onError?.(code);
    };
    rec.onresult = (event) => {
      if (rec !== currentRec) return;
      let interim = '';
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const result = event.results[i];
        const transcript = result[0]?.transcript || '';
        if (result.isFinal) {
          const piece = transcript.trim();
          if (piece) {
            finalBuffer += (finalBuffer ? ' ' : '') + piece;
            if (params.continuous) {
              latestInterim = '';
              params.onFinal(piece);
            }
          }
        } else {
          interim += transcript;
        }
      }
      latestInterim = interim.trim();
      if (!params.continuous && finalBuffer) {
        emitTurnFinal(finalBuffer);
        finalBuffer = '';
        try {
          rec.stop();
        } catch {
          // ignore
        }
        return;
      }
      params.onInterim?.(latestInterim);

      // Fast-silence auto-commit so responses feel instant instead of waiting 1.5s–2s
      const commitMs = params.silenceCommitMs ?? 0;
      if (!params.continuous && commitMs > 0 && latestInterim && !emittedFinal && !cancelledByUser) {
        clearSilenceTimer();
        silenceTimer = window.setTimeout(() => {
          if (rec !== currentRec || emittedFinal || cancelledByUser) return;
          const phrase = latestInterim;
          latestInterim = '';
          emitTurnFinal(phrase);
          try {
            rec.stop();
          } catch {
            // ignore
          }
        }, commitMs);
      }
    };

    commitPendingInterim = () => {
      if (cancelledByUser || !latestInterim.trim()) return;
      const pending = latestInterim.trim();
      latestInterim = '';
      if (params.continuous) {
        params.onFinal(pending);
      } else if (!emittedFinal) {
        emitTurnFinal(pending);
      }
    };

    rec.onend = () => {
      if (rec !== currentRec) return;
      clearSilenceTimer();
      // Chromium frequently ends Urdu dictation without setting isFinal — commit pending interim instead of discarding it!
      if (!cancelledByUser && latestInterim.trim()) {
        commitPendingInterim?.();
      }
      commitPendingInterim = null;
      params.onEnd?.();
    };

    try {
      rec.start();
    } catch {
      clearSilenceTimer();
      params.onError?.('start_failed');
    }
  };

  launch(getVoiceLocale(params.lang));

  return {
    stop: () => {
      stoppedByUser = true;
      clearSilenceTimer();
      // Immediately flush any spoken Urdu interim words when user taps Stop
      commitPendingInterim?.();
      try {
        currentRec?.stop();
      } catch {
        // ignore
      }
    },
    cancel: () => {
      stoppedByUser = true;
      cancelledByUser = true;
      commitPendingInterim = null;
      clearSilenceTimer();
      try {
        currentRec?.stop();
      } catch {
        // ignore
      }
    },
  };
}

/**
 * Fallback voice capture via MediaRecorder -> KHOJ server-side Gemini transcription.
 * Supports optional automatic silence detection (VAD) for hands-free continuous chat.
 */
export function startCloudAudioCapture(params: {
  lang: Language;
  autoStopOnSilence?: boolean;
  silenceMs?: number;
  onStart?: () => void;
  onTranscribing?: () => void;
  onFinal: (text: string) => void;
  onError?: (code: string) => void;
  onEnd?: () => void;
}): RecognitionHandle | null {
  if (!isMediaRecorderSupported()) {
    params.onError?.('unsupported');
    return null;
  }

  let recorder: MediaRecorder | null = null;
  let stream: MediaStream | null = null;
  let audioCtx: AudioContext | null = null;
  let vadTimer: number | null = null;
  let cancelled = false;
  const chunks: Blob[] = [];

  const cleanup = () => {
    if (vadTimer !== null) {
      window.clearInterval(vadTimer);
      vadTimer = null;
    }
    if (audioCtx) {
      audioCtx.close().catch(() => {});
      audioCtx = null;
    }
    stream?.getTracks().forEach((t) => t.stop());
    stream = null;
    recorder = null;
  };

  const stopRecorder = () => {
    if (recorder && recorder.state !== 'inactive') {
      try {
        recorder.stop();
      } catch {
        cleanup();
      }
    }
  };

  navigator.mediaDevices
    .getUserMedia({ audio: true })
    .then((mediaStream) => {
      if (cancelled) {
        mediaStream.getTracks().forEach((t) => t.stop());
        return;
      }
      stream = mediaStream;
      const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/webm')
          ? 'audio/webm'
          : MediaRecorder.isTypeSupported('audio/mp4')
            ? 'audio/mp4'
            : '';
      recorder = mimeType ? new MediaRecorder(mediaStream, { mimeType }) : new MediaRecorder(mediaStream);
      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunks.push(ev.data);
      };
      recorder.onstop = async () => {
        const type = recorder?.mimeType || 'audio/webm';
        cleanup();
        if (cancelled || chunks.length === 0) {
          params.onEnd?.();
          return;
        }
        params.onTranscribing?.();
        try {
          const blob = new Blob(chunks, { type });
          const reader = new FileReader();
          const base64 = await new Promise<string>((resolve, reject) => {
            reader.onload = () => resolve(String(reader.result || ''));
            reader.onerror = () => reject(new Error('read_failed'));
            reader.readAsDataURL(blob);
          });
          const res = await apiFetch<{ transcript: string }>('/voice/transcribe', {
            method: 'POST',
            body: { audioBase64: base64, mimeType: type, lang: params.lang },
          });
          if (res.transcript?.trim()) {
            params.onFinal(res.transcript.trim());
          } else {
            params.onError?.('no-speech');
          }
        } catch (err) {
          if (err instanceof ApiError && err.code === 'TRANSCRIBE_BILLING_REQUIRED') {
            params.onError?.('billing_required');
          } else if (err instanceof ApiError && err.status === 503) {
            params.onError?.('unavailable');
          } else {
            params.onError?.('cloud_failed');
          }
        } finally {
          params.onEnd?.();
        }
      };

      // Optional lightweight Web Audio VAD for automatic end-of-turn stop in continuous chat
      if (params.autoStopOnSilence && typeof AudioContext !== 'undefined') {
        try {
          audioCtx = new AudioContext();
          const source = audioCtx.createMediaStreamSource(mediaStream);
          const analyser = audioCtx.createAnalyser();
          analyser.fftSize = 512;
          source.connect(analyser);
          const data = new Uint8Array(analyser.frequencyBinCount);
          const silenceLimit = params.silenceMs ?? 1100;
          const startedAt = Date.now();
          let sawSpeech = false;
          let lastVoiceAt = Date.now();

          vadTimer = window.setInterval(() => {
            if (!recorder || recorder.state !== 'recording') return;
            analyser.getByteTimeDomainData(data);
            let sum = 0;
            for (let i = 0; i < data.length; i += 1) {
              const v = (data[i] - 128) / 128;
              sum += v * v;
            }
            const rms = Math.sqrt(sum / data.length);
            const now = Date.now();
            if (rms > 0.032) {
              sawSpeech = true;
              lastVoiceAt = now;
            } else if (sawSpeech && now - lastVoiceAt >= silenceLimit) {
              stopRecorder();
            } else if (!sawSpeech && now - startedAt >= 6500) {
              // No speech detected after 6.5s — stop cleanly
              cancelled = true;
              stopRecorder();
              params.onError?.('no-speech');
            }
          }, 120);
        } catch {
          // If AudioContext fails, fall back to manual stop gracefully
        }
      }

      recorder.start();
      params.onStart?.();
    })
    .catch((err) => {
      cleanup();
      const name = err instanceof Error ? err.name : '';
      params.onError?.(name === 'NotAllowedError' ? 'not-allowed' : 'start_failed');
      params.onEnd?.();
    });

  return {
    stop: () => {
      if (recorder && recorder.state !== 'inactive') {
        stopRecorder();
      } else {
        cancelled = true;
        cleanup();
        params.onEnd?.();
      }
    },
    cancel: () => {
      cancelled = true;
      if (recorder && recorder.state !== 'inactive') {
        stopRecorder();
      } else {
        cleanup();
        params.onEnd?.();
      }
    },
  };
}
