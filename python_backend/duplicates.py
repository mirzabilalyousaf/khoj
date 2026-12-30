# Yeh file server/duplicates.ts ka Python AI matching engine hai (fuzzy + bilingual EN/Roman Urdu/Urdu synonyms)
import re  # Text normalize aur digits extract karne ke liye regex
from typing import Any, Dict, List, Optional, Set  # Type annotations ke liye

STOP_WORDS: Set[str] = {  # Common be-mani lafz jo matching score mein shamil nahi hotay
    "the", "and", "for", "with", "was", "were", "has", "have", "had", "near", "from",  # English stop words
    "last", "seen", "unknown", "person", "missing", "male", "female", "years", "year",  # Generic report words
    "old", "approx", "approximate", "about", "area", "road", "street", "pakistan",  # Generic location/age words
}  # STOP_WORDS band

# English, Roman Urdu aur Urdu ke common clothing/color/appearance synonyms
VISUAL_SYNONYMS: Dict[str, List[str]] = {  # Bilingual semantic matching dictionary
    "black": ["kala", "kali", "kalay", "siyah", "کالا", "کالی", "سیاہ"],  # Kala rang
    "white": ["safed", "sufaid", "chitta", "سفید"],  # Safed rang
    "blue": ["neela", "neeli", "neelay", "نیلا", "نیلی", "navy", "denim"],  # Neela rang
    "navy": ["blue", "neela", "نیلا"],  # Gehra neela
    "red": ["laal", "lal", "surkh", "لال", "سرخ"],  # Laal rang
    "maroon": ["red", "laal", "surkh", "لال"],  # Maroon/laal
    "green": ["sabz", "hara", "hari", "سبز", "ہرا"],  # Sabz rang
    "yellow": ["peela", "peeli", "zard", "پیلا", "پیلی"],  # Peela rang
    "brown": ["bhoora", "bhoori", "بھورا", "بھوری"],  # Bhoora rang
    "grey": ["gray", "saleti", "slaty", "سلیٹی"],  # Saleti rang
    "pink": ["gulabi", "گلابی"],  # Gulabi rang
    "orange": ["narangi", "نارنجی"],  # Narangi rang
    "purple": ["jamni", "baingani", "جامنی"],  # Jamni rang
    "beige": ["cream", "khaki", "offwhite", "کریم", "خاکی"],  # Cream/khaki
    "shalwar": ["salwar", "kameez", "kurta", "شلوار", "قمیض", "کرتا"],  # Shalwar kameez
    "kameez": ["shalwar", "kurta", "shirt", "قمیض", "کرتا"],  # Kameez/kurta
    "shirt": ["tshirt", "tee", "top", "kurta", "قمیض", "شرٹ"],  # Shirt
    "jacket": ["coat", "hoodie", "sweater", "جیکٹ", "کوٹ"],  # Jacket/coat
    "glasses": ["spectacles", "ainak", "عینک"],  # Ainak
    "scarf": ["dupatta", "hijab", "shawl", "دوپٹہ", "چادر", "حجاب"],  # Dupatta/chadar
    "cap": ["hat", "topi", "ٹوپی"],  # Topi
    "beard": ["darhi", "daari", "داڑھی"],  # Darhi
    "child": ["boy", "girl", "kid", "bacha", "bachi", "minor", "بچہ", "بچی"],  # Bacha/bachi
    "elderly": ["old", "senior", "baba", "buzurg", "بزرگ"],  # Buzurg
    "bag": ["backpack", "schoolbag", "basta", "بیگ", "بستہ"],  # Bag/basta
}  # VISUAL_SYNONYMS band


def normalize_text(value: Optional[str]) -> str:  # Punctuation hata kar clean lowercase string banata hai
    if not value:  # Khali ya None input
        return ""  # Khali string wapas karo
    cleaned = re.sub(r"[^\w\s]", " ", value.lower(), flags=re.UNICODE)  # Unicode-safe symbols safai
    return re.sub(r"\s+", " ", cleaned).strip()  # Extra spaces aik space mein badlo


def tokenize(value: Optional[str]) -> Set[str]:  # Text ko unique meaningful words ke set mein todta hai
    return {t for t in normalize_text(value).split(" ") if len(t) >= 2 and t not in STOP_WORDS}  # Stop words hata kar set banao


def jaccard_similarity(a: Set[str], b: Set[str]) -> float:  # Do sets ke darmiyan overlap ratio (0 se 1) nikalta hai
    if not a or not b:  # Koi set khali ho to 0
        return 0.0  # Zero similarity
    union_len = len(a | b)  # Total unique tokens
    return 0.0 if union_len == 0 else len(a & b) / union_len  # Intersection divided by union


def levenshtein(a: str, b: str) -> int:  # Do strings ke darmiyan edit distance calculate karta hai
    m, n = len(a), len(b)  # Dono strings ki lengths
    if m == 0:  # Pehli khali ho to b ki length
        return n  # Insert cost
    if n == 0:  # Doosri khali ho to a ki length
        return m  # Delete cost
    dp = list(range(n + 1))  # 1D dynamic programming row
    for i in range(1, m + 1):  # Pehli string ke har character par loop
        prev = dp[0]  # Diagonal value save karo
        dp[0] = i  # Base row value
        for j in range(1, n + 1):  # Doosri string par loop
            temp = dp[j]  # Purani value save karo
            cost = 0 if a[i - 1] == b[j - 1] else 1  # Same char = 0 cost, warna 1
            dp[j] = min(dp[j] + 1, dp[j - 1] + 1, prev + cost)  # Min of delete, insert, replace
            prev = temp  # Agle step ke liye diagonal update
    return dp[n]  # Final edit distance wapas karo


def age_midpoint(value: Optional[str]) -> Optional[float]:  # Age string (e.g. '10-12' ya '15') se center umar nikalta hai
    if not value:  # Missing value check
        return None  # None return karo
    nums = [int(n) for n in re.findall(r"\d{1,3}", value) if 0 <= int(n) <= 120]  # Valid human ages nikalo
    if not nums:  # Koi number nahi mila
        return None  # None return karo
    return float(nums[0]) if len(nums) == 1 else (nums[0] + nums[1]) / 2.0  # Single ya range average


def normalize_code(value: Optional[str]) -> str:  # Number plate ya ID code ko uppercase alphanumeric banata hai
    if not value:  # Khali check
        return ""  # Khali string
    return re.sub(r"[^A-Z0-9]", "", value.upper())  # Hyphen/spaces hata kar clean code


