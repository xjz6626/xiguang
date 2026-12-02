"""System health, proxy check, GPU VRAM monitor, TTS engine switching & global SSE stream."""

from __future__ import annotations

import json
import time

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.responses import StreamingResponse
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.media import get_effective_tts_engine
from app.core.config import get_settings
from app.core.database import get_db
from app.core.events import get_event_bus
from app.core.http_clients import get_http_registry, get_proxied_client
from app.core.security import clear_session_cookie, issue_session_cookie, require_unlocked
from app.models import AppSetting, MediaJob, VoiceProfile
from app.schemas import (
    GPUUnloadResponse,
    RuntimeSettingsOut,
    RuntimeSettingsUpdate,
    SystemStatusResponse,
    TTSEngineSwitchRequest,
)
from app.services.gpu_monitor import query_gpu_vram
from app.services.llm_gateway import RECOMMENDED_NANOGPT_MODELS
from app.services.prompt_assembler import RP_STYLE_PRESETS
from app.services.runtime_config import mask_secret, save_runtime_overrides
from app.services.tts_router import EDGE_TTS_PRESET_VOICES, EMOTION_PRESETS, get_voice_router
from app.services.video_service import SPICY_VIDEO_MODELS

router = APIRouter(tags=["system"])


@router.get("/health")
async def health_check() -> dict[str, str]:
    return {"status": "ok"}


@router.get(
    "/system/status",
    response_model=SystemStatusResponse,
    dependencies=[Depends(require_unlocked)],
)
async def system_status(db: AsyncSession = Depends(get_db)) -> SystemStatusResponse:
    settings = get_settings()
    registry = get_http_registry()
    proxy_ok, proxy_detail = await registry.check_proxy_reachable()
    gpu = await query_gpu_vram()
    tts_engine = await get_effective_tts_engine(db)
    active_jobs = await db.scalar(
        select(func.count(MediaJob.id)).where(
            MediaJob.status.in_(("queued", "preparing", "submitting", "polling", "downloading"))
        )
    )

    return SystemStatusResponse(
        app_env=settings.app_env,
        pin_enabled=settings.pin_enabled,
        proxy_url=registry.proxy_url,
        proxy_ok=proxy_ok,
        proxy_detail=proxy_detail,
        nanogpt_configured=bool(settings.nanogpt_api_key.strip()),
        xai_configured=bool(settings.xai_api_key.strip()),
        runware_configured=bool(settings.runware_api_key.strip()),
        default_model=settings.nanogpt_default_model,
        fast_model=settings.nanogpt_fast_model,
        tts_engine=tts_engine,
        indextts_mode="subprocess",
        indextts_loaded=get_voice_router().indextts.is_loaded,
        indextts_warmed_up=get_voice_router().indextts.is_warmed_up,
        gpu_name=gpu.name,
        vram_used_mb=gpu.vram_used_mb,
        vram_total_mb=gpu.vram_total_mb or 6144,
        active_jobs_count=int(active_jobs or 0),
        recommended_models=RECOMMENDED_NANOGPT_MODELS,
        edge_voices=EDGE_TTS_PRESET_VOICES,
        emotion_presets=[
            {"id": k, "label": v["label"], "alpha": v["alpha"]}
            for k, v in EMOTION_PRESETS.items()
        ],
        spicy_video_models=SPICY_VIDEO_MODELS,
    )


