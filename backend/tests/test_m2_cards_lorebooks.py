"""Milestone 2 verification tests: V2/V3 PNG & JSON lossless round-trip + Lorebook engine & cache guard."""

from __future__ import annotations

import json
from pathlib import Path

import pytest
from httpx import ASGITransport, AsyncClient

from app.core.config import get_settings
from app.core.database import dispose_engine
from app.main import create_app
from app.services.card_parser import (
    generate_placeholder_warm_png,
    inject_png_card_chunks,
    parse_character_png,
)


def _sample_v3_card_payload() -> dict:
    return {
        "spec": "chara_card_v3",
        "spec_version": "3.0",
        "data": {
            "name": "白露",
            "nickname": "小露",
            "description": "居住在旧街区书店二楼的古籍修复师，指尖总带着淡淡的檀香。",
            "personality": "清冷温柔、心思敏锐、暗藏炽热。",
            "scenario": "细雨敲打着书店木窗的傍晚。",
            "first_mes": '*她轻轻合上手中的线装古籍，抬眼望向推门进来的你。* “雨停之前，先在这里喝杯热茶吧，{{user}}。”',
            "alternate_greetings": [
                '*阁楼里点着暖黄的落地灯，白露正整理着书架。* “你来得正好，这本书我特意替你留着。”',
                '*窗外雷声渐远，她递来一条温热的毛巾。* “淋湿了可不行，快擦擦吧。”',
            ],
            "mes_example": "<START>\n{{user}}: 你好\n{{char}}: “请进，外面冷。”",
            "system_prompt": "",
            "post_history_instructions": "保持古典柔和的叙事韵味。",
            "creator": "DoAI Architect",
            "character_version": "2.3",
            "tags": ["古籍修复", "暖光书店", "V3无损"],
            "extensions": {
                "custom_st_plugin": {"secret_flag": True, "nested": [1, 2, 3]},
                "talkativeness": 0.7,
            },
            "character_book": {
                "name": "旧街区书店档案",
                "scan_depth": 5,
                "token_budget": 100,
                "recursive_scanning": True,
                "entries": [
                    {
                        "id": 0,
                        "keys": [],
                        "comment": "书店常驻氛围",
                        "content": "旧街区二楼名为「栖纸阁」，常年点着雪松香薰与琥珀色台灯。",
                        "constant": True,
                        "enabled": True,
                        "insertion_order": 10,
                        "position": "after_char",
                    },
                    {
                        "id": 1,
                        "keys": ["古董怀表", "/pocket\\s*watch/i"],
                        "secondary_keys": ["银链"],
                        "comment": "怀表的秘密",
                        "content": "那块银链古董怀表里藏着一枚暗室钥匙，能打开阁楼暗格。",
                        "constant": False,
                        "enabled": True,
                        "insertion_order": 20,
                        "use_regex": True,
                        "extensions": {"depth": 1, "selectiveLogic": 0},  # AND_ANY
                    },
                    {
                        "id": 2,
                        "keys": ["阁楼暗格"],
                        "comment": "递归触发：暗格信件",
                        "content": "暗格中压着一封从未寄出的泛黄手写情书。",
                        "constant": False,
                        "enabled": True,
                        "insertion_order": 30,
                        "extensions": {"depth": 1},
                    },
                    {
                        "id": 3,
                        "keys": ["古董怀表"],
                        "secondary_keys": ["白天"],
                        "comment": "排除条件测试（NOT_ANY）",
                        "content": "只有在夜晚提起怀表时才会浮现的回忆片段。",
                        "constant": False,
                        "enabled": True,
                        "insertion_order": 25,
                        "extensions": {"depth": 1, "selectiveLogic": 2},  # NOT_ANY
                    },
                ],
            },
        },
    }


