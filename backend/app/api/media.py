"""Media APIs: Dual-Engine TTS, Runware Image Gen, NanoGPT Spicy Video, Civitai & Voice Profiles."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, File, HTTPException, Query, UploadFile, status
from fastapi.responses import StreamingResponse
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.sessions import _media_to_out
from app.core.config import get_settings
from app.core.database import get_db, get_session_factory
from app.core.security import require_unlocked
from app.models import (
    AppSetting,
    Character,
    ChatSession,
    CivitaiResource,
    MediaAsset,
    MediaJob,
    Message,
    MessageSwipe,
    VoiceProfile,
)
from app.schemas import (
    CivitaiResourceCreate,
    CivitaiResourceOut,
    ImageGenRequest,
    MediaAssetOut,
    MediaJobOut,
    PromptEnhanceRequest,
    PromptEnhanceResponse,
    TTSRequest,
    TTSResponse,
    VideoGenRequest,
    VoiceProfileCreate,
    VoiceProfileOut,
    VoiceProfileUpdate,
)
from app.services.job_manager import get_media_job_manager
from app.services.runware_service import (
    enhance_visual_prompt_with_nanogpt,
    extract_character_visual_anchor_from_avatar,
    search_runware_models,
)
from app.services.tts_router import (
    build_audio_cache_key,
    get_voice_router,
    resolve_emotion_vector,
)

router = APIRouter(tags=["media"], dependencies=[Depends(require_unlocked)])


def _safe_json(raw: str | None, default: Any) -> Any:
    if not raw:
        return default
    try:
        return json.loads(raw)
    except json.JSONDecodeError:
        return default


async def get_effective_tts_engine(db: AsyncSession) -> str:
    row = await db.get(AppSetting, "tts_engine")
    if row:
        val = _safe_json(row.value_json, None)
        if val in ("indextts", "edge"):
            return str(val)
    return get_settings().tts_engine


def _job_to_out(job: MediaJob, result_asset: MediaAsset | None = None) -> MediaJobOut:
    return MediaJobOut(
        id=job.id,
        session_id=job.session_id,
        message_id=job.message_id,
        swipe_id=job.swipe_id,
        source_media_id=job.source_media_id,
        job_type=job.job_type,
        provider=job.provider,
        external_task_id=job.external_task_id,
        status=job.status,
        progress_pct=job.progress_pct,
        status_message=job.status_message,
        result_media_id=job.result_media_id,
        result_media_asset=_media_to_out(result_asset) if result_asset else None,
        error_message=job.error_message,
        retry_count=job.retry_count,
        created_at=job.created_at,
        updated_at=job.updated_at,
        completed_at=job.completed_at,
    )


def _voice_to_out(vp: VoiceProfile) -> VoiceProfileOut:
    return VoiceProfileOut(
        id=vp.id,
        name=vp.name,
        indextts_ref_audio_url=(
            f"/media/{vp.indextts_ref_audio_path.lstrip('/')}"
            if vp.indextts_ref_audio_path
            else None
        ),
        indextts_params=_safe_json(vp.indextts_params_json, {}),
        edge_voice_id=vp.edge_voice_id,
        edge_rate=vp.edge_rate,
        edge_pitch=vp.edge_pitch,
        created_at=vp.created_at,
    )


def _civitai_to_out(res: CivitaiResource) -> CivitaiResourceOut:
    return CivitaiResourceOut(
        id=res.id,
        resource_type=res.resource_type,
        air_id=res.air_id,
        name=res.name,
        base_model=res.base_model,
        default_weight=res.default_weight,
        trigger_words=res.trigger_words,
        notes=res.notes,
        is_favorite=bool(res.is_favorite),
    )


# ----------------------------------------------------------------------
# 1. Dual-Engine Voice Synthesis (Pure Dialogue + 8D Mood Vector + Per-Sentence SSE Stream)
# ----------------------------------------------------------------------
async def _resolve_tts_context(body: TTSRequest, db: AsyncSession) -> dict[str, Any]:
    swipe = await db.get(MessageSwipe, body.swipe_id)
    if not swipe:
        raise HTTPException(status_code=404, detail={"code": "NOT_FOUND", "message": "消息版本不存在"})
    msg = await db.get(Message, swipe.message_id)
    session = await db.get(ChatSession, msg.session_id) if msg else None
    char = await db.get(Character, session.character_id) if session else None

    spoken = (body.text_override if body.text_override is not None else (swipe.spoken_text or "")).strip()
    if not spoken:
        raise HTTPException(
            status_code=400,
            detail={"code": "NO_SPOKEN_TEXT", "message": "本条回复未检测到双引号纯台词"},
        )

    engine = body.engine or await get_effective_tts_engine(db)

    vp: VoiceProfile | None = None
    if body.voice_profile_id:
        vp = await db.get(VoiceProfile, body.voice_profile_id)
    elif char and char.default_voice_profile_id:
        vp = await db.get(VoiceProfile, char.default_voice_profile_id)
    if vp is None:
        vp = (await db.execute(select(VoiceProfile).limit(1))).scalar_one_or_none()

    indextts_params = _safe_json(vp.indextts_params_json, {}) if vp else {}
    edge_voice = vp.edge_voice_id if vp else get_settings().edge_tts_default_voice
    edge_rate = vp.edge_rate if vp else "+0%"
    edge_pitch = vp.edge_pitch if vp else "+0Hz"
    ref_audio_rel = vp.indextts_ref_audio_path if vp else None

    status_obj = _safe_json(swipe.status_json, {}) or {}
    mood_text = str(status_obj.get("mood") or "")
    status_emo_vector = status_obj.get("emo_vector") if isinstance(status_obj.get("emo_vector"), list) else None
    raw_status_alpha = status_obj.get("emo_alpha")
    status_emo_alpha = (
        float(raw_status_alpha)
        if isinstance(raw_status_alpha, (int, float)) and not isinstance(raw_status_alpha, bool)
        else None
    )
    resolved_vec, resolved_alpha, emo_label = resolve_emotion_vector(
        mood_text=mood_text,
        spoken_text=spoken,
        status_emo_vector=status_emo_vector,
        status_emo_alpha=status_emo_alpha,
        emo_preset=body.emo_preset or indextts_params.get("emo_preset"),
        emo_vector_override=indextts_params.get("emo_vector"),
        emo_alpha_override=body.emo_alpha,
        profile_emo_alpha=indextts_params.get("emo_alpha"),
    )

    vec_sig = ",".join(f"{x:.2f}" for x in resolved_vec[:8])
    voice_key = (
        f"indextts:{ref_audio_rel or 'none'}:{emo_label}:{vec_sig}:{resolved_alpha:.2f}"
        if engine == "indextts"
        else f"edge:{edge_voice}:{edge_rate}:{edge_pitch}"
    )
    cache_key = build_audio_cache_key(
        engine=engine,
        voice_key=voice_key,
        params=indextts_params if engine == "indextts" else {},
        text=spoken,
    )

    cached_asset: MediaAsset | None = None
    if not body.force_regenerate:
        found = (
            await db.execute(
                select(MediaAsset)
                .where(MediaAsset.cache_key == cache_key, MediaAsset.media_type == "audio")
                .order_by(MediaAsset.created_at.desc())
                .limit(1)
            )
        ).scalar_one_or_none()
        if found and (get_settings().media_dir / found.storage_path).resolve().is_file():
            cached_asset = found

    return {
        "swipe_id": swipe.id,
        "message_id": msg.id if msg else None,
        "session_id": session.id if session else None,
        "voice_profile_id": vp.id if vp else None,
        "spoken": spoken,
        "engine": engine,
        "ref_audio_rel": ref_audio_rel,
        "indextts_params": indextts_params,
        "mood_text": mood_text,
        "status_emo_vector": status_emo_vector,
        "status_emo_alpha": status_emo_alpha,
        "resolved_vec": resolved_vec,
        "resolved_alpha": resolved_alpha,
        "emo_label": emo_label,
        "edge_voice": edge_voice,
        "edge_rate": edge_rate,
        "edge_pitch": edge_pitch,
        "cache_key": cache_key,
        "cached_asset": cached_asset,
    }


@router.post("/media/tts", response_model=TTSResponse)
async def synthesize_swipe_voice(
    body: TTSRequest,
    db: AsyncSession = Depends(get_db),
) -> TTSResponse:
    ctx = await _resolve_tts_context(body, db)
    if ctx["cached_asset"] is not None:
        return TTSResponse(
            media_asset=_media_to_out(ctx["cached_asset"]),
            cached=True,
            engine_used=ctx["cached_asset"].provider,
            emotion_used=ctx["emo_label"] if ctx["cached_asset"].provider == "indextts" else None,
        )

    router_svc = get_voice_router()
    try:
        res = await router_svc.synthesize(
            text=ctx["spoken"],
            engine=ctx["engine"],
            ref_audio_rel_path=ctx["ref_audio_rel"],
            indextts_params=ctx["indextts_params"],
            mood_text=ctx["mood_text"],
            status_emo_vector=ctx["status_emo_vector"],
            status_emo_alpha=ctx["status_emo_alpha"],
            emo_preset=body.emo_preset,
            emo_alpha=body.emo_alpha,
            lang_override=body.lang,
            edge_voice_id=ctx["edge_voice"],
            edge_rate=ctx["edge_rate"],
            edge_pitch=ctx["edge_pitch"],
            allow_fallback=body.allow_fallback,
        )
    except Exception as exc:
        raise HTTPException(
            status_code=500,
            detail={"code": "TTS_FAILED", "message": f"语音合成失败: {exc}"},
        ) from exc

    final_cache_key = (
        ctx["cache_key"]
        if not res.fallback_used
        else build_audio_cache_key(
            engine=res.engine_used,
            voice_key=f"edge:{ctx['edge_voice']}:{ctx['edge_rate']}:{ctx['edge_pitch']}",
            params={},
            text=ctx["spoken"],
        )
    )

    asset = MediaAsset(
        session_id=ctx["session_id"],
        message_id=ctx["message_id"],
        swipe_id=ctx["swipe_id"],
        media_type="audio",
        provider=res.engine_used,
        storage_path=res.storage_path,
        mime_type=res.mime_type,
        file_size_bytes=res.file_size_bytes,
        duration_sec=res.duration_sec,
        cache_key=final_cache_key,
        model_name=res.model_name,
        prompt=ctx["spoken"],
        params_json=json.dumps(
            {
                "voice_profile_id": ctx["voice_profile_id"],
                "emotion_used": res.emotion_used,
                "emo_vector": ctx["resolved_vec"] if res.engine_used == "indextts" else None,
                "emo_alpha": ctx["resolved_alpha"] if res.engine_used == "indextts" else None,
                "fallback_used": res.fallback_used,
                "fallback_reason": res.fallback_reason,
            },
            ensure_ascii=False,
        ),
    )
    db.add(asset)
    await db.commit()
    await db.refresh(asset)
    return TTSResponse(
        media_asset=_media_to_out(asset),
        cached=False,
        engine_used=res.engine_used,
        emotion_used=res.emotion_used,
        fallback_used=res.fallback_used,
        fallback_reason=res.fallback_reason,
    )


@router.post("/media/tts/stream")
async def stream_swipe_voice(
    body: TTSRequest,
    db: AsyncSession = Depends(get_db),
) -> StreamingResponse:
    """Per-sentence streaming TTS via SSE (cuts IndexTTS-2.5 first-sentence latency to ~3-4s)."""
    ctx = await _resolve_tts_context(body, db)
    session_factory = get_session_factory()

    def _fmt(ev_name: str, payload: dict[str, Any]) -> str:
        return f"event: {ev_name}\ndata: {json.dumps(payload, ensure_ascii=False)}\n\n"

    async def generator():
        if ctx["cached_asset"] is not None:
            asset_out = _media_to_out(ctx["cached_asset"]).model_dump(mode="json")
            yield _fmt(
                "audio_complete",
                {
                    "media_asset": asset_out,
                    "cached": True,
                    "engine_used": ctx["cached_asset"].provider,
                    "emotion_used": ctx["emo_label"] if ctx["cached_asset"].provider == "indextts" else None,
                    "fallback_used": False,
                },
            )
            return

        router_svc = get_voice_router()
        try:
            async for ev in router_svc.synthesize_stream(
                text=ctx["spoken"],
                engine=ctx["engine"],
                ref_audio_rel_path=ctx["ref_audio_rel"],
                indextts_params=ctx["indextts_params"],
                mood_text=ctx["mood_text"],
                status_emo_vector=ctx["status_emo_vector"],
                status_emo_alpha=ctx["status_emo_alpha"],
                emo_preset=body.emo_preset,
                emo_alpha=body.emo_alpha,
                lang_override=body.lang,
                edge_voice_id=ctx["edge_voice"],
                edge_rate=ctx["edge_rate"],
                edge_pitch=ctx["edge_pitch"],
                allow_fallback=body.allow_fallback,
            ):
                if ev.kind == "chunk" and ev.wav_b64:
                    yield _fmt(
                        "audio_chunk",
                        {
                            "index": ev.index,
                            "total": ev.total,
                            "data_url": f"data:audio/wav;base64,{ev.wav_b64}",
                            "engine_used": "indextts",
                            "emotion_used": ctx["emo_label"],
                        },
                    )
                elif ev.kind == "complete" and ev.result is not None:
                    res = ev.result
                    final_cache_key = (
                        ctx["cache_key"]
                        if not res.fallback_used
                        else build_audio_cache_key(
                            engine=res.engine_used,
                            voice_key=f"edge:{ctx['edge_voice']}:{ctx['edge_rate']}:{ctx['edge_pitch']}",
                            params={},
                            text=ctx["spoken"],
                        )
                    )
                    async with session_factory() as persist_db:
                        asset = MediaAsset(
                            session_id=ctx["session_id"],
                            message_id=ctx["message_id"],
                            swipe_id=ctx["swipe_id"],
                            media_type="audio",
                            provider=res.engine_used,
                            storage_path=res.storage_path,
                            mime_type=res.mime_type,
                            file_size_bytes=res.file_size_bytes,
                            duration_sec=res.duration_sec,
                            cache_key=final_cache_key,
                            model_name=res.model_name,
                            prompt=ctx["spoken"],
                            params_json=json.dumps(
                                {
                                    "voice_profile_id": ctx["voice_profile_id"],
                                    "emotion_used": res.emotion_used,
                                    "emo_vector": ctx["resolved_vec"] if res.engine_used == "indextts" else None,
                                    "emo_alpha": ctx["resolved_alpha"] if res.engine_used == "indextts" else None,
                                    "fallback_used": res.fallback_used,
                                    "fallback_reason": res.fallback_reason,
                                },
                                ensure_ascii=False,
                            ),
                        )
                        persist_db.add(asset)
                        await persist_db.commit()
                        await persist_db.refresh(asset)
                        asset_out = _media_to_out(asset).model_dump(mode="json")

                    yield _fmt(
                        "audio_complete",
                        {
                            "media_asset": asset_out,
                            "cached": False,
                            "engine_used": res.engine_used,
                            "emotion_used": res.emotion_used,
                            "fallback_used": res.fallback_used,
                            "fallback_reason": res.fallback_reason,
                        },
                    )
        except Exception as exc:
            yield _fmt("error", {"code": "TTS_STREAM_FAILED", "message": f"语音流式合成失败: {exc}"})

    return StreamingResponse(
        generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


# ----------------------------------------------------------------------
# 2. NanoGPT Fast Model Prompt Enhancer + Runware Image + Spicy Video
# ----------------------------------------------------------------------
@router.post("/media/prompt-enhance", response_model=PromptEnhanceResponse)
async def enhance_prompt(
    body: PromptEnhanceRequest,
    db: AsyncSession = Depends(get_db),
) -> PromptEnhanceResponse:
    swipe = await db.get(MessageSwipe, body.swipe_id)
    if not swipe:
        raise HTTPException(status_code=404, detail={"code": "NOT_FOUND", "message": "消息版本不存在"})
    msg = await db.get(Message, swipe.message_id)
    session = await db.get(ChatSession, msg.session_id) if msg else None
    char = await db.get(Character, session.character_id) if session else None

    visual_anchor = _safe_json(char.visual_anchor_json, {}) if char else {}
    anchor_tags = str(
        visual_anchor.get("character_tags")
        or visual_anchor.get("vision_tags")
        or visual_anchor.get("appearance")
        or ""
    ).strip()

    # Auto-extract permanent Danbooru appearance tags ONCE from the character card portrait via NanoGPT Vision
    if not anchor_tags and char and char.avatar_path:
        avatar_abs = (get_settings().media_dir / char.avatar_path).resolve()
        vision_tags = await extract_character_visual_anchor_from_avatar(
            avatar_path=avatar_abs,
            character_name=char.name,
        )
        if vision_tags:
            anchor_tags = vision_tags
            visual_anchor["vision_tags"] = vision_tags
            visual_anchor["character_tags"] = vision_tags
            char.visual_anchor_json = json.dumps(visual_anchor, ensure_ascii=False)
            await db.commit()

    if not anchor_tags and char:
        desc_parts = [f"Character Name: {char.name}"]
        if char.description and char.description.strip():
            desc_parts.append(char.description.strip()[:800])
        if char.personality and char.personality.strip():
            desc_parts.append(char.personality.strip()[:200])
        anchor_tags = "\n".join(desc_parts)

    res = await enhance_visual_prompt_with_nanogpt(
        visual_cue=swipe.visual_cue or swipe.raw_content[:300],
        character_anchor=anchor_tags,
        target_style=body.target_style,
        extra_instructions=body.extra_instructions,
    )
    return PromptEnhanceResponse(
        positive_prompt=res.positive_prompt,
        negative_prompt=res.negative_prompt,
        suggested_aspect_ratio=res.suggested_aspect_ratio,
        used_llm=res.used_llm,
    )


@router.post("/media/image", response_model=MediaJobOut, status_code=status.HTTP_202_ACCEPTED)
async def submit_image_generation(
    body: ImageGenRequest,
    db: AsyncSession = Depends(get_db),
) -> MediaJobOut:
    swipe = await db.get(MessageSwipe, body.swipe_id)
    if not swipe:
        raise HTTPException(status_code=404, detail={"code": "NOT_FOUND", "message": "消息版本不存在"})
    msg = await db.get(Message, swipe.message_id)
    if not msg:
        raise HTTPException(status_code=404, detail={"code": "NOT_FOUND", "message": "消息不存在"})

    job = MediaJob(
        session_id=msg.session_id,
        message_id=msg.id,
        swipe_id=swipe.id,
        job_type="image_gen",
        provider="demo" if body.model_air_id == "demo/warm-canvas" else "runware",
        status="queued",
        progress_pct=5,
        status_message="已加入绘制队列...",
        request_payload_json=json.dumps(body.model_dump(), ensure_ascii=False),
    )
    db.add(job)
    await db.commit()
    await db.refresh(job)

    get_media_job_manager().enqueue(job.id)
    return _job_to_out(job)


@router.post("/media/video", response_model=MediaJobOut, status_code=status.HTTP_202_ACCEPTED)
async def submit_video_generation(
    body: VideoGenRequest,
    db: AsyncSession = Depends(get_db),
) -> MediaJobOut:
    source_asset = await db.get(MediaAsset, body.source_media_id)
    if not source_asset or source_asset.media_type != "image":
        raise HTTPException(
            status_code=404,
            detail={"code": "SOURCE_IMAGE_NOT_FOUND", "message": "未找到用于转视频的源图片"},
        )

    target_swipe_id = body.swipe_id or source_asset.swipe_id
    job = MediaJob(
        session_id=source_asset.session_id,
        message_id=source_asset.message_id,
        swipe_id=target_swipe_id,
        source_media_id=source_asset.id,
        job_type="video_gen",
        provider="nanogpt_video",
        status="queued",
        progress_pct=5,
        status_message=f"已加入 {body.model} 图生视频队列...",
        request_payload_json=json.dumps(body.model_dump(), ensure_ascii=False),
    )
    db.add(job)
    await db.commit()
    await db.refresh(job)

    get_media_job_manager().enqueue(job.id)
    return _job_to_out(job)


@router.get("/media/jobs", response_model=list[MediaJobOut])
async def list_media_jobs(
    session_id: str | None = None,
    active_only: bool = False,
    limit: int = Query(default=30, ge=1, le=100),
    db: AsyncSession = Depends(get_db),
) -> list[MediaJobOut]:
    stmt = select(MediaJob).order_by(MediaJob.created_at.desc()).limit(limit)
    if session_id:
        stmt = stmt.where(MediaJob.session_id == session_id)
    if active_only:
        stmt = stmt.where(MediaJob.status.in_(("queued", "preparing", "submitting", "polling", "downloading")))
    jobs = (await db.execute(stmt)).scalars().all()

    result_ids = [j.result_media_id for j in jobs if j.result_media_id]
    assets_map: dict[str, MediaAsset] = {}
    if result_ids:
        rows = (await db.execute(select(MediaAsset).where(MediaAsset.id.in_(result_ids)))).scalars().all()
        assets_map = {a.id: a for a in rows}

    return [_job_to_out(j, assets_map.get(j.result_media_id or "")) for j in jobs]


@router.get("/media/jobs/{job_id}", response_model=MediaJobOut)
async def get_media_job(job_id: str, db: AsyncSession = Depends(get_db)) -> MediaJobOut:
    job = await db.get(MediaJob, job_id)
    if not job:
        raise HTTPException(status_code=404, detail={"code": "NOT_FOUND", "message": "任务不存在"})
    asset = await db.get(MediaAsset, job.result_media_id) if job.result_media_id else None
    return _job_to_out(job, asset)


@router.post("/media/jobs/{job_id}/retry", response_model=MediaJobOut, status_code=status.HTTP_202_ACCEPTED)
async def retry_media_job(job_id: str, db: AsyncSession = Depends(get_db)) -> MediaJobOut:
    job = await db.get(MediaJob, job_id)
    if not job:
        raise HTTPException(status_code=404, detail={"code": "NOT_FOUND", "message": "任务不存在"})
    job.status = "queued"
    job.progress_pct = 5
    job.error_message = None
    job.status_message = "正在重试任务..."
    job.retry_count += 1
    job.completed_at = None
    await db.commit()
    await db.refresh(job)
    get_media_job_manager().enqueue(job.id)
    return _job_to_out(job)


@router.post("/media/jobs/{job_id}/cancel")
async def cancel_media_job(job_id: str) -> dict[str, bool]:
    cancelled = await get_media_job_manager().cancel(job_id)
    return {"cancelled": cancelled}


# ----------------------------------------------------------------------
# 3. Gallery & Asset Management
# ----------------------------------------------------------------------
@router.get("/media/gallery", response_model=list[MediaAssetOut])
async def list_media_gallery(
    session_id: str | None = None,
    media_type: str | None = Query(default=None, pattern="^(image|video|audio)$"),
    favorite_only: bool = False,
    limit: int = Query(default=60, ge=1, le=200),
    db: AsyncSession = Depends(get_db),
) -> list[MediaAssetOut]:
    stmt = select(MediaAsset).order_by(MediaAsset.created_at.desc()).limit(limit)
    if session_id:
        stmt = stmt.where(MediaAsset.session_id == session_id)
    if media_type:
        stmt = stmt.where(MediaAsset.media_type == media_type)
    else:
        stmt = stmt.where(MediaAsset.media_type.in_(("image", "video")))
    if favorite_only:
        stmt = stmt.where(MediaAsset.is_favorite == 1)
    rows = (await db.execute(stmt)).scalars().all()
    return [_media_to_out(r) for r in rows]


@router.patch("/media/assets/{asset_id}/favorite")
async def toggle_asset_favorite(asset_id: str, db: AsyncSession = Depends(get_db)) -> dict[str, Any]:
    asset = await db.get(MediaAsset, asset_id)
    if not asset:
        raise HTTPException(status_code=404, detail={"code": "NOT_FOUND", "message": "资产不存在"})
    asset.is_favorite = 0 if asset.is_favorite else 1
    await db.commit()
    return {"id": asset.id, "is_favorite": bool(asset.is_favorite)}


@router.delete("/media/assets/{asset_id}")
async def delete_media_asset(asset_id: str, db: AsyncSession = Depends(get_db)) -> dict[str, bool]:
    asset = await db.get(MediaAsset, asset_id)
    if not asset:
        raise HTTPException(status_code=404, detail={"code": "NOT_FOUND", "message": "资产不存在"})

    settings = get_settings()
    media_root = settings.media_dir.resolve()
    for rel in (asset.storage_path, asset.thumbnail_path):
        if not rel:
            continue
        target = (media_root / rel).resolve()
        try:
            target.relative_to(media_root)
            if target.is_file():
                target.unlink()
        except Exception:
            pass

    await db.delete(asset)
    await db.commit()
    return {"deleted": True}


# ----------------------------------------------------------------------
# 4. Civitai Checkpoints & LoRAs Resource Presets
# ----------------------------------------------------------------------
@router.get("/media/runware-models")
async def search_live_runware_models(
    q: str = Query(default="Illustrious", min_length=1, max_length=80),
    category: str = Query(default="checkpoint", pattern="^(checkpoint|lora)$"),
    limit: int = Query(default=12, ge=1, le=25),
) -> dict[str, Any]:
    """Live-search Runware's official AIR registry so users never hit invalidModel errors."""
    try:
        items = await search_runware_models(query=q, category=category, limit=limit)
        return {"results": items, "total": len(items)}
    except Exception as exc:
        raise HTTPException(
            status_code=502,
            detail={"code": "RUNWARE_SEARCH_FAILED", "message": f"Runware 模型搜索失败: {exc}"},
        ) from exc


