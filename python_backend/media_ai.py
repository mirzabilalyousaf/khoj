# Migrated Media AI services matching server/api.ts contracts:
# 1) Photo-search AI  2) TTS  3) Speech transcription  4) Voice chat  5) Social alert generation
# Tamam services billing/403 errors ko cooldown mein daal kar safe explicit status return karti hain.
from __future__ import annotations

import base64
import json
import re
import sqlite3
import time
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Tuple
from urllib.parse import quote

import httpx

from agents.providers import _extract_interaction_text, is_billing_or_permission_error
from python_backend.config import CONFIG
from python_backend.contact import normalize_phone_number
from python_backend.db import utc_now
from python_backend.duplicates import score_visual_cue_matches

# In-memory cooldown timers (15 min) aur bounded TTS cache
_COOLDOWN_SECONDS = 15 * 60
_tts_neural_cooldown_until: float = 0.0
_transcribe_cooldown_until: float = 0.0
_photo_search_cooldown_until: float = 0.0
_voice_chat_cooldown_until: float = 0.0
_tts_cache: Dict[str, Dict[str, str]] = {}
_TTS_CACHE_MAX = 160

PAKISTAN_CITY_UR: Dict[str, str] = {
    "lahore": "لاہور",
    "karachi": "کراچی",
    "islamabad": "اسلام آباد",
    "rawalpindi": "راولپنڈی",
    "faisalabad": "فیصل آباد",
    "multan": "ملتان",
    "peshawar": "پشاور",
    "quetta": "کوئٹہ",
    "sialkot": "سیالکوٹ",
    "gujranwala": "گوجرانوالہ",
    "hyderabad": "حیدرآباد",
    "bahawalpur": "بہاولپور",
    "sargodha": "سرگودھا",
    "sukkur": "سکھر",
    "abbottabad": "ایبٹ آباد",
}

ALLOWED_CASE_CATEGORIES = {
    "missing_person",
    "missing_child",
    "missing_elderly",
    "missing_vehicle",
    "missing_document",
    "missing_item",
    "missing_pet",
}

PHONE_STRIP_RE = re.compile(r"(\+92|0)?\s*3\d{2}[-\s]?\d{7}")
DATA_URI_IMAGE_RE = re.compile(r"^data:image/[a-z0-9.+-]+;base64,", re.IGNORECASE)
DATA_URI_AUDIO_RE = re.compile(r"^data:audio/[^;]+;base64,", re.IGNORECASE)


def reset_media_state() -> None:
    """Reset in-memory caches and cooldowns (for isolated automated tests)."""
    global _tts_neural_cooldown_until, _transcribe_cooldown_until, _photo_search_cooldown_until, _voice_chat_cooldown_until
    _tts_neural_cooldown_until = 0.0
    _transcribe_cooldown_until = 0.0
    _photo_search_cooldown_until = 0.0
    _voice_chat_cooldown_until = 0.0
    _tts_cache.clear()


def _default_genai_client() -> Optional[Any]:
    if not CONFIG.ai.gemini.api_key:
        return None
    from google import genai  # type: ignore

    return genai.Client(api_key=CONFIG.ai.gemini.api_key)


def _default_audio_genai_client() -> Optional[Any]:
    # Audio models (gemini-3.5-transcribe, gemini-3.8-flash-lite-tts) v1beta par chaltay hain;
    # google-genai v3+ default v1 par 404 NotFoundError deta hai, is liye alag v1beta client banatay hain.
    if not CONFIG.ai.gemini.api_key:
        return None
    from google import genai  # type: ignore
    from google.genai import types  # type: ignore

    return genai.Client(
        api_key=CONFIG.ai.gemini.api_key,
        http_options=types.HttpOptions(api_version="v1beta"),
    )


def _strip_private_phones(text: str) -> str:
    return PHONE_STRIP_RE.sub("[removed for privacy]", text)


def _detect_pakistan_city(raw_city: Optional[str], location_text: Optional[str]) -> Tuple[str, str]:
    combined = f"{raw_city or ''} {location_text or ''}".lower()
    for slug, ur in PAKISTAN_CITY_UR.items():
        if slug in combined or ur in combined:
            return slug.capitalize(), ur
    clean = re.split(r"[,·-]", raw_city or location_text or "")[0].strip()
    if 2 <= len(clean) <= 40 and "unknown" not in clean.lower():
        return clean, clean
    return "Pakistan", "پاکستان"


def _resolve_stored_photo_file(photo_path: Optional[str]) -> Optional[Path]:
    if not photo_path:
        return None
    # Strictly confine lookups to private_storage_dir to block path traversal
    base_dir = CONFIG.private_storage_dir.resolve()
    candidate = (base_dir / Path(photo_path).name).resolve()
    if str(candidate).startswith(str(base_dir) + "/") and candidate.is_file():
        return candidate
    return None


def _safe_json_obj(raw: Any) -> Dict[str, Any]:
    try:
        parsed = json.loads(raw or "{}")
        return parsed if isinstance(parsed, dict) else {}
    except (TypeError, ValueError):
        return {}


def _safe_json_list(raw: Any) -> List[str]:
    try:
        parsed = json.loads(raw or "[]")
        return [str(x) for x in parsed if isinstance(x, str)] if isinstance(parsed, list) else []
    except (TypeError, ValueError):
        return []


def _sanitize_public_category_details(details: Dict[str, Any]) -> Dict[str, Any]:
    blocked_keys = {"ownerPhone", "ownerEmail", "cnic", "fullChassis", "privateNotes", "reporterPhone"}
    return {k: v for k, v in details.items() if k not in blocked_keys}


# ── 1. Photo-Search AI (non-biometric cues + deterministic bilingual matching) ──

