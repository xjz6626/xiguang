"""Lorebook (World Info) CRUD, JSON import, character binding, and live trigger simulator APIs."""

from __future__ import annotations

import json
from collections import defaultdict
from typing import Any

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile, status
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.sessions import _build_history_turns, _get_path_message_ids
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
    LorebookBindRequest,
    LorebookCreate,
    LorebookDetailOut,
    LorebookEntryCreate,
    LorebookEntryOut,
    LorebookEntryUpdate,
    LorebookMatchedEntryOut,
    LorebookSimulateRequest,
    LorebookSimulateResponse,
    LorebookSummaryOut,
    LorebookUpdate,
)
from app.services.card_parser import parse_lorebook_dict
from app.services.lorebook_engine import MatchedEntryInfo, evaluate_lorebooks_for_character
from app.services.prompt_assembler import assemble_prompt, detect_dynamic_macros, estimate_tokens

router = APIRouter(tags=["lorebooks"], dependencies=[Depends(require_unlocked)])


def _safe_json_list(raw: str | None) -> list[str]:
    if not raw:
        return []
    try:
        arr = json.loads(raw)
        if isinstance(arr, list):
            return [str(x) for x in arr]
    except json.JSONDecodeError:
        pass
    return []


def _entry_to_out(entry: LorebookEntry) -> LorebookEntryOut:
    warnings: list[str] = []
    if entry.trigger_mode == "constant":
        dyn = detect_dynamic_macros(entry.content)
        if dyn:
            warnings.append(
                f"常驻绿灯条目包含动态宏 {', '.join(dyn)}，为保护缓存前缀不会在顶部展开，建议改为蓝灯条目。"
            )
    return LorebookEntryOut(
        id=entry.id,
        lorebook_id=entry.lorebook_id,
        uid=entry.uid,
        name=entry.name,
        content=entry.content,
        enabled=bool(entry.enabled),
        trigger_mode=entry.trigger_mode,
        keys=_safe_json_list(entry.keys_json),
        secondary_keys=_safe_json_list(entry.secondary_keys_json),
        selective_logic=entry.selective_logic,
        use_regex=bool(entry.use_regex),
        case_sensitive=bool(entry.case_sensitive),
        insertion_position=entry.insertion_position,
        insertion_depth=entry.insertion_depth,
        insertion_order=entry.insertion_order,
        role=entry.role,
        token_count=entry.token_count,
        warnings=warnings,
        updated_at=entry.updated_at,
    )


def _matched_info_to_out(info: MatchedEntryInfo) -> LorebookMatchedEntryOut:
    return LorebookMatchedEntryOut(
        id=info.id,
        lorebook_id=info.lorebook_id,
        lorebook_name=info.lorebook_name,
        name=info.name,
        trigger_mode=info.trigger_mode,
        matched_key=info.matched_key,
        insertion_position=info.insertion_position,
        insertion_depth=info.insertion_depth,
        insertion_order=info.insertion_order,
        token_count=info.token_count,
        content_preview=info.content_preview,
    )


@router.get("/lorebooks", response_model=list[LorebookSummaryOut])
async def list_lorebooks(
    character_id: str | None = None,
    db: AsyncSession = Depends(get_db),
) -> list[LorebookSummaryOut]:
    books = (
        await db.execute(select(Lorebook).order_by(Lorebook.is_global.desc(), Lorebook.updated_at.desc()))
    ).scalars().all()
    if not books:
        return []

    book_ids = [b.id for b in books]
    entries = (
        await db.execute(select(LorebookEntry).where(LorebookEntry.lorebook_id.in_(book_ids)))
    ).scalars().all()

    counts: dict[str, tuple[int, int, int]] = defaultdict(lambda: (0, 0, 0))
    for e in entries:
        tot, const_c, sel_c = counts[e.lorebook_id]
        if e.trigger_mode == "constant":
            counts[e.lorebook_id] = (tot + 1, const_c + 1, sel_c)
        else:
            counts[e.lorebook_id] = (tot + 1, const_c, sel_c + 1)

    bindings: dict[str, bool] = {}
    if character_id:
        rows = (
            await db.execute(
                select(CharacterLorebook).where(CharacterLorebook.character_id == character_id)
            )
        ).scalars().all()
        for row in rows:
            bindings[row.lorebook_id] = bool(row.enabled)

    out: list[LorebookSummaryOut] = []
    for b in books:
        tot, const_c, sel_c = counts[b.id]
        out.append(
            LorebookSummaryOut(
                id=b.id,
                name=b.name,
                description=b.description,
                scan_depth=b.scan_depth,
                token_budget=b.token_budget,
                recursive_scanning=bool(b.recursive_scanning),
                is_global=bool(b.is_global),
                source_character_id=b.source_character_id,
                entry_count=tot,
                constant_count=const_c,
                selective_count=sel_c,
                bound_to_character=b.id in bindings,
                bound_enabled=bindings.get(b.id, False),
                created_at=b.created_at,
                updated_at=b.updated_at,
            )
        )
    return out


