# Yeh file KHOJ ke Python AI agents ki saari settings aur environment variables load karti hai
import os  # Operating system ke environment variables parhne ke liye module
import secrets  # Secure random session secret banane ke liye module
from dataclasses import dataclass, field  # Clean data structures banane ke liye decorators
from pathlib import Path  # Cross-platform file paths safely handle karne ke liye module
from typing import Optional, Set  # Type hints dene ke liye typing module

VALID_PROVIDERS: Set[str] = {"gemini", "deepseek"}  # Sirf ye do AI providers allow hain
SAFE_GEMINI_MODELS: Set[str] = {"gemini-helium", "gemini-3.5-flash-lite", "gemini-4-hydrogen"}  # Allowed Gemini models ki list
SAFE_DEEPSEEK_MODELS: Set[str] = {"deepseek-chat", "deepseek-reasoner"}  # Allowed DeepSeek models ki list


def _parse_bool(value: Optional[str], default: bool) -> bool:  # String env value ko boolean (True/False) mein badalta hai
    if value is None or value.strip() == "":  # Agar value khali ya missing ho
        return default  # To default value wapas bhej do
    return value.strip().lower() in {"1", "true", "yes", "on"}  # Sahi keywords par True return karo


def _parse_int(value: Optional[str], default: int, min_val: int, max_val: int) -> int:  # String ko safe integer range mein parse karta hai
    try:  # Ghalat number format ko catch karne ke liye try block
        parsed = int(round(float(value))) if value is not None else default  # Value ko integer mein convert karo
    except (ValueError, TypeError):  # Agar convert na ho sake
        return default  # To safe default wapas kar do
    return max(min_val, min(max_val, parsed))  # Number ko min aur max limit ke andar rakho


@dataclass(frozen=True)  # Immutable Gemini config class banai taake runtime par change na ho
class GeminiSettings:  # Gemini API ki settings rakhne wali class
    api_key: str  # Server-side GEMINI_API_KEY (kabhi client ko nahi bheji jati)
    model: str  # Default Gemini model ka naam


@dataclass(frozen=True)  # Immutable DeepSeek config class
class DeepSeekSettings:  # DeepSeek API ki settings rakhne wali class
    api_key: str  # Server-side DEEPSEEK_API_KEY
    base_url: str  # DeepSeek API ka base URL
    model: str  # Default DeepSeek model ka naam


@dataclass(frozen=True)  # Immutable AI settings class
class AISettings:  # Tamam AI orchestration settings ka container
    provider: str  # Active default provider (gemini ya deepseek)
    timeout_ms: int  # Har AI call ka timeout milliseconds mein
    max_retries: int  # Transient failures par maximum retry attempts
    fallback_enabled: bool  # Kya backup provider fallback on hai
    fallback_provider: Optional[str]  # Backup provider ka naam agar on ho
    fallback_model: str  # Backup provider ka model naam
    gemini: GeminiSettings  # Gemini ki specific settings
    deepseek: DeepSeekSettings  # DeepSeek ki specific settings


@dataclass(frozen=True)  # Immutable main agent config class
class AgentConfig:  # Pure agents package ki central configuration class
    environment: str  # Environment naam (development ya production)
    is_prod: bool  # Production mode flag
    database_path: Path  # SQLite database file ka path
    private_storage_dir: Path  # Private uploaded attachments ka folder path
    session_secret: str  # Session security secret key
    ai: AISettings = field(default_factory=lambda: load_ai_settings())  # AI settings object


