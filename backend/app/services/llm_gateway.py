"""NanoGPT OpenAI-compatible SSE Streaming Gateway with usage & cache-hit accounting."""

from __future__ import annotations

import asyncio
import json
from collections.abc import AsyncGenerator
from dataclasses import dataclass
from typing import Any

import httpx

from app.core.config import Settings, get_settings
from app.core.http_clients import get_proxied_client

# Reference per-1M-token pricing (USD): (input, cached_input, output)
# Users can override/extend later; provides transparent local cost estimation.
MODEL_PRICING_PER_1M: dict[str, tuple[float, float, float]] = {
    "claude-sonnet-4.6": (3.00, 0.30, 15.00),
    "claude-sonnet-4.5": (3.00, 0.30, 15.00),
    "claude-sonnet": (3.00, 0.30, 15.00),
    "claude-opus-4.6": (15.00, 1.50, 75.00),
    "claude-opus": (15.00, 1.50, 75.00),
    "claude-haiku": (0.80, 0.08, 4.00),
    "deepseek-v3.2": (0.27, 0.07, 1.10),
    "deepseek-v4.1-flash": (0.18, 0.05, 0.72),
    "deepseek-v4": (0.28, 0.07, 1.10),
    "deepseek-chat": (0.27, 0.07, 1.10),
    "deepseek-r1": (0.55, 0.14, 2.19),
    "glm-5": (0.40, 0.10, 1.60),
    "glm-4.6": (0.35, 0.09, 1.40),
    "kimi": (0.50, 0.12, 2.00),
    "grok": (3.00, 0.75, 15.00),
    "gpt-4o": (2.50, 1.25, 10.00),
    "gpt-4o-mini": (0.15, 0.075, 0.60),
    "gemini-2.5-pro": (1.25, 0.31, 10.00),
    "gemini-2.5-flash": (0.15, 0.0375, 0.60),
    "demo/warm-preview": (0.0, 0.0, 0.0),
}

DEFAULT_PRICING = (1.50, 0.30, 6.00)

RECOMMENDED_NANOGPT_MODELS: list[dict[str, Any]] = [
    {"id": "deepseek/deepseek-v3.2", "label": "DeepSeek V3.2 (高性价比 · 中文强 · 前缀缓存)", "supports_cache_control": False},
    {"id": "deepseek/deepseek-v4.1-flash-uncensored", "label": "DeepSeek V4.1 Flash Uncensored (无审查 · 极速 RP)", "supports_cache_control": False},
    {"id": "xai/grok-4-fast-non-reasoning", "label": "Grok 4 Fast (xAI 独立接口 · 极速无审查)", "supports_cache_control": False},
    {"id": "xai/grok-3", "label": "Grok 3 (xAI 独立接口 · 强叙事)", "supports_cache_control": False},
    {"id": "anthropic/claude-sonnet-4.6", "label": "Claude Sonnet 4.6 (强文笔 · 显式断点缓存)", "supports_cache_control": True},
    {"id": "anthropic/claude-opus-4.6", "label": "Claude Opus 4.6 (顶级叙事 · 显式断点缓存)", "supports_cache_control": True},
    {"id": "deepseek/deepseek-v3.2:thinking", "label": "DeepSeek V3.2 Thinking (深度思考 · <think> 胶囊)", "supports_cache_control": False},
    {"id": "TEE/glm-5.3-uncensored", "label": "GLM 5.3 Uncensored (无审查 · 中文长篇)", "supports_cache_control": False},
    {"id": "moonshotai/kimi-latest", "label": "Kimi Latest (超长上下文 · 细腻中文)", "supports_cache_control": False},
    {"id": "deepseek-chat", "label": "DeepSeek Chat (经典兼容 · 稳定)", "supports_cache_control": False},
    {"id": "demo/warm-preview", "label": "本地体验模拟 (无需 API Key · 演示全套排版)", "supports_cache_control": False},
]