@router.get("/civitai-resources", response_model=list[CivitaiResourceOut])
async def list_civitai_resources(
    resource_type: str | None = None,
    db: AsyncSession = Depends(get_db),
) -> list[CivitaiResourceOut]:
    stmt = select(CivitaiResource).order_by(CivitaiResource.is_favorite.desc(), CivitaiResource.name.asc())
    if resource_type:
        stmt = stmt.where(CivitaiResource.resource_type == resource_type)
    rows = (await db.execute(stmt)).scalars().all()
    return [_civitai_to_out(r) for r in rows]


@router.post("/civitai-resources", response_model=CivitaiResourceOut, status_code=status.HTTP_201_CREATED)
async def create_civitai_resource(
    body: CivitaiResourceCreate,
    db: AsyncSession = Depends(get_db),
) -> CivitaiResourceOut:
    row = CivitaiResource(
        resource_type=body.resource_type,
        air_id=body.air_id.strip(),
        name=body.name.strip(),
        base_model=body.base_model.strip(),
        default_weight=body.default_weight,
        trigger_words=body.trigger_words.strip(),
        notes=body.notes.strip(),
        is_favorite=1 if body.is_favorite else 0,
    )
    db.add(row)
    await db.commit()
    await db.refresh(row)
    return _civitai_to_out(row)


