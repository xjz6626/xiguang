"""Voice profiles, Civitai resource presets, and runtime app settings."""

from __future__ import annotations

from datetime import datetime

from sqlalchemy import DateTime, Float, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, new_id, utcnow


class VoiceProfile(Base):
    __tablename__ = "voice_profiles"

    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=lambda: new_id("voc"))
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    indextts_ref_audio_path: Mapped[str | None] = mapped_column(Text, nullable=True)
    indextts_params_json: Mapped[str] = mapped_column(Text, nullable=False, default="{}")
    edge_voice_id: Mapped[str] = mapped_column(
        String(120), nullable=False, default="zh-CN-XiaoyiNeural"
    )
    edge_rate: Mapped[str] = mapped_column(String(32), nullable=False, default="+0%")
    edge_pitch: Mapped[str] = mapped_column(String(32), nullable=False, default="+0Hz")
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )


class CivitaiResource(Base):
    __tablename__ = "civitai_resources"

    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=lambda: new_id("civ"))
    resource_type: Mapped[str] = mapped_column(String(24), nullable=False)  # checkpoint | lora | vae
    air_id: Mapped[str] = mapped_column(String(160), nullable=False)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    base_model: Mapped[str] = mapped_column(String(64), nullable=False, default="SDXL")
    default_weight: Mapped[float] = mapped_column(Float, nullable=False, default=0.8)
    trigger_words: Mapped[str] = mapped_column(Text, nullable=False, default="")
    preview_image_path: Mapped[str | None] = mapped_column(Text, nullable=True)
    notes: Mapped[str] = mapped_column(Text, nullable=False, default="")
    is_favorite: Mapped[int] = mapped_column(Integer, nullable=False, default=0)


class AppSetting(Base):
    __tablename__ = "app_settings"

    key: Mapped[str] = mapped_column(String(120), primary_key=True)
    value_json: Mapped[str] = mapped_column(Text, nullable=False, default="null")
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )
