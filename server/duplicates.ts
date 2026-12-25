export interface DuplicateCandidate {
  id: string;
  reference: string;
  personName: string | null;
  approximateAge: string | null;
  locationText: string | null;
  description: string;
  status: string;
  createdAt: string;
  category?: string;
  reportType?: 'missing' | 'found' | string;
  categoryDetails?: Record<string, string>;
}

export interface DuplicateMatchResult {
  id: string;
  reference: string;
  personName: string | null;
  approximateAge: string | null;
  locationText: string | null;
  status: string;
  score: number;
  confidence: 'high' | 'moderate' | 'low';
  reasons: string[];
  createdAt: string;
  category?: string;
  reportType?: 'missing' | 'found' | string;
}

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'was', 'were', 'has', 'have', 'had', 'near', 'from',
  'last', 'seen', 'unknown', 'person', 'missing', 'male', 'female', 'years', 'year',
  'old', 'approx', 'approximate', 'about', 'area', 'road', 'street', 'pakistan',
]);

function normalizeText(value: string | null | undefined): string {
  if (!value) return '';
  return value
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenize(value: string | null | undefined): Set<string> {
  const tokens = normalizeText(value)
    .split(' ')
    .filter((t) => t.length >= 2 && !STOP_WORDS.has(t));
  return new Set(tokens);
}

function jaccardSimilarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let intersection = 0;
  for (const t of a) {
    if (b.has(t)) intersection += 1;
  }
  const union = a.size + b.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const dp: number[] = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i += 1) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= n; j += 1) {
      const temp = dp[j];
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + cost);
      prev = temp;
    }
  }
  return dp[n];
}

function extractAgeNumbers(value: string | null | undefined): number[] {
  if (!value) return [];
  const matches = value.match(/\d{1,3}/g);
  if (!matches) return [];
  return matches.map((n) => Number(n)).filter((n) => n >= 0 && n <= 120);
}

function ageMidpoint(value: string | null | undefined): number | null {
  const nums = extractAgeNumbers(value);
  if (nums.length === 0) return null;
  if (nums.length === 1) return nums[0];
  return (nums[0] + nums[1]) / 2;
}

