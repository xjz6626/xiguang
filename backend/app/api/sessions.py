"""Chat Sessions, Tree Branching, Swipes (< 2/5 >), Prompt Preview, and SSE Streaming APIs."""

from __future__ import annotations

import json
from collections import defaultdict
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, status
from fastapi.responses import StreamingResponse
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.characters import character_to_out, persona_to_out
from app.core.config import get_settings
from app.core.database import get_db, get_session_factory
from app.core.security import require_unlocked
from app.models import (
    Character,
    CharacterLorebook,
    ChatBranch,
    ChatSession,
    Lorebook,
    LorebookEntry,
    MediaAsset,
    Message,
    MessageSwipe,
    Persona,
)
from app.schemas import (
    ChatBranchOut,
    CompactTreeNodeOut,
    EditSwipeRequest,
    ForkBranchRequest,
    MediaAssetOut,
    MessageNodeOut,
    MessageSwipeOut,
    PromptPreviewResponse,
    SessionCreate,
    SessionSummaryOut,
    SessionTreeResponse,
    SessionUpdate,
    StopStreamRequest,
    StreamMessageRequest,
    SwitchLeafRequest,
    SwitchSwipeRequest,
)
from app.services.llm_gateway import (
    UsageStats,
    get_cancellation_registry,
    stream_chat_completion,
)
from app.services.lorebook_engine import evaluate_lorebooks_for_character
from app.services.prompt_assembler import HistoryTurn, assemble_prompt, expand_static_macros
from app.services.semantic_splitter import split_semantic_content

router = APIRouter(tags=["sessions"], dependencies=[Depends(require_unlocked)])


def _safe_json(raw: str | None, default: Any) -> Any:
    if not raw:
        return default
    try:
        return json.loads(raw)
    except json.JSONDecodeError:
        return default


def _session_to_out(session: ChatSession) -> SessionSummaryOut:
    return SessionSummaryOut(
        id=session.id,
        character_id=session.character_id,
        persona_id=session.persona_id,
        title=session.title,
        active_leaf_message_id=session.active_leaf_message_id,
        authors_note=session.authors_note,
        authors_note_depth=session.authors_note_depth,
        cache_mode=session.cache_mode,
        llm_config=_safe_json(session.llm_config_json, {}),
        summary_stats=_safe_json(session.summary_stats_json, {}),
        created_at=session.created_at,
        updated_at=session.updated_at,
    )


def _media_to_out(asset: MediaAsset) -> MediaAssetOut:
    return MediaAssetOut(
        id=asset.id,
        media_type=asset.media_type,
        provider=asset.provider,
        url=f"/media/{asset.storage_path.lstrip('/')}",
        thumbnail_url=f"/media/{asset.thumbnail_path.lstrip('/')}" if asset.thumbnail_path else None,
        mime_type=asset.mime_type,
        width=asset.width,
        height=asset.height,
        duration_sec=asset.duration_sec,
        source_media_id=asset.source_media_id,
        model_name=asset.model_name,
        prompt=asset.prompt,
        params=_safe_json(asset.params_json, {}),
        created_at=asset.created_at,
    )


def _swipe_to_out(
    swipe: MessageSwipe,
    media_by_swipe: dict[str, list[MediaAsset]] | None = None,
) -> MessageSwipeOut:
    assets = (media_by_swipe or {}).get(swipe.id, [])
    return MessageSwipeOut(
        id=swipe.id,
        message_id=swipe.message_id,
        swipe_index=swipe.swipe_index,
        raw_content=swipe.raw_content,
        think_content=swipe.think_content,
        spoken_text=swipe.spoken_text,
        visual_cue=swipe.visual_cue,
        status_json=_safe_json(swipe.status_json, None),
        model_name=swipe.model_name,
        prefix_hash=swipe.prefix_hash,
        prompt_tokens=swipe.prompt_tokens,
        cached_tokens=swipe.cached_tokens,
        completion_tokens=swipe.completion_tokens,
        cache_hit_ratio=swipe.cache_hit_ratio,
        estimated_cost_usd=swipe.estimated_cost_usd,
        finish_reason=swipe.finish_reason,
        media_assets=[_media_to_out(a) for a in assets],
        created_at=swipe.created_at,
    )


async def _get_path_message_ids(db: AsyncSession, leaf_message_id: str | None) -> list[str]:
    """Traverse parent_id upward via SQLite Recursive CTE and return root -> leaf order."""
    if not leaf_message_id:
        return []
    cte_sql = text(
        """
        WITH RECURSIVE ancestor_path(id, parent_id, ord) AS (
            SELECT id, parent_id, 0 FROM messages WHERE id = :leaf_id
            UNION ALL
            SELECT m.id, m.parent_id, p.ord + 1
            FROM messages m
            JOIN ancestor_path p ON m.id = p.parent_id
        )
        SELECT id FROM ancestor_path ORDER BY ord DESC
        """
    )
    rows = (await db.execute(cte_sql, {"leaf_id": leaf_message_id})).all()
    return [row[0] for row in rows]