def resolve_llm_provider(
    model_name: str,
    settings: Settings | None = None,
) -> tuple[str, str, str, str]:
    """Resolve `(base_url, api_key, upstream_model_name, provider_label)` for a given model ID.

    Routing rules:
    - `xai/<model>` ALWAYS routes to xAI Grok API (`xai_base_url` + `xai_api_key`) with `xai/` stripped.
    - Bare `grok...` (no slash) routes to xAI Grok API whenever `xai_api_key` is configured.
    - All other models route to NanoGPT (`nanogpt_base_url` + `nanogpt_api_key`).
    """
    cfg = settings or get_settings()
    raw = (model_name or "").strip()
    low = raw.lower()
    xai_key = cfg.xai_api_key.strip()
    xai_base = (cfg.xai_base_url.strip() or "https://api.x.ai/v1").rstrip("/")

    if low.startswith("xai/"):
        upstream = raw[4:].strip()
        return xai_base, xai_key, upstream, "xAI Grok"
    if "/" not in raw and low.startswith("grok") and xai_key:
        return xai_base, xai_key, raw, "xAI Grok"

    return cfg.nanogpt_base_url.rstrip("/"), cfg.nanogpt_api_key.strip(), raw, "NanoGPT"


@dataclass(slots=True)
class UsageStats:
    prompt_tokens: int = 0
    cached_tokens: int = 0
    completion_tokens: int = 0
    cache_hit_ratio: float = 0.0
    estimated_cost_usd: float = 0.0


@dataclass(slots=True)
class StreamEvent:
    kind: str  # reasoning_delta | content_delta | usage | done | error
    text: str = ""
    usage: UsageStats | None = None
    finish_reason: str | None = None
    error_code: str | None = None


def estimate_cost_usd(
    model_name: str,
    prompt_tokens: int,
    cached_tokens: int,
    completion_tokens: int,
) -> float:
    lower = (model_name or "").lower()
    in_price, cached_price, out_price = DEFAULT_PRICING
    for key, triple in MODEL_PRICING_PER_1M.items():
        if key in lower:
            in_price, cached_price, out_price = triple
            break
    uncached_prompt = max(0, prompt_tokens - cached_tokens)
    cost = (
        (uncached_prompt * in_price)
        + (cached_tokens * cached_price)
        + (completion_tokens * out_price)
    ) / 1_000_000.0
    return round(cost, 6)


def parse_usage_payload(usage_obj: dict[str, Any], model_name: str) -> UsageStats:
    prompt_tokens = int(usage_obj.get("prompt_tokens") or usage_obj.get("input_tokens") or 0)
    completion_tokens = int(usage_obj.get("completion_tokens") or usage_obj.get("output_tokens") or 0)

    # Normalize cached tokens across OpenAI, DeepSeek, and Anthropic-via-NanoGPT formats
    cached_tokens = 0
    details = usage_obj.get("prompt_tokens_details")
    if isinstance(details, dict) and details.get("cached_tokens") is not None:
        cached_tokens = int(details["cached_tokens"])
    elif usage_obj.get("prompt_cache_hit_tokens") is not None:
        cached_tokens = int(usage_obj["prompt_cache_hit_tokens"])
    elif usage_obj.get("cache_read_input_tokens") is not None:
        cached_tokens = int(usage_obj["cache_read_input_tokens"])

    cached_tokens = min(cached_tokens, prompt_tokens) if prompt_tokens > 0 else cached_tokens
    ratio = round(cached_tokens / prompt_tokens, 4) if prompt_tokens > 0 else 0.0
    cost = estimate_cost_usd(model_name, prompt_tokens, cached_tokens, completion_tokens)
    return UsageStats(
        prompt_tokens=prompt_tokens,
        cached_tokens=cached_tokens,
        completion_tokens=completion_tokens,
        cache_hit_ratio=ratio,
        estimated_cost_usd=cost,
    )


class StreamCancellationRegistry:
    """Tracks in-flight SSE generation tasks so users can abort mid-stream cleanly."""

    def __init__(self) -> None:
        self._events: dict[str, asyncio.Event] = {}

    def register(self, swipe_id: str) -> asyncio.Event:
        ev = asyncio.Event()
        self._events[swipe_id] = ev
        return ev

    def cancel(self, swipe_id: str) -> bool:
        ev = self._events.get(swipe_id)
        if ev is not None:
            ev.set()
            return True
        return False

    def unregister(self, swipe_id: str) -> None:
        self._events.pop(swipe_id, None)


_cancellation_registry = StreamCancellationRegistry()


def get_cancellation_registry() -> StreamCancellationRegistry:
    return _cancellation_registry


async def _stream_demo_preview(
    messages: list[dict[str, Any]],
    cancel_event: asyncio.Event,
    estimated_prompt_tokens: int,
) -> AsyncGenerator[StreamEvent, None]:
    """Deterministic local warm-editorial RP preview stream (only used if demo/warm-preview selected)."""
    last_user = ""
    for msg in reversed(messages):
        if msg.get("role") == "user":
            content = msg.get("content", "")
            last_user = content if isinstance(content, str) else ""
            break

    snippet = last_user.strip()[:28] or "刚才的安静"
    demo_think = (
        f"对方提到了「{snippet}」，此刻客厅灯光偏暖，适合保持轻微的试探与亲近感，"
        "同时用细节动作衬托夜晚的私密氛围，并在结尾更新状态卡片。"
    )
    demo_chunks = [
        "*暖黄色的台灯斜斜落在她微红的耳尖上，她放下手中微温的瓷杯，指尖沿着杯口轻轻摩挲了一圈，随后抬眸望向你。*\n\n",
        f"“你刚刚说起‘{snippet}’的时候，神情比平时认真得多呢。”\n\n",
        "*她略微倾身靠近了一些，身上带着淡淡的晚香玉与微醺的果酒香气，尾音放得极轻。* ",
        "“其实……我一直都在等你这一句。今晚外面风这么凉，别急着走，好吗？”\n\n",
        "(心底其实早已悄悄松了一口气，指尖却还诚实地微微蜷缩着)\n\n",
        '<status>\n{"affinity": 78, "intimacy": 64, "mood": "微醺试探", "outfit": "酒红色丝绒吊带长裙", "location": "暖光客厅 · 落地窗边", "emo_vector": [0.30, 0.0, 0.0, 0.22, 0.0, 0.05, 0.18, 0.25], "emo_alpha": 0.76}\n</status>',
    ]

    for i in range(0, len(demo_think), 8):
        if cancel_event.is_set():
            yield StreamEvent(kind="done", finish_reason="cancelled")
            return
        yield StreamEvent(kind="reasoning_delta", text=demo_think[i : i + 8])
        await asyncio.sleep(0.025)

    for chunk in demo_chunks:
        for i in range(0, len(chunk), 6):
            if cancel_event.is_set():
                yield StreamEvent(kind="done", finish_reason="cancelled")
                return
            yield StreamEvent(kind="content_delta", text=chunk[i : i + 6])
            await asyncio.sleep(0.02)

    # Simulate realistic prefix cache hit ratio on multi-turn demo conversations
    history_turns = max(1, len(messages) - 1)
    cached_sim = int(estimated_prompt_tokens * (0.86 if history_turns >= 2 else 0.0))
    usage = UsageStats(
        prompt_tokens=max(120, estimated_prompt_tokens),
        cached_tokens=cached_sim,
        completion_tokens=168,
        cache_hit_ratio=round(cached_sim / max(120, estimated_prompt_tokens), 4),
        estimated_cost_usd=0.0,
    )
    yield StreamEvent(kind="usage", usage=usage)
    yield StreamEvent(kind="done", finish_reason="stop")


