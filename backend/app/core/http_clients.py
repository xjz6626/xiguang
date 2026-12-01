"""Strictly isolated HTTP client registry.

External paid APIs (NanoGPT, Runware, Groq, OpenRouter) MUST use `get_proxied_client()`,
which explicitly routes through `OUTBOUND_PROXY_URL` (e.g. http://127.0.0.1:7897) and
ignores ambient environment variables (`trust_env=False`).

Local GPU workers (IndexTTS-2.5) and direct external services (edge-tts) MUST use
`get_direct_client()` (`proxy=None`, `trust_env=False`), preventing accidental proxy
leakage on Fedora workstations with system-wide proxy variables.
"""

from __future__ import annotations

import asyncio
from urllib.parse import urlparse

import httpx

from app.core.config import Settings, get_settings


class HTTPClientRegistry:
    def __init__(self, settings: Settings | None = None) -> None:
        self._settings = settings or get_settings()
        self._proxied: httpx.AsyncClient | None = None
        self._direct: httpx.AsyncClient | None = None

    @property
    def proxy_url(self) -> str | None:
        raw = (self._settings.outbound_proxy_url or "").strip()
        return raw or None

    def get_proxied_client(self) -> httpx.AsyncClient:
        if self._proxied is None or self._proxied.is_closed:
            self._proxied = httpx.AsyncClient(
                proxy=self.proxy_url,
                trust_env=False,
                http2=True,
                follow_redirects=True,
                timeout=httpx.Timeout(connect=15.0, read=180.0, write=60.0, pool=15.0),
            )
        return self._proxied

    def get_direct_client(self) -> httpx.AsyncClient:
        if self._direct is None or self._direct.is_closed:
            self._direct = httpx.AsyncClient(
                proxy=None,
                trust_env=False,
                http2=False,
                follow_redirects=True,
                timeout=httpx.Timeout(connect=10.0, read=120.0, write=30.0, pool=10.0),
            )
        return self._direct

    async def check_proxy_reachable(self, timeout_sec: float = 1.5) -> tuple[bool, str]:
        """Verify TCP reachability of the local outbound proxy (e.g. 127.0.0.1:7897)."""
        url = self.proxy_url
        if not url:
            return True, "未配置代理（直连模式）"
        parsed = urlparse(url)
        host = parsed.hostname or "127.0.0.1"
        port = parsed.port or (443 if parsed.scheme == "https" else 80)
        try:
            reader, writer = await asyncio.wait_for(
                asyncio.open_connection(host, port),
                timeout=timeout_sec,
            )
            writer.close()
            await writer.wait_closed()
            return True, f"代理端口 {host}:{port} 可达"
        except Exception as exc:
            return False, f"代理端口 {host}:{port} 不可达 ({type(exc).__name__})"

    async def reset_proxied_client(self) -> None:
        """Close and clear cached proxied client so updated proxy URLs apply immediately."""
        if self._proxied is not None and not self._proxied.is_closed:
            await self._proxied.aclose()
        self._proxied = None

    async def aclose(self) -> None:
        if self._proxied is not None and not self._proxied.is_closed:
            await self._proxied.aclose()
        if self._direct is not None and not self._direct.is_closed:
            await self._direct.aclose()
        self._proxied = None
        self._direct = None


_registry: HTTPClientRegistry | None = None


def get_http_registry() -> HTTPClientRegistry:
    global _registry
    if _registry is None:
        _registry = HTTPClientRegistry()
    return _registry


def get_proxied_client() -> httpx.AsyncClient:
    return get_http_registry().get_proxied_client()


def get_direct_client() -> httpx.AsyncClient:
    return get_http_registry().get_direct_client()
