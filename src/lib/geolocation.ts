import type { Language } from '../i18n';

export interface GeoCoords {
  lat: number;
  lng: number;
}

export interface GeoFailureInfo {
  code: 'unsupported' | 'denied' | 'unavailable' | 'timeout';
  title: string;
  detail: string;
}

export const CITY_COORDS: Record<string, [number, number]> = {
  Lahore: [31.5204, 74.3587],
  Karachi: [24.8607, 67.0011],
  Islamabad: [33.6844, 73.0479],
  Rawalpindi: [33.5651, 73.0169],
  Faisalabad: [31.4504, 73.135],
  Multan: [30.1575, 71.5249],
  Peshawar: [34.0151, 71.5249],
  Quetta: [30.1798, 66.975],
  Sialkot: [32.4945, 74.5229],
  Gujranwala: [32.1877, 74.1945],
  Hyderabad: [25.396, 68.3578],
  Bahawalpur: [29.3956, 71.6836],
  Sargodha: [32.0836, 72.6711],
  Sukkur: [27.7052, 68.8574],
  Abbottabad: [34.1688, 73.2215],
};

export function getCityCenter(cityOrText?: string | null): [number, number] {
  const lower = (cityOrText || '').toLowerCase();
  for (const [name, coords] of Object.entries(CITY_COORDS)) {
    if (lower.includes(name.toLowerCase())) return coords;
  }
  return [31.5204, 74.3587]; // Default: Lahore / central Pakistan view
}

function buildFailure(code: GeoFailureInfo['code'], lang: Language): GeoFailureInfo {
  if (code === 'unsupported') {
    return {
      code,
      title: lang === 'ur' ? 'GPS دستیاب نہیں' : 'GPS unavailable',
      detail:
        lang === 'ur'
          ? 'یہ براؤزر GPS سپورٹ نہیں کرتا۔ نقشے پر کلک کر کے پن لگائیں یا علاقہ لکھ دیں۔'
          : 'This browser does not support GPS. Use "Pin on Map" or type the area manually.',
    };
  }
  if (code === 'denied') {
    return {
      code,
      title: lang === 'ur' ? 'GPS کی اجازت بند ہے' : 'GPS permission blocked',
      detail:
        lang === 'ur'
          ? 'براؤزر سیٹنگز میں Location کو Allow کریں، یا نیچے "نقشے پر پن لگائیں" استعمال کریں (GPS کی ضرورت نہیں)۔'
          : 'Allow Location in your browser/app settings, or use "Pin on Map" below (no GPS needed).',
    };
  }
  if (code === 'timeout') {
    return {
      code,
      title: lang === 'ur' ? 'GPS سگنل میں تاخیر' : 'GPS request timed out',
      detail:
        lang === 'ur'
          ? 'لوکیشن نہیں مل سکی۔ دوبارہ کوشش کریں، نقشے پر پن لگائیں، یا علاقہ دستی طور پر لکھ دیں۔'
          : 'Could not get a GPS lock in time. Retry, use "Pin on Map", or type the area manually.',
    };
  }
  return {
    code,
    title: lang === 'ur' ? 'لوکیشن سروس دستیاب نہیں' : 'Location service unavailable',
    detail:
      lang === 'ur'
        ? 'ڈیوائس کا GPS آن کریں، یا نقشے پر کلک کر کے تقریباً مقام لگائیں۔'
        : 'Turn on device location, or click directly on the map to place an approximate pin.',
  };
}

export function requestSafeGeolocation(
  lang: Language,
  onSuccess: (coords: GeoCoords) => void,
  onError: (info: GeoFailureInfo) => void,
): void {
  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    onError(buildFailure('unsupported', lang));
    return;
  }

  navigator.geolocation.getCurrentPosition(
    (pos) => {
      onSuccess({
        lat: Number(pos.coords.latitude.toFixed(4)),
        lng: Number(pos.coords.longitude.toFixed(4)),
      });
    },
    (err) => {
      if (err.code === err.PERMISSION_DENIED) {
        onError(buildFailure('denied', lang));
      } else if (err.code === err.TIMEOUT) {
        onError(buildFailure('timeout', lang));
      } else {
        onError(buildFailure('unavailable', lang));
      }
    },
    { enableHighAccuracy: false, timeout: 10000, maximumAge: 60000 },
  );
}