function normalizeCode(value: string | null | undefined): string {
  if (!value) return '';
  return value.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function findDuplicateMatches(
  input: {
    personName?: string | null;
    approximateAge?: string | null;
    locationText?: string | null;
    description?: string | null;
    excludeId?: string | null;
    category?: string | null;
    reportType?: 'missing' | 'found' | string | null;
    categoryDetails?: Record<string, string> | null;
  },
  candidates: DuplicateCandidate[],
): DuplicateMatchResult[] {
  const normName = normalizeText(input.personName);
  const nameTokens = tokenize(input.personName);
  const locTokens = tokenize(input.locationText);
  const descTokens = tokenize(input.description);
  const inputAge = ageMidpoint(input.approximateAge);
  const inDetails = input.categoryDetails || {};
  const inPlate = normalizeCode(inDetails.plateNumber);
  const inLast4 = normalizeCode(inDetails.lastFourRef);
  const inBrand = normalizeText(inDetails.brandModel || inDetails.makeModel);
  const inColor = normalizeText(inDetails.color);
  const inCity = normalizeText(inDetails.registrationCity || inDetails.homeCity || '');

  const results: DuplicateMatchResult[] = [];

  for (const c of candidates) {
    if (input.excludeId && c.id === input.excludeId) continue;

    let score = 0;
    const reasons: string[] = [];
    const cDetails = c.categoryDetails || {};

    // High-signal exact plate number match (up to 60 points)
    const cPlate = normalizeCode(cDetails.plateNumber);
    if (inPlate.length >= 4 && cPlate.length >= 4 && inPlate === cPlate) {
      score += 60;
      reasons.push(`Exact plate # match (${inDetails.plateNumber})`);
    }

    // High-signal document last-4 digits match (up to 55 points)
    const cLast4 = normalizeCode(cDetails.lastFourRef);
    if (inLast4.length === 4 && cLast4.length === 4 && inLast4 === cLast4) {
      score += 55;
      reasons.push(`Exact last-4 digits match (••••${inLast4})`);
    }

    // Brand / make & model match (up to 25 points)
    const cBrand = normalizeText(cDetails.brandModel || cDetails.makeModel);
    if (inBrand && cBrand && (inBrand === cBrand || jaccardSimilarity(tokenize(inBrand), tokenize(cBrand)) >= 0.5)) {
      score += 25;
      reasons.push('Matching make / model');
    }

    // Color match (up to 10 points)
    const cColor = normalizeText(cDetails.color);
    if (inColor && cColor && inColor === cColor) {
      score += 10;
      reasons.push(`Same color (${cDetails.color})`);
    }

    // City match (up to 15 points)
    const cCity = normalizeText(cDetails.registrationCity || cDetails.homeCity || '');
    if (inCity && cCity && inCity === cCity) {
      score += 15;
      reasons.push(`Same city (${cDetails.registrationCity || cDetails.homeCity})`);
    }

    // Name match (up to 45 points)
    const cNormName = normalizeText(c.personName);
    if (normName && cNormName && normName !== 'unknown' && cNormName !== 'unknown') {
      if (normName === cNormName) {
        score += 45;
        reasons.push('Exact name match');
      } else {
        const dist = levenshtein(normName, cNormName);
        const maxLen = Math.max(normName.length, cNormName.length);
        const sim = maxLen > 0 ? 1 - dist / maxLen : 0;
        const tokSim = jaccardSimilarity(nameTokens, tokenize(c.personName));
        const bestNameSim = Math.max(sim, tokSim);
        if (bestNameSim >= 0.72) {
          score += Math.round(bestNameSim * 40);
          reasons.push(`Similar name (${Math.round(bestNameSim * 100)}%)`);
        } else if (tokSim >= 0.4) {
          score += Math.round(tokSim * 28);
          reasons.push('Partial name token overlap');
        }
      }
    }

    // Location match (up to 25 points)
    const cLocTokens = tokenize(c.locationText);
    const locSim = jaccardSimilarity(locTokens, cLocTokens);
    if (locSim >= 0.5) {
      score += 25;
      reasons.push('Strong last-known area match');
    } else if (locSim >= 0.2) {
      score += Math.round(locSim * 35);
      reasons.push('Overlapping location keywords');
    }

    // Age proximity (up to 15 points)
    const cAge = ageMidpoint(c.approximateAge);
    if (inputAge !== null && cAge !== null) {
      const diff = Math.abs(inputAge - cAge);
      if (diff <= 1) {
        score += 15;
        reasons.push('Same approximate age');
      } else if (diff <= 4) {
        score += 10;
        reasons.push(`Close age range (±${Math.round(diff)}y)`);
      } else if (diff <= 7) {
        score += 4;
      }
    }

    // Description overlap (up to 15 points)
    const descSim = jaccardSimilarity(descTokens, tokenize(c.description));
    if (descSim >= 0.28) {
      score += Math.min(15, Math.round(descSim * 38));
      reasons.push('Similar narrative description');
    } else if (descSim >= 0.14) {
      score += Math.round(descSim * 25);
      reasons.push('Shared narrative keywords');
    }

    // Cross-type Missing <-> Found label boost if already sharing a cue
    if (
      score >= 25 &&
      input.reportType &&
      c.reportType &&
      input.reportType !== c.reportType
    ) {
      reasons.unshift(input.reportType === 'found' ? 'Missing ↔ Found match' : 'Found ↔ Missing match');
    }

    const capped = Math.min(100, Math.round(score));
    if (capped >= 24 && reasons.length > 0) {
      results.push({
        id: c.id,
        reference: c.reference,
        personName: c.personName,
        approximateAge: c.approximateAge,
        locationText: c.locationText,
        status: c.status,
        score: capped,
        confidence: capped >= 65 ? 'high' : capped >= 42 ? 'moderate' : 'low',
        reasons,
        createdAt: c.createdAt,
        category: c.category,
        reportType: c.reportType,
      });
    }
  }

  return results.sort((a, b) => b.score - a.score).slice(0, 6);
}

// Bilingual synonyms for common clothing/color/appearance words (EN / Roman Urdu / Urdu)
const VISUAL_SYNONYMS: Record<string, string[]> = {
  black: ['kala', 'kali', 'kalay', 'siyah', 'کالا', 'کالی', 'سیاہ'],
  white: ['safed', 'sufaid', 'chitta', 'سفید'],
  blue: ['neela', 'neeli', 'neelay', 'نیلا', 'نیلی', 'navy', 'denim'],
  navy: ['blue', 'neela', 'نیلا'],
  red: ['laal', 'lal', 'surkh', 'لال', 'سرخ'],
  maroon: ['red', 'laal', 'surkh', 'لال'],
  green: ['sabz', 'hara', 'hari', 'سبز', 'ہرا'],
  yellow: ['peela', 'peeli', 'zard', 'پیلا', 'پیلی'],
  brown: ['bhoora', 'bhoori', 'بھورا', 'بھوری'],
  grey: ['gray', 'saleti', 'slaty', 'سلیٹی'],
  pink: ['gulabi', 'گلابی'],
  orange: ['narangi', 'نارنجی'],
  purple: ['jamni', 'baingani', 'جامنی'],
  beige: ['cream', 'khaki', 'offwhite', 'کریم', 'خاکی'],
  shalwar: ['salwar', 'kameez', 'kurta', 'شلوار', 'قمیض', 'کرتا'],
  kameez: ['shalwar', 'kurta', 'shirt', 'قمیض', 'کرتا'],
  shirt: ['tshirt', 'tee', 'top', 'kurta', 'قمیض', 'شرٹ'],
  jacket: ['coat', 'hoodie', 'sweater', 'جیکٹ', 'کوٹ'],
  glasses: ['spectacles', 'ainak', 'عینک'],
  scarf: ['dupatta', 'hijab', 'shawl', 'دوپٹہ', 'چادر', 'حجاب'],
  cap: ['hat', 'topi', 'ٹوپی'],
  beard: ['darhi', 'daari', 'داڑھی'],
  child: ['boy', 'girl', 'kid', 'bacha', 'bachi', 'minor', 'بچہ', 'بچی'],
  elderly: ['old', 'senior', 'baba', 'buzurg', 'بزرگ'],
  bag: ['backpack', 'schoolbag', 'basta', 'بیگ', 'بستہ'],
};

function expandVisualTokens(rawTerms: string[]): Set<string> {
  const expanded = new Set<string>();
  for (const term of rawTerms) {
    for (const tok of tokenize(term)) {
      expanded.add(tok);
      const syns = VISUAL_SYNONYMS[tok];
      if (syns) syns.forEach((s) => expanded.add(s));
      for (const [canon, list] of Object.entries(VISUAL_SYNONYMS)) {
        if (list.includes(tok)) {
          expanded.add(canon);
          list.forEach((s) => expanded.add(s));
        }
      }
    }
  }
  return expanded;
}

export interface VisualCueInput {
  summary?: string;
  estimatedAgeBand?: string | null;
  clothingColors?: string[];
  observableTraits?: string[];
  searchKeywords?: string[];
  areaHint?: string | null;
  extraNotes?: string | null;
}

export interface VisualMatchResult {
  id: string;
  score: number;
  confidence: 'high' | 'moderate' | 'low';
  reasons: string[];
  matchedTraits: string[];
}

/**
 * Matches non-biometric visual cues extracted from an uploaded photo against active cases.
 * Returns ranked candidates for HUMAN review (never definitive identity matching).
 */
export function scoreVisualCueMatches(
  visual: VisualCueInput,
  candidates: DuplicateCandidate[],
): VisualMatchResult[] {
  const colorTerms = visual.clothingColors || [];
  const traitTerms = visual.observableTraits || [];
  const keywordTerms = visual.searchKeywords || [];
  const colorTokens = expandVisualTokens(colorTerms);
  const queryTokens = expandVisualTokens([
    ...colorTerms,
    ...traitTerms,
    ...keywordTerms,
    visual.summary || '',
    visual.extraNotes || '',
  ]);
  const locTokens = tokenize(visual.areaHint);
  const estAge = ageMidpoint(visual.estimatedAgeBand);

  const ranked: VisualMatchResult[] = [];

  for (const c of candidates) {
    let score = 0;
    const reasons: string[] = [];
    const matchedTraits: string[] = [];

    const candidateText = `${c.personName || ''} ${c.description || ''} ${c.locationText || ''}`;
    const cTokens = expandVisualTokens([candidateText]);

    // 1. Clothing & visual color match (up to 35 pts)
    const matchedColors: string[] = [];
    for (const color of colorTerms) {
      const cSet = expandVisualTokens([color]);
      let hit = false;
      for (const tok of cSet) {
        if (cTokens.has(tok)) {
          hit = true;
          break;
        }
      }
      if (hit && !matchedColors.includes(color)) matchedColors.push(color);
    }
    if (matchedColors.length > 0) {
      score += Math.min(35, 16 + (matchedColors.length - 1) * 10);
      reasons.push(`Matching color cue: ${matchedColors.slice(0, 3).join(', ')}`);
      matchedColors.slice(0, 3).forEach((mc) => matchedTraits.push(mc));
    }

    // 2. General visual trait / description keyword overlap (up to 35 pts)
    const matchedWords: string[] = [];
    for (const tok of queryTokens) {
      if (tok.length < 3 || colorTokens.has(tok)) continue;
      if (cTokens.has(tok) && !matchedWords.includes(tok)) {
        matchedWords.push(tok);
      }
    }
    if (matchedWords.length > 0) {
      score += Math.min(35, matchedWords.length * 10);
      reasons.push(`Shared appearance/description cues (${matchedWords.slice(0, 3).join(', ')})`);
      matchedWords.slice(0, 4).forEach((w) => matchedTraits.push(w));
    }

    // 3. Age band proximity (up to 20 pts)
    const cAge = ageMidpoint(c.approximateAge);
    if (estAge !== null && cAge !== null) {
      const diff = Math.abs(estAge - cAge);
      if (diff <= 4) {
        score += 20;
        reasons.push('Similar approximate age band');
      } else if (diff <= 9) {
        score += 11;
        reasons.push(`Close age range (±${Math.round(diff)}y)`);
      }
    }

    // 4. Area / location hint overlap (up to 25 pts)
    const cLocTokens = tokenize(c.locationText);
    const locSim = jaccardSimilarity(locTokens, cLocTokens);
    if (locSim >= 0.45) {
      score += 25;
      reasons.push('Strong area match');
    } else if (locSim >= 0.18) {
      score += 14;
      reasons.push('Matching area keywords');
    }

    const capped = Math.min(96, Math.round(score));
    if (capped >= 12 && reasons.length > 0) {
      ranked.push({
        id: c.id,
        score: capped,
        confidence: capped >= 55 ? 'high' : capped >= 30 ? 'moderate' : 'low',
        reasons,
        matchedTraits: matchedTraits.slice(0, 6),
      });
    }
  }

  return ranked.sort((a, b) => b.score - a.score).slice(0, 12);
}