async def _build_history_turns(
    db: AsyncSession,
    path_ids: list[str],
) -> list[HistoryTurn]:
    if not path_ids:
        return []
    msgs = (await db.execute(select(Message).where(Message.id.in_(path_ids)))).scalars().all()
    msg_map = {m.id: m for m in msgs}
    swipes = (
        await db.execute(
            select(MessageSwipe)
            .where(MessageSwipe.message_id.in_(path_ids))
            .order_by(MessageSwipe.swipe_index.asc())
        )
    ).scalars().all()
    swipes_by_msg: dict[str, list[MessageSwipe]] = defaultdict(list)
    for sw in swipes:
        swipes_by_msg[sw.message_id].append(sw)

    turns: list[HistoryTurn] = []
    for mid in path_ids:
        msg = msg_map.get(mid)
        if not msg:
            continue
        candidates = swipes_by_msg.get(mid, [])
        active = next((s for s in candidates if s.id == msg.active_swipe_id), None)
        if active is None and candidates:
            active = candidates[-1]
        if active and active.raw_content.strip():
            turns.append(HistoryTurn(role=msg.role, content=active.raw_content))
    return turns


def _sse_format(event_name: str, data: dict[str, Any]) -> str:
    return f"event: {event_name}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n"


# ----------------------------------------------------------------------
# Session CRUD
# ----------------------------------------------------------------------
@router.get("/sessions", response_model=list[SessionSummaryOut])
async def list_sessions(
    character_id: str | None = None,
    db: AsyncSession = Depends(get_db),
) -> list[SessionSummaryOut]:
    stmt = select(ChatSession).order_by(ChatSession.updated_at.desc())
    if character_id:
        stmt = stmt.where(ChatSession.character_id == character_id)
    rows = (await db.execute(stmt)).scalars().all()
    return [_session_to_out(s) for s in rows]


@router.post("/sessions", response_model=SessionSummaryOut, status_code=status.HTTP_201_CREATED)
async def create_session(
    body: SessionCreate,
    db: AsyncSession = Depends(get_db),
) -> SessionSummaryOut:
    char = await db.get(Character, body.character_id)
    if not char:
        raise HTTPException(status_code=404, detail={"code": "NOT_FOUND", "message": "角色不存在"})

    persona: Persona | None = None
    if body.persona_id:
        persona = await db.get(Persona, body.persona_id)
    if persona is None:
        persona = (
            await db.execute(select(Persona).order_by(Persona.is_default.desc()).limit(1))
        ).scalar_one_or_none()

    settings = get_settings()
    default_model = (
        settings.nanogpt_default_model
        if settings.nanogpt_api_key.strip()
        else "demo/warm-preview"
    )
    llm_cfg = (
        body.llm_config.model_dump()
        if body.llm_config
        else {
            "model": default_model,
            "temperature": 0.85,
            "top_p": 0.95,
            "max_tokens": 1200,
            "include_status_instruction": True,
            "inject_runtime_clock": True,
        }
    )

    session = ChatSession(
        character_id=char.id,
        persona_id=persona.id if persona else None,
        title=(body.title or f"与 {char.name} 的新篇章").strip(),
        llm_config_json=json.dumps(llm_cfg, ensure_ascii=False),
        summary_stats_json=json.dumps(
            {"total_cost_usd": 0.0, "avg_cache_hit_ratio": 0.0, "assistant_turns": 0},
            ensure_ascii=False,
        ),
    )
    db.add(session)
    await db.flush()

    # Initialize opening message with first_mes + alternate_greetings as swipes
    alt_greetings = _safe_json(char.alternate_greetings_json, [])
    greetings: list[str] = []
    if char.first_mes.strip():
        greetings.append(char.first_mes)
    for g in alt_greetings:
        if isinstance(g, str) and g.strip():
            greetings.append(g)

    user_name = persona.name if persona else "你"
    visual_anchor = _safe_json(char.visual_anchor_json, {})

    root_msg_id: str | None = None
    if greetings:
        root_msg = Message(
            session_id=session.id,
            parent_id=None,
            parent_swipe_id=None,
            role="assistant",
            depth=0,
        )
        db.add(root_msg)
        await db.flush()
        root_msg_id = root_msg.id

        selected_idx = max(0, min(body.greeting_index, len(greetings) - 1))
        selected_swipe_id: str | None = None
        for idx, raw_g in enumerate(greetings):
            rendered = expand_static_macros(raw_g, char.name, user_name)
            split = split_semantic_content(rendered, visual_anchor=visual_anchor)
            sw = MessageSwipe(
                message_id=root_msg.id,
                swipe_index=idx,
                raw_content=rendered,
                think_content=split.think_content,
                spoken_text=split.spoken_text,
                visual_cue=split.visual_cue,
                status_json=json.dumps(split.status_json, ensure_ascii=False)
                if split.status_json
                else None,
                model_name="greeting",
                finish_reason="stop",
            )
            db.add(sw)
            await db.flush()
            if idx == selected_idx:
                selected_swipe_id = sw.id

        root_msg.active_swipe_id = selected_swipe_id
        session.active_leaf_message_id = root_msg.id

    branch = ChatBranch(
        session_id=session.id,
        name="主线剧情",
        fork_message_id=root_msg_id,
        leaf_message_id=root_msg_id,
    )
    db.add(branch)
    await db.commit()
    await db.refresh(session)
    return _session_to_out(session)


