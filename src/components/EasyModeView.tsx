import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Baby,
  Briefcase,
  Camera,
  Car,
  CheckCircle2,
  Delete,
  FileText,
  ImagePlus,
  LayoutGrid,
  Loader2,
  MapPin,
  MessageCircle,
  Mic,
  MicOff,
  Phone,
  SearchCheck,
  ShieldAlert,
  User,
  UserCheck,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { Language } from '../i18n';
import type { CaseCategory } from '../lib/categories';
import { apiFetch, ApiError } from '../lib/api';
import { preparePhotoForSearch } from '../lib/imageUtils';
import { requestSafeGeolocation } from '../lib/geolocation';
import {
  enqueueOfflineReport,
  markOfflineReportHasPhoto,
  saveOfflinePhoto,
} from '../lib/pwa';
import {
  detectVoiceEnvironment,
  isMediaRecorderSupported,
  speakText,
  startCloudAudioCapture,
  startVoiceRecognition,
  stopSpeaking,
  type RecognitionHandle,
} from '../lib/voice';
import { QrCodeCard } from './QrCodeCard';

interface EasyModeViewProps {
  lang: Language;
  onSetLang: (next: Language) => void;
  onExit: () => void;
  onOpenSpotted: () => void;
  onOpenDirectory: () => void;
  onNotify: (title: string, detail?: string, tone?: 'info' | 'success' | 'warning') => void;
}

type PersonGroup = 'child' | 'woman' | 'man' | 'elderly' | 'vehicle' | 'belongings' | 'documents';

const PERSON_GROUPS: {
  id: PersonGroup;
  category: CaseCategory;
  ur: string;
  en: string;
  ageLabel: string;
  icon: typeof User;
}[] = [
  { id: 'child', category: 'missing_child', ur: 'بچہ', en: 'Child', ageLabel: 'Child (under 14)', icon: Baby },
  { id: 'woman', category: 'missing_person', ur: 'خاتون', en: 'Woman', ageLabel: 'Adult woman', icon: UserCheck },
  { id: 'man', category: 'missing_person', ur: 'مرد', en: 'Man', ageLabel: 'Adult man', icon: User },
  { id: 'elderly', category: 'missing_elderly', ur: 'بزرگ', en: 'Elderly', ageLabel: 'Elderly (60+)', icon: ShieldAlert },
  { id: 'vehicle', category: 'missing_vehicle', ur: 'گاڑی / بائیک', en: 'Vehicle', ageLabel: 'Missing Vehicle', icon: Car },
  { id: 'belongings', category: 'missing_belongings', ur: 'سامان', en: 'Belongings', ageLabel: 'Missing Belongings', icon: Briefcase },
  { id: 'documents', category: 'missing_documents', ur: 'دستاویزات', en: 'Documents', ageLabel: 'Documents / Cards', icon: FileText },
];

const CITIES: { en: string; ur: string }[] = [
  { en: 'Lahore', ur: 'لاہور' },
  { en: 'Karachi', ur: 'کراچی' },
  { en: 'Islamabad', ur: 'اسلام آباد' },
  { en: 'Rawalpindi', ur: 'راولپنڈی' },
  { en: 'Faisalabad', ur: 'فیصل آباد' },
  { en: 'Multan', ur: 'ملتان' },
  { en: 'Peshawar', ur: 'پشاور' },
  { en: 'Quetta', ur: 'کوئٹہ' },
];

const EMERGENCY_CARDS = [
  { num: '15', ur: 'پولیس ہیلپ لائن', en: 'Police Helpline', subUr: 'فوری پولیس مدد', subEn: 'Immediate police help' },
  { num: '1122', ur: 'ریسکیو ایمبولینس', en: 'Rescue Ambulance', subUr: 'ایمرجنسی ریسکیو', subEn: 'Emergency rescue' },
  { num: '115', ur: 'ایدھی سینٹر', en: 'Edhi Center', subUr: 'گمشدہ افراد و ایمبولینس', subEn: 'Missing persons & welfare' },
  { num: '1099', ur: 'زینب الرٹ', en: 'Zainab Alert', subUr: 'گمشدہ بچوں کی فوری مدد', subEn: 'Missing children alert' },
];

type RegionalLang = 'ur' | 'pa' | 'sd' | 'ps' | 'en';

interface EasyRegionalStrings {
  homeTitle: string;
  homeSub: string;
  btnReport: string;
  btnReportSub: string;
  btnSpotted: string;
  btnSpottedSub: string;
  btnCall: string;
  btnCallSub: string;
  btnVoice: string;
  btnVoiceSub: string;
  callHeading: string;
  step1Title: string;
  step1Sub: string;
  step2Title: string;
  step2Sub: string;
  step3Title: string;
  step3Sub: string;
  guide: string;
}