def find_duplicate_matches(input_data: Dict[str, Any], candidates: List[Dict[str, Any]]) -> List[Dict[str, Any]]:  # Active cases ke khilaf smart duplicate aur Missing↔Found matching
    norm_name = normalize_text(input_data.get("personName"))  # Input naam normalize karo
    name_tokens = tokenize(input_data.get("personName"))  # Naam tokens
    loc_tokens = tokenize(input_data.get("locationText"))  # Location tokens
    desc_tokens = tokenize(input_data.get("description"))  # Description tokens
    input_age = age_midpoint(input_data.get("approximateAge"))  # Input approximate age
    in_details = input_data.get("categoryDetails") or {}  # Category details dict
    in_plate = normalize_code(in_details.get("plateNumber"))  # Plate number normalized
    in_last4 = normalize_code(in_details.get("lastFourRef"))  # Document last 4 digits
    in_brand = normalize_text(in_details.get("brandModel") or in_details.get("makeModel"))  # Brand/model
    in_color = normalize_text(in_details.get("color"))  # Color
    in_city = normalize_text(in_details.get("registrationCity") or in_details.get("homeCity") or "")  # City
    exclude_id = input_data.get("excludeId")  # Apna hi case exclude karne ke liye
    results: List[Dict[str, Any]] = []  # Matched candidates list

    for c in candidates:  # Har existing case check karo
        if exclude_id and c.get("id") == exclude_id:  # Self-match skip karo
            continue  # Agla candidate
        score = 0.0  # Starting score 0
        reasons: List[str] = []  # Explainable match reasons list
        c_details = c.get("categoryDetails") or {}  # Candidate category details

        c_plate = normalize_code(c_details.get("plateNumber"))  # Candidate plate
        if len(in_plate) >= 4 and len(c_plate) >= 4 and in_plate == c_plate:  # Exact plate match (60 pts)
            score += 60  # High-signal score add karo
            reasons.append(f"Exact plate # match ({in_details.get('plateNumber')})")  # Reason add karo

        c_last4 = normalize_code(c_details.get("lastFourRef"))  # Candidate last 4 digits
        if len(in_last4) == 4 and len(c_last4) == 4 and in_last4 == c_last4:  # Exact doc digits match (55 pts)
            score += 55  # Score add karo
            reasons.append(f"Exact last-4 digits match (••••{in_last4})")  # Reason add karo

        c_brand = normalize_text(c_details.get("brandModel") or c_details.get("makeModel"))  # Candidate brand
        if in_brand and c_brand and (in_brand == c_brand or jaccard_similarity(tokenize(in_brand), tokenize(c_brand)) >= 0.5):  # Brand match (25 pts)
            score += 25  # Score add karo
            reasons.append("Matching make / model")  # Reason add karo

        c_color = normalize_text(c_details.get("color"))  # Candidate color
        if in_color and c_color and in_color == c_color:  # Same color (10 pts)
            score += 10  # Score add karo
            reasons.append(f"Same color ({c_details.get('color')})")  # Reason add karo

        c_city = normalize_text(c_details.get("registrationCity") or c_details.get("homeCity") or "")  # Candidate city
        if in_city and c_city and in_city == c_city:  # Same city (15 pts)
            score += 15  # Score add karo
            reasons.append(f"Same city ({c_details.get('registrationCity') or c_details.get('homeCity')})")  # Reason add karo

        c_norm_name = normalize_text(c.get("personName"))  # Candidate naam
        if norm_name and c_norm_name and norm_name != "unknown" and c_norm_name != "unknown":  # Unknown naam skip karo
            if norm_name == c_norm_name:  # Exact name match (45 pts)
                score += 45  # Score add karo
                reasons.append("Exact name match")  # Reason
            else:  # Fuzzy name similarity check
                dist = levenshtein(norm_name, c_norm_name)  # Edit distance
                max_len = max(len(norm_name), len(c_norm_name))  # Max length
                sim = 1.0 - (dist / max_len) if max_len > 0 else 0.0  # Normalized similarity
                tok_sim = jaccard_similarity(name_tokens, tokenize(c.get("personName")))  # Token similarity
                best_sim = max(sim, tok_sim)  # Best score lo
                if best_sim >= 0.72:  # Strong fuzzy match
                    score += round(best_sim * 40)  # Score add karo
                    reasons.append(f"Similar name ({round(best_sim * 100)}%)")  # Percentage reason
                elif tok_sim >= 0.4:  # Partial token overlap
                    score += round(tok_sim * 28)  # Score add karo
                    reasons.append("Partial name token overlap")  # Reason

        loc_sim = jaccard_similarity(loc_tokens, tokenize(c.get("locationText")))  # Area overlap check
        if loc_sim >= 0.5:  # Strong area match
            score += 25  # Score add
            reasons.append("Strong last-known area match")  # Reason
        elif loc_sim >= 0.2:  # Moderate area overlap
            score += round(loc_sim * 35)  # Score add
            reasons.append("Overlapping location keywords")  # Reason

        c_age = age_midpoint(c.get("approximateAge"))  # Candidate age
        if input_age is not None and c_age is not None:  # Dono ages available hon
            diff = abs(input_age - c_age)  # Age difference
            if diff <= 1:  # Almost same age
                score += 15  # Score add
                reasons.append("Same approximate age")  # Reason
            elif diff <= 4:  # Close age range
                score += 10  # Score add
                reasons.append(f"Close age range (±{round(diff)}y)")  # Reason
            elif diff <= 7:  # Slight age overlap
                score += 4  # Chota bonus

        desc_sim = jaccard_similarity(desc_tokens, tokenize(c.get("description")))  # Narrative similarity
        if desc_sim >= 0.28:  # Strong text overlap
            score += min(15, round(desc_sim * 38))  # Score add
            reasons.append("Similar narrative description")  # Reason
        elif desc_sim >= 0.14:  # Light text overlap
            score += round(desc_sim * 25)  # Score add
            reasons.append("Shared narrative keywords")  # Reason

        if score >= 25 and input_data.get("reportType") and c.get("reportType") and input_data.get("reportType") != c.get("reportType"):  # Cross-match Missing ↔ Found highlight
            reasons.insert(0, "Missing ↔ Found match" if input_data.get("reportType") == "found" else "Found ↔ Missing match")  # Pehla reason set karo

        capped = min(100, round(score))  # Score 100 par cap karo
        if capped >= 24 and reasons:  # Sirf meaningful candidates shamil karo
            results.append({  # Match result object banao
                "id": c.get("id"),  # Case ID
                "reference": c.get("reference"),  # Case reference
                "personName": c.get("personName"),  # Naam
                "approximateAge": c.get("approximateAge"),  # Age
                "locationText": c.get("locationText"),  # Location
                "status": c.get("status"),  # Status
                "score": capped,  # Match score (0-100)
                "confidence": "high" if capped >= 65 else ("moderate" if capped >= 42 else "low"),  # Confidence band
                "reasons": reasons,  # Explainable reasons
                "createdAt": c.get("createdAt"),  # Created timestamp
                "category": c.get("category"),  # Category
                "reportType": c.get("reportType"),  # missing/found
            })  # Result band

    results.sort(key=lambda item: item["score"], reverse=True)  # Sabse high score wale upar rakho
    return results[:6]  # Top 6 matches wapas karo


