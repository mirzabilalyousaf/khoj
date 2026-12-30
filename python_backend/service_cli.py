# Yeh file Node.js backend se Python core services (duplicates, visual, contact, social, directory) chalane ka CLI bridge hai
import json  # Stdin/stdout JSON communication ke liye
import sys  # Streams ke liye
from typing import Any, Dict  # Type annotations ke liye

from .contact import normalize_phone_number, resolve_authorized_contact_options  # Contact safety helpers
from .directory import filter_directory  # Emergency directory filter
from .duplicates import find_duplicate_matches, score_visual_cue_matches  # Fuzzy + bilingual matching engine
from .social import build_announcement_template, evaluate_announcement_privacy_checks, is_minor_age, sanitize_public_announcement_text  # Social safety module


def handle_service(payload: Dict[str, Any]) -> Dict[str, Any]:  # Incoming action ko sahi Python function par route karta hai
    action = str(payload.get("action", "")).strip()  # Action naam lo
    if action == "ping":  # Quick health ping
        return {"ok": True, "engine": "python", "pythonVersion": sys.version.split(" ")[0]}  # OK response
    if action == "check_duplicates":  # Fuzzy + exact plate/doc + Missing↔Found matching
        matches = find_duplicate_matches(payload.get("input") or {}, payload.get("candidates") or [])  # Python matching engine chalao
        return {"ok": True, "engine": "python", "data": matches}  # Ranked matches return karo
    if action == "visual_match":  # Bilingual visual cue photo matching
        matches = score_visual_cue_matches(payload.get("visual") or {}, payload.get("candidates") or [])  # Visual scorer chalao
        return {"ok": True, "engine": "python", "data": matches}  # Ranked results return karo
    if action == "normalize_phone":  # Phone validation aur masking
        return {"ok": True, "engine": "python", "data": normalize_phone_number(payload.get("phone"))}  # Normalized result
    if action == "resolve_contact":  # Consent-checked deep link resolver
        return {"ok": True, "engine": "python", "data": resolve_authorized_contact_options(payload.get("report") or {}, payload.get("context") or {})}  # Options return karo
    if action == "sanitize_announcement":  # PII redaction aur privacy checks
        clean = sanitize_public_announcement_text(str(payload.get("text", "")))  # Text redact karo
        redacted_total = clean["redactedPhones"] + clean["redactedEmails"] + clean["redactedCnics"]  # Total redacted count
        checks = evaluate_announcement_privacy_checks(clean["text"], bool(payload.get("consentVerified")), is_minor_age(payload.get("approximateAge")), str(payload.get("category", "missing_person")), redacted_total)  # Privacy checklist chalao
        return {"ok": True, "engine": "python", "data": {"sanitized": clean, "checks": checks}}  # Combined result
    if action == "announcement_template":  # Safe social announcement draft builder
        draft = build_announcement_template(str(payload.get("caseReference", "")), str(payload.get("category", "missing_person")), str(payload.get("reportType", "missing")), payload.get("approximateAge"), payload.get("generalArea"), payload.get("description"), is_minor_age(payload.get("approximateAge")))  # Draft banao
        return {"ok": True, "engine": "python", "data": draft}  # Draft return karo
    if action == "directory":  # Official helpline directory search
        return {"ok": True, "engine": "python", "data": filter_directory(str(payload.get("city", "")), str(payload.get("category", "")), str(payload.get("search", "")))}  # Filtered centers
    return {"ok": False, "error": {"code": "UNKNOWN_SERVICE_ACTION", "message": f"Unknown action: {action}"}}  # Invalid action error


def main() -> None:  # Stdin JSON parh kar stdout JSON wapas bhejta hai
    try:  # Safe exception guard
        raw = sys.stdin.read()  # Poora input read karo
        payload = json.loads(raw) if raw.strip() else {}  # JSON parse karo
        result = handle_service(payload)  # Action dispatch karo
    except Exception as exc:  # Unexpected failure safely envelope karo
        result = {"ok": False, "error": {"code": "PYTHON_SERVICE_ERROR", "message": str(exc)[:300]}}  # Error JSON
    sys.stdout.write(json.dumps(result))  # Response print karo
    sys.stdout.flush()  # Buffer flush karo


if __name__ == "__main__":  # Direct module execution entrypoint (`python3 -m python_backend.service_cli`)
    main()  # Main chalao
