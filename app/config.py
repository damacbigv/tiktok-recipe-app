"""Local configuration persistence with restrictive file permissions."""

from __future__ import annotations

import json
import os
import stat
from pathlib import Path
from typing import Literal

from dotenv import load_dotenv
from pydantic import BaseModel, Field

load_dotenv()

PROJECT_ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = PROJECT_ROOT / "data"
CONFIG_PATH = DATA_DIR / "config.json"
COOKIES_PATH = DATA_DIR / "tiktok_cookies.txt"
RECIPES_DIR = DATA_DIR / "recipes"

ALLOWED_BROWSERS = ("none", "chrome", "safari", "firefox", "edge", "brave", "opera")
DEFAULT_TRANSCRIPT_PROMPT = (
    "Provide a verbatim transcript of this video with timestamps. Do not summarize or paraphrase."
)
DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite"

CookieMode = Literal["none", "browser", "cookies_file"]
TranscriptionProvider = Literal["gemini", "whisper_local"]
RecipeProvider = Literal["gemini", "openai", "ollama", "basic_local"]
ALLOWED_WHISPER_MODELS = ("tiny", "base", "small", "medium")
DEFAULT_OPENAI_MODEL = "gpt-4o-mini"


class AppConfig(BaseModel):
    gemini_api_key: str = ""
    gemini_model: str = DEFAULT_GEMINI_MODEL
    openai_api_key: str = ""
    openai_model: str = DEFAULT_OPENAI_MODEL
    transcript_prompt: str = DEFAULT_TRANSCRIPT_PROMPT
    transcription_provider: TranscriptionProvider = "gemini"
    recipe_provider: RecipeProvider = "gemini"
    local_whisper_model: str = "base"
    ollama_base_url: str = "http://127.0.0.1:11434"
    ollama_model: str = "llama3.2"
    tiktok_cookie_mode: CookieMode = "none"
    tiktok_browser: str = "chrome"
    tiktok_cookies_file_path: str = ""
    tiktok_username: str = ""
    has_uploaded_cookies: bool = False
    auto_transcribe: bool = True
    save_audio_copy: bool = False
    include_caption_context: bool = False


class PublicSettings(BaseModel):
    has_gemini_api_key: bool
    gemini_api_key_source: str  # "settings", "env", or "none"
    gemini_api_key_preview: str
    gemini_model: str
    has_openai_api_key: bool
    openai_api_key_source: str  # "settings", "env", or "none"
    openai_api_key_preview: str
    openai_model: str
    transcript_prompt: str
    transcription_provider: TranscriptionProvider
    recipe_provider: RecipeProvider
    local_whisper_model: str
    ollama_base_url: str
    ollama_model: str
    tiktok_cookie_mode: CookieMode
    tiktok_browser: str
    tiktok_cookies_file_path: str
    tiktok_username: str
    has_uploaded_cookies: bool
    auto_transcribe: bool
    save_audio_copy: bool
    include_caption_context: bool
    yt_dlp_available: bool
    ffmpeg_available: bool
    data_dir: str


class SettingsUpdate(BaseModel):
    gemini_api_key: str | None = None
    clear_gemini_api_key: bool = False
    gemini_model: str | None = Field(default=None, min_length=1, max_length=100)
    openai_api_key: str | None = None
    clear_openai_api_key: bool = False
    openai_model: str | None = Field(default=None, min_length=1, max_length=100)
    transcript_prompt: str | None = Field(default=None, min_length=1, max_length=2000)
    transcription_provider: TranscriptionProvider | None = None
    recipe_provider: RecipeProvider | None = None
    local_whisper_model: str | None = None
    ollama_base_url: str | None = Field(default=None, max_length=300)
    ollama_model: str | None = Field(default=None, max_length=120)
    tiktok_cookie_mode: CookieMode | None = None
    tiktok_browser: str | None = None
    tiktok_cookies_file_path: str | None = Field(default=None, max_length=1024)
    tiktok_username: str | None = Field(default=None, max_length=120)
    tiktok_cookies_content: str | None = Field(default=None, max_length=500_000)
    clear_uploaded_cookies: bool = False
    auto_transcribe: bool | None = None
    save_audio_copy: bool | None = None
    include_caption_context: bool | None = None


def ensure_dirs() -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    RECIPES_DIR.mkdir(parents=True, exist_ok=True)


def _write_private_text(path: Path, text: str) -> None:
    ensure_dirs()
    tmp_path = path.with_suffix(path.suffix + ".tmp")
    fd = os.open(str(tmp_path), os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            fh.write(text)
    except Exception:
        if tmp_path.exists():
            tmp_path.unlink(missing_ok=True)
        raise
    os.replace(tmp_path, path)
    os.chmod(path, stat.S_IRUSR | stat.S_IWUSR)


def load_config() -> AppConfig:
    ensure_dirs()
    if not CONFIG_PATH.exists():
        cfg = AppConfig(
            gemini_model=os.getenv("GEMINI_MODEL", DEFAULT_GEMINI_MODEL).strip()
            or DEFAULT_GEMINI_MODEL
        )
        cfg.has_uploaded_cookies = COOKIES_PATH.exists() and COOKIES_PATH.stat().st_size > 0
        return cfg
    try:
        raw = json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
        cfg = AppConfig.model_validate(raw)
    except Exception:
        cfg = AppConfig()
    cfg.has_uploaded_cookies = COOKIES_PATH.exists() and COOKIES_PATH.stat().st_size > 0
    return cfg


def save_config(cfg: AppConfig) -> None:
    cfg.has_uploaded_cookies = COOKIES_PATH.exists() and COOKIES_PATH.stat().st_size > 0
    _write_private_text(CONFIG_PATH, cfg.model_dump_json(indent=2))


def save_uploaded_cookies(content: str) -> None:
    cleaned = content.strip()
    if not cleaned:
        raise ValueError("Cookie content cannot be empty.")
    _write_private_text(COOKIES_PATH, cleaned + "\n")


def clear_uploaded_cookies() -> None:
    if COOKIES_PATH.exists():
        COOKIES_PATH.unlink(missing_ok=True)


def get_effective_gemini_key(cfg: AppConfig | None = None) -> tuple[str, str]:
    """Return (api_key, source) where source is 'settings', 'env', or 'none'."""
    current = cfg or load_config()
    if current.gemini_api_key.strip():
        return current.gemini_api_key.strip(), "settings"
    env_key = os.getenv("GEMINI_API_KEY", "").strip() or os.getenv("GOOGLE_API_KEY", "").strip()
    if env_key:
        return env_key, "env"
    return "", "none"


def get_effective_openai_key(cfg: AppConfig | None = None) -> tuple[str, str]:
    """Return (api_key, source) where source is 'settings', 'env', or 'none'."""
    current = cfg or load_config()
    if current.openai_api_key.strip():
        return current.openai_api_key.strip(), "settings"
    env_key = os.getenv("OPENAI_API_KEY", "").strip()
    if env_key:
        return env_key, "env"
    return "", "none"


def mask_key(key: str) -> str:
    if not key:
        return ""
    if len(key) <= 6:
        return "•" * len(key)
    return f"{'•' * 8}{key[-4:]}"


def get_effective_cookies_file(cfg: AppConfig) -> Path | None:
    if cfg.tiktok_cookie_mode != "cookies_file":
        return None
    if cfg.tiktok_cookies_file_path.strip():
        candidate = Path(cfg.tiktok_cookies_file_path.strip()).expanduser()
        if candidate.is_file():
            return candidate
    if COOKIES_PATH.is_file() and COOKIES_PATH.stat().st_size > 0:
        return COOKIES_PATH
    return None


def update_settings(payload: SettingsUpdate) -> AppConfig:
    cfg = load_config()

    if payload.clear_gemini_api_key:
        cfg.gemini_api_key = ""
    elif payload.gemini_api_key is not None and payload.gemini_api_key.strip():
        cfg.gemini_api_key = payload.gemini_api_key.strip()

    if payload.gemini_model is not None:
        cfg.gemini_model = payload.gemini_model.strip() or DEFAULT_GEMINI_MODEL

    if payload.clear_openai_api_key:
        cfg.openai_api_key = ""
    elif payload.openai_api_key is not None and payload.openai_api_key.strip():
        cfg.openai_api_key = payload.openai_api_key.strip()

    if payload.openai_model is not None:
        cfg.openai_model = payload.openai_model.strip() or DEFAULT_OPENAI_MODEL

    if payload.transcript_prompt is not None:
        cfg.transcript_prompt = payload.transcript_prompt.strip() or DEFAULT_TRANSCRIPT_PROMPT

    if payload.transcription_provider is not None:
        cfg.transcription_provider = payload.transcription_provider

    if payload.recipe_provider is not None:
        cfg.recipe_provider = payload.recipe_provider

    if payload.local_whisper_model is not None:
        wm = payload.local_whisper_model.strip().lower()
        if wm not in ALLOWED_WHISPER_MODELS:
            raise ValueError(f"Unsupported Whisper model: {wm}")
        cfg.local_whisper_model = wm

    if payload.ollama_base_url is not None:
        url = payload.ollama_base_url.strip().rstrip("/")
        if url and not url.startswith(("http://", "https://")):
            raise ValueError("Ollama URL must start with http:// or https://")
        cfg.ollama_base_url = url or "http://127.0.0.1:11434"

    if payload.ollama_model is not None:
        cfg.ollama_model = payload.ollama_model.strip() or "llama3.2"

    if payload.tiktok_cookie_mode is not None:
        cfg.tiktok_cookie_mode = payload.tiktok_cookie_mode

    if payload.tiktok_browser is not None:
        browser = payload.tiktok_browser.strip().lower()
        if browser not in ALLOWED_BROWSERS:
            raise ValueError(f"Unsupported browser: {browser}")
        cfg.tiktok_browser = browser

    if payload.tiktok_cookies_file_path is not None:
        cfg.tiktok_cookies_file_path = payload.tiktok_cookies_file_path.strip()

    if payload.tiktok_username is not None:
        cfg.tiktok_username = payload.tiktok_username.strip().lstrip("@")

    if payload.clear_uploaded_cookies:
        clear_uploaded_cookies()
    elif payload.tiktok_cookies_content is not None and payload.tiktok_cookies_content.strip():
        save_uploaded_cookies(payload.tiktok_cookies_content)
        if payload.tiktok_cookie_mode is None:
            cfg.tiktok_cookie_mode = "cookies_file"

    if payload.auto_transcribe is not None:
        cfg.auto_transcribe = payload.auto_transcribe

    if payload.save_audio_copy is not None:
        cfg.save_audio_copy = payload.save_audio_copy

    if payload.include_caption_context is not None:
        cfg.include_caption_context = payload.include_caption_context

    save_config(cfg)
    return cfg


def to_public_settings(cfg: AppConfig, yt_dlp_available: bool, ffmpeg_available: bool) -> PublicSettings:
    key, source = get_effective_gemini_key(cfg)
    oai_key, oai_source = get_effective_openai_key(cfg)
    return PublicSettings(
        has_gemini_api_key=bool(key),
        gemini_api_key_source=source,
        gemini_api_key_preview=mask_key(key),
        gemini_model=cfg.gemini_model,
        has_openai_api_key=bool(oai_key),
        openai_api_key_source=oai_source,
        openai_api_key_preview=mask_key(oai_key),
        openai_model=cfg.openai_model,
        transcript_prompt=cfg.transcript_prompt,
        transcription_provider=cfg.transcription_provider,
        recipe_provider=cfg.recipe_provider,
        local_whisper_model=cfg.local_whisper_model,
        ollama_base_url=cfg.ollama_base_url,
        ollama_model=cfg.ollama_model,
        tiktok_cookie_mode=cfg.tiktok_cookie_mode,
        tiktok_browser=cfg.tiktok_browser,
        tiktok_cookies_file_path=cfg.tiktok_cookies_file_path,
        tiktok_username=cfg.tiktok_username,
        has_uploaded_cookies=COOKIES_PATH.is_file() and COOKIES_PATH.stat().st_size > 0,
        auto_transcribe=cfg.auto_transcribe,
        save_audio_copy=cfg.save_audio_copy,
        include_caption_context=cfg.include_caption_context,
        yt_dlp_available=yt_dlp_available,
        ffmpeg_available=ffmpeg_available,
        data_dir=str(DATA_DIR),
    )
