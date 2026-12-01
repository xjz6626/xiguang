"""Runware REST Image Generation (Civitai AIR + multi-LoRA) & NanoGPT Fast Prompt Enhancer.

All external calls strictly use `get_proxied_client()` (http://127.0.0.1:7897).
"""

from __future__ import annotations

import base64
import io
import json
import re
import uuid
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from typing import Any

import httpx
from PIL import Image, ImageDraw

from app.core.config import Settings, get_settings
from app.core.http_clients import get_proxied_client
from app.models.base import new_id

DEFAULT_NEGATIVE_PROMPT = (
    "lowres, bad anatomy, bad hands, extra digits, blurry, watermark, signature, "
    "text, logo, jpeg artifacts, worst quality, low quality"
)


@dataclass(slots=True)
class EnhancedPromptResult:
    positive_prompt: str
    negative_prompt: str
    suggested_aspect_ratio: str
    used_llm: bool


@dataclass(slots=True)
class GeneratedImageFile:
    storage_path: str
    thumbnail_path: str
    mime_type: str
    file_size_bytes: int
    width: int
    height: int
    seed: int | None = None
    estimated_cost_usd: float = 0.0


VISION_ANCHOR_MODEL = "qwen/qwen2.5-vl-72b-instruct"


async def extract_character_visual_anchor_from_avatar(
    *,
    avatar_path: Path,
    character_name: str = "",
    settings: Settings | None = None,
    client: httpx.AsyncClient | None = None,
) -> str | None:
    """Use NanoGPT Vision (qwen2.5-vl-72b-instruct) ONCE to extract Danbooru appearance tags from a character card PNG."""
    cfg = settings or get_settings()
    api_key = cfg.nanogpt_api_key.strip()
    if not api_key or not avatar_path.is_file():
        return None

    ref_uri = _encode_reference_image_data_uri(avatar_path, max_side=768)
    http_client = client or get_proxied_client()
    endpoint = f"{cfg.nanogpt_base_url.rstrip('/')}/chat/completions"

    prompt_text = (
        "Analyze this anime/illustration character portrait and output ONLY a single comma-separated line of "
        "clean English Danbooru/Illustrious visual appearance tags describing the character's permanent look: "
        "count/gender (e.g. 1girl), hair color & hairstyle, hair accessories, eye color, skin tone, body features, "
        "tattoos with exact body location, signature jewelry/accessories, and default outfit. "
        "DO NOT include background, pose, camera angle, character name, explanations, or square brackets []."
    )
    if character_name.strip():
        prompt_text += f" (Character card label for context only, do not output it as a tag: {character_name.strip()})"

    try:
        resp = await http_client.post(
            endpoint,
            headers={"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"},
            json={
                "model": VISION_ANCHOR_MODEL,
                "messages": [
                    {
                        "role": "user",
                        "content": [
                            {"type": "text", "text": prompt_text},
                            {"type": "image_url", "image_url": {"url": ref_uri}},
                        ],
                    }
                ],
                "temperature": 0.2,
                "max_tokens": 220,
            },
            timeout=35.0,
        )
        if resp.status_code == 200:
            data = resp.json()
            raw = str(data["choices"][0]["message"]["content"] or "").strip()
            cleaned = re.sub(r"```[a-z]*\s*|\s*```", "", raw, flags=re.IGNORECASE).strip()
            cleaned = re.sub(r"[\[\]]", "", cleaned)
            cleaned = re.sub(r"\s*\n+\s*", ", ", cleaned).strip(" ,.")
            if cleaned and len(cleaned) >= 10:
                return cleaned
    except Exception:
        pass
    return None


