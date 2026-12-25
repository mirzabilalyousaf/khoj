export type CaseCategory =
  | 'missing_person'
  | 'missing_child'
  | 'missing_elderly'
  | 'missing_vehicle'
  | 'missing_belongings'
  | 'missing_documents';

export interface CategoryDetails {
  // Person fields (missing_child, missing_person, missing_elderly)
  gender?: string;
  heightBuild?: string;
  clothingLastWorn?: string;
  footwear?: string;
  medicalCondition?: string;
  schoolOrWorkplace?: string;
  homeCity?: string;
  languagesSpoken?: string;
  companionDetails?: string;
  // Vehicle fields
  vehicleType?: string;
  plateNumber?: string;
  makeModel?: string;
  registrationCity?: string;
  modelYear?: string;
  trackerOrInsuranceStatus?: string;
  vehicleCondition?: string;
  directionHeading?: string;
  chassisNumber?: string; // PRIVATE (staff-only)
  engineNumber?: string; // PRIVATE (staff-only)
  firReference?: string; // PRIVATE (staff-only)
  // Belongings fields
  itemType?: string;
  brandModel?: string;
  estimatedValue?: string;
  serialOrImei?: string; // PRIVATE (staff-only)
  exactSpotLost?: string;
  contentsSummary?: string;
  proofOfOwnership?: string;
  rewardNote?: string;
  // Documents fields
  documentType?: string;
  issuingAuthority?: string;
  lastFourRef?: string;
  // Shared visual/identifying details
  color?: string;
  identifyingMark?: string;
}

export const PRIVATE_DETAIL_KEYS = new Set<keyof CategoryDetails>([
  'chassisNumber',
  'engineNumber',
  'serialOrImei',
  'firReference',
]);

export interface CategoryMeta {
  id: CaseCategory;
  labelEn: string;
  labelUr: string;
  shortEn: string;
  shortUr: string;
  descEn: string;
  descUr: string;
  isPerson: boolean;
  isMinorProtected?: boolean;
  accentBar: string;
  badgeClass: string;
  iconBgActive: string;
  iconBgIdle: string;
  posterTitleEn: string;
  posterTitleUr: string;
  subjectLabelEn: string;
  subjectLabelUr: string;
  subjectPlaceholderEn: string;
  subjectPlaceholderUr: string;
  ageLabelEn: string;
  ageLabelUr: string;
  agePlaceholderEn: string;
  agePlaceholderUr: string;
  sightingActionEn: string;
  sightingActionUr: string;
  sightingWhereEn: string;
  sightingWhereUr: string;
  unknownPrompts: string[];
}

export const CASE_CATEGORY_IDS: CaseCategory[] = [
  'missing_child',
  'missing_person',
  'missing_elderly',
  'missing_vehicle',
  'missing_belongings',
  'missing_documents',
];

