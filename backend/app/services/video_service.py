"""NanoGPT Spicy Image-to-Video (wan-22-spicy / ltx-2.3-spicy) async submission & polling adapter.

All external calls strictly use `get_proxied_client()` (http://127.0.0.1:7897).
Local source images are normalized and encoded to Base64 Data URIs so private LAN hosts
never need public exposure.
"""

from __future__ import annotations

import asyncio
import base64
import io
import shutil
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from typing import Any

import httpx
from PIL import Image

from app.core.config import Settings, get_settings
from app.core.http_clients import get_proxied_client
from app.models.base import new_id

NANOGPT_ORIGIN = "https://nano-gpt.com"
NANOGPT_VIDEO_SUBMIT_URL = f"{NANOGPT_ORIGIN}/api/generate-video"
NANOGPT_VIDEO_STATUS_URL = f"{NANOGPT_ORIGIN}/api/generate-video/status"


def _normalize_nanogpt_video_url(url: str | None) -> str | None:
    if not url:
        return None
    u = str(url).strip()
    if u.startswith("/"):
        return f"{NANOGPT_ORIGIN}{u}"
    return u

SPICY_VIDEO_MODELS: list[dict[str, Any]] = [
    {
        "id": "wan-22-spicy",
        "label": "Wan 2.2 Spicy (细腻自然动态 · 推荐)",
        "default_duration": 5,
    },
    {
        "id": "ltx-2.3-spicy",
        "label": "LTX 2.3 Spicy (高速电影镜头)",
        "default_duration": 5,
    },
]


@dataclass(slots=True)
class VideoPollResult:
    state: str  # processing | completed | failed
    progress_pct: int = 0
    video_url: str | None = None
    error_message: str | None = None
    cost_usd: float = 0.0
    transient_error: bool = False


def infer_video_aspect_ratio(width: int | None, height: int | None) -> str | None:
    """Match source image dimensions to the closest standard video aspect ratio so frames never stretch."""
    if not width or not height or width <= 0 or height <= 0:
        return None
    ratio = width / height
    if ratio <= 0.68:
        return "9:16"
    if ratio < 0.90:
        return "3:4"
    if ratio <= 1.12:
        return "1:1"
    if ratio < 1.50:
        return "4:3"
    return "16:9"


_VIDEO_MOTION_SYS_PROMPT = (
    "You are an expert Image-to-Video motion director for uncensored adult video diffusion models "
    "(Wan Spicy / LTX Spicy). Given the current RP scene action and the source image description, "
    "write ONE vivid, concise English motion prompt (40 to 90 words) describing ONLY what MOVES "
    "over the next 5 to 8 seconds.\n"
    "RULES:\n"
    "1. Focus strictly on physical motion: breathing, chest rise/fall, rhythmic body movement, hair sway, "
    "fabric slipping, sweat glistening, eye contact, lip parting, expressions, and smooth camera motion "
    "(e.g. 'slow intimate push-in', 'gentle handheld sway').\n"
    "1b. MOTION MUST MATCH THE IMAGE'S INTENSITY: if the source frame shows a sex act, describe that act's "
    "rhythmic movement (thrusting, bobbing, grinding), not gentle breathing; reserve breathing-and-hair-sway "
    "motion for frames that are genuinely just intimate. Name which body part moves and what it moves against.\n"
    "2. DO NOT waste words re-describing static character appearance or background already frozen in the source image.\n"
    "3. Keep the EXACT level of intimacy and sexual explicitness of the RP scene — describe physical acts, "
    "undressing, or sensual movements plainly and fluidly; never soften or euphemize. Consensual adult fiction.\n"
    "4. Keep motion physically coherent and continuous for a 5-8s clip (avoid sudden scene cuts or teleporting). "
    "Describe ONE continuous action that loops naturally — these models render a single short motion best, "
    "so never chain two different acts or a climax-then-recovery into one clip.\n"
    "5. NO booru tags, NO comma-separated keyword lists, NO quality buzzwords ('masterpiece', '8k'), NO explanations.\n"
    "6. Output STRICT JSON ONLY with keys: motion_prompt (string), suggested_duration_sec (5 or 8)."
)


