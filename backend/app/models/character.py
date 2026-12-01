"""Character (SillyTavern V2/V3 lossless compatible) and User Persona models."""

from __future__ import annotations

from sqlalchemy import ForeignKey, Index, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, TimestampMixin, new_id


class Character(Base, TimestampMixin):
    __tablename__ = "characters"
    __table_args__ = (
        Index("idx_characters_pinned_updated", "is_pinned", "updated_at"),
    )

    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=lambda: new_id("chr"))
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    nickname: Mapped[str | None] = mapped_column(String(200), nullable=True)
    avatar_path: Mapped[str | None] = mapped_column(Text, nullable=True)
    spec_version: Mapped[str] = mapped_column(String(16), nullable=False, default="v2")

    description: Mapped[str] = mapped_column(Text, nullable=False, default="")
    personality: Mapped[str] = mapped_column(Text, nullable=False, default="")
    scenario: Mapped[str] = mapped_column(Text, nullable=False, default="")
    first_mes: Mapped[str] = mapped_column(Text, nullable=False, default="")
    alternate_greetings_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    mes_example: Mapped[str] = mapped_column(Text, nullable=False, default="")
    system_prompt: Mapped[str] = mapped_column(Text, nullable=False, default="")
    post_history_instructions: Mapped[str] = mapped_column(Text, nullable=False, default="")

    creator: Mapped[str] = mapped_column(String(200), nullable=False, default="")
    character_version: Mapped[str] = mapped_column(String(64), nullable=False, default="")
    tags_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")

    default_voice_profile_id: Mapped[str | None] = mapped_column(
        String(64), ForeignKey("voice_profiles.id", ondelete="SET NULL"), nullable=True
    )
    visual_anchor_json: Mapped[str] = mapped_column(Text, nullable=False, default="{}")
    raw_card_json: Mapped[str] = mapped_column(Text, nullable=False, default="{}")
    is_pinned: Mapped[int] = mapped_column(Integer, nullable=False, default=0)


class Persona(Base, TimestampMixin):
    __tablename__ = "personas"

    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=lambda: new_id("prs"))
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    avatar_path: Mapped[str | None] = mapped_column(Text, nullable=True)
    description: Mapped[str] = mapped_column(Text, nullable=False, default="")
    is_default: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
