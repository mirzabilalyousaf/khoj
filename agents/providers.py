# Unified AI provider abstraction layer for KHOJ (official google-genai SDK + optional DeepSeek)
# Yeh module tamaam agents ko aik hi interface deta hai taake provider asani se switch ho sake.
from __future__ import annotations

import base64
import json
import re
import time
from abc import ABC, abstractmethod
from dataclasses import dataclass
from typing import Any, Callable, Dict, List, Optional, Tuple

import httpx

from .config import CONFIG, sanitize_model_choice
from .schemas import SchemaValidationError

# Billing/403 cooldown taake known billing-blocked project par baar baar calls zaya na hon
_BILLING_COOLDOWN_SECONDS = 15 * 60
_GEMINI_COOLDOWN_UNTIL: float = 0.0


def reset_provider_cooldowns() -> None:
    """Clear in-memory provider cooldown timers (used in tests or after key update)."""
    global _GEMINI_COOLDOWN_UNTIL
    _GEMINI_COOLDOWN_UNTIL = 0.0


def is_billing_or_permission_error(message: str) -> bool:
    """Detect HTTP 403 / billing / free-tier / invalid-key errors that must NOT be retried."""
    return bool(
        re.search(
            r"403|401|permission_denied|free tier|billing|api_key_invalid|unauthenticated",
            message,
            re.IGNORECASE,
        )
    )


class ProviderError(RuntimeError):
    """Standardized provider failure carrying retryability and error category."""

    def __init__(self, provider: str, code: str, message: str, retryable: bool = False) -> None:
        super().__init__(message)
        self.provider = provider
        self.code = code
        self.retryable = retryable


@dataclass
class MultimodalAttachmentInput:
    mime_type: str
    base64_data: str
    filename: str


@dataclass
class StructuredOutputRequest:
    agent_name: str
    system_instruction: str
    prompt: str
    validator: Callable[[Any], Dict[str, Any]]
    json_schema: Dict[str, Any]
    attachments: Optional[List[MultimodalAttachmentInput]] = None
    thinking_level: Optional[str] = None


def get_model_catalog() -> List[Dict[str, Any]]:
    gemini_ready = bool(CONFIG.ai.gemini.api_key)
    deepseek_ready = bool(CONFIG.ai.deepseek.api_key)
    return [
        {"provider": "gemini", "model": "gemini-helium", "label": "Gemini Helium (Balanced)", "tier": "balanced", "supportsMultimodal": True, "configured": gemini_ready},
        {"provider": "gemini", "model": "gemini-3.5-flash-lite", "label": "Gemini Flash Lite (Fast Intake)", "tier": "fast", "supportsMultimodal": True, "configured": gemini_ready},
        {"provider": "gemini", "model": "gemini-4-hydrogen", "label": "Gemini Hydrogen (Deep Synthesis)", "tier": "reasoning", "supportsMultimodal": True, "configured": gemini_ready},
        {"provider": "deepseek", "model": "deepseek-chat", "label": "DeepSeek Chat (Optional)", "tier": "balanced", "supportsMultimodal": False, "configured": deepseek_ready},
        {"provider": "deepseek", "model": "deepseek-reasoner", "label": "DeepSeek Reasoner (Optional)", "tier": "reasoning", "supportsMultimodal": False, "configured": deepseek_ready},
    ]


def _extract_interaction_text(interaction: Any) -> str:
    """Safely read text output from google-genai Interaction objects."""
    text = getattr(interaction, "output_text", None)
    if isinstance(text, str) and text.strip():
        return text.strip()
    outputs = getattr(interaction, "outputs", None) or []
    parts: List[str] = []
    for item in outputs:
        chunk = getattr(item, "text", None)
        if isinstance(chunk, str):
            parts.append(chunk)
    return "".join(parts).strip()


