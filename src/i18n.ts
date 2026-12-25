export type Language = 'en' | 'ur';

export const COPY: Record<
  Language,
  {
    brand: string;
    tagline: string;
    navGroupWorkspace: string;
    navGroupPortals: string;
    navCases: string;
    navIntake: string;
    navReferrals: string;
    navTasks: string;
    navApprovals: string;
    navInstitutions: string;
    navAgents: string;
    navAudit: string;
    navPublic: string;
    navPartner: string;
    navUsers: string;
    navAnalytics: string;
    navDirectory: string;
    signIn: string;
    signOut: string;
    setupAdmin: string;
    searchPlaceholder: string;
    publicEyebrow: string;
    publicHeroTitle: string;
    publicHeroSubtitle: string;
    publicTabReport: string;
    publicTabSpotted: string;
    publicTabStatus: string;
    publicTabPartner: string;
    publicTabPrivacy: string;
    helplineTitle: string;
    helplineSubtitle: string;
    draftRestored: string;
    clearDraft: string;
    emergencyPolice: string;
    emergencyRescue: string;
    emergencyEdhi: string;
    emergencyChhipa: string;
    emergencyZainab: string;
    emergencyChild: string;
    // Public Portal Safeguards card
    safeguardsTitle: string;
    safeguardsBody: string;
    safeguardsItem1: string;
    safeguardsItem2: string;
    safeguardsItem3: string;
    safeguardsCtaSighting: string;
    safeguardsCtaStatus: string;
    // Report Wizard
    wizardStep1: string;
    wizardStep2: string;
    wizardStep3: string;
    wizardStep4: string;
    step1Title: string;
    step1Subtitle: string;
    step2Title: string;
    step2Subtitle: string;
    step3Title: string;
    step3Subtitle: string;
    step4Title: string;
    step4Subtitle: string;
    btnBack: string;
    btnContinue: string;
    btnSubmitReport: string;
    btnSubmitting: string;
    completenessTitle: string;
    completenessSubtitle: string;
    completenessProvided: string;
    completenessUnknown: string;
    whatsNextTitle: string;
    whatsNext1: string;
    whatsNext2: string;
    whatsNext3: string;
    // Receipt card
    receiptTitle: string;
    receiptSubtitle: string;
    receiptRefLabel: string;
    receiptTokenLabel: string;
    receiptOpenStatus: string;
    receiptDownload: string;
    receiptPrint: string;
    receiptShareSafe: string;
    receiptSubmitAnother: string;
    // Status Lookup
    statusTitle: string;
    statusSubtitle: string;
    statusRefLabel: string;
    statusTokenLabel: string;
    statusBtnCheck: string;
    statusBtnChecking: string;
    statusEmptyHint: string;
    // Partner Application
    partnerTitle: string;
    partnerSubtitle: string;
    partnerSubmitBtn: string;
    // Privacy
    privacyWorkflowTitle: string;
    privacyWorkflowSubtitle: string;
    privacyScopeTitle: string;
    // Sighting Finder Panel
    sightingStep1Title: string;
    sightingStep1Body: string;
    sightingStep2Title: string;
    sightingStep2Body: string;
    sightingStep3Title: string;
    sightingStep3Body: string;
    sightingNoticeTitle: string;
    sightingNoticeBody: string;
    sightingSearchPlaceholder: string;
    sightingFilterAll: string;
    sightingFilterDirect: string;
    sightingFilterMinor: string;
    sightingRefresh: string;
    sightingBtnReport: string;
    sightingEmptyTitle: string;
    sightingEmptyFilteredTitle: string;
  }