async def enhance_visual_prompt_with_nanogpt(
    *,
    visual_cue: str,
    character_anchor: str = "",
    target_style: str = "semi_realistic",
    extra_instructions: str = "",
    settings: Settings | None = None,
    client: httpx.AsyncClient | None = None,
) -> EnhancedPromptResult:
    """Translate RP visual_cue into clean English Runware/Civitai prompt using NanoGPT Fast Model."""
    cfg = settings or get_settings()
    style_hints = {
        "anime": "masterpiece, best quality, anime illustration, delicate cel shading, soft warm lighting",
        "semi_realistic": "masterpiece, best quality, semi-realistic editorial illustration, painterly cinematic warm lighting, shallow depth of field",
        "realistic": "photorealistic, 85mm portrait lens, soft golden warm ambient light, natural skin texture, film grain, intimate atmosphere",
    }
    style_prefix = style_hints.get(target_style, style_hints["semi_realistic"])

    fallback_parts = [style_prefix]
    if character_anchor.strip():
        fallback_parts.append(character_anchor.strip())
    if visual_cue.strip():
        fallback_parts.append(visual_cue.strip().replace("\n", ", "))
    if extra_instructions.strip():
        fallback_parts.append(extra_instructions.strip())

    api_key = cfg.nanogpt_api_key.strip()
    if not api_key:
        return EnhancedPromptResult(
            positive_prompt=", ".join(fallback_parts),
            negative_prompt=DEFAULT_NEGATIVE_PROMPT,
            suggested_aspect_ratio="3:4",
            used_llm=False,
        )

    http_client = client or get_proxied_client()
    endpoint = f"{cfg.nanogpt_base_url.rstrip('/')}/chat/completions"
    sys_prompt = (
        "You are an expert AI image prompt director for Civitai IllustriousXL/SDXL/Flux models via Runware. "
        "Convert the given Chinese/English roleplay scene description into a clean, vivid comma-separated English Danbooru/booru tag prompt. "
        "RULES:\n"
        "1. ALWAYS preserve the character's permanent visual appearance tags from Character Visual Anchor (hair color/style, eye color, tattoos, body features, accessories).\n"
        "2. Adapt outfit, pose, camera angle, facial expression, lighting, and setting to match the RP Scene Visual Cue.\n"
        "3. NEVER wrap tags in square brackets [...] (square brackets de-emphasize tags in SDXL/Illustrious!). Use plain comma-separated English tags only.\n"
        "4. NEVER include raw card filenames or character IDs (like 'DBlackWife') as tags.\n"
        "5. Output STRICT JSON ONLY with keys: positive_prompt (string), negative_prompt (string), suggested_aspect_ratio (one of '2:3', '3:4', '1:1', '16:9')."
    )
    user_msg = (
        f"Style: {target_style} ({style_prefix})\n"
        f"Character Visual Anchor: {character_anchor or '(none)'}\n"
        f"RP Scene Visual Cue:\n{visual_cue or '(none)'}\n"
        f"Extra Instructions: {extra_instructions or '(none)'}"
    )

    try:
        resp = await http_client.post(
            endpoint,
            headers={"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"},
            json={
                "model": cfg.nanogpt_fast_model,
                "messages": [
                    {"role": "system", "content": sys_prompt},
                    {"role": "user", "content": user_msg},
                ],
                "temperature": 0.6,
                "max_tokens": 450,
            },
            timeout=30.0,
        )
        if resp.status_code == 200:
            data = resp.json()
            content = str(data["choices"][0]["message"]["content"] or "").strip()
            cleaned = re.sub(r"^\s*```(?:json)?\s*|\s*```\s*$", "", content, flags=re.IGNORECASE).strip()
            json_match = re.search(r"\{[\s\S]*\}", cleaned)
            parsed = json.loads(json_match.group(0) if json_match else cleaned)
            if isinstance(parsed, dict) and parsed.get("positive_prompt"):
                ratio = str(parsed.get("suggested_aspect_ratio") or "3:4")
                if ratio not in ("2:3", "3:4", "1:1", "16:9"):
                    ratio = "3:4"
                clean_pos = re.sub(r"\[([^\[\]]+)\]", r"\1", str(parsed["positive_prompt"]).strip())
                return EnhancedPromptResult(
                    positive_prompt=clean_pos,
                    negative_prompt=str(parsed.get("negative_prompt") or DEFAULT_NEGATIVE_PROMPT).strip(),
                    suggested_aspect_ratio=ratio,
                    used_llm=True,
                )
    except Exception:
        pass

    return EnhancedPromptResult(
        positive_prompt=", ".join(fallback_parts),
        negative_prompt=DEFAULT_NEGATIVE_PROMPT,
        suggested_aspect_ratio="3:4",
        used_llm=False,
    )


def _save_image_and_thumbnail(raw_bytes: bytes, media_dir: Path) -> GeneratedImageFile:
    now = datetime.now()
    rel_dir = Path("images") / now.strftime("%Y") / now.strftime("%m")
    abs_dir = media_dir / rel_dir
    abs_dir.mkdir(parents=True, exist_ok=True)

    stem = new_id("img")
    img = Image.open(io.BytesIO(raw_bytes))
    if img.mode not in ("RGB", "RGBA"):
        img = img.convert("RGB")
    width, height = img.size

    main_name = f"{stem}.webp"
    thumb_name = f"{stem}_thumb.webp"
    main_abs = abs_dir / main_name
    thumb_abs = abs_dir / thumb_name

    img.save(main_abs, format="WEBP", quality=92, method=4)

    thumb = img.copy()
    thumb.thumbnail((520, 520), Image.Resampling.LANCZOS)
    thumb.save(thumb_abs, format="WEBP", quality=82)

    return GeneratedImageFile(
        storage_path=(rel_dir / main_name).as_posix(),
        thumbnail_path=(rel_dir / thumb_name).as_posix(),
        mime_type="image/webp",
        file_size_bytes=main_abs.stat().st_size,
        width=width,
        height=height,
    )