def expand_visual_tokens(raw_terms: List[str]) -> Set[str]:  # Bilingual visual synonyms ko expand karta hai
    expanded: Set[str] = set()  # Expanded token set
    for term in raw_terms:  # Har input term par loop
        for tok in tokenize(term):  # Tokens nikalo
            expanded.add(tok)  # Original token add karo
            if tok in VISUAL_SYNONYMS:  # Agar canonical word hai
                expanded.update(VISUAL_SYNONYMS[tok])  # Saare synonyms add karo
            for canon, syn_list in VISUAL_SYNONYMS.items():  # Reverse lookup (Urdu/Roman Urdu -> English)
                if tok in syn_list:  # Agar synonym match ho
                    expanded.add(canon)  # Canonical English word add karo
                    expanded.update(syn_list)  # Baqi synonyms bhi add karo
    return expanded  # Complete expanded set wapas karo


def score_visual_cue_matches(visual: Dict[str, Any], candidates: List[Dict[str, Any]]) -> List[Dict[str, Any]]:  # Non-biometric visual cue scoring human review ke liye
    color_terms = visual.get("clothingColors") or []  # Kapron ke rang
    trait_terms = visual.get("observableTraits") or []  # Observable nishaniyan
    keyword_terms = visual.get("searchKeywords") or []  # Search keywords
    color_tokens = expand_visual_tokens(color_terms)  # Expanded color set
    query_tokens = expand_visual_tokens([*color_terms, *trait_terms, *keyword_terms, visual.get("summary") or "", visual.get("extraNotes") or ""])  # Combined visual tokens
    loc_tokens = tokenize(visual.get("areaHint"))  # Area tokens
    est_age = age_midpoint(visual.get("estimatedAgeBand"))  # Estimated age band
    ranked: List[Dict[str, Any]] = []  # Ranked results list

    for c in candidates:  # Har case score karo
        score = 0.0  # Score start
        reasons: List[str] = []  # Reasons
        matched_traits: List[str] = []  # Matched words
        candidate_text = f"{c.get('personName') or ''} {c.get('description') or ''} {c.get('locationText') or ''}"  # Candidate text
        c_tokens = expand_visual_tokens([candidate_text])  # Expanded candidate tokens

        matched_colors = [color for color in color_terms if (expand_visual_tokens([color]) & c_tokens)]  # Color cue hits
        if matched_colors:  # Agar koi rang match ho
            score += min(35, 16 + (len(matched_colors) - 1) * 10)  # Up to 35 points
            reasons.append(f"Matching color cue: {', '.join(matched_colors[:3])}")  # Reason add karo
            matched_traits.extend(matched_colors[:3])  # Trait list update

        matched_words = [tok for tok in sorted(query_tokens) if len(tok) >= 3 and tok not in color_tokens and tok in c_tokens]  # Appearance keyword hits
        if matched_words:  # Agar visual words match hon
            score += min(35, len(matched_words) * 10)  # Up to 35 points
            reasons.append(f"Shared appearance/description cues ({', '.join(matched_words[:3])})")  # Reason
            matched_traits.extend(matched_words[:4])  # Traits update

        c_age = age_midpoint(c.get("approximateAge"))  # Candidate age
        if est_age is not None and c_age is not None:  # Age band check
            diff = abs(est_age - c_age)  # Difference
            if diff <= 4:  # Close band
                score += 20  # 20 pts
                reasons.append("Similar approximate age band")  # Reason
            elif diff <= 9:  # Nearby band
                score += 11  # 11 pts
                reasons.append(f"Close age range (±{round(diff)}y)")  # Reason

        loc_sim = jaccard_similarity(loc_tokens, tokenize(c.get("locationText")))  # Area similarity
        if loc_sim >= 0.45:  # Strong area
            score += 25  # 25 pts
            reasons.append("Strong area match")  # Reason
        elif loc_sim >= 0.18:  # Partial area
            score += 14  # 14 pts
            reasons.append("Matching area keywords")  # Reason

        capped = min(96, round(score))  # Max 96 (human verification hamesha lazmi)
        if capped >= 12 and reasons:  # Meaningful candidate filter
            ranked.append({  # Candidate add karo
                "id": c.get("id"),  # Case ID
                "score": capped,  # Score
                "confidence": "high" if capped >= 55 else ("moderate" if capped >= 30 else "low"),  # Confidence band
                "reasons": reasons,  # Reasons
                "matchedTraits": matched_traits[:6],  # Top 6 matched traits
            })  # Append band

    ranked.sort(key=lambda item: item["score"], reverse=True)  # Best score pehle
    return ranked[:12]  # Top 12 visual matches wapas karo