async def enhance_video_motion_prompt_with_nanogpt(
    *,
    visual_cue: str = "",
    source_image_prompt: str = "",
    model: str = "wan-22-spicy",
    extra_instructions: str = "",
    settings: Settings | None = None,
    client: httpx.AsyncClient | None = None,
) -> tuple[str, int, bool]:
    """Generate a tailored Image-to-Video motion prompt from the RP turn & source image via NanoGPT fast model."""
    import json
    import re

    from app.services.llm_gateway import resolve_llm_provider

    cfg = settings or get_settings()
    fallback = (
        "Natural fluid body motion matching the scene in the image, lifelike physics, "
        "realistic facial expressions, and subtle continuous camera movement."
    )
    base_url, api_key, upstream_model, _ = resolve_llm_provider(cfg.nanogpt_fast_model, cfg)
    if not api_key:
        return fallback, 5, False

    user_msg = (
        f"Target video model: {model}\n"
        f"Source image content (already in frame): {source_image_prompt[:600] or '(none)'}\n"
        f"RP Scene Action & Emotion:\n{visual_cue[:800] or '(none)'}\n"
        f"Extra Motion Direction: {extra_instructions or '(none)'}"
    )
    http_client = client or get_proxied_client()
    endpoint = f"{base_url}/chat/completions"
    try:
        resp = await http_client.post(
            endpoint,
            headers={"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"},
            json={
                "model": upstream_model,
                "messages": [
                    {"role": "system", "content": _VIDEO_MOTION_SYS_PROMPT},
                    {"role": "user", "content": user_msg},
                ],
                "temperature": 0.75,
                "max_tokens": 320,
            },
            timeout=30.0,
        )
        if resp.status_code == 200:
            data = resp.json()
            content = str(data["choices"][0]["message"]["content"] or "").strip()
            cleaned = re.sub(r"^\s*```(?:json)?\s*|\s*```\s*$", "", content, flags=re.IGNORECASE).strip()
            json_match = re.search(r"\{[\s\S]*\}", cleaned)
            parsed = json.loads(json_match.group(0) if json_match else cleaned)
            if isinstance(parsed, dict) and parsed.get("motion_prompt"):
                dur = int(parsed.get("suggested_duration_sec") or 5)
                dur = 8 if dur >= 7 else 5
                return str(parsed["motion_prompt"]).strip(), dur, True
    except Exception:
        pass
    return fallback, 5, False


@dataclass(slots=True)
class DownloadedVideoFile:
    storage_path: str
    thumbnail_path: str | None
    mime_type: str
    file_size_bytes: int
    duration_sec: float | None = None


def prepare_source_image_data_uri(image_abs_path: Path, max_side: int = 1280) -> str:
    """Read local /media image, normalize resolution & JPEG quality, return base64 Data URI."""
    if not image_abs_path.is_file():
        raise FileNotFoundError(f"源图片文件不存在: {image_abs_path}")
    img = Image.open(image_abs_path)
    if img.mode != "RGB":
        img = img.convert("RGB")
    if max(img.size) > max_side:
        img.thumbnail((max_side, max_side), Image.Resampling.LANCZOS)
    buf = io.BytesIO()
    img.save(buf, format="JPEG", quality=92, subsampling=0)
    b64 = base64.b64encode(buf.getvalue()).decode("ascii")
    return f"data:image/jpeg;base64,{b64}"


async def submit_nanogpt_video(
    *,
    model: str,
    motion_prompt: str,
    image_data_uri: str,
    duration_sec: int = 5,
    aspect_ratio: str | None = None,
    settings: Settings | None = None,
    client: httpx.AsyncClient | None = None,
) -> tuple[str, str | None]:
    """Submit an image-to-video task to NanoGPT via proxy.

    Returns `(external_task_id, immediate_video_url_if_sync)`.
    """
    cfg = settings or get_settings()
    api_key = cfg.nanogpt_api_key.strip()
    if not api_key:
        raise ValueError("未配置 NANOGPT_API_KEY，无法提交 NanoGPT Spicy 视频生成任务。")

    http_client = client or get_proxied_client()
    payload: dict[str, Any] = {
        "model": model,
        "prompt": motion_prompt.strip(),
        "imageDataUrl": image_data_uri,
        "duration": f"{int(duration_sec)}s",
    }
    if aspect_ratio:
        payload["aspect_ratio"] = aspect_ratio

    resp = await http_client.post(
        NANOGPT_VIDEO_SUBMIT_URL,
        headers={
            "x-api-key": api_key,
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
        },
        json=payload,
        timeout=60.0,
    )
    if resp.status_code >= 400:
        raise RuntimeError(f"NanoGPT 视频提交失败 ({resp.status_code}): {resp.text[:320]}")

    body = resp.json()
    # Handle both nested {"data": {"runId": ...}} and flat {"runId": ...}
    data = body.get("data") if isinstance(body.get("data"), dict) else body
    immediate_url = data.get("videoUrl") or data.get("url") or (
        data.get("output", {}).get("video", {}).get("url")
        if isinstance(data.get("output"), dict)
        else None
    )
    run_id = (
        data.get("runId")
        or data.get("requestId")
        or data.get("taskId")
        or data.get("id")
        or body.get("runId")
    )
    if not run_id and not immediate_url:
        raise RuntimeError(f"NanoGPT 视频接口未返回 runId: {str(body)[:260]}")
    return str(run_id or f"sync_{new_id('vid')}"), _normalize_nanogpt_video_url(immediate_url)


