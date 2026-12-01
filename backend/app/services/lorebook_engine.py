"""Lorebook Evaluation Engine: Green-Light Constant (Zone 1) + Blue-Light Selective (Zone 3).

Supports:
- Green-Light Constant entries -> strictly deterministic sort -> Zone 1 Static Prefix
- Blue-Light Selective entries -> keyword & regex matching (/pattern/flags or use_regex=True),
  secondary_keys with AND_ANY / AND_ALL / NOT_ANY / NOT_ALL selective logic,
  optional recursive scanning (cycle-safe, max 2 hops), and per-book token budget trimming.
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass, field
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import CharacterLorebook, Lorebook, LorebookEntry
from app.services.prompt_assembler import HistoryTurn, LoreItem, estimate_tokens

_JS_REGEX_RE = re.compile(r"^/(.+)/([gimsuy]*)$")


@dataclass(slots=True)
class MatchedEntryInfo:
    id: str
    lorebook_id: str
    lorebook_name: str
    name: str
    trigger_mode: str
    matched_key: str | None
    insertion_position: str
    insertion_depth: int
    insertion_order: int
    token_count: int
    content_preview: str


@dataclass(slots=True)
class LoreEvaluationResult:
    constant_items: list[LoreItem] = field(default_factory=list)
    selective_items: list[LoreItem] = field(default_factory=list)
    constant_matched: list[MatchedEntryInfo] = field(default_factory=list)
    selective_matched: list[MatchedEntryInfo] = field(default_factory=list)
    budget_dropped: list[MatchedEntryInfo] = field(default_factory=list)
    total_constant_tokens: int = 0
    total_selective_tokens: int = 0


def _parse_str_list(raw: str | None) -> list[str]:
    if not raw:
        return []
    try:
        arr = json.loads(raw)
        if isinstance(arr, list):
            return [str(x).strip() for x in arr if str(x).strip()]
    except json.JSONDecodeError:
        pass
    return []


def _match_single_key(key: str, haystack: str, *, use_regex: bool, case_sensitive: bool) -> bool:
    if not key:
        return False

    # SillyTavern JS-style /pattern/flags syntax always triggers regex mode
    js_match = _JS_REGEX_RE.match(key)
    if js_match:
        pattern_str, flags_str = js_match.group(1), js_match.group(2)
        flags = 0
        if "i" in flags_str or not case_sensitive:
            flags |= re.IGNORECASE
        if "m" in flags_str:
            flags |= re.MULTILINE
        if "s" in flags_str:
            flags |= re.DOTALL
        try:
            return re.search(pattern_str, haystack, flags) is not None
        except re.error:
            return False

    if use_regex:
        flags = 0 if case_sensitive else re.IGNORECASE
        try:
            return re.search(key, haystack, flags) is not None
        except re.error:
            return False

    if case_sensitive:
        return key in haystack
    return key.lower() in haystack.lower()


def _evaluate_entry_match(
    entry: LorebookEntry,
    haystack: str,
) -> str | None:
    """Return the matched primary key if entry triggers, else None."""
    primary_keys = _parse_str_list(entry.keys_json)
    if not primary_keys:
        return None

    use_regex = bool(entry.use_regex)
    case_sensitive = bool(entry.case_sensitive)

    matched_primary: str | None = None
    for key in primary_keys:
        if _match_single_key(key, haystack, use_regex=use_regex, case_sensitive=case_sensitive):
            matched_primary = key
            break

    if matched_primary is None:
        return None

    secondary_keys = _parse_str_list(entry.secondary_keys_json)
    if not secondary_keys:
        return matched_primary

    sec_hits = [
        _match_single_key(sk, haystack, use_regex=use_regex, case_sensitive=case_sensitive)
        for sk in secondary_keys
    ]
    logic = (entry.selective_logic or "AND_ANY").upper()
    if logic == "AND_ANY":
        ok = any(sec_hits)
    elif logic == "AND_ALL":
        ok = all(sec_hits)
    elif logic == "NOT_ANY":
        ok = not any(sec_hits)
    elif logic == "NOT_ALL":
        ok = not all(sec_hits)
    else:
        ok = any(sec_hits)

    return matched_primary if ok else None


def _entry_to_info(
    entry: LorebookEntry,
    book_name: str,
    matched_key: str | None,
) -> MatchedEntryInfo:
    tok = entry.token_count or estimate_tokens(entry.content)
    return MatchedEntryInfo(
        id=entry.id,
        lorebook_id=entry.lorebook_id,
        lorebook_name=book_name,
        name=entry.name,
        trigger_mode=entry.trigger_mode,
        matched_key=matched_key,
        insertion_position=entry.insertion_position,
        insertion_depth=entry.insertion_depth,
        insertion_order=entry.insertion_order,
        token_count=tok,
        content_preview=" ".join(entry.content.split())[:80],
    )


def _entry_to_lore_item(entry: LorebookEntry) -> LoreItem:
    return LoreItem(
        id=entry.id,
        name=entry.name,
        content=entry.content,
        trigger_mode=entry.trigger_mode,
        insertion_position=entry.insertion_position,
        insertion_depth=entry.insertion_depth,
        insertion_order=entry.insertion_order,
        role=entry.role,
    )


async def evaluate_lorebooks_for_character(
    db: AsyncSession,
    *,
    character_id: str,
    history: list[HistoryTurn],
    latest_user_message: str = "",
    extra_scan_text: str = "",
) -> LoreEvaluationResult:
    """Evaluate all bound + global lorebooks for a character turn."""
    bound_ids = set(
        (
            await db.execute(
                select(CharacterLorebook.lorebook_id).where(
                    CharacterLorebook.character_id == character_id,
                    CharacterLorebook.enabled == 1,
                )
            )
        )
        .scalars()
        .all()
    )
    global_books = (
        await db.execute(select(Lorebook).where(Lorebook.is_global == 1))
    ).scalars().all()
    global_ids = {b.id for b in global_books}

    all_book_ids = list(bound_ids | global_ids)
    if not all_book_ids:
        return LoreEvaluationResult()

    books = (
        await db.execute(
            select(Lorebook).where(Lorebook.id.in_(all_book_ids)).order_by(Lorebook.id.asc())
        )
    ).scalars().all()
    book_map = {b.id: b for b in books}

    entries = (
        await db.execute(
            select(LorebookEntry)
            .where(
                LorebookEntry.lorebook_id.in_(all_book_ids),
                LorebookEntry.enabled == 1,
            )
            .order_by(LorebookEntry.insertion_order.asc(), LorebookEntry.id.asc())
        )
    ).scalars().all()

    result = LoreEvaluationResult()

    # 1. Green-Light Constant Entries (always active -> Zone 1 Static Prefix)
    selective_candidates: list[LorebookEntry] = []
    for entry in entries:
        if not entry.content.strip():
            continue
        book = book_map[entry.lorebook_id]
        if entry.trigger_mode == "constant":
            tok = entry.token_count or estimate_tokens(entry.content)
            result.constant_items.append(_entry_to_lore_item(entry))
            result.constant_matched.append(_entry_to_info(entry, book.name, matched_key="常驻绿灯"))
            result.total_constant_tokens += tok
        else:
            selective_candidates.append(entry)

    if not selective_candidates:
        return result

    # 2. Blue-Light Selective Entries (keyword / regex scan per book scan_depth + optional recursion)
    # Group candidates by lorebook so each book's scan_depth, recursive_scanning & token_budget apply accurately
    entries_by_book: dict[str, list[LorebookEntry]] = {}
    for entry in selective_candidates:
        entries_by_book.setdefault(entry.lorebook_id, []).append(entry)

    for book in books:
        book_entries = entries_by_book.get(book.id, [])
        if not book_entries:
            continue

        # Construct scan buffer from last `scan_depth` turns + latest user message + extra text
        recent_turns = history[-max(1, book.scan_depth) :] if history else []
        base_chunks = [t.content for t in recent_turns if t.content]
        if latest_user_message.strip():
            base_chunks.append(latest_user_message.strip())
        if extra_scan_text.strip():
            base_chunks.append(extra_scan_text.strip())
        haystack = "\n".join(base_chunks)
        if not haystack:
            continue

        matched_map: dict[str, tuple[LorebookEntry, str]] = {}
        max_passes = 3 if book.recursive_scanning else 1
        for _pass in range(max_passes):
            newly_added_texts: list[str] = []
            for entry in book_entries:
                if entry.id in matched_map:
                    continue
                matched_key = _evaluate_entry_match(entry, haystack)
                if matched_key is not None:
                    matched_map[entry.id] = (entry, matched_key)
                    newly_added_texts.append(entry.content)
            if not newly_added_texts:
                break
            haystack = f"{haystack}\n" + "\n".join(newly_added_texts)

        # Deterministic priority order & token budget enforcement
        ordered_hits = sorted(
            matched_map.values(),
            key=lambda pair: (pair[0].insertion_order, pair[0].id),
        )
        used_budget = 0
        budget = max(100, book.token_budget)
        for entry, matched_key in ordered_hits:
            tok = entry.token_count or estimate_tokens(entry.content)
            info = _entry_to_info(entry, book.name, matched_key=matched_key)
            if used_budget + tok <= budget:
                used_budget += tok
                result.selective_items.append(_entry_to_lore_item(entry))
                result.selective_matched.append(info)
                result.total_selective_tokens += tok
            else:
                result.budget_dropped.append(info)

    return result
