# Yeh file server/social.ts ka Python version hai (PII redaction, safeguarding checks aur public announcement templates)
import re  # Phone, email aur CNIC redact karne ke liye regex
from typing import Any, Dict, List, Optional  # Type annotations ke liye

OFFICIAL_SOCIAL_CHANNELS: List[Dict[str, Any]] = [  # KHOJ ke official social media channels metadata
    {"id": "whatsapp_channel", "label": "WhatsApp Channel", "labelUr": "واٹس ایپ چینل", "handle": "KHOJ Official Alerts", "url": "https://whatsapp.com/channel/0029Vb8zaRXBPzjcmXMjUZ1e", "automationSupported": False},  # WhatsApp manual mode
    {"id": "instagram", "label": "Instagram", "labelUr": "انسٹاگرام", "handle": "@khojofficials", "url": "https://www.instagram.com/khojofficials/", "automationSupported": False},  # Instagram manual mode
    {"id": "facebook", "label": "Facebook", "labelUr": "فیس بک", "handle": "KHOJ Official Page", "url": "https://www.facebook.com/share/1AHosKuiXV/", "automationSupported": False},  # Facebook manual mode
]  # Channels list band

PHONE_REGEX = re.compile(r"(?:\+?\d[\d\s\-()]{7,}\d)")  # Phone number pattern detector
EMAIL_REGEX = re.compile(r"[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}", re.IGNORECASE)  # Email pattern detector
CNIC_REGEX = re.compile(r"\b\d{5}-\d{7}-\d\b")  # Pakistani CNIC pattern detector


def sanitize_public_announcement_text(raw: str) -> Dict[str, Any]:  # Public text se private phone, email aur CNIC auto-redact karta hai
    cnic_count = len(CNIC_REGEX.findall(raw))  # Kitne CNIC mile
    text = CNIC_REGEX.sub("[ID REDACTED]", raw)  # CNIC redact karo
    email_count = len(EMAIL_REGEX.findall(text))  # Kitne email mile
    text = EMAIL_REGEX.sub("[EMAIL REDACTED]", text)  # Email redact karo
    phone_count = 0  # Redacted phone counter

    def _replace_phone(match: re.Match[str]) -> str:  # Sirf 9+ digits wale numbers redact karta hai
        nonlocal phone_count  # Outer counter update karne ke liye
        digits = re.sub(r"\D", "", match.group(0))  # Digits nikalo
        if len(digits) < 9:  # Chote codes (e.g. dates/years) na chhedo
            return match.group(0)  # Original wapas rakho
        phone_count += 1  # Counter barhao
        return "[PHONE REDACTED]"  # Safe placeholder

    text = PHONE_REGEX.sub(_replace_phone, text)  # Phone numbers redact karo
    return {"text": text.strip(), "redactedPhones": phone_count, "redactedEmails": email_count, "redactedCnics": cnic_count}  # Clean result wapas karo


def is_restricted_category_for_public_post(category: Optional[str]) -> bool:  # Sensitive hospital/deceased cases default public post se block karta hai
    return (category or "").lower() in {"unidentified_deceased", "unidentified_patient", "hospital_patient"}  # Restricted set check


def is_minor_age(approximate_age: Optional[str]) -> bool:  # Check karta hai approximate age 18 se kam hai ya nahi
    if not approximate_age:  # Missing age check
        return False  # Default False
    nums = re.findall(r"\d+", approximate_age)  # Age numbers nikalo
    if not nums:  # Koi number nahi mila
        return False  # False
    age = int(nums[0])  # Pehla number integer mein lo
    return 0 <= age < 18  # 18 se kam ho to minor True