@router.post("/lorebooks", response_model=LorebookDetailOut, status_code=status.HTTP_201_CREATED)
async def create_lorebook(
    body: LorebookCreate,
    db: AsyncSession = Depends(get_db),
) -> LorebookDetailOut:
    book = Lorebook(
        name=body.name.strip(),
        description=body.description,
        scan_depth=body.scan_depth,
        token_budget=body.token_budget,
        recursive_scanning=1 if body.recursive_scanning else 0,
        is_global=1 if body.is_global else 0,
    )
    db.add(book)
    await db.flush()

    bound = False
    if body.bind_character_id:
        char = await db.get(Character, body.bind_character_id)
        if char:
            db.add(CharacterLorebook(character_id=char.id, lorebook_id=book.id, enabled=1))
            bound = True

    await db.commit()
    await db.refresh(book)
    return LorebookDetailOut(
        id=book.id,
        name=book.name,
        description=book.description,
        scan_depth=book.scan_depth,
        token_budget=book.token_budget,
        recursive_scanning=bool(book.recursive_scanning),
        is_global=bool(book.is_global),
        source_character_id=book.source_character_id,
        entry_count=0,
        constant_count=0,
        selective_count=0,
        bound_to_character=bound,
        bound_enabled=bound,
        entries=[],
        created_at=book.created_at,
        updated_at=book.updated_at,
    )


@router.post("/lorebooks/import", response_model=LorebookDetailOut, status_code=status.HTTP_201_CREATED)
async def import_lorebook_json(
    file: UploadFile = File(...),
    character_id: str | None = Form(default=None),
    is_global: bool = Form(default=False),
    db: AsyncSession = Depends(get_db),
) -> LorebookDetailOut:
    """Import a standalone SillyTavern World Info / Character Book .json file."""
    raw_bytes = await file.read()
    if not raw_bytes:
        raise HTTPException(status_code=400, detail={"code": "EMPTY_FILE", "message": "上传的世界书为空"})
    try:
        raw_obj = json.loads(raw_bytes.decode("utf-8-sig"))
        if not isinstance(raw_obj, dict):
            raise ValueError("世界书 JSON 必须是对象格式")
        stem = (file.filename or "导入的世界书").rsplit(".", 1)[0]
        parsed = parse_lorebook_dict(raw_obj, default_name=stem)
    except Exception as exc:
        raise HTTPException(
            status_code=400,
            detail={"code": "INVALID_LOREBOOK", "message": f"世界书解析失败：{exc}"},
        ) from exc

    book = Lorebook(
        name=parsed.name,
        description=parsed.description,
        scan_depth=parsed.scan_depth,
        token_budget=parsed.token_budget,
        recursive_scanning=1 if parsed.recursive_scanning else 0,
        is_global=1 if is_global else 0,
    )
    db.add(book)
    await db.flush()

    created_entries: list[LorebookEntry] = []
    for e in parsed.entries:
        row = LorebookEntry(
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
        db.add(row)
        created_entries.append(row)

    bound = False
    if character_id:
        char = await db.get(Character, character_id)
        if char:
            db.add(CharacterLorebook(character_id=char.id, lorebook_id=book.id, enabled=1))
            bound = True

    await db.commit()
    await db.refresh(book)
    for row in created_entries:
        await db.refresh(row)

    const_c = sum(1 for r in created_entries if r.trigger_mode == "constant")
    sel_c = len(created_entries) - const_c
    return LorebookDetailOut(
        id=book.id,
        name=book.name,
        description=book.description,
        scan_depth=book.scan_depth,
        token_budget=book.token_budget,
        recursive_scanning=bool(book.recursive_scanning),
        is_global=bool(book.is_global),
        source_character_id=book.source_character_id,
        entry_count=len(created_entries),
        constant_count=const_c,
        selective_count=sel_c,
        bound_to_character=bound,
        bound_enabled=bound,
        entries=[_entry_to_out(r) for r in created_entries],
        created_at=book.created_at,
        updated_at=book.updated_at,
    )


@router.get("/lorebooks/{lorebook_id}", response_model=LorebookDetailOut)
async def get_lorebook_detail(
    lorebook_id: str,
    character_id: str | None = None,
    db: AsyncSession = Depends(get_db),
) -> LorebookDetailOut:
    book = await db.get(Lorebook, lorebook_id)
    if not book:
        raise HTTPException(status_code=404, detail={"code": "NOT_FOUND", "message": "世界书不存在"})

    entries = (
        await db.execute(
            select(LorebookEntry)
            .where(LorebookEntry.lorebook_id == lorebook_id)
            .order_by(LorebookEntry.insertion_order.asc(), LorebookEntry.id.asc())
        )
    ).scalars().all()

    bound = False
    bound_enabled = False
    if character_id:
        link = await db.get(CharacterLorebook, (character_id, lorebook_id))
        if link:
            bound = True
            bound_enabled = bool(link.enabled)

    const_c = sum(1 for e in entries if e.trigger_mode == "constant")
    return LorebookDetailOut(
        id=book.id,
        name=book.name,
        description=book.description,
        scan_depth=book.scan_depth,
        token_budget=book.token_budget,
        recursive_scanning=bool(book.recursive_scanning),
        is_global=bool(book.is_global),
        source_character_id=book.source_character_id,
        entry_count=len(entries),
        constant_count=const_c,
        selective_count=len(entries) - const_c,
        bound_to_character=bound,
        bound_enabled=bound_enabled,
        entries=[_entry_to_out(e) for e in entries],
        created_at=book.created_at,
        updated_at=book.updated_at,
    )


@router.patch("/lorebooks/{lorebook_id}", response_model=LorebookSummaryOut)
async def update_lorebook(
    lorebook_id: str,
    body: LorebookUpdate,
    db: AsyncSession = Depends(get_db),
) -> LorebookSummaryOut:
    book = await db.get(Lorebook, lorebook_id)
    if not book:
        raise HTTPException(status_code=404, detail={"code": "NOT_FOUND", "message": "世界书不存在"})

    data = body.model_dump(exclude_unset=True)
    for k in ("name", "description", "scan_depth", "token_budget"):
        if k in data and data[k] is not None:
            setattr(book, k, data[k])
    if "recursive_scanning" in data and data["recursive_scanning"] is not None:
        book.recursive_scanning = 1 if data["recursive_scanning"] else 0
    if "is_global" in data and data["is_global"] is not None:
        book.is_global = 1 if data["is_global"] else 0

    await db.commit()
    await db.refresh(book)
    entries = (
        await db.execute(select(LorebookEntry).where(LorebookEntry.lorebook_id == lorebook_id))
    ).scalars().all()
    const_c = sum(1 for e in entries if e.trigger_mode == "constant")
    return LorebookSummaryOut(
        id=book.id,
        name=book.name,
        description=book.description,
        scan_depth=book.scan_depth,
        token_budget=book.token_budget,
        recursive_scanning=bool(book.recursive_scanning),
        is_global=bool(book.is_global),
        source_character_id=book.source_character_id,
        entry_count=len(entries),
        constant_count=const_c,
        selective_count=len(entries) - const_c,
        created_at=book.created_at,
        updated_at=book.updated_at,
    )


@router.delete("/lorebooks/{lorebook_id}")
async def delete_lorebook(lorebook_id: str, db: AsyncSession = Depends(get_db)) -> dict[str, bool]:
    book = await db.get(Lorebook, lorebook_id)
    if not book:
        raise HTTPException(status_code=404, detail={"code": "NOT_FOUND", "message": "世界书不存在"})
    await db.delete(book)
    await db.commit()
    return {"deleted": True}


@router.post("/lorebooks/{lorebook_id}/bind")
async def bind_lorebook_to_character(
    lorebook_id: str,
    body: LorebookBindRequest,
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    book = await db.get(Lorebook, lorebook_id)
    char = await db.get(Character, body.character_id)
    if not book or not char:
        raise HTTPException(status_code=404, detail={"code": "NOT_FOUND", "message": "世界书或角色不存在"})

    if body.detach:
        await db.execute(
            delete(CharacterLorebook).where(
                CharacterLorebook.character_id == char.id,
                CharacterLorebook.lorebook_id == book.id,
            )
        )
        await db.commit()
        return {"bound": False, "enabled": False}

    existing = await db.get(CharacterLorebook, (char.id, book.id))
    if existing:
        existing.enabled = 1 if body.enabled else 0
    else:
        db.add(CharacterLorebook(character_id=char.id, lorebook_id=book.id, enabled=1 if body.enabled else 0))
    await db.commit()
    return {"bound": True, "enabled": body.enabled}


# --- Lorebook Entries CRUD ---
@router.post(
    "/lorebooks/{lorebook_id}/entries",
    response_model=LorebookEntryOut,
    status_code=status.HTTP_201_CREATED,
)
async def create_lorebook_entry(
    lorebook_id: str,
    body: LorebookEntryCreate,
    db: AsyncSession = Depends(get_db),
) -> LorebookEntryOut:
    book = await db.get(Lorebook, lorebook_id)
    if not book:
        raise HTTPException(status_code=404, detail={"code": "NOT_FOUND", "message": "世界书不存在"})

    pos = body.insertion_position
    if body.trigger_mode == "constant" and pos == "at_depth":
        pos = "after_char"

    entry = LorebookEntry(
        lorebook_id=lorebook_id,
        name=body.name.strip() or "未命名条目",
        content=body.content,
        enabled=1 if body.enabled else 0,
        trigger_mode=body.trigger_mode,
        keys_json=json.dumps([k.strip() for k in body.keys if k.strip()], ensure_ascii=False),
        secondary_keys_json=json.dumps(
            [k.strip() for k in body.secondary_keys if k.strip()], ensure_ascii=False
        ),
        selective_logic=body.selective_logic,
        use_regex=1 if body.use_regex else 0,
        case_sensitive=1 if body.case_sensitive else 0,
        insertion_position=pos,
        insertion_depth=body.insertion_depth,
        insertion_order=body.insertion_order,
        role=body.role,
        token_count=estimate_tokens(body.content),
    )
    db.add(entry)
    await db.commit()
    await db.refresh(entry)
    return _entry_to_out(entry)


@router.patch("/lorebooks/{lorebook_id}/entries/{entry_id}", response_model=LorebookEntryOut)
async def update_lorebook_entry(
    lorebook_id: str,
    entry_id: str,
    body: LorebookEntryUpdate,
    db: AsyncSession = Depends(get_db),
) -> LorebookEntryOut:
    entry = await db.get(LorebookEntry, entry_id)
    if not entry or entry.lorebook_id != lorebook_id:
        raise HTTPException(status_code=404, detail={"code": "NOT_FOUND", "message": "世界书条目不存在"})

    data = body.model_dump(exclude_unset=True)
    for k in (
        "name",
        "content",
        "trigger_mode",
        "selective_logic",
        "insertion_position",
        "insertion_depth",
        "insertion_order",
        "role",
    ):
        if k in data and data[k] is not None:
            setattr(entry, k, data[k])

    if "enabled" in data and data["enabled"] is not None:
        entry.enabled = 1 if data["enabled"] else 0
    if "use_regex" in data and data["use_regex"] is not None:
        entry.use_regex = 1 if data["use_regex"] else 0
    if "case_sensitive" in data and data["case_sensitive"] is not None:
        entry.case_sensitive = 1 if data["case_sensitive"] else 0
    if "keys" in data and data["keys"] is not None:
        entry.keys_json = json.dumps([k.strip() for k in data["keys"] if k.strip()], ensure_ascii=False)
    if "secondary_keys" in data and data["secondary_keys"] is not None:
        entry.secondary_keys_json = json.dumps(
            [k.strip() for k in data["secondary_keys"] if k.strip()], ensure_ascii=False
        )
    if "content" in data:
        entry.token_count = estimate_tokens(entry.content)

    await db.commit()
    await db.refresh(entry)
    return _entry_to_out(entry)


@router.delete("/lorebooks/{lorebook_id}/entries/{entry_id}")
async def delete_lorebook_entry(
    lorebook_id: str,
    entry_id: str,
    db: AsyncSession = Depends(get_db),
) -> dict[str, bool]:
    entry = await db.get(LorebookEntry, entry_id)
    if not entry or entry.lorebook_id != lorebook_id:
        raise HTTPException(status_code=404, detail={"code": "NOT_FOUND", "message": "世界书条目不存在"})
    await db.delete(entry)
    await db.commit()
    return {"deleted": True}


# --- Live Trigger Simulator ---
@router.post("/lorebooks/simulate", response_model=LorebookSimulateResponse)
async def simulate_lorebooks(
    body: LorebookSimulateRequest,
    db: AsyncSession = Depends(get_db),
) -> LorebookSimulateResponse:
    session = await db.get(ChatSession, body.session_id)
    if not session:
        raise HTTPException(status_code=404, detail={"code": "NOT_FOUND", "message": "会话不存在"})
    char = await db.get(Character, session.character_id)
    if not char:
        raise HTTPException(status_code=404, detail={"code": "NOT_FOUND", "message": "角色不存在"})
    persona = await db.get(Persona, session.persona_id) if session.persona_id else None

    path_ids = await _get_path_message_ids(db, session.active_leaf_message_id)
    history = await _build_history_turns(db, path_ids)

    lore_eval = await evaluate_lorebooks_for_character(
        db,
        character_id=char.id,
        history=history,
        latest_user_message=body.sample_text,
    )

    try:
        llm_cfg = json.loads(session.llm_config_json) if session.llm_config_json else {}
    except json.JSONDecodeError:
        llm_cfg = {}

    assembled = assemble_prompt(
        char_name=char.name,
        user_name=persona.name if persona else "你",
        char_description=char.description,
        char_personality=char.personality,
        char_scenario=char.scenario,
        char_system_prompt=char.system_prompt,
        char_mes_example=char.mes_example,
        char_post_history=char.post_history_instructions,
        persona_description=persona.description if persona else "",
        constant_lore=lore_eval.constant_items,
        selective_lore=lore_eval.selective_items,
        history=history,
        latest_user_message=body.sample_text or None,
        authors_note=session.authors_note,
        authors_note_depth=session.authors_note_depth,
        cache_mode=session.cache_mode,
        model_name=str(llm_cfg.get("model", "")),
        include_status_instruction=bool(llm_cfg.get("include_status_instruction", True)),
        inject_runtime_clock=bool(llm_cfg.get("inject_runtime_clock", True)),
    )

    return LorebookSimulateResponse(
        constant_entries=[_matched_info_to_out(i) for i in lore_eval.constant_matched],
        triggered_selective_entries=[_matched_info_to_out(i) for i in lore_eval.selective_matched],
        budget_dropped=[_matched_info_to_out(i) for i in lore_eval.budget_dropped],
        total_constant_tokens=lore_eval.total_constant_tokens,
        total_selective_tokens=lore_eval.total_selective_tokens,
        zone1_prefix_hash=assembled.zone1_prefix_hash,
        warnings=assembled.warnings,
    )
