"""Persistent Async Media Job Manager driving Runware Image & NanoGPT Spicy Video state machines.

Features:
- Persists every transition (`queued -> preparing -> submitting -> polling -> downloading -> completed/failed/cancelled`)
  in SQLite `media_jobs`.
- Publishes real-time SSE events (`media_job_update`, `media_job_completed`, `media_job_failed`)
  via EventBus so PC & Mobile clients stay synchronized even after page refresh.
- Startup Crash Recovery (`recover_pending_jobs`) resumes polling interrupted video jobs with
  an existing `external_task_id` or re-queues unsubmitted jobs.
"""

from __future__ import annotations

import asyncio
import json
import time
from pathlib import Path
from typing import Any

from sqlalchemy import select

from app.core.config import get_settings
from app.core.database import get_session_factory
from app.core.events import get_event_bus
from app.models import Character, ChatSession, MediaAsset, MediaJob
from app.models.base import utcnow
from app.services.runware_service import generate_runware_image, is_qwen_edit_model
from app.services.video_service import (
    download_video_to_media,
    infer_video_aspect_ratio,
    poll_nanogpt_video_status,
    prepare_source_image_data_uri,
    submit_nanogpt_video,
)

VIDEO_POLL_TIMEOUT_SECONDS = 600.0


class MediaJobManager:
    def __init__(self, max_concurrency: int = 3) -> None:
        self._sem = asyncio.Semaphore(max_concurrency)
        self._tasks: dict[str, asyncio.Task[None]] = {}
        self._cancelled: set[str] = set()

    def enqueue(self, job_id: str) -> None:
        self._cancelled.discard(job_id)
        existing = self._tasks.get(job_id)
        if existing and not existing.done():
            return
        task = asyncio.create_task(self._run_guarded(job_id))
        self._tasks[job_id] = task
        task.add_done_callback(lambda _t, jid=job_id: self._tasks.pop(jid, None))

    async def cancel(self, job_id: str) -> bool:
        self._cancelled.add(job_id)
        task = self._tasks.get(job_id)
        if task and not task.done():
            task.cancel()
        factory = get_session_factory()
        async with factory() as db:
            job = await db.get(MediaJob, job_id)
            if not job:
                return False
            if job.status in ("completed", "failed", "cancelled"):
                return False
            job.status = "cancelled"
            job.status_message = "任务已手动取消"
            job.completed_at = utcnow()
            await db.commit()
            await self._publish_update(job, elapsed_sec=0)
        return True

    async def recover_pending_jobs(self) -> int:
        """Resume any jobs left in-flight across a Fedora workstation reboot or server restart."""
        factory = get_session_factory()
        recovered = 0
        async with factory() as db:
            active_statuses = ("queued", "preparing", "submitting", "polling", "downloading")
            jobs = (
                await db.execute(
                    select(MediaJob).where(MediaJob.status.in_(active_statuses))
                )
            ).scalars().all()
            for job in jobs:
                if job.job_type == "video_gen" and job.external_task_id:
                    job.status = "polling"
                    job.status_message = "服务重启恢复，继续轮询远端视频进度..."
                else:
                    job.status = "queued"
                    job.status_message = "服务重启恢复，重新排队执行..."
                recovered += 1
            await db.commit()
            for job in jobs:
                self.enqueue(job.id)
        return recovered

    async def shutdown(self) -> None:
        for task in list(self._tasks.values()):
            task.cancel()
        if self._tasks:
            await asyncio.gather(*self._tasks.values(), return_exceptions=True)
        self._tasks.clear()

    async def _publish_update(self, job: MediaJob, elapsed_sec: int = 0) -> None:
        await get_event_bus().publish(
            "media_job_update",
            {
                "job_id": job.id,
                "session_id": job.session_id,
                "message_id": job.message_id,
                "swipe_id": job.swipe_id,
                "source_media_id": job.source_media_id,
                "job_type": job.job_type,
                "provider": job.provider,
                "status": job.status,
                "progress_pct": job.progress_pct,
                "status_message": job.status_message,
                "elapsed_sec": elapsed_sec,
                "error_message": job.error_message,
            },
        )

    async def _publish_completed(self, job: MediaJob, asset: MediaAsset) -> None:
        await get_event_bus().publish(
            "media_job_completed",
            {
                "job_id": job.id,
                "session_id": job.session_id,
                "message_id": job.message_id,
                "swipe_id": job.swipe_id,
                "job_type": job.job_type,
                "media_asset": {
                    "id": asset.id,
                    "media_type": asset.media_type,
                    "provider": asset.provider,
                    "url": f"/media/{asset.storage_path.lstrip('/')}",
                    "thumbnail_url": (
                        f"/media/{asset.thumbnail_path.lstrip('/')}"
                        if asset.thumbnail_path
                        else None
                    ),
                    "mime_type": asset.mime_type,
                    "width": asset.width,
                    "height": asset.height,
                    "duration_sec": asset.duration_sec,
                    "source_media_id": asset.source_media_id,
                    "model_name": asset.model_name,
                    "prompt": asset.prompt,
                },
            },
        )

    async def _update_job(
        self,
        job_id: str,
        *,
        status: str | None = None,
        progress_pct: int | None = None,
        status_message: str | None = None,
        external_task_id: str | None = None,
        error_message: str | None = None,
        elapsed_sec: int = 0,
    ) -> MediaJob | None:
        factory = get_session_factory()
        async with factory() as db:
            job = await db.get(MediaJob, job_id)
            if not job:
                return None
            if status is not None:
                job.status = status
            if progress_pct is not None:
                job.progress_pct = progress_pct
            if status_message is not None:
                job.status_message = status_message
            if external_task_id is not None:
                job.external_task_id = external_task_id
            if error_message is not None:
                job.error_message = error_message
            if status in ("completed", "failed", "cancelled"):
                job.completed_at = utcnow()
            await db.commit()
            await db.refresh(job)
            await self._publish_update(job, elapsed_sec=elapsed_sec)
            return job

    async def _run_guarded(self, job_id: str) -> None:
        async with self._sem:
            if job_id in self._cancelled:
                return
            try:
                factory = get_session_factory()
                async with factory() as db:
                    job = await db.get(MediaJob, job_id)
                    if not job or job.status in ("completed", "cancelled"):
                        return
                    job_type = job.job_type
                    payload = json.loads(job.request_payload_json or "{}")
                    existing_ext_id = job.external_task_id
                    session_id = job.session_id
                    message_id = job.message_id
                    swipe_id = job.swipe_id
                    source_media_id = job.source_media_id

                if job_type == "image_gen":
                    await self._execute_image_job(
                        job_id=job_id,
                        session_id=session_id,
                        message_id=message_id,
                        swipe_id=swipe_id,
                        payload=payload,
                    )
                elif job_type == "video_gen":
                    await self._execute_video_job(
                        job_id=job_id,
                        session_id=session_id,
                        message_id=message_id,
                        swipe_id=swipe_id,
                        source_media_id=source_media_id,
                        existing_external_task_id=existing_ext_id,
                        payload=payload,
                    )
            except asyncio.CancelledError:
                return
            except Exception as exc:
                await self._update_job(
                    job_id,
                    status="failed",
                    status_message="生成失败",
                    error_message=str(exc)[:500],
                )

    async def _execute_image_job(
        self,
        *,
        job_id: str,
        session_id: str | None,
        message_id: str | None,
        swipe_id: str | None,
        payload: dict[str, Any],
    ) -> None:
        started = time.monotonic()
        model_air_id = str(payload.get("model_air_id") or "")
        reference_mode = str(payload.get("reference_mode") or "none")
        reference_source = str(payload.get("reference_source") or "character_avatar")
        reference_media_id = payload.get("reference_media_id")
        reference_strength = float(payload.get("reference_strength") or 0.72)
        ip_adapter_model = str(payload.get("ip_adapter_model") or "runware:55@2")
        ip_adapter_weight = float(payload.get("ip_adapter_weight") or 0.65)

        qwen_edit = is_qwen_edit_model(model_air_id)
        ref_image_path: Path | None = None
        if (reference_mode != "none" or qwen_edit) and model_air_id != "demo/warm-canvas":
            settings = get_settings()
            factory = get_session_factory()
            async with factory() as db:
                if reference_source == "media_asset" and reference_media_id:
                    ref_asset = await db.get(MediaAsset, str(reference_media_id))
                    if ref_asset and ref_asset.storage_path:
                        cand = (settings.media_dir / ref_asset.storage_path).resolve()
                        if cand.is_file():
                            ref_image_path = cand
                elif session_id:
                    sess = await db.get(ChatSession, session_id)
                    if sess and sess.character_id:
                        char = await db.get(Character, sess.character_id)
                        if char and char.avatar_path:
                            cand = (settings.media_dir / char.avatar_path).resolve()
                            if cand.is_file():
                                ref_image_path = cand

        effective_ref_mode = reference_mode if ref_image_path is not None else "none"
        if qwen_edit and ref_image_path is not None:
            mode_hint = "Qwen-Image-Edit 锁脸换装修图"
        else:
            mode_hint = {
                "img2img": f"参考角色立绘以图生图 (重绘 {reference_strength:.2f})",
                "ip_adapter": f"参考角色立绘外观 (IP-Adapter {ip_adapter_weight:.2f})",
                "both": f"以图生图+外观双锁定 ({reference_strength:.2f}/{ip_adapter_weight:.2f})",
            }.get(effective_ref_mode, "文生图")

        await self._update_job(
            job_id,
            status="submitting",
            progress_pct=20,
            status_message=f"正在向 Runware 提交{mode_hint} ({model_air_id})...",
            elapsed_sec=0,
        )

        gen = await generate_runware_image(
            model_air_id=model_air_id,
            positive_prompt=str(payload.get("positive_prompt") or ""),
            negative_prompt=str(payload.get("negative_prompt") or ""),
            loras=payload.get("loras") or [],
            width=int(payload.get("width") or 832),
            height=int(payload.get("height") or 1216),
            steps=int(payload.get("steps") or 28),
            cfg_scale=float(payload.get("cfg_scale") or 6.5),
            seed=payload.get("seed"),
            reference_image_path=ref_image_path,
            reference_mode=effective_ref_mode,
            reference_strength=reference_strength,
            ip_adapter_model=ip_adapter_model,
            ip_adapter_weight=ip_adapter_weight,
        )

        await self._update_job(
            job_id,
            status="downloading",
            progress_pct=88,
            status_message="正在落盘原图并生成缩略图...",
            elapsed_sec=int(time.monotonic() - started),
        )

        factory = get_session_factory()
        async with factory() as db:
            asset = MediaAsset(
                session_id=session_id,
                message_id=message_id,
                swipe_id=swipe_id,
                media_type="image",
                provider="demo" if model_air_id == "demo/warm-canvas" else "runware",
                storage_path=gen.storage_path,
                thumbnail_path=gen.thumbnail_path,
                mime_type=gen.mime_type,
                file_size_bytes=gen.file_size_bytes,
                width=gen.width,
                height=gen.height,
                model_name=model_air_id,
                prompt=str(payload.get("positive_prompt") or ""),
                negative_prompt=str(payload.get("negative_prompt") or ""),
                params_json=json.dumps(
                    {
                        "loras": payload.get("loras") or [],
                        "steps": payload.get("steps"),
                        "cfg_scale": payload.get("cfg_scale"),
                        "seed": gen.seed,
                        "reference_mode": effective_ref_mode,
                        "reference_strength": reference_strength if effective_ref_mode in ("img2img", "both") else None,
                        "ip_adapter_weight": ip_adapter_weight if effective_ref_mode in ("ip_adapter", "both") else None,
                    },
                    ensure_ascii=False,
                ),
                estimated_cost_usd=gen.estimated_cost_usd,
            )
            db.add(asset)
            await db.flush()

            job = await db.get(MediaJob, job_id)
            if job:
                job.status = "completed"
                job.progress_pct = 100
                job.status_message = "绘制完成"
                job.result_media_id = asset.id
                job.completed_at = utcnow()
            await db.commit()
            await db.refresh(asset)
            if job:
                await db.refresh(job)
                await self._publish_completed(job, asset)

    async def _execute_video_job(
        self,
        *,
        job_id: str,
        session_id: str | None,
        message_id: str | None,
        swipe_id: str | None,
        source_media_id: str | None,
        existing_external_task_id: str | None,
        payload: dict[str, Any],
    ) -> None:
        started = time.monotonic()
        settings = get_settings()
        model = str(payload.get("model") or "wan-22-spicy")
        motion_prompt = str(payload.get("motion_prompt") or "")
        duration_sec = int(payload.get("duration_sec") or 5)
        aspect_ratio = payload.get("aspect_ratio")

        # Resolve source image metadata
        source_storage_path: str | None = None
        source_thumb_path: str | None = None
        source_width: int | None = None
        source_height: int | None = None
        if source_media_id:
            factory = get_session_factory()
            async with factory() as db:
                src = await db.get(MediaAsset, source_media_id)
                if src:
                    source_storage_path = src.storage_path
                    source_thumb_path = src.thumbnail_path or src.storage_path
                    source_width = src.width
                    source_height = src.height

        external_task_id = existing_external_task_id
        video_url: str | None = None
        cost_usd = 0.0

        if not external_task_id:
            if not source_storage_path:
                raise ValueError("未找到用于转视频的源图片资产")

            await self._update_job(
                job_id,
                status="preparing",
                progress_pct=10,
                status_message="正在读取本地图片并编码为安全 Data URI...",
                elapsed_sec=int(time.monotonic() - started),
            )
            src_abs = (settings.media_dir / source_storage_path).resolve()
            data_uri = await asyncio.to_thread(prepare_source_image_data_uri, src_abs)

            await self._update_job(
                job_id,
                status="submitting",
                progress_pct=18,
                status_message=f"正在向 NanoGPT 提交 {model} 图生视频任务...",
                elapsed_sec=int(time.monotonic() - started),
            )
            resolved_aspect = aspect_ratio or infer_video_aspect_ratio(source_width, source_height)
            external_task_id, immediate_url = await submit_nanogpt_video(
                model=model,
                motion_prompt=motion_prompt,
                image_data_uri=data_uri,
                duration_sec=duration_sec,
                aspect_ratio=resolved_aspect,
            )
            await self._update_job(
                job_id,
                status="polling",
                progress_pct=22,
                status_message=f"{model} 已入队，等待渲染...",
                external_task_id=external_task_id,
                elapsed_sec=int(time.monotonic() - started),
            )
            video_url = immediate_url

        # Adaptive backoff polling loop (3s for first 30s, then 5s up to 10 min)
        consecutive_transient_errors = 0
        while not video_url:
            if job_id in self._cancelled:
                return
            elapsed = time.monotonic() - started
            if elapsed > VIDEO_POLL_TIMEOUT_SECONDS:
                raise TimeoutError(f"{model} 视频渲染超过 10 分钟超时")

            sleep_sec = 3.0 if elapsed < 30.0 else 5.0
            await asyncio.sleep(sleep_sec)

            poll = await poll_nanogpt_video_status(
                external_task_id=external_task_id,
                model=model,
            )
            elapsed_int = int(time.monotonic() - started)
            if poll.transient_error:
                consecutive_transient_errors += 1
                if consecutive_transient_errors >= 6:
                    raise RuntimeError(poll.error_message or "连续多次轮询视频状态失败")
                await self._update_job(
                    job_id,
                    status="polling",
                    status_message=f"{model} 渲染中 · {elapsed_int}s（网络重连 {consecutive_transient_errors}/6）",
                    elapsed_sec=elapsed_int,
                )
                continue
            consecutive_transient_errors = 0
            if poll.state == "completed" and poll.video_url:
                video_url = poll.video_url
                cost_usd = poll.cost_usd
                break
            if poll.state == "failed":
                raise RuntimeError(poll.error_message or "远端视频渲染失败")

            # Estimate smooth visual progress if provider omits percentage
            sim_pct = min(90, max(poll.progress_pct, 22 + int(elapsed_int * 0.6)))
            await self._update_job(
                job_id,
                status="polling",
                progress_pct=sim_pct,
                status_message=f"{model} 渲染中 · {elapsed_int}s",
                elapsed_sec=elapsed_int,
            )

        await self._update_job(
            job_id,
            status="downloading",
            progress_pct=92,
            status_message="渲染完成，正在经代理下载 MP4 并提取首帧封面...",
            elapsed_sec=int(time.monotonic() - started),
        )
        dl = await download_video_to_media(
            video_url=video_url,
            fallback_poster_rel_path=source_thumb_path,
            duration_sec=float(duration_sec),
        )

        factory = get_session_factory()
        async with factory() as db:
            asset = MediaAsset(
                session_id=session_id,
                message_id=message_id,
                swipe_id=swipe_id,
                source_media_id=source_media_id,
                media_type="video",
                provider="nanogpt_video",
                storage_path=dl.storage_path,
                thumbnail_path=dl.thumbnail_path,
                mime_type=dl.mime_type,
                file_size_bytes=dl.file_size_bytes,
                width=source_width,
                height=source_height,
                duration_sec=dl.duration_sec,
                model_name=model,
                prompt=motion_prompt,
                params_json=json.dumps(
                    {"duration_sec": duration_sec, "aspect_ratio": aspect_ratio},
                    ensure_ascii=False,
                ),
                estimated_cost_usd=cost_usd,
            )
            db.add(asset)
            await db.flush()

            job = await db.get(MediaJob, job_id)
            if job:
                job.status = "completed"
                job.progress_pct = 100
                job.status_message = "视频生成完成"
                job.result_media_id = asset.id
                job.completed_at = utcnow()
            await db.commit()
            await db.refresh(asset)
            if job:
                await db.refresh(job)
                await self._publish_completed(job, asset)


_job_manager: MediaJobManager | None = None


def get_media_job_manager() -> MediaJobManager:
    global _job_manager
    if _job_manager is None:
        _job_manager = MediaJobManager()
    return _job_manager