def evaluate_announcement_privacy_checks(  # Public announcement publish hone se pehle 5 safety checks chalata hai
    sanitized_body: str,  # Redacted body text
    consent_verified: bool,  # Consent confirmed hai ya nahi
    is_minor: bool,  # Minor safeguarding flag
    category: str,  # Case category
    redacted_count: int,  # Kitne identifiers auto-redact hue
) -> List[Dict[str, Any]]:  # Privacy checklist return karta hai
    cleaned_body = re.sub(r"15|1122|115|1020|1099|1121", "", sanitized_body)  # Official helplines ko ignore karo
    has_leak = bool(PHONE_REGEX.search(cleaned_body) or EMAIL_REGEX.search(sanitized_body) or CNIC_REGEX.search(sanitized_body))  # Remaining PII leak check
    restricted = is_restricted_category_for_public_post(category)  # Category restriction check
    return [  # 5 mandatory safety checks return karo
        {"id": "consent_verified", "label": "Reporter / authorized consent confirmed", "passed": consent_verified, "detail": "Consent confirmed before posting." if consent_verified else "Explicit consent abhi pending hai."},  # Check 1
        {"id": "no_private_contacts", "label": "No personal phone numbers, emails, or CNICs", "passed": not has_leak, "detail": f"{redacted_count} sensitive identifier(s) auto-redacted." if redacted_count > 0 else "No private contact patterns detected."},  # Check 2
        {"id": "category_safeguard", "label": "Eligible category for public awareness", "passed": not restricted, "detail": "Confidential category excluded from public post." if restricted else "Case category public awareness ke liye eligible hai."},  # Check 3
        {"id": "minor_safeguard", "label": "Minor safeguarding check", "passed": True, "detail": "Minor protection aur Zainab Alert (1099) shamil hai." if is_minor else "No minor indicator detected."},  # Check 4
        {"id": "human_approval_required", "label": "Human supervisor approval required", "passed": True, "detail": "Supervisor ki manzoori ke baghair koi post publish nahi hoti."},  # Check 5
    ]  # Checklist band


def build_announcement_template(case_reference: str, category: str, report_type: str, approximate_age: Optional[str], general_area: Optional[str], description: Optional[str], is_minor: bool) -> Dict[str, str]:  # Category-safe social announcement draft banata hai
    area = (general_area or "Unconfirmed general area").strip()  # Safe area label
    is_found = report_type == "found"  # Missing ya found report flag
    cat = (category or "missing_person").lower()  # Lowercase category
    snippet = re.sub(r"\s+", " ", (description or "")).strip()[:220] or "Details pending confirmation from authorized responder."  # Truncated clean description
    if "vehicle" in cat:  # Vehicle template
        return {"templateType": "found_vehicle" if is_found else "lost_vehicle", "headline": "KHOJ Community Alert — Found Vehicle" if is_found else "KHOJ Community Alert — Missing Vehicle", "bodyText": f"Case Reference: {case_reference}\nArea: {area}\nDetails: {snippet}\nEmergency Helplines: Police 15 · Rescue 1122"}  # Vehicle draft
    if any(k in cat for k in ("property", "document", "belonging")):  # Belongings/documents template
        return {"templateType": "found_property" if is_found else "lost_property", "headline": "KHOJ Community Alert — Found Item" if is_found else "KHOJ Community Alert — Lost Item", "bodyText": f"Case Reference: {case_reference}\nArea: {area}\nDetails: {snippet}\nPrivate document numbers intentionally excluded."}  # Item draft
    safety = "Minor safeguarding applied: identity minimized. Zainab Alert 1099." if is_minor else "Please verify carefully and do not publish private phone numbers."  # Safety footer
    age_line = "Subject: Minor (identity protected)" if is_minor else (f"Approximate Age: {approximate_age}" if approximate_age else "Approximate Age: Unknown")  # Privacy-safe age line
    return {"templateType": "found_person" if is_found else "missing_person", "headline": "KHOJ Community Alert — Found Person" if is_found else "KHOJ Community Alert — Missing Person", "bodyText": f"KHOJ Community Alert\nCase Reference: {case_reference}\n{age_line}\nArea: {area}\nDetails: {snippet}\n{safety}\nHelplines: Police 15 · Rescue 1122 · Edhi 115 · Chhipa 1020"}  # Person draft