def _build_runtime_settings_out() -> RuntimeSettingsOut:
    s = get_settings()
    return RuntimeSettingsOut(
        nanogpt_api_key_set=bool(s.nanogpt_api_key.strip()),
        nanogpt_api_key_masked=mask_secret(s.nanogpt_api_key),
        xai_api_key_set=bool(s.xai_api_key.strip()),
        xai_api_key_masked=mask_secret(s.xai_api_key),
        xai_base_url=s.xai_base_url,
        runware_api_key_set=bool(s.runware_api_key.strip()),
        runware_api_key_masked=mask_secret(s.runware_api_key),
        openrouter_api_key_set=bool(s.openrouter_api_key.strip()),
        openrouter_api_key_masked=mask_secret(s.openrouter_api_key),
        groq_api_key_set=bool(s.groq_api_key.strip()),
        groq_api_key_masked=mask_secret(s.groq_api_key),
        nanogpt_base_url=s.nanogpt_base_url,
        nanogpt_default_model=s.nanogpt_default_model,
        nanogpt_fast_model=s.nanogpt_fast_model,
        outbound_proxy_url=s.outbound_proxy_url,
        pin_enabled=s.pin_enabled,
        indextts_dir=s.indextts_dir,
        indextts_preload_on_startup=s.indextts_preload_on_startup,
        indextts_idle_unload_seconds=s.indextts_idle_unload_seconds,
        audiocpp_base_url=s.audiocpp_base_url,
        audiocpp_model=s.audiocpp_model,
        audiocpp_voice=s.audiocpp_voice,
        global_rp_system_prompt=s.global_rp_system_prompt or RP_STYLE_PRESETS["intimate"],
        default_intimate_prompt=RP_STYLE_PRESETS["intimate"],
    )


@router.get(
    "/system/settings",
    response_model=RuntimeSettingsOut,
    dependencies=[Depends(require_unlocked)],
)
async def get_runtime_settings() -> RuntimeSettingsOut:
    return _build_runtime_settings_out()


@router.patch(
    "/system/settings",
    response_model=RuntimeSettingsOut,
    dependencies=[Depends(require_unlocked)],
)
async def update_runtime_settings(
    body: RuntimeSettingsUpdate,
    request: Request,
    response: Response,
    db: AsyncSession = Depends(get_db),
) -> RuntimeSettingsOut:
    updates = body.model_dump(exclude_unset=True)
    # Strip None values so untouched fields stay intact (explicit "" clears secret)
    clean_updates = {k: v for k, v in updates.items() if v is not None}
    changed = await save_runtime_overrides(db, clean_updates)

    if "outbound_proxy_url" in changed:
        await get_http_registry().reset_proxied_client()

    if "app_pin" in changed:
        settings = get_settings()
        if settings.pin_enabled:
            # Re-issue fresh valid cookie so the current browser stays logged in
            issue_session_cookie(response, request, settings)
        else:
            clear_session_cookie(response)

    return _build_runtime_settings_out()


@router.post(
    "/system/test-nanogpt",
    dependencies=[Depends(require_unlocked)],
)
async def test_nanogpt_connection() -> dict[str, object]:
    """Quickly verify NanoGPT API key & outbound proxy connectivity."""
    settings = get_settings()
    api_key = settings.nanogpt_api_key.strip()
    if not api_key:
        return {"ok": False, "message": "尚未填写 NanoGPT API Key"}
    client = get_proxied_client()
    url = f"{settings.nanogpt_base_url.rstrip('/')}/models"
    try:
        resp = await client.get(
            url,
            headers={"Authorization": f"Bearer {api_key}"},
            timeout=12.0,
        )
        if resp.status_code == 200:
            return {"ok": True, "message": "NanoGPT 代理连通且密钥有效"}
        return {"ok": False, "message": f"NanoGPT 返回状态码 {resp.status_code}"}
    except Exception as exc:
        return {"ok": False, "message": f"连接失败: {exc}"}