async def poll_nanogpt_video_status(
    *,
    external_task_id: str,
    model: str,
    settings: Settings | None = None,
    client: httpx.AsyncClient | None = None,
) -> VideoPollResult:
    """Poll NanoGPT async video generation status via proxy."""
    cfg = settings or get_settings()
    api_key = cfg.nanogpt_api_key.strip()
    if not api_key:
        return VideoPollResult(state="failed", error_message="缺少 NANOGPT_API_KEY")

    http_client = client or get_proxied_client()
    try:
        resp = await http_client.get(
            NANOGPT_VIDEO_STATUS_URL,
            params={"runId": external_task_id, "modelSlug": model},
            headers={
                "x-api-key": api_key,
                "Authorization": f"Bearer {api_key}",
            },
            timeout=30.0,
        )
    except httpx.HTTPError as exc:
        return VideoPollResult(
            state="processing",
            progress_pct=0,
            error_message=f"轮询网络抖动 ({exc})，将自动重试",
            transient_error=True,
        )
    if resp.status_code in (429, 500, 502, 503, 504):
        return VideoPollResult(
            state="processing",
            progress_pct=0,
            error_message=f"上游暂忙 ({resp.status_code})，将自动重试",
            transient_error=True,
        )
    if resp.status_code >= 400:
        return VideoPollResult(
            state="failed",
            error_message=f"查询视频状态失败 ({resp.status_code}): {resp.text[:240]}",
        )

    body = resp.json()
    data = body.get("data") if isinstance(body.get("data"), dict) else body
    raw_status = str(data.get("status") or body.get("status") or "processing").upper()

    if raw_status in ("COMPLETED", "SUCCEEDED", "SUCCESS", "DONE"):
        output = data.get("output") if isinstance(data.get("output"), dict) else {}
        video_obj = output.get("video") if isinstance(output.get("video"), dict) else {}
        url = _normalize_nanogpt_video_url(
            video_obj.get("url")
            or data.get("videoUrl")
            or data.get("video_url")
            or data.get("url")
            or output.get("url")
        )
        cost = float(data.get("cost") or body.get("cost") or 0.0)
        if not url:
            return VideoPollResult(state="failed", error_message="远端已完成但未返回视频 URL")
        return VideoPollResult(state="completed", progress_pct=100, video_url=url, cost_usd=cost)

    if raw_status in ("FAILED", "ERROR", "CANCELLED", "CANCELED"):
        err = data.get("error") or data.get("message") or body.get("error") or "远端视频生成失败"
        return VideoPollResult(state="failed", error_message=str(err))

    pct = int(data.get("progress") or data.get("progress_pct") or 0)
    return VideoPollResult(state="processing", progress_pct=max(5, min(95, pct)))


async def _extract_poster_with_ffmpeg(video_abs: Path, poster_abs: Path) -> bool:
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        return False
    try:
        proc = await asyncio.create_subprocess_exec(
            ffmpeg,
            "-y",
            "-ss",
            "00:00:00.2",
            "-i",
            str(video_abs),
            "-frames:v",
            "1",
            "-q:v",
            "3",
            str(poster_abs),
            stdout=asyncio.subprocess.DEVNULL,
            stderr=asyncio.subprocess.DEVNULL,
        )
        await asyncio.wait_for(proc.wait(), timeout=15.0)
        return proc.returncode == 0 and poster_abs.is_file()
    except Exception:
        return False


async def download_video_to_media(
    *,
    video_url: str,
    fallback_poster_rel_path: str | None = None,
    duration_sec: float | None = None,
    settings: Settings | None = None,
    client: httpx.AsyncClient | None = None,
) -> DownloadedVideoFile:
    """Stream-download remote MP4 via proxy into /media/videos/YYYY/MM/ and extract poster."""
    cfg = settings or get_settings()
    cfg.ensure_directories()
    http_client = client or get_proxied_client()

    now = datetime.now()
    rel_dir = Path("videos") / now.strftime("%Y") / now.strftime("%m")
    abs_dir = cfg.media_dir / rel_dir
    abs_dir.mkdir(parents=True, exist_ok=True)

    stem = new_id("vid")
    video_name = f"{stem}.mp4"
    poster_name = f"{stem}_poster.webp"
    video_abs = abs_dir / video_name
    poster_abs = abs_dir / poster_name

    resolved_url = _normalize_nanogpt_video_url(video_url) or video_url
    dl_headers: dict[str, str] = {}
    api_key = cfg.nanogpt_api_key.strip()
    if api_key and resolved_url.startswith(NANOGPT_ORIGIN):
        dl_headers["x-api-key"] = api_key
        dl_headers["Authorization"] = f"Bearer {api_key}"

    async with http_client.stream(
        "GET", resolved_url, headers=dl_headers, follow_redirects=True, timeout=180.0
    ) as resp:
        if resp.status_code >= 400:
            raise RuntimeError(f"下载生成视频失败 ({resp.status_code})")
        with video_abs.open("wb") as fh:
            async for chunk in resp.aiter_bytes(chunk_size=65536):
                fh.write(chunk)

    poster_rel = fallback_poster_rel_path
    if await _extract_poster_with_ffmpeg(video_abs, poster_abs):
        poster_rel = (rel_dir / poster_name).as_posix()

    return DownloadedVideoFile(
        storage_path=(rel_dir / video_name).as_posix(),
        thumbnail_path=poster_rel,
        mime_type="video/mp4",
        file_size_bytes=video_abs.stat().st_size,
        duration_sec=duration_sec,
    )
