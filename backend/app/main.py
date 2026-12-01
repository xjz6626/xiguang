"""FastAPI application entry point with WAL initialization, PIN-protected /media, and production SPA hosting."""

from __future__ import annotations

import asyncio
from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from sqlalchemy import select

from app.api.router import api_router
from app.core.config import PROJECT_ROOT, get_settings
from app.core.database import dispose_engine, get_session_factory, init_db
from app.core.http_clients import get_http_registry
from app.core.security import require_unlocked
from app.models import VoiceProfile
from app.services.job_manager import get_media_job_manager
from app.services.runtime_config import load_runtime_overrides_into_settings
from app.services.seed import ensure_starter_data
from app.services.tts_router import get_voice_router


async def _background_indextts_preload() -> None:
    settings = get_settings()
    factory = get_session_factory()
    ref_abs = None
    try:
        async with factory() as db:
            vp = (
                await db.execute(
                    select(VoiceProfile)
                    .where(VoiceProfile.indextts_ref_audio_path.is_not(None))
                    .limit(1)
                )
            ).scalar_one_or_none()
            if vp and vp.indextts_ref_audio_path:
                ref_abs = (settings.media_dir / vp.indextts_ref_audio_path).resolve()
        await get_voice_router().indextts.warmup(ref_audio_path=ref_abs)
    except Exception:
        pass


@asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncGenerator[None, None]:
    settings = get_settings()
    settings.ensure_directories()
    await init_db()
    factory = get_session_factory()
    async with factory() as db:
        await load_runtime_overrides_into_settings(db, settings)
        await ensure_starter_data(db)
    await get_media_job_manager().recover_pending_jobs()
    preload_task: asyncio.Task[None] | None = None
    if settings.indextts_preload_on_startup and settings.tts_engine == "indextts":
        preload_task = asyncio.create_task(_background_indextts_preload())
    yield
    if preload_task and not preload_task.done():
        preload_task.cancel()
    await get_media_job_manager().shutdown()
    await get_voice_router().indextts.unload()
    await get_http_registry().aclose()
    await dispose_engine()


def create_app() -> FastAPI:
    settings = get_settings()
    app = FastAPI(
        title="DoAI · Private 4-in-1 RP Workbench",
        version="1.0.0",
        lifespan=lifespan,
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origin_list,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    app.include_router(api_router)

    @app.get("/media/{file_path:path}", dependencies=[Depends(require_unlocked)])
    async def serve_protected_media(file_path: str) -> FileResponse:
        """Serve local /media assets with PIN protection and Range header support."""
        media_root = settings.media_dir.resolve()
        candidate = (media_root / file_path).resolve()
        try:
            candidate.relative_to(media_root)
        except ValueError as exc:
            raise HTTPException(status_code=403, detail="Forbidden path") from exc
        if not candidate.is_file():
            raise HTTPException(status_code=404, detail="Media asset not found")
        return FileResponse(candidate)

    # Single-origin production SPA + PWA hosting when frontend/dist is built
    frontend_dist = (PROJECT_ROOT / "frontend" / "dist").resolve()
    index_html = frontend_dist / "index.html"
    assets_dir = frontend_dist / "assets"
    if index_html.is_file():
        if assets_dir.is_dir():
            app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="spa-assets")

        @app.get("/{full_path:path}")
        async def serve_spa_or_pwa_file(full_path: str) -> FileResponse:
            if full_path.startswith("api/") or full_path.startswith("media/"):
                raise HTTPException(status_code=404, detail="Not found")
            if full_path:
                candidate = (frontend_dist / full_path).resolve()
                try:
                    candidate.relative_to(frontend_dist)
                    if candidate.is_file():
                        return FileResponse(candidate)
                except ValueError:
                    pass
            return FileResponse(index_html)

    return app


app = create_app()