@router.patch("/sessions/{session_id}", response_model=SessionSummaryOut)
async def update_session(
    session_id: str,
    body: SessionUpdate,
    db: AsyncSession = Depends(get_db),
) -> SessionSummaryOut:
    session = await db.get(ChatSession, session_id)
    if not session:
        raise HTTPException(status_code=404, detail={"code": "NOT_FOUND", "message": "会话不存在"})

    data = body.model_dump(exclude_unset=True)
    persona_changed = False
    if "title" in data and data["title"] is not None:
        session.title = data["title"].strip()
    if "persona_id" in data:
        if session.persona_id != data["persona_id"]:
            persona_changed = True
        session.persona_id = data["persona_id"]
    if "authors_note" in data and data["authors_note"] is not None:
        session.authors_note = data["authors_note"]
    if "authors_note_depth" in data and data["authors_note_depth"] is not None:
        session.authors_note_depth = data["authors_note_depth"]
    if "cache_mode" in data and data["cache_mode"] is not None:
        session.cache_mode = data["cache_mode"]
    if "llm_config" in data and data["llm_config"] is not None:
        merged = _safe_json(session.llm_config_json, {})
        merged.update(data["llm_config"])
        session.llm_config_json = json.dumps(merged, ensure_ascii=False)

    # If persona changed on a fresh session (only depth-0 greeting exists), re-expand {{user}} in greeting swipes
    if persona_changed:
        msgs = (
            await db.execute(select(Message).where(Message.session_id == session_id))
        ).scalars().all()
        if len(msgs) == 1 and msgs[0].depth == 0 and msgs[0].role == "assistant":
            char = await db.get(Character, session.character_id)
            persona = await db.get(Persona, session.persona_id) if session.persona_id else None
            if char:
                user_name = persona.name if persona else "你"
                alt_greetings = _safe_json(char.alternate_greetings_json, [])
                greetings: list[str] = []
                if char.first_mes.strip():
                    greetings.append(char.first_mes)
                for g in alt_greetings:
                    if isinstance(g, str) and g.strip():
                        greetings.append(g)
                swipes = (
                    await db.execute(
                        select(MessageSwipe)
                        .where(MessageSwipe.message_id == msgs[0].id)
                        .order_by(MessageSwipe.swipe_index.asc())
                    )
                ).scalars().all()
                visual_anchor = _safe_json(char.visual_anchor_json, {})
                for sw in swipes:
                    if sw.model_name == "greeting" and 0 <= sw.swipe_index < len(greetings):
                        rendered = expand_static_macros(greetings[sw.swipe_index], char.name, user_name)
                        split = split_semantic_content(rendered, visual_anchor=visual_anchor)
                        sw.raw_content = rendered
                        sw.think_content = split.think_content
                        sw.spoken_text = split.spoken_text
                        sw.visual_cue = split.visual_cue
                        sw.status_json = (
                            json.dumps(split.status_json, ensure_ascii=False)
                            if split.status_json
                            else None
                        )

    await db.commit()
    await db.refresh(session)
    return _session_to_out(session)


@router.delete("/sessions/{session_id}")
async def delete_session(session_id: str, db: AsyncSession = Depends(get_db)) -> dict[str, bool]:
    session = await db.get(ChatSession, session_id)
    if not session:
        raise HTTPException(status_code=404, detail={"code": "NOT_FOUND", "message": "会话不存在"})
    # Break circular FK (chat_sessions.active_leaf_message_id -> messages.id) before cascading delete
    session.active_leaf_message_id = None
    await db.flush()
    await db.delete(session)
    await db.commit()
    return {"deleted": True}


