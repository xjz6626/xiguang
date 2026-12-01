"""Character & User Persona CRUD + SillyTavern V2/V3 PNG/JSON lossless import & export."""

from __future__ import annotations

import json
import re
from typing import Any
from urllib.parse import quote

from fastapi import APIRouter, Depends, File, HTTPException, Query, Response, UploadFile, status
from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.database import get_db
from app.core.security import require_unlocked
from app.models import (
    Character,
    CharacterLorebook,
    ChatSession,
    Lorebook,
    LorebookEntry,
    Persona,
)
from app.schemas import (
    CharacterCreate,
    CharacterImportResponse,
    CharacterOut,
    CharacterUpdate,
    LorebookSummaryOut,
    PersonaCreate,
    PersonaOut,
    PersonaUpdate,
)
from app.services.card_parser import (
    PNG_SIGNATURE,
    build_export_card_payloads,
    generate_placeholder_warm_png,
    inject_png_card_chunks,
    parse_character_json,
    parse_character_png,
)
from app.services.prompt_assembler import detect_dynamic_macros

router = APIRouter(tags=["characters"], dependencies=[Depends(require_unlocked)])

_ALLOWED_AVATAR_EXTS = {".png": ".png", ".jpg": ".jpg", ".jpeg": ".jpg", ".webp": ".webp"}
_SAFE_FILENAME_RE = re.compile(r"[^\w\u4e00-\u9fff\-.]+")


def _safe_json_loads(raw: str | None, default: Any) -> Any:
    if not raw:
        return default
    try:
        return json.loads(raw)
    except json.JSONDecodeError:
        return default


def character_to_out(char: Character, session_count: int = 0) -> CharacterOut:
    avatar_url = f"/media/{char.avatar_path.lstrip('/')}" if char.avatar_path else None
    return CharacterOut(
        id=char.id,
        name=char.name,
        nickname=char.nickname,
        avatar_url=avatar_url,
        spec_version=char.spec_version,
        description=char.description,
        personality=char.personality,
        scenario=char.scenario,
        first_mes=char.first_mes,
        alternate_greetings=_safe_json_loads(char.alternate_greetings_json, []),
        mes_example=char.mes_example,
        system_prompt=char.system_prompt,
        post_history_instructions=char.post_history_instructions,
        creator=char.creator,
        character_version=char.character_version,
        tags=_safe_json_loads(char.tags_json, []),
        default_voice_profile_id=char.default_voice_profile_id,
        visual_anchor=_safe_json_loads(char.visual_anchor_json, {}),
        is_pinned=bool(char.is_pinned),
        session_count=session_count,
        created_at=char.created_at,
        updated_at=char.updated_at,
    )


def persona_to_out(persona: Persona) -> PersonaOut:
    avatar_url = f"/media/{persona.avatar_path.lstrip('/')}" if persona.avatar_path else None
    return PersonaOut(
        id=persona.id,
        name=persona.name,
        avatar_url=avatar_url,
        description=persona.description,
        is_default=bool(persona.is_default),
        created_at=persona.created_at,
        updated_at=persona.updated_at,
    )


@router.get("/characters", response_model=list[CharacterOut])
async def list_characters(
    q: str = "",
    tag: str = "",
    db: AsyncSession = Depends(get_db),
) -> list[CharacterOut]:
    stmt = select(Character).order_by(Character.is_pinned.desc(), Character.updated_at.desc())
    rows = (await db.execute(stmt)).scalars().all()

    counts_stmt = select(ChatSession.character_id, func.count(ChatSession.id)).group_by(
        ChatSession.character_id
    )
    counts = dict((await db.execute(counts_stmt)).all())

    q_lower = q.strip().lower()
    tag_lower = tag.strip().lower()
    results: list[CharacterOut] = []
    for char in rows:
        out = character_to_out(char, session_count=int(counts.get(char.id, 0)))
        if tag_lower and not any(t.lower() == tag_lower for t in out.tags):
            continue
        if q_lower:
            haystack = " ".join([out.name, out.nickname or "", out.description, *out.tags]).lower()
            if q_lower not in haystack:
                continue
        results.append(out)
    return results


