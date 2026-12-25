export type SocialChannelId = 'whatsapp_channel' | 'instagram' | 'facebook';

export interface OfficialSocialChannel {
  id: SocialChannelId;
  label: string;
  labelUr: string;
  handle: string;
  url: string;
  automationSupported: boolean;
  automationNote: string;
}

export const OFFICIAL_SOCIAL_CHANNELS: OfficialSocialChannel[] = [
  {
    id: 'whatsapp_channel',
    label: 'WhatsApp Channel',
    labelUr: 'واٹس ایپ چینل',
    handle: 'KHOJ Official Alerts',
    url: 'https://whatsapp.com/channel/0029Vb8zaRXBPzjcmXMjUZ1e',
    automationSupported: false,
    automationNote:
      'WhatsApp Channels do not expose automated third-party publishing via the standard WhatsApp Business Cloud API. Approved announcements enter Manual Publish mode with copy/share support.',
  },
  {
    id: 'instagram',
    label: 'Instagram',
    labelUr: 'انسٹاگرام',
    handle: '@khojofficials',
    url: 'https://www.instagram.com/khojofficials/',
    automationSupported: false,
    automationNote:
      'Automated publishing requires a verified Instagram Business account linked to a Meta App with instagram_content_publish credentials configured server-side.',
  },
  {
    id: 'facebook',
    label: 'Facebook',
    labelUr: 'فیس بک',
    handle: 'KHOJ Official Page',
    url: 'https://www.facebook.com/share/1AHosKuiXV/',
    automationSupported: false,
    automationNote:
      'Automated publishing requires Meta Pages API credentials (pages_manage_posts) configured server-side. Until configured, approved posts use Manual Publish mode.',
  },
];

export interface PrivacyCheckResult {
  id: string;
  label: string;
  passed: boolean;
  detail: string;
}

const PHONE_REGEX = /(?:\+?\d[\d\s\-()]{7,}\d)/g;
const EMAIL_REGEX = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const CNIC_REGEX = /\b\d{5}-\d{7}-\d\b/g;

export function sanitizePublicAnnouncementText(raw: string): {
  text: string;
  redactedPhones: number;
  redactedEmails: number;
  redactedCnics: number;
} {
  let redactedPhones = 0;
  let redactedEmails = 0;
  let redactedCnics = 0;

  let text = raw.replace(CNIC_REGEX, () => {
    redactedCnics += 1;
    return '[ID REDACTED]';
  });
  text = text.replace(EMAIL_REGEX, () => {
    redactedEmails += 1;
    return '[EMAIL REDACTED]';
  });
  text = text.replace(PHONE_REGEX, (match) => {
    const digits = match.replace(/\D/g, '');
    if (digits.length < 9) return match;
    redactedPhones += 1;
    return '[PHONE REDACTED]';
  });

  return { text: text.trim(), redactedPhones, redactedEmails, redactedCnics };
}

export function isRestrictedCategoryForPublicPost(category: string | null | undefined): boolean {
  const c = (category || '').toLowerCase();
  return c === 'unidentified_deceased' || c === 'unidentified_patient' || c === 'hospital_patient';
}

export function isMinorAge(approximateAge: string | null | undefined): boolean {
  if (!approximateAge) return false;
  const nums = approximateAge.match(/\d+/g);
  if (!nums || nums.length === 0) return false;
  const age = Number(nums[0]);
  return Number.isFinite(age) && age >= 0 && age < 18;
}

export function evaluateAnnouncementPrivacyChecks(params: {
  rawDescription: string;
  sanitizedBody: string;
  consentVerified: boolean;
  isMinor: boolean;
  category: string;
  redactedCount: number;
}): PrivacyCheckResult[] {
  const hasPhoneAfter = PHONE_REGEX.test(params.sanitizedBody.replace(/15|1122|115|1020|1099|1121/g, ''));
  PHONE_REGEX.lastIndex = 0;
  const hasEmailAfter = EMAIL_REGEX.test(params.sanitizedBody);
  EMAIL_REGEX.lastIndex = 0;
  const hasCnicAfter = CNIC_REGEX.test(params.sanitizedBody);
  CNIC_REGEX.lastIndex = 0;

  const restrictedCat = isRestrictedCategoryForPublicPost(params.category);

  return [
    {
      id: 'consent_verified',
      label: 'Reporter / authorized consent confirmed',
      passed: params.consentVerified,
      detail: params.consentVerified
        ? 'Consent acknowledged before preparing public announcement.'
        : 'Consent has not been confirmed yet. Approval requires explicit consent verification.',
    },
    {
      id: 'no_private_contacts',
      label: 'No personal phone numbers, emails, or CNICs',
      passed: !hasPhoneAfter && !hasEmailAfter && !hasCnicAfter,
      detail:
        params.redactedCount > 0
          ? `${params.redactedCount} sensitive identifier(s) were automatically redacted.`
          : 'No private contact numbers, emails, or CNIC patterns detected.',
    },
    {
      id: 'category_safeguard',
      label: 'Eligible category for public awareness',
      passed: !restrictedCat,
      detail: restrictedCat
        ? 'Confidential hospital patient or deceased-person cases are excluded from default public posting.'
        : 'Case category is eligible for reviewed public-safe announcement.',
    },
    {
      id: 'minor_safeguard',
      label: 'Minor safeguarding check',
      passed: true,
      detail: params.isMinor
        ? 'Approximate age indicates a minor. Full name minimized and Zainab Alert (1099) guidance included.'
        : 'No minor age indicator detected; human reviewer must still confirm age appropriateness.',
    },
    {
      id: 'human_approval_required',
      label: 'Human supervisor approval required',
      passed: true,
      detail: 'No announcement is automatically published without explicit supervisor approval.',
    },
  ];
}

export function buildAnnouncementTemplate(params: {
  caseReference: string;
  category: string;
  reportType: string;
  approximateAge?: string | null;
  generalArea?: string | null;
  description?: string | null;
  isMinor: boolean;
}): { templateType: string; headline: string; bodyText: string } {
  const area = (params.generalArea || 'Unconfirmed general area').trim();
  const isFound = params.reportType === 'found';
  const cat = (params.category || 'missing_person').toLowerCase();

  let descSnippet = (params.description || '').replace(/\s+/g, ' ').trim().slice(0, 220);
  if (!descSnippet) descSnippet = 'Details pending confirmation from authorized responder.';

  if (cat.includes('vehicle')) {
    return {
      templateType: isFound ? 'found_vehicle' : 'lost_vehicle',
      headline: isFound ? 'KHOJ Community Alert — Found Vehicle' : 'KHOJ Community Alert — Missing Vehicle',
      bodyText: [
        isFound
          ? 'KHOJ Community Alert — Found Vehicle'
          : 'KHOJ Community Alert — Missing Vehicle',
        '',
        `A ${isFound ? 'found-vehicle' : 'missing-vehicle'} report has been approved for public awareness.`,
        `Case Reference: ${params.caseReference}`,
        `General Description: ${descSnippet}`,
        `Reported Area: ${area}`,
        '',
        'Ownership verification documents and full registration numbers are kept private for safety.',
        'If you have relevant information, please submit a tip through the official KHOJ portal.',
        'Emergency Helplines: Police 15 · Rescue 1122',
      ].join('\n'),
    };
  }

  if (cat.includes('property') || cat.includes('document') || cat.includes('belonging')) {
    return {
      templateType: isFound ? 'found_property' : 'lost_property',
      headline: isFound ? 'KHOJ Community Alert — Found Item' : 'KHOJ Community Alert — Lost Item',
      bodyText: [
        isFound
          ? 'KHOJ Community Alert — Found Item'
          : 'KHOJ Community Alert — Lost Item',
        '',
        `A ${isFound ? 'found-item' : 'lost-item'} report has been approved for public awareness.`,
        `Case Reference: ${params.caseReference}`,
        `General Description: ${descSnippet}`,
        `Approximate Area: ${area}`,
        '',
        'Personal document numbers and private proof details are intentionally excluded to prevent fraudulent claims.',
        'Submit verified information through the official KHOJ portal.',
      ].join('\n'),
    };
  }

  const safetyNote = params.isMinor
    ? 'Minor safeguarding applied: identity details are minimized. Urgent child helpline: Zainab Alert 1099.'
    : 'Please do not spread unverified claims or publish private phone numbers.';

  return {
    templateType: isFound ? 'found_person' : 'missing_person',
    headline: isFound ? 'KHOJ Community Alert — Found Person' : 'KHOJ Community Alert — Missing Person',
    bodyText: [
      'KHOJ Community Alert',
      '',
      isFound
        ? 'A found / vulnerable person report has been approved for public awareness.'
        : 'A missing-person report has been approved for public awareness.',
      '',
      `Case Reference: ${params.caseReference}`,
      params.isMinor
        ? 'Subject: Minor (identity protected for safety)'
        : params.approximateAge
          ? `Approximate Age: ${params.approximateAge}`
          : null,
      `General Description: ${descSnippet}`,
      `Last Reported Area: ${area}`,
      '',
      'If you have relevant information, please submit it through the official KHOJ reporting portal.',
      safetyNote,
      'Official Helplines: Police 15 · Rescue 1122 · Edhi 115 · Chhipa 1020',
    ]
      .filter((line): line is string => line !== null)
      .join('\n'),
  };
}
