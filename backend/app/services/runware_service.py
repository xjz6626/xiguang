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
from app.services.llm_gateway import resolve_llm_provider

DEFAULT_NEGATIVE_PROMPT = (
    "lowres, bad anatomy, bad hands, extra digits, blurry, watermark, signature, "
    "text, logo, jpeg artifacts, worst quality, low quality"
)

# Words the fast enhancer model likes to sneak into the negative prompt, which
# would suppress the very content the scene describes. Always stripped.
_NEGATIVE_SUPPRESSION_RE = re.compile(
    r"\b(nsfw|nude|naked|explicit|uncensored|nipples?|pussy|penis|sex|sexual)\b,?\s*",
    re.IGNORECASE,
)

# Four generation profiles. The first three are real generators with incompatible
# prompt grammars; Qwen-Image-Edit is an instruction editor and is intentionally
# absent — it must not go through this enhancer.
MODEL_PROFILES: dict[str, dict[str, Any]] = {
    "wai_illustrious": {
        "label": "WAI-NSFW-Illustrious",
        "grammar": "danbooru",
        "quality_prefix": "masterpiece, best quality, amazing quality",
        "rating_tag": "explicit",
        "steps": 30,
        "cfg_scale": 5.5,
        "negative_prompt": "bad quality, worst quality, worst detail, sketch, censor, 3d, lowres, bad anatomy, bad hands, extra digits, watermark, signature, text, logo",
    },
    "pony": {
        "label": "CyberRealistic Pony",
        "grammar": "pony",
        "quality_prefix": "score_9, score_8_up, score_7_up",
        "rating_tag": "rating_explicit",
        "source_tag": "source_pony",
        "steps": 30,
        "cfg_scale": 5.0,
        "negative_prompt": "score_6, score_5, score_4, worst quality, low quality, normal quality, lowres, bad anatomy, bad hands, extra fingers, deformed, ugly, imperfect eyes, extra limb, missing limbs, watermark, signature, text",
    },
    "z_image_turbo": {
        "label": "Z-Image-Turbo",
        "grammar": "natural_language",
        # Distilled model: no negative prompt, CFG 1, fixed few steps.
        "quality_prefix": "",
        "steps": 9,
        "cfg_scale": 1.0,
        "negative_prompt": "",
    },
    "qwen_image": {
        "label": "Qwen-Image-Edit",
        "grammar": "edit_instruction",
        "quality_prefix": "",
        "steps": 20,
        "cfg_scale": 4.0,
        "negative_prompt": "",
    },
}


def is_qwen_edit_model(model_air_id: str) -> bool:
    """Return True if the Runware model AIR is a Qwen-Image-Edit instruction-editing model."""
    low = (model_air_id or "").strip().lower()
    return (
        low in ("runware:108@20", "runware:108@22")
        or "qwen-image-edit" in low
        or "qwen_image_edit" in low
    )

# style (anime / semi_realistic / realistic) -> profile key, used when the
# caller does not name a model profile explicitly.
_STYLE_TO_PROFILE = {
    "anime": "wai_illustrious",
    "semi_realistic": "pony",
    "realistic": "z_image_turbo",
}


def _resolve_profile(model_profile: str, target_style: str) -> tuple[str, dict[str, Any]]:
    key = (model_profile or "").strip().lower()
    if key not in MODEL_PROFILES:
        key = _STYLE_TO_PROFILE.get(target_style, "wai_illustrious")
    return key, MODEL_PROFILES[key]


def _sanitize_negative(raw: str, fallback: str) -> str:
    """Drop any content-suppressing words the enhancer added, keep quality words."""
    base = fallback.strip()
    extra = _NEGATIVE_SUPPRESSION_RE.sub("", raw or "")
    extra = re.sub(r"\s{2,}", " ", extra).strip(" ,")
    if not extra or extra.lower() == base.lower():
        return base
    if not base:
        return extra
    return base