# ----------------------------------------------------------------------
# Session Tree & Branch Navigation
# ----------------------------------------------------------------------
@router.get("/sessions/{session_id}/tree", response_model=SessionTreeResponse)
async def get_session_tree(
    session_id: str,
    db: AsyncSession = Depends(get_db),
) -> SessionTreeResponse:
    session = await db.get(ChatSession, session_id)
    if not session:
        raise HTTPException(status_code=404, detail={"code": "NOT_FOUND", "message": "会话不存在"})

    char = await db.get(Character, session.character_id)
    if not char:
        raise HTTPException(status_code=404, detail={"code": "NOT_FOUND", "message": "角色不存在"})
    persona = await db.get(Persona, session.persona_id) if session.persona_id else None

    all_messages = (
        await db.execute(
            select(Message)
            .where(Message.session_id == session_id)
            .order_by(Message.depth.asc(), Message.created_at.asc())
        )
    ).scalars().all()

    msg_ids = [m.id for m in all_messages]
    msg_map = {m.id: m for m in all_messages}

    child_counts: dict[str, int] = defaultdict(int)
    for m in all_messages:
        if m.parent_id:
            child_counts[m.parent_id] += 1

    all_swipes: list[MessageSwipe] = []
    if msg_ids:
        all_swipes = list(
            (
                await db.execute(
                    select(MessageSwipe)
                    .where(MessageSwipe.message_id.in_(msg_ids))
                    .order_by(MessageSwipe.swipe_index.asc())
                )
            ).scalars().all()
        )
    swipes_by_msg: dict[str, list[MessageSwipe]] = defaultdict(list)
    for sw in all_swipes:
        swipes_by_msg[sw.message_id].append(sw)

    # Load active path via recursive CTE
    active_ids = await _get_path_message_ids(db, session.active_leaf_message_id)
    active_id_set = set(active_ids)

    # Load attached media assets for active path swipes
    active_swipe_ids = [sw.id for mid in active_ids for sw in swipes_by_msg.get(mid, [])]
    media_by_swipe: dict[str, list[MediaAsset]] = defaultdict(list)
    if active_swipe_ids:
        media_rows = (
            await db.execute(
                select(MediaAsset)
                .where(MediaAsset.swipe_id.in_(active_swipe_ids))
                .order_by(MediaAsset.created_at.asc())
            )
        ).scalars().all()
        for asset in media_rows:
            if asset.swipe_id:
                media_by_swipe[asset.swipe_id].append(asset)

    active_path: list[MessageNodeOut] = []
    for mid in active_ids:
        m = msg_map.get(mid)
        if not m:
            continue
        node_swipes = [_swipe_to_out(sw, media_by_swipe) for sw in swipes_by_msg.get(mid, [])]
        active_path.append(
            MessageNodeOut(
                id=m.id,
                session_id=m.session_id,
                parent_id=m.parent_id,
                parent_swipe_id=m.parent_swipe_id,
                role=m.role,
                active_swipe_id=m.active_swipe_id,
                depth=m.depth,
                swipes=node_swipes,
                child_count=child_counts.get(m.id, 0),
                created_at=m.created_at,
            )
        )

    tree_nodes: list[CompactTreeNodeOut] = []
    for m in all_messages:
        sw_list = swipes_by_msg.get(m.id, [])
        active_sw = next((s for s in sw_list if s.id == m.active_swipe_id), None)
        if active_sw is None and sw_list:
            active_sw = sw_list[0]
        raw_preview = (active_sw.spoken_text or active_sw.raw_content) if active_sw else ""
        preview = " ".join(raw_preview.split())[:42]
        tree_nodes.append(
            CompactTreeNodeOut(
                id=m.id,
                parent_id=m.parent_id,
                parent_swipe_id=m.parent_swipe_id,
                role=m.role,
                depth=m.depth,
                preview=preview or ("(空白回复)" if m.role == "assistant" else "(消息)"),
                swipe_count=len(sw_list),
                active_swipe_index=active_sw.swipe_index if active_sw else 0,
                is_on_active_path=m.id in active_id_set,
                created_at=m.created_at,
            )
        )

    branches = (
        await db.execute(
            select(ChatBranch)
            .where(ChatBranch.session_id == session_id)
            .order_by(ChatBranch.created_at.asc())
        )
    ).scalars().all()

    return SessionTreeResponse(
        session=_session_to_out(session),
        character=character_to_out(char),
        persona=persona_to_out(persona) if persona else None,
        active_path=active_path,
        tree_nodes=tree_nodes,
        branches=[
            ChatBranchOut(
                id=b.id,
                session_id=b.session_id,
                name=b.name,
                fork_message_id=b.fork_message_id,
                leaf_message_id=b.leaf_message_id,
                created_at=b.created_at,
            )
            for b in branches
        ],
    )


@router.post("/sessions/{session_id}/fork", response_model=ChatBranchOut, status_code=201)
async def fork_branch(
    session_id: str,
    body: ForkBranchRequest,
    db: AsyncSession = Depends(get_db),
) -> ChatBranchOut:
    session = await db.get(ChatSession, session_id)
    if not session:
        raise HTTPException(status_code=404, detail={"code": "NOT_FOUND", "message": "会话不存在"})
    from_msg = await db.get(Message, body.from_message_id)
    if not from_msg or from_msg.session_id != session_id:
        raise HTTPException(status_code=404, detail={"code": "NOT_FOUND", "message": "分叉节点不存在"})

    branch = ChatBranch(
        session_id=session_id,
        name=body.branch_name.strip(),
        fork_message_id=from_msg.id,
        leaf_message_id=from_msg.id,
    )
    db.add(branch)
    session.active_leaf_message_id = from_msg.id
    await db.commit()
    await db.refresh(branch)
    return ChatBranchOut(
        id=branch.id,
        session_id=branch.session_id,
        name=branch.name,
        fork_message_id=branch.fork_message_id,
        leaf_message_id=branch.leaf_message_id,
        created_at=branch.created_at,
    )