async def stream_chat_completion(
    *,
    messages: list[dict[str, Any]],
    model_name: str,
    temperature: float = 0.85,
    top_p: float = 0.95,
    max_tokens: int = 1200,
    cancel_event: asyncio.Event | None = None,
    estimated_prompt_tokens: int = 0,
    settings: Settings | None = None,
    client: httpx.AsyncClient | None = None,
) -> AsyncGenerator[StreamEvent, None]:
    """Stream SSE deltas from NanoGPT via the strictly proxied HTTP client."""
    cfg = settings or get_settings()
    stop_flag = cancel_event or asyncio.Event()

    if model_name == "demo/warm-preview":
        async for ev in _stream_demo_preview(messages, stop_flag, estimated_prompt_tokens):
            yield ev
        return

    base_url, api_key, upstream_model, provider_label = resolve_llm_provider(model_name, cfg)
    if not api_key:
        missing_hint = (
            "未配置 xAI Grok API Key。请在右侧「设置」面板填入你的 Grok API Key。"
            if provider_label == "xAI Grok"
            else "未配置 NANOGPT_API_KEY。请在右侧「设置」面板填入密钥，或切换至「本地体验模拟」测试界面。"
        )
        yield StreamEvent(
            kind="error",
            error_code="MISSING_API_KEY",
            text=missing_hint,
        )
        return

    http_client = client or get_proxied_client()
    endpoint = f"{base_url}/chat/completions"
    payload: dict[str, Any] = {
        "model": upstream_model,
        "messages": messages,
        "temperature": temperature,
        "top_p": top_p,
        "max_tokens": max_tokens,
        "stream": True,
        "stream_options": {"include_usage": True},
    }
    headers = {
        "Authorization": f"Bearer {api_key}",
        "Content-Type": "application/json",
        "Accept": "text/event-stream",
    }

    finish_reason: str | None = None
    last_usage: UsageStats | None = None

    try:
        async with http_client.stream("POST", endpoint, headers=headers, json=payload) as resp:
            if resp.status_code >= 400:
                body_bytes = await resp.aread()
                body_preview = body_bytes.decode("utf-8", errors="replace")[:320]
                yield StreamEvent(
                    kind="error",
                    error_code=f"UPSTREAM_HTTP_{resp.status_code}",
                    text=f"{provider_label} 返回状态码 {resp.status_code}: {body_preview}",
                )
                return

            async for raw_line in resp.aiter_lines():
                if stop_flag.is_set():
                    finish_reason = "cancelled"
                    break
                line = raw_line.strip()
                if not line or line.startswith(":"):
                    continue
                if not line.startswith("data:"):
                    continue
                data_str = line[5:].strip()
                if data_str == "[DONE]":
                    break

                try:
                    chunk = json.loads(data_str)
                except json.JSONDecodeError:
                    continue

                if isinstance(chunk.get("usage"), dict):
                    last_usage = parse_usage_payload(chunk["usage"], model_name)

                choices = chunk.get("choices")
                if not isinstance(choices, list) or not choices:
                    continue
                choice0 = choices[0]
                if choice0.get("finish_reason"):
                    finish_reason = str(choice0["finish_reason"])

                delta = choice0.get("delta") or {}
                reasoning_piece = delta.get("reasoning_content") or delta.get("reasoning")
                if isinstance(reasoning_piece, str) and reasoning_piece:
                    yield StreamEvent(kind="reasoning_delta", text=reasoning_piece)

                content_piece = delta.get("content")
                if isinstance(content_piece, str) and content_piece:
                    yield StreamEvent(kind="content_delta", text=content_piece)

    except httpx.ProxyError as exc:
        yield StreamEvent(
            kind="error",
            error_code="PROXY_ERROR",
            text=f"代理 {cfg.outbound_proxy_url} 连接失败，请确认本地代理端口已开启 ({exc})",
        )
        return
    except httpx.TimeoutException:
        yield StreamEvent(
            kind="error",
            error_code="UPSTREAM_TIMEOUT",
            text="NanoGPT 响应超时，已保留已接收的部分文本。",
        )
        return
    except httpx.HTTPError as exc:
        yield StreamEvent(
            kind="error",
            error_code="UPSTREAM_NETWORK_ERROR",
            text=f"上游网络请求异常: {exc}",
        )
        return

    if last_usage is not None:
        yield StreamEvent(kind="usage", usage=last_usage)
    yield StreamEvent(kind="done", finish_reason=finish_reason or "stop")