@router.post("/characters", response_model=CharacterOut, status_code=status.HTTP_201_CREATED)
async def create_character(
    body: CharacterCreate,
    db: AsyncSession = Depends(get_db),
) -> CharacterOut:
    char = Character(
        name=body.name.strip(),
        nickname=body.nickname,
        spec_version="custom",
        description=body.description,
        personality=body.personality,
        scenario=body.scenario,
        first_mes=body.first_mes,
        alternate_greetings_json=json.dumps(body.alternate_greetings, ensure_ascii=False),
        mes_example=body.mes_example,
        system_prompt=body.system_prompt,
        post_history_instructions=body.post_history_instructions,
        tags_json=json.dumps(body.tags, ensure_ascii=False),
        visual_anchor_json=json.dumps(body.visual_anchor, ensure_ascii=False),
        is_pinned=1 if body.is_pinned else 0,
    )
    db.add(char)
    await db.commit()
    await db.refresh(char)
    return character_to_out(char, session_count=0)


@router.post(
    "/characters/import",
    response_model=CharacterImportResponse,
    status_code=status.HTTP_201_CREATED,
)
async def import_character_card(
    file: UploadFile = File(...),
    db: AsyncSession = Depends(get_db),
) -> CharacterImportResponse:
    """Losslessly import a SillyTavern V2/V3 .png (ccv3/chara chunk) or .json character card."""
    raw_bytes = await file.read()
    if not raw_bytes:
        raise HTTPException(status_code=400, detail={"code": "EMPTY_FILE", "message": "上传文件为空"})
    if len(raw_bytes) > 25 * 1024 * 1024:
        raise HTTPException(status_code=413, detail={"code": "FILE_TOO_LARGE", "message": "角色卡不能超过 25MB"})

    filename = (file.filename or "").lower()
    is_png = raw_bytes[:8] == PNG_SIGNATURE or filename.endswith(".png")

    try:
        if is_png:
            parsed = parse_character_png(raw_bytes)
        else:
            raw_obj = json.loads(raw_bytes.decode("utf-8-sig"))
            if not isinstance(raw_obj, dict):
                raise ValueError("JSON 根节点必须是对象")
            parsed = parse_character_json(raw_obj)
    except Exception as exc:
        raise HTTPException(
            status_code=400,
            detail={"code": "INVALID_CARD", "message": f"角色卡解析失败：{exc}"},
        ) from exc

    char = Character(
        name=parsed.name,
        nickname=parsed.nickname,
        spec_version=parsed.spec_version,
        description=parsed.description,
        personality=parsed.personality,
        scenario=parsed.scenario,
        first_mes=parsed.first_mes,
        alternate_greetings_json=json.dumps(parsed.alternate_greetings, ensure_ascii=False),
        mes_example=parsed.mes_example,
        system_prompt=parsed.system_prompt,
        post_history_instructions=parsed.post_history_instructions,
        creator=parsed.creator,
        character_version=parsed.character_version,
        tags_json=json.dumps(parsed.tags, ensure_ascii=False),
        raw_card_json=json.dumps(parsed.raw_card, ensure_ascii=False),
        is_pinned=0,
    )
    db.add(char)
    await db.flush()

    if is_png:
        settings = get_settings()
        settings.ensure_directories()
        rel_path = f"avatars/{char.id}.png"
        (settings.media_dir / rel_path).write_bytes(raw_bytes)
        char.avatar_path = rel_path

    warnings = list(parsed.warnings)
    # Check static fields for accidental dynamic macros
    for field_label, field_val in (
        ("角色设定", parsed.description),
        ("故事背景", parsed.scenario),
        ("系统指令", parsed.system_prompt),
    ):
        found_dyn = detect_dynamic_macros(field_val)
        if found_dyn:
            warnings.append(
                f"{field_label}中包含动态宏 {', '.join(found_dyn)}，运行时将锁定在静态区不展开以保护 Prompt Cache。"
            )

    imported_book_out: LorebookSummaryOut | None = None
    if parsed.embedded_lorebook is not None:
        eb = parsed.embedded_lorebook
        book = Lorebook(
            name=eb.name,
            description=eb.description,
            scan_depth=eb.scan_depth,
            token_budget=eb.token_budget,
            recursive_scanning=1 if eb.recursive_scanning else 0,
            is_global=0,
            source_character_id=char.id,
        )
        db.add(book)
        await db.flush()

        const_cnt = 0
        sel_cnt = 0
        for e in eb.entries:
            if e.trigger_mode == "constant":
                const_cnt += 1
            else:
                sel_cnt += 1
            db.add(
                LorebookEntry(
                    lorebook_id=book.id,
                    uid=e.uid,
                    name=e.name,
                    content=e.content,
                    enabled=1 if e.enabled else 0,
                    trigger_mode=e.trigger_mode,
                    keys_json=json.dumps(e.keys, ensure_ascii=False),
                    secondary_keys_json=json.dumps(e.secondary_keys, ensure_ascii=False),
                    selective_logic=e.selective_logic,
                    use_regex=1 if e.use_regex else 0,
                    case_sensitive=1 if e.case_sensitive else 0,
                    insertion_position=e.insertion_position,
                    insertion_depth=e.insertion_depth,
                    insertion_order=e.insertion_order,
                    role=e.role,
                    token_count=e.token_count,
                )
            )

        db.add(CharacterLorebook(character_id=char.id, lorebook_id=book.id, enabled=1))
        await db.flush()
        await db.refresh(book)
        imported_book_out = LorebookSummaryOut(
            id=book.id,
            name=book.name,
            description=book.description,
            scan_depth=book.scan_depth,
            token_budget=book.token_budget,
            recursive_scanning=bool(book.recursive_scanning),
            is_global=bool(book.is_global),
            source_character_id=book.source_character_id,
            entry_count=len(eb.entries),
            constant_count=const_cnt,
            selective_count=sel_cnt,
            bound_to_character=True,
            bound_enabled=True,
            created_at=book.created_at,
            updated_at=book.updated_at,
        )

    await db.commit()
    await db.refresh(char)
    return CharacterImportResponse(
        character=character_to_out(char, session_count=0),
        imported_lorebook=imported_book_out,
        alternate_greetings_count=len(parsed.alternate_greetings),
        warnings=warnings,
    )


