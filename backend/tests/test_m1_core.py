"""Milestone 1 verification test suite: proxy isolation, caching, splitting, PIN auth, branching & SSE."""

from __future__ import annotations

import json
import os
from datetime import datetime
from pathlib import Path

import httpx
import pytest
from httpx import ASGITransport, AsyncClient

from app.core.config import Settings, get_settings
from app.core.database import dispose_engine
from app.core.http_clients import HTTPClientRegistry
from app.main import create_app
from app.services.llm_gateway import parse_usage_payload
from app.services.prompt_assembler import HistoryTurn, LoreItem, assemble_prompt
from app.services.semantic_splitter import split_semantic_content


# ----------------------------------------------------------------------
# 1. Proxy isolation tests
# ----------------------------------------------------------------------
@pytest.mark.asyncio
async def test_proxy_isolation_ignores_ambient_env(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("HTTP_PROXY", "http://127.0.0.1:9999")
    monkeypatch.setenv("HTTPS_PROXY", "http://127.0.0.1:9999")
    cfg = Settings(outbound_proxy_url="http://127.0.0.1:7897")
    reg = HTTPClientRegistry(cfg)
    try:
        proxied = reg.get_proxied_client()
        direct = reg.get_direct_client()
        assert proxied._trust_env is False
        assert direct._trust_env is False
        assert reg.proxy_url == "http://127.0.0.1:7897"
        # Verify exact resolved transport for external HTTPS URLs
        target_url = httpx.URL("https://nano-gpt.com/api/v1/chat/completions")
        proxied_transport = proxied._transport_for_url(target_url)
        direct_transport = direct._transport_for_url(target_url)
        proxied_url = getattr(getattr(proxied_transport, "_pool", None), "_proxy_url", None)
        direct_url = getattr(getattr(direct_transport, "_pool", None), "_proxy_url", None)
        assert proxied_url is not None
        assert "127.0.0.1" in str(proxied_url) and "7897" in str(proxied_url)
        assert direct_url is None
    finally:
        await reg.aclose()


# ----------------------------------------------------------------------
# 2. Semantic Splitter tests
# ----------------------------------------------------------------------
def test_semantic_splitter_extracts_all_four_channels() -> None:
    raw = (
        "<think>她其实非常期待今晚的独处，需要把握好细腻的微醺语气。</think>\n"
        '*暖光落在她肩头，她轻轻晃了晃手中的红酒杯。* “你终于回来了，今晚的风很冷吧？”\n'
        '(心里默默数着你进门的脚步声) "过来坐到我身边好不好？" *指尖轻拍身侧沙发*\n'
        "<status>\n```json\n"
        '{"好感度": 82, "intimacy": "68%", "mood": "微醺依恋", "outfit": "酒红丝绒长裙", "location": "暖光客厅", "heart_rate": 96,}\n'
        "```\n</status>"
    )
    res = split_semantic_content(
        raw,
        external_reasoning="补充内心思考",
        visual_anchor={"character_tags": "1girl, wavy dark hair, warm eyes"},
    )
    assert res.think_content is not None
    assert "补充内心思考" in res.think_content
    assert "微醺语气" in res.think_content

    # spoken_text MUST contain pure dialogue ONLY — zero *actions* or (thoughts)
    assert "你终于回来了，今晚的风很冷吧？" in res.spoken_text
    assert "过来坐到我身边好不好？" in res.spoken_text
    assert "红酒杯" not in res.spoken_text
    assert "脚步声" not in res.spoken_text
    assert "指尖" not in res.spoken_text

    # status_json normalized + tolerant trailing comma + Chinese alias + extras
    assert res.status_json is not None
    assert res.status_json["affinity"] == 82
    assert res.status_json["intimacy"] == 68
    assert res.status_json["mood"] == "微醺依恋"
    assert res.status_json["outfit"] == "酒红丝绒长裙"
    assert res.status_json["extras"]["heart_rate"] == 96

    # visual_cue combines anchor + actions + status
    assert "wavy dark hair" in res.visual_cue
    assert "红酒杯" in res.visual_cue
    assert "酒红丝绒长裙" in res.visual_cue


# ----------------------------------------------------------------------
# 3. Cache-Preserving Prompt Assembler tests
# ----------------------------------------------------------------------
def test_prompt_assembler_protects_zone1_prefix_hash_and_warns_dynamic_macro() -> None:
    const_lore = [
        LoreItem(id="l1", name="公寓设定", content="高层落地窗暖光公寓，常备梅子酒。", trigger_mode="constant", insertion_order=10),
    ]
    t1 = datetime(2026, 11, 30, 20, 0)
    t2 = datetime(2026, 11, 30, 22, 45)

    p1 = assemble_prompt(
        char_name="苏晚晴",
        user_name="旅人",
        char_description="{{char}} 总是温柔地看着 {{user}}，当前误写宏 {{time}}。",
        constant_lore=const_lore,
        history=[
            HistoryTurn(role="assistant", content="开场白"),
            HistoryTurn(role="user", content="我回来了"),
            HistoryTurn(role="assistant", content="欢迎回家"),
            HistoryTurn(role="user", content="外面下雨了"),
        ],
        latest_user_message="现在几点了？({{time}})",
        authors_note="维持细腻暖光氛围，当前 {{time}}",
        model_name="claude-3-7-sonnet-20250219",
        now=t1,
    )
    p2 = assemble_prompt(
        char_name="苏晚晴",
        user_name="旅人",
        char_description="{{char}} 总是温柔地看着 {{user}}，当前误写宏 {{time}}。",
        constant_lore=const_lore,
        history=[
            HistoryTurn(role="assistant", content="开场白"),
            HistoryTurn(role="user", content="我回来了"),
            HistoryTurn(role="assistant", content="欢迎回家"),
            HistoryTurn(role="user", content="外面下雨了"),
            HistoryTurn(role="assistant", content="那早点休息"),
        ],
        latest_user_message="现在呢？({{time}})",
        authors_note="维持细腻暖光氛围，当前 {{time}}",
        model_name="claude-3-7-sonnet-20250219",
        now=t2,
    )

    # Zone 1 static prefix hash MUST be byte-for-byte identical despite time passing & history growing!
    assert p1.zone1_prefix_hash == p2.zone1_prefix_hash
    assert p1.zone1_text == p2.zone1_text
    assert "{{time}}" in p1.zone1_text  # Intentionally NOT expanded in Zone 1
    assert any("{{time}}" in w for w in p1.warnings)
    assert p1.cache_breakpoints_applied == 2  # Zone 1 + Zone 2 rolling breakpoint for Claude

    # Dynamic macros ARE expanded in Zone 3 tail!
    assert "20:00" in str(p1.messages[-1]["content"])
    assert "22:45" in str(p2.messages[-1]["content"])


def test_usage_normalization_across_providers() -> None:
    u_openai = parse_usage_payload(
        {"prompt_tokens": 5000, "completion_tokens": 200, "prompt_tokens_details": {"cached_tokens": 4500}},
        "claude-3-7-sonnet-20250219",
    )
    assert u_openai.cached_tokens == 4500
    assert u_openai.cache_hit_ratio == 0.9
    assert u_openai.estimated_cost_usd > 0

    u_anth = parse_usage_payload(
        {"input_tokens": 4000, "output_tokens": 100, "cache_read_input_tokens": 3200},
        "claude-sonnet-4",
    )
    assert u_anth.cached_tokens == 3200
    assert u_anth.cache_hit_ratio == 0.8


# ----------------------------------------------------------------------
# 4. Full-Stack API Integration Tests (PIN Lock + Tree Branching + Swipes + SSE)
# ----------------------------------------------------------------------
@pytest.mark.asyncio
async def test_pin_lock_and_full_rp_tree_sse_flow(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("DATA_DIR", str(tmp_path / "data"))
    monkeypatch.setenv("APP_PIN", "2468")
    monkeypatch.setenv("NANOGPT_API_KEY", "")
    get_settings.cache_clear()
    await dispose_engine()

    app = create_app()
    async with app.router.lifespan_context(app):
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://testserver") as client:
            # 1) Unauthenticated access blocked when APP_PIN is enabled
            st = await client.get("/api/v1/auth/status")
            assert st.status_code == 200
            assert st.json() == {"pin_enabled": True, "authenticated": False}

            blocked = await client.get("/api/v1/characters")
            assert blocked.status_code == 401

            # Wrong PIN rejected
            bad = await client.post("/api/v1/auth/unlock", json={"pin": "0000"})
            assert bad.status_code == 401

            # Correct PIN issues HttpOnly cookie
            ok = await client.post("/api/v1/auth/unlock", json={"pin": "2468"})
            assert ok.status_code == 200
            assert ok.json()["authenticated"] is True

            # 2) Starter character & session seeded with 2 greeting swipes
            chars = (await client.get("/api/v1/characters")).json()
            assert len(chars) == 1
            sessions = (await client.get("/api/v1/sessions")).json()
            assert len(sessions) == 1
            session_id = sessions[0]["id"]

            tree = (await client.get(f"/api/v1/sessions/{session_id}/tree")).json()
            assert len(tree["active_path"]) == 1
            root_msg = tree["active_path"][0]
            assert len(root_msg["swipes"]) == 2  # first_mes + alternate_greeting

            # Switch greeting swipe 1 -> 2
            sw2_id = root_msg["swipes"][1]["id"]
            sw_resp = await client.patch(
                f"/api/v1/messages/{root_msg['id']}/active-swipe",
                json={"swipe_id": sw2_id},
            )
            assert sw_resp.status_code == 200
            assert sw_resp.json()["active_swipe_id"] == sw2_id

            # 3) Stream message using local warm-preview SSE
            sse_events: list[tuple[str, dict]] = []
            async with client.stream(
                "POST",
                f"/api/v1/sessions/{session_id}/messages/stream",
                json={"parent_message_id": root_msg["id"], "content": "外面雨下得好大，我带了你喜欢的栗子蛋糕。"},
            ) as resp:
                assert resp.status_code == 200
                cur_event = ""
                async for line in resp.aiter_lines():
                    if line.startswith("event:"):
                        cur_event = line.split(":", 1)[1].strip()
                    elif line.startswith("data:"):
                        sse_events.append((cur_event, json.loads(line.split(":", 1)[1].strip())))

            event_names = [e[0] for e in sse_events]
            assert "message_init" in event_names
            assert "reasoning_delta" in event_names
            assert "content_delta" in event_names
            assert "message_done" in event_names

            done_payload = [d for name, d in sse_events if name == "message_done"][-1]
            assert done_payload["parsed"]["status_json"]["affinity"] == 78
            assert done_payload["parsed"]["spoken_text"]
            assert done_payload["usage"]["cached_tokens"] > 0
            assistant_msg_id = done_payload["assistant_message_id"]

            # 4) Regenerate assistant message -> adds Swipe 2/2
            regen_events: list[tuple[str, dict]] = []
            async with client.stream(
                "POST",
                f"/api/v1/sessions/{session_id}/messages/stream",
                json={"regenerate_of_message_id": assistant_msg_id},
            ) as resp:
                assert resp.status_code == 200
                cur_event = ""
                async for line in resp.aiter_lines():
                    if line.startswith("event:"):
                        cur_event = line.split(":", 1)[1].strip()
                    elif line.startswith("data:"):
                        regen_events.append((cur_event, json.loads(line.split(":", 1)[1].strip())))
            regen_init = [d for name, d in regen_events if name == "message_init"][0]
            assert regen_init["total_swipes"] == 2

            # 5) Edit swipe triggers Semantic Splitter re-computation
            edited_swipe_id = regen_init["swipe_id"]
            edit_resp = await client.patch(
                f"/api/v1/swipes/{edited_swipe_id}",
                json={
                    "raw_content": '*轻声笑起来* “栗子蛋糕配梅子酒刚刚好。” <status>{"affinity": 88, "intimacy": 70, "mood": "满心欢喜", "outfit": "真丝睡裙", "location": "窗边"}</status>'
                },
            )
            assert edit_resp.status_code == 200
            edited_data = edit_resp.json()
            assert edited_data["spoken_text"] == "栗子蛋糕配梅子酒刚刚好。"
            assert edited_data["status_json"]["affinity"] == 88

            # 6) Fork from root message -> creates second branch without losing first branch
            fork_resp = await client.post(
                f"/api/v1/sessions/{session_id}/fork",
                json={"from_message_id": root_msg["id"], "branch_name": "天台看雨分支"},
            )
            assert fork_resp.status_code == 201

            async with client.stream(
                "POST",
                f"/api/v1/sessions/{session_id}/messages/stream",
                json={"parent_message_id": root_msg["id"], "content": "要不要一起去天台吹吹雨风？"},
            ) as resp:
                assert resp.status_code == 200
                async for _ in resp.aiter_lines():
                    pass

            tree_after = (await client.get(f"/api/v1/sessions/{session_id}/tree")).json()
            assert len(tree_after["branches"]) == 2
            # Tree should have root + 2 turns on branch A + 2 turns on branch B = 5 nodes
            assert len(tree_after["tree_nodes"]) == 5
            assert len(tree_after["active_path"]) == 3

            # Switch back to original branch leaf
            sw_leaf = await client.patch(
                f"/api/v1/sessions/{session_id}/switch-leaf",
                json={"leaf_message_id": assistant_msg_id},
            )
            assert sw_leaf.status_code == 200
            assert sw_leaf.json()["active_leaf_message_id"] == assistant_msg_id

            # Prompt preview works cleanly
            preview = (await client.get(f"/api/v1/sessions/{session_id}/prompt-preview")).json()
            assert preview["zone1_tokens"] > 0
            assert len(preview["zone1_prefix_hash"]) == 16

            # Lock session again -> blocks subsequent requests
            lock_resp = await client.post("/api/v1/auth/lock")
            assert lock_resp.status_code == 200
            assert (await client.get("/api/v1/characters")).status_code == 401

    await dispose_engine()
    get_settings.cache_clear()


@pytest.mark.asyncio
async def test_gui_runtime_settings_hot_reload_masking_and_persistence(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("DATA_DIR", str(tmp_path / "data"))
    monkeypatch.setenv("APP_PIN", "")
    monkeypatch.setenv("NANOGPT_API_KEY", "")
    monkeypatch.setenv("RUNWARE_API_KEY", "")
    get_settings.cache_clear()
    await dispose_engine()

    # 1) Save API keys & enable PIN via GUI endpoint -> takes effect live & returns masked keys
    app1 = create_app()
    async with app1.router.lifespan_context(app1):
        async with AsyncClient(transport=ASGITransport(app=app1), base_url="http://testserver") as client:
            patch_resp = await client.patch(
                "/api/v1/system/settings",
                json={
                    "nanogpt_api_key": "sk-nanogpt-secret-9876",
                    "runware_api_key": "rw-live-token-4321",
                    "app_pin": "1357",
                    "indextts_idle_unload_seconds": 0,
                },
            )
            assert patch_resp.status_code == 200
            body = patch_resp.json()
            assert body["nanogpt_api_key_set"] is True
            assert body["nanogpt_api_key_masked"] == "sk-na...9876"
            assert "secret" not in (body["nanogpt_api_key_masked"] or "")
            assert body["runware_api_key_set"] is True
            assert body["pin_enabled"] is True
            assert body["indextts_idle_unload_seconds"] == 0

            # Current browser stayed logged in automatically after enabling PIN!
            st = (await client.get("/api/v1/system/status")).json()
            assert st["nanogpt_configured"] is True
            assert st["runware_configured"] is True
            assert st["pin_enabled"] is True

    # 2) Simulate server restart -> overrides reload automatically from SQLite app_settings
    await dispose_engine()
    get_settings.cache_clear()
    app2 = create_app()
    async with app2.router.lifespan_context(app2):
        async with AsyncClient(transport=ASGITransport(app=app2), base_url="http://testserver") as client:
            # New client without cookie is now protected by the GUI-saved PIN
            assert (await client.get("/api/v1/system/settings")).status_code == 401
            assert (await client.post("/api/v1/auth/unlock", json={"pin": "1357"})).status_code == 200
            persisted = (await client.get("/api/v1/system/settings")).json()
            assert persisted["nanogpt_api_key_masked"] == "sk-na...9876"
            assert persisted["runware_api_key_masked"] == "rw-li...4321"
            assert persisted["indextts_idle_unload_seconds"] == 0

    await dispose_engine()
    get_settings.cache_clear()
