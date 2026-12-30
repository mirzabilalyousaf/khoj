# Yeh file server/contact.ts ka Python version hai (safe phone normalize, WhatsApp wa.me aur tel: deep links)
import json  # contact_methods_json parse karne ke liye
import re  # Phone sanitize aur regex validate karne ke liye
import urllib.parse  # WhatsApp message URL-encode karne ke liye
from typing import Any, Dict, List, Optional  # Type hints ke liye


def normalize_phone_number(raw: Optional[str]) -> Dict[str, Any]:  # Pakistani aur international phone number ko E.164 format mein validate karta hai
    if not raw or not isinstance(raw, str):  # Khali ya invalid type check
        return {"ok": False, "error": "Phone number missing hai."}  # Error dict return karo
    cleaned = re.sub(r"[\s\-().]", "", raw.strip())  # Spaces, dashes aur brackets hatao
    if cleaned.startswith("00"):  # International 00 prefix ko + mein badlo
        cleaned = f"+{cleaned[2:]}"  # Leading + lagao
    if re.match(r"^03\d{9}$", cleaned):  # Local Pakistani mobile number (03XXXXXXXXX) convert karo
        cleaned = f"+92{cleaned[1:]}"  # +92 format mein badlo
    if not re.match(r"^\+?[1-9]\d{6,14}$", cleaned):  # Strict E.164 digit validation (script injection impossible)
        return {"ok": False, "error": "Valid phone number likhein (maslan 03001234567 ya +923001234567)."}  # Error return karo
    digits = cleaned[1:] if cleaned.startswith("+") else cleaned  # Sirf digits string
    e164 = f"+{digits}"  # Standard E.164 string
    tail = digits[-2:]  # Sirf aakhri 2 digits masking ke liye
    masked = f"+{'*' * max(4, len(digits) - 2)}{tail}"  # Privacy-safe masked phone string
    return {"ok": True, "e164": e164, "digits": digits, "masked": masked}  # Valid result return karo


def build_whatsapp_deep_link(digits: str, reference: str, general_location: str, sighting_summary: str) -> str:  # WhatsApp Click-to-Chat safe link banata hai
    safe_loc = general_location.strip()[:120]  # Location max 120 chars
    safe_sum = sighting_summary.strip()[:260]  # Summary max 260 chars
    message = "\n".join([  # Clear UNVERIFIED sighting alert text banao
        f"KHOJ Sighting Alert ({reference})",  # Case reference
        "Status: UNVERIFIED sighting submitted through KHOJ.",  # Lazmi unverified warning
        f"Reported area: {safe_loc}",  # General area
        f"Details: {safe_sum}",  # Sighting khulasa
        "Please verify carefully before acting. For emergencies, contact official local services.",  # Safety note
    ])  # Message string band
    return f"https://wa.me/{digits}?text={urllib.parse.quote(message)}"  # Safe URL-encoded link return karo


def build_tel_deep_link(e164: str) -> str:  # Native mobile SIM dialer link banata hai
    sanitized = re.sub(r"[^\d+]", "", e164)  # Sirf digits aur + rakho
    return f"tel:{sanitized}"  # Safe tel: URI wapas karo


def parse_contact_methods(raw_json: Optional[str]) -> List[str]:  # Allowed methods JSON safely parse karta hai
    if not raw_json:  # Khali check
        return []  # Empty list
    try:  # JSON parse safely try karo
        parsed = json.loads(raw_json)  # List load karo
        if not isinstance(parsed, list):  # List check
            return []  # Safe empty list
        allowed: List[str] = []  # Unique allowed methods list
        for item in parsed:  # Har entry check karo
            if item in {"whatsapp", "call"} and item not in allowed:  # Sirf valid unique methods rakho
                allowed.append(item)  # Add karo
        return allowed  # Clean list return karo
    except (json.JSONDecodeError, TypeError):  # Corrupt JSON
        return []  # Safe empty list


def resolve_authorized_contact_options(report: Dict[str, Any], context: Dict[str, str]) -> Dict[str, Any]:  # Consent aur revocation check kar ke deep links allow/block karta hai
    if report.get("contact_revoked_at"):  # Agar reporter ne consent revoke kar diya ho
        return {"available": False, "allowedMethods": [], "whatsappUrl": None, "telUrl": None, "reason": "Reporter ne direct contact permission revoke kar di hai."}  # Block karo
    if not report.get("direct_contact_consent"):  # Agar consent diya hi nahi gaya
        return {"available": False, "allowedMethods": [], "whatsappUrl": None, "telUrl": None, "reason": "Reporter ne direct contact ki ijazat nahi di."}  # Block karo
    phone = normalize_phone_number(report.get("contact_phone"))  # Phone validate karo
    if not phone["ok"]:  # Agar phone valid na ho
        return {"available": False, "allowedMethods": [], "whatsappUrl": None, "telUrl": None, "reason": "Valid direct-contact phone number maujood nahi hai."}  # Block karo
    methods = parse_contact_methods(report.get("contact_methods_json"))  # Enabled methods nikalo
    if not methods:  # Agar koi method enabled nahi hai
        return {"available": False, "allowedMethods": [], "whatsappUrl": None, "telUrl": None, "reason": "Koi direct-contact method enable nahi hai."}  # Block karo
    wa_url = build_whatsapp_deep_link(phone["digits"], context.get("reference", ""), context.get("generalLocation", ""), context.get("sightingSummary", "")) if "whatsapp" in methods else None  # WhatsApp link agar allowed ho
    tel_url = build_tel_deep_link(phone["e164"]) if "call" in methods else None  # Call link agar allowed ho
    return {"available": True, "allowedMethods": methods, "whatsappUrl": wa_url, "telUrl": tel_url, "reason": None}  # Authorized options wapas karo