@router.get("/characters/{character_id}/export")
async def export_character_card(
    character_id: str,
    format: str = Query(default="png", pattern="^(png|json)$"),
    db: AsyncSession = Depends(get_db),
) -> Response:
    """Losslessly export a character card as dual-chunk (ccv3+chara) PNG or V3 JSON."""
    char = await db.get(Character, character_id)
    if not char:
        raise HTTPException(status_code=404, detail={"code": "NOT_FOUND", "message": "角色不存在"})

    # Rebuild embedded character_book if one belongs to this character
    embedded_book = (
        await db.execute(
            select(Lorebook).where(Lorebook.source_character_id == char.id).limit(1)
        )
    ).scalar_one_or_none()

    embedded_book_dict: dict[str, Any] | None = None
    if embedded_book is not None:
        entries = (
            await db.execute(
                select(LorebookEntry)
                .where(LorebookEntry.lorebook_id == embedded_book.id)
                .order_by(LorebookEntry.insertion_order.asc(), LorebookEntry.id.asc())
            )
        ).scalars().all()
        embedded_book_dict = {
            "name": embedded_book.name,
            "description": embedded_book.description,
            "scan_depth": embedded_book.scan_depth,
            "token_budget": embedded_book.token_budget,
            "recursive_scanning": bool(embedded_book.recursive_scanning),
            "extensions": {},
            "entries": [
                {
                    "id": e.uid if e.uid is not None else idx,
                    "keys": _safe_json_loads(e.keys_json, []),
                    "secondary_keys": _safe_json_loads(e.secondary_keys_json, []),
                    "comment": e.name,
                    "content": e.content,
                    "constant": e.trigger_mode == "constant",
                    "selective": e.trigger_mode != "constant",
                    "insertion_order": e.insertion_order,
                    "enabled": bool(e.enabled),
                    "position": e.insertion_position,
                    "use_regex": bool(e.use_regex),
                    "case_sensitive": bool(e.case_sensitive),
                    "extensions": {
                        "depth": e.insertion_depth,
                        "role": {"system": 0, "user": 1, "assistant": 2}.get(e.role, 0),
                        "selectiveLogic": {
                            "AND_ANY": 0,
                            "NOT_ALL": 1,
                            "NOT_ANY": 2,
                            "AND_ALL": 3,
                        }.get(e.selective_logic, 0),
                    },
                }
                for idx, e in enumerate(entries)
            ],
        }

    card_v3, card_v2 = build_export_card_payloads(
        raw_card_json=char.raw_card_json,
        name=char.name,
        nickname=char.nickname,
        description=char.description,
        personality=char.personality,
        scenario=char.scenario,
        first_mes=char.first_mes,
        alternate_greetings=_safe_json_loads(char.alternate_greetings_json, []),
        mes_example=char.mes_example,
        system_prompt=char.system_prompt,
        post_history_instructions=char.post_history_instructions,
        creator=char.creator,
        character_version=char.character_version,
        tags=_safe_json_loads(char.tags_json, []),
        embedded_lorebook=embedded_book_dict,
    )

    safe_stem = _SAFE_FILENAME_RE.sub("_", char.name).strip("_") or "character"
    encoded_name = quote(f"{safe_stem}.{format}")

    if format == "json":
        payload = json.dumps(card_v3, ensure_ascii=False, indent=2).encode("utf-8")
        return Response(
            content=payload,
            media_type="application/json; charset=utf-8",
            headers={"Content-Disposition": f"attachment; filename*=UTF-8''{encoded_name}"},
        )

    settings = get_settings()
    base_png: bytes | None = None
    if char.avatar_path:
        avatar_file = (settings.media_dir / char.avatar_path).resolve()
        if avatar_file.is_file():
            data = avatar_file.read_bytes()
            if data[:8] == PNG_SIGNATURE:
                base_png = data
    if base_png is None:
        base_png = generate_placeholder_warm_png()

    out_png = inject_png_card_chunks(base_png, card_v3=card_v3, card_v2=card_v2)
    return Response(
        content=out_png,
        media_type="image/png",
        headers={"Content-Disposition": f"attachment; filename*=UTF-8''{encoded_name}"},
    )