export const CATEGORIES: Record<CaseCategory, CategoryMeta> = {
  missing_child: {
    id: 'missing_child',
    labelEn: 'Missing Child',
    labelUr: 'گمشدہ بچہ',
    shortEn: 'Child',
    shortUr: 'بچہ',
    descEn: 'Urgent minor case · identity auto-protected',
    descUr: 'بچوں کا ہنگامی کیس · شناخت خودکار محفوظ',
    isPerson: true,
    isMinorProtected: true,
    accentBar: 'bg-[#B9574F]',
    badgeClass: 'bg-[#B9574F]/12 text-[#9E3E37] dark:text-[#F09A93] border-[#B9574F]/30',
    iconBgActive: 'bg-[#B9574F] text-white',
    iconBgIdle: 'bg-[#B9574F]/12 text-[#B9574F] dark:text-[#F09A93]',
    posterTitleEn: 'MISSING CHILD ALERT',
    posterTitleUr: 'گمشدہ بچے کی تلاش',
    subjectLabelEn: "Child's name or nickname (optional)",
    subjectLabelUr: 'بچے کا نام (اختیاری)',
    subjectPlaceholderEn: 'Protected publicly if under 18',
    subjectPlaceholderUr: '18 سال سے کم ہونے پر نام عوامی طور پر محفوظ رہے گا',
    ageLabelEn: 'Child approximate age',
    ageLabelUr: 'بچے کی عمر',
    agePlaceholderEn: 'e.g. 7 years',
    agePlaceholderUr: 'مثلاً 7 سال',
    sightingActionEn: 'I Spotted This Child',
    sightingActionUr: 'میں نے اس بچے کو دیکھا ہے',
    sightingWhereEn: 'Where did you see the child?',
    sightingWhereUr: 'بچے کو کہاں دیکھا؟',
    unknownPrompts: [
      'Exact clothing color',
      'School uniform details',
      'Time last seen',
      'Traveling companion',
      'Intended destination',
      'Medical needs',
    ],
  },
  missing_person: {
    id: 'missing_person',
    labelEn: 'Missing Person',
    labelUr: 'گمشدہ فرد',
    shortEn: 'Person',
    shortUr: 'فرد',
    descEn: 'Adult man, woman, or student',
    descUr: 'بالغ مرد، خاتون یا طالب علم',
    isPerson: true,
    accentBar: 'bg-[#1D6E68]',
    badgeClass: 'bg-[#1D6E68]/12 text-[#165853] dark:text-[#7CE0DB] border-[#1D6E68]/30',
    iconBgActive: 'bg-[#1D6E68] text-white',
    iconBgIdle: 'bg-[#1D6E68]/12 text-[#1D6E68] dark:text-[#7CE0DB]',
    posterTitleEn: 'MISSING PERSON ALERT',
    posterTitleUr: 'گمشدہ فرد کی تلاش',
    subjectLabelEn: 'Reported person label / name (optional)',
    subjectLabelUr: 'گمشدہ فرد کا نام (اختیاری)',
    subjectPlaceholderEn: 'Leave blank if unknown',
    subjectPlaceholderUr: 'نام معلوم نہ ہو تو خالی چھوڑ دیں',
    ageLabelEn: 'Approximate age / range',
    ageLabelUr: 'تقریباً عمر',
    agePlaceholderEn: 'e.g. 24–28 years',
    agePlaceholderUr: 'مثلاً 24 سے 28 سال',
    sightingActionEn: 'I Spotted This Person',
    sightingActionUr: 'میں نے اس شخص کو دیکھا ہے',
    sightingWhereEn: 'Where did you spot them?',
    sightingWhereUr: 'آپ نے انہیں کہاں دیکھا؟',
    unknownPrompts: [
      'Exact clothing color',
      'Time last seen',
      'Phone availability',
      'Traveling companion',
      'Intended destination',
      'Medical needs',
    ],
  },
  missing_elderly: {
    id: 'missing_elderly',
    labelEn: 'Missing Elderly',
    labelUr: 'گمشدہ بزرگ',
    shortEn: 'Elderly',
    shortUr: 'بزرگ',
    descEn: 'Senior citizen or memory-care support',
    descUr: 'معمر افراد یا یادداشت کی کمزوری والے بزرگ',
    isPerson: true,
    accentBar: 'bg-[#B87932]',
    badgeClass: 'bg-[#B87932]/12 text-[#8E5B21] dark:text-[#EBB875] border-[#B87932]/30',
    iconBgActive: 'bg-[#B87932] text-white',
    iconBgIdle: 'bg-[#B87932]/12 text-[#B87932] dark:text-[#EBB875]',
    posterTitleEn: 'MISSING ELDERLY ALERT',
    posterTitleUr: 'گمشدہ بزرگ کی تلاش',
    subjectLabelEn: "Elder's name (optional)",
    subjectLabelUr: 'بزرگ کا نام (اختیاری)',
    subjectPlaceholderEn: 'e.g. Haji Sahib / full name',
    subjectPlaceholderUr: 'نام یا شناخت درج کریں',
    ageLabelEn: 'Approximate age',
    ageLabelUr: 'تقریباً عمر',
    agePlaceholderEn: 'e.g. 70 years',
    agePlaceholderUr: 'مثلاً 70 سال',
    sightingActionEn: 'I Spotted This Elder',
    sightingActionUr: 'میں نے ان بزرگ کو دیکھا ہے',
    sightingWhereEn: 'Where did you see them?',
    sightingWhereUr: 'آپ نے انہیں کہاں دیکھا؟',
    unknownPrompts: [
      'Exact clothing color',
      'Time last seen',
      'Medication carried',
      'Memory condition details',
      'Walking stick or aid',
      'Intended destination',
    ],
  },
  missing_vehicle: {
    id: 'missing_vehicle',
    labelEn: 'Missing Vehicle',
    labelUr: 'گمشدہ گاڑی / بائیک',
    shortEn: 'Vehicle',
    shortUr: 'گاڑی',
    descEn: 'Car, motorcycle, rickshaw, van or bicycle',
    descUr: 'کار، موٹرسائیکل، رکشہ، وین یا سائیکل',
    isPerson: false,
    accentBar: 'bg-[#2B6E8C]',
    badgeClass: 'bg-[#2B6E8C]/12 text-[#1F5670] dark:text-[#7EC4E3] border-[#2B6E8C]/30',
    iconBgActive: 'bg-[#2B6E8C] text-white',
    iconBgIdle: 'bg-[#2B6E8C]/12 text-[#2B6E8C] dark:text-[#7EC4E3]',
    posterTitleEn: 'MISSING VEHICLE ALERT',
    posterTitleUr: 'گمشدہ گاڑی کی اطلاع',
    subjectLabelEn: 'Vehicle title / make & model',
    subjectLabelUr: 'گاڑی کا نام / ماڈل',
    subjectPlaceholderEn: 'e.g. White Toyota Corolla GLi / Honda CD-70',
    subjectPlaceholderUr: 'مثلاً سفید ٹویوٹا کرولا / ہنڈا سی ڈی 70',
    ageLabelEn: 'Model year (optional)',
    ageLabelUr: 'ماڈل سال (اختیاری)',
    agePlaceholderEn: 'e.g. 2021',
    agePlaceholderUr: 'مثلاً 2021',
    sightingActionEn: 'I Spotted This Vehicle',
    sightingActionUr: 'میں نے یہ گاڑی دیکھی ہے',
    sightingWhereEn: 'Where did you spot the vehicle?',
    sightingWhereUr: 'آپ نے یہ گاڑی کہاں دیکھی؟',
    unknownPrompts: [
      'Exact registration plate',
      'Chassis / engine number',
      'Exact time parked',
      'Fuel / tracker status',
      'CCTV availability',
      'Suspected direction',
    ],
  },
  missing_belongings: {
    id: 'missing_belongings',
    labelEn: 'Missing Belongings',
    labelUr: 'گمشدہ سامان / اشیاء',
    shortEn: 'Belongings',
    shortUr: 'سامان',
    descEn: 'Phone, bag, wallet, laptop, keys, jewelry',
    descUr: 'موبائل، بیگ، پرس، لیپ ٹاپ، چابیاں یا زیور',
    isPerson: false,
    accentBar: 'bg-[#6B5B95]',
    badgeClass: 'bg-[#6B5B95]/12 text-[#524377] dark:text-[#C5B8EA] border-[#6B5B95]/30',
    iconBgActive: 'bg-[#6B5B95] text-white',
    iconBgIdle: 'bg-[#6B5B95]/12 text-[#6B5B95] dark:text-[#C5B8EA]',
    posterTitleEn: 'LOST BELONGINGS ALERT',
    posterTitleUr: 'گمشدہ سامان کی اطلاع',
    subjectLabelEn: 'Item name / description',
    subjectLabelUr: 'گمشدہ چیز کا نام',
    subjectPlaceholderEn: 'e.g. Black leather backpack / Samsung Galaxy A54',
    subjectPlaceholderUr: 'مثلاً کالا بیگ / موبائل فون / پرس',
    ageLabelEn: 'Approx. purchase year / size',
    ageLabelUr: 'سائز یا خریداری کا سال',
    agePlaceholderEn: 'e.g. Medium bag / 2024',
    agePlaceholderUr: 'مثلاً درمیانہ بیگ',
    sightingActionEn: 'I Found This Item',
    sightingActionUr: 'مجھے یہ سامان ملا ہے',
    sightingWhereEn: 'Where did you find or see the item?',
    sightingWhereUr: 'یہ سامان کہاں ملا یا دیکھا گیا؟',
    unknownPrompts: [
      'Serial / IMEI number',
      'Exact time misplaced',
      'Full list of contents',
      'Receipt or warranty card',
      'Transit vehicle number',
      'Identifying sticker or mark',
    ],
  },
  missing_documents: {
    id: 'missing_documents',
    labelEn: 'Documents & Cards',
    labelUr: 'دستاویزات / کارڈز',
    shortEn: 'Documents',
    shortUr: 'دستاویزات',
    descEn: 'CNIC, passport, license, certificates, cards',
    descUr: 'شناختی کارڈ، پاسپورٹ، لائسنس، اسناد، کارڈز',
    isPerson: false,
    accentBar: 'bg-[#4E7A56]',
    badgeClass: 'bg-[#4E7A56]/12 text-[#3B6042] dark:text-[#A3D4AC] border-[#4E7A56]/30',
    iconBgActive: 'bg-[#4E7A56] text-white',
    iconBgIdle: 'bg-[#4E7A56]/12 text-[#4E7A56] dark:text-[#A3D4AC]',
    posterTitleEn: 'LOST DOCUMENTS ALERT',
    posterTitleUr: 'گمشدہ دستاویزات کی اطلاع',
    subjectLabelEn: 'Document holder name / folder label',
    subjectLabelUr: 'دستاویزات پر درج نام / فائل لیبل',
    subjectPlaceholderEn: 'e.g. File folder / CNIC & license pouch',
    subjectPlaceholderUr: 'مثلاً ڈگریوں کی فائل / کارڈ ہولڈر',
    ageLabelEn: 'Document count / year',
    ageLabelUr: 'تعداد یا سال',
    agePlaceholderEn: 'e.g. 3 cards / envelope',
    agePlaceholderUr: 'مثلاً لفافہ / 3 کارڈز',
    sightingActionEn: 'I Found These Documents',
    sightingActionUr: 'مجھے یہ دستاویزات ملی ہیں',
    sightingWhereEn: 'Where did you find the documents?',
    sightingWhereUr: 'یہ دستاویزات کہاں ملیں؟',
    unknownPrompts: [
      'Full document serial number',
      'Exact location dropped',
      'Exact time misplaced',
      'Additional papers inside',
      'Taxi / rickshaw details',
      'Folder color',
    ],
  },
};

