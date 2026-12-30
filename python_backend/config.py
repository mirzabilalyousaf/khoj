# Centralized Python backend configuration matching server/config.ts semantics
from __future__ import annotations

import os
import re
import secrets
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Dict, List, Mapping, Optional, Set

from dotenv import load_dotenv

load_dotenv()

VALID_AI_PROVIDERS = {"gemini", "deepseek"}
PLACEHOLDER_GEMINI_KEYS = {"MY_GEMINI_API_KEY"}
DEFAULT_ALLOWED_UPLOAD_MIMES: frozenset[str] = frozenset(
    {
        "image/png",
        "image/jpeg",
        "image/webp",
        "application/pdf",
        "text/plain",
    }
)


def _parse_bool(value: Optional[str], fallback: bool) -> bool:
    if value is None or not value.strip():
        return fallback
    return value.strip().lower() in {"1", "true", "yes", "on"}


def _parse_int(value: Optional[str], fallback: int, min_val: int, max_val: int) -> int:
    if value is None or not value.strip():
        return fallback
    try:
        parsed = int(round(float(value)))
    except (TypeError, ValueError):
        return fallback
    return max(min_val, min(max_val, parsed))


_SAFE_MODEL_RE = re.compile(r"^[a-z0-9][a-z0-9._-]{2,63}$")


def _sanitize_model_name(raw: Optional[str], fallback: str) -> str:
    """Reject key-like tokens or invalid identifiers so secrets can never leak via /health."""
    val = (raw or "").strip()
    if not val:
        return fallback
    return val if _SAFE_MODEL_RE.match(val) else fallback


@dataclass(frozen=True)
class GeminiConfig:
    api_key: str
    model: str


@dataclass(frozen=True)
class DeepSeekConfig:
    api_key: str
    base_url: str
    model: str


@dataclass(frozen=True)
class AIConfig:
    provider: str
    timeout_ms: int
    max_retries: int
    fallback_enabled: bool
    fallback_provider: Optional[str]
    fallback_model: str
    gemini: GeminiConfig
    deepseek: DeepSeekConfig


@dataclass(frozen=True)
class BackendConfig:
    environment: str
    is_prod: bool
    port: int
    cors_origins: List[str]
    database_path: Path
    private_storage_dir: Path
    session_secret: str
    session_ttl_hours: int
    enable_demo_accounts: bool
    demo_account_password: str
    max_upload_bytes: int
    allowed_upload_mimes: Set[str]
    ai: AIConfig
    session_secret_ephemeral: bool = field(default=False)

    def safe_summary(self) -> Dict[str, Any]:
        """Return non-secret configuration summary suitable for diagnostics."""
        return {
            "environment": self.environment,
            "is_prod": self.is_prod,
            "port": self.port,
            "cors_origins": list(self.cors_origins),
            "session_ttl_hours": self.session_ttl_hours,
            "enable_demo_accounts": self.enable_demo_accounts,
            "max_upload_bytes": self.max_upload_bytes,
            "ai_provider": self.ai.provider,
            "ai_timeout_ms": self.ai.timeout_ms,
            "ai_max_retries": self.ai.max_retries,
            "ai_fallback_enabled": self.ai.fallback_enabled,
            "ai_fallback_provider": self.ai.fallback_provider,
            "gemini_configured": bool(self.ai.gemini.api_key),
            "gemini_model": self.ai.gemini.model,
            "deepseek_configured": bool(self.ai.deepseek.api_key),
            "deepseek_model": self.ai.deepseek.model,
            "session_secret_ephemeral": self.session_secret_ephemeral,
        }


def validate_config(cfg: BackendConfig) -> List[str]:
    """Validate critical configuration invariants without logging secret values."""
    errors: List[str] = []
    if cfg.ai.provider not in VALID_AI_PROVIDERS:
        errors.append(f"Unsupported AI_PROVIDER: {cfg.ai.provider!r}")
    if cfg.ai.fallback_enabled and cfg.ai.fallback_provider not in VALID_AI_PROVIDERS:
        errors.append("AI_FALLBACK_ENABLED is true but AI_FALLBACK_PROVIDER is invalid or unset.")
    if cfg.port < 1 or cfg.port > 65535:
        errors.append(f"Invalid port: {cfg.port}")
    if cfg.session_ttl_hours < 1 or cfg.session_ttl_hours > 720:
        errors.append(f"SESSION_TTL_HOURS out of allowed range (1..720): {cfg.session_ttl_hours}")
    if not cfg.cors_origins:
        errors.append("CORS_ORIGINS must include at least one allowed origin.")
    if cfg.is_prod and "*" in cfg.cors_origins:
        errors.append("Wildcard '*' CORS_ORIGINS is not permitted in production.")
    if cfg.is_prod and cfg.session_secret_ephemeral:
        errors.append("SESSION_SECRET must be explicitly configured in production.")
    return errors


