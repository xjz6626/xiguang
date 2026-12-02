"""Semantic Splitter: separates <think>, <status>, pure spoken_text (TTS), and visual_cue (Image)."""

from __future__ import annotations

import json
import re
from dataclasses import dataclass
from typing import Any

_THINK_TAG_RE = re.compile(r"<think\b[^>]*>(.*?)</think>", re.IGNORECASE | re.DOTALL)
_UNCLOSED_THINK_RE = re.compile(r"<think\b[^>]*>(.*)$", re.IGNORECASE | re.DOTALL)
_STATUS_TAG_RE = re.compile(r"<status\b[^>]*>(.*?)</status>", re.IGNORECASE | re.DOTALL)
_CODE_FENCE_RE = re.compile(r"^\s*```(?:json|yaml)?\s*|\s*```\s*$", re.IGNORECASE)

# Dialogue matching: Chinese quotes “...”, straight quotes "...", Japanese corner quotes 「...」
_DIALOGUE_RE = re.compile(
    r"“([^”]+)”|\"([^\"\n]+)\"|「([^」]+)」"
)
# Action matching: *single asterisk* (avoiding **bold** colliding cleanly)
_ACTION_RE = re.compile(r"(?<!\*)\*([^\*\n]+)\*(?!\*)")
# Inner thoughts / OOC matching: (...) or （...）
_THOUGHT_RE = re.compile(r"\([^()\n]+\)|（[^（）\n]+）")
_MD_CLEAN_RE = re.compile(r"[*_~`#]+")

_STATUS_KEY_ALIASES: dict[str, str] = {
    "affinity": "affinity",
    "favor": "affinity",
    "favorability": "affinity",
    "affection": "affinity",
    "好感度": "affinity",
    "好感": "affinity",
    "intimacy": "intimacy",
    "closeness": "intimacy",
    "亲密度": "intimacy",
    "亲密": "intimacy",
    "mood": "mood",
    "emotion": "mood",
    "情绪": "mood",
    "心情": "mood",
    "outfit": "outfit",
    "clothes": "outfit",
    "clothing": "outfit",
    "attire": "outfit",
    "衣着": "outfit",
    "穿着": "outfit",
    "服装": "outfit",
    "location": "location",
    "place": "location",
    "scene": "location",
    "地点": "location",
    "场景": "location",
    "位置": "location",
    "time": "time",
    "时间": "time",
    "emo_vector": "emo_vector",
    "emotion_vector": "emo_vector",
    "emovec": "emo_vector",
    "情绪向量": "emo_vector",
    "emo_alpha": "emo_alpha",
    "emotion_alpha": "emo_alpha",
    "情绪强度": "emo_alpha",
}


@dataclass(slots=True)
class SplitResult:
    think_content: str | None
    status_json: dict[str, Any] | None
    body_prose: str
    spoken_text: str
    visual_cue: str


def _parse_int_or_clamp(value: Any) -> int | None:
    if isinstance(value, bool):
        return None
    if isinstance(value, (int, float)):
        return max(0, min(100, int(round(value))))
    if isinstance(value, str):
        m = re.search(r"-?\d+(?:\.\d+)?", value)
        if m:
            return max(0, min(100, int(round(float(m.group(0))))))
    return None


def _parse_emo_vector(value: Any) -> list[float] | None:
    raw = value
    if isinstance(raw, str):
        try:
            raw = json.loads(raw.strip())
        except json.JSONDecodeError:
            nums = re.findall(r"-?\d+(?:\.\d+)?", raw)
            raw = [float(x) for x in nums] if len(nums) >= 8 else None
    if not isinstance(raw, (list, tuple)) or len(raw) < 8:
        return None
    vec: list[float] = []
    for item in raw[:8]:
        if isinstance(item, bool):
            return None
        try:
            num = float(item)
        except (TypeError, ValueError):
            return None
        vec.append(round(max(0.0, min(1.0, num)), 3))
    if sum(vec) <= 0.0:
        return None
    return vec


def _parse_emo_alpha(value: Any) -> float | None:
    if isinstance(value, bool):
        return None
    try:
        num = float(value)
    except (TypeError, ValueError):
        if isinstance(value, str):
            m = re.search(r"-?\d+(?:\.\d+)?", value)
            if not m:
                return None
            num = float(m.group(0))
        else:
            return None
    return round(max(0.25, min(1.0, num)), 2)


def _normalize_status_dict(raw_obj: dict[str, Any]) -> dict[str, Any]:
    normalized: dict[str, Any] = {}
    extras: dict[str, Any] = {}
    for k, v in raw_obj.items():
        if v is None or v == "":
            continue
        key_str = str(k).strip()
        canonical = _STATUS_KEY_ALIASES.get(key_str.lower()) or _STATUS_KEY_ALIASES.get(key_str)
        if canonical in ("affinity", "intimacy"):
            parsed_num = _parse_int_or_clamp(v)
            if parsed_num is not None:
                normalized[canonical] = parsed_num
        elif canonical in ("mood", "outfit", "location", "time"):
            normalized[canonical] = str(v).strip()
        elif canonical == "emo_vector":
            parsed_vec = _parse_emo_vector(v)
            if parsed_vec is not None:
                normalized["emo_vector"] = parsed_vec
        elif canonical == "emo_alpha":
            parsed_alpha = _parse_emo_alpha(v)
            if parsed_alpha is not None:
                normalized["emo_alpha"] = parsed_alpha
        else:
            extras[key_str] = v
    if extras:
        normalized["extras"] = extras
    return normalized


def parse_status_block(raw_block: str) -> dict[str, Any] | None:
    """Tolerant JSON/key-value parser for <status>...</status> payloads."""
    cleaned = _CODE_FENCE_RE.sub("", raw_block).strip()
    if not cleaned:
        return None

    # 1. Strict JSON pass
    for candidate in (
        cleaned,
        # Remove trailing commas before } or ] and normalize smart quotes
        re.sub(r",\s*([}\]])", r"\1", cleaned.replace("“", '"').replace("”", '"').replace("：", ":")),
    ):
        try:
            obj = json.loads(candidate)
            if isinstance(obj, dict):
                result = _normalize_status_dict(obj)
                return result or None
        except json.JSONDecodeError:
            continue

    # 2. Line-by-line key: value fallback for non-JSON model outputs
    kv_dict: dict[str, Any] = {}
    for line in cleaned.splitlines():
        line = line.strip().lstrip("-•*").strip().rstrip(",")
        if not line or line in ("{", "}"):
            continue
        sep_match = re.match(r'^["\']?([^"\':：]+)["\']?\s*[:：]\s*(.+)$', line)
        if sep_match:
            k = sep_match.group(1).strip()
            v = sep_match.group(2).strip().strip('"\'')
            kv_dict[k] = v
    if kv_dict:
        result = _normalize_status_dict(kv_dict)
        return result or None
    return None


def extract_spoken_text(body_prose: str) -> str:
    """Extract pure quoted dialogue only, stripping *actions*, (thoughts/OOC), and narration."""
    segments: list[str] = []
    for match in _DIALOGUE_RE.finditer(body_prose):
        seg = match.group(1) or match.group(2) or match.group(3) or ""
        # Strip nested action/OOC markers if a model placed them inside quotes
        seg = _ACTION_RE.sub("", seg)
        seg = _THOUGHT_RE.sub("", seg)
        seg = _MD_CLEAN_RE.sub("", seg)
        seg = re.sub(r"\s+", " ", seg).strip()
        if seg:
            segments.append(seg)
    return "\n".join(segments)