@router.patch("/sessions/{session_id}/switch-leaf", response_model=SessionSummaryOut)
async def switch_leaf(
    session_id: str,
    body: SwitchLeafRequest,
    db: AsyncSession = Depends(get_db),
) -> SessionSummaryOut:
    session = await db.get(ChatSession, session_id)
    if not session:
        raise HTTPException(status_code=404, detail={"code": "NOT_FOUND", "message": "会话不存在"})
    target_msg = await db.get(Message, body.leaf_message_id)
    if not target_msg or target_msg.session_id != session_id:
        raise HTTPException(status_code=404, detail={"code": "NOT_FOUND", "message": "目标节点不存在"})

    # Also align ancestor active_swipe_id along the chosen branch path
    path_ids = await _get_path_message_ids(db, target_msg.id)
    if path_ids:
        msgs = (await db.execute(select(Message).where(Message.id.in_(path_ids)))).scalars().all()
        msg_map = {m.id: m for m in msgs}
        for i in range(1, len(path_ids)):
            child = msg_map.get(path_ids[i])
            parent = msg_map.get(path_ids[i - 1])
            if child and parent and child.parent_swipe_id:
                parent.active_swipe_id = child.parent_swipe_id

    session.active_leaf_message_id = target_msg.id
    await db.commit()
    await db.refresh(session)
    return _session_to_out(session)


@router.patch("/messages/{message_id}/active-swipe")
async def switch_active_swipe(
    message_id: str,
    body: SwitchSwipeRequest,
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    msg = await db.get(Message, message_id)
    if not msg:
        raise HTTPException(status_code=404, detail={"code": "NOT_FOUND", "message": "消息不存在"})
    swipe = await db.get(MessageSwipe, body.swipe_id)
    if not swipe or swipe.message_id != message_id:
        raise HTTPException(status_code=404, detail={"code": "NOT_FOUND", "message": "Swipe 版本不存在"})

    msg.active_swipe_id = swipe.id
    session = await db.get(ChatSession, msg.session_id)
    switched_leaf_id = session.active_leaf_message_id if session else None

    # If this node is not the current leaf, align downstream branch if one belongs to this swipe
    if session and session.active_leaf_message_id != msg.id:
        matching_child = (
            await db.execute(
                select(Message)
                .where(Message.parent_id == msg.id, Message.parent_swipe_id == swipe.id)
                .order_by(Message.created_at.desc())
                .limit(1)
            )
        ).scalar_one_or_none()
        if matching_child:
            # Descend to latest descendant of matching_child
            cursor = matching_child
            while True:
                nxt = (
                    await db.execute(
                        select(Message)
                        .where(Message.parent_id == cursor.id)
                        .order_by(Message.created_at.desc())
                        .limit(1)
                    )
                ).scalar_one_or_none()
                if not nxt:
                    break
                cursor = nxt
            session.active_leaf_message_id = cursor.id
            switched_leaf_id = cursor.id
        else:
            # No downstream replies under this swipe yet -> make this node the active branch tip
            session.active_leaf_message_id = msg.id
            switched_leaf_id = msg.id

    await db.commit()
    return {
        "message_id": msg.id,
        "active_swipe_id": swipe.id,
        "switched_branch_leaf_id": switched_leaf_id,
    }


@router.patch("/swipes/{swipe_id}", response_model=MessageSwipeOut)
async def edit_swipe(
    swipe_id: str,
    body: EditSwipeRequest,
    db: AsyncSession = Depends(get_db),
) -> MessageSwipeOut:
    swipe = await db.get(MessageSwipe, swipe_id)
    if not swipe:
        raise HTTPException(status_code=404, detail={"code": "NOT_FOUND", "message": "Swipe 不存在"})
    msg = await db.get(Message, swipe.message_id)
    visual_anchor: dict[str, Any] = {}
    if msg:
        session = await db.get(ChatSession, msg.session_id)
        if session:
            char = await db.get(Character, session.character_id)
            if char:
                visual_anchor = _safe_json(char.visual_anchor_json, {})

    swipe.raw_content = body.raw_content
    if msg and msg.role == "assistant":
        split = split_semantic_content(
            body.raw_content,
            external_reasoning=swipe.think_content or "",
            visual_anchor=visual_anchor,
        )
        swipe.think_content = split.think_content
        swipe.spoken_text = split.spoken_text
        swipe.visual_cue = split.visual_cue
        swipe.status_json = (
            json.dumps(split.status_json, ensure_ascii=False) if split.status_json else None
        )
    else:
        swipe.spoken_text = body.raw_content

    await db.commit()
    await db.refresh(swipe)
    return _swipe_to_out(swipe)


@router.delete("/messages/{message_id}")
async def delete_message(message_id: str, db: AsyncSession = Depends(get_db)) -> dict[str, Any]:
    msg = await db.get(Message, message_id)
    if not msg:
        raise HTTPException(status_code=404, detail={"code": "NOT_FOUND", "message": "消息不存在"})
    session = await db.get(ChatSession, msg.session_id)
    parent_id = msg.parent_id
    await db.delete(msg)
    if session:
        session.active_leaf_message_id = parent_id
    await db.commit()
    return {"deleted": True, "new_active_leaf_message_id": parent_id}


# ----------------------------------------------------------------------
# Prompt Cache Preview
# ----------------------------------------------------------------------
@router.get("/sessions/{session_id}/prompt-preview", response_model=PromptPreviewResponse)
async def preview_prompt(
    session_id: str,
    draft_user_text: str = Query(default=""),
    db: AsyncSession = Depends(get_db),
) -> PromptPreviewResponse:
    session = await db.get(ChatSession, session_id)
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
        latest_user_message=draft_user_text,
    )
    llm_cfg = _safe_json(session.llm_config_json, {})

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
        latest_user_message=draft_user_text or None,
        authors_note=session.authors_note,
        authors_note_depth=session.authors_note_depth,
        cache_mode=session.cache_mode,
        model_name=str(llm_cfg.get("model", "")),
        include_status_instruction=bool(llm_cfg.get("include_status_instruction", True)),
        inject_runtime_clock=bool(llm_cfg.get("inject_runtime_clock", True)),
        rp_style_preset=str(llm_cfg.get("rp_style_preset") or "intimate"),
        global_intimate_prompt=get_settings().global_rp_system_prompt,
        custom_system_prompt=str(llm_cfg.get("custom_system_prompt") or ""),
    )
    return PromptPreviewResponse(
        zone1_tokens=assembled.zone1_tokens,
        zone2_tokens=assembled.zone2_tokens,
        zone3_tokens=assembled.zone3_tokens,
        total_estimated_tokens=assembled.total_estimated_tokens,
        zone1_prefix_hash=assembled.zone1_prefix_hash,
        cache_breakpoints_applied=assembled.cache_breakpoints_applied,
        cache_mode=session.cache_mode,
        constant_lore_names=assembled.constant_lore_names,
        selective_lore_names=assembled.selective_lore_names,
        budget_dropped_lore_names=[i.name for i in lore_eval.budget_dropped],
        warnings=assembled.warnings,
    )


