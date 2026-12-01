"""Top-level API router aggregating all /api/v1 domain routers."""

from __future__ import annotations

from fastapi import APIRouter

from app.api.auth import router as auth_router
from app.api.characters import router as characters_router
from app.api.lorebooks import router as lorebooks_router
from app.api.media import router as media_router
from app.api.sessions import router as sessions_router
from app.api.system import router as system_router

api_router = APIRouter(prefix="/api/v1")
api_router.include_router(system_router)
api_router.include_router(auth_router)
api_router.include_router(characters_router)
api_router.include_router(lorebooks_router)
api_router.include_router(media_router)
api_router.include_router(sessions_router)