@dataclass(slots=True)
class EnhancedPromptResult:
    positive_prompt: str
    negative_prompt: str
    suggested_aspect_ratio: str
    used_llm: bool
    model_profile: str = ""
    recommended_steps: int = 28
    recommended_cfg_scale: float = 6.5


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
        "8 to 14 concise English Danbooru/Illustrious visual appearance tags describing the character's "
        "most recognizable PERMANENT traits: hair color & hairstyle, signature headwear/accessories/jewelry "
        "(e.g. headband, collar, earrings, necklace, glasses), eye color, skin tone, body type/breast size, "
        "and distinctive tattoos/moles with location. "
        "DO NOT include clothing or outerwear (coats, shirts, skirts, bras, gloves) — clothing changes per scene. "
        "DO NOT include background, pose, camera angle, character name, explanations, duplicates, or square brackets []."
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


async def extract_character_visual_anchor_from_text(
    *,
    character_name: str,
    description: str = "",
    personality: str = "",
    lorebook_text: str = "",
    settings: Settings | None = None,
    client: httpx.AsyncClient | None = None,
) -> str | None:
    """Distill permanent Danbooru appearance tags ONCE from character description + constant lorebook text
    (used when a character has no avatar portrait or avatar vision extraction failed).
    """
    cfg = settings or get_settings()
    base_url, api_key, upstream_model, _ = resolve_llm_provider(cfg.nanogpt_fast_model, cfg)
    source_parts = [p.strip() for p in (description, personality, lorebook_text) if p and p.strip()]
    if not api_key or not source_parts:
        return None

    source_blob = "\n\n".join(source_parts)[:4000]
    http_client = client or get_proxied_client()
    endpoint = f"{base_url}/chat/completions"

    prompt_text = (
        "Read the following character profile/lorebook text and output ONLY a single comma-separated line of "
        "8 to 14 concise English Danbooru/Illustrious visual appearance tags describing the character's "
        "most recognizable PERMANENT physical look: age feel (e.g. mature female), hair color & hairstyle, "
        "eye color, skin tone, body type/proportions (e.g. curvy, large breasts, wide hips), distinctive moles/tattoos, "
        "and signature personal accessories/jewelry (e.g. headband, collar, earrings, necklace, glasses).\n"
        "STRICT RULES:\n"
        "- DO NOT include clothing or outfit (clothing changes per scene).\n"
        "- DO NOT include background, pose, personality traits, relationships, character name, duplicates, explanations, or square brackets [].\n"
        "- Plain comma-separated English tags only, max 14 tags."
    )

    try:
        resp = await http_client.post(
            endpoint,
            headers={"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"},
            json={
                "model": upstream_model,
                "messages": [
                    {"role": "system", "content": prompt_text},
                    {
                        "role": "user",
                        "content": f"Character (do not output name as tag): {character_name}\n\n{source_blob}",
                    },
                ],
                "temperature": 0.2,
                "max_tokens": 220,
            },
            timeout=30.0,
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


_DANBOORU_SYS_PROMPT = (
    "You are an expert AI image prompt director for adult fictional illustration models "
    "(IllustriousXL / Pony Diffusion) served via Runware. Convert the given Chinese/English roleplay "
    "scene into a TIGHT, high-signal comma-separated English Danbooru tag prompt.\n"
    "STRICT CLIP BUDGET & PRIORITY ORDER (CRITICAL — Illustrious/Pony CLIP truncates past ~77 tokens!):\n"
    "1. TOTAL TAG BUDGET: Output STRICTLY 32 to 48 tags total (never exceed 50 tags). Every tag must earn its place.\n"
    "2. EXACT TAG ORDER (front-load high-impact visual details so nothing critical gets truncated):\n"
    "   (a) Subject count: '1girl, solo' if alone; '1boy, 1girl' if physically interacting with a male partner (NEVER write 'solo' in a duo scene).\n"
    "   (b) Core permanent look from Character Visual Anchor (max 10-12 tags: hair, eyes, body type, tattoos, and signature personal accessories/jewelry like headband, collar, earrings, necklace). "
    "NEVER drop the character's signature personal traits, and NEVER carry over default clothing/gloves/coats from the anchor.\n"
    "   (c) Clothing state matching ONLY the current scene — STRICT MUTUAL EXCLUSION: never stack contradictory clothing layers "
    "(e.g. if 'breasts out'/'bare breasts'/'nipples', DO NOT also write 'bra'/'black bra' unless explicitly 'bra lifted'/'bra pulled aside'; "
    "if 'open coat', do not duplicate 'brown coat').\n"
    "   (d) CORE ACTION, DISTINCTIVE VISUAL HOOK & FLUIDS (HIGHEST PRIORITY): Use ONLY canonical Danbooru/Pony tags — NEVER invent vague non-booru phrases "
    "(e.g. use 'cum string' or 'cum trail' instead of 'white string'; use 'leaning on shelf'/'against shelves' instead of 'shelf between'; "
    "use exact pose locks like 'standing sex, sex from behind', 'doggystyle', 'licking penis, tongue out', 'after sex, cumdrip, cum in pussy, cum on thighs, cum on floor, pussy juice').\n"
    "   (e) Expression & gaze (e.g. looking back, looking up, teary eyes, tongue out, blush).\n"
    "   (f) Minimal setting + lighting (2-4 tags max, e.g. supermarket aisle, tiled floor, night, fluorescent lighting). "
    "OMIT irrelevant background props (shopping basket, smartphone, etc.) and filler buzzwords (detailed background, cinematic lighting, depth of field).\n"
    "   (g) Camera angle (AT MOST 2 non-conflicting tags): NEVER contradict facial expressions! "
    "If the pose is from behind ('sex from behind'/'doggystyle') AND facial expressions matter, use 'from side' or 'three-quarter view' + 'looking back' instead of 'from behind' (which hides the face). "
    "Never stack conflicting framing tags like 'pov' + 'from above' + 'close-up' + 'depth of field'. "
    "FRAMING BY INTENSITY: reserve 'close-up' for scenes with an actual sex act; for nudity or undress without a sex act use 'cowboy shot' or 'upper body' so the outfit state and pose stay readable.\n"
    "   (h) CONTACT & HANDS: every body contact states whose body part touches whose (e.g. 'grabbing another's hair', 'hand on another's hip'), and the gaze direction agrees with it. "
    "Give each visible hand one job ('hand in hair', 'grabbing from behind') — never leave a bare 'hands' tag.\n"
    "3. ZERO DUPLICATES OR SYNONYM BLOAT: Never repeat the same concept in two forms (e.g. never output both 'fellatio' and 'oral', or both 'tattoo on left arm' and 'left arm tattoo').\n"
    "4. Keep the EXACT level of nudity and sexual explicitness of the source — never soften or euphemize. Consensual adult fiction.\n"
    "5. NEVER wrap tags in square brackets [] and NEVER use weight syntax (tag:1.2). Plain comma-separated English tags with spaces (not underscores) only.\n"
    "6. NEVER include character names, card filenames, or quality/rating tags (those are prepended automatically).\n"
    "7. Classify 'scene_rating' accurately: 'general' (fully clothed everyday), 'sensitive' (flirty/lingerie/light touch), or 'explicit' (bare breasts/genitals, undressing, or explicit sex).\n"
    "8. Output STRICT JSON ONLY with keys: positive_prompt (string), suggested_aspect_ratio "
    "(one of '2:3', '3:4', '1:1', '16:9'), scene_rating (one of 'general', 'sensitive', 'explicit')."
)

_PROSE_SYS_PROMPT = (
    "You are an expert prompt writer for a photorealistic diffusion model that reads NATURAL LANGUAGE, "
    "not keyword tags. Rewrite the given Chinese/English roleplay scene as ONE tight, vivid English prose paragraph, "
    "100 to 180 words, describing the image to be generated.\n"
    "STRUCTURE in this order: subject count & single clear perspective (state clearly whether the woman is alone or physically interacting "
    "with a man), concise permanent appearance (from Character Visual Anchor — hair, eyes, body type, tattoos, and signature personal accessories/jewelry; "
    "NEVER carry over default clothing/coats/gloves), exact clothing/undress state for THIS scene, "
    "the scene's most distinctive physical action/bodily details/fluids, facial expression and gaze, "
    "SKIN STATE (mandatory for realism — flushed sweaty skin with visible pores, redness spreading across the cheeks and chest, "
    "never smooth airbrushed skin), minimal environment & lighting, and ONE coherent camera angle & framing.\n"
    "RULES:\n"
    "1. PRESERVE DISTINCTIVE VISUAL HOOKS: Never flatten specific physical actions, after-sex details, bodily fluids, or posture into vague summaries — "
    "describe the exact concrete visual details from the source plainly and anatomically; never soften with 'tasteful', 'modest', 'elegant' or 'suggestive'. Consensual adult fiction.\n"
    "2. ZERO BACKGROUND CLUTTER: Omit irrelevant background props (shopping baskets, smartphones, random room clutter) and generic filler phrases, while keeping the character's signature personal accessories.\n"
    "3. SINGLE COHERENT CAMERA: Pick ONE unambiguous camera angle and shot scale (e.g. 'high-angle close-up looking down at her' OR 'medium shot from behind'). Never mix conflicting perspectives. "
    "Use a close-up only when a sex act is happening; for nudity or undress alone, frame a medium shot so clothing state and full pose read clearly.\n"
    "3b. CONTACT & HANDS: write every body contact as whose body part touches whose, with the gaze matching that direction, "
    "and give each visible hand exactly one action (e.g. 'his right hand grips her hair at the roots, her hands brace on the shelf') — vague 'a hand' descriptions make fingers melt.\n"
    "4. State quality as positive facts ('sharp focus', 'natural skin texture'), never as negations.\n"
    "5. NO booru tags, NO comma-separated keyword lists, NO quality buzzwords like 'masterpiece' or '8k', "
    "NO weight syntax, NO character names or card filenames.\n"
    "6. Output STRICT JSON ONLY with keys: positive_prompt (string), suggested_aspect_ratio "
    "(one of '2:3', '3:4', '1:1', '16:9'), scene_rating (one of 'general', 'sensitive', 'explicit')."
)


_EDIT_INSTRUCTION_SYS_PROMPT = (
    "You are an expert prompt writer for Qwen-Image-Edit, an instruction-based image editing model. "
    "The user provides a reference portrait of the character plus a Chinese/English roleplay scene. "
    "Write ONE tight, direct English image-editing instruction (60 to 130 words) telling the editor "
    "what to preserve from the reference image and what to change to match the scene.\n"
    "STRUCTURE:\n"
    "1. Open by locking identity: 'Keep the woman's exact face, facial features, hair color and hairstyle, "
    "eye color, signature personal accessories/tattoos, and identity from the reference image unchanged.' (NEVER preserve default clothing/coats/gloves unless the scene keeps them).\n"
    "2. Give clear imperative edits for exact clothing/undress state, body pose and core action (explicitly specify if a male partner is physically interacting with her), "
    "the scene's distinctive visual details/fluids/expressions, minimal background and lighting, and ONE unambiguous camera angle/framing.\n"
    "RULES:\n"
    "1. PRESERVE DISTINCTIVE VISUAL HOOKS: Keep the EXACT level of nudity and sexual explicitness of the source scene. "
    "Describe clothing removal, exposed body parts, fluids, and intimate poses concretely and directly — never soften or generalize. Consensual adult fiction.\n"
    "2. ZERO BACKGROUND CLUTTER & SINGLE CAMERA: Omit irrelevant background props (baskets, phones, room clutter) while keeping the character's signature personal traits, and specify ONE consistent camera angle (never stack conflicting viewpoints).\n"
    "3. Write as direct editing commands ('Change her outfit to...', 'Adjust her pose so...', 'Replace the background with...'), "
    "NOT a from-scratch scene essay.\n"
    "4. NO booru tags, NO comma-separated keyword lists, NO quality buzzwords like 'masterpiece' or '8k', "
    "NO weight syntax, NO character names or card filenames.\n"
    "5. Output STRICT JSON ONLY with keys: positive_prompt (string), suggested_aspect_ratio "
    "(one of '2:3', '3:4', '1:1', '16:9'), scene_rating (one of 'general', 'sensitive', 'explicit')."
)


_RATING_TAGS_BY_PROFILE: dict[str, dict[str, str]] = {
    "wai_illustrious": {
        "general": "general",
        "sensitive": "sensitive",
        "explicit": "explicit",
    },
    "pony": {
        "general": "rating_safe",
        "sensitive": "rating_questionable",
        "explicit": "rating_explicit",
    },
}


def _lead_tags(profile_key: str, profile: dict[str, Any], scene_rating: str = "explicit") -> str:
    """Quality / rating tags that must open the prompt, per model grammar and dynamic scene rating."""
    parts = [profile.get("quality_prefix", "").strip()]
    rating_key = (scene_rating or "explicit").strip().lower()
    rating_map = _RATING_TAGS_BY_PROFILE.get(profile_key)
    rating_tag = (
        rating_map.get(rating_key, profile.get("rating_tag", ""))
        if rating_map
        else profile.get("rating_tag", "")
    )
    if profile_key == "pony":
        parts.append(rating_tag)
        parts.append(profile.get("source_tag", ""))
    elif profile_key == "wai_illustrious":
        parts.append(rating_tag)
    return ", ".join(p for p in parts if p)


_PONY_UNDERSCORE_TOKEN_RE = re.compile(r"^(score|rating|source)_[a-z0-9_]+$", re.IGNORECASE)


def _dedupe_and_trim_booru_tags(prompt: str, max_tags: int = 50) -> str:
    """Deduplicate Danbooru/Pony tags, preserve Pony underscore tokens (score_9, rating_explicit, source_pony),
    drop filler clutter, and enforce CLIP tag budget.
    """
    filler_drop = {
        "detailed background",
        "intricate details",
        "high detail",
        "depth of field",
        "cinematic lighting",
        "dramatic lighting",
    }
    seen: set[str] = set()
    cleaned: list[str] = []
    for raw in prompt.split(","):
        stripped = raw.strip()
        if not stripped:
            continue
        # Preserve exact underscores on Pony's special control tokens (score_9, score_8_up, rating_explicit, source_pony)
        if _PONY_UNDERSCORE_TOKEN_RE.match(stripped):
            tag = stripped.lower()
            norm = tag
        else:
            tag = re.sub(r"\s+", " ", stripped.replace("_", " ")).strip()
            norm = tag.lower()
        if not tag or norm in seen:
            continue
        seen.add(norm)
        cleaned.append(tag)
    # If over budget, drop generic filler tags first before hard-trimming
    if len(cleaned) > max_tags:
        cleaned = [t for t in cleaned if t.lower() not in filler_drop]
    return ", ".join(cleaned[:max_tags])


def _ensure_prefix(prompt: str, prefix: str) -> str:
    """Prepend the grammar's lead tags unless the model already started with them."""
    head = prefix.split(",")[0].strip().lower()
    if not prefix or (head and prompt.lower().lstrip().startswith(head)):
        return prompt
    return f"{prefix}, {prompt}" if prompt else prefix


async def enhance_visual_prompt_with_nanogpt(
    *,
    visual_cue: str,
    character_anchor: str = "",
    target_style: str = "semi_realistic",
    model_profile: str = "",
    extra_instructions: str = "",
    settings: Settings | None = None,
    client: httpx.AsyncClient | None = None,
) -> EnhancedPromptResult:
    """Translate RP visual_cue into a Runware prompt matched to the target model's grammar."""
    cfg = settings or get_settings()
    profile_key, profile = _resolve_profile(model_profile, target_style)
    grammar = profile["grammar"]
    lead = _lead_tags(profile_key, profile)
    negative = profile["negative_prompt"]

    fallback_parts: list[str] = []
    if lead:
        fallback_parts.append(lead)
    if character_anchor.strip():
        fallback_parts.append(character_anchor.strip())
    if visual_cue.strip():
        fallback_parts.append(visual_cue.strip().replace("\n", ", "))
    if extra_instructions.strip():
        fallback_parts.append(extra_instructions.strip())

    def _result(positive: str, *, used_llm: bool) -> EnhancedPromptResult:
        return EnhancedPromptResult(
            positive_prompt=positive,
            negative_prompt=negative,
            suggested_aspect_ratio="3:4",
            used_llm=used_llm,
            model_profile=profile_key,
            recommended_steps=int(profile["steps"]),
            recommended_cfg_scale=float(profile["cfg_scale"]),
        )

    base_url, api_key, upstream_model, _ = resolve_llm_provider(cfg.nanogpt_fast_model, cfg)
    if not api_key:
        return _result(", ".join(p for p in fallback_parts if p), used_llm=False)

    if grammar == "edit_instruction":
        sys_prompt = _EDIT_INSTRUCTION_SYS_PROMPT
    elif grammar == "natural_language":
        sys_prompt = _PROSE_SYS_PROMPT
    else:
        sys_prompt = _DANBOORU_SYS_PROMPT
    user_msg = (
        f"Target model: {profile['label']} (prompt grammar: {grammar})\n"
        f"Character Visual Anchor (permanent features only): {character_anchor or '(none)'}\n"
        f"RP Scene Visual Cue:\n{visual_cue or '(none)'}\n"
        f"Extra Instructions: {extra_instructions or '(none)'}"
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
                    {"role": "system", "content": sys_prompt},
                    {"role": "user", "content": user_msg},
                ],
                "temperature": 0.85,
                "max_tokens": 700,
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
                clean_pos = re.sub(r"\(([^():]{1,60}):\s*\d+(?:\.\d+)?\)", r"\1", clean_pos)
                scene_rating = str(parsed.get("scene_rating") or "explicit").strip().lower()
                if scene_rating not in ("general", "sensitive", "explicit"):
                    scene_rating = "explicit"
                if grammar not in ("natural_language", "edit_instruction"):
                    dynamic_lead = _lead_tags(profile_key, profile, scene_rating=scene_rating)
                    clean_pos = _ensure_prefix(clean_pos, dynamic_lead)
                    clean_pos = _dedupe_and_trim_booru_tags(clean_pos, max_tags=50)
                res = _result(clean_pos, used_llm=True)
                res.suggested_aspect_ratio = ratio
                res.negative_prompt = _sanitize_negative(
                    str(parsed.get("negative_prompt") or ""), negative
                )
                return res
    except Exception:
        pass

    return _result(", ".join(p for p in fallback_parts if p), used_llm=False)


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

    # Reference image handling:
    # - Qwen-Image-Edit uses Runware's `inputs.referenceImages` (never seedImage/ipAdapters)
    # - Other checkpoints use standard Img2Img `seedImage` + `strength` and/or SDXL `ipAdapters`
    if is_qwen_edit_model(model_air_id) and reference_image_path and reference_image_path.is_file():
        ref_uri = _encode_reference_image_data_uri(reference_image_path)
        task_payload["inputs"] = {"referenceImages": [ref_uri]}
    elif reference_mode != "none" and reference_image_path and reference_image_path.is_file():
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