def load_ai_settings() -> AISettings:  # Environment se AI settings parh kar object banata hai
    raw_provider = os.environ.get("AI_PROVIDER", "gemini").strip().lower()  # AI_PROVIDER env variable parho
    provider = raw_provider if raw_provider in VALID_PROVIDERS else "gemini"  # Ghalat value ho to gemini fallback use karo
    raw_gemini_key = os.environ.get("GEMINI_API_KEY", "").strip()  # Gemini API key env se lo
    gemini_key = "" if raw_gemini_key == "MY_GEMINI_API_KEY" else raw_gemini_key  # Placeholder key ko khali treat karo
    deepseek_key = os.environ.get("DEEPSEEK_API_KEY", "").strip()  # DeepSeek API key env se lo
    fallback_enabled = _parse_bool(os.environ.get("AI_FALLBACK_ENABLED"), False)  # Fallback flag parho (default off)
    raw_fallback = os.environ.get("AI_FALLBACK_PROVIDER", "").strip().lower()  # Fallback provider naam parho
    fallback_provider = raw_fallback if (fallback_enabled and raw_fallback in VALID_PROVIDERS) else None  # Valid fallback select karo
    return AISettings(  # Tayar shuda AISettings object return karo
        provider=provider,  # Primary provider set karo
        timeout_ms=_parse_int(os.environ.get("AI_TIMEOUT_MS"), 45000, 5000, 120000),  # Timeout 5s se 120s ke beech rakho
        max_retries=_parse_int(os.environ.get("AI_MAX_RETRIES"), 2, 0, 4),  # Retries 0 se 4 ke beech rakho
        fallback_enabled=fallback_enabled,  # Fallback boolean set karo
        fallback_provider=fallback_provider,  # Fallback provider set karo
        fallback_model=os.environ.get("AI_FALLBACK_MODEL", "").strip(),  # Fallback model naam set karo
        gemini=GeminiSettings(  # Gemini settings initialize karo
            api_key=gemini_key,  # Clean Gemini API key
            model=os.environ.get("GEMINI_MODEL", "gemini-helium").strip() or "gemini-helium",  # Gemini model naam
        ),  # GeminiSettings band
        deepseek=DeepSeekSettings(  # DeepSeek settings initialize karo
            api_key=deepseek_key,  # Clean DeepSeek API key
            base_url=(os.environ.get("DEEPSEEK_BASE_URL", "https://api.deepseek.com").strip() or "https://api.deepseek.com").rstrip("/"),  # Base URL bina trailing slash
            model=os.environ.get("DEEPSEEK_MODEL", "deepseek-chat").strip() or "deepseek-chat",  # DeepSeek model naam
        ),  # DeepSeekSettings band
    )  # AISettings return band


def load_config() -> AgentConfig:  # Complete AgentConfig object environment se build karta hai
    environment = (os.environ.get("ENVIRONMENT") or os.environ.get("NODE_ENV") or "development").strip().lower()  # Environment pata karo
    cwd = Path.cwd()  # Current working directory ka path lo
    db_raw = os.environ.get("DATABASE_PATH", "./data/khoj.sqlite").strip()  # Database file path env se lo
    storage_raw = os.environ.get("PRIVATE_STORAGE_DIR", "./storage/private").strip()  # Private upload folder env se lo
    secret = os.environ.get("SESSION_SECRET", "").strip() or secrets.token_hex(32)  # Secret na ho to random 32-byte key banao
    return AgentConfig(  # Config object wapas karo
        environment=environment,  # Environment string set karo
        is_prod=environment == "production",  # Production flag set karo
        database_path=(cwd / db_raw).resolve(),  # Absolute database path resolve karo
        private_storage_dir=(cwd / storage_raw).resolve(),  # Absolute private storage path resolve karo
        session_secret=secret,  # Session secret set karo
        ai=load_ai_settings(),  # Fresh AI settings attach karo
    )  # AgentConfig return band


def sanitize_model_choice(provider: str, requested: Optional[str]) -> Optional[str]:  # Sirf allowlist wale model names accept karta hai
    if not requested:  # Agar model override nahi diya gaya
        return None  # To None wapas kar do
    trimmed = requested.strip()  # Extra spaces hatao
    if provider == "gemini" and trimmed in SAFE_GEMINI_MODELS:  # Gemini allowlist check karo
        return trimmed  # Safe model naam return karo
    if provider == "deepseek" and trimmed in SAFE_DEEPSEEK_MODELS:  # DeepSeek allowlist check karo
        return trimmed  # Safe model naam return karo
    return None  # Unlisted model reject kar ke None bhejo


CONFIG = load_config()  # Module load hotay waqt global default CONFIG object bana lo