@router.post("/characters/{character_id}/avatar", response_model=CharacterOut)
async def upload_character_avatar(
    character_id: str,
    file: UploadFile = File(...),
    db: AsyncSession = Depends(get_db),
) -> CharacterOut:
    char = await db.get(Character, character_id)
    if not char:
        raise HTTPException(status_code=404, detail={"code": "NOT_FOUND", "message": "角色不存在"})
    raw = await file.read()
    if not raw or len(raw) > 15 * 1024 * 1024:
        raise HTTPException(status_code=400, detail={"code": "INVALID_IMAGE", "message": "图片大小需在 15MB 以内"})

    orig = (file.filename or "").lower()
    ext = next((v for k, v in _ALLOWED_AVATAR_EXTS.items() if orig.endswith(k)), ".png")
    settings = get_settings()
    settings.ensure_directories()
    rel_path = f"avatars/{char.id}{ext}"
    (settings.media_dir / rel_path).write_bytes(raw)
    char.avatar_path = rel_path
    await db.commit()
    await db.refresh(char)
    count = await db.scalar(
        select(func.count(ChatSession.id)).where(ChatSession.character_id == character_id)
    )
    return character_to_out(char, session_count=int(count or 0))


@router.get("/characters/{character_id}", response_model=CharacterOut)
async def get_character(character_id: str, db: AsyncSession = Depends(get_db)) -> CharacterOut:
    char = await db.get(Character, character_id)
    if not char:
        raise HTTPException(status_code=404, detail={"code": "NOT_FOUND", "message": "角色不存在"})
    count = await db.scalar(
        select(func.count(ChatSession.id)).where(ChatSession.character_id == character_id)
    )
    return character_to_out(char, session_count=int(count or 0))


