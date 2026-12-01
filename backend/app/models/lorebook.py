"""Lorebook (World Info) models supporting Constant (green) and Selective (blue) entries."""

from __future__ import annotations

from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, Index, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, TimestampMixin, new_id, utcnow


class Lorebook(Base, TimestampMixin):
    __tablename__ = "lorebooks"

    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=lambda: new_id("lbk"))
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    description: Mapped[str] = mapped_column(Text, nullable=False, default="")
    scan_depth: Mapped[int] = mapped_column(Integer, nullable=False, default=6)
    token_budget: Mapped[int] = mapped_column(Integer, nullable=False, default=1200)
    recursive_scanning: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    is_global: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    source_character_id: Mapped[str | None] = mapped_column(
        String(64), ForeignKey("characters.id", ondelete="SET NULL"), nullable=True
    )


class LorebookEntry(Base):
    __tablename__ = "lorebook_entries"
    __table_args__ = (
        Index(
            "idx_lore_entries_book_mode",
            "lorebook_id",
            "enabled",
            "trigger_mode",
            "insertion_order",
        ),
    )

    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=lambda: new_id("lbe"))
    lorebook_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("lorebooks.id", ondelete="CASCADE"), nullable=False
    )
    uid: Mapped[int | None] = mapped_column(Integer, nullable=True)
    name: Mapped[str] = mapped_column(String(200), nullable=False, default="")
    content: Mapped[str] = mapped_column(Text, nullable=False, default="")
    enabled: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    # constant (green light -> static prefix Zone 1) | selective (blue light -> dynamic tail Zone 3)
    trigger_mode: Mapped[str] = mapped_column(String(16), nullable=False, default="selective")
    keys_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    secondary_keys_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    selective_logic: Mapped[str] = mapped_column(String(16), nullable=False, default="AND_ANY")
    use_regex: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    case_sensitive: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    insertion_position: Mapped[str] = mapped_column(String(32), nullable=False, default="at_depth")
    insertion_depth: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    insertion_order: Mapped[int] = mapped_column(Integer, nullable=False, default=100)
    role: Mapped[str] = mapped_column(String(16), nullable=False, default="system")
    token_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )


class CharacterLorebook(Base):
    __tablename__ = "character_lorebooks"

    character_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("characters.id", ondelete="CASCADE"), primary_key=True
    )
    lorebook_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("lorebooks.id", ondelete="CASCADE"), primary_key=True
    )
    enabled: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