@router.post(
    "/system/test-xai",
    dependencies=[Depends(require_unlocked)],
)
async def test_xai_connection() -> dict[str, object]:
    """Verify xAI Grok API key & outbound proxy connectivity."""
    settings = get_settings()
    api_key = settings.xai_api_key.strip()
    if not api_key:
        return {"ok": False, "message": "尚未填写 xAI Grok API Key"}
    client = get_proxied_client()
    url = f"{(settings.xai_base_url.strip() or 'https://api.x.ai/v1').rstrip('/')}/models"
    try:
        resp = await client.get(
            url,
            headers={"Authorization": f"Bearer {api_key}"},
            timeout=12.0,
        )
        if resp.status_code == 200:
            models = resp.json().get("data", [])
            return {"ok": True, "message": f"xAI Grok 连通成功（共 {len(models)} 个可用模型）"}
        return {"ok": False, "message": f"xAI 返回状态码 {resp.status_code}: {resp.text[:140]}"}
    except Exception as exc:
        return {"ok": False, "message": f"连接 xAI 失败: {exc}"}


_XAI_MODELS_CACHE: dict[str, tuple[float, list[dict[str, object]]]] = {}


async def _fetch_xai_models_list(refresh: bool = False) -> list[dict[str, object]]:
    settings = get_settings()
    api_key = settings.xai_api_key.strip()
    if not api_key:
        return []
    base_url = (settings.xai_base_url.strip() or "https://api.x.ai/v1").rstrip("/")
    cache_key = f"{base_url}:{bool(api_key)}"
    now = time.monotonic()
    if not refresh and cache_key in _XAI_MODELS_CACHE:
        expires_at, cached_items = _XAI_MODELS_CACHE[cache_key]
        if now < expires_at:
            return cached_items

    client = get_proxied_client()
    resp = await client.get(
        f"{base_url}/models",
        headers={"Authorization": f"Bearer {api_key}"},
        timeout=15.0,
    )
    resp.raise_for_status()
    raw_data = resp.json().get("data", [])
    seen: set[str] = set()
    items: list[dict[str, object]] = []
    for entry in raw_data:
        if not isinstance(entry, dict):
            continue
        mid = str(entry.get("id") or "").strip()
        if not mid or mid in seen:
            continue
        seen.add(mid)
        prefixed = f"xai/{mid}"
        items.append(
            {
                "id": prefixed,
                "label": f"{prefixed} (xAI 直连)",
                "supports_cache_control": False,
            }
        )
    items.sort(key=lambda x: str(x["id"]).lower())
    _XAI_MODELS_CACHE[cache_key] = (now + 300.0, items)
    return items


@router.get(
    "/system/xai-models",
    dependencies=[Depends(require_unlocked)],
)
async def list_live_xai_models(refresh: bool = False) -> dict[str, object]:
    """Fetch live enabled models from the user's xAI Grok account."""
    settings = get_settings()
    if not settings.xai_api_key.strip():
        return {"models": [], "total": 0, "cached": False}
    try:
        items = await _fetch_xai_models_list(refresh=refresh)
        return {"models": items, "total": len(items), "cached": False}
    except Exception as exc:
        raise HTTPException(
            status_code=502,
            detail={"code": "XAI_MODELS_FAILED", "message": f"拉取 xAI Grok 模型列表失败: {exc}"},
        ) from exc


_NANOGPT_MODELS_CACHE: dict[str, tuple[float, list[dict[str, object]]]] = {}