def _generate_demo_warm_canvas(width: int, height: int) -> bytes:
    """Create a smooth warm-rose editorial preview image when demo/warm-canvas model is chosen."""
    w = max(384, min(1024, width))
    h = max(384, min(1280, height))
    img = Image.new("RGB", (w, h), (246, 236, 232))
    draw = ImageDraw.Draw(img)
    # Soft vertical warm rose-ivory gradient
    for y in range(h):
        t = y / max(1, h - 1)
        r = int(248 - t * 44)
        g = int(236 - t * 92)
        b = int(229 - t * 84)
        draw.line([(0, y), (w, y)], fill=(r, g, b))
    # Ambient warm lantern glow circle
    cx, cy = int(w * 0.62), int(h * 0.34)
    for radius in range(min(w, h) // 3, 12, -16):
        alpha = radius / (min(w, h) / 3)
        c = (
            min(255, int(252 - alpha * 18)),
            min(255, int(228 - alpha * 38)),
            min(255, int(214 - alpha * 42)),
        )
        draw.ellipse((cx - radius, cy - radius, cx + radius, cy + radius), outline=c, width=6)

    buf = io.BytesIO()
    img.save(buf, format="WEBP", quality=90)
    return buf.getvalue()


def _encode_reference_image_data_uri(image_path: Path, max_side: int = 1024) -> str:
    """Load local character card / reference image as compact JPEG Data URI for Runware Img2Img / IP-Adapter."""
    with Image.open(image_path) as img:
        if img.mode in ("RGBA", "LA", "P"):
            bg = Image.new("RGB", img.size, (250, 248, 245))
            rgba = img.convert("RGBA")
            bg.paste(rgba, mask=rgba.split()[-1])
            rgb = bg
        elif img.mode != "RGB":
            rgb = img.convert("RGB")
        else:
            rgb = img.copy()

    w, h = rgb.size
    if max(w, h) > max_side:
        rgb.thumbnail((max_side, max_side), Image.Resampling.LANCZOS)

    buf = io.BytesIO()
    rgb.save(buf, format="JPEG", quality=92, optimize=True)
    b64 = base64.b64encode(buf.getvalue()).decode("ascii")
    return f"data:image/jpeg;base64,{b64}"


async def generate_runware_image(
    *,
    model_air_id: str,
    positive_prompt: str,
    negative_prompt: str = "",
    loras: list[dict[str, Any]] | None = None,
    width: int = 832,
    height: int = 1216,
    steps: int = 28,
    cfg_scale: float = 6.5,
    seed: int | None = None,
    reference_image_path: Path | None = None,
    reference_mode: str = "none",
    reference_strength: float = 0.72,
    ip_adapter_model: str = "runware:55@2",
    ip_adapter_weight: float = 0.65,
    settings: Settings | None = None,
    client: httpx.AsyncClient | None = None,
) -> GeneratedImageFile:
    """Execute Runware REST imageInference (txt2img / img2img / IP-Adapter) via proxy and save under /media."""
    cfg = settings or get_settings()
    cfg.ensure_directories()

    if model_air_id == "demo/warm-canvas":
        raw_bytes = _generate_demo_warm_canvas(width, height)
        saved = _save_image_and_thumbnail(raw_bytes, cfg.media_dir)
        saved.seed = seed or 20261130
        saved.estimated_cost_usd = 0.0
        return saved

    api_key = cfg.runware_api_key.strip()
    if not api_key:
        raise ValueError(
            "未配置 RUNWARE_API_KEY。请在根目录 .env 中填入密钥，或在画室选择「本地暖光演示画布」体验异步闭环。"
        )

    http_client = client or get_proxied_client()
    task_uuid = str(uuid.uuid4())
    task_payload: dict[str, Any] = {
        "taskType": "imageInference",
        "taskUUID": task_uuid,
        "positivePrompt": positive_prompt.strip(),
        "model": model_air_id.strip(),
        "width": int(width),
        "height": int(height),
        "steps": int(steps),
        "CFGScale": float(cfg_scale),
        "numberResults": 1,
        "outputType": "URL",
        "outputFormat": "WEBP",
        "includeCost": True,
    }
    if negative_prompt.strip():
        task_payload["negativePrompt"] = negative_prompt.strip()
    if seed is not None:
        task_payload["seed"] = int(seed)
    if loras:
        clean_loras = [
            {"model": str(l["air_id"]).strip(), "weight": float(l.get("weight", 0.8))}
            for l in loras
            if str(l.get("air_id", "")).strip()
        ]
        if clean_loras:
            task_payload["lora"] = clean_loras

    # Character card reference image (Img2Img seedImage and/or SDXL IP-Adapter)
    if reference_mode != "none" and reference_image_path and reference_image_path.is_file():
        ref_uri = _encode_reference_image_data_uri(reference_image_path)
        if reference_mode in ("img2img", "both"):
            task_payload["seedImage"] = ref_uri
            task_payload["strength"] = round(max(0.15, min(0.98, float(reference_strength))), 2)
        if reference_mode in ("ip_adapter", "both"):
            task_payload["ipAdapters"] = [
                {
                    "model": (ip_adapter_model or "runware:55@2").strip(),
                    "guideImages": [ref_uri],
                    "weight": round(max(0.1, min(1.5, float(ip_adapter_weight))), 2),
                }
            ]

    resp = await http_client.post(
        cfg.runware_api_url,
        headers={
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
        },
        json=[task_payload],
        timeout=90.0,
    )
    if resp.status_code >= 400:
        err_text = resp.text[:320]
        if "failedCheckpointLoad" in err_text and loras:
            err_text += "（提示：通常是所选 LoRA 与当前大模型架构不兼容，请取消挂载该 LoRA 后重试）"
        raise RuntimeError(f"Runware API 返回 {resp.status_code}: {err_text}")

    body = resp.json()
    if isinstance(body, dict) and body.get("errors"):
        raise RuntimeError(f"Runware 生图失败: {body['errors'][0]}")

    items = body.get("data") if isinstance(body, dict) else body
    if not isinstance(items, list) or not items:
        raise RuntimeError(f"Runware 响应缺少图像数据: {str(body)[:240]}")

    item = items[0]
    image_url = item.get("imageURL")
    if not image_url:
        raise RuntimeError(f"Runware 响应未返回 imageURL: {str(item)[:240]}")

    dl_resp = await http_client.get(image_url, timeout=90.0)
    if dl_resp.status_code >= 400:
        raise RuntimeError(f"下载 Runware 成图失败 ({dl_resp.status_code})")

    saved = _save_image_and_thumbnail(dl_resp.content, cfg.media_dir)
    if item.get("seed") is not None:
        saved.seed = int(item["seed"])
    if item.get("cost") is not None:
        saved.estimated_cost_usd = float(item["cost"])
    return saved


async def search_runware_models(
    *,
    query: str,
    category: str = "checkpoint",
    limit: int = 12,
    settings: Settings | None = None,
    client: httpx.AsyncClient | None = None,
) -> list[dict[str, Any]]:
    """Query Runware's official free modelSearch API to discover verified live AIR IDs."""
    cfg = settings or get_settings()
    api_key = cfg.runware_api_key.strip()
    if not api_key:
        raise ValueError("尚未配置 Runware API Key，请先在「设置」面板填写。")

    http_client = client or get_proxied_client()
    payload = [
        {
            "taskType": "modelSearch",
            "taskUUID": str(uuid.uuid4()),
            "search": query.strip(),
            "category": category if category in ("checkpoint", "lora") else "checkpoint",
            "limit": max(1, min(25, int(limit))),
        }
    ]
    resp = await http_client.post(
        cfg.runware_api_url,
        headers={
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
        },
        json=payload,
        timeout=20.0,
    )
    if resp.status_code >= 400:
        raise RuntimeError(f"Runware 搜索返回 {resp.status_code}: {resp.text[:240]}")

    body = resp.json()
    data_list = body.get("data") if isinstance(body, dict) else []
    results = data_list[0].get("results", []) if data_list and isinstance(data_list[0], dict) else []
    cleaned: list[dict[str, Any]] = []
    for item in results:
        if not isinstance(item, dict) or not item.get("air"):
            continue
        cleaned.append(
            {
                "air_id": str(item.get("air")).strip(),
                "name": str(item.get("name") or item.get("air")).strip(),
                "architecture": str(item.get("architecture") or "").strip(),
                "category": str(item.get("category") or category).strip(),
                "default_weight": float(item.get("defaultWeight") or 1.0),
                "trigger_words": ", ".join(item.get("positiveTriggerWords") or [])
                if isinstance(item.get("positiveTriggerWords"), list)
                else "",
            }
        )
    return cleaned