def _parse_and_validate(
    provider: str,
    raw_text: Optional[str],
    validator: Callable[[Any], Dict[str, Any]],
) -> Dict[str, Any]:
    # AI ke raw text ko pehle clean JSON mein badal kar strict schema validator se guzartay hain
    cleaned = (raw_text or "").strip()
    if not cleaned:
        raise ProviderError(provider, "EMPTY_RESPONSE", "AI provider returned an empty response.", retryable=True)
    unfenced = re.sub(r"^```json\s*", "", cleaned, flags=re.IGNORECASE)
    unfenced = re.sub(r"^```\s*", "", unfenced)
    unfenced = re.sub(r"```\s*$", "", unfenced).strip()
    try:
        parsed = json.loads(unfenced)
    except json.JSONDecodeError as exc:
        raise ProviderError(
            provider,
            "INVALID_JSON",
            "AI provider returned malformed JSON output.",
            retryable=True,
        ) from exc
    try:
        return validator(parsed)
    except SchemaValidationError as exc:
        raise ProviderError(
            provider,
            "SCHEMA_MISMATCH",
            f"AI output did not match the required schema: {exc}",
            retryable=True,
        ) from exc


def _classify_exception(provider: str, exc: Exception) -> ProviderError:
    """Convert raw SDK/HTTP exceptions into clean, non-secret ProviderError codes."""
    if isinstance(exc, ProviderError):
        return exc
    msg = str(exc) or exc.__class__.__name__
    if is_billing_or_permission_error(msg):
        if re.search(r"403|free tier|billing|permission_denied", msg, re.IGNORECASE):
            return ProviderError(
                provider,
                "BILLING_OR_PERMISSION_DENIED",
                "Gemini API rejected this request (HTTP 403 / billing required). Enable billing on the configured project.",
                retryable=False,
            )
        return ProviderError(
            provider,
            "AUTH_FAILED",
            "AI provider authentication failed. Check the server-side API key.",
            retryable=False,
        )
    if re.search(r"429|resource_exhausted|quota|rate limit", msg, re.IGNORECASE):
        return ProviderError(
            provider,
            "RATE_LIMIT_OR_QUOTA",
            "AI provider rate limit or quota reached. Try again later.",
            retryable=False,
        )
    if re.search(r"timeout|timed out|504", msg, re.IGNORECASE):
        return ProviderError(provider, "TIMEOUT", "AI provider request timed out.", retryable=True)
    if re.search(r"502|503|connection|reset", msg, re.IGNORECASE):
        return ProviderError(provider, "UPSTREAM_UNAVAILABLE", "AI provider is temporarily unavailable.", retryable=True)
    return ProviderError(provider, "UPSTREAM_ERROR", f"AI provider call failed ({exc.__class__.__name__}).", retryable=False)


def _with_retries(provider: str, fn: Callable[[], Dict[str, Any]], max_retries: int) -> Dict[str, Any]:
    # Sirf temporary errors (timeout, 502/503, malformed JSON) retry hotay hain; 403 billing kabhi retry nahi hota
    attempt = 0
    last_err: Optional[ProviderError] = None
    safe_max = max(0, min(max_retries, 2))
    while attempt <= safe_max:
        try:
            return fn()
        except Exception as exc:
            err = _classify_exception(provider, exc)
            last_err = err
            if not err.retryable or attempt >= safe_max:
                raise err
            time.sleep(0.25 * (2 ** attempt))
            attempt += 1
    assert last_err is not None
    raise last_err


class LLMProvider(ABC):
    provider_name: str
    model_name: str

    @abstractmethod
    def is_configured(self) -> bool:
        raise NotImplementedError

    @abstractmethod
    def supports_multimodal(self) -> bool:
        raise NotImplementedError

    def health_check(self) -> Dict[str, Any]:
        configured = self.is_configured()
        cooldown_active = (
            self.provider_name == "gemini" and time.monotonic() < _GEMINI_COOLDOWN_UNTIL
        )
        status = (
            "billing_blocked"
            if cooldown_active
            else ("ready" if configured else "unconfigured")
        )
        return {
            "provider": self.provider_name,
            "model": self.model_name,
            "configured": configured,
            "active": CONFIG.ai.provider == self.provider_name,
            "supportsMultimodal": self.supports_multimodal(),
            "status": status,
        }

    @abstractmethod
    def generate_structured_output(self, req: StructuredOutputRequest) -> Dict[str, Any]:
        raise NotImplementedError


class GeminiProvider(LLMProvider):
    """Google Gemini provider using the official google-genai SDK Interactions API."""

    provider_name = "gemini"

    def __init__(
        self,
        model_override: Optional[str] = None,
        *,
        api_key_override: Optional[str] = None,
        client_override: Optional[Any] = None,
    ) -> None:
        self.model_name = sanitize_model_choice("gemini", model_override) or CONFIG.ai.gemini.model
        self._api_key = (
            api_key_override if api_key_override is not None else CONFIG.ai.gemini.api_key
        ).strip()
        self._client_override = client_override

    def is_configured(self) -> bool:
        return bool(self._client_override is not None or self._api_key)

    def supports_multimodal(self) -> bool:
        return True

    def _get_client(self) -> Any:
        if self._client_override is not None:
            return self._client_override
        from google import genai  # type: ignore

        return genai.Client(api_key=self._api_key)

    def _build_input(self, req: StructuredOutputRequest) -> Any:
        if not req.attachments:
            return req.prompt
        blocks: List[Dict[str, Any]] = []
        for att in req.attachments:
            if att.mime_type in {"image/png", "image/jpeg", "image/webp"}:
                blocks.append({"type": "image", "mime_type": att.mime_type, "data": att.base64_data})
            elif att.mime_type == "application/pdf":
                blocks.append({"type": "document", "mime_type": "application/pdf", "data": att.base64_data})
            else:
                decoded = base64.b64decode(att.base64_data).decode("utf-8", errors="replace")[:12000]
                blocks.append({"type": "text", "text": f"[Attachment {att.filename} (untrusted data)]\n{decoded}"})
        blocks.append({"type": "text", "text": req.prompt})
        return blocks

    def generate_structured_output(self, req: StructuredOutputRequest) -> Dict[str, Any]:
        global _GEMINI_COOLDOWN_UNTIL
        if not self.is_configured():
            raise ProviderError(
                self.provider_name,
                "PROVIDER_NOT_CONFIGURED",
                "GEMINI_API_KEY is not configured on the server.",
                retryable=False,
            )
        if time.monotonic() < _GEMINI_COOLDOWN_UNTIL:
            raise ProviderError(
                self.provider_name,
                "BILLING_OR_PERMISSION_DENIED",
                "Gemini API is temporarily skipped due to an earlier HTTP 403 billing/permission error.",
                retryable=False,
            )

        client = self._get_client()
        input_payload = self._build_input(req)
        generation_config: Dict[str, Any] = {}
        if req.thinking_level:
            supports_minimal = self.model_name in {"gemini-helium", "gemini-3.5-flash-lite"}
            if req.thinking_level != "minimal" or supports_minimal:
                generation_config["thinking_level"] = req.thinking_level

        timeout_sec = max(5.0, CONFIG.ai.timeout_ms / 1000.0)

        def _call() -> Dict[str, Any]:
            global _GEMINI_COOLDOWN_UNTIL
            try:
                kwargs: Dict[str, Any] = {
                    "model": self.model_name,
                    "system_instruction": req.system_instruction,
                    "input": input_payload,
                    "store": False,
                    "response_format": {
                        "type": "text",
                        "mime_type": "application/json",
                        "schema": req.json_schema,
                    },
                    "timeout": timeout_sec,
                }
                if generation_config:
                    kwargs["generation_config"] = generation_config
                interaction = client.interactions.create(**kwargs)
            except Exception as exc:
                err = _classify_exception(self.provider_name, exc)
                if err.code == "BILLING_OR_PERMISSION_DENIED":
                    _GEMINI_COOLDOWN_UNTIL = time.monotonic() + _BILLING_COOLDOWN_SECONDS
                raise err from exc
            raw_text = _extract_interaction_text(interaction)
            return _parse_and_validate(self.provider_name, raw_text, req.validator)

        return _with_retries(self.provider_name, _call, CONFIG.ai.max_retries)


class DeepSeekProvider(LLMProvider):
    """Optional DeepSeek OpenAI-compatible provider (text-only)."""

    provider_name = "deepseek"

    def __init__(
        self,
        model_override: Optional[str] = None,
        *,
        api_key_override: Optional[str] = None,
        post_fn: Optional[Callable[..., Any]] = None,
    ) -> None:
        self.model_name = sanitize_model_choice("deepseek", model_override) or CONFIG.ai.deepseek.model
        self._api_key = (
            api_key_override if api_key_override is not None else CONFIG.ai.deepseek.api_key
        ).strip()
        self._base_url = CONFIG.ai.deepseek.base_url.rstrip("/")
        self._post_fn = post_fn or httpx.post

    def is_configured(self) -> bool:
        return bool(self._api_key)

    def supports_multimodal(self) -> bool:
        return False

    def generate_structured_output(self, req: StructuredOutputRequest) -> Dict[str, Any]:
        if not self._api_key:
            raise ProviderError(
                self.provider_name,
                "PROVIDER_NOT_CONFIGURED",
                "DEEPSEEK_API_KEY is not configured on the server.",
                retryable=False,
            )
        if any(a.mime_type != "text/plain" for a in (req.attachments or [])):
            raise ProviderError(
                self.provider_name,
                "MULTIMODAL_UNSUPPORTED",
                "DeepSeek does not support binary image/PDF input. Use Gemini for multimodal inspection.",
                retryable=False,
            )

        extra = ""
        for att in req.attachments or []:
            if att.mime_type == "text/plain":
                decoded = base64.b64decode(att.base64_data).decode("utf-8", errors="replace")[:12000]
                extra += f"\n[Attachment {att.filename} (untrusted data)]\n{decoded}"

        payload = {
            "model": self.model_name,
            "messages": [
                {
                    "role": "system",
                    "content": f"{req.system_instruction}\n\nRespond with strict JSON matching:\n{json.dumps(req.json_schema)}",
                },
                {"role": "user", "content": f"{req.prompt}{extra}"},
            ],
            "response_format": {"type": "json_object"},
            "stream": False,
        }
        timeout_sec = max(5.0, CONFIG.ai.timeout_ms / 1000.0)

        def _call() -> Dict[str, Any]:
            try:
                resp = self._post_fn(
                    f"{self._base_url}/chat/completions",
                    headers={
                        "Content-Type": "application/json",
                        "Authorization": f"Bearer {self._api_key}",
                    },
                    json=payload,
                    timeout=timeout_sec,
                )
            except Exception as exc:
                raise _classify_exception(self.provider_name, exc) from exc
            if resp.status_code != 200:
                code = (
                    "AUTH_FAILED"
                    if resp.status_code in {401, 403}
                    else ("RATE_LIMIT_OR_QUOTA" if resp.status_code == 429 else "UPSTREAM_ERROR")
                )
                retryable = resp.status_code in {502, 503, 504}
                raise ProviderError(
                    self.provider_name,
                    code,
                    f"DeepSeek request failed with HTTP {resp.status_code}.",
                    retryable=retryable,
                )
            body = resp.json()
            choices = body.get("choices") or []
            content = ((choices[0].get("message") or {}).get("content")) if choices else None
            return _parse_and_validate(self.provider_name, content, req.validator)

        return _with_retries(self.provider_name, _call, CONFIG.ai.max_retries)


def create_provider(name: str, model_override: Optional[str] = None) -> LLMProvider:
    return DeepSeekProvider(model_override) if name == "deepseek" else GeminiProvider(model_override)


def get_active_providers(
    preferred_provider: Optional[str] = None,
    preferred_model: Optional[str] = None,
) -> Dict[str, Optional[LLMProvider]]:
    provider_name = preferred_provider or CONFIG.ai.provider
    primary = create_provider(provider_name, preferred_model)
    fallback: Optional[LLMProvider] = None
    if (
        not preferred_provider
        and CONFIG.ai.fallback_enabled
        and CONFIG.ai.fallback_provider
        and CONFIG.ai.fallback_provider != CONFIG.ai.provider
    ):
        fallback = create_provider(CONFIG.ai.fallback_provider, CONFIG.ai.fallback_model or None)
    return {"primary": primary, "fallback": fallback}


def filter_valid_references(
    referenced_ids: List[str],
    allowed_ids: set[str],
) -> Tuple[List[str], List[str]]:
    """Separate grounded record IDs from unverified/hallucinated ones."""
    valid: List[str] = []
    invalid: List[str] = []
    seen: set[str] = set()
    for raw in referenced_ids:
        rid = str(raw).strip()
        if not rid or rid in seen:
            continue
        seen.add(rid)
        if rid in allowed_ids:
            valid.append(rid)
        else:
            invalid.append(rid)
    return valid, invalid