def run_photo_search(
    conn: sqlite3.Connection,
    *,
    image_base64: str,
    image_mime_type: str = "image/jpeg",
    area_hint: Optional[str] = None,
    extra_notes: Optional[str] = None,
    fallback_colors: Optional[List[str]] = None,
    lang: str = "en",
    ai_client: Optional[Any] = None,
) -> Dict[str, Any]:
    global _photo_search_cooldown_until
    clean_b64 = DATA_URI_IMAGE_RE.sub("", image_base64.strip())
    is_urdu = lang == "ur"
    client = ai_client if ai_client is not None else _default_genai_client()

    analysis: Dict[str, Any] = {
        "usedAi": False,
        "model": "",
        "summary": "",
        "estimatedAgeBand": None,
        "clothingColors": list(fallback_colors or []),
        "observableTraits": [],
        "searchKeywords": [],
        "caveat": (
            "AI وژن فعال نہیں ہے — تصویر کے غالب رنگوں اور اضافی تفصیل کی بنیاد پر کیسز تلاش کیے گئے ہیں۔ حتمی تصدیق انسان ہی کرے گا۔"
            if is_urdu
            else "AI vision is not configured; cases were matched using dominant color cues and notes. A human responder must always verify any match."
        ),
    }

    # Sirf non-biometric nishaniyan (kapre, rang, age band, accessories) nikalte hain — koi face ID nahi
    if client is not None and time.monotonic() >= _photo_search_cooldown_until:
        try:
            system_instruction = (
                "You help Pakistan missing-person finders locate possible active cases from a photo using ONLY cautious, "
                "non-biometric visual cues (clothing types and colors, approximate age band, accessories, visible setting cues). "
                "Never claim definitive biometric identity matching. "
                + (
                    "Write summary and caveat in clear natural Urdu, keeping clothingColors and searchKeywords in simple lowercase English."
                    if is_urdu
                    else "Write concise clear English."
                )
            )
            interaction = client.interactions.create(
                model="gemini-helium",
                system_instruction=system_instruction,
                input=[
                    {"type": "image", "data": clean_b64, "mime_type": image_mime_type},
                    {
                        "type": "text",
                        "text": "Analyze this photo for non-biometric matching cues against active missing-person descriptions. Return JSON matching the schema.",
                    },
                ],
                store=False,
                generation_config={"thinking_level": "minimal"},
                response_format={
                    "type": "text",
                    "mime_type": "application/json",
                    "schema": {
                        "type": "object",
                        "properties": {
                            "summary": {"type": "string"},
                            "estimatedAgeBand": {"type": ["string", "null"]},
                            "clothingColors": {"type": "array", "items": {"type": "string"}},
                            "observableTraits": {"type": "array", "items": {"type": "string"}},
                            "searchKeywords": {"type": "array", "items": {"type": "string"}},
                            "caveat": {"type": "string"},
                        },
                        "required": ["summary", "clothingColors", "observableTraits", "searchKeywords", "caveat"],
                    },
                },
                timeout=9.0,
            )
            raw_json = _extract_interaction_text(interaction) or "{}"
            parsed_ai = json.loads(raw_json)
            if isinstance(parsed_ai, dict) and isinstance(parsed_ai.get("summary"), str):
                merged_colors: List[str] = []
                for c in [*(parsed_ai.get("clothingColors") or []), *(fallback_colors or [])]:
                    clean_c = str(c).lower().strip()
                    if clean_c and clean_c not in merged_colors:
                        merged_colors.append(clean_c)
                analysis = {
                    "usedAi": True,
                    "model": "gemini-helium",
                    "summary": parsed_ai["summary"],
                    "estimatedAgeBand": parsed_ai.get("estimatedAgeBand"),
                    "clothingColors": merged_colors[:6],
                    "observableTraits": [str(x) for x in (parsed_ai.get("observableTraits") or [])][:8],
                    "searchKeywords": [str(x) for x in (parsed_ai.get("searchKeywords") or [])][:12],
                    "caveat": str(parsed_ai.get("caveat") or analysis["caveat"]),
                }
        except Exception as exc:
            if is_billing_or_permission_error(str(exc)):
                _photo_search_cooldown_until = time.monotonic() + _COOLDOWN_SECONDS
                analysis["caveat"] = (
                    "AI تصویری تجزیہ فی الحال بلنگ پابندی کی وجہ سے دستیاب نہیں — رنگوں اور تفصیل سے تلاش کی گئی ہے۔"
                    if is_urdu
                    else "AI visual extraction requires billing access; cases were matched using dominant color cues and notes."
                )
            else:
                analysis["caveat"] = (
                    "AI تصویری تجزیہ اس وقت دستیاب نہیں — تصویر کے رنگوں اور آپ کی تفصیل سے تلاش کی گئی ہے۔"
                    if is_urdu
                    else "AI visual extraction was unavailable; cases were matched using dominant image color cues and notes."
                )

    conn.row_factory = sqlite3.Row
    rows = conn.execute(
        """SELECT c.id, c.case_reference, c.person_name, c.approximate_age, c.last_known_location_text,
                  c.description, c.status, c.created_at, c.updated_at, c.photo_path, c.photo_mime_type,
                  c.photo_public_consent, c.category, c.report_type, c.category_details_json,
                  r.direct_contact_consent, r.contact_revoked_at, r.contact_phone, r.contact_methods_json
           FROM cases c
           LEFT JOIN reports r ON r.id = c.report_id
           WHERE c.status IN ('submitted','under_review','active','awaiting_information')
           ORDER BY c.updated_at DESC
           LIMIT 80"""
    ).fetchall()

    candidates = [
        {
            "id": str(row["id"]),
            "reference": str(row["case_reference"]),
            "personName": row["person_name"],
            "approximateAge": row["approximate_age"],
            "locationText": row["last_known_location_text"],
            "description": str(row["description"] or ""),
            "status": str(row["status"]),
            "createdAt": row["created_at"],
        }
        for row in rows
    ]
    scored = score_visual_cue_matches(
        {
            "summary": analysis["summary"],
            "estimatedAgeBand": analysis["estimatedAgeBand"],
            "clothingColors": analysis["clothingColors"],
            "observableTraits": analysis["observableTraits"],
            "searchKeywords": analysis["searchKeywords"],
            "areaHint": area_hint,
            "extraNotes": extra_notes,
        },
        candidates,
    )

    # Side-by-side comparison up to 5 consent-approved public case photos
    visual_comparisons: Dict[str, Dict[str, Any]] = {}
    if client is not None and time.monotonic() >= _photo_search_cooldown_until:
        public_photos: List[Tuple[sqlite3.Row, Path]] = []
        for row in rows:
            if row["photo_public_consent"]:
                file_path = _resolve_stored_photo_file(row["photo_path"])
                if file_path is not None:
                    public_photos.append((row, file_path))
            if len(public_photos) >= 5:
                break
        if public_photos:
            try:
                blocks: List[Dict[str, Any]] = [
                    {"type": "text", "text": "QUERY PHOTO (person found/spotted):"},
                    {"type": "image", "data": clean_b64, "mime_type": image_mime_type},
                ]
                for idx, (row, file_path) in enumerate(public_photos, start=1):
                    blocks.append({"type": "text", "text": f"CANDIDATE {idx} (ref={row['case_reference']}):"})
                    blocks.append({
                        "type": "image",
                        "data": base64.b64encode(file_path.read_bytes()).decode("ascii"),
                        "mime_type": row["photo_mime_type"] or "image/jpeg",
                    })
                blocks.append({
                    "type": "text",
                    "text": (
                        "Compare QUERY PHOTO cautiously against each CANDIDATE using ONLY non-biometric visual cues. "
                        "Never claim definitive identity. Return JSON comparisons: { caseReference, similarityScore (0-90), reason }."
                    ),
                })
                cmp_res = client.interactions.create(
                    model="gemini-helium",
                    input=blocks,
                    store=False,
                    generation_config={"thinking_level": "minimal"},
                    response_format={"type": "text", "mime_type": "application/json"},
                    timeout=9.0,
                )
                parsed_cmp = json.loads(_extract_interaction_text(cmp_res) or "{}")
                for entry in parsed_cmp.get("comparisons") or []:
                    sim = float(entry.get("similarityScore", 0))
                    ref = str(entry.get("caseReference", ""))
                    if ref and sim >= 25:
                        visual_comparisons[ref] = {
                            "score": min(90, round(sim)),
                            "reason": str(entry.get("reason", ""))[:240],
                        }
            except Exception as exc:
                if is_billing_or_permission_error(str(exc)):
                    _photo_search_cooldown_until = time.monotonic() + _COOLDOWN_SECONDS

    row_by_id = {str(r["id"]): r for r in rows}
    score_map = {str(m["id"]): dict(m) for m in scored}
    for row in rows:
        cmp_entry = visual_comparisons.get(str(row["case_reference"]))
        if not cmp_entry:
            continue
        rid = str(row["id"])
        if rid in score_map:
            merged = min(95, max(score_map[rid]["score"], cmp_entry["score"], round(score_map[rid]["score"] * 0.45 + cmp_entry["score"] * 0.65)))
            score_map[rid]["score"] = merged
            score_map[rid]["confidence"] = "high" if merged >= 55 else ("moderate" if merged >= 30 else "low")
            score_map[rid]["reasons"] = [f"Photo comparison: {cmp_entry['reason']}", *score_map[rid]["reasons"]]
        else:
            score_map[rid] = {
                "id": rid,
                "score": min(95, cmp_entry["score"]),
                "confidence": "high" if cmp_entry["score"] >= 55 else ("moderate" if cmp_entry["score"] >= 30 else "low"),
                "reasons": [f"Photo comparison: {cmp_entry['reason']}"],
                "matchedTraits": [],
            }

    merged_list = sorted(score_map.values(), key=lambda x: x["score"], reverse=True)[:12]
    matches: List[Dict[str, Any]] = []
    for m in merged_list:
        row = row_by_id[str(m["id"])]
        cat = str(row["category"]) if row["category"] in ALLOWED_CASE_CATEGORIES else "missing_person"
        is_person_cat = cat in {"missing_person", "missing_child", "missing_elderly"}
        age_digits = re.findall(r"\d+", str(row["approximate_age"] or ""))
        age_num = int(age_digits[0]) if age_digits else None
        is_minor = cat == "missing_child" or (is_person_cat and age_num is not None and age_num < 18)
        methods = _safe_json_list(row["contact_methods_json"])
        phone_ok = bool(normalize_phone_number(row["contact_phone"]).get("ok"))
        direct_contact_ok = bool(row["direct_contact_consent"]) and not row["contact_revoked_at"] and phone_ok and len(methods) > 0
        public_photo_ok = bool(row["photo_public_consent"]) and (_resolve_stored_photo_file(row["photo_path"]) is not None)

        # Public privacy rule: never expose raw phones, reporter emails, or protected minor names
        matches.append({
            "id": str(row["id"]),
            "caseReference": str(row["case_reference"]),
            "category": cat,
            "reportType": "found" if row["report_type"] == "found" else "missing",
            "categoryDetails": _sanitize_public_category_details(_safe_json_obj(row["category_details_json"])),
            "personLabel": (
                "Protected minor case (details minimized)"
                if is_minor
                else (row["person_name"] or ("Unconfirmed subject" if is_person_cat else "Unlabeled item / vehicle"))
            ),
            "approximateAge": row["approximate_age"] or "Unknown",
            "generalArea": row["last_known_location_text"] or "General area unreported",
            "status": str(row["status"]),
            "updatedAt": str(row["updated_at"]),
            "isProtectedMinor": is_minor,
            "directContactAvailable": direct_contact_ok,
            "availableContactMethodLabels": methods if direct_contact_ok else [],
            "hasPhoto": public_photo_ok,
            "photoUrl": f"/api/v1/public/cases/{quote(str(row['case_reference']))}/photo" if public_photo_ok else None,
            "score": m["score"],
            "confidence": m["confidence"],
            "reasons": m["reasons"],
            "matchedTraits": m["matchedTraits"],
        })

    return {
        "analysis": analysis,
        "matches": matches,
        "comparedPhotosCount": len(visual_comparisons),
        "totalActiveCasesScanned": len(rows),
        "searchedAt": utc_now(),
    }