const REGIONAL_COPY: Record<RegionalLang, EasyRegionalStrings> = {
  ur: {
    homeTitle: 'آپ کو کیا مدد چاہیے؟',
    homeSub: 'صرف بڑے بٹن دبائیں یا آواز سے بات کریں — لکھنے کی ضرورت نہیں',
    btnReport: 'گمشدہ رپورٹ لکھوائیں',
    btnReportSub: 'آواز میں بتائیں اور نمبر لکھیں',
    btnSpotted: 'کسی کو دیکھا ہے',
    btnSpottedSub: 'مقام اور اطلاع بھیجیں',
    btnCall: 'فوری کال مدد',
    btnCallSub: 'پولیس 15 · ریسکیو 1122 · ایدھی 115',
    btnVoice: 'آواز سے بات کریں',
    btnVoiceSub: 'اردو یا انگریزی میں سوال پوچھیں',
    callHeading: 'نمبر دبائیں اور سیدھی کال ملائیں',
    step1Title: '1. کون گم ہوا ہے؟',
    step1Sub: 'تصویر دبائیں اور شہر یا لوکیشن چنیں',
    step2Title: '2. بول کر بتائیں کیا ہوا',
    step2Sub: 'بڑا بٹن دبائیں، بولیں، اور پھر روکیں',
    step3Title: '3. اپنا موبائل نمبر دبائیں',
    step3Sub: 'ہماری ٹیم آپ کو اسی نمبر پر کال کرے گی',
    guide: 'اگر کوئی گم ہو جائے تو فوراً پولیس 15، ریسکیو 1122 یا ایدھی 115 پر کال کریں۔ اوپر لال بٹن دبا کر تصویر اور آواز کے ساتھ رپورٹ لکھوائیں۔',
  },
  pa: {
    homeTitle: 'تہانوں کیہ مدد چاہیدی اے؟',
    homeSub: 'بس وڈے بٹن دباؤ یا بول کے دسو — لکھن دی لوڑ نہیں',
    btnReport: 'گواچے بندے دی رپورٹ لکھاؤ',
    btnReportSub: 'آواز نال دسو تے نمبر لکھو',
    btnSpotted: 'کسے نوں ویکھیا اے',
    btnSpottedSub: 'تھاں تے خبر بھیجو',
    btnCall: 'فوری کال مدد',
    btnCallSub: 'پولیس 15 · ریسکیو 1122 · ایدھی 115',
    btnVoice: 'آواز نال گل کرو',
    btnVoiceSub: 'اردو، پنجابی یا انگریزی وچ پچھو',
    callHeading: 'نمبر دباؤ تے سیدھی کال ملاؤ',
    step1Title: '1. کون گواچیا اے؟',
    step1Sub: 'تصویر چنو تے شہر یا لوکیشن لاؤ',
    step2Title: '2. بول کے دسو کیہ ہویا',
    step2Sub: 'وڈا مائیک بٹن دبا کے اپنی گل آکھو',
    step3Title: '3. اپنا موبائل نمبر لکھو',
    step3Sub: 'ساڈی ٹیم تہانوں ایس نمبر تے کال کرے گی',
    guide: 'جے کوئی گواچ جاوے تاں فوراً پولیس 15، ریسکیو 1122 یا ایدھی 115 تے کال کرو۔ اُتے لال بٹن دبا کے تصویر تے بول کے رپورٹ لکھاؤ۔',
  },
  sd: {
    homeTitle: 'توهان کي ڪهڙي مدد گهرجي؟',
    homeSub: 'صرف وڏا بٽڻ دٻايو يا ڳالهائي ٻڌايو — لکڻ جي ضرورت ناهي',
    btnReport: 'گم ٿيل جي رپورٽ لکرايو',
    btnReportSub: 'آواز سان ٻڌايو ۽ نمبر ڏيو',
    btnSpotted: 'مون ڪنهن کي ڏٺو آهي',
    btnSpottedSub: 'جاءِ ۽ اطلاع موڪليو',
    btnCall: 'فوري ڪال مدد',
    btnCallSub: 'پوليس 15 · ريسڪيو 1122 · ايڌي 115',
    btnVoice: 'آواز سان ڳالهايو',
    btnVoiceSub: 'اردو، سنڌي يا انگريزي ۾ پڇو',
    callHeading: 'نمبر دٻايو ۽ سڌي ڪال ڪريو',
    step1Title: '1. ڪير گم ٿيو آهي؟',
    step1Sub: 'تصوير چونڊيو ۽ شهر يا لوڪيشن لڳايو',
    step2Title: '2. ڳالهائي ٻڌايو ته ڇا ٿيو',
    step2Sub: 'وڏو مائيڪ بٽڻ دٻائي ڳالهايو',
    step3Title: '3. پنهنجو موبائل نمبر لکو',
    step3Sub: 'اسان جي ٽيم توهان کي هن نمبر تي ڪال ڪندي',
    guide: 'جيڪڏهن ڪو گم ٿي وڃي ته فوري پوليس 15، ريسڪيو 1122 يا ايڌي 115 تي ڪال ڪريو۔ مٿان ڳاڙهو بٽڻ دٻائي تصوير ۽ آواز سان رپورٽ داخل ڪريو۔',
  },
  ps: {
    homeTitle: 'تاسو ته څه مرسته پکار ده؟',
    homeSub: 'یوازې غټې تڼۍ کیکاږئ یا په غږ ووایئ — لیکلو ته اړتیا نشته',
    btnReport: 'د ورک کس راپور ورکړئ',
    btnReportSub: 'په غږ ووایئ او نمبر ولیکئ',
    btnSpotted: 'ما څوک لیدلي دي',
    btnSpottedSub: 'ځای او معلومات واستوئ',
    btnCall: 'بیړنۍ زنګ مرسته',
    btnCallSub: 'پولیس 15 · ریسکیو 1122 · ایدي 115',
    btnVoice: 'په غږ خبرې وکړئ',
    btnVoiceSub: 'په اردو، پښتو یا انګلیسي وپوښتئ',
    callHeading: 'نمبر کیکاږئ او نیغ زنګ ووهئ',
    step1Title: '1. څوک ورک شوی دی؟',
    step1Sub: 'انځور وټاکئ او ښار یا لوکیشن ولګوئ',
    step2Title: '2. په غږ ووایئ څه پیښ شوي',
    step2Sub: 'غټ مایک تڼۍ کیکاږئ او خبرې وکړئ',
    step3Title: '3. خپل موبایل نمبر ولیکئ',
    step3Sub: 'زموږ ټیم به تاسو ته په دې نمبر زنګ ووهي',
    guide: 'که څوک ورک شي نو سمدلاسه پولیس 15، ریسکیو 1122 یا ایدي 115 ته زنګ ووهئ۔ پورته سره تڼۍ کیکاږئ او د انځور او غږ سره راپور ورکړئ۔',
  },
  en: {
    homeTitle: 'How can we help you?',
    homeSub: 'Just tap a large picture button or speak — no typing required',
    btnReport: 'Report Missing Person',
    btnReportSub: 'Speak details & leave phone',
    btnSpotted: 'I Saw Someone',
    btnSpottedSub: 'Share where you saw them',
    btnCall: 'Emergency Call',
    btnCallSub: 'Police 15 · Rescue 1122 · Edhi 115',
    btnVoice: 'Talk to Voice Helper',
    btnVoiceSub: 'Ask anything in Urdu or English',
    callHeading: 'Tap a number to call immediately',
    step1Title: '1. Who is missing?',
    step1Sub: 'Tap one picture & pick city or GPS',
    step2Title: '2. Speak what happened',
    step2Sub: 'Tap the big microphone, speak, then tap again',
    step3Title: '3. Enter your mobile number',
    step3Sub: 'Our team will call you on this number',
    guide: 'If someone is missing, call Police 15, Rescue 1122, or Edhi 115 immediately. Tap the red button above to report by voice and photo.',
  },
};