# ----------------------------------------------------------------------
# SSE Streaming Generation & Stop
# ----------------------------------------------------------------------
@router.post("/sessions/{session_id}/stop")
async def stop_stream(session_id: str, body: StopStreamRequest) -> dict[str, bool]:
    cancelled = get_cancellation_registry().cancel(body.swipe_id)
    return {"stopped": cancelled, "saved_partial_content": True}


@router.post("/sessions/{session_id}/messages/stream")
async def stream_message(
    session_id: str,
    body: StreamMessageRequest,
    db: AsyncSession = Depends(get_db),
) -> StreamingResponse:
    session = await db.get(ChatSession, session_id)
    if not session:
        raise HTTPException(status_code=404, detail={"code": "NOT_FOUND", "message": "会话不存在"})
    char = await db.get(Character, session.character_id)
    if not char:
        raise HTTPException(status_code=404, detail={"code": "NOT_FOUND", "message": "角色不存在"})
    persona = await db.get(Persona, session.persona_id) if session.persona_id else None

    llm_cfg = _safe_json(session.llm_config_json, {})
    if body.llm_overrides:
        llm_cfg.update(body.llm_overrides)

    settings = get_settings()
    model_name = str(llm_cfg.get("model") or settings.nanogpt_default_model)
    temperature = float(llm_cfg.get("temperature", 0.85))
    top_p = float(llm_cfg.get("top_p", 0.95))
    max_tokens = int(llm_cfg.get("max_tokens", 1200))
    include_status_instruction = bool(llm_cfg.get("include_status_instruction", True))
    inject_runtime_clock = bool(llm_cfg.get("inject_runtime_clock", True))

    visual_anchor = _safe_json(char.visual_anchor_json, {})

    user_message_id: str | None = None
    assistant_message: Message
    assistant_swipe: MessageSwipe
    total_swipes: int

    if body.regenerate_of_message_id:
        # Regenerate -> append a new Swipe on existing assistant message node
        target_msg = await db.get(Message, body.regenerate_of_message_id)
        if not target_msg or target_msg.session_id != session_id or target_msg.role != "assistant":
            raise HTTPException(
                status_code=400,
                detail={"code": "INVALID_TARGET", "message": "只能对 AI 回复消息执行重抽"},
            )
        existing_swipes = (
            await db.execute(
                select(MessageSwipe)
                .where(MessageSwipe.message_id == target_msg.id)
                .order_by(MessageSwipe.swipe_index.asc())
            )
        ).scalars().all()
        next_index = (existing_swipes[-1].swipe_index + 1) if existing_swipes else 0

        # History is everything up to target_msg.parent_id
        ancestor_ids = await _get_path_message_ids(db, target_msg.parent_id)
        all_history = await _build_history_turns(db, ancestor_ids)
        # If the last turn in ancestor history is the user message, feed it as latest_user_message
        latest_user_text: str | None = None
        if all_history and all_history[-1].role == "user":
            latest_user_text = all_history[-1].content
            zone2_history = all_history[:-1]
        else:
            zone2_history = all_history

        assistant_message = target_msg
        assistant_swipe = MessageSwipe(
            message_id=assistant_message.id,
            swipe_index=next_index,
            raw_content="",
            model_name=model_name,
        )
        db.add(assistant_swipe)
        await db.flush()
        assistant_message.active_swipe_id = assistant_swipe.id
        session.active_leaf_message_id = assistant_message.id
        total_swipes = len(existing_swipes) + 1
    else:
        # Normal send (or branch fork if parent_message_id != current active leaf)
        user_text = body.content.strip()
        if not user_text:
            raise HTTPException(
                status_code=400,
                detail={"code": "EMPTY_CONTENT", "message": "消息内容不能为空"},
            )
        parent_id = (
            body.parent_message_id
            if body.parent_message_id is not None
            else session.active_leaf_message_id
        )
        parent_msg: Message | None = None
        if parent_id:
            parent_msg = await db.get(Message, parent_id)
            if not parent_msg or parent_msg.session_id != session_id:
                raise HTTPException(
                    status_code=404,
                    detail={"code": "PARENT_NOT_FOUND", "message": "父消息节点不存在"},
                )

        ancestor_ids = await _get_path_message_ids(db, parent_msg.id if parent_msg else None)
        zone2_history = await _build_history_turns(db, ancestor_ids)
        latest_user_text = user_text

        base_depth = (parent_msg.depth + 1) if parent_msg else 0
        user_msg = Message(
            session_id=session_id,
            parent_id=parent_msg.id if parent_msg else None,
            parent_swipe_id=parent_msg.active_swipe_id if parent_msg else None,
            role="user",
            depth=base_depth,
        )
        db.add(user_msg)
        await db.flush()

        user_swipe = MessageSwipe(
            message_id=user_msg.id,
            swipe_index=0,
            raw_content=user_text,
            spoken_text=user_text,
            finish_reason="stop",
        )
        db.add(user_swipe)
        await db.flush()
        user_msg.active_swipe_id = user_swipe.id
        user_message_id = user_msg.id

        assistant_message = Message(
            session_id=session_id,
            parent_id=user_msg.id,
            parent_swipe_id=user_swipe.id,
            role="assistant",
            depth=base_depth + 1,
        )
        db.add(assistant_message)
        await db.flush()

        assistant_swipe = MessageSwipe(
            message_id=assistant_message.id,
            swipe_index=0,
            raw_content="",
            model_name=model_name,
        )
        db.add(assistant_swipe)
        await db.flush()
        assistant_message.active_swipe_id = assistant_swipe.id
        session.active_leaf_message_id = assistant_message.id
        total_swipes = 1

        # Update branch bookmark leaf if user is continuing from an existing branch tip
        if parent_msg:
            matching_branches = (
                await db.execute(
                    select(ChatBranch).where(
                        ChatBranch.session_id == session_id,
                        ChatBranch.leaf_message_id == parent_msg.id,
                    )
                )
            ).scalars().all()
            for br in matching_branches:
                br.leaf_message_id = assistant_message.id

    lore_eval = await evaluate_lorebooks_for_character(
        db,
        character_id=char.id,
        history=zone2_history,
        latest_user_message=latest_user_text or "",
    )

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
        history=zone2_history,
        latest_user_message=latest_user_text,
        authors_note=session.authors_note,
        authors_note_depth=session.authors_note_depth,
        cache_mode=session.cache_mode,
        model_name=model_name,
        include_status_instruction=include_status_instruction,
        inject_runtime_clock=inject_runtime_clock,
        rp_style_preset=str(llm_cfg.get("rp_style_preset") or "intimate"),
        global_intimate_prompt=get_settings().global_rp_system_prompt,
        custom_system_prompt=str(llm_cfg.get("custom_system_prompt") or ""),
    )
    assistant_swipe.prefix_hash = assembled.zone1_prefix_hash
    await db.commit()

    # Capture plain values before exiting request-scoped DB session
    swipe_id = assistant_swipe.id
    swipe_index = assistant_swipe.swipe_index
    assistant_msg_id = assistant_message.id
    prefix_hash = assembled.zone1_prefix_hash
    assembled_messages = assembled.messages
    estimated_prompt_tokens = assembled.total_estimated_tokens
    session_factory = get_session_factory()

    async def event_generator():
        registry = get_cancellation_registry()
        cancel_event = registry.register(swipe_id)
        raw_parts: list[str] = []
        reasoning_parts: list[str] = []
        final_usage = UsageStats()
        finish_reason = "stop"
        had_error = False

        try:
            yield _sse_format(
                "message_init",
                {
                    "user_message_id": user_message_id,
                    "assistant_message_id": assistant_msg_id,
                    "swipe_id": swipe_id,
                    "swipe_index": swipe_index,
                    "total_swipes": total_swipes,
                    "prefix_hash": prefix_hash,
                    "model_name": model_name,
                    "warnings": assembled.warnings,
                },
            )

            async for ev in stream_chat_completion(
                messages=assembled_messages,
                model_name=model_name,
                temperature=temperature,
                top_p=top_p,
                max_tokens=max_tokens,
                cancel_event=cancel_event,
                estimated_prompt_tokens=estimated_prompt_tokens,
            ):
                if ev.kind == "reasoning_delta":
                    reasoning_parts.append(ev.text)
                    yield _sse_format("reasoning_delta", {"delta": ev.text})
                elif ev.kind == "content_delta":
                    raw_parts.append(ev.text)
                    yield _sse_format("content_delta", {"delta": ev.text})
                elif ev.kind == "usage" and ev.usage is not None:
                    final_usage = ev.usage
                elif ev.kind == "done":
                    finish_reason = ev.finish_reason or "stop"
                elif ev.kind == "error":
                    had_error = True
                    finish_reason = "error"
                    yield _sse_format(
                        "error",
                        {
                            "code": ev.error_code or "STREAM_ERROR",
                            "message": ev.text,
                            "recoverable": True,
                        },
                    )
                    break

            raw_content = "".join(raw_parts)
            ext_reasoning = "".join(reasoning_parts)
            split = split_semantic_content(
                raw_content,
                external_reasoning=ext_reasoning,
                visual_anchor=visual_anchor,
            )

            # Persist finalized swipe + updated session aggregate stats
            async with session_factory() as persist_db:
                sw = await persist_db.get(MessageSwipe, swipe_id)
                if sw:
                    sw.raw_content = raw_content
                    sw.think_content = split.think_content
                    sw.spoken_text = split.spoken_text
                    sw.visual_cue = split.visual_cue
                    sw.status_json = (
                        json.dumps(split.status_json, ensure_ascii=False)
                        if split.status_json
                        else None
                    )
                    sw.prompt_tokens = final_usage.prompt_tokens
                    sw.cached_tokens = final_usage.cached_tokens
                    sw.completion_tokens = final_usage.completion_tokens
                    sw.cache_hit_ratio = final_usage.cache_hit_ratio
                    sw.estimated_cost_usd = final_usage.estimated_cost_usd
                    sw.finish_reason = finish_reason

                sess = await persist_db.get(ChatSession, session_id)
                if sess and not had_error:
                    stats = _safe_json(sess.summary_stats_json, {})
                    prev_turns = int(stats.get("assistant_turns", 0))
                    prev_cost = float(stats.get("total_cost_usd", 0.0))
                    prev_avg_ratio = float(stats.get("avg_cache_hit_ratio", 0.0))
                    new_turns = prev_turns + 1
                    new_avg_ratio = (
                        ((prev_avg_ratio * prev_turns) + final_usage.cache_hit_ratio) / new_turns
                        if final_usage.prompt_tokens > 0
                        else prev_avg_ratio
                    )
                    sess.summary_stats_json = json.dumps(
                        {
                            "total_cost_usd": round(prev_cost + final_usage.estimated_cost_usd, 6),
                            "avg_cache_hit_ratio": round(new_avg_ratio, 4),
                            "assistant_turns": new_turns,
                        },
                        ensure_ascii=False,
                    )
                await persist_db.commit()

            if not had_error:
                yield _sse_format(
                    "message_done",
                    {
                        "swipe_id": swipe_id,
                        "assistant_message_id": assistant_msg_id,
                        "finish_reason": finish_reason,
                        "parsed": {
                            "think_content": split.think_content,
                            "spoken_text": split.spoken_text,
                            "visual_cue": split.visual_cue,
                            "status_json": split.status_json,
                        },
                        "usage": {
                            "prompt_tokens": final_usage.prompt_tokens,
                            "cached_tokens": final_usage.cached_tokens,
                            "completion_tokens": final_usage.completion_tokens,
                            "cache_hit_ratio": final_usage.cache_hit_ratio,
                            "estimated_cost_usd": final_usage.estimated_cost_usd,
                        },
                    },
                )
        finally:
            registry.unregister(swipe_id)

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )
