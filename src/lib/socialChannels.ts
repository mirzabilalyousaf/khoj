export type SocialChannelId = 'whatsapp_channel' | 'instagram' | 'facebook';

export interface SocialChannelLink {
  id: SocialChannelId;
  label: string;
  labelUr: string;
  handle: string;
  url: string;
  automationNote: string;
  automationNoteUr: string;
}

export const KHOJ_OFFICIAL_CHANNELS: SocialChannelLink[] = [
  {
    id: 'whatsapp_channel',
    label: 'WhatsApp Channel',
    labelUr: 'واٹس ایپ چینل',
    handle: 'KHOJ Official Alerts',
    url: 'https://whatsapp.com/channel/0029Vb8zaRXBPzjcmXMjUZ1e',
    automationNote: 'Manual publish (WhatsApp Channels do not allow automated third-party API posting).',
    automationNoteUr: 'دستی پوسٹ (واٹس ایپ چینل خودکار API پوسٹنگ کی اجازت نہیں دیتا)۔',
  },
  {
    id: 'instagram',
    label: 'Instagram',
    labelUr: 'انسٹاگرام',
    handle: '@khojofficials',
    url: 'https://www.instagram.com/khojofficials/',
    automationNote: 'Manual publish until Meta Graph API credentials are configured server-side.',
    automationNoteUr: 'Meta Graph API ترتیب دیے جانے تک دستی پوسٹ موڈ۔',
  },
  {
    id: 'facebook',
    label: 'Facebook',
    labelUr: 'فیس بک',
    handle: 'KHOJ Official Page',
    url: 'https://www.facebook.com/share/1AHosKuiXV/',
    automationNote: 'Manual publish until Facebook Pages API credentials are configured server-side.',
    automationNoteUr: 'Facebook Pages API ترتیب دیے جانے تک دستی پوسٹ موڈ۔',
  },
];

export function buildNavigationUrl(params: {
  latitude?: number | null;
  longitude?: number | null;
  locationText?: string | null;
}): string | null {
  if (
    typeof params.latitude === 'number' &&
    Number.isFinite(params.latitude) &&
    typeof params.longitude === 'number' &&
    Number.isFinite(params.longitude)
  ) {
    return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(`${params.latitude},${params.longitude}`)}`;
  }
  const q = (params.locationText || '').trim();
  if (q.length >= 2) {
    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}`;
  }
  return null;
}