@pytest.mark.asyncio
async def test_v3_png_lossless_import_export_and_lorebook_cache_guard(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("DATA_DIR", str(tmp_path / "data"))
    monkeypatch.setenv("APP_PIN", "")
    monkeypatch.setenv("NANOGPT_API_KEY", "")
    get_settings.cache_clear()
    await dispose_engine()

    # Build a genuine V3 PNG with embedded ccv3 + chara chunks
    v3_payload = _sample_v3_card_payload()
    v2_compat = {"spec": "chara_card_v2", "spec_version": "2.0", "data": v3_payload["data"]}
    png_bytes = inject_png_card_chunks(generate_placeholder_warm_png(64, 64), v3_payload, v2_compat)

    app = create_app()
    async with app.router.lifespan_context(app):
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://testserver") as client:
            # 1) Import PNG character card
            imp_resp = await client.post(
                "/api/v1/characters/import",
                files={"file": ("bailu_v3.png", png_bytes, "image/png")},
            )
            assert imp_resp.status_code == 201, imp_resp.text
            imp_data = imp_resp.json()
            char = imp_data["character"]
            assert char["name"] == "白露"
            assert char["spec_version"] == "v3"
            assert char["avatar_url"] is not None
            assert imp_data["alternate_greetings_count"] == 2
            assert imp_data["imported_lorebook"] is not None
            assert imp_data["imported_lorebook"]["constant_count"] == 1
            assert imp_data["imported_lorebook"]["selective_count"] == 3

            # Verify avatar PNG is served via /media
            av_resp = await client.get(char["avatar_url"])
            assert av_resp.status_code == 200
            assert av_resp.content[:8] == b"\x89PNG\r\n\x1a\n"

            # 2) New session auto-loads all 3 greetings (1 primary + 2 alternates) as Swipes
            sess_resp = await client.post("/api/v1/sessions", json={"character_id": char["id"]})
            assert sess_resp.status_code == 201
            session_id = sess_resp.json()["id"]
            tree = (await client.get(f"/api/v1/sessions/{session_id}/tree")).json()
            assert len(tree["active_path"][0]["swipes"]) == 3

            # 3) Simulate lorebook WITHOUT blue keyword -> only green Constant entry fires
            sim_base = (
                await client.post(
                    "/api/v1/lorebooks/simulate",
                    json={"session_id": session_id, "sample_text": "今晚的茶真香。"},
                )
            ).json()
            assert len(sim_base["constant_entries"]) == 1
            assert sim_base["constant_entries"][0]["name"] == "书店常驻氛围"
            assert len(sim_base["triggered_selective_entries"]) == 0
            base_zone1_hash = sim_base["zone1_prefix_hash"]

            # 4) Simulate WITH blue keyword + secondary key -> fires selective + recursive chain,
            #    WHILE Zone 1 static prefix hash remains 100% IDENTICAL (cache intact!)
            sim_hit = (
                await client.post(
                    "/api/v1/lorebooks/simulate",
                    json={
                        "session_id": session_id,
                        "sample_text": "你看我手里这条银链上的 pocket watch。",
                    },
                )
            ).json()
            assert sim_hit["zone1_prefix_hash"] == base_zone1_hash  # Zero cache bust!
            triggered_names = [e["name"] for e in sim_hit["triggered_selective_entries"]]
            assert "怀表的秘密" in triggered_names
            assert "递归触发：暗格信件" in triggered_names

            # 5) Test NOT_ANY exclusion (mentioning '白天' blocks the NOT_ANY entry)
            sim_day = (
                await client.post(
                    "/api/v1/lorebooks/simulate",
                    json={
                        "session_id": session_id,
                        "sample_text": "白天的时候我见过那块古董怀表。",
                    },
                )
            ).json()
            day_names = [e["name"] for e in sim_day["triggered_selective_entries"]]
            assert "排除条件测试（NOT_ANY）" not in day_names

            sim_night = (
                await client.post(
                    "/api/v1/lorebooks/simulate",
                    json={
                        "session_id": session_id,
                        "sample_text": "深夜时分我摸到了古董怀表。",
                    },
                )
            ).json()
            night_names = [e["name"] for e in sim_night["triggered_selective_entries"]]
            assert "排除条件测试（NOT_ANY）" in night_names

            # 6) Lossless PNG export -> re-parse verifies unknown extensions + embedded lorebook survived 100%
            exp_png = await client.get(f"/api/v1/characters/{char['id']}/export?format=png")
            assert exp_png.status_code == 200
            reparsed = parse_character_png(exp_png.content)
            assert reparsed.name == "白露"
            assert reparsed.raw_card["data"]["extensions"]["custom_st_plugin"] == {
                "secret_flag": True,
                "nested": [1, 2, 3],
            }
            assert reparsed.embedded_lorebook is not None
            assert len(reparsed.embedded_lorebook.entries) == 4

            # 7) Standalone SillyTavern World Info JSON import (dict-keyed entries format)
            standalone_wi = {
                "name": "通用暖光小道具",
                "entries": {
                    "0": {
                        "uid": 0,
                        "key": ["梅子酒", "红酒"],
                        "comment": "微醺果酒",
                        "content": "手工酿造的桂花梅子酒，微甜易醉。",
                        "constant": False,
                        "disable": False,
                        "order": 50,
                        "depth": 1,
                    }
                },
            }
            wi_resp = await client.post(
                "/api/v1/lorebooks/import",
                data={"character_id": char["id"], "is_global": "false"},
                files={
                    "file": (
                        "props.json",
                        json.dumps(standalone_wi, ensure_ascii=False).encode("utf-8"),
                        "application/json",
                    )
                },
            )
            assert wi_resp.status_code == 201, wi_resp.text
            wi_data = wi_resp.json()
            assert wi_data["name"] == "通用暖光小道具"
            assert wi_data["entry_count"] == 1
            assert wi_data["bound_to_character"] is True

            # Verify newly bound standalone lorebook fires in prompt-preview too!
            preview = (
                await client.get(
                    f"/api/v1/sessions/{session_id}/prompt-preview",
                    params={"draft_user_text": "我们倒一杯梅子酒喝吧。"},
                )
            ).json()
            assert "微醺果酒" in preview["selective_lore_names"]
            assert preview["zone1_prefix_hash"] == base_zone1_hash

    await dispose_engine()
    get_settings.cache_clear()