@router.patch("/characters/{character_id}", response_model=CharacterOut)
async def update_character(
    character_id: str,
    body: CharacterUpdate,
    db: AsyncSession = Depends(get_db),
) -> CharacterOut:
    char = await db.get(Character, character_id)
    if not char:
        raise HTTPException(status_code=404, detail={"code": "NOT_FOUND", "message": "角色不存在"})

    data = body.model_dump(exclude_unset=True)
    for field in (
        "name",
        "nickname",
        "description",
        "personality",
        "scenario",
        "first_mes",
        "mes_example",
        "system_prompt",
        "post_history_instructions",
    ):
        if field in data:
            setattr(char, field, data[field])
    if "alternate_greetings" in data:
        char.alternate_greetings_json = json.dumps(data["alternate_greetings"], ensure_ascii=False)
    if "tags" in data:
        char.tags_json = json.dumps(data["tags"], ensure_ascii=False)
    if "default_voice_profile_id" in data:
        char.default_voice_profile_id = data["default_voice_profile_id"]
    if "visual_anchor" in data:
        char.visual_anchor_json = json.dumps(data["visual_anchor"], ensure_ascii=False)
    if "is_pinned" in data:
        char.is_pinned = 1 if data["is_pinned"] else 0

    await db.commit()
    await db.refresh(char)
    count = await db.scalar(
        select(func.count(ChatSession.id)).where(ChatSession.character_id == character_id)
    )
    return character_to_out(char, session_count=int(count or 0))


@router.delete("/characters/{character_id}")
async def delete_character(character_id: str, db: AsyncSession = Depends(get_db)) -> dict[str, bool]:
    char = await db.get(Character, character_id)
    if not char:
        raise HTTPException(status_code=404, detail={"code": "NOT_FOUND", "message": "角色不存在"})
    await db.delete(char)
    await db.commit()
    return {"deleted": True}


# --- Personas ---
@router.get("/personas", response_model=list[PersonaOut])
async def list_personas(db: AsyncSession = Depends(get_db)) -> list[PersonaOut]:
    rows = (
        await db.execute(select(Persona).order_by(Persona.is_default.desc(), Persona.updated_at.desc()))
    ).scalars().all()
    return [persona_to_out(p) for p in rows]


@router.post("/personas", response_model=PersonaOut, status_code=status.HTTP_201_CREATED)
async def create_persona(body: PersonaCreate, db: AsyncSession = Depends(get_db)) -> PersonaOut:
    if body.is_default:
        await db.execute(update(Persona).values(is_default=0))
    persona = Persona(
        name=body.name.strip(),
        description=body.description,
        is_default=1 if body.is_default else 0,
    )
    db.add(persona)
    await db.commit()
    await db.refresh(persona)
    return persona_to_out(persona)


@router.patch("/personas/{persona_id}", response_model=PersonaOut)
async def update_persona(
    persona_id: str,
    body: PersonaUpdate,
    db: AsyncSession = Depends(get_db),
) -> PersonaOut:
    persona = await db.get(Persona, persona_id)
    if not persona:
        raise HTTPException(status_code=404, detail={"code": "NOT_FOUND", "message": "用户人设不存在"})
    data = body.model_dump(exclude_unset=True)
    if data.get("is_default"):
        await db.execute(update(Persona).values(is_default=0))
    if "name" in data and data["name"] is not None:
        persona.name = data["name"].strip()
    if "description" in data and data["description"] is not None:
        persona.description = data["description"]
    if "is_default" in data and data["is_default"] is not None:
        persona.is_default = 1 if data["is_default"] else 0
    await db.commit()
    await db.refresh(persona)
    return persona_to_out(persona)


@router.delete("/personas/{persona_id}")
async def delete_persona(persona_id: str, db: AsyncSession = Depends(get_db)) -> dict[str, bool]:
    persona = await db.get(Persona, persona_id)
    if not persona:
        raise HTTPException(status_code=404, detail={"code": "NOT_FOUND", "message": "用户人设不存在"})
    await db.delete(persona)
    await db.commit()
    return {"deleted": True}