export const CATEGORY_LIST: CategoryMeta[] = CASE_CATEGORY_IDS.map((id) => CATEGORIES[id]);

export const VEHICLE_TYPES = ['Car', 'Motorcycle', 'Rickshaw', 'Van / Wagon', 'Truck / Pickup', 'Bicycle', 'Other'] as const;
export const ITEM_TYPES = [
  'Mobile Phone',
  'Bag / Backpack',
  'Wallet / Purse',
  'Laptop / Electronics',
  'Jewelry / Watch',
  'Keys',
  'Luggage / Suitcase',
  'Other Personal Item',
] as const;
export const DOCUMENT_TYPES = [
  'CNIC / Smart Card',
  'Passport',
  'Driving License',
  'Educational Degrees / Certificates',
  'Vehicle Registration Papers',
  'Bank / ATM Card',
  'Property / Legal File',
  'Other Documents',
] as const;

export function normalizeCategory(value: unknown): CaseCategory {
  if (typeof value === 'string' && value in CATEGORIES) {
    return value as CaseCategory;
  }
  return 'missing_person';
}

export function getCategoryMeta(value: unknown): CategoryMeta {
  return CATEGORIES[normalizeCategory(value)];
}

export const PAKISTAN_CITIES = [
  'Lahore',
  'Karachi',
  'Islamabad',
  'Rawalpindi',
  'Faisalabad',
  'Multan',
  'Peshawar',
  'Quetta',
  'Gujranwala',
  'Sialkot',
  'Hyderabad',
  'Sargodha',
  'Bahawalpur',
  'Abbottabad',
  'Sukkur',
  'Mardan',
  'Other',
] as const;

export const GENDER_OPTIONS = ['Male', 'Female', 'Other / Unspecified'] as const;
export const TRACKER_STATUS_OPTIONS = [
  'Tracker Active (GPS installed)',
  'Insured (no tracker)',
  'Both Insured & Tracker',
  'Not Insured / No Tracker',
  'Unknown',
] as const;
export const OWNERSHIP_PROOF_OPTIONS = [
  'Yes — Original receipt / box available',
  'Yes — Photos / IMEI screenshot available',
  'Yes — Registration / invoice available',
  'No proof available',
] as const;

export interface CategoryDetailRow {
  key: keyof CategoryDetails;
  label: string;
  value: string;
  isPrivate: boolean;
}

export function getCategoryDetailRows(
  category: CaseCategory,
  details?: CategoryDetails | null,
  options?: { includePrivate?: boolean; lang?: 'en' | 'ur' },
): CategoryDetailRow[] {
  if (!details) return [];
  const includePrivate = options?.includePrivate === true;
  const ur = options?.lang === 'ur';
  const rows: CategoryDetailRow[] = [];
  const push = (key: keyof CategoryDetails, en: string, urdu: string, transform?: (v: string) => string) => {
    const isPrivate = PRIVATE_DETAIL_KEYS.has(key);
    if (isPrivate && !includePrivate) return;
    const raw = details[key];
    if (typeof raw !== 'string' || !raw.trim()) return;
    rows.push({
      key,
      label: ur ? urdu : en,
      value: transform ? transform(raw.trim()) : raw.trim(),
      isPrivate,
    });
  };

  if (category === 'missing_child' || category === 'missing_person' || category === 'missing_elderly') {
    push('gender', 'Gender', 'جنس');
    push('heightBuild', 'Height / Build', 'قد / جسامت');
    push('clothingLastWorn', 'Clothing last worn', 'آخری بار پہنے ہوئے کپڑے');
    push('footwear', 'Footwear', 'جوتے / چپل');
    push('identifyingMark', 'Identifying marks / scars / glasses', 'خاص نشان / زخم / عینک');
    push('medicalCondition', 'Medical condition / special needs', 'طبی حالت / خصوصی ضروریات');
    push('schoolOrWorkplace', 'School / workplace', 'اسکول / کام کی جگہ');
    push('homeCity', 'Home area / city', 'گھر کا علاقہ / شہر');
    push('languagesSpoken', 'Languages spoken', 'بولی جانے والی زبانیں');
    push('companionDetails', 'Companion details', 'ہمراہ شخص کی تفصیل');
  } else if (category === 'missing_vehicle') {
    push('vehicleType', 'Vehicle type', 'گاڑی کی قسم');
    push('plateNumber', 'Plate number', 'نمبر پلیٹ');
    push('makeModel', 'Make & model', 'کمپنی / ماڈل');
    push('modelYear', 'Model year', 'ماڈل سال');
    push('registrationCity', 'Registration city', 'رجسٹریشن شہر');
    push('color', 'Color', 'رنگ');
    push('trackerOrInsuranceStatus', 'Insurance / tracker status', 'انشورنس / ٹریکر اسٹیٹس');
    push('directionHeading', 'Direction last seen', 'آخری سمت');
    push('vehicleCondition', 'Condition / dents / aftermarket', 'حالت / ڈینٹ / اضافی سامان');
    push('identifyingMark', 'Stickers / unique marks', 'اسٹیکر / خاص نشانی');
    push('chassisNumber', 'Chassis number (private)', 'چیسز نمبر (نجی)', (v) => v);
    push('engineNumber', 'Engine number (private)', 'انجن نمبر (نجی)', (v) => v);
    push('firReference', 'FIR / Police station ref (private)', 'ایف آئی آر / تھانہ حوالہ (نجی)', (v) => v);
  } else if (category === 'missing_belongings' || category === 'missing_documents') {
    if (category === 'missing_belongings') {
      push('itemType', 'Item type', 'سامان کی قسم');
      push('brandModel', 'Brand / model', 'برانڈ / ماڈل');
    } else {
      push('documentType', 'Document type', 'دستاویز کی قسم');
      push('issuingAuthority', 'Issuing authority', 'جاری کنندہ ادارہ');
      push('lastFourRef', 'Last 4 digits', 'آخری 4 ہندسے', (v) => `••••${v.slice(-4)}`);
    }
    push('color', 'Color / folder color', 'رنگ / فائل کا رنگ');
    push('estimatedValue', 'Estimated value', 'تخمینی مالیت');
    push('exactSpotLost', 'Exact spot lost', 'گم ہونے کی اصل جگہ');
    push('contentsSummary', 'Contents inside bag / wallet', 'بیگ یا پرس کے اندر اشیاء');
    push('proofOfOwnership', 'Proof of ownership / receipt', 'ملکیت کا ثبوت / رسید');
    push('rewardNote', 'Reward offered (optional)', 'انعام کی پیشکش (اختیاری)');
    push('identifyingMark', 'Unique mark / sticker', 'خاص نشانی / اسٹیکر');
    push('serialOrImei', 'Serial / IMEI number (private)', 'سیریل / IMEI نمبر (نجی)', (v) => v);
    push('firReference', 'FIR / Police station ref (private)', 'ایف آئی آر / تھانہ حوالہ (نجی)', (v) => v);
  }
  return rows;
}