@router.delete("/civitai-resources/{resource_id}")
async def delete_civitai_resource(resource_id: str, db: AsyncSession = Depends(get_db)) -> dict[str, bool]:
    row = await db.get(CivitaiResource, resource_id)
    if not row:
        raise HTTPException(status_code=404, detail={"code": "NOT_FOUND", "message": "资源不存在"})
    await db.delete(row)
    await db.commit()
    return {"deleted": True}


# ----------------------------------------------------------------------
# 5. Voice Profiles & IndexTTS-2.5 Reference Audio Clips
# ----------------------------------------------------------------------
@router.get("/voice-profiles", response_model=list[VoiceProfileOut])
async def list_voice_profiles(db: AsyncSession = Depends(get_db)) -> list[VoiceProfileOut]:
    rows = (await db.execute(select(VoiceProfile).order_by(VoiceProfile.created_at.asc()))).scalars().all()
    return [_voice_to_out(r) for r in rows]


@router.post("/voice-profiles", response_model=VoiceProfileOut, status_code=status.HTTP_201_CREATED)
async def create_voice_profile(
    body: VoiceProfileCreate,
    db: AsyncSession = Depends(get_db),
) -> VoiceProfileOut:
    vp = VoiceProfile(
        name=body.name.strip(),
        edge_voice_id=body.edge_voice_id.strip(),
        edge_rate=body.edge_rate.strip(),
        edge_pitch=body.edge_pitch.strip(),
        indextts_params_json=json.dumps(body.indextts_params, ensure_ascii=False),
    )
    db.add(vp)
    await db.commit()
    await db.refresh(vp)
    return _voice_to_out(vp)


