export type ContactMethod = 'whatsapp' | 'call';

export interface NormalizedPhone {
  ok: true;
  e164: string;
  digits: string;
  masked: string;
}

export interface InvalidPhone {
  ok: false;
  error: string;
}

/**
 * Validates and normalizes an international or local contact number into E.164-like form.
 * Rejects short, malformed, or script-injectable strings.
 */
export function normalizePhoneNumber(raw: string | null | undefined): NormalizedPhone | InvalidPhone {
  if (!raw || typeof raw !== 'string') {
    return { ok: false, error: 'Phone number is missing.' };
  }
  let cleaned = raw.trim().replace(/[\s\-().]/g, '');
  // Convert international 00 prefix to +
  if (cleaned.startsWith('00')) {
    cleaned = `+${cleaned.slice(2)}`;
  }
  // Convert common Pakistani local mobile format (03XXXXXXXXX, 11 digits) to +923XXXXXXXXX
  if (/^03\d{9}$/.test(cleaned)) {
    cleaned = `+92${cleaned.slice(1)}`;
  }
  if (!/^\+?[1-9]\d{6,14}$/.test(cleaned)) {
    return {
      ok: false,
      error: 'Enter a valid phone number (e.g., 03001234567 or +923001234567).',
    };
  }
  const digits = cleaned.startsWith('+') ? cleaned.slice(1) : cleaned;
  const e164 = `+${digits}`;
  const tail = digits.slice(-2);
  const masked = `+${'*'.repeat(Math.max(4, digits.length - 2))}${tail}`;
  return { ok: true, e164, digits, masked };
}

/**
 * Builds a strict WhatsApp Click-to-Chat deep link without paid telephony APIs.
 * Keeps pre-filled text minimal and explicitly marks sightings as unverified.
 */
export function buildWhatsAppDeepLink(params: {
  digits: string;
  reference: string;
  generalLocation: string;
  sightingSummary: string;
}): string {
  const safeLocation = params.generalLocation.trim().slice(0, 120);
  const safeSummary = params.sightingSummary.trim().slice(0, 260);
  const message = [
    `KHOJ Sighting Alert (${params.reference})`,
    `Status: UNVERIFIED sighting submitted through KHOJ.`,
    `Reported area: ${safeLocation}`,
    `Details: ${safeSummary}`,
    `Please verify carefully before acting. For emergencies, contact official local services.`,
  ].join('\n');
  return `https://wa.me/${params.digits}?text=${encodeURIComponent(message)}`;
}

/**
 * Builds a strict native tel: dialer link with digits and optional leading plus only.
 */
export function buildTelDeepLink(e164: string): string {
  const sanitized = e164.replace(/[^\d+]/g, '');
  return `tel:${sanitized}`;
}

export interface ContactPreferenceRecord {
  contact_phone: string | null;
  contact_methods_json: string;
  direct_contact_consent: number;
  contact_revoked_at: string | null;
}

export interface AuthorizedContactOptions {
  available: boolean;
  allowedMethods: ContactMethod[];
  whatsappUrl: string | null;
  telUrl: string | null;
  reason: string | null;
}

export function parseContactMethods(rawJson: string | null | undefined): ContactMethod[] {
  if (!rawJson) return [];
  try {
    const parsed = JSON.parse(rawJson);
    if (!Array.isArray(parsed)) return [];
    const set = new Set<ContactMethod>();
    for (const item of parsed) {
      if (item === 'whatsapp' || item === 'call') set.add(item);
    }
    return Array.from(set);
  } catch {
    return [];
  }
}

/**
 * Server-side authorization check determining which direct-contact deep links
 * may be returned after a relevant sighting submission.
 * Never returns raw phone numbers in separate fields.
 */
export function resolveAuthorizedContactOptions(
  report: ContactPreferenceRecord,
  context: { reference: string; generalLocation: string; sightingSummary: string },
): AuthorizedContactOptions {
  if (report.contact_revoked_at) {
    return {
      available: false,
      allowedMethods: [],
      whatsappUrl: null,
      telUrl: null,
      reason: 'Direct contact permission was revoked by the reporter.',
    };
  }
  if (!report.direct_contact_consent) {
    return {
      available: false,
      allowedMethods: [],
      whatsappUrl: null,
      telUrl: null,
      reason: 'The reporter did not consent to direct finder contact.',
    };
  }
  const phone = normalizePhoneNumber(report.contact_phone);
  if (!phone.ok) {
    return {
      available: false,
      allowedMethods: [],
      whatsappUrl: null,
      telUrl: null,
      reason: 'No valid direct-contact phone number is configured for this report.',
    };
  }
  const methods = parseContactMethods(report.contact_methods_json);
  if (methods.length === 0) {
    return {
      available: false,
      allowedMethods: [],
      whatsappUrl: null,
      telUrl: null,
      reason: 'No direct-contact methods are enabled by the reporter.',
    };
  }
  const whatsappAllowed = methods.includes('whatsapp');
  const callAllowed = methods.includes('call');
  return {
    available: true,
    allowedMethods: methods,
    whatsappUrl: whatsappAllowed
      ? buildWhatsAppDeepLink({
          digits: phone.digits,
          reference: context.reference,
          generalLocation: context.generalLocation,
          sightingSummary: context.sightingSummary,
        })
      : null,
    telUrl: callAllowed ? buildTelDeepLink(phone.e164) : null,
    reason: null,
  };
}