# ── 2. Text-to-Speech (Gemini Neural TTS + fast chunked MP3 fallback) ───────

def split_speech_chunks(text: str, max_len: int = 175) -> List[str]:
    cleaned = re.sub(r"\s+", " ", text).strip()
    if len(cleaned) <= max_len:
        return [cleaned] if cleaned else []
    parts = re.split(r"(?<=[.!?؟۔,:;])\s+", cleaned)
    chunks: List[str] = []
    current = ""
    for part in parts:
        if not part:
            continue
        candidate = f"{current} {part}".strip() if current else part
        if len(candidate) <= max_len:
            current = candidate
        else:
            if current:
                chunks.append(current)
            if len(part) <= max_len:
                current = part
            else:
                words = part.split(" ")
                current = ""
                for w in words:
                    cand_w = f"{current} {w}".strip() if current else w
                    if len(cand_w) <= max_len:
                        current = cand_w
                    else:
                        if current:
                            chunks.append(current)
                        current = w[:max_len]
    if current:
        chunks.append(current)
    return chunks[:5]


def _remember_tts(key: str, entry: Dict[str, str]) -> Dict[str, str]:
    if len(_tts_cache) >= _TTS_CACHE_MAX:
        first_key = next(iter(_tts_cache))
        _tts_cache.pop(first_key, None)
    _tts_cache[key] = entry
    return entry