@router.patch("/voice-profiles/{profile_id}", response_model=VoiceProfileOut)
async def update_voice_profile(
    profile_id: str,
    body: VoiceProfileUpdate,
    db: AsyncSession = Depends(get_db),
) -> VoiceProfileOut:
    vp = await db.get(VoiceProfile, profile_id)
    if not vp:
        raise HTTPException(status_code=404, detail={"code": "NOT_FOUND", "message": "音色配置不存在"})
    data = body.model_dump(exclude_unset=True)
    for k in ("name", "edge_voice_id", "edge_rate", "edge_pitch"):
        if k in data and data[k] is not None:
            setattr(vp, k, data[k].strip())
    if "indextts_params" in data and data["indextts_params"] is not None:
        vp.indextts_params_json = json.dumps(data["indextts_params"], ensure_ascii=False)
    await db.commit()
    await db.refresh(vp)
    return _voice_to_out(vp)


@router.post("/voice-profiles/{profile_id}/ref-audio", response_model=VoiceProfileOut)
async def upload_voice_reference_audio(
    profile_id: str,
    file: UploadFile = File(...),
    db: AsyncSession = Depends(get_db),
) -> VoiceProfileOut:
    vp = await db.get(VoiceProfile, profile_id)
    if not vp:
        raise HTTPException(status_code=404, detail={"code": "NOT_FOUND", "message": "音色配置不存在"})
    raw = await file.read()
    if not raw or len(raw) > 20 * 1024 * 1024:
        raise HTTPException(status_code=400, detail={"code": "INVALID_AUDIO", "message": "参考音频需在 20MB 以内"})

    orig = (file.filename or "ref.wav").lower()
    ext = ".wav" if orig.endswith(".wav") else (".mp3" if orig.endswith(".mp3") else ".flac")
    settings = get_settings()
    settings.ensure_directories()
    rel_path = f"voices/{vp.id}{ext}"
    (settings.media_dir / rel_path).write_bytes(raw)
    vp.indextts_ref_audio_path = rel_path
    await db.commit()
    await db.refresh(vp)
    return _voice_to_out(vp)


@router.delete("/voice-profiles/{profile_id}")
async def delete_voice_profile(profile_id: str, db: AsyncSession = Depends(get_db)) -> dict[str, bool]:
    vp = await db.get(VoiceProfile, profile_id)
    if not vp:
        raise HTTPException(status_code=404, detail={"code": "NOT_FOUND", "message": "音色配置不存在"})
    await db.delete(vp)
    await db.commit()
    return {"deleted": True}