def load_backend_config(
    env: Optional[Mapping[str, str]] = None,
    cwd: Optional[Path] = None,
    strict: bool = False,
) -> BackendConfig:
    source = env if env is not None else os.environ
    base_dir = (cwd or Path.cwd()).resolve()

    env_name = (
        source.get("ENVIRONMENT") or source.get("NODE_ENV") or "development"
    ).strip().lower()
    is_prod = env_name == "production"

    # Match Phase 0 container discovery: default standalone FastAPI dev port to 8010
    # because port 8000 is occupied by an existing container service and Node uses 3000.
    port_raw = source.get("PYTHON_PORT")
    port = _parse_int(port_raw, 8010, 1, 65535)

    origins_raw = source.get("CORS_ORIGINS", "http://localhost:3000,http://127.0.0.1:3000")
    cors_origins = [o.strip() for o in origins_raw.split(",") if o.strip()]

    raw_provider = (source.get("AI_PROVIDER") or "gemini").strip().lower()
    ai_provider = raw_provider if raw_provider in VALID_AI_PROVIDERS else "gemini"

    fallback_enabled = _parse_bool(source.get("AI_FALLBACK_ENABLED"), False)
    raw_fallback = (source.get("AI_FALLBACK_PROVIDER") or "").strip().lower()
    fallback_provider = (
        raw_fallback if fallback_enabled and raw_fallback in VALID_AI_PROVIDERS else None
    )

    raw_gemini_key = (source.get("GEMINI_API_KEY") or "").strip()
    gemini_key = raw_gemini_key if raw_gemini_key and raw_gemini_key not in PLACEHOLDER_GEMINI_KEYS else ""

    raw_session_secret = (source.get("SESSION_SECRET") or "").strip()
    ephemeral_secret = not bool(raw_session_secret)
    session_secret = raw_session_secret or secrets.token_hex(32)

    raw_db_path = (source.get("DATABASE_PATH") or "./data/khoj.sqlite").strip()
    database_path = (
        Path(":memory:") if raw_db_path == ":memory:" else (base_dir / raw_db_path).resolve()
    )

    raw_storage_dir = (source.get("PRIVATE_STORAGE_DIR") or "./storage/private").strip()
    private_storage_dir = (base_dir / raw_storage_dir).resolve()

    cfg = BackendConfig(
        environment=env_name,
        is_prod=is_prod,
        port=port,
        cors_origins=cors_origins,
        database_path=database_path,
        private_storage_dir=private_storage_dir,
        session_secret=session_secret,
        session_secret_ephemeral=ephemeral_secret,
        session_ttl_hours=_parse_int(source.get("SESSION_TTL_HOURS"), 24, 1, 720),
        enable_demo_accounts=_parse_bool(source.get("ENABLE_DEMO_ACCOUNTS"), False),
        demo_account_password=(source.get("DEMO_ACCOUNT_PASSWORD") or "").strip(),
        max_upload_bytes=_parse_int(source.get("MAX_UPLOAD_BYTES"), 5 * 1024 * 1024, 1024, 25 * 1024 * 1024),
        allowed_upload_mimes=set(DEFAULT_ALLOWED_UPLOAD_MIMES),
        ai=AIConfig(
            provider=ai_provider,
            timeout_ms=_parse_int(source.get("AI_TIMEOUT_MS"), 45000, 5000, 120000),
            max_retries=_parse_int(source.get("AI_MAX_RETRIES"), 2, 0, 4),
            fallback_enabled=fallback_enabled,
            fallback_provider=fallback_provider,
            fallback_model=_sanitize_model_name(source.get("AI_FALLBACK_MODEL"), ""),
            gemini=GeminiConfig(
                api_key=gemini_key,
                model=_sanitize_model_name(source.get("GEMINI_MODEL"), "gemini-helium"),
            ),
            deepseek=DeepSeekConfig(
                api_key=(source.get("DEEPSEEK_API_KEY") or "").strip(),
                base_url=((source.get("DEEPSEEK_BASE_URL") or "https://api.deepseek.com").strip().rstrip("/")),
                model=_sanitize_model_name(source.get("DEEPSEEK_MODEL"), "deepseek-chat"),
            ),
        ),
    )

    if strict:
        errs = validate_config(cfg)
        if errs:
            raise ValueError("Invalid configuration: " + "; ".join(errs))
    return cfg


CONFIG = load_backend_config()
