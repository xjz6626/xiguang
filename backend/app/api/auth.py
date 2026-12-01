"""Lightweight single-user PIN authentication endpoints."""

from __future__ import annotations

from fastapi import APIRouter, HTTPException, Request, Response, status

from app.core.config import get_settings
from app.core.security import (
    clear_session_cookie,
    is_request_authenticated,
    issue_session_cookie,
    verify_pin,
)
from app.schemas import AuthStatusResponse, PinUnlockRequest

router = APIRouter(prefix="/auth", tags=["auth"])


@router.get("/status", response_model=AuthStatusResponse)
async def auth_status(request: Request) -> AuthStatusResponse:
    settings = get_settings()
    return AuthStatusResponse(
        pin_enabled=settings.pin_enabled,
        authenticated=is_request_authenticated(request, settings),
    )


@router.post("/unlock", response_model=AuthStatusResponse)
async def unlock_with_pin(
    body: PinUnlockRequest,
    request: Request,
    response: Response,
) -> AuthStatusResponse:
    settings = get_settings()
    if not verify_pin(body.pin, settings):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={"code": "INVALID_PIN", "message": "PIN 码不正确，请重试"},
        )
    if settings.pin_enabled:
        issue_session_cookie(response, request, settings)
    return AuthStatusResponse(pin_enabled=settings.pin_enabled, authenticated=True)


@router.post("/lock", response_model=AuthStatusResponse)
async def lock_session(response: Response) -> AuthStatusResponse:
    settings = get_settings()
    clear_session_cookie(response)
    return AuthStatusResponse(
        pin_enabled=settings.pin_enabled,
        authenticated=not settings.pin_enabled,
    )