def synthesize_speech_tts(
    *,
    text: str,
    lang: str = "ur",
    fast: bool = False,
    ai_client: Optional[Any] = None,
    http_get: Optional[Callable[..., Any]] = None,
) -> Dict[str, Any]:
    global _tts_neural_cooldown_until
    mode_tag = "fast" if fast else "neural"
    cache_key = f"{lang}:{mode_tag}:{text}"
    fallback_key = f"{lang}:fast:{text}"

    cached = (
        _tts_cache.get(cache_key)
        or (_tts_cache.get(f"{lang}:neural:{text}") if fast else None)
        or _tts_cache.get(fallback_key)
    )
    if cached and (fast or cached["model"] == "gemini-3.8-flash-lite-tts" or time.monotonic() < _tts_neural_cooldown_until):
        return {"ok": True, "data": cached}

    client = ai_client if ai_client is not None else _default_audio_genai_client()
    # Step 1: Try Gemini Neural TTS when configured and not in cooldown
    if not fast and client is not None and time.monotonic() >= _tts_neural_cooldown_until:
        try:
            style = (
                "Warm, clear, concise Pakistani Urdu helper voice at a brisk natural pace"
                if lang == "ur"
                else "Clear, calm, empathetic Pakistani English assistant voice at a brisk natural pace"
            )
            interaction = client.interactions.create(
                model="gemini-3.8-flash-lite-tts",
                input=[
                    {
                        "type": "text",
                        "text": text,
                        "annotations": [{"type": "speech_metadata", "style": style}],
                    }
                ],
                response_format={"type": "audio"},
                generation_config={
                    "speech_config": [{"language": "ur-PK" if lang == "ur" else "en-US", "voice": "Kore"}]
                },
                store=False,
                timeout=3.0,
            )
            audio = getattr(interaction, "output_audio", None)
            audio_data = getattr(audio, "data", None) if audio is not None else None
            if audio_data:
                return {
                    "ok": True,
                    "data": _remember_tts(
                        cache_key,
                        {
                            "audioBase64": str(audio_data),
                            "mimeType": "audio/wav",
                            "model": "gemini-3.8-flash-lite-tts",
                        },
                    ),
                }
        except Exception as exc:
            msg = str(exc)
            if is_billing_or_permission_error(msg) or re.search(r"429|rate limit|quota|timeout", msg, re.I):
                _tts_neural_cooldown_until = time.monotonic() + _COOLDOWN_SECONDS

    # Step 2: Fast chunked MP3 TTS fallback (uses standard translate_tts endpoint)
    getter = http_get or httpx.get
    try:
        chunks = split_speech_chunks(text, 175)
        raw_parts: List[bytes] = []
        for chunk in chunks:
            url = f"https://translate.googleapis.com/translate_tts?ie=UTF-8&client=tw-ob&tl={lang}&q={quote(chunk)}"
            resp = getter(url, headers={"User-Agent": "Mozilla/5.0"}, timeout=3.5)
            if resp.status_code != 200:
                raise RuntimeError(f"Backup TTS returned HTTP {resp.status_code}")
            if resp.content:
                raw_parts.append(resp.content)
        if not raw_parts:
            raise RuntimeError("Backup TTS returned empty audio.")
        mp3_b64 = base64.b64encode(b"".join(raw_parts)).decode("ascii")
        return {
            "ok": True,
            "data": _remember_tts(
                fallback_key,
                {"audioBase64": mp3_b64, "mimeType": "audio/mpeg", "model": "khoj-tts-standard"},
            ),
        }
    except Exception as exc:
        return {
            "ok": False,
            "status_code": 502,
            "code": "TTS_FAILED",
            "message": f"Unable to synthesize speech right now ({exc.__class__.__name__}).",
        }


