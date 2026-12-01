"""Media asset catalog and async media job state machine tables."""

from __future__ import annotations

from datetime import datetime

from sqlalchemy import DateTime, Float, ForeignKey, Index, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, TimestampMixin, new_id, utcnow


class MediaAsset(Base):
    __tablename__ = "media_assets"
    __table_args__ = (
        Index("idx_media_swipe", "swipe_id", "media_type"),
        Index("idx_media_audio_cache", "cache_key"),
        Index("idx_media_gallery", "media_type", "created_at"),
    )

    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=lambda: new_id("med"))
    session_id: Mapped[str | None] = mapped_column(
        String(64), ForeignKey("chat_sessions.id", ondelete="SET NULL"), nullable=True
    )
    message_id: Mapped[str | None] = mapped_column(
        String(64), ForeignKey("messages.id", ondelete="SET NULL"), nullable=True
    )
    swipe_id: Mapped[str | None] = mapped_column(
        String(64), ForeignKey("message_swipes.id", ondelete="SET NULL"), nullable=True
    )
    source_media_id: Mapped[str | None] = mapped_column(
        String(64), ForeignKey("media_assets.id", ondelete="SET NULL"), nullable=True
    )

    media_type: Mapped[str] = mapped_column(String(16), nullable=False)  # image | video | audio
    provider: Mapped[str] = mapped_column(String(32), nullable=False)
    storage_path: Mapped[str] = mapped_column(Text, nullable=False)
    thumbnail_path: Mapped[str | None] = mapped_column(Text, nullable=True)
    mime_type: Mapped[str] = mapped_column(String(64), nullable=False)
    file_size_bytes: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    width: Mapped[int | None] = mapped_column(Integer, nullable=True)
    height: Mapped[int | None] = mapped_column(Integer, nullable=True)
    duration_sec: Mapped[float | None] = mapped_column(Float, nullable=True)
    cache_key: Mapped[str | None] = mapped_column(String(64), nullable=True)

    model_name: Mapped[str | None] = mapped_column(String(200), nullable=True)
    prompt: Mapped[str | None] = mapped_column(Text, nullable=True)
    negative_prompt: Mapped[str | None] = mapped_column(Text, nullable=True)
    params_json: Mapped[str] = mapped_column(Text, nullable=False, default="{}")
    estimated_cost_usd: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    is_favorite: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )


class MediaJob(Base, TimestampMixin):
    __tablename__ = "media_jobs"
    __table_args__ = (
        Index("idx_media_jobs_active", "status", "updated_at"),
    )

    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=lambda: new_id("job"))
    session_id: Mapped[str | None] = mapped_column(
        String(64), ForeignKey("chat_sessions.id", ondelete="SET NULL"), nullable=True
    )
    message_id: Mapped[str | None] = mapped_column(
        String(64), ForeignKey("messages.id", ondelete="SET NULL"), nullable=True
    )
    swipe_id: Mapped[str | None] = mapped_column(
        String(64), ForeignKey("message_swipes.id", ondelete="SET NULL"), nullable=True
    )
    source_media_id: Mapped[str | None] = mapped_column(
        String(64), ForeignKey("media_assets.id", ondelete="SET NULL"), nullable=True
    )

    job_type: Mapped[str] = mapped_column(String(16), nullable=False)  # image_gen | video_gen | tts_gen
    provider: Mapped[str] = mapped_column(String(32), nullable=False)
    external_task_id: Mapped[str | None] = mapped_column(String(200), nullable=True)
    # queued | preparing | submitting | polling | downloading | completed | failed | cancelled
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="queued")
    progress_pct: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    status_message: Mapped[str] = mapped_column(Text, nullable=False, default="")
    request_payload_json: Mapped[str] = mapped_column(Text, nullable=False, default="{}")
    result_media_id: Mapped[str | None] = mapped_column(
        String(64), ForeignKey("media_assets.id", ondelete="SET NULL"), nullable=True
    )
    error_message: Mapped[str | None] = mapped_column(Text, nullable=True)
    retry_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
