"""Lightweight single-user PIN lock with signed HttpOnly cookie sessions."""

from __future__ import annotations

import hashlib
import hmac

from fastapi import HTTPException, Request, Response, status
from itsdangerous import BadSignature, SignatureExpired, URLSafeTimedSerializer

from app.core.config import Settings, get_settings

SESSION_COOKIE_NAME = "rp_workbench_session"
_TOKEN_SALT = "doai-rp-pin-session-v1"


def _serializer(settings: Settings) -> URLSafeTimedSerializer:
    return URLSafeTimedSerializer(settings.app_secret_key, salt=_TOKEN_SALT)


def _pin_digest(pin: str) -> str:
    return hashlib.sha256(pin.encode("utf-8")).hexdigest()[:16]


def verify_pin(candidate: str, settings: Settings | None = None) -> bool:
    cfg = settings or get_settings()
    if not cfg.pin_enabled:
        return True
    return hmac.compare_digest(candidate.strip(), cfg.app_pin.strip())


def issue_session_cookie(response: Response, request: Request, settings: Settings | None = None) -> None:
    cfg = settings or get_settings()
    payload = {"ok": True, "ph": _pin_digest(cfg.app_pin.strip())}
    token = _serializer(cfg).dumps(payload)
    forwarded_proto = request.headers.get("x-forwarded-proto", "")
    is_https = request.url.scheme == "https" or forwarded_proto.lower() == "https"
    response.set_cookie(
        key=SESSION_COOKIE_NAME,
        value=token,
        max_age=cfg.app_session_max_age_seconds,
        httponly=True,
        samesite="lax",
        secure=is_https,
        path="/",
    )


def clear_session_cookie(response: Response) -> None:
    response.delete_cookie(key=SESSION_COOKIE_NAME, path="/")


def is_request_authenticated(request: Request, settings: Settings | None = None) -> bool:
    cfg = settings or get_settings()
    if not cfg.pin_enabled:
        return True
    raw_token = request.cookies.get(SESSION_COOKIE_NAME)
    if not raw_token:
        return False
    try:
        data = _serializer(cfg).loads(raw_token, max_age=cfg.app_session_max_age_seconds)
    except (BadSignature, SignatureExpired):
        return False
    if not isinstance(data, dict) or not data.get("ok"):
        return False
    return hmac.compare_digest(str(data.get("ph", "")), _pin_digest(cfg.app_pin.strip()))


async def require_unlocked(request: Request) -> None:
    if not is_request_authenticated(request):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={"code": "PIN_REQUIRED", "message": "工作台已锁定，请输入 PIN 解锁"},
        )