# ── 3. Speech Transcription (gemini-3.5-transcribe with explicit billing gate) ─

def transcribe_audio(
    *,
    audio_base64: str,
    mime_type: str = "audio/webm",
    lang: str = "ur",
    ai_client: Optional[Any] = None,
) -> Dict[str, Any]:
    global _transcribe_cooldown_until
    client = ai_client if ai_client is not None else _default_audio_genai_client()
    if client is None:
        return {
            "ok": False,
            "status_code": 503,
            "code": "TRANSCRIBE_UNAVAILABLE",
            "message": "Server-side audio transcription is not configured.",
        }
    if time.monotonic() < _transcribe_cooldown_until:
        return {
            "ok": False,
            "status_code": 503,
            "code": "TRANSCRIBE_BILLING_REQUIRED",
            "message": "Server-side HD transcription requires a billing-enabled Gemini API key.",
        }

    clean_b64 = DATA_URI_AUDIO_RE.sub("", audio_base64.strip())
    clean_mime = mime_type.split(";")[0].strip() or "audio/webm"
    prompt = (
        "Transcribe this spoken audio accurately. Return ONLY the transcript text with no quotes or explanation. "
        "If spoken in Urdu, Hindi, or Roman Urdu, write clearly in Urdu script. Keep natural English words as spoken."
        if lang == "ur"
        else "Transcribe this spoken audio accurately. Return ONLY the transcript text with no quotes or explanation."
    )
    try:
        interaction = client.interactions.create(
            model="gemini-3.5-transcribe",
            input=[
                {"type": "audio", "data": clean_b64, "mime_type": clean_mime},
                {"type": "text", "text": prompt},
            ],
            store=False,
            timeout=20.0,
        )
        transcript = _extract_interaction_text(interaction)
        return {"ok": True, "data": {"transcript": transcript, "model": "gemini-3.5-transcribe"}}
    except Exception as exc:
        msg = str(exc)
        if is_billing_or_permission_error(msg) or re.search(r"429|quota|resource_exhausted", msg, re.I):
            _transcribe_cooldown_until = time.monotonic() + _COOLDOWN_SECONDS
            return {
                "ok": False,
                "status_code": 503,
                "code": "TRANSCRIBE_BILLING_REQUIRED",
                "message": "Server-side audio transcription requires a billing-enabled Gemini API key.",
            }
        return {
            "ok": False,
            "status_code": 502,
            "code": "TRANSCRIBE_FAILED",
            "message": f"Unable to transcribe audio recording ({exc.__class__.__name__}).",
        }


# ── 4. Voice Chat (concise bilingual spoken assistant) ──────────────────────