export function formatCategoryDetailsSummary(
  category: CaseCategory,
  details?: CategoryDetails | null,
  options?: { includePrivate?: boolean },
): string[] {
  if (!details) return [];
  const includePrivate = options?.includePrivate === true;
  const chips: string[] = [];
  if (category === 'missing_vehicle') {
    if (details.vehicleType) chips.push(details.vehicleType);
    if (details.makeModel) chips.push(details.makeModel);
    if (details.modelYear) chips.push(details.modelYear);
    if (details.color) chips.push(details.color);
    if (details.plateNumber) chips.push(`Plate: ${details.plateNumber}`);
    if (details.registrationCity) chips.push(details.registrationCity);
    if (details.directionHeading) chips.push(`Heading: ${details.directionHeading}`);
    if (details.trackerOrInsuranceStatus) chips.push(details.trackerOrInsuranceStatus);
    if (details.vehicleCondition) chips.push(details.vehicleCondition);
    if (details.identifyingMark) chips.push(details.identifyingMark);
    if (includePrivate && details.chassisNumber) chips.push(`Chassis: ${details.chassisNumber}`);
    if (includePrivate && details.engineNumber) chips.push(`Engine: ${details.engineNumber}`);
    if (includePrivate && details.firReference) chips.push(`FIR: ${details.firReference}`);
  } else if (category === 'missing_belongings') {
    if (details.itemType) chips.push(details.itemType);
    if (details.brandModel) chips.push(details.brandModel);
    if (details.color) chips.push(details.color);
    if (details.estimatedValue) chips.push(`Est: ${details.estimatedValue}`);
    if (details.exactSpotLost) chips.push(details.exactSpotLost);
    if (details.identifyingMark) chips.push(details.identifyingMark);
    if (includePrivate && details.serialOrImei) chips.push(`IMEI/SN: ${details.serialOrImei}`);
  } else if (category === 'missing_documents') {
    if (details.documentType) chips.push(details.documentType);
    if (details.issuingAuthority) chips.push(details.issuingAuthority);
    if (details.lastFourRef) chips.push(`Ending: ••••${details.lastFourRef.slice(-4)}`);
    if (details.color) chips.push(details.color);
    if (details.exactSpotLost) chips.push(details.exactSpotLost);
    if (details.identifyingMark) chips.push(details.identifyingMark);
    if (includePrivate && details.serialOrImei) chips.push(`Serial: ${details.serialOrImei}`);
  } else {
    // Person categories (public-safe summary chips)
    if (details.gender) chips.push(details.gender);
    if (details.heightBuild) chips.push(details.heightBuild);
    if (details.clothingLastWorn) chips.push(details.clothingLastWorn);
    if (details.footwear) chips.push(details.footwear);
    if (details.homeCity) chips.push(details.homeCity);
    if (details.identifyingMark) chips.push(details.identifyingMark);
  }
  return chips;
}