export function EasyModeView({
  lang,
  onSetLang,
  onExit,
  onOpenSpotted,
  onOpenDirectory,
  onNotify,
}: EasyModeViewProps) {
  const [screen, setScreen] = useState<'home' | 'report' | 'call'>('home');
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [autoSpeak, setAutoSpeak] = useState(true);
  const [speaking, setSpeaking] = useState(false);
  const [regionalLang, setRegionalLang] = useState<RegionalLang>(lang === 'en' ? 'en' : 'ur');
  const rc = REGIONAL_COPY[regionalLang];

  // Report wizard state
  const [personGroup, setPersonGroup] = useState<PersonGroup>('child');
  const [city, setCity] = useState('');
  const [gpsText, setGpsText] = useState('');
  const [gpsBusy, setGpsBusy] = useState(false);
  const [spokenNote, setSpokenNote] = useState('');
  const [phoneDigits, setPhoneDigits] = useState('03');
  const [easyPhoto, setEasyPhoto] = useState<string | null>(null);
  const [easyPhotoMime, setEasyPhotoMime] = useState<'image/jpeg' | 'image/png' | 'image/webp'>('image/jpeg');
  const [easyPhotoBusy, setEasyPhotoBusy] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitErr, setSubmitErr] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<{ publicReference: string; verificationToken: string } | null>(null);

  // Voice capture state
  const [listening, setListening] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [interim, setInterim] = useState('');
  const [voiceNotice, setVoiceNotice] = useState<string | null>(null);
  const recRef = useRef<RecognitionHandle | null>(null);

  useEffect(() => {
    setRegionalLang((prev) => {
      if (prev === 'pa' || prev === 'sd' || prev === 'ps') return prev;
      return lang === 'en' ? 'en' : 'ur';
    });
  }, [lang]);

  const say = (urText: string, enText: string, force = false) => {
    if (!force && !autoSpeak) return;
    stopSpeaking();
    speakText(lang === 'ur' ? urText : enText, lang, {
      onStart: () => setSpeaking(true),
      onEnd: () => setSpeaking(false),
    });
  };

  useEffect(() => {
    if (screen === 'home') {
      say(
        'آسان موڈ کھل گیا ہے۔ گمشدہ رپورٹ کے لیے لال بٹن، کسی کو دیکھا ہے تو سبز بٹن، اور فوری مدد کے لیے پیلا بٹن دبائیں۔',
        'Easy Mode is open. Tap the red button to report a missing person, the green button if you saw someone, or the yellow button for emergency calls.',
      );
    } else if (screen === 'call') {
      say(
        'فوری مدد کے لیے نیچے کسی بھی بڑے نمبر پر انگلی رکھیں: پولیس پندرہ، ریسکیو گیارہ بائیس، یا ایدھی ایک سو پندرہ۔',
        'Tap any large number below to call right away: Police 15, Rescue 1122, Edhi 115, or Zainab Alert 1099.',
      );
    } else if (screen === 'report' && !receipt) {
      if (step === 1) {
        say(
          'پہلا مرحلہ۔ تصویر سے بتائیں کون گم ہے، پھر اپنا شہر چنیں یا لوکیشن والا بٹن دبائیں۔',
          'Step 1. Tap who is missing, then choose your city or tap Share Location.',
        );
      } else if (step === 2) {
        say(
          'دوسرا مرحلہ۔ بڑے لال مائیک بٹن کو دبا کر بولیں کہ کہاں اور کیسے گم ہوئے۔ اگر نہیں بولنا تو آگے بڑھیں دبائیں۔',
          'Step 2. Tap the big microphone button and speak what happened. Or tap Next to continue.',
        );
      } else {
        say(
          'آخری مرحلہ۔ بڑے بٹنوں سے اپنا موبائل نمبر لکھیں اور سبز بٹن دبا کر رپورٹ بھیج دیں۔',
          'Last step. Enter your mobile number using the big keypad, then tap Send Report.',
        );
      }
    }
    return () => {
      stopSpeaking();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [screen, step, receipt, lang]);

  useEffect(() => () => {
    recRef.current?.stop();
    stopSpeaking();
  }, []);

  const stopMic = () => {
    recRef.current?.stop();
    recRef.current = null;
    setListening(false);
    setInterim('');
  };

  const toggleMic = () => {
    if (listening) {
      stopMic();
      return;
    }
    setVoiceNotice(null);
    stopSpeaking();
    setSpeaking(false);

    const voiceEnv = detectVoiceEnvironment();
    if (!voiceEnv.canUseVoice) {
      const msg = voiceEnv.isInAppBrowser
        ? `Voice may be blocked in ${voiceEnv.browserName}. Type below, open in Chrome/Safari, or call 15 / 1122 / 115 / 1099. — ${voiceEnv.browserName} میں آواز بند ہو سکتی ہے۔ نیچے لکھیں، Chrome/Safari میں کھولیں، یا 15 / 1122 پر کال کریں۔`
        : 'Voice input is unavailable in this browser. Type below, open in Chrome/Safari, or call 15 / 1122 / 115 / 1099. — اس براؤزر میں مائیک دستیاب نہیں۔ نیچے لکھیں، Chrome/Safari میں کھولیں، یا 15 / 1122 پر کال کریں۔';
      setVoiceNotice(msg);
      onNotify(
        lang === 'ur' ? 'مائیک دستیاب نہیں' : 'Voice unavailable',
        voiceEnv.isInAppBrowser ? `Open in Chrome/Safari instead of ${voiceEnv.browserName}.` : 'Type below or call 15 / 1122.',
        'warning',
      );
      return;
    }

    const useCloud = !voiceEnv.hasSpeechRecognition && voiceEnv.hasMediaRecorder;
    if (useCloud) {
      const h = startCloudAudioCapture({
        lang,
        onStart: () => setListening(true),
        onTranscribing: () => {
          setListening(false);
          setTranscribing(true);
        },
        onFinal: (txt) => {
          setTranscribing(false);
          setSpokenNote((prev) => (prev.trim() ? `${prev.trim()} ${txt}` : txt));
        },
        onError: (code) => {
          setListening(false);
          setTranscribing(false);
          const isDenied = code === 'not-allowed';
          setVoiceNotice(
            isDenied
              ? 'Microphone access denied. Allow mic permission, type below, or call 15 / 1122. — مائیک کی اجازت نہیں ملی۔ اجازت دیں یا نیچے لکھیں۔'
              : 'Could not hear clearly. Please try again or type below. — آواز واضح نہیں آئی، دوبارہ بولیں یا نیچے لکھیں۔',
          );
          onNotify(lang === 'ur' ? 'آواز واضح نہیں آئی' : 'Could not hear clearly', undefined, 'warning');
        },
        onEnd: () => {
          setListening(false);
          setTranscribing(false);
        },
      });
      recRef.current = h;
      return;
    }

    const h = startVoiceRecognition({
      lang,
      continuous: true,
      onStart: () => setListening(true),
      onInterim: (txt) => setInterim(txt),
      onFinal: (txt) => {
        if (txt) {
          setSpokenNote((prev) => (prev.trim() ? `${prev.trim()} ${txt}` : txt));
          setInterim('');
        }
      },
      onError: (code) => {
        setListening(false);
        setInterim('');
        if ((code === 'language-not-supported' || code === 'network') && isMediaRecorderSupported()) {
          const ch = startCloudAudioCapture({
            lang,
            onStart: () => setListening(true),
            onTranscribing: () => {
              setListening(false);
              setTranscribing(true);
            },
            onFinal: (txt) => {
              setTranscribing(false);
              setSpokenNote((prev) => (prev.trim() ? `${prev.trim()} ${txt}` : txt));
            },
            onError: () => {
              setListening(false);
              setTranscribing(false);
              setVoiceNotice(
                'Could not capture voice right now. Please type below or call 15 / 1122. — آواز محفوظ نہیں ہو سکی، براہِ کرم نیچے لکھیں۔',
              );
            },
            onEnd: () => {
              setListening(false);
              setTranscribing(false);
            },
          });
          recRef.current = ch;
        } else if (code !== 'aborted' && code !== 'no-speech') {
          const isDenied = code === 'not-allowed' || code === 'service-not-allowed';
          setVoiceNotice(
            isDenied || voiceEnv.isInAppBrowser
              ? `Microphone blocked${voiceEnv.browserName ? ` in ${voiceEnv.browserName}` : ''}. Open in Chrome/Safari, type below, or call 15 / 1122. — مائیکروفون بند ہے، Chrome/Safari میں کھولیں یا نیچے لکھیں۔`
              : 'Could not hear clearly. Please try again, type below, or call 15 / 1122. — آواز واضح نہیں آئی، نیچے لکھیں یا 15 / 1122 پر کال کریں۔',
          );
        }
      },
      onEnd: () => {
        setListening(false);
        setInterim('');
      },
    });
    recRef.current = h;
  };

  const grabLocation = () => {
    setGpsBusy(true);
    requestSafeGeolocation(
      lang,
      ({ lat, lng }) => {
        setGpsText(`${lat}, ${lng}`);
        setGpsBusy(false);
        say('آپ کی لوکیشن لگ گئی ہے۔', 'Your location has been attached.', true);
      },
      (err) => {
        setGpsBusy(false);
        onNotify(
          err.title,
          lang === 'ur' ? 'اوپر سے اپنا شہر چن لیں، یا براؤزر میں Location کو Allow کریں۔' : err.detail,
          'warning',
        );
      },
    );
  };

  const pushDigit = (d: string) => {
    setSubmitErr(null);
    setPhoneDigits((prev) => (prev.length >= 11 ? prev : `${prev}${d}`));
  };

  const popDigit = () => {
    setSubmitErr(null);
    setPhoneDigits((prev) => prev.slice(0, -1));
  };

  const submitEasyReport = async () => {
    stopMic();
    const digits = phoneDigits.replace(/\D/g, '');
    if (digits.length < 10) {
      setSubmitErr(
        lang === 'ur'
          ? 'پہلے پورا موبائل نمبر لکھیں (جیسے 03001234567)'
          : 'Please enter your full mobile number (e.g. 03001234567)',
      );
      say('برائے مہربانی پورا موبائل نمبر لکھیں۔', 'Please enter your full mobile number.', true);
      return;
    }

    const groupObj = PERSON_GROUPS.find((g) => g.id === personGroup) || PERSON_GROUPS[0];
    const locLabel = [city, gpsText ? `GPS ${gpsText}` : ''].filter(Boolean).join(' · ') || 'Unknown location';
    const noteText =
      spokenNote.trim() ||
      `Reported via Easy Voice Mode (${groupObj.ageLabel}) near ${locLabel}. Caller requested direct phone/WhatsApp callback.`;

    const payload = {
      category: groupObj.category,
      reporterName: lang === 'ur' ? 'فیملی ممبر (آسان موڈ)' : 'Family member (Easy Mode)',
      reporterContact: digits,
      relationship: groupObj.category === 'missing_vehicle' || groupObj.category === 'missing_belongings' || groupObj.category === 'missing_documents' ? 'Owner' : 'Family member',
      approximateAge: groupObj.ageLabel,
      lastKnownLocationText: locLabel,
      originalContent: noteText.length >= 5 ? noteText : `${noteText} (Easy Mode)`,
      unknowns: ['Exact details pending callback', 'Submitted via Easy Voice Mode'],
      consentAcknowledged: true as const,
      contactPhone: digits,
      contactMethods: ['whatsapp', 'call'] as ('whatsapp' | 'call')[],
      directContactConsent: true,
    };

    setSubmitting(true);
    setSubmitErr(null);

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      const queued = enqueueOfflineReport(payload, `${groupObj.en} · ${locLabel}`);
      let photoMsg = '';
      if (easyPhoto) {
        const savedRes = await saveOfflinePhoto(queued.id, {
          photoBase64: easyPhoto,
          photoMimeType: easyPhotoMime,
          photoPublicConsent: true,
        });
        if (savedRes.saved) {
          markOfflineReportHasPhoto(queued.id, true);
          photoMsg = lang === 'ur' ? ' تصویر بھی محفوظ کر لی گئی ہے۔' : ' Photo queued for upload.';
        } else {
          photoMsg =
            savedRes.reason === 'too_large'
              ? lang === 'ur'
                ? ' تصویر 2MB سے بڑی تھی، صرف رپورٹ محفوظ ہوئی۔'
                : ' Photo exceeded 2 MB cap; report text was queued.'
              : lang === 'ur'
                ? ' تصویر محفوظ نہ ہو سکی، صرف رپورٹ قطار میں ہے۔'
                : ' Photo could not be queued locally; report text was queued.';
        }
      }
      setSubmitting(false);
      onNotify(
        lang === 'ur' ? 'آف لائن محفوظ ہو گئی' : 'Saved offline',
        (lang === 'ur' ? 'انٹرنیٹ آتے ہی بھیج دی جائے گی۔' : 'Will send automatically when online.') + photoMsg,
        easyPhoto && photoMsg.includes('could not') ? 'warning' : 'info',
      );
      say('انٹرنیٹ بند ہے، رپورٹ محفوظ کر دی گئی ہے۔ انٹرنیٹ آتے ہی بھیج دی جائے گی۔', 'Saved offline. It will send automatically once internet returns.', true);
      setEasyPhoto(null);
      setScreen('home');
      setStep(1);
      return;
    }

    try {
      const res = await apiFetch<{
        reportId: string;
        publicReference: string;
        verificationToken: string;
      }>('/public/reports', {
        method: 'POST',
        body: {
          ...payload,
          ...(easyPhoto
            ? { photoBase64: easyPhoto, photoMimeType: easyPhotoMime, photoPublicConsent: true }
            : {}),
        },
      });
      setReceipt({
        publicReference: res.publicReference,
        verificationToken: res.verificationToken,
      });
      setEasyPhoto(null);
      say(
        'آپ کی رپورٹ پہنچ گئی ہے۔ ہماری ٹیم جلد آپ کو کال کرے گی۔',
        'Your report has been received. Our team will call you back shortly.',
        true,
      );
      onNotify(
        lang === 'ur' ? 'رپورٹ بھیج دی گئی' : 'Report sent',
        res.publicReference,
        'success',
      );
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Unable to send report right now.';
      setSubmitErr(msg);
      say('رپورٹ نہیں بھیجی جا سکی، دوبارہ کوشش کریں۔', 'Could not send report. Please try again.', true);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-canvas-grid text-ink flex flex-col">
      {/* Calm, Giant-Target Header */}
      <header className="sticky top-0 z-30 border-b border-line bg-panel/95 backdrop-blur-md px-4 sm:px-6 py-3 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="h-10 w-10 rounded-xl bg-navy text-[#7CE0DB] flex items-center justify-center font-display font-extrabold text-lg shrink-0">
            K
          </div>
          <div className="min-w-0">
            <div className="font-display font-bold text-base sm:text-lg leading-tight truncate">
              {lang === 'ur' ? 'کھوج · آسان موڈ' : 'KHOJ · Easy Mode'}
            </div>
            <div className="text-xs text-muted leading-tight truncate">
              {lang === 'ur' ? 'بڑے بٹن اور آواز سے مدد' : 'Big buttons & voice guidance'}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => {
              const next = !autoSpeak;
              setAutoSpeak(next);
              if (!next) {
                stopSpeaking();
                setSpeaking(false);
              }
            }}
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs sm:text-sm font-semibold cursor-pointer whitespace-nowrap ${
              autoSpeak ? 'border-accent bg-accent-soft text-ink' : 'border-line bg-canvas text-muted'
            }`}
            aria-label="Toggle voice reading"
          >
            {autoSpeak ? <Volume2 className={`h-4 w-4 text-accent ${speaking ? 'animate-pulse' : ''}`} /> : <VolumeX className="h-4 w-4" />}
            <span className="hidden sm:inline">{lang === 'ur' ? (autoSpeak ? 'آواز آن' : 'آواز بند') : autoSpeak ? 'Voice ON' : 'Voice OFF'}</span>
          </button>

          <button
            type="button"
            onClick={() => onSetLang(lang === 'en' ? 'ur' : 'en')}
            className="rounded-xl border border-line bg-canvas hover:bg-subtle px-3 py-2 text-xs sm:text-sm font-bold text-ink cursor-pointer whitespace-nowrap"
          >
            {lang === 'en' ? 'اردو' : 'EN'}
          </button>

          <button
            type="button"
            onClick={onExit}
            className="inline-flex items-center gap-1.5 rounded-xl border border-line bg-panel hover:bg-subtle px-3 py-2 text-xs sm:text-sm font-semibold text-ink cursor-pointer whitespace-nowrap"
          >
            <LayoutGrid className="h-4 w-4 text-muted" />
            <span className="hidden sm:inline">{lang === 'ur' ? 'مکمل ویب سائٹ' : 'Full Website'}</span>
          </button>
        </div>
      </header>

      <main className="flex-1 w-full max-w-4xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
        {screen === 'home' && (
          <div className="space-y-6 animate-panel" dir={regionalLang === 'en' ? 'ltr' : 'rtl'}>
            <div className="text-center space-y-2">
              <h1 className="font-display text-2xl sm:text-4xl font-extrabold text-ink">
                {rc.homeTitle}
              </h1>
              <p className="text-sm sm:text-base text-muted">
                {rc.homeSub}
              </p>
            </div>

            {/* 4 Giant Picture Buttons */}
            <div className="grid gap-4 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => {
                  setReceipt(null);
                  setStep(1);
                  setScreen('report');
                }}
                className="interactive-tile rounded-2xl border-2 border-coral-crit/35 bg-panel hover:border-coral-crit p-7 sm:p-8 flex flex-col items-center justify-center text-center gap-4 min-h-[180px] cursor-pointer"
              >
                <span className="h-16 w-16 rounded-2xl bg-coral-crit text-white flex items-center justify-center shadow-md">
                  <Mic className="h-8 w-8" />
                </span>
                <div>
                  <div className="font-display text-xl sm:text-2xl font-extrabold text-ink">
                    {rc.btnReport}
                  </div>
                  <div className="text-sm text-muted mt-1">
                    {rc.btnReportSub}
                  </div>
                </div>
              </button>

              <button
                type="button"
                onClick={() => {
                  say('کسی کو دیکھا ہے سیکشن کھل رہا ہے۔', 'Opening the spotted someone page.', true);
                  onOpenSpotted();
                }}
                className="interactive-tile rounded-2xl border-2 border-accent/35 bg-panel hover:border-accent p-7 sm:p-8 flex flex-col items-center justify-center text-center gap-4 min-h-[180px] cursor-pointer"
              >
                <span className="h-16 w-16 rounded-2xl bg-accent text-white flex items-center justify-center shadow-md">
                  <SearchCheck className="h-8 w-8" />
                </span>
                <div>
                  <div className="font-display text-xl sm:text-2xl font-extrabold text-ink">
                    {rc.btnSpotted}
                  </div>
                  <div className="text-sm text-muted mt-1">
                    {rc.btnSpottedSub}
                  </div>
                </div>
              </button>

              <button
                type="button"
                onClick={() => setScreen('call')}
                className="interactive-tile rounded-2xl border-2 border-amber-warn/40 bg-panel hover:border-amber-warn p-7 sm:p-8 flex flex-col items-center justify-center text-center gap-4 min-h-[180px] cursor-pointer"
              >
                <span className="h-16 w-16 rounded-2xl bg-amber-warn text-white flex items-center justify-center shadow-md">
                  <Phone className="h-8 w-8" />
                </span>
                <div>
                  <div className="font-display text-xl sm:text-2xl font-extrabold text-ink">
                    {rc.btnCall}
                  </div>
                  <div className="text-sm text-muted mt-1">
                    {rc.btnCallSub}
                  </div>
                </div>
              </button>

              <button
                type="button"
                onClick={() => {
                  window.dispatchEvent(new CustomEvent('khoj:open-voice'));
                }}
                className="interactive-tile rounded-2xl border-2 border-navy/25 bg-panel hover:border-accent p-7 sm:p-8 flex flex-col items-center justify-center text-center gap-4 min-h-[180px] cursor-pointer"
              >
                <span className="h-16 w-16 rounded-2xl bg-navy text-[#7CE0DB] flex items-center justify-center shadow-md">
                  <Volume2 className="h-8 w-8" />
                </span>
                <div>
                  <div className="font-display text-xl sm:text-2xl font-extrabold text-ink">
                    {rc.btnVoice}
                  </div>
                  <div className="text-sm text-muted mt-1">
                    {rc.btnVoiceSub}
                  </div>
                </div>
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
              <button
                type="button"
                onClick={() =>
                  say(
                    'گمشدہ رپورٹ لکھوانے کے لیے پہلا لال بٹن دبائیں۔ آپ کو کچھ لکھنے کی ضرورت نہیں، صرف بول کر بتا دیں۔',
                    'Tap the red button to report a missing person. You do not need to read or type, just speak.',
                    true,
                  )
                }
                className="inline-flex items-center gap-2 rounded-xl border border-line bg-panel hover:bg-subtle px-4 py-2.5 text-sm font-semibold text-ink cursor-pointer"
              >
                <Volume2 className="h-4 w-4 text-accent" />
                <span>{lang === 'ur' ? 'دوبارہ سنیں' : 'Hear instructions again'}</span>
              </button>
              <button
                type="button"
                onClick={onOpenDirectory}
                className="inline-flex items-center gap-2 rounded-xl border border-line bg-panel hover:bg-subtle px-4 py-2.5 text-sm font-semibold text-ink cursor-pointer"
              >
                <MapPin className="h-4 w-4 text-accent" />
                <span>{lang === 'ur' ? 'ہسپتال اور ایدھی سینٹرز' : 'Nearby Hospitals & Edhi'}</span>
              </button>
            </div>

            {/* Regional Language Quick Emergency Guide */}
            <div className="rounded-2xl border border-line bg-panel p-5 space-y-3 text-center">
              <div className="flex flex-wrap justify-center gap-1.5">
                {(
                  [
                    ['ur', 'اردو'],
                    ['pa', 'پنجابی'],
                    ['sd', 'سنڌي'],
                    ['ps', 'پښتو'],
                    ['en', 'English'],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setRegionalLang(id)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer transition-colors ${
                      regionalLang === id ? 'bg-accent text-white' : 'bg-subtle text-muted hover:text-ink'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <p className="text-sm font-medium text-ink leading-relaxed max-w-xl mx-auto">
                {rc.guide}
              </p>
              <div className="flex flex-wrap justify-center gap-2 pt-1">
                {['15', '1122', '115', '1099'].map((num) => (
                  <a
                    key={num}
                    href={`tel:${num}`}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-navy text-white px-3.5 py-2 text-xs font-mono font-bold hover:opacity-90"
                  >
                    <Phone className="h-3.5 w-3.5 text-[#7CE0DB]" />
                    <span>{num}</span>
                  </a>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* Emergency One-Tap Dialer Screen */}
        {screen === 'call' && (
          <div className="space-y-6 animate-panel" dir={regionalLang === 'en' ? 'ltr' : 'rtl'}>
            <button
              type="button"
              onClick={() => setScreen('home')}
              className="inline-flex items-center gap-2 rounded-xl border border-line bg-panel hover:bg-subtle px-4 py-2.5 text-sm font-semibold text-ink cursor-pointer"
            >
              <ArrowLeft className="h-4 w-4 rtl:rotate-180" />
              <span>{lang === 'ur' ? 'واپس' : 'Back'}</span>
            </button>

            <h1 className="font-display text-2xl sm:text-3xl font-extrabold text-ink text-center">
              {rc.callHeading}
            </h1>

            <div className="grid gap-4 sm:grid-cols-2">
              {EMERGENCY_CARDS.map((card) => (
                <a
                  key={card.num}
                  href={`tel:${card.num}`}
                  className="interactive-tile rounded-2xl border-2 border-line bg-panel hover:border-accent p-6 flex items-center justify-between gap-4"
                >
                  <div className="space-y-1">
                    <div className="font-display text-xl font-bold text-ink">
                      {lang === 'ur' ? card.ur : card.en}
                    </div>
                    <div className="text-sm text-muted">{lang === 'ur' ? card.subUr : card.subEn}</div>
                  </div>
                  <div className="flex flex-col items-center gap-1 rounded-xl bg-accent text-white px-5 py-3 shrink-0">
                    <Phone className="h-5 w-5" />
                    <span className="font-mono text-2xl font-extrabold tabular-nums">{card.num}</span>
                  </div>
                </a>
              ))}
            </div>
          </div>
        )}

        {/* 3-Step Voice-Guided Missing Person Report */}
        {screen === 'report' && (
          <div className="space-y-6 animate-panel">
            <div className="flex items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => {
                  stopMic();
                  if (receipt) {
                    setReceipt(null);
                    setScreen('home');
                  } else if (step > 1) {
                    setStep((s) => (s - 1) as 1 | 2 | 3);
                  } else {
                    setScreen('home');
                  }
                }}
                className="inline-flex items-center gap-2 rounded-xl border border-line bg-panel hover:bg-subtle px-4 py-2.5 text-sm font-semibold text-ink cursor-pointer"
              >
                <ArrowLeft className="h-4 w-4 rtl:rotate-180" />
                <span>{lang === 'ur' ? 'واپس' : 'Back'}</span>
              </button>
              {!receipt && (
                <div className="font-mono text-sm font-bold text-accent tabular-nums">
                  {lang === 'ur' ? `مرحلہ ${step} / 3` : `Step ${step} / 3`}
                </div>
              )}
            </div>

            {receipt ? (
              <div className="rounded-2xl border-2 border-accent/50 bg-panel p-6 sm:p-8 text-center space-y-6 animate-panel">
                <CheckCircle2 className="h-16 w-16 text-accent mx-auto" />
                <div>
                  <h2 className="font-display text-2xl sm:text-3xl font-extrabold text-ink">
                    {lang === 'ur' ? 'رپورٹ بھیج دی گئی ہے' : 'Your report has been sent'}
                  </h2>
                  <p className="text-sm sm:text-base text-muted mt-2">
                    {lang === 'ur'
                      ? 'ہماری ٹیم جلد آپ کے نمبر پر کال یا واٹس ایپ کرے گی۔'
                      : 'Our response team will call or WhatsApp you shortly.'}
                  </p>
                </div>

                <div className="rounded-xl bg-subtle/60 border border-line p-4 inline-block mx-auto">
                  <div className="text-xs text-muted">{lang === 'ur' ? 'ریفرنس نمبر' : 'Reference Code'}</div>
                  <div className="font-mono text-2xl font-extrabold text-ink mt-1">{receipt.publicReference}</div>
                </div>

                <div className="max-w-xs mx-auto">
                  <QrCodeCard reference={receipt.publicReference} lang={lang} />
                </div>

                <div className="rounded-xl border border-line bg-canvas p-4 max-w-md mx-auto text-start space-y-2">
                  <div className="text-xs font-bold uppercase tracking-wider text-accent">
                    {lang === 'ur' ? 'اب آگے کیا ہوگا؟' : 'What happens next'}
                  </div>
                  <ol className="space-y-1.5 text-xs text-ink leading-relaxed list-decimal list-inside">
                    <li>
                      {lang === 'ur'
                        ? 'مجاز ریسپانڈر آپ کی رپورٹ کا جائزہ لے گا (انسانی تصدیق کے بغیر عوامی اشاعت نہیں ہوتی)۔'
                        : 'An authorized responder reviews your report (no public release without human review).'}
                    </li>
                    <li>
                      {lang === 'ur'
                        ? 'اپنے ریفرنس کوڈ کے ساتھ منظور شدہ اپ ڈیٹس محفوظ طریقے سے دیکھی جا سکتی ہیں۔'
                        : 'Track approved updates safely using your reference code.'}
                    </li>
                    <li>
                      {lang === 'ur'
                        ? 'فوری خطرے کی صورت میں سیدھی کال کریں: 15 / 1122 / 115 / 1099۔'
                        : 'For immediate danger, call 15 / 1122 / 115 / 1099 directly.'}
                    </li>
                  </ol>
                  <p className="text-[11px] text-muted pt-1.5 border-t border-line/60">
                    {lang === 'ur'
                      ? 'نوٹ: خودکار SMS یا WhatsApp تصدیقی پیغامات کے لیے بیرونی میسجنگ گیٹ وے درکار ہے۔'
                      : 'Note: Automated SMS/WhatsApp confirmations require an external messaging gateway.'}
                  </p>
                </div>

                <div className="flex flex-wrap items-center justify-center gap-3">
                  <a
                    href={`https://wa.me/?text=${encodeURIComponent(`KHOJ Report Reference: ${receipt.publicReference}\nTrack: ${window.location.origin}/?ref=${encodeURIComponent(receipt.publicReference)}`)}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-2 rounded-xl bg-accent hover:bg-accent-hover text-white px-5 py-3 text-sm font-bold"
                  >
                    <MessageCircle className="h-5 w-5" />
                    <span>{lang === 'ur' ? 'واٹس ایپ پر محفوظ کریں' : 'Save on WhatsApp'}</span>
                  </a>
                  <button
                    type="button"
                    onClick={() => {
                      setReceipt(null);
                      setStep(1);
                      setSpokenNote('');
                      setPhoneDigits('03');
                      setEasyPhoto(null);
                      setScreen('home');
                    }}
                    className="rounded-xl border border-line bg-canvas hover:bg-subtle px-5 py-3 text-sm font-bold text-ink cursor-pointer"
                  >
                    {lang === 'ur' ? 'ہوم پر جائیں' : 'Done'}
                  </button>
                </div>
              </div>
            ) : (
              <div className="rounded-2xl border border-line bg-panel p-5 sm:p-8 space-y-6">
                {/* Step 1: Who & Where */}
                {step === 1 && (
                  <>
                    <div className="text-center space-y-1" dir={regionalLang === 'en' ? 'ltr' : 'rtl'}>
                      <h2 className="font-display text-2xl font-extrabold text-ink">
                        {rc.step1Title}
                      </h2>
                      <p className="text-sm text-muted">
                        {rc.step1Sub}
                      </p>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                      {PERSON_GROUPS.map((g) => {
                        const Icon = g.icon;
                        const active = personGroup === g.id;
                        return (
                          <button
                            key={g.id}
                            type="button"
                            onClick={() => setPersonGroup(g.id)}
                            className={`interactive-tile rounded-2xl border-2 p-5 flex flex-col items-center gap-2 cursor-pointer ${
                              active ? 'border-accent bg-accent-soft' : 'border-line bg-canvas'
                            }`}
                          >
                            <Icon className={`h-9 w-9 ${active ? 'text-accent' : 'text-ink'}`} />
                            <span className="font-display text-lg font-bold text-ink">
                              {lang === 'ur' ? g.ur : g.en}
                            </span>
                          </button>
                        );
                      })}
                    </div>

                    <div className="pt-2 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-display text-lg font-bold text-ink">
                          {lang === 'ur' ? 'شہر چنیں (یا لوکیشن لگائیں)' : 'Choose city (or tap GPS)'}
                        </span>
                        <button
                          type="button"
                          onClick={grabLocation}
                          disabled={gpsBusy}
                          className="inline-flex items-center gap-2 rounded-xl bg-navy text-white px-4 py-2.5 text-sm font-bold cursor-pointer disabled:opacity-60"
                        >
                          {gpsBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <MapPin className="h-4 w-4 text-[#7CE0DB]" />}
                          <span>{gpsText ? (lang === 'ur' ? 'لوکیشن لگ گئی ✓' : 'GPS Attached ✓') : lang === 'ur' ? 'میری لوکیشن لگائیں' : 'Share Location'}</span>
                        </button>
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                        {CITIES.map((c) => {
                          const active = city === c.en;
                          return (
                            <button
                              key={c.en}
                              type="button"
                              onClick={() => setCity(active ? '' : c.en)}
                              className={`rounded-xl border-2 py-3 px-3 text-base font-bold cursor-pointer transition-colors ${
                                active ? 'border-accent bg-accent text-white' : 'border-line bg-canvas text-ink hover:border-accent/50'
                              }`}
                            >
                              {lang === 'ur' ? c.ur : c.en}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => setStep(2)}
                      className="btn-primary-polish w-full rounded-2xl bg-accent hover:bg-accent-hover text-white py-4 text-lg font-extrabold flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <span>{lang === 'ur' ? 'آگے بڑھیں' : 'Next Step'}</span>
                      <ArrowRight className="h-5 w-5 rtl:rotate-180" />
                    </button>
                  </>
                )}

                {/* Step 2: Speak What Happened */}
                {step === 2 && (
                  <div className="space-y-6 text-center">
                    <div className="space-y-1" dir={regionalLang === 'en' ? 'ltr' : 'rtl'}>
                      <h2 className="font-display text-2xl font-extrabold text-ink">
                        {rc.step2Title}
                      </h2>
                      <p className="text-sm text-muted">
                        {rc.step2Sub}
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={toggleMic}
                      disabled={transcribing}
                      className={`mx-auto h-36 w-36 rounded-full flex flex-col items-center justify-center gap-2 text-white shadow-xl cursor-pointer transition-all ${
                        listening ? 'bg-coral-crit voice-glow-ring scale-105' : 'bg-accent hover:bg-accent-hover'
                      }`}
                    >
                      {transcribing ? (
                        <Loader2 className="h-12 w-12 animate-spin" />
                      ) : listening ? (
                        <MicOff className="h-12 w-12" />
                      ) : (
                        <Mic className="h-12 w-12" />
                      )}
                      <span className="font-display text-lg font-extrabold">
                        {transcribing
                          ? lang === 'ur' ? 'لکھ رہے ہیں...' : 'Saving...'
                          : listening
                            ? lang === 'ur' ? 'روکیں' : 'Stop'
                            : lang === 'ur' ? 'بولیں' : 'Speak'}
                      </span>
                    </button>

                    {voiceNotice && (
                      <div className="rounded-xl border border-amber-warn/40 bg-subtle px-4 py-3 text-xs sm:text-sm text-ink leading-relaxed text-start">
                        {voiceNotice}
                      </div>
                    )}

                    {(interim || spokenNote) && (
                      <div className="rounded-xl border border-line bg-canvas p-4 text-start space-y-1">
                        <div className="text-xs font-medium text-muted">
                          {lang === 'ur' ? 'آپ کی بات:' : 'Your note:'}
                        </div>
                        <p className="text-base font-medium text-ink leading-relaxed">
                          {spokenNote} {interim && <span className="text-accent">{interim}</span>}
                        </p>
                      </div>
                    )}

                    <textarea
                      rows={2}
                      value={spokenNote}
                      onChange={(e) => setSpokenNote(e.target.value)}
                      placeholder={lang === 'ur' ? 'چاہیں تو یہاں لکھ بھی سکتے ہیں...' : 'Or optionally type here...'}
                      className="w-full rounded-xl border border-line bg-canvas px-4 py-3 text-base text-ink outline-none"
                    />

                    {/* Optional Missing Person Photo */}
                    <div className="rounded-xl border border-line bg-subtle/40 p-4 space-y-3 text-start">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-display text-base font-bold text-ink">
                          {lang === 'ur' ? 'گمشدہ شخص کی تصویر لگائیں (اختیاری)' : 'Add missing person photo (optional)'}
                        </span>
                        <div className="flex items-center gap-2">
                          <label className="inline-flex items-center gap-1.5 rounded-xl bg-navy text-white px-3.5 py-2 text-sm font-bold cursor-pointer">
                            <Camera className="h-4 w-4 text-[#7CE0DB]" />
                            <span>{lang === 'ur' ? 'کیمرہ' : 'Camera'}</span>
                            <input
                              type="file"
                              accept="image/jpeg,image/png,image/webp"
                              capture="environment"
                              className="hidden"
                              onChange={async (e) => {
                                const file = e.target.files?.[0];
                                e.target.value = '';
                                if (!file) return;
                                setEasyPhotoBusy(true);
                                try {
                                  const prepared = await preparePhotoForSearch(file);
                                  setEasyPhoto(prepared.dataUrl);
                                  setEasyPhotoMime(prepared.mimeType);
                                } catch {
                                  onNotify(lang === 'ur' ? 'تصویر لوڈ نہیں ہو سکی' : 'Could not read photo', undefined, 'warning');
                                } finally {
                                  setEasyPhotoBusy(false);
                                }
                              }}
                            />
                          </label>
                          <label className="inline-flex items-center gap-1.5 rounded-xl border-2 border-line bg-canvas hover:bg-subtle text-ink px-3.5 py-2 text-sm font-bold cursor-pointer">
                            {easyPhotoBusy ? <Loader2 className="h-4 w-4 animate-spin text-accent" /> : <ImagePlus className="h-4 w-4 text-accent" />}
                            <span>{lang === 'ur' ? 'گیلری' : 'Gallery'}</span>
                            <input
                              type="file"
                              accept="image/jpeg,image/png,image/webp"
                              className="hidden"
                              onChange={async (e) => {
                                const file = e.target.files?.[0];
                                e.target.value = '';
                                if (!file) return;
                                setEasyPhotoBusy(true);
                                try {
                                  const prepared = await preparePhotoForSearch(file);
                                  setEasyPhoto(prepared.dataUrl);
                                  setEasyPhotoMime(prepared.mimeType);
                                } catch {
                                  onNotify(lang === 'ur' ? 'تصویر لوڈ نہیں ہو سکی' : 'Could not read photo', undefined, 'warning');
                                } finally {
                                  setEasyPhotoBusy(false);
                                }
                              }}
                            />
                          </label>
                        </div>
                      </div>
                      {easyPhoto && (
                        <div className="flex items-center gap-3">
                          <img src={easyPhoto} alt="Missing person" className="w-16 h-16 rounded-xl object-cover border border-line" />
                          <span className="flex-1 text-sm font-semibold text-accent">
                            {lang === 'ur' ? 'تصویر لگ گئی ✓' : 'Photo attached ✓'}
                          </span>
                          <button
                            type="button"
                            onClick={() => setEasyPhoto(null)}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-line bg-canvas text-xs font-bold text-ink cursor-pointer"
                          >
                            <X className="h-3.5 w-3.5" />
                            <span>{lang === 'ur' ? 'ہٹائیں' : 'Remove'}</span>
                          </button>
                        </div>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        stopMic();
                        setStep(3);
                      }}
                      className="btn-primary-polish w-full rounded-2xl bg-accent hover:bg-accent-hover text-white py-4 text-lg font-extrabold flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <span>{lang === 'ur' ? 'آگے بڑھیں (نمبر لکھیں)' : 'Next Step (Phone Number)'}</span>
                      <ArrowRight className="h-5 w-5 rtl:rotate-180" />
                    </button>
                  </div>
                )}

                {/* Step 3: Giant Numeric Dialpad */}
                {step === 3 && (
                  <div className="space-y-5">
                    <div className="text-center space-y-1" dir={regionalLang === 'en' ? 'ltr' : 'rtl'}>
                      <h2 className="font-display text-2xl font-extrabold text-ink">
                        {rc.step3Title}
                      </h2>
                      <p className="text-sm text-muted">
                        {rc.step3Sub}
                      </p>
                    </div>

                    <div className="rounded-2xl border-2 border-accent/50 bg-canvas px-4 py-4 text-center font-mono text-3xl sm:text-4xl font-extrabold tracking-widest text-ink tabular-nums min-h-[70px] flex items-center justify-center">
                      {phoneDigits || '03XX-XXXXXXX'}
                    </div>

                    <div className="grid grid-cols-3 gap-2.5 max-w-sm mx-auto" dir="ltr">
                      {['1', '2', '3', '4', '5', '6', '7', '8', '9', '00', '0'].map((key) => (
                        <button
                          key={key}
                          type="button"
                          onClick={() => {
                            if (key === '00') {
                              pushDigit('0');
                              pushDigit('0');
                            } else {
                              pushDigit(key);
                            }
                          }}
                          className="h-16 rounded-xl border border-line bg-canvas hover:bg-subtle active:scale-95 font-mono text-2xl font-extrabold text-ink cursor-pointer transition-transform"
                        >
                          {key}
                        </button>
                      ))}
                      <button
                        type="button"
                        onClick={popDigit}
                        className="h-16 rounded-xl border border-coral-crit/40 bg-panel hover:bg-subtle active:scale-95 text-coral-crit flex items-center justify-center cursor-pointer transition-transform"
                        aria-label="Delete digit"
                      >
                        <Delete className="h-7 w-7" />
                      </button>
                    </div>

                    {submitErr && (
                      <div className="rounded-xl border border-coral-crit/40 bg-coral-crit/10 px-4 py-3 text-sm font-semibold text-coral-crit text-center">
                        {submitErr}
                      </div>
                    )}

                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => void submitEasyReport()}
                      className="btn-primary-polish w-full rounded-2xl bg-accent hover:bg-accent-hover disabled:opacity-60 text-white py-4 text-xl font-extrabold flex items-center justify-center gap-2 cursor-pointer"
                    >
                      {submitting ? <Loader2 className="h-6 w-6 animate-spin" /> : <CheckCircle2 className="h-6 w-6" />}
                      <span>{submitting ? (lang === 'ur' ? 'بھیج رہے ہیں...' : 'Sending...') : lang === 'ur' ? 'رپورٹ بھیجیں' : 'Send Report Now'}</span>
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </main>
    </div>
  );
}