def run_voice_chat(
    *,
    message: str,
    lang: str = "en",
    history: Optional[List[Dict[str, str]]] = None,
    ai_client: Optional[Any] = None,
) -> Dict[str, Any]:
    global _voice_chat_cooldown_until
    client = ai_client if ai_client is not None else _default_genai_client()
    if client is None:
        return {
            "ok": False,
            "status_code": 503,
            "code": "CHAT_UNAVAILABLE",
            "message": "Voice chat AI is not configured.",
        }
    if time.monotonic() < _voice_chat_cooldown_until:
        return {
            "ok": False,
            "status_code": 503,
            "code": "CHAT_BILLING_REQUIRED",
            "message": "Voice chat AI requires a billing-enabled Gemini API key.",
        }

    recent = (history or [])[-8:]
    history_text = "\n".join(
        f"{'User' if m.get('role') == 'user' else 'KHOJ'}: {str(m.get('text', '')).strip()}"
        for m in recent
    )
    system_instruction = (
        "You are the KHOJ Voice Assistant, a calm, helpful bilingual missing-person coordination assistant for Pakistan. "
        "Always reply in the exact language/script style of the user's latest message (English, Urdu script, or Roman Urdu). "
        "Keep replies very concise, natural, and spoken-friendly: 1 to 2 short sentences maximum, no markdown bullets, no emojis. "
        "Guide users to KHOJ features when relevant (report form, spotted someone, status lookup, directory, helplines). "
        "For urgent danger, mention official numbers: Police 15, Rescue 1122, Edhi 115, Chhipa 1020, Zainab Alert 1099, Child Welfare 1121. "
        "Never invent private case data, case counts, or claim to dispatch authorities automatically."
    )
    prompt = (
        f"Conversation so far:\n{history_text}\nUser: {message}\nKHOJ:"
        if history_text
        else f"Preferred language: {'Urdu' if lang == 'ur' else 'English'}\nUser: {message}\nKHOJ:"
    )
    try:
        interaction = client.interactions.create(
            model="gemini-helium",
            system_instruction=system_instruction,
            input=prompt,
            store=False,
            generation_config={"thinking_level": "minimal"},
            timeout=6.5,
        )
        raw_reply = _extract_interaction_text(interaction)
        reply_text = re.sub(r"\s+", " ", re.sub(r"[*_`#]+", "", raw_reply)).strip()
        if not reply_text:
            return {"ok": False, "status_code": 502, "code": "CHAT_EMPTY", "message": "No reply generated."}
        return {"ok": True, "data": {"reply": reply_text, "model": "gemini-helium"}}
    except Exception as exc:
        if is_billing_or_permission_error(str(exc)):
            _voice_chat_cooldown_until = time.monotonic() + _COOLDOWN_SECONDS
            return {
                "ok": False,
                "status_code": 503,
                "code": "CHAT_BILLING_REQUIRED",
                "message": "Voice chat AI requires a billing-enabled Gemini API key.",
            }
        return {
            "ok": False,
            "status_code": 502,
            "code": "CHAT_FAILED",
            "message": f"Unable to generate voice reply right now ({exc.__class__.__name__}).",
        }


# ── 5. Social Alert Generation (privacy-safe city-targeted alert kit) ───────