@router.get(
    "/system/nanogpt-models",
    dependencies=[Depends(require_unlocked)],
)
async def list_live_nanogpt_models(refresh: bool = False) -> dict[str, object]:
    """Fetch live enabled models from the user's NanoGPT account via outbound proxy (5-min cache)."""
    settings = get_settings()
    base_url = settings.nanogpt_base_url.rstrip("/")
    api_key = settings.nanogpt_api_key.strip()
    cache_key = f"{base_url}:{bool(api_key)}"
    now = time.monotonic()

    if not refresh and cache_key in _NANOGPT_MODELS_CACHE:
        expires_at, cached_items = _NANOGPT_MODELS_CACHE[cache_key]
        if now < expires_at:
            return {"models": cached_items, "total": len(cached_items), "cached": True}

    headers = {"Authorization": f"Bearer {api_key}"} if api_key else {}
    client = get_proxied_client()
    try:
        resp = await client.get(f"{base_url}/models", headers=headers, timeout=15.0)
        resp.raise_for_status()
        raw_data = resp.json().get("data", [])
    except Exception as exc:
        raise HTTPException(
            status_code=502,
            detail={"code": "NANOGPT_MODELS_FAILED", "message": f"拉取 NanoGPT 实时模型列表失败: {exc}"},
        ) from exc

    seen: set[str] = set()
    items: list[dict[str, object]] = []
    for entry in raw_data:
        if not isinstance(entry, dict):
            continue
        mid = str(entry.get("id") or "").strip()
        if not mid or mid in seen:
            continue
        seen.add(mid)
        items.append(
            {
                "id": mid,
                "label": mid,
                "supports_cache_control": "claude" in mid.lower(),
            }
        )
    items.sort(key=lambda x: str(x["id"]).lower())
    # Prepend live xAI Grok models if user configured an xAI API key
    if settings.xai_api_key.strip():
        try:
            xai_items = await _fetch_xai_models_list(refresh=refresh)
            items = xai_items + items
        except Exception:
            pass
    _NANOGPT_MODELS_CACHE[cache_key] = (now + 300.0, items)
    return {"models": items, "total": len(items), "cached": False}


@router.patch(
    "/system/tts-engine",
    dependencies=[Depends(require_unlocked)],
)
async def switch_tts_engine(
    body: TTSEngineSwitchRequest,
    db: AsyncSession = Depends(get_db),
) -> dict[str, str]:
    row = await db.get(AppSetting, "tts_engine")
    encoded = json.dumps(body.engine)
    if row:
        row.value_json = encoded
    else:
        db.add(AppSetting(key="tts_engine", value_json=encoded))
    await db.commit()
    return {"tts_engine": body.engine}


@router.post(
    "/system/gpu/warmup",
    dependencies=[Depends(require_unlocked)],
)
async def warmup_gpu_worker(db: AsyncSession = Depends(get_db)) -> dict[str, object]:
    """Pre-load IndexTTS-2.5 BF16 (use_qwen_emo=False) and run 1 tiny CUDA warmup utterance."""
    settings = get_settings()
    vp = (
        await db.execute(
            select(VoiceProfile).where(VoiceProfile.indextts_ref_audio_path.is_not(None)).limit(1)
        )
    ).scalar_one_or_none()
    ref_abs = (
        (settings.media_dir / vp.indextts_ref_audio_path).resolve()
        if vp and vp.indextts_ref_audio_path
        else None
    )
    try:
        info = await get_voice_router().indextts.warmup(ref_audio_path=ref_abs)
    except Exception as exc:
        raise HTTPException(
            status_code=500,
            detail={"code": "WARMUP_FAILED", "message": f"IndexTTS 预热失败: {exc}"},
        ) from exc
    gpu = await query_gpu_vram()
    return {
        "ok": True,
        "info": info,
        "vram_used_mb": gpu.vram_used_mb,
        "vram_total_mb": gpu.vram_total_mb or 6144,
    }


@router.post(
    "/system/gpu/unload",
    response_model=GPUUnloadResponse,
    dependencies=[Depends(require_unlocked)],
)
async def unload_gpu_worker() -> GPUUnloadResponse:
    """Terminate the lazy IndexTTS-2.5 subprocess worker, reclaiming 100% of VRAM."""
    router_svc = get_voice_router()
    unloaded = await router_svc.indextts.unload()
    gpu = await query_gpu_vram()
    return GPUUnloadResponse(
        unloaded=unloaded,
        indextts_loaded=router_svc.indextts.is_loaded,
        vram_used_mb=gpu.vram_used_mb,
        vram_total_mb=gpu.vram_total_mb or 6144,
    )


@router.get(
    "/events/stream",
    dependencies=[Depends(require_unlocked)],
)
async def global_event_stream() -> StreamingResponse:
    bus = get_event_bus()
    return StreamingResponse(
        bus.subscribe(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )
