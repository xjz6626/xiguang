"""Lossless SillyTavern V2 / V3 Character Card (.png tEXt/zTXt/iTXt & .json) parser and exporter."""

from __future__ import annotations

import base64
import copy
import json
import struct
import zlib
from dataclasses import dataclass, field
from typing import Any

from app.services.prompt_assembler import estimate_tokens

PNG_SIGNATURE = b"\x89PNG\r\n\x1a\n"

_SELECTIVE_LOGIC_INT_MAP: dict[int, str] = {
    0: "AND_ANY",
    1: "NOT_ALL",
    2: "NOT_ANY",
    3: "AND_ALL",
}

_POSITION_MAP: dict[Any, str] = {
    0: "before_char",
    1: "after_char",
    "before_char": "before_char",
    "after_char": "after_char",
    "before_an": "at_depth",
    "after_an": "at_depth",
    "at_depth": "at_depth",
    4: "at_depth",
}

_ROLE_INT_MAP: dict[int, str] = {
    0: "system",
    1: "user",
    2: "assistant",
}


@dataclass(slots=True)
class ParsedLoreEntry:
    uid: int | None
    name: str
    content: str
    enabled: bool
    trigger_mode: str  # constant | selective
    keys: list[str]
    secondary_keys: list[str]
    selective_logic: str
    use_regex: bool
    case_sensitive: bool
    insertion_position: str
    insertion_depth: int
    insertion_order: int
    role: str
    token_count: int


@dataclass(slots=True)
class ParsedLorebook:
    name: str
    description: str = ""
    scan_depth: int = 6
    token_budget: int = 1200
    recursive_scanning: bool = False
    entries: list[ParsedLoreEntry] = field(default_factory=list)


@dataclass(slots=True)
class ParsedCharacterCard:
    spec_version: str  # v3 | v2 | v1
    name: str
    nickname: str | None
    description: str
    personality: str
    scenario: str
    first_mes: str
    alternate_greetings: list[str]
    mes_example: str
    system_prompt: str
    post_history_instructions: str
    creator: str
    character_version: str
    tags: list[str]
    raw_card: dict[str, Any]
    embedded_lorebook: ParsedLorebook | None = None
    warnings: list[str] = field(default_factory=list)


# ----------------------------------------------------------------------
# Low-level PNG Chunk Reader & Writer (zero Pillow text truncation issues)
# ----------------------------------------------------------------------
def _iter_png_chunks(png_bytes: bytes) -> list[tuple[bytes, bytes]]:
    if len(png_bytes) < 8 or png_bytes[:8] != PNG_SIGNATURE:
        raise ValueError("无效的 PNG 文件头")
    chunks: list[tuple[bytes, bytes]] = []
    pos = 8
    total = len(png_bytes)
    while pos + 12 <= total:
        length = struct.unpack(">I", png_bytes[pos : pos + 4])[0]
        chunk_type = png_bytes[pos + 4 : pos + 8]
        data_start = pos + 8
        data_end = data_start + length
        if data_end + 4 > total:
            raise ValueError("PNG 文件块长度异常或已损坏")
        chunk_data = png_bytes[data_start:data_end]
        chunks.append((chunk_type, chunk_data))
        pos = data_end + 4
        if chunk_type == b"IEND":
            break
    return chunks


def _pack_png_chunk(chunk_type: bytes, data: bytes) -> bytes:
    crc = zlib.crc32(chunk_type + data) & 0xFFFFFFFF
    return struct.pack(">I", len(data)) + chunk_type + data + struct.pack(">I", crc)


def extract_png_text_chunks(png_bytes: bytes) -> dict[str, str]:
    """Extract all tEXt, zTXt, and iTXt keyword -> text payloads from a PNG."""
    result: dict[str, str] = {}
    for chunk_type, data in _iter_png_chunks(png_bytes):
        if chunk_type == b"tEXt":
            nul = data.find(b"\x00")
            if nul == -1:
                continue
            key = data[:nul].decode("latin-1", errors="replace").strip()
            val = data[nul + 1 :].decode("latin-1", errors="replace")
            result[key.lower()] = val
        elif chunk_type == b"zTXt":
            nul = data.find(b"\x00")
            if nul == -1 or nul + 2 > len(data):
                continue
            key = data[:nul].decode("latin-1", errors="replace").strip()
            comp_method = data[nul + 1]
            if comp_method == 0:
                try:
                    val = zlib.decompress(data[nul + 2 :]).decode("latin-1", errors="replace")
                    result[key.lower()] = val
                except zlib.error:
                    continue
        elif chunk_type == b"iTXt":
            nul1 = data.find(b"\x00")
            if nul1 == -1 or nul1 + 3 > len(data):
                continue
            key = data[:nul1].decode("latin-1", errors="replace").strip()
            comp_flag = data[nul1 + 1]
            comp_method = data[nul1 + 2]
            rest = data[nul1 + 3 :]
            # Skip language_tag\0 and translated_keyword\0
            nul2 = rest.find(b"\x00")
            if nul2 == -1:
                continue
            rest = rest[nul2 + 1 :]
            nul3 = rest.find(b"\x00")
            if nul3 == -1:
                continue
            text_bytes = rest[nul3 + 1 :]
            if comp_flag == 1 and comp_method == 0:
                try:
                    text_bytes = zlib.decompress(text_bytes)
                except zlib.error:
                    continue
            result[key.lower()] = text_bytes.decode("utf-8", errors="replace")
    return result


def inject_png_card_chunks(png_bytes: bytes, card_v3: dict[str, Any], card_v2: dict[str, Any]) -> bytes:
    """Write lossless ccv3 (V3) + chara (V2) tEXt chunks into a PNG before IEND."""
    chunks = _iter_png_chunks(png_bytes)
    filtered: list[tuple[bytes, bytes]] = []
    for ctype, cdata in chunks:
        if ctype in (b"tEXt", b"zTXt", b"iTXt"):
            nul = cdata.find(b"\x00")
            if nul != -1:
                key = cdata[:nul].decode("latin-1", errors="replace").strip().lower()
                if key in ("ccv3", "chara"):
                    continue
        filtered.append((ctype, cdata))

    v3_b64 = base64.b64encode(json.dumps(card_v3, ensure_ascii=False).encode("utf-8")).decode("ascii")
    v2_b64 = base64.b64encode(json.dumps(card_v2, ensure_ascii=False).encode("utf-8")).decode("ascii")
    new_chunks = [
        (b"tEXt", b"ccv3\x00" + v3_b64.encode("latin-1")),
        (b"tEXt", b"chara\x00" + v2_b64.encode("latin-1")),
    ]

    out = bytearray(PNG_SIGNATURE)
    inserted = False
    for ctype, cdata in filtered:
        if ctype == b"IEND" and not inserted:
            for ntype, ndata in new_chunks:
                out.extend(_pack_png_chunk(ntype, ndata))
            inserted = True
        out.extend(_pack_png_chunk(ctype, cdata))
    if not inserted:
        for ntype, ndata in new_chunks:
            out.extend(_pack_png_chunk(ntype, ndata))
        out.extend(_pack_png_chunk(b"IEND", b""))
    return bytes(out)


def generate_placeholder_warm_png(width: int = 320, height: int = 420) -> bytes:
    """Create a valid minimal warm-rose editorial PNG when exporting a character with no avatar."""
    # Warm rose-linen RGB (#D89AA6)
    row = b"\x00" + (b"\xd8\x9a\xa6" * width)
    raw_scanlines = row * height
    ihdr = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    idat = zlib.compress(raw_scanlines, level=6)
    return (
        PNG_SIGNATURE
        + _pack_png_chunk(b"IHDR", ihdr)
        + _pack_png_chunk(b"IDAT", idat)
        + _pack_png_chunk(b"IEND", b"")
    )


# ----------------------------------------------------------------------
# Lorebook Normalization (supports ST V2/V3 character_book & standalone World Info)
# ----------------------------------------------------------------------
def _coerce_str_list(val: Any) -> list[str]:
    if isinstance(val, list):
        return [str(x).strip() for x in val if str(x).strip()]
    if isinstance(val, str):
        return [p.strip() for p in val.split(",") if p.strip()]
    return []


def parse_lorebook_dict(raw_book: dict[str, Any], default_name: str = "导入的世界书") -> ParsedLorebook:
    name = str(raw_book.get("name") or default_name).strip() or default_name
    description = str(raw_book.get("description") or "").strip()
    scan_depth = int(raw_book.get("scan_depth") or raw_book.get("scanDepth") or 6)
    token_budget = int(raw_book.get("token_budget") or raw_book.get("tokenBudget") or 1200)
    recursive = bool(raw_book.get("recursive_scanning") or raw_book.get("recursiveScanning") or False)

    raw_entries = raw_book.get("entries")
    entry_dicts: list[dict[str, Any]] = []
    if isinstance(raw_entries, list):
        entry_dicts = [e for e in raw_entries if isinstance(e, dict)]
    elif isinstance(raw_entries, dict):
        # Standalone SillyTavern World Info JSON uses {"0": {...}, "1": {...}}
        for k, v in sorted(raw_entries.items(), key=lambda kv: int(kv[0]) if str(kv[0]).isdigit() else 999999):
            if isinstance(v, dict):
                entry_dicts.append(v)

    parsed_entries: list[ParsedLoreEntry] = []
    for idx, e in enumerate(entry_dicts):
        ext = e.get("extensions") if isinstance(e.get("extensions"), dict) else {}
        content = str(e.get("content") or "")
        entry_name = str(e.get("comment") or e.get("name") or f"条目 #{idx + 1}").strip()

        # Enabled handling: V2/V3 uses `enabled` (bool); standalone ST WI often uses `disable` (bool)
        if "enabled" in e:
            enabled = bool(e["enabled"])
        elif "disable" in e:
            enabled = not bool(e["disable"])
        else:
            enabled = True

        is_constant = bool(e.get("constant") or ext.get("constant") or False)
        trigger_mode = "constant" if is_constant else "selective"

        keys = _coerce_str_list(e.get("keys") if "keys" in e else e.get("key"))
        secondary_keys = _coerce_str_list(
            e.get("secondary_keys") if "secondary_keys" in e else e.get("keysecondary")
        )

        raw_logic = e.get("selectiveLogic", ext.get("selectiveLogic", e.get("selective_logic", 0)))
        if isinstance(raw_logic, int):
            selective_logic = _SELECTIVE_LOGIC_INT_MAP.get(raw_logic, "AND_ANY")
        else:
            logic_str = str(raw_logic).upper()
            selective_logic = logic_str if logic_str in ("AND_ANY", "AND_ALL", "NOT_ANY", "NOT_ALL") else "AND_ANY"

        use_regex = bool(e.get("use_regex") or ext.get("use_regex") or False)
        case_sensitive = bool(e.get("case_sensitive") or ext.get("case_sensitive") or False)

        raw_pos = e.get("position", ext.get("position", "after_char" if is_constant else "at_depth"))
        insertion_position = _POSITION_MAP.get(raw_pos, "after_char" if is_constant else "at_depth")
        if not is_constant and insertion_position != "at_depth":
            # Selective entries still preserve insertion_depth cleanly
            insertion_position = "at_depth"

        insertion_depth = int(e.get("depth", ext.get("depth", 1)) or 1)
        insertion_order = int(e.get("insertion_order", e.get("order", 100)) or 100)

        raw_role = ext.get("role", e.get("role", 0))
        if isinstance(raw_role, int):
            role = _ROLE_INT_MAP.get(raw_role, "system")
        else:
            role_str = str(raw_role).lower()
            role = role_str if role_str in ("system", "user", "assistant") else "system"

        raw_uid = e.get("uid", e.get("id", idx))
        uid = int(raw_uid) if isinstance(raw_uid, int) or (isinstance(raw_uid, str) and raw_uid.isdigit()) else idx

        parsed_entries.append(
            ParsedLoreEntry(
                uid=uid,
                name=entry_name,
                content=content,
                enabled=enabled,
                trigger_mode=trigger_mode,
                keys=keys,
                secondary_keys=secondary_keys,
                selective_logic=selective_logic,
                use_regex=use_regex,
                case_sensitive=case_sensitive,
                insertion_position=insertion_position,
                insertion_depth=max(0, insertion_depth),
                insertion_order=insertion_order,
                role=role,
                token_count=estimate_tokens(content),
            )
        )

    return ParsedLorebook(
        name=name,
        description=description,
        scan_depth=max(1, scan_depth),
        token_budget=max(100, token_budget),
        recursive_scanning=recursive,
        entries=parsed_entries,
    )


# ----------------------------------------------------------------------
# Character Card Parsing (V3 / V2 / V1 JSON & PNG)
# ----------------------------------------------------------------------
def _decode_base64_json(b64_str: str) -> dict[str, Any]:
    cleaned = b64_str.strip()
    padding = (-len(cleaned)) % 4
    if padding:
        cleaned += "=" * padding
    raw_bytes = base64.b64decode(cleaned)
    obj = json.loads(raw_bytes.decode("utf-8"))
    if not isinstance(obj, dict):
        raise ValueError("角色卡载荷不是有效的 JSON 对象")
    return obj


def parse_character_json(raw_obj: dict[str, Any]) -> ParsedCharacterCard:
    warnings: list[str] = []
    spec = str(raw_obj.get("spec") or "").lower()
    if spec == "chara_card_v3" and isinstance(raw_obj.get("data"), dict):
        spec_version = "v3"
        data = raw_obj["data"]
    elif spec == "chara_card_v2" and isinstance(raw_obj.get("data"), dict):
        spec_version = "v2"
        data = raw_obj["data"]
    elif isinstance(raw_obj.get("data"), dict) and "name" in raw_obj["data"]:
        spec_version = "v2"
        data = raw_obj["data"]
    else:
        spec_version = "v1"
        data = raw_obj

    name = str(data.get("name") or "").strip()
    if not name:
        raise ValueError("角色卡缺少必填字段 name")

    nickname_raw = data.get("nickname")
    nickname = str(nickname_raw).strip() if isinstance(nickname_raw, str) and nickname_raw.strip() else None

    alt_raw = data.get("alternate_greetings")
    alt_greetings = [str(g) for g in alt_raw if isinstance(g, str) and g.strip()] if isinstance(alt_raw, list) else []

    tags = _coerce_str_list(data.get("tags"))

    embedded_book: ParsedLorebook | None = None
    raw_book = data.get("character_book")
    if isinstance(raw_book, dict) and raw_book.get("entries"):
        embedded_book = parse_lorebook_dict(raw_book, default_name=f"{name} · 内嵌世界书")
        if not embedded_book.entries:
            embedded_book = None

    return ParsedCharacterCard(
        spec_version=spec_version,
        name=name,
        nickname=nickname,
        description=str(data.get("description") or ""),
        personality=str(data.get("personality") or ""),
        scenario=str(data.get("scenario") or ""),
        first_mes=str(data.get("first_mes") or ""),
        alternate_greetings=alt_greetings,
        mes_example=str(data.get("mes_example") or ""),
        system_prompt=str(data.get("system_prompt") or ""),
        post_history_instructions=str(data.get("post_history_instructions") or ""),
        creator=str(data.get("creator") or ""),
        character_version=str(data.get("character_version") or ""),
        tags=tags,
        raw_card=raw_obj,
        embedded_lorebook=embedded_book,
        warnings=warnings,
    )


def parse_character_png(png_bytes: bytes) -> ParsedCharacterCard:
    text_chunks = extract_png_text_chunks(png_bytes)
    if "ccv3" in text_chunks:
        raw_obj = _decode_base64_json(text_chunks["ccv3"])
        card = parse_character_json(raw_obj)
        card.spec_version = "v3"
        return card
    if "chara" in text_chunks:
        raw_obj = _decode_base64_json(text_chunks["chara"])
        card = parse_character_json(raw_obj)
        return card
    raise ValueError("该 PNG 未包含 SillyTavern 角色卡元数据（缺少 ccv3 或 chara tEXt 块）")


def build_export_card_payloads(
    *,
    raw_card_json: str,
    name: str,
    nickname: str | None,
    description: str,
    personality: str,
    scenario: str,
    first_mes: str,
    alternate_greetings: list[str],
    mes_example: str,
    system_prompt: str,
    post_history_instructions: str,
    creator: str,
    character_version: str,
    tags: list[str],
    embedded_lorebook: dict[str, Any] | None = None,
) -> tuple[dict[str, Any], dict[str, Any]]:
    """Rebuild lossless V3 and V2-compatible character card payloads preserving all extensions."""
    try:
        base_raw = json.loads(raw_card_json) if raw_card_json else {}
        if not isinstance(base_raw, dict):
            base_raw = {}
    except json.JSONDecodeError:
        base_raw = {}

    existing_data = copy.deepcopy(base_raw.get("data")) if isinstance(base_raw.get("data"), dict) else {}
    existing_data.update(
        {
            "name": name,
            "description": description,
            "personality": personality,
            "scenario": scenario,
            "first_mes": first_mes,
            "alternate_greetings": alternate_greetings,
            "mes_example": mes_example,
            "system_prompt": system_prompt,
            "post_history_instructions": post_history_instructions,
            "creator": creator,
            "character_version": character_version,
            "tags": tags,
        }
    )
    if nickname:
        existing_data["nickname"] = nickname
    elif "nickname" not in existing_data:
        existing_data["nickname"] = ""
    if "extensions" not in existing_data:
        existing_data["extensions"] = {}
    if embedded_lorebook is not None:
        existing_data["character_book"] = embedded_lorebook

    card_v3 = {
        "spec": "chara_card_v3",
        "spec_version": "3.0",
        "data": existing_data,
    }
    card_v2 = {
        "spec": "chara_card_v2",
        "spec_version": "2.0",
        "data": copy.deepcopy(existing_data),
    }
    return card_v3, card_v2
