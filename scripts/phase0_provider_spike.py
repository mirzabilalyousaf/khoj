"""Phase 0 isolated Gemini (google-genai SDK) & DeepSeek (httpx) compatibility spike.

Makes minimal live checks only when keys are configured. Never prints API keys.
Explicitly marks audio/TTS/transcription as untested.
"""

from __future__ import annotations

import json
import os
import time
from typing import Any, Dict

import httpx
from dotenv import load_dotenv

load_dotenv()

DEFAULT_GEMINI_MODEL = os.environ.get("GEMINI_MODEL", "gemini-helium").strip() or "gemini-helium"
DEFAULT_DEEPSEEK_MODEL = os.environ.get("DEEPSEEK_MODEL", "deepseek-chat").strip() or "deepseek-chat"
DEFAULT_DEEPSEEK_BASE_URL = (
    os.environ.get("DEEPSEEK_BASE_URL", "https://api.deepseek.com/v1").strip().rstrip("/")
)


def _extract_interaction_text(interaction: Any) -> str:
    text = getattr(interaction, "output_text", None)
    if isinstance(text, str) and text.strip():
        return text.strip()
    outputs = getattr(interaction, "outputs", None) or []
    parts = []
    for item in outputs:
        item_text = getattr(item, "text", None)
        if isinstance(item_text, str):
            parts.append(item_text)
    return "".join(parts).strip()


def check_gemini(api_key: str | None = None, model: str = DEFAULT_GEMINI_MODEL) -> Dict[str, Any]:
    key = (api_key if api_key is not None else os.environ.get("GEMINI_API_KEY", "")).strip()
    if not key:
        return {
            "provider": "gemini",
            "status": "NOT CONFIGURED — NOT TESTED",
            "configured": False,
            "model": model,
            "sdk_import_ok": False,
            "text_interaction_ok": False,
            "structured_json_thinking_ok": False,
            "audio_tts_transcription_tested": False,
        }

    result: Dict[str, Any] = {
        "provider": "gemini",
        "configured": True,
        "model": model,
        "sdk_import_ok": False,
        "sdk_version": None,
        "has_interactions_api": False,
        "text_interaction_ok": False,
        "text_latency_ms": None,
        "text_error": None,
        "structured_json_thinking_ok": False,
        "structured_latency_ms": None,
        "structured_output_sample": None,
        "structured_error": None,
        "audio_tts_transcription_tested": False,
    }

    try:
        from google import genai  # type: ignore

        result["sdk_import_ok"] = True
        result["sdk_version"] = getattr(genai, "__version__", "unknown")
        client = genai.Client(api_key=key)
        result["has_interactions_api"] = hasattr(client, "interactions") and hasattr(
            client.interactions, "create"
        )
    except Exception as exc:
        result["status"] = "SDK_IMPORT_OR_INIT_FAILED"
        result["text_error"] = f"{exc.__class__.__name__}: {exc}"
        return result

    if not result["has_interactions_api"]:
        result["status"] = "INTERACTIONS_API_UNAVAILABLE"
        return result

    # 1) Minimal plain text interaction check
    t0 = time.perf_counter()
    try:
        interaction = client.interactions.create(
            model=model,
            input="Reply with exactly: KHOJ_PHASE0_OK",
            store=False,
        )
        out_text = _extract_interaction_text(interaction)
        result["text_latency_ms"] = round((time.perf_counter() - t0) * 1000, 1)
        result["text_output"] = out_text[:120]
        result["text_interaction_ok"] = "KHOJ_PHASE0_OK" in out_text
    except Exception as exc:
        result["text_latency_ms"] = round((time.perf_counter() - t0) * 1000, 1)
        result["text_error"] = f"{exc.__class__.__name__}: {exc}"

    # 2) Structured JSON + thinking_level="low" check
    schema = {
        "type": "object",
        "properties": {
            "status": {"type": "string"},
            "phase": {"type": "integer"},
        },
        "required": ["status", "phase"],
        "additionalProperties": False,
    }
    t1 = time.perf_counter()
    try:
        structured = client.interactions.create(
            model=model,
            system_instruction="Return only valid JSON matching the requested schema.",
            input="Confirm Phase 0 spike is reachable with status='ok' and phase=0.",
            store=False,
            generation_config={"thinking_level": "low"},
            response_format={
                "type": "text",
                "mime_type": "application/json",
                "schema": schema,
            },
        )
        raw_json = _extract_interaction_text(structured)
        parsed = json.loads(raw_json)
        result["structured_latency_ms"] = round((time.perf_counter() - t1) * 1000, 1)
        result["structured_output_sample"] = parsed
        result["structured_json_thinking_ok"] = (
            isinstance(parsed, dict)
            and parsed.get("status") == "ok"
            and parsed.get("phase") == 0
        )
    except Exception as exc:
        result["structured_latency_ms"] = round((time.perf_counter() - t1) * 1000, 1)
        result["structured_error"] = f"{exc.__class__.__name__}: {exc}"

    if result["text_interaction_ok"] and result["structured_json_thinking_ok"]:
        result["status"] = "OK"
    elif result["text_interaction_ok"] or result["structured_json_thinking_ok"]:
        result["status"] = "PARTIAL"
    else:
        result["status"] = "FAILED"
    return result


def check_deepseek(
    api_key: str | None = None,
    model: str = DEFAULT_DEEPSEEK_MODEL,
    base_url: str = DEFAULT_DEEPSEEK_BASE_URL,
) -> Dict[str, Any]:
    key = (api_key if api_key is not None else os.environ.get("DEEPSEEK_API_KEY", "")).strip()
    if not key:
        return {
            "provider": "deepseek",
            "status": "NOT CONFIGURED — NOT TESTED",
            "configured": False,
            "model": model,
            "reachable": False,
        }

    t0 = time.perf_counter()
    try:
        resp = httpx.post(
            f"{base_url}/chat/completions",
            headers={
                "Authorization": f"Bearer {key}",
                "Content-Type": "application/json",
            },
            json={
                "model": model,
                "messages": [{"role": "user", "content": "Reply with exactly: KHOJ_PHASE0_OK"}],
                "max_tokens": 16,
                "stream": False,
            },
            timeout=15.0,
        )
        latency = round((time.perf_counter() - t0) * 1000, 1)
        if resp.status_code != 200:
            return {
                "provider": "deepseek",
                "status": "FAILED",
                "configured": True,
                "model": model,
                "http_status": resp.status_code,
                "latency_ms": latency,
                "reachable": False,
            }
        data = resp.json()
        content = (((data.get("choices") or [{}])[0].get("message") or {}).get("content") or "").strip()
        return {
            "provider": "deepseek",
            "status": "OK" if "KHOJ_PHASE0_OK" in content else "PARTIAL",
            "configured": True,
            "model": model,
            "http_status": resp.status_code,
            "latency_ms": latency,
            "output": content[:120],
            "reachable": True,
        }
    except Exception as exc:
        return {
            "provider": "deepseek",
            "status": "FAILED",
            "configured": True,
            "model": model,
            "latency_ms": round((time.perf_counter() - t0) * 1000, 1),
            "error": f"{exc.__class__.__name__}: {exc}",
            "reachable": False,
        }


if __name__ == "__main__":
    report = {
        "gemini": check_gemini(),
        "deepseek": check_deepseek(),
    }
    print(json.dumps(report, indent=2))
