"""Runtime settings persistence in SQLite `app_settings` with live hot-reload onto Settings."""

from __future__ import annotations

import json
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import Settings, get_settings
from app.models import AppSetting

# Whitelist of keys editable from the GUI settings panel
RUNTIME_SETTING_KEYS: tuple[str, ...] = (
    "nanogpt_api_key",
    "nanogpt_base_url",
    "nanogpt_default_model",
    "nanogpt_fast_model",
    "xai_api_key",
    "xai_base_url",
    "runware_api_key",
    "openrouter_api_key",
    "groq_api_key",
    "outbound_proxy_url",
    "app_pin",
    "indextts_dir",
    "indextts_preload_on_startup",
    "indextts_idle_unload_seconds",
    "audiocpp_base_url",
    "audiocpp_model",
    "audiocpp_voice",
    "global_rp_system_prompt",
)

SECRET_SETTING_KEYS: set[str] = {
    "nanogpt_api_key",
    "xai_api_key",
    "runware_api_key",
    "openrouter_api_key",
    "groq_api_key",
    "app_pin",
}


def mask_secret(value: str | None) -> str | None:
    raw = (value or "").strip()
    if not raw:
        return None
    if len(raw) <= 8:
        return "*" * len(raw)
    return f"{raw[:5]}...{raw[-4:]}"


def _apply_value(settings: Settings, key: str, value: Any) -> None:
    if not hasattr(settings, key):
        return
    if key == "indextts_preload_on_startup":
        setattr(settings, key, bool(value))
    elif key == "indextts_idle_unload_seconds":
        setattr(settings, key, max(0, int(value)))
    else:
        setattr(settings, key, "" if value is None else str(value).strip())


async def load_runtime_overrides_into_settings(
    db: AsyncSession,
    settings: Settings | None = None,
) -> None:
    """Hydrate any GUI-saved overrides from SQLite `app_settings` onto the active Settings object."""
    cfg = settings or get_settings()
    rows = (
        await db.execute(
            select(AppSetting).where(AppSetting.key.in_(RUNTIME_SETTING_KEYS))
        )
    ).scalars().all()
    for row in rows:
        try:
            val = json.loads(row.value_json)
        except json.JSONDecodeError:
            continue
        _apply_value(cfg, row.key, val)


async def save_runtime_overrides(
    db: AsyncSession,
    updates: dict[str, Any],
    settings: Settings | None = None,
) -> set[str]:
    """Persist validated GUI overrides to SQLite and apply live without restarting uvicorn."""
    cfg = settings or get_settings()
    changed_keys: set[str] = set()

    for key, val in updates.items():
        if key not in RUNTIME_SETTING_KEYS:
            continue
        _apply_value(cfg, key, val)
        new_actual = getattr(cfg, key)
        encoded = json.dumps(new_actual, ensure_ascii=False)
        existing = await db.get(AppSetting, key)
        if existing:
            existing.value_json = encoded
        else:
            db.add(AppSetting(key=key, value_json=encoded))
        changed_keys.add(key)

    await db.commit()
    return changed_keys
