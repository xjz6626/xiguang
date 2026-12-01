"""Chat session, branch bookmarks, tree-structured messages, and swipes."""

from __future__ import annotations

from datetime import datetime

from sqlalchemy import DateTime, Float, ForeignKey, Index, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, TimestampMixin, new_id, utcnow


class ChatSession(Base, TimestampMixin):
    __tablename__ = "chat_sessions"
    __table_args__ = (
        Index("idx_sessions_char_updated", "character_id", "updated_at"),
    )

    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=lambda: new_id("ses"))
    character_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("characters.id", ondelete="CASCADE"), nullable=False
    )
    persona_id: Mapped[str | None] = mapped_column(
        String(64), ForeignKey("personas.id", ondelete="SET NULL"), nullable=True
    )
    title: Mapped[str] = mapped_column(String(200), nullable=False, default="新故事")
    active_leaf_message_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    authors_note: Mapped[str] = mapped_column(Text, nullable=False, default="")
    authors_note_depth: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    # strict (consolidate dynamic injections in tail for max caching) | classic_st
    cache_mode: Mapped[str] = mapped_column(String(16), nullable=False, default="strict")
    llm_config_json: Mapped[str] = mapped_column(Text, nullable=False, default="{}")
    summary_stats_json: Mapped[str] = mapped_column(Text, nullable=False, default="{}")


class ChatBranch(Base):
    __tablename__ = "chat_branches"
    __table_args__ = (
        Index("idx_branches_session", "session_id", "created_at"),
    )

    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=lambda: new_id("brn"))
    session_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("chat_sessions.id", ondelete="CASCADE"), nullable=False
    )
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    fork_message_id: Mapped[str | None] = mapped_column(
        String(64), ForeignKey("messages.id", ondelete="SET NULL"), nullable=True
    )
    leaf_message_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )


class Message(Base):
    __tablename__ = "messages"
    __table_args__ = (
        Index("idx_messages_session_parent", "session_id", "parent_id"),
    )

    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=lambda: new_id("msg"))
    session_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("chat_sessions.id", ondelete="CASCADE"), nullable=False
    )
    parent_id: Mapped[str | None] = mapped_column(
        String(64), ForeignKey("messages.id", ondelete="CASCADE"), nullable=True
    )
    parent_swipe_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    role: Mapped[str] = mapped_column(String(16), nullable=False)  # user | assistant | system
    active_swipe_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    depth: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )


class MessageSwipe(Base):
    __tablename__ = "message_swipes"
    __table_args__ = (
        UniqueConstraint("message_id", "swipe_index", name="uq_swipe_msg_index"),
        Index("idx_swipes_msg_order", "message_id", "swipe_index"),
    )

    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=lambda: new_id("swp"))
    message_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("messages.id", ondelete="CASCADE"), nullable=False
    )
    swipe_index: Mapped[int] = mapped_column(Integer, nullable=False, default=0)

    raw_content: Mapped[str] = mapped_column(Text, nullable=False, default="")
    think_content: Mapped[str | None] = mapped_column(Text, nullable=True)
    spoken_text: Mapped[str | None] = mapped_column(Text, nullable=True)
    visual_cue: Mapped[str | None] = mapped_column(Text, nullable=True)
    status_json: Mapped[str | None] = mapped_column(Text, nullable=True)

    model_name: Mapped[str | None] = mapped_column(String(128), nullable=True)
    prefix_hash: Mapped[str | None] = mapped_column(String(64), nullable=True)
    prompt_tokens: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    cached_tokens: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    completion_tokens: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    cache_hit_ratio: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    estimated_cost_usd: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    finish_reason: Mapped[str | None] = mapped_column(String(32), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
