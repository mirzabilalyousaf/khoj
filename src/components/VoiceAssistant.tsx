import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  Check,
  Copy,
  Loader2,
  Mic,
  MicOff,
  Phone,
  Repeat,
  RotateCcw,
  Send,
  Sparkles,
  Square,
  Trash2,
  Volume2,
  VolumeX,
  X,
  Zap,
} from 'lucide-react';
import type { Language } from '../i18n';
import { apiFetch } from '../lib/api';
import { KhojBotAvatar, type BotVisualState } from './KhojBotAvatar';
import {
  detectTextLanguage,
  detectVoiceEnvironment,
  isMediaRecorderSupported,
  isSpeechRecognitionSupported,
  isSpeechSynthesisSupported,
  loadVoicePrefs,
  preloadVoices,
  saveVoicePrefs,
  speakText,
  startCloudAudioCapture,
  startVoiceRecognition,
  stopSpeaking,
  type RecognitionHandle,
  type SpeechRate,
} from '../lib/voice';

export type AssistantSectionTarget =
  | 'cases'
  | 'intake'
  | 'referrals'
  | 'tasks'
  | 'approvals'
  | 'analytics'
  | 'directory'
  | 'institutions'
  | 'agents'
  | 'audit'
  | 'users'
  | 'public'
  | 'partner';

export type PublicTabTarget = 'alerts' | 'report' | 'spotted' | 'status' | 'partner' | 'impact' | 'privacy';

export interface AssistantSummaryStats {
  assignedCases?: number;
  reportsAwaiting?: number;
  evidenceAwaiting?: number;
  tasksInProgress?: number;
  referralsAwaiting?: number;
  pendingApprovals?: number;
}

interface VoiceAssistantProps {
  lang: Language;
  onSetLang: (next: Language) => void;
  onSetTheme: (dark: boolean) => void;
  onToggleTheme: () => void;
  onNavigate: (section: AssistantSectionTarget) => void;
  onOpenPublicTab: (tab: PublicTabTarget, step?: 1 | 2 | 3 | 4) => void;
  onOpenAuth: () => void;
  onOpenPalette: () => void;
  onToggleSidebar: () => void;
  isSignedIn: boolean;
  userRole?: string | null;
  summary?: AssistantSummaryStats | null;
}

interface MessageAction {
  label: string;
  onRun: () => void;
}

interface AssistantMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  lang: Language;
  showHelplines?: boolean;
  stats?: { label: string; value: number }[];
  actions?: MessageAction[];
}

const HELPLINES = [
  { labelEn: 'Police', labelUr: 'پولیس', num: '15' },
  { labelEn: 'Rescue', labelUr: 'ریسکیو', num: '1122' },
  { labelEn: 'Edhi', labelUr: 'ایدھی', num: '115' },
  { labelEn: 'Chhipa', labelUr: 'چھیپا', num: '1020' },
  { labelEn: 'Zainab Alert', labelUr: 'زینب الرٹ', num: '1099' },
  { labelEn: 'Child Welfare', labelUr: 'چائلڈ ویلفیئر', num: '1121' },
];

const QUICK_PROMPTS: Record<Language, string[]> = {
  en: [
    'Open report form',
    'I spotted someone',
    'Hospital directory',
    'Analytics & SLA',
    'Check case status',
    'Emergency helplines',
    'Switch to Urdu',
  ],
  ur: [
    'رپورٹ فارم کھولو',
    'کسی کو دیکھا ہے',
    'ہسپتال ڈائریکٹری',
    'تجزیہ اور SLA',
    'کیس کی صورتحال دیکھیں',
    'ہنگامی نمبر بتائیں',
    'Switch to English',
  ],
};

const RATE_OPTIONS: { value: SpeechRate; label: string }[] = [
  { value: 0.85, label: '0.85x' },
  { value: 1.0, label: '1x' },
  { value: 1.15, label: '1.15x' },
];

function matchesAny(text: string, patterns: string[]): boolean {
  return patterns.some((p) => text.includes(p));
}

function WaveBars({ active, colorClass }: { active: boolean; colorClass: string }) {
  return (
    <span className="inline-flex items-end gap-[2px] h-3.5" aria-hidden="true">
      {[0, 1, 2, 3].map((idx) => (
        <span
          key={idx}
          className={`w-[2.5px] rounded-full ${colorClass} ${active ? 'voice-wave-bar' : 'h-1.5 opacity-60'}`}
          style={active ? { animationDelay: `${idx * 110}ms` } : undefined}
        />
      ))}
    </span>
  );
}