def build_visual_cue(
    body_prose: str,
    status_json: dict[str, Any] | None,
    visual_anchor: dict[str, Any] | None = None,
) -> str:
    """Compose scene visual summary from actions, status metadata, and character visual anchors."""
    parts: list[str] = []

    if visual_anchor:
        anchor_tags = str(visual_anchor.get("character_tags") or visual_anchor.get("appearance") or "").strip()
        if anchor_tags:
            parts.append(f"[角色外貌] {anchor_tags}")

    actions = [
        _MD_CLEAN_RE.sub("", m.group(1)).strip()
        for m in _ACTION_RE.finditer(body_prose)
        if m.group(1).strip()
    ]
    if actions:
        # Keep the later beats too: undressing and body detail usually come after the opening mood line.
        parts.append(f"[动作神态] {'；'.join(actions[:8])}")
    else:
        # Fallback to non-quoted narrative text when no *action* tags exist
        narration = _DIALOGUE_RE.sub("", body_prose)
        narration = _THOUGHT_RE.sub("", narration)
        narration = re.sub(r"\s+", " ", narration).strip()
        if narration:
            parts.append(f"[场景描写] {narration[:600]}")

    if status_json:
        status_bits: list[str] = []
        if status_json.get("outfit"):
            status_bits.append(f"衣着: {status_json['outfit']}")
        if status_json.get("mood"):
            status_bits.append(f"情绪: {status_json['mood']}")
        if status_json.get("location"):
            status_bits.append(f"地点: {status_json['location']}")
        if status_json.get("time"):
            status_bits.append(f"时间: {status_json['time']}")
        extras = status_json.get("extras")
        if isinstance(extras, dict):
            for ek, ev in extras.items():
                val_str = str(ev).strip() if ev is not None else ""
                if val_str:
                    status_bits.append(f"{ek}: {val_str}")
        if status_bits:
            parts.append(f"[当前状态] {'，'.join(status_bits)}")

    # Capture Markdown status tables (e.g. character-card body/appearance status tables)
    table_rows: list[str] = []
    for raw_line in body_prose.splitlines():
        line = raw_line.strip()
        if "|" in line and line.count("|") >= 2:
            cells = [c.strip() for c in line.strip("|").split("|")]
            if not cells or all(re.fullmatch(r"[-:\s]+", c) for c in cells if c):
                continue
            row_text = " / ".join(c for c in cells if c)
            if row_text:
                table_rows.append(row_text)
    if table_rows:
        parts.append(f"[状态栏细节] {'；'.join(table_rows[:10])[:450]}")

    # Include compact dialogue context so actions/states spoken in quotes are visible to the prompt director
    spoken = extract_spoken_text(body_prose)
    if spoken:
        compact_spoken = re.sub(r"\s+", " ", spoken).strip()[:240]
        parts.append(f"[台词上下文] {compact_spoken}")

    return "\n".join(parts).strip()


def split_semantic_content(
    raw_content: str,
    external_reasoning: str = "",
    visual_anchor: dict[str, Any] | None = None,
) -> SplitResult:
    """Split an AI response into think, status JSON, spoken_text, and visual_cue."""
    text = raw_content or ""
    think_parts: list[str] = []

    if external_reasoning and external_reasoning.strip():
        think_parts.append(external_reasoning.strip())

    def _collect_think(match: re.Match[str]) -> str:
        inner = match.group(1).strip()
        if inner:
            think_parts.append(inner)
        return ""

    working = _THINK_TAG_RE.sub(_collect_think, text)
    if "<think" in working.lower():
        m_unclosed = _UNCLOSED_THINK_RE.search(working)
        if m_unclosed:
            inner = m_unclosed.group(1).strip()
            if inner:
                think_parts.append(inner)
            working = working[: m_unclosed.start()]

    status_blocks: list[str] = []

    def _collect_status(match: re.Match[str]) -> str:
        status_blocks.append(match.group(1))
        return ""

    working = _STATUS_TAG_RE.sub(_collect_status, working)
    status_obj: dict[str, Any] | None = None
    if status_blocks:
        # Use the last status block if the model emitted more than one
        status_obj = parse_status_block(status_blocks[-1])

    body_prose = working.strip()
    think_content = "\n\n".join(think_parts).strip() or None
    spoken_text = extract_spoken_text(body_prose)
    visual_cue = build_visual_cue(body_prose, status_obj, visual_anchor)

    return SplitResult(
        think_content=think_content,
        status_json=status_obj,
        body_prose=body_prose,
        spoken_text=spoken_text,
        visual_cue=visual_cue,
    )