def generate_social_alert(
    *,
    case_reference: str,
    display_name: Optional[str] = None,
    protect_minor: bool = False,
    approximate_age: Optional[str] = None,
    city: Optional[str] = None,
    location_text: Optional[str] = None,
    last_seen_date: Optional[str] = None,
    description: Optional[str] = None,
    platform: str = "instagram_post",
    lang: str = "both",
    ai_client: Optional[Any] = None,
) -> Dict[str, Any]:
    detected_city, city_ur = _detect_pakistan_city(city, location_text)
    city_tag = re.sub(r"[^a-zA-Z0-9]", "", detected_city) or "Pakistan"
    area_clean = _strip_private_phones((location_text or detected_city).strip())[:140]
    desc_clean = _strip_private_phones((description or "").strip())[:260]
    safe_subject = (
        "Missing Minor (Identity Protected)"
        if protect_minor
        else _strip_private_phones((display_name or "Missing Person").strip())[:80]
    )

    base_hashtags = [
        f"#MissingIn{city_tag}",
        f"#{city_tag}Alert",
        f"#{city_tag}",
        "#MissingPersonPakistan",
        "#FindThemPakistan",
        "#KHOJAlert",
        "#PakistanRescue",
        "#ShareToHelp",
        *(["#ZainabAlert1099", "#ProtectOurChildren"] if protect_minor else []),
    ]
    suggested_tags = [
        f"@{city_tag.lower()}updates",
        "@edhi_foundation",
        "@rescue1122official",
        *(["@zainabalertpakistan"] if protect_minor else []),
        "@khoj.pakistan",
    ]

    date_line = f"\nLast seen date: {last_seen_date}" if last_seen_date else ""
    desc_line = f"\nDetails: {desc_clean}" if desc_clean else ""
    if platform == "instagram_story":
        en_caption = (
            f"URGENT {detected_city.upper()} ALERT — PLEASE REPOST\n"
            f"{safe_subject} (Age: {approximate_age or 'Unknown'})\n"
            f"Last seen: {area_clean}\nRef: {case_reference}\n"
            "Police 15 · Rescue 1122 · Edhi 115 · Zainab Alert 1099"
        )
        ur_caption = (
            f"{city_ur} الرٹ — برائے مہربانی شیئر کریں\n"
            f"{safe_subject} (عمر: {approximate_age or 'نامعلوم'})\n"
            f"آخری مقام: {area_clean}\nریفرنس: {case_reference}\n"
            "پولیس 15 · ریسکیو 1122 · ایدھی 115 · زینب الرٹ 1099"
        )
    else:
        en_caption = (
            f"URGENT {detected_city.upper()} MISSING PERSON ALERT\n\n"
            f"Please help locate {safe_subject} (Approx. age: {approximate_age or 'Unknown'}).{date_line}\n"
            f"Last seen area: {area_clean}{desc_line}\nCase Ref: {case_reference}\n\n"
            "Privacy & Safety: Do not share personal phone numbers publicly. Report verified sightings via KHOJ or official helplines:\n"
            "Police: 15 | Rescue: 1122 | Edhi: 115 | Chhipa: 1020 | Zainab Alert: 1099"
        )
        ur_caption = (
            f"ہنگامی گمشدہ فرد الرٹ — {city_ur}\n\n"
            f"برائے مہربانی {safe_subject} (تقریباً عمر: {approximate_age or 'نامعلوم'}) کی تلاش میں مدد کریں۔\n"
            f"آخری مقام: {area_clean}{desc_line}\nکیس ریفرنس: {case_reference}\n\n"
            "ذاتی فون نمبر کمنٹس میں شیئر نہ کریں۔ مصدقہ اطلاع سرکاری ہیلپ لائن پر دیں:\n"
            "پولیس 15 | ریسکیو 1122 | ایدھی 115 | زینب الرٹ 1099"
        )

    fallback_caption = (
        ur_caption if lang == "ur" else (en_caption if lang == "en" else f"{en_caption}\n\n{ur_caption}")
    )
    safety_note = "Review carefully before publishing. Auto-posting to Instagram requires an authorized Meta Business connection."

    client = ai_client if ai_client is not None else _default_genai_client()
    if client is not None:
        try:
            prompt = (
                f"Create a concise, urgent, compassionate, privacy-safe social media alert caption for {platform.replace('_', ' ')} "
                f"targeting {detected_city} ({city_ur}), Pakistan.\n"
                f"Language: {'Urdu script' if lang == 'ur' else ('English' if lang == 'en' else 'Bilingual English + short Urdu summary')}.\n"
                f"Rules: NEVER include personal phone numbers, emails, or blame. Under 160 words. Emphasize official helplines (15, 1122, 115, 1099) and Case Ref {case_reference}.\n"
                f"Details: subject={safe_subject}, age={approximate_age or 'Unknown'}, area={area_clean}, date={last_seen_date or 'Unconfirmed'}, summary={desc_clean or 'Help locate safely.'}\n"
                'Return ONLY valid JSON: {"caption":"...","hashtags":["#..."],"suggestedTags":["@..."]}'
            )
            interaction = client.interactions.create(
                model="gemini-helium",
                input=prompt,
                store=False,
                generation_config={"thinking_level": "minimal"},
                timeout=7.0,
            )
            raw = _extract_interaction_text(interaction)
            match = re.search(r"\{[\s\S]*\}", raw)
            if match:
                parsed = json.loads(match.group(0))
                caption = str(parsed.get("caption") or "").strip()
                if len(caption) > 15:
                    ai_tags = parsed.get("hashtags")
                    ai_handles = parsed.get("suggestedTags")
                    return {
                        "usedAi": True,
                        "model": "gemini-helium",
                        "city": detected_city,
                        "cityUr": city_ur,
                        "platform": platform,
                        "caption": _strip_private_phones(caption),
                        "hashtags": (
                            [str(h) if str(h).startswith("#") else f"#{h}" for h in ai_tags[:12]]
                            if isinstance(ai_tags, list) and ai_tags
                            else base_hashtags
                        ),
                        "suggestedTags": (
                            [str(h) if str(h).startswith("@") else f"@{h}" for h in ai_handles[:6]]
                            if isinstance(ai_handles, list) and ai_handles
                            else suggested_tags
                        ),
                        "safetyNote": safety_note,
                    }
        except Exception:
            pass

    return {
        "usedAi": False,
        "city": detected_city,
        "cityUr": city_ur,
        "platform": platform,
        "caption": fallback_caption,
        "hashtags": base_hashtags,
        "suggestedTags": suggested_tags,
        "safetyNote": safety_note,
    }