> = {
  en: {
    brand: 'KHOJ',
    tagline: 'Uncertainty-aware coordination and human-supervised decision support for missing-person response.',
    navGroupWorkspace: 'Workspace',
    navGroupPortals: 'Portals',
    navCases: 'Case intelligence',
    navIntake: 'Report intake',
    navReferrals: 'Referrals',
    navTasks: 'Verification tasks',
    navApprovals: 'Approval queue',
    navInstitutions: 'Institutions',
    navAgents: 'Agent monitoring',
    navAudit: 'Audit history',
    navPublic: 'Public intake',
    navPartner: 'Partner portal',
    navUsers: 'Users & access',
    navAnalytics: 'Analytics & SLA',
    navDirectory: 'Emergency directory',
    signIn: 'Sign In',
    signOut: 'Sign out',
    setupAdmin: 'Setup Initial Admin',
    searchPlaceholder: 'Search',
    publicEyebrow: 'Public & Family Portal · Private Intake',
    publicHeroTitle: 'Submit a missing-person report or check status safely.',
    publicHeroSubtitle:
      'KHOJ complements existing emergency response services. Unknown details are always allowed — every report is reviewed by authorized humans before any external action.',
    publicTabReport: 'Report Form',
    publicTabSpotted: 'Spotted someone?',
    publicTabStatus: 'Check Status',
    publicTabPartner: 'Partner Application',
    publicTabPrivacy: 'Help & Privacy',
    helplineTitle: 'Immediate emergency helplines (Pakistan)',
    helplineSubtitle: 'Call official services first in urgent or life-safety situations.',
    draftRestored: 'Unsent report draft saved locally on this device',
    clearDraft: 'Clear draft',
    emergencyPolice: 'Police',
    emergencyRescue: 'Rescue',
    emergencyEdhi: 'Edhi',
    emergencyChhipa: 'Chhipa',
    emergencyZainab: 'Missing Child',
    emergencyChild: 'Child Welfare',
    safeguardsTitle: 'Privacy & safety safeguards',
    safeguardsBody:
      'Status tokens are hashed with SHA-256. Phone numbers are never exposed publicly — WhatsApp and SIM Call links unlock only after a sighting with explicit, revocable reporter consent.',
    safeguardsItem1: '01 · Tokenized status lookup (POST)',
    safeguardsItem2: '02 · Minor names minimized automatically',
    safeguardsItem3: '03 · Human review before external action',
    safeguardsCtaSighting: 'Report a sighting →',
    safeguardsCtaStatus: 'Check status',
    wizardStep1: '1. Reporter',
    wizardStep2: '2. Subject & Area',
    wizardStep3: '3. Narrative & Unknowns',
    wizardStep4: '4. Review & Submit',
    step1Title: 'Your contact information',
    step1Subtitle: 'Used strictly by authorized responders if clarification is needed. Never shown publicly.',
    step2Title: 'Subject & last-known location',
    step2Subtitle: 'Leave anything blank or mark it unknown — responders preserve uncertainty explicitly.',
    step3Title: 'Circumstances & explicit unknowns',
    step3Subtitle: 'Describe what is confirmed and flag any details that are still uncertain.',
    step4Title: 'Review before submitting',
    step4Subtitle: 'Confirm known details and explicit unknowns before sending to authorized responders.',
    btnBack: 'Back',
    btnContinue: 'Continue',
    btnSubmitReport: 'Submit private report',
    btnSubmitting: 'Submitting...',
    completenessTitle: 'Intake completeness',
    completenessSubtitle: 'Live count of provided vs explicitly marked unknown fields.',
    completenessProvided: 'Provided',
    completenessUnknown: 'Marked unknown',
    whatsNextTitle: 'What happens next',
    whatsNext1: '1. You receive a one-time verification token.',
    whatsNext2: '2. Authorized responders review your narrative.',
    whatsNext3: '3. You can track approved updates safely using Check Status.',
    receiptTitle: 'Submission confirmed',
    receiptSubtitle: 'Save this verification token privately. It is displayed only once and stored hashed in our database.',
    receiptRefLabel: 'Public Reference',
    receiptTokenLabel: 'One-Time Verification Token',
    receiptOpenStatus: 'Open status check',
    receiptDownload: 'Download receipt',
    receiptPrint: 'Print',
    receiptShareSafe: 'Share Ref on WhatsApp',
    receiptSubmitAnother: 'Submit another report',
    statusTitle: 'Secure status lookup',
    statusSubtitle: 'Credentials are sent via POST body (never in URL query parameters). Only approved status fields are returned.',
    statusRefLabel: 'Reference ID',
    statusTokenLabel: 'Verification token',
    statusBtnCheck: 'Check status',
    statusBtnChecking: 'Checking...',
    statusEmptyHint: 'Enter your reference ID and token to view approved status information.',
    partnerTitle: 'Institutional partner application',
    partnerSubtitle: 'New organizations begin in a pending state. A supervisor must verify credentials before referral access is enabled.',
    partnerSubmitBtn: 'Submit application',
    privacyWorkflowTitle: 'Supervised coordination workflow',
    privacyWorkflowSubtitle: 'Select any stage to see how human oversight is preserved.',
    privacyScopeTitle: 'Scope & limitations',
    sightingStep1Title: 'Select active case',
    sightingStep1Body: 'Review minimized public details. Phone numbers and minor identities stay protected.',
    sightingStep2Title: 'Submit sighting first',
    sightingStep2Body: 'Share where and when you spotted them. Saved as unverified for human review.',
    sightingStep3Title: 'Contact if authorized',
    sightingStep3Body: 'WhatsApp or SIM Call links unlock only if the reporter consented and has not revoked.',
    sightingNoticeTitle: 'Privacy & Safety Notice:',
    sightingNoticeBody:
      'Phone numbers and exact home locations are never displayed publicly. Reporter contact options (WhatsApp / SIM Call) appear only after you submit a relevant sighting and only if the reporter explicitly consented.',
    sightingSearchPlaceholder: 'Search active cases by reference or general area...',
    sightingFilterAll: 'All',
    sightingFilterDirect: 'Contact ready',
    sightingFilterMinor: 'Minor protected',
    sightingRefresh: 'Refresh',
    sightingBtnReport: 'I Spotted This Person',
    sightingEmptyTitle: 'No active public cases listed',
    sightingEmptyFilteredTitle: 'No cases match this filter',
  },
  ur: {
    brand: 'کھوج',
    tagline: 'گمشدہ افراد کی تلاش کے لیے انسانی نگرانی میں کوآرڈینیشن پلیٹ فارم۔',
    navGroupWorkspace: 'ورک اسپیس',
    navGroupPortals: 'پورٹلز',
    navCases: 'کیس انٹیلیجنس',
    navIntake: 'رپورٹ انٹیک',
    navReferrals: 'ریفرلز',
    navTasks: 'تصدیقی ٹاسک',
    navApprovals: 'منظوری کی قطار',
    navInstitutions: 'ادارے',
    navAgents: 'ایجنٹ مانیٹرنگ',
    navAudit: 'آڈٹ ہسٹری',
    navPublic: 'عوامی پورٹل',
    navPartner: 'پارٹنر پورٹل',
    navUsers: 'صارفین اور رسائی',
    navAnalytics: 'تجزیہ و SLA',
    navDirectory: 'ایمرجنسی ڈائریکٹری',
    signIn: 'سائن ان',
    signOut: 'سائن آؤٹ',
    setupAdmin: 'ایڈمن اکاؤنٹ بنائیں',
    searchPlaceholder: 'تلاش کریں',
    publicEyebrow: 'عوامی و خاندانی پورٹل · محفوظ اندراج',
    publicHeroTitle: 'گمشدہ فرد کی رپورٹ درج کریں یا کیس کی صورتحال محفوظ طریقے سے دیکھیں۔',
    publicHeroSubtitle:
      'کھوج سرکاری و فلاحی ایمرجنسی خدمات کا معاون پلیٹ فارم ہے۔ نامعلوم تفصیلات درج کرنے کی اجازت ہے — کسی بھی کارروائی سے پہلے انسانی تصدیق لازمی ہے۔',
    publicTabReport: 'رپورٹ فارم',
    publicTabSpotted: 'کسی کو دیکھا؟',
    publicTabStatus: 'صورتحال دیکھیں',
    publicTabPartner: 'پارٹنر درخواست',
    publicTabPrivacy: 'مدد و پرائیویسی',
    helplineTitle: 'فوری ہنگامی ہیلپ لائنز (پاکستان)',
    helplineSubtitle: 'ہنگامی یا خطرناک صورتحال میں سب سے پہلے سرکاری اداروں سے رابطہ کریں۔',
    draftRestored: 'نامکمل رپورٹ کا مسودہ اس ڈیوائس پر محفوظ ہے',
    clearDraft: 'مسودہ صاف کریں',
    emergencyPolice: 'پولیس',
    emergencyRescue: 'ریسکیو',
    emergencyEdhi: 'ایدھی',
    emergencyChhipa: 'چھیپا',
    emergencyZainab: 'زینب الرٹ',
    emergencyChild: 'چائلڈ پروٹیکشن',
    safeguardsTitle: 'پرائیویسی اور حفاظتی اقدامات',
    safeguardsBody:
      'اسٹیٹس ٹوکن SHA-256 سے محفوظ ہوتے ہیں۔ فون نمبر عوامی طور پر ظاہر نہیں کیے جاتے — واٹس ایپ اور کال لنک صرف واضح اور قابلِ واپسی اجازت کے ساتھ نشاندہی کے بعد کھلتے ہیں۔',
    safeguardsItem1: '01 · محفوظ ٹوکن سے صورتحال دیکھیں (POST)',
    safeguardsItem2: '02 · نابالغ بچوں کی شناخت خودکار محدود',
    safeguardsItem3: '03 · ہر اقدام سے پہلے انسانی نگرانی',
    safeguardsCtaSighting: 'نشاندہی درج کریں ←',
    safeguardsCtaStatus: 'صورتحال دیکھیں',
    wizardStep1: '1. اطلاع دہندہ',
    wizardStep2: '2. فرد اور علاقہ',
    wizardStep3: '3. واقعہ اور نامعلوم امور',
    wizardStep4: '4. جائزہ اور جمع کروائیں',
    step1Title: 'آپ کی رابطہ معلومات',
    step1Subtitle: 'یہ معلومات صرف مجاز ریسپانڈرز کے لیے ہیں۔ عوامی طور پر ظاہر نہیں کی جاتیں۔',
    step2Title: 'گمشدہ فرد اور آخری معلوم مقام',
    step2Subtitle: 'جو بات معلوم نہ ہو اسے خالی چھوڑیں یا نامعلوم منتخب کریں۔',
    step3Title: 'حالات اور نامعلوم تفصیلات',
    step3Subtitle: 'جو حقائق معلوم ہیں وہ لکھیں یا مائیک سے بول کر درج کریں۔',
    step4Title: 'جمع کروانے سے پہلے جائزہ لیں',
    step4Subtitle: 'درج کردہ تفصیلات کی تصدیق کریں تاکہ مجاز ٹیم فوری جائزہ لے سکے۔',
    btnBack: 'واپس',
    btnContinue: 'آگے بڑھیں',
    btnSubmitReport: 'محفوظ رپورٹ جمع کروائیں',
    btnSubmitting: 'جمع ہو رہی ہے...',
    completenessTitle: 'رپورٹ کی تکمیل',
    completenessSubtitle: 'فراہم کردہ بمقابلہ نامعلوم تفصیلات کی لائیو تعداد۔',
    completenessProvided: 'درج شدہ',
    completenessUnknown: 'نامعلوم نشان زدہ',
    whatsNextTitle: 'اس کے بعد کیا ہوگا',
    whatsNext1: '1. آپ کو ایک بار نظر آنے والا تصدیقی ٹوکن ملے گا۔',
    whatsNext2: '2. مجاز ریسپانڈرز آپ کی رپورٹ کا جائزہ لیں گے۔',
    whatsNext3: '3. آپ "صورتحال دیکھیں" سے محفوظ اپ ڈیٹس دیکھ سکتے ہیں۔',
    receiptTitle: 'رپورٹ موصول ہو گئی ہے',
    receiptSubtitle: 'یہ تصدیقی ٹوکن محفوظ جگہ پر رکھیں۔ یہ صرف ایک بار دکھایا جاتا ہے۔',
    receiptRefLabel: 'عوامی ریفرنس نمبر',
    receiptTokenLabel: 'ون ٹائم تصدیقی ٹوکن',
    receiptOpenStatus: 'صورتحال صفحہ کھولیں',
    receiptDownload: 'رسید ڈاؤن لوڈ',
    receiptPrint: 'پرنٹ کریں',
    receiptShareSafe: 'واٹس ایپ پر ریفرنس شیئر',
    receiptSubmitAnother: 'نئی رپورٹ درج کریں',
    statusTitle: 'محفوظ صورتحال چیک کریں',
    statusSubtitle: 'آپ کی معلومات محفوظ POST درخواست کے ذریعے بھیجی جاتی ہیں۔ صرف منظور شدہ اپ ڈیٹس دکھائے جاتے ہیں۔',
    statusRefLabel: 'ریفرنس آئی ڈی',
    statusTokenLabel: 'تصدیقی ٹوکن',
    statusBtnCheck: 'صورتحال دیکھیں',
    statusBtnChecking: 'چیک ہو رہا ہے...',
    statusEmptyHint: 'منظور شدہ تفصیلات دیکھنے کے لیے ریفرنس آئی ڈی اور ٹوکن درج کریں۔',
    partnerTitle: 'پارٹنر ادارے کی درخواست',
    partnerSubtitle: 'نئے ادارے پہلے زیرِ جائزہ حالت میں شامل ہوتے ہیں اور سپروائزر تصدیق کے بعد رسائی حاصل کرتے ہیں۔',
    partnerSubmitBtn: 'درخواست جمع کروائیں',
    privacyWorkflowTitle: 'انسانی نگرانی میں کوآرڈینیشن کا طریقہ کار',
    privacyWorkflowSubtitle: 'کسی بھی مرحلے پر کلک کر کے حفاظتی طریقہ دیکھیں۔',
    privacyScopeTitle: 'دائرہ کار اور حدود',
    sightingStep1Title: 'فعال کیس منتخب کریں',
    sightingStep1Body: 'محدود عوامی تفصیلات دیکھیں۔ فون نمبرز اور بچوں کی شناخت محفوظ رہتی ہے۔',
    sightingStep2Title: 'پہلے نشاندہی درج کریں',
    sightingStep2Body: 'مقام اور وقت بتائیں۔ یہ انسانی تصدیق کے لیے غیر تصدیق شدہ کے طور پر محفوظ ہوتی ہے۔',
    sightingStep3Title: 'اجازت ہونے پر رابطہ',
    sightingStep3Body: 'واٹس ایپ یا کال لنک صرف اسی وقت کھلتے ہیں جب اطلاع دہندہ نے اجازت دی ہو۔',
    sightingNoticeTitle: 'پرائیویسی اور حفاظتی اطلاع:',
    sightingNoticeBody:
      'فون نمبر اور گھر کا مکمل پتہ عوامی طور پر ظاہر نہیں کیا جاتا۔ واٹس ایپ یا کال کا آپشن صرف نشاندہی درج کرنے کے بعد اور اطلاع دہندہ کی واضح اجازت سے کھلتا ہے۔',
    sightingSearchPlaceholder: 'ریفرنس یا علاقے کے نام سے فعال کیس تلاش کریں...',
    sightingFilterAll: 'تمام',
    sightingFilterDirect: 'رابطہ دستیاب',
    sightingFilterMinor: 'بچہ محفوظ',
    sightingRefresh: 'تازہ کریں',
    sightingBtnReport: 'میں نے اس شخص کو دیکھا ہے',
    sightingEmptyTitle: 'فی الحال کوئی فعال عوامی کیس درج نہیں',
    sightingEmptyFilteredTitle: 'اس فلٹر کے مطابق کوئی کیس نہیں ملا',
  },
};
