"""Application configuration with strict network proxy separation."""

from __future__ import annotations

from functools import lru_cache
from pathlib import Path

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict

PROJECT_ROOT = Path(__file__).resolve().parents[3]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=(str(PROJECT_ROOT / ".env"), ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    # Server
    app_env: str = "development"
    app_host: str = "0.0.0.0"
    app_port: int = 8000
    cors_origins: str = "http://localhost:5173,http://127.0.0.1:5173"

    # Built-in lightweight single-user PIN lock (empty string disables auth)
    app_pin: str = ""
    app_secret_key: str = "doai-dev-secret-change-in-production"
    app_session_max_age_seconds: int = 60 * 60 * 24 * 30  # 30 days

    # Storage paths
    data_dir: str = "./data"

    # Strict network proxy routing (explicitly applied ONLY to external paid APIs)
    outbound_proxy_url: str = "http://127.0.0.1:7897"

    # NanoGPT (LLM + Spicy Video + Fast Prompt Enhancer)
    nanogpt_api_key: str = ""
    nanogpt_base_url: str = "https://nano-gpt.com/api/v1"
    nanogpt_default_model: str = "deepseek/deepseek-v3.2"
    nanogpt_fast_model: str = "deepseek/deepseek-v4.1-flash-uncensored"

    # Optional secondary LLM providers
    xai_api_key: str = ""
    xai_base_url: str = "https://api.x.ai/v1"
    openrouter_api_key: str = ""
    groq_api_key: str = ""

    # Runware Image Generation (M3)
    runware_api_key: str = ""
    runware_api_url: str = "https://api.runware.ai/v1"

    # Multi-Engine Voice Routing (audio.cpp local Vulkan | IndexTTS subprocess | Edge-TTS direct)
    tts_engine: str = Field(default="indextts", pattern="^(audiocpp|indextts|edge)$")
    audiocpp_base_url: str = "http://127.0.0.1:8080"
    audiocpp_model: str = "index-tts2.5"
    audiocpp_voice: str = "sample"
    audiocpp_voice_dir: str = "./audio-cpp/voice-library"
    indextts_dir: str = "~/workplace/index-tts"
    indextts_use_bf16: bool = True
    indextts_preload_on_startup: bool = False
    indextts_idle_unload_seconds: int = 600
    edge_tts_default_voice: str = "zh-CN-XiaoyiNeural"

    # Global editable adult/RP system prompt template (empty = built-in intimate starter template)
    global_rp_system_prompt: str = ""

    @property
    def resolved_data_dir(self) -> Path:
        raw = Path(self.data_dir)
        if not raw.is_absolute():
            raw = (PROJECT_ROOT / raw).resolve()
        return raw

    @property
    def db_dir(self) -> Path:
        return self.resolved_data_dir / "db"

    @property
    def db_path(self) -> Path:
        return self.db_dir / "workbench.sqlite3"

    @property
    def database_url(self) -> str:
        return f"sqlite+aiosqlite:///{self.db_path.as_posix()}"

    @property
    def media_dir(self) -> Path:
        return self.resolved_data_dir / "media"

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]

    @property
    def pin_enabled(self) -> bool:
        return bool(self.app_pin.strip())

    def ensure_directories(self) -> None:
        self.db_dir.mkdir(parents=True, exist_ok=True)
        for sub in ("avatars", "images", "videos", "audio", "voices"):
            (self.media_dir / sub).mkdir(parents=True, exist_ok=True)


@lru_cache
def get_settings() -> Settings:
    return Settings()