export function VoiceAssistant({
  lang,
  onSetLang,
  onSetTheme,
  onToggleTheme,
  onNavigate,
  onOpenPublicTab,
  onOpenAuth,
  onOpenPalette,
  onToggleSidebar,
  isSignedIn,
  userRole,
  summary,
}: VoiceAssistantProps) {
  const [open, setOpen] = useState(false);
  const [voiceLang, setVoiceLang] = useState<Language>(lang);
  const [listening, setListening] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [thinking, setThinking] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [liveSession, setLiveSession] = useState(false);
  const [ttsEngine, setTtsEngine] = useState<'neural' | 'browser' | null>(null);
  const [useCloudMic, setUseCloudMic] = useState(false);
  const [prefs, setPrefs] = useState(() => loadVoicePrefs());
  const [interim, setInterim] = useState('');
  const [textInput, setTextInput] = useState('');
  const [errorNote, setErrorNote] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [messages, setMessages] = useState<AssistantMessage[]>([]);

  const recRef = useRef<RecognitionHandle | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);
  const resumeTimerRef = useRef<number | null>(null);
  const chatAbortRef = useRef<AbortController | null>(null);
  const noSpeechRetriesRef = useRef(0);
  const openRef = useRef(open);
  const liveSessionRef = useRef(liveSession);
  const voiceLangRef = useRef(voiceLang);
  const prefsRef = useRef(prefs);
  const messagesRef = useRef(messages);
  const useCloudMicRef = useRef(useCloudMic);
  const cloudActiveRef = useRef(false);
  const startTurnRef = useRef<() => void>(() => {});
  const voiceEnv = detectVoiceEnvironment();
  const speechSupported = voiceEnv.hasSpeechRecognition;
  const cloudMicSupported = voiceEnv.hasMediaRecorder;
  const synthSupported = isSpeechSynthesisSupported();

  openRef.current = open;
  liveSessionRef.current = liveSession;
  voiceLangRef.current = voiceLang;
  prefsRef.current = prefs;
  messagesRef.current = messages;
  useCloudMicRef.current = useCloudMic;

  const clearResumeTimer = useCallback(() => {
    if (resumeTimerRef.current !== null) {
      window.clearTimeout(resumeTimerRef.current);
      resumeTimerRef.current = null;
    }
  }, []);

  const stopAllVoice = useCallback(() => {
    clearResumeTimer();
    liveSessionRef.current = false;
    setLiveSession(false);
    noSpeechRetriesRef.current = 0;
    if (chatAbortRef.current) {
      chatAbortRef.current.abort();
      chatAbortRef.current = null;
    }
    cloudActiveRef.current = false;
    if (recRef.current?.cancel) {
      recRef.current.cancel();
    } else {
      recRef.current?.stop();
    }
    recRef.current = null;
    stopSpeaking();
    setListening(false);
    setTranscribing(false);
    setThinking(false);
    setSpeaking(false);
    setInterim('');
  }, [clearResumeTimer]);

  const scheduleNextTurn = useCallback(
    (delayMs = 260) => {
      clearResumeTimer();
      if (!openRef.current || !liveSessionRef.current || !prefsRef.current.continuousChat) return;
      resumeTimerRef.current = window.setTimeout(() => {
        if (!openRef.current || !liveSessionRef.current || !prefsRef.current.continuousChat) return;
        startTurnRef.current();
      }, delayMs);
    },
    [clearResumeTimer],
  );

  // Preload browser speech voices immediately for zero-delay first reply
  useEffect(() => {
    preloadVoices();
  }, []);

  // Keep voice language synced when app header toggle changes
  useEffect(() => {
    setVoiceLang(lang);
  }, [lang]);

  // Persist voice preferences (rate/mute/continuous/mode only; never persist chat text)
  useEffect(() => {
    saveVoicePrefs(prefs);
  }, [prefs]);

  // Global keyboard shortcut: Alt+V toggles the Voice Assistant
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey && e.key.toLowerCase() === 'v') {
        e.preventDefault();
        setOpen((prev) => !prev);
      } else if (e.key === 'Escape' && open) {
        stopAllVoice();
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, stopAllVoice]);

  const makeWelcomeMessage = useCallback(
    (targetLang: Language): AssistantMessage => ({
      id: `welcome-${Date.now()}`,
      role: 'assistant',
      lang: targetLang,
      text:
        targetLang === 'ur'
          ? 'السلام علیکم! میں کھوج وائس اسسٹنٹ ہوں۔ اب آپ مسلسل بات چیت کر سکتے ہیں — بولیں یا لکھیں، میں اردو، رومن اردو یا انگریزی میں فوراً جواب دوں گا۔'
          : 'Welcome! I am the KHOJ Voice Assistant. Continuous chat is ready — speak or type in English, Urdu, or Roman Urdu and I will keep the conversation flowing.',
      actions:
        targetLang === 'ur'
          ? [
              { label: 'رپورٹ شروع کریں', onRun: () => { onOpenPublicTab('report', 1); onNavigate('public'); } },
              { label: 'کسی کو دیکھا؟', onRun: () => { onOpenPublicTab('spotted'); onNavigate('public'); } },
            ]
          : [
              { label: 'Start report', onRun: () => { onOpenPublicTab('report', 1); onNavigate('public'); } },
              { label: 'Spotted someone', onRun: () => { onOpenPublicTab('spotted'); onNavigate('public'); } },
            ],
    }),
    [onNavigate, onOpenPublicTab],
  );

  // Seed bilingual welcome message on first open
  useEffect(() => {
    if (open && messages.length === 0) {
      setMessages([makeWelcomeMessage(voiceLang)]);
    }
  }, [open, messages.length, voiceLang, makeWelcomeMessage]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, interim, thinking]);

  useEffect(() => {
    const onOpenVoice = () => setOpen(true);
    window.addEventListener('khoj:open-voice', onOpenVoice);
    return () => {
      window.removeEventListener('khoj:open-voice', onOpenVoice);
      stopAllVoice();
    };
  }, [stopAllVoice]);

  const speakMessage = (
    text: string,
    targetLang: Language,
    opts?: { autoContinue?: boolean },
  ) => {
    speakText(text, targetLang, {
      rate: prefsRef.current.rate,
      mode: prefsRef.current.voiceMode,
      onStart: () => setSpeaking(true),
      onEnd: () => {
        setSpeaking(false);
        if (opts?.autoContinue) {
          scheduleNextTurn(240);
        }
      },
      onEngine: (eng) => setTtsEngine(eng),
    });
  };

  const reply = (
    text: string,
    opts?: {
      targetLang?: Language;
      showHelplines?: boolean;
      stats?: { label: string; value: number }[];
      actions?: MessageAction[];
      forceSpeak?: boolean;
      keepListening?: boolean;
    },
  ) => {
    const speakLang = opts?.targetLang ?? voiceLangRef.current;
    const shouldContinue = opts?.keepListening ?? true;
    setMessages((prev) => [
      ...prev.slice(-59),
      {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}-a`,
        role: 'assistant',
        text,
        lang: speakLang,
        showHelplines: opts?.showHelplines,
        stats: opts?.stats,
        actions: opts?.actions,
      },
    ]);
    if (!prefsRef.current.muted || opts?.forceSpeak) {
      speakMessage(text, speakLang, { autoContinue: shouldContinue });
    } else if (shouldContinue) {
      scheduleNextTurn(260);
    }
  };

  const copyMessage = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId(null), 1400);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleCommand = (rawText: string) => {
    const cleaned = rawText.trim();
    if (!cleaned) return;
    clearResumeTimer();
    noSpeechRetriesRef.current = 0;

    if (chatAbortRef.current) {
      chatAbortRef.current.abort();
      chatAbortRef.current = null;
    }
    setThinking(false);

    const detectedLang = detectTextLanguage(cleaned, voiceLangRef.current);
    const q = cleaned.toLowerCase();
    const priorHistory = messagesRef.current
      .slice(-8)
      .map((m) => ({ role: m.role, text: m.text.slice(0, 500) }));

    setMessages((prev) => [
      ...prev.slice(-59),
      { id: `${Date.now()}-u`, role: 'user', text: cleaned, lang: detectedLang },
    ]);
    setInterim('');
    setTextInput('');
    setErrorNote(null);

    const activeLang = detectedLang;
    if (detectedLang !== voiceLangRef.current) {
      setVoiceLang(detectedLang);
    }

    // 0. Voice exit from continuous chat
    if (
      matchesAny(q, [
        'stop listening',
        'end chat',
        'stop chat',
        'goodbye',
        'bye',
        'band karo',
        'bas karo',
        'khuda hafiz',
        'allah hafiz',
        'بند کرو',
        'رک جاؤ',
        'بس کرو',
        'اللہ حافظ',
      ])
    ) {
      liveSessionRef.current = false;
      setLiveSession(false);
      reply(
        activeLang === 'ur'
          ? 'ٹھیک ہے، مسلسل گفتگو روک دی گئی ہے۔ دوبارہ بات کرنے کے لیے "بولیں" دبائیں۔'
          : 'Okay, I stopped continuous listening. Tap Speak whenever you want to chat again.',
        { targetLang: activeLang, keepListening: false },
      );
      return;
    }

    // 1. Repeat last assistant message
    if (matchesAny(q, ['repeat', 'say again', 'dobara', 'phir se', 'دوبارہ', 'پھر سے'])) {
      const last = [...messagesRef.current].reverse().find((m) => m.role === 'assistant');
      if (last) {
        speakMessage(last.text, last.lang, { autoContinue: true });
        return;
      }
    }

    // 2. Mute / unmute voice replies
    if (matchesAny(q, ['mute', 'be quiet', 'silent', 'khamosh', 'chup', 'خاموش', 'میوٹ'])) {
      stopSpeaking();
      setSpeaking(false);
      setPrefs((p) => ({ ...p, muted: true }));
      setMessages((prev) => [
        ...prev.slice(-59),
        {
          id: `${Date.now()}-m`,
          role: 'assistant',
          lang: activeLang,
          text: activeLang === 'ur' ? 'آواز بند کر دی گئی ہے۔ صرف تحریری جواب ملے گا۔' : 'Voice replies muted. I will respond in text only.',
        },
      ]);
      scheduleNextTurn(260);
      return;
    }
    if (matchesAny(q, ['unmute', 'speak out', 'awaz kholo', 'bol kar batao', 'آواز کھولو'])) {
      setPrefs((p) => ({ ...p, muted: false }));
      reply(activeLang === 'ur' ? 'آواز دوبارہ چالو کر دی گئی ہے۔' : 'Voice replies enabled.', {
        targetLang: activeLang,
        forceSpeak: true,
      });
      return;
    }

    // 3. Language switch
    if (matchesAny(q, ['switch to urdu', 'urdu mode', 'urdu mein', 'urdu me', 'urdu karo', 'اردو میں', 'اردو کرو'])) {
      setVoiceLang('ur');
      onSetLang('ur');
      reply('ٹھیک ہے، اب کھوج مکمل اردو اور دائیں سے بائیں (RTL) انداز میں ہے۔ آپ کیا کرنا چاہتے ہیں؟', {
        targetLang: 'ur',
      });
      return;
    }
    if (matchesAny(q, ['switch to english', 'english mode', 'english mein', 'english me', 'انگریزی', 'انگلش'])) {
      setVoiceLang('en');
      onSetLang('en');
      reply('Switched to English. How can I help you navigate KHOJ?', { targetLang: 'en' });
      return;
    }

    // 4. Explicit theme commands
    if (matchesAny(q, ['dark mode', 'night mode', 'andhera', 'ڈارک'])) {
      onSetTheme(true);
      reply(activeLang === 'ur' ? 'ڈارک موڈ چالو کر دیا گیا ہے۔' : 'Dark theme enabled.', { targetLang: activeLang });
      return;
    }
    if (matchesAny(q, ['light mode', 'day mode', 'roshni', 'لائٹ موڈ'])) {
      onSetTheme(false);
      reply(activeLang === 'ur' ? 'لائٹ موڈ چالو کر دیا گیا ہے۔' : 'Light theme enabled.', { targetLang: activeLang });
      return;
    }
    if (matchesAny(q, ['toggle theme', 'switch theme', 'theme badlo', 'تھیم'])) {
      onToggleTheme();
      reply(activeLang === 'ur' ? 'تھیم تبدیل کر دی گئی ہے۔' : 'Display theme updated.', { targetLang: activeLang });
      return;
    }

    // 5. Global UI actions (command palette / sidebar)
    if (matchesAny(q, ['search', 'command palette', 'find case', 'تلاش'])) {
      onOpenPalette();
      reply(
        activeLang === 'ur'
          ? 'فوری تلاش (Command Palette) کھول دی گئی ہے۔'
          : 'Opened quick search. Type any section or case reference.',
        { targetLang: activeLang },
      );
      return;
    }
    if (matchesAny(q, ['sidebar', 'collapse', 'expand menu', 'سائیڈ بار'])) {
      onToggleSidebar();
      reply(activeLang === 'ur' ? 'سائیڈ بار کی حالت تبدیل کر دی گئی ہے۔' : 'Sidebar toggled.', {
        targetLang: activeLang,
      });
      return;
    }

    // 6. Live workspace summary / counts (signed-in staff)
    if (
      matchesAny(q, [
        'summary',
        'how many',
        'stats',
        'kitne case',
        'kitnay case',
        'pending',
        'خلاصہ',
        'کتنے کیس',
        'تعداد',
      ])
    ) {
      if (isSignedIn && summary) {
        const items = [
          { label: activeLang === 'ur' ? 'کیسز' : 'Cases', value: summary.assignedCases ?? 0 },
          { label: activeLang === 'ur' ? 'زیر التوا رپورٹس' : 'Reports', value: summary.reportsAwaiting ?? 0 },
          { label: activeLang === 'ur' ? 'ٹاسک' : 'Tasks', value: summary.tasksInProgress ?? 0 },
          { label: activeLang === 'ur' ? 'منظوریاں' : 'Approvals', value: summary.pendingApprovals ?? 0 },
        ];
        reply(
          activeLang === 'ur'
            ? `اس وقت آپ کے پاس ${items[0].value} فعال کیسز، ${items[1].value} زیرِ جائزہ رپورٹس، ${items[2].value} تصدیقی ٹاسک، اور ${items[3].value} منظوریاں ہیں۔`
            : `You currently have ${items[0].value} active cases, ${items[1].value} awaiting reports, ${items[2].value} open verification tasks, and ${items[3].value} pending approvals.`,
          {
            targetLang: activeLang,
            stats: items,
            actions: [
              { label: activeLang === 'ur' ? 'کیسز دیکھیں' : 'Open cases', onRun: () => onNavigate('cases') },
              { label: activeLang === 'ur' ? 'انٹیک دیکھیں' : 'Open intake', onRun: () => onNavigate('intake') },
            ],
          },
        );
      } else {
        reply(
          activeLang === 'ur'
            ? 'لائیو کیس تعداد دیکھنے کے لیے پہلے سائن ان کریں۔ عوام کے لیے تمام پرائیویٹ رپورٹس محفوظ رکھی جاتی ہیں۔'
            : 'Sign in as an authorized responder or supervisor to hear live case counts. Private intake records stay protected.',
          {
            targetLang: activeLang,
            actions: [{ label: activeLang === 'ur' ? 'سائن ان' : 'Sign In', onRun: onOpenAuth }],
          },
        );
      }
      return;
    }

    // 7. Emergency helplines
    if (
      matchesAny(q, [
        'emergency',
        'police',
        'rescue',
        'edhi',
        'chhipa',
        'helpline',
        '15',
        '1122',
        '115',
        '1099',
        '1020',
        '1121',
        'urgent',
        'danger',
        'khatra',
        'ہنگامی',
        'ایمرجنسی',
        'پولیس',
        'ریسکیو',
        'ایدھی',
        'چھیپا',
        'نمبر',
      ])
    ) {
      reply(
        activeLang === 'ur'
          ? 'فوری ہنگامی صورتحال میں سرکاری ہیلپ لائن پر کال کریں: پولیس 15، ریسکیو 1122، ایدھی 115، چھیپا 1020، زینب الرٹ 1099، اور چائلڈ ویلفیئر 1121۔ نیچے بٹن سے براہِ راست کال ملائی جا سکتی ہے۔'
          : 'In urgent situations, call official services immediately: Police 15, Rescue 1122, Edhi 115, Chhipa 1020, Zainab Alert 1099, or Child Welfare 1121. Tap any number below to dial.',
        { targetLang: activeLang, showHelplines: true },
      );
      return;
    }

    // 8. Spotted someone / sighting
    if (
      matchesAny(q, [
        'spotted',
        'sighting',
        'found someone',
        'i saw',
        'kisi ko dekha',
        'mil gaya',
        'dekha hai',
        'دیکھا',
        'مل گیا',
        'نشاندہی',
      ])
    ) {
      onOpenPublicTab('spotted');
      onNavigate('public');
      reply(
        activeLang === 'ur'
          ? 'میں نے "کسی کو دیکھا؟" سیکشن کھول دیا ہے۔ متعلقہ کیس چن کر مقام اور تفصیل درج کریں۔ آپ لوکیشن پن اور مائیک سے بول کر بھی لکھ سکتے ہیں۔'
          : 'I opened the Spotted Someone directory. Pick the active case to share what you observed, attach an approximate GPS pin, or dictate with the microphone.',
        { targetLang: activeLang },
      );
      return;
    }

    // 9. Check status / token lookup
    if (
      matchesAny(q, [
        'status',
        'check report',
        'track',
        'token',
        'revoke',
        'soorat',
        'صورتحال',
        'اسٹیٹس',
        'ٹوکن',
        'منسوخ',
      ])
    ) {
      onOpenPublicTab('status');
      onNavigate('public');
      reply(
        activeLang === 'ur'
          ? 'میں نے "صورتحال دیکھیں" صفحہ کھول دیا ہے۔ ریفرنس آئی ڈی اور ون ٹائم ٹوکن درج کر کے تازہ معلومات دیکھیں یا رابطے کی اجازت منسوخ کریں۔'
          : 'I opened Check Status. Enter your reference ID and one-time verification token to view approved updates or revoke direct-contact permission.',
        { targetLang: activeLang },
      );
      return;
    }

    // 9b. Search by picture / photo lookup
    if (
      matchesAny(q, [
        'photo search',
        'picture search',
        'find by photo',
        'find by picture',
        'search by photo',
        'search by picture',
        'tasveer se',
        'taswir se',
        'pic se',
        'photo se',
        'تصویر سے',
      ])
    ) {
      onOpenPublicTab('spotted');
      onNavigate('public');
      reply(
        activeLang === 'ur'
          ? 'میں نے تصویر سے تلاش والا صفحہ کھول دیا ہے۔ اوپر تصویر اپلوڈ یا کیمرہ سے لیں تاکہ ممکنہ مماثل کیسز مل سکیں۔'
          : 'I opened Find Case by Picture. Upload or capture a photo at the top to search active cases using non-biometric visual cues.',
        { targetLang: activeLang },
      );
      return;
    }

    // 9c. Community, Volunteer, Impact & City Alerts
    if (
      matchesAny(q, [
        'community',
        'impact',
        'transparency',
        'volunteer',
        'subscribe',
        'city alert',
        'razakar',
        'shafafiyat',
        'رضاکار',
        'شفافیت',
        'کمیونٹی',
      ])
    ) {
      onOpenPublicTab('impact');
      onNavigate('public');
      reply(
        activeLang === 'ur'
          ? 'میں نے کمیونٹی اور شفافیت والا صفحہ کھول دیا ہے جہاں آپ لائیو اعداد و شمار دیکھ سکتے ہیں، رضاکار بن سکتے ہیں یا سٹی الرٹس سبسکرائب کر سکتے ہیں۔'
          : 'I opened Community & Impact, where you can view live anonymized stats, apply as a volunteer, or subscribe to city-wise alerts.',
        { targetLang: activeLang },
      );
      return;
    }

    // 10. Specific report wizard steps
    if (matchesAny(q, ['step 3', 'narrative', 'dictat', 'bol kar', 'تیسرا مرحلہ', 'واقعہ لکھو'])) {
      onOpenPublicTab('report', 3);
      onNavigate('public');
      reply(
        activeLang === 'ur'
          ? 'رپورٹ فارم کا تیسرا مرحلہ کھول دیا گیا ہے۔ مائیک بٹن دبا کر واقعہ اردو یا انگریزی میں بول کر درج کریں۔'
          : 'Opened Step 3 of the report form. Tap the Dictate button to speak your narrative in English or Urdu.',
        { targetLang: activeLang },
      );
      return;
    }
    if (matchesAny(q, ['step 2', 'location', 'dusr', 'دوسرا مرحلہ'])) {
      onOpenPublicTab('report', 2);
      onNavigate('public');
      reply(
        activeLang === 'ur'
          ? 'رپورٹ فارم کا دوسرا مرحلہ (فرد اور مقام) کھول دیا گیا ہے۔'
          : 'Opened Step 2 (Subject & last-known area).',
        { targetLang: activeLang },
      );
      return;
    }

    // 11. Submit report / public intake
    if (
      matchesAny(q, [
        'report',
        'missing',
        'submit',
        'gumshuda',
        'report darj',
        'رپورٹ',
        'گمشدہ',
        'درج',
      ])
    ) {
      onOpenPublicTab('report', 1);
      onNavigate('public');
      reply(
        activeLang === 'ur'
          ? 'رپورٹ فارم کھول دیا گیا ہے۔ آپ کا نامکمل مسودہ اس ڈیوائس پر خودبخود محفوظ ہوتا ہے، اور نامعلوم معلومات کو خالی چھوڑنا بالکل محفوظ ہے۔'
          : 'I opened the missing-person report form. Unsent drafts save automatically on this device, and unknown details are always allowed.',
        {
          targetLang: activeLang,
          actions: [
            { label: activeLang === 'ur' ? 'واقعہ بول کر لکھیں' : 'Jump to dictation', onRun: () => { onOpenPublicTab('report', 3); onNavigate('public'); } },
          ],
        },
      );
      return;
    }

    // 12. How KHOJ works / safety / privacy guide
    if (matchesAny(q, ['how', 'work', 'privacy', 'safe', 'help', 'kaise', 'پرائیویسی', 'حفاظت', 'مدد', 'کیسے'])) {
      onOpenPublicTab('privacy');
      onNavigate('public');
      reply(
        activeLang === 'ur'
          ? 'کھوج انسانی نگرانی میں کام کرنے والا کوآرڈینیشن پلیٹ فارم ہے۔ فون نمبرز عوامی طور پر ظاہر نہیں ہوتے، ٹوکنز SHA-256 سے محفوظ ہوتے ہیں، اور بچوں کی شناخت خودکار طور پر محدود رکھی جاتی ہے۔'
          : 'KHOJ is a human-supervised coordination layer. Phone numbers stay hidden publicly, status tokens are SHA-256 hashed, and minor identities are automatically minimized.',
        {
          targetLang: activeLang,
          actions: [
            { label: activeLang === 'ur' ? 'ہنگامی نمبر' : 'Emergency numbers', onRun: () => handleCommand(activeLang === 'ur' ? 'ہنگامی نمبر بتائیں' : 'Emergency helplines') },
          ],
        },
      );
      return;
    }

    // 13. Partner portal / institutions
    if (matchesAny(q, ['institution', 'org', 'ادارے'])) {
      onNavigate('institutions');
      reply(activeLang === 'ur' ? 'اداروں کی فہرست کھول دی گئی ہے۔' : 'I opened Institutions.', {
        targetLang: activeLang,
      });
      return;
    }
    if (matchesAny(q, ['partner', 'hospital', 'shelter', 'ngo', 'پارٹنر', 'ہسپتال', 'ادارہ'])) {
      if (isSignedIn) {
        onNavigate('partner');
      } else {
        onOpenPublicTab('partner');
        onNavigate('public');
      }
      reply(
        activeLang === 'ur'
          ? isSignedIn
            ? 'پارٹنر پورٹل کھول دیا گیا ہے۔'
            : 'پارٹنر ادارے کی درخواست کا فارم کھول دیا گیا ہے۔'
          : isSignedIn
            ? 'I opened the Partner Portal.'
            : 'I opened the Partner Institution application form.',
        { targetLang: activeLang },
      );
      return;
    }

    // 14. Sign in / account
    if (matchesAny(q, ['sign in', 'login', 'account', 'register', 'سائن ان', 'لاگ ان', 'اکاؤنٹ'])) {
      onOpenAuth();
      reply(activeLang === 'ur' ? 'سائن ان ونڈو کھول دی گئی ہے۔' : 'I opened the sign-in dialog.', {
        targetLang: activeLang,
      });
      return;
    }

    // 15. Complete workspace navigation
    if (matchesAny(q, ['intake', 'queue', 'انٹیک'])) {
      onNavigate('intake');
      reply(activeLang === 'ur' ? 'رپورٹ انٹیک کھول دیا گیا ہے۔' : 'I opened Report Intake.', { targetLang: activeLang });
      return;
    }
    if (matchesAny(q, ['agent', 'ai', 'ایجنٹ'])) {
      onNavigate('agents');
      reply(activeLang === 'ur' ? 'ایجنٹ مانیٹرنگ کھول دی گئی ہے۔' : 'I opened Agent Monitoring.', { targetLang: activeLang });
      return;
    }
    if (matchesAny(q, ['user', 'access', 'role', 'صارفین'])) {
      onNavigate('users');
      reply(activeLang === 'ur' ? 'صارفین اور رسائی کا صفحہ کھول دیا گیا ہے۔' : 'I opened Users & Access.', { targetLang: activeLang });
      return;
    }
    if (matchesAny(q, ['case', 'dashboard', 'workspace', 'کیس', 'ڈیش بورڈ'])) {
      onNavigate('cases');
      reply(activeLang === 'ur' ? 'کیس انٹیلیجنس ورک اسپیس کھول دیا گیا ہے۔' : 'I opened Case Intelligence.', { targetLang: activeLang });
      return;
    }
    if (matchesAny(q, ['task', 'ٹاسک'])) {
      onNavigate('tasks');
      reply(activeLang === 'ur' ? 'تصدیقی ٹاسک کھول دیے گئے ہیں۔' : 'I opened Verification Tasks.', { targetLang: activeLang });
      return;
    }
    if (matchesAny(q, ['approval', 'approve', 'منظوری'])) {
      onNavigate('approvals');
      reply(activeLang === 'ur' ? 'منظوری کی قطار کھول دی گئی ہے۔' : 'I opened the Approval Queue.', { targetLang: activeLang });
      return;
    }
    if (matchesAny(q, ['referral', 'ریفرل'])) {
      onNavigate('referrals');
      reply(activeLang === 'ur' ? 'ریفرلز کی فہرست کھول دی گئی ہے۔' : 'I opened Referrals.', { targetLang: activeLang });
      return;
    }
    if (matchesAny(q, ['audit', 'history', 'آڈٹ', 'ہسٹری'])) {
      onNavigate('audit');
      reply(activeLang === 'ur' ? 'آڈٹ ہسٹری کھول دی گئی ہے۔' : 'I opened Audit History.', { targetLang: activeLang });
      return;
    }
    if (matchesAny(q, ['analytic', 'hotspot', 'trend', 'sla', 'reminder', 'overdue', 'tajzia', 'تجزیہ', 'رپورٹنگ', 'یاد دہانی'])) {
      onNavigate('analytics');
      reply(
        activeLang === 'ur'
          ? 'تجزیہ، ہاٹ اسپاٹ میپ اور SLA ریمائنڈر ڈیش بورڈ کھول دیا گیا ہے۔'
          : 'I opened Analytics, Hotspot Map & SLA Reminders.',
        { targetLang: activeLang },
      );
      return;
    }
    if (matchesAny(q, ['directory', 'center', 'centres', 'hospital list', 'rescue center', 'ڈائریکٹری', 'ہسپتال لسٹ', 'مراکز'])) {
      onNavigate('directory');
      reply(
        activeLang === 'ur'
          ? 'پاکستان ایمرجنسی، ہسپتال اور ایدھی/ریسکیو ڈائریکٹری کھول دی گئی ہے۔'
          : 'I opened the Pakistan Emergency, Hospital & Rescue Directory.',
        { targetLang: activeLang },
      );
      return;
    }
    if (matchesAny(q, ['test voice', 'voice test', 'awaz test', 'آواز ٹیسٹ', 'ٹیسٹ'])) {
      reply(
        activeLang === 'ur'
          ? 'السلام علیکم! کھوج اردو وائس اسسٹنٹ مکمل طور پر فعال ہے۔ آپ رپورٹ، نشاندہی یا ہنگامی مدد کے لیے بول سکتے ہیں۔'
          : 'Hello! The KHOJ bilingual voice assistant is working clearly.',
        { targetLang: activeLang, forceSpeak: true },
      );
      return;
    }

    // Conversational fallback: call fast Gemini /voice/chat with full recent history
    // so continuous chatting works naturally in English, Urdu, or Roman Urdu
    const controller = new AbortController();
    chatAbortRef.current = controller;
    setThinking(true);
    apiFetch<{ reply: string }>('/voice/chat', {
      method: 'POST',
      body: { message: cleaned, lang: activeLang, history: priorHistory },
      signal: controller.signal,
    })
      .then((res) => {
        if (chatAbortRef.current !== controller) return;
        chatAbortRef.current = null;
        setThinking(false);
        if (res?.reply?.trim()) {
          reply(res.reply.trim(), { targetLang: activeLang });
          return;
        }
        throw new Error('empty_reply');
      })
      .catch((err) => {
        if (controller.signal.aborted || chatAbortRef.current !== controller) return;
        chatAbortRef.current = null;
        setThinking(false);
        void err;
        reply(
          activeLang === 'ur'
            ? 'میں نے آپ کی بات سن لی۔ آپ نیچے بٹن دبا سکتے ہیں یا کہہ سکتے ہیں: "رپورٹ فارم کھولو"، "کسی کو دیکھا ہے"، "صورتحال دیکھیں"، یا "ہنگامی نمبر بتائیں"۔'
            : 'I heard you. Use a quick action below or try saying: "Open report form", "I spotted someone", "Check status", or "Emergency helplines".',
          {
            targetLang: activeLang,
            actions:
              activeLang === 'ur'
                ? [
                    { label: 'رپورٹ فارم', onRun: () => { onOpenPublicTab('report', 1); onNavigate('public'); } },
                    { label: 'ہنگامی نمبر', onRun: () => handleCommand('ہنگامی نمبر بتائیں') },
                  ]
                : [
                    { label: 'Report form', onRun: () => { onOpenPublicTab('report', 1); onNavigate('public'); } },
                    { label: 'Helplines', onRun: () => handleCommand('Emergency helplines') },
                  ],
          },
        );
      });
  };

  const startCloudCapture = (allowBrowserFallback = true) => {
    clearResumeTimer();
    setErrorNote(null);
    stopSpeaking();
    setSpeaking(false);
    setInterim('');
    const currentLang = voiceLangRef.current;
    const isContinuous = prefsRef.current.continuousChat && liveSessionRef.current;
    cloudActiveRef.current = true;
    const handle = startCloudAudioCapture({
      lang: currentLang,
      autoStopOnSilence: isContinuous,
      silenceMs: 950,
      onStart: () => {
        setListening(true);
        setTranscribing(false);
      },
      onTranscribing: () => {
        cloudActiveRef.current = false;
        setListening(false);
        setTranscribing(true);
      },
      onFinal: (txt) => {
        cloudActiveRef.current = false;
        setListening(false);
        setTranscribing(false);
        handleCommand(txt);
      },
      onError: (code) => {
        cloudActiveRef.current = false;
        setListening(false);
        setTranscribing(false);
        if (code === 'not-allowed') {
          liveSessionRef.current = false;
          setLiveSession(false);
          setErrorNote(
            currentLang === 'ur'
              ? 'مائیکروفون کی اجازت نہیں ملی۔ براؤزر سیٹنگز میں مائیک allow کریں۔'
              : 'Microphone permission denied. Allow mic access in your browser settings.',
          );
        } else if (code === 'billing_required' || (code === 'unavailable' && allowBrowserFallback && speechSupported)) {
          // Server HD transcription is unavailable/unbilled — switch to live free browser Urdu mic cleanly
          setUseCloudMic(false);
          useCloudMicRef.current = false;
          liveSessionRef.current = false;
          setLiveSession(false);
          setErrorNote(
            currentLang === 'ur'
              ? 'سرور HD ٹرانسکرپشن کے لیے Settings > Secrets میں billing-enabled Gemini key ضروری ہے۔ اب براؤزر کا لائیو اردو مائیک (مفت) فعال ہے — بولیں!'
              : 'Server HD transcription needs a billing-enabled Gemini key in Settings > Secrets. Switched to live browser speech — speak now!',
          );
          if (allowBrowserFallback && speechSupported) {
            startBrowserListening(false);
          }
        } else if (code === 'no-speech') {
          if (liveSessionRef.current && noSpeechRetriesRef.current < 2) {
            noSpeechRetriesRef.current += 1;
            scheduleNextTurn(300);
          } else {
            liveSessionRef.current = false;
            setLiveSession(false);
            setErrorNote(
              currentLang === 'ur'
                ? 'کوئی آواز سنائی نہیں دی — دوبارہ بولیں۔'
                : 'No speech detected. Try speaking closer to the microphone.',
            );
          }
        } else if (allowBrowserFallback && speechSupported && code === 'cloud_failed') {
          startBrowserListening(false);
        } else {
          liveSessionRef.current = false;
          setLiveSession(false);
          setErrorNote(
            currentLang === 'ur'
              ? 'آواز ٹرانسکرائب نہیں ہو سکی، دوبارہ کوشش کریں یا نیچے لکھیں۔'
              : 'Could not transcribe audio. Please try again or type below.',
          );
        }
      },
      onEnd: () => {
        if (recRef.current === handle) {
          cloudActiveRef.current = false;
          setListening(false);
          setTranscribing(false);
        }
      },
    });
    recRef.current = handle;
  };

  const startBrowserListening = (allowCloudFallback = true) => {
    const currentLang = voiceLangRef.current;
    stopSpeaking();
    setSpeaking(false);
    setInterim('');
    let gotFinal = false;
    let hadError = false;

    const handle = startVoiceRecognition({
      lang: currentLang,
      continuous: false,
      silenceCommitMs: 750,
      onStart: () => setListening(true),
      onInterim: (txt) => setInterim(txt),
      onFinal: (txt) => {
        gotFinal = true;
        setListening(false);
        setInterim('');
        handleCommand(txt);
      },
      onError: (code) => {
        hadError = true;
        setListening(false);
        setInterim('');
        if (code === 'not-allowed' || code === 'service-not-allowed') {
          liveSessionRef.current = false;
          setLiveSession(false);
          setErrorNote(
            voiceEnv.isInAppBrowser
              ? `Microphone blocked inside ${voiceEnv.browserName}. Open in Chrome/Safari or type below. / ${voiceEnv.browserName} میں مائیک بند ہے — Chrome/Safari میں کھولیں یا نیچے لکھیں۔`
              : currentLang === 'ur'
                ? 'مائیکروفون کی اجازت نہیں ملی۔ براؤزر سیٹنگز میں allow کریں یا نیچے لکھیں۔ (Mic denied — type below.)'
                : 'Microphone permission denied. Allow mic access in browser settings or type below. (نیچے ٹائپ کریں۔)',
          );
        } else if (
          allowCloudFallback &&
          (code === 'language-not-supported' ||
            code === 'network' ||
            code === 'unsupported' ||
            code === 'audio-capture' ||
            code === 'start_failed') &&
          cloudMicSupported
        ) {
          // Immediately switch to Gemini HD Cloud Mic in the same tap (no double-tap required)
          setUseCloudMic(true);
          useCloudMicRef.current = true;
          startCloudCapture(false);
        } else if (code === 'no-speech') {
          if (liveSessionRef.current && noSpeechRetriesRef.current < 2) {
            noSpeechRetriesRef.current += 1;
            scheduleNextTurn(280);
          } else {
            liveSessionRef.current = false;
            setLiveSession(false);
          }
        } else if (code !== 'aborted') {
          liveSessionRef.current = false;
          setLiveSession(false);
          setErrorNote(
            currentLang === 'ur'
              ? 'آواز واضح نہیں سنائی دی۔ بہتر اردو کے لیے HD مائیک آن کریں یا نیچے لکھیں۔'
              : 'Could not capture speech clearly. Try HD Mic mode or type below.',
          );
        }
      },
      onEnd: () => {
        setListening(false);
        if (!gotFinal && !hadError && liveSessionRef.current && prefsRef.current.continuousChat) {
          if (noSpeechRetriesRef.current < 2) {
            noSpeechRetriesRef.current += 1;
            scheduleNextTurn(280);
          } else {
            liveSessionRef.current = false;
            setLiveSession(false);
          }
        }
      },
    });
    recRef.current = handle;
  };

  const startSingleTurnListening = () => {
    clearResumeTimer();
    const currentLang = voiceLangRef.current;

    // Default to live browser Web Speech (ur-PK -> ur-IN -> hi-IN) so Urdu text appears in real time
    // and never gets lost if server Gemini billing isn't enabled. Use Cloud Mic only when explicitly opted in
    // or when the browser has zero SpeechRecognition support.
    if ((useCloudMicRef.current || !speechSupported) && cloudMicSupported) {
      startCloudCapture(true);
      return;
    }

    if (!speechSupported && !cloudMicSupported) {
      liveSessionRef.current = false;
      setLiveSession(false);
      const browserHint = voiceEnv.browserName
        ? ` (${voiceEnv.browserName} in-app browser)`
        : '';
      setErrorNote(
        voiceEnv.isInAppBrowser
          ? `${voiceEnv.browserName} in-app browser may block voice / ${voiceEnv.browserName} میں آواز بلاک ہو سکتی ہے۔ Open in Chrome/Safari or type below. فوری مدد کے لیے 15 / 1122 / 115 پر کال کریں۔`
          : currentLang === 'ur'
            ? `اس براؤزر${browserHint} میں مائیک دستیاب نہیں — نیچے ٹائپ کریں، Chrome/Safari میں کھولیں، یا 15 / 1122 / 115 پر کال کریں۔ (Type below or open in Chrome/Safari.)`
            : `Voice recognition is unavailable in this browser${browserHint}. Type below, open in Chrome/Safari, or call 15 / 1122 / 115. (نیچے ٹائپ کریں یا Chrome/Safari استعمال کریں۔)`,
      );
      return;
    }

    startBrowserListening(true);
  };

  startTurnRef.current = startSingleTurnListening;

  const toggleListening = () => {
    setErrorNote(null);
    // In HD Cloud Mic mode, tapping Stop finishes recording and transcribes the Urdu audio instead of discarding it
    if (listening && cloudActiveRef.current && recRef.current) {
      cloudActiveRef.current = false;
      recRef.current.stop();
      return;
    }
    // Stop active continuous session or active listening
    if (listening || liveSession) {
      stopAllVoice();
      return;
    }
    if (transcribing) return;

    // Barge-in: tapping Speak while speaking/thinking immediately interrupts and listens
    if (speaking || thinking) {
      if (chatAbortRef.current) {
        chatAbortRef.current.abort();
        chatAbortRef.current = null;
      }
      setThinking(false);
      stopSpeaking();
      setSpeaking(false);
    }

    noSpeechRetriesRef.current = 0;
    if (prefsRef.current.continuousChat) {
      liveSessionRef.current = true;
      setLiveSession(true);
    }
    startSingleTurnListening();
  };

  const cycleRate = () => {
    const idx = RATE_OPTIONS.findIndex((o) => o.value === prefs.rate);
    const next = RATE_OPTIONS[(idx + 1) % RATE_OPTIONS.length].value;
    setPrefs((p) => ({ ...p, rate: next }));
  };

  const clearConversation = () => {
    stopAllVoice();
    setMessages([makeWelcomeMessage(voiceLang)]);
  };

  return (
    <>
      {/* Always-Visible Right-Edge Side Trigger (Desktop + Mobile, Every Page) */}
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        title={voiceLang === 'ur' ? 'کھوج AI معاون (Alt+V)' : 'KHOJ AI Assistant (Alt+V)'}
        aria-label={voiceLang === 'ur' ? 'کھوج AI معاون کھولیں' : 'Open KHOJ AI Assistant'}
        className={`fixed top-1/2 -translate-y-1/2 end-0 z-40 print-hide flex flex-col items-center gap-1.5 rounded-s-xl bg-[#122A2E] hover:bg-[#176660] active:scale-[0.98] text-white px-2.5 py-3 shadow-lg border border-e-0 border-white/15 transition-all cursor-pointer ${
          listening ? 'voice-glow-ring' : ''
        } ${open ? 'opacity-0 pointer-events-none' : 'opacity-100'}`}
      >
        <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#1F4549]/80">
          <KhojBotAvatar
            size={28}
            state={
              thinking || transcribing
                ? 'thinking'
                : listening
                  ? 'listening'
                  : speaking
                    ? 'speaking'
                    : 'idle'
            }
          />
        </span>
        <span className="text-[10.5px] font-semibold leading-none tracking-wide">
          {voiceLang === 'ur' ? 'معاون' : 'AI'}
        </span>
      </button>

      {/* Bilingual AI Assistant Right-Edge Side Drawer */}
      {open && (
        <>
          <div
            className="fixed inset-0 z-40 bg-slate-950/35 lg:hidden print-hide"
            onClick={() => {
              stopAllVoice();
              setOpen(false);
            }}
            aria-hidden="true"
          />
          <div
            role="dialog"
            aria-label={voiceLang === 'ur' ? 'کھوج وائس اسسٹنٹ' : 'KHOJ Voice Assistant'}
            className="fixed inset-y-0 end-0 z-50 print-hide w-[400px] max-w-[94vw] border-s border-line bg-panel shadow-2xl flex flex-col animate-panel"
          >
          {/* Header */}
          <div className="sidebar-surface text-white px-4 py-3 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <KhojBotAvatar
                size={32}
                state={
                  (thinking || transcribing
                    ? 'thinking'
                    : listening
                      ? 'listening'
                      : speaking
                        ? 'speaking'
                        : 'idle') as BotVisualState
                }
              />
              <div className="min-w-0">
              <div className="font-display text-sm font-bold leading-tight truncate">
                {voiceLang === 'ur' ? 'کھوج وائس اسسٹنٹ' : 'KHOJ Voice Assistant'}
              </div>
              <div className="text-[11px] text-[#B8CFD0] leading-tight mt-0.5 truncate">
                {thinking
                  ? voiceLang === 'ur'
                    ? 'جواب تیار ہو رہا ہے…'
                    : 'Thinking…'
                  : listening
                    ? voiceLang === 'ur'
                      ? liveSession
                        ? 'مسلسل گفتگو جاری — بولیں'
                        : 'سن رہا ہوں…'
                      : liveSession
                        ? 'Continuous chat — listening'
                        : 'Listening…'
                    : speaking
                      ? voiceLang === 'ur'
                        ? 'بول رہا ہوں…'
                        : 'Speaking…'
                      : voiceLang === 'ur'
                        ? `اردو اور انگریزی معاون${prefs.voiceMode === 'fast' ? ' · تیز' : ttsEngine === 'neural' ? ' · Neural' : ''}`
                        : `Urdu & English voice${prefs.voiceMode === 'fast' ? ' · Fast' : ttsEngine === 'neural' ? ' · Neural' : ''}`}
              </div>
              </div>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <div className="flex items-center rounded-md bg-white/10 p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => {
                    setVoiceLang('en');
                    onSetLang('en');
                  }}
                  className={`px-2 py-0.5 rounded font-medium cursor-pointer transition-colors ${
                    voiceLang === 'en' ? 'bg-white text-[#163236]' : 'text-white/80 hover:text-white'
                  }`}
                >
                  EN
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setVoiceLang('ur');
                    onSetLang('ur');
                  }}
                  className={`px-2 py-0.5 rounded font-medium cursor-pointer transition-colors ${
                    voiceLang === 'ur' ? 'bg-white text-[#163236]' : 'text-white/80 hover:text-white'
                  }`}
                >
                  اردو
                </button>
              </div>
              {synthSupported && (
                <>
                  <button
                    type="button"
                    onClick={cycleRate}
                    className="px-1.5 py-1 rounded-md text-[10.5px] font-mono tabular-nums text-[#DCECEB] hover:text-white hover:bg-white/10 cursor-pointer"
                    title={voiceLang === 'ur' ? 'آواز کی رفتار تبدیل کریں' : 'Change voice reply speed'}
                  >
                    {RATE_OPTIONS.find((o) => o.value === prefs.rate)?.label ?? '1x'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (!prefs.muted) {
                        stopSpeaking();
                        setSpeaking(false);
                      }
                      setPrefs((p) => ({ ...p, muted: !p.muted }));
                    }}
                    className="p-1.5 rounded-md text-[#B8CFD0] hover:text-white hover:bg-white/10 cursor-pointer"
                    aria-label={prefs.muted ? 'Unmute voice replies' : 'Mute voice replies'}
                    title={prefs.muted ? 'Unmute voice replies' : 'Mute voice replies'}
                  >
                    {prefs.muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={clearConversation}
                className="p-1.5 rounded-md text-[#B8CFD0] hover:text-white hover:bg-white/10 cursor-pointer"
                aria-label="Clear conversation"
                title={voiceLang === 'ur' ? 'گفتگو صاف کریں' : 'Clear conversation'}
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => {
                  stopAllVoice();
                  setOpen(false);
                }}
                className="p-1.5 rounded-md text-[#B8CFD0] hover:text-white hover:bg-white/10 cursor-pointer"
                aria-label="Close voice assistant"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Conversation Stream */}
          <div className="flex-1 overflow-y-auto p-3.5 space-y-3 bg-canvas/55 min-h-[240px]">
            {messages.map((m) => (
              <div key={m.id} className="space-y-2">
                <div
                  className={`rounded-xl px-3.5 py-2.5 text-xs leading-relaxed ${
                    m.role === 'user'
                      ? 'bg-accent text-white ms-10'
                      : 'border border-line bg-panel text-ink me-5'
                  }`}
                >
                  <p>{m.text}</p>
                  {m.role === 'assistant' && (
                    <div className="mt-2 pt-1.5 border-t border-line/60 flex items-center justify-end gap-2 text-[11px] text-muted">
                      {synthSupported && (
                        <button
                          type="button"
                          onClick={() => speakMessage(m.text, m.lang)}
                          className="inline-flex items-center gap-1 hover:text-accent cursor-pointer"
                          title={voiceLang === 'ur' ? 'دوبارہ سنیں' : 'Replay reply'}
                        >
                          <RotateCcw className="h-3 w-3" />
                          <span>{voiceLang === 'ur' ? 'سنیں' : 'Replay'}</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => copyMessage(m.id, m.text)}
                        className="inline-flex items-center gap-1 hover:text-accent cursor-pointer"
                        title={voiceLang === 'ur' ? 'کاپی کریں' : 'Copy text'}
                      >
                        {copiedId === m.id ? <Check className="h-3 w-3 text-accent" /> : <Copy className="h-3 w-3" />}
                        <span>{copiedId === m.id ? (voiceLang === 'ur' ? 'کاپی' : 'Copied') : voiceLang === 'ur' ? 'کاپی' : 'Copy'}</span>
                      </button>
                    </div>
                  )}
                </div>

                {m.stats && m.stats.length > 0 && (
                  <div className="grid grid-cols-2 gap-1.5 me-5">
                    {m.stats.map((s) => (
                      <div key={s.label} className="rounded-lg border border-line bg-panel px-3 py-2 flex items-center justify-between text-xs">
                        <span className="text-muted truncate">{s.label}</span>
                        <span className="font-mono font-bold text-ink tabular-nums ms-2">{s.value}</span>
                      </div>
                    ))}
                  </div>
                )}

                {m.actions && m.actions.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 me-5">
                    {m.actions.map((action) => (
                      <button
                        key={action.label}
                        type="button"
                        onClick={action.onRun}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-accent/35 bg-accent-soft/50 hover:bg-accent-soft text-[11px] font-medium text-ink transition-colors cursor-pointer whitespace-nowrap"
                      >
                        <span>{action.label}</span>
                        <ArrowRight className="h-3 w-3 text-accent" />
                      </button>
                    ))}
                  </div>
                )}

                {m.showHelplines && (
                  <div className="grid grid-cols-2 gap-1.5 me-5">
                    {HELPLINES.map((h) => (
                      <a
                        key={h.num}
                        href={`tel:${h.num}`}
                        className="flex items-center justify-between gap-1.5 px-2.5 py-1.5 rounded-lg border border-line bg-panel hover:border-accent text-[11px] text-ink transition-colors"
                      >
                        <span className="inline-flex items-center gap-1 min-w-0">
                          <Phone className="h-3 w-3 text-accent shrink-0" />
                          <span className="truncate">{voiceLang === 'ur' ? h.labelUr : h.labelEn}</span>
                        </span>
                        <span className="font-mono font-bold tabular-nums shrink-0">{h.num}</span>
                      </a>
                    ))}
                  </div>
                )}
              </div>
            ))}

            {listening && (
              <div className="rounded-xl border border-accent/40 bg-accent-soft/50 px-3.5 py-2.5 text-xs text-accent flex items-center gap-2.5">
                <WaveBars active colorClass="bg-accent" />
                <span className="truncate">
                  {interim ||
                    (useCloudMic
                      ? voiceLang === 'ur'
                        ? 'HD اردو ریکارڈنگ جاری ہے… مکمل ہونے پر "بند کریں" دبائیں'
                        : 'Recording HD audio… tap Stop when finished'
                      : voiceLang === 'ur'
                        ? 'سن رہا ہوں… اردو یا انگریزی میں بولیں'
                        : 'Listening… speak now')}
                </span>
              </div>
            )}

            {transcribing && (
              <div className="rounded-xl border border-accent/35 bg-accent-soft/40 px-3.5 py-2.5 text-xs text-accent flex items-center gap-2.5">
                <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
                <span>
                  {voiceLang === 'ur'
                    ? 'آواز کو اردو/انگریزی تحریر میں بدلا جا رہا ہے...'
                    : 'Transcribing your voice securely...'}
                </span>
              </div>
            )}

            {thinking && (
              <div className="rounded-xl border border-line bg-panel px-3.5 py-2.5 text-xs text-muted flex items-center gap-2.5 me-5">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-accent shrink-0" />
                <span>{voiceLang === 'ur' ? 'فوری جواب تیار کیا جا رہا ہے…' : 'Replying…'}</span>
              </div>
            )}

            {errorNote && (
              <div className="rounded-lg border border-amber-warn/40 bg-subtle px-3 py-2 text-[11px] text-amber-warn">
                {errorNote}
              </div>
            )}
            <div ref={endRef} />
          </div>

          {/* Quick Command Chips */}
          <div className="px-3 py-2 border-t border-line bg-panel flex items-center gap-1.5 overflow-x-auto">
            {QUICK_PROMPTS[voiceLang].map((prompt) => (
              <button
                key={prompt}
                type="button"
                onClick={() => handleCommand(prompt)}
                className="px-2.5 py-1 rounded-md border border-line bg-canvas hover:bg-subtle text-[11px] font-medium text-ink whitespace-nowrap shrink-0 cursor-pointer"
              >
                {prompt}
              </button>
            ))}
          </div>

          {/* Controls: Continuous Chat + Fast/HD Voice + HD Mic + Test Voice + Mic + Text */}
          <div className="p-3 border-t border-line bg-panel space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-1.5 text-[10.5px]">
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setPrefs((p) => {
                      const next = !p.continuousChat;
                      if (!next && liveSessionRef.current) {
                        clearResumeTimer();
                        liveSessionRef.current = false;
                        setLiveSession(false);
                      }
                      return { ...p, continuousChat: next };
                    });
                  }}
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border font-medium cursor-pointer transition-colors ${
                    prefs.continuousChat
                      ? 'border-accent/50 bg-accent-soft text-accent'
                      : 'border-line bg-canvas text-muted hover:text-ink'
                  }`}
                  title={
                    voiceLang === 'ur'
                      ? 'مسلسل بات چیت — جواب کے بعد مائیک خودبخود دوبارہ کھل جائے گا'
                      : 'Continuous chat — mic automatically re-opens after each reply'
                  }
                >
                  <Repeat className="h-3 w-3" />
                  <span>{voiceLang === 'ur' ? (prefs.continuousChat ? 'مسلسل آن' : 'مسلسل') : prefs.continuousChat ? 'Continuous' : 'Single turn'}</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setPrefs((p) => ({ ...p, voiceMode: p.voiceMode === 'fast' ? 'neural' : 'fast' }))
                  }
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border font-medium cursor-pointer transition-colors ${
                    prefs.voiceMode === 'fast'
                      ? 'border-accent/50 bg-accent-soft text-accent'
                      : 'border-line bg-canvas text-muted hover:text-ink'
                  }`}
                  title={
                    voiceLang === 'ur'
                      ? 'تیز آواز (کم تاخیر) اور HD نیورل آواز کے درمیان تبدیل کریں'
                      : 'Switch between Fast low-latency voice and HD Neural voice'
                  }
                >
                  <Zap className="h-3 w-3" />
                  <span>{prefs.voiceMode === 'fast' ? (voiceLang === 'ur' ? 'تیز' : 'Fast') : 'HD'}</span>
                </button>
                {cloudMicSupported && (
                  <button
                    type="button"
                    onClick={() => setUseCloudMic((v) => !v)}
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border font-medium cursor-pointer transition-colors ${
                      useCloudMic
                        ? 'border-accent/50 bg-accent-soft text-accent'
                        : 'border-line bg-canvas text-muted hover:text-ink'
                    }`}
                    title="Switch between instant browser mic and HD server-side Urdu transcription"
                  >
                    <Sparkles className="h-3 w-3" />
                    <span>{useCloudMic ? (voiceLang === 'ur' ? 'HD مائیک آن' : 'HD Mic') : voiceLang === 'ur' ? 'HD مائیک' : 'HD Mic'}</span>
                  </button>
                )}
              </div>
              <button
                type="button"
                onClick={() =>
                  reply(
                    voiceLang === 'ur'
                      ? 'السلام علیکم! کھوج وائس اسسٹنٹ اب تیز اور مسلسل گفتگو کے لیے تیار ہے۔'
                      : 'Hello! The KHOJ voice assistant is active with fast continuous chat.',
                    { targetLang: voiceLang, forceSpeak: true, keepListening: liveSessionRef.current },
                  )
                }
                className="inline-flex items-center gap-1 text-accent hover:underline font-medium cursor-pointer"
              >
                <Volume2 className="h-3 w-3" />
                <span>{voiceLang === 'ur' ? 'ٹیسٹ' : 'Test'}</span>
              </button>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={transcribing}
                onClick={toggleListening}
                className={`inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold shrink-0 cursor-pointer transition-colors whitespace-nowrap disabled:opacity-60 ${
                  listening || liveSession
                    ? 'bg-coral-crit text-white voice-glow-ring'
                    : 'bg-accent hover:bg-accent-hover text-white'
                }`}
              >
                {listening || liveSession ? <MicOff className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}
                <span>
                  {listening || liveSession
                    ? voiceLang === 'ur'
                      ? 'بند کریں'
                      : 'Stop'
                    : voiceLang === 'ur'
                      ? prefs.continuousChat
                        ? 'بات چیت'
                        : 'بولیں'
                      : prefs.continuousChat
                        ? 'Talk'
                        : 'Speak'}
                </span>
              </button>

              {speaking && (
                <button
                  type="button"
                  onClick={() => {
                    stopSpeaking();
                    setSpeaking(false);
                  }}
                  className="inline-flex items-center gap-1.5 px-2.5 py-2 rounded-lg border border-line bg-canvas text-[11px] text-ink hover:bg-subtle shrink-0 cursor-pointer"
                  aria-label="Stop speaking"
                  title="Stop speaking"
                >
                  <WaveBars active colorClass="bg-accent" />
                  <Square className="h-3 w-3 fill-current" />
                </button>
              )}

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  handleCommand(textInput);
                }}
                className="flex-1 flex items-center gap-1.5 min-w-0"
              >
                <input
                  value={textInput}
                  onChange={(e) => setTextInput(e.target.value)}
                  placeholder={voiceLang === 'ur' ? 'اردو یا انگریزی میں لکھیں...' : 'Type command or question...'}
                  className="flex-1 min-w-0 rounded-lg border border-line bg-canvas px-2.5 py-2 text-xs text-ink outline-none"
                />
                <button
                  type="submit"
                  disabled={!textInput.trim()}
                  className="p-2 rounded-lg border border-line bg-canvas hover:bg-subtle text-accent disabled:opacity-40 shrink-0 cursor-pointer"
                  aria-label="Send command"
                >
                  <Send className="h-3.5 w-3.5" />
                </button>
              </form>
            </div>
          </div>
          </div>
        </>
      )}
    </>
  );
}
