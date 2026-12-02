"""Milestone 3 verification tests: Dual-Engine TTS cache, Runware async image, NanoGPT Spicy video state machine."""

from __future__ import annotations

import asyncio
from pathlib import Path

import pytest
from httpx import ASGITransport, AsyncClient

from app.core.config import get_settings
from app.core.database import dispose_engine
from app.main import create_app
from app.services import job_manager as job_manager_mod
from app.services import tts_router as tts_router_mod
from app.services.tts_router import (
    detect_tts_lang,
    resolve_emotion_vector,
    split_tts_short_chunks,
)
from app.services.video_service import DownloadedVideoFile, VideoPollResult


def test_short_sentence_chunker_enforces_bigvgan_safe_length_and_lang_detection() -> None:
    long_zh = (
        "比平时晚了二十分钟呢，外面的风一定很冷吧？别站在门口吹风了，快过来坐到我身边，"
        "我刚刚在落地窗边为你温好了一壶桂花梅子酒顺便放了你最喜欢的黑胶爵士唱片，"
        "今晚外面下着绵绵细雨就别急着回去了好不好呀。"
    )
    chunks = split_tts_short_chunks(long_zh, max_units=32)
    assert len(chunks) >= 4
    for ch in chunks:
        assert len(ch["text"]) <= 35, f"Chunk too long for 6GB BigVGAN safety: {ch['text']}"
        assert ch["lang"] == "ZH"

    # Run-on text with zero punctuation must STILL be safely hard-split
    run_on = "这是一段完全没有标点符号的超长连续句子用来验证后端强制硬切分绝不会在声码器阶段撑爆两百个语义编码导致显存溢出"
    hard_chunks = split_tts_short_chunks(run_on, max_units=30)
    assert len(hard_chunks) >= 2
    assert all(len(c["text"]) <= 32 for c in hard_chunks)

    assert detect_tts_lang("Good evening, welcome home.") == "EN"
    assert detect_tts_lang("おかえりなさい、今日も寒いね。") == "JA"
    assert detect_tts_lang("欢迎回家，喝杯热茶吧。") == "ZH"


def test_zero_vram_mood_to_8d_emotion_vector_mapping() -> None:
    vec_shy, alpha_shy, label_shy = resolve_emotion_vector(mood_text="微醺期盼")
    assert label_shy == "shy"
    assert len(vec_shy) == 8
    assert 0.6 <= alpha_shy <= 0.75

    vec_angry, _, label_angry = resolve_emotion_vector(mood_text="傲娇吃醋")
    assert label_angry == "angry"
    assert vec_angry[1] > 0.4

    vec_custom, alpha_custom, label_custom = resolve_emotion_vector(
        mood_text="微醺", emo_preset="sad", emo_alpha_override=0.72
    )
    assert label_custom == "sad"
    assert alpha_custom == 0.72
    assert vec_custom[2] > 0.4


@pytest.mark.asyncio
async def test_streaming_tts_sse_emits_per_sentence_chunks_and_caches_full_wav(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    import base64
    import json

    monkeypatch.setenv("DATA_DIR", str(tmp_path / "data"))
    monkeypatch.setenv("APP_PIN", "")
    monkeypatch.setenv("TTS_ENGINE", "indextts")
    get_settings.cache_clear()
    await dispose_engine()

    stream_calls: list[dict] = []

    async def fake_indextts_chunks_stream(
        self,
        *,
        chunks,
        ref_audio_path,
        output_path,
        emo_vector,
        emo_alpha,
        params=None,
        stream_chunks=True,
    ):
        stream_calls.append({"chunks": chunks, "emo_vector": emo_vector, "emo_alpha": emo_alpha})
        fake_wav_b64 = base64.b64encode(b"RIFF\x24\x00\x00\x00WAVEfmt ").decode("ascii")
        for idx, _c in enumerate(chunks):
            yield {
                "event": "chunk",
                "index": idx,
                "total": len(chunks),
                "sample_rate": 22050,
                "wav_b64": fake_wav_b64,
            }
        output_path.parent.mkdir(parents=True, exist_ok=True)
        output_path.write_bytes(b"RIFF\x24\x00\x00\x00WAVEfmt FULL_CONCAT")
        yield {"event": "done", "ok": True, "output_path": str(output_path), "duration_sec": 4.2}

    monkeypatch.setattr(
        tts_router_mod.IndexTTSSubprocessManager,
        "synthesize_chunks_stream",
        fake_indextts_chunks_stream,
    )

    app = create_app()
    async with app.router.lifespan_context(app):
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://testserver") as client:
            voices = (await client.get("/api/v1/voice-profiles")).json()
            await client.post(
                f"/api/v1/voice-profiles/{voices[0]['id']}/ref-audio",
                files={"file": ("fixed_ref.wav", b"RIFF....WAVEfmt ", "audio/wav")},
            )
            sessions = (await client.get("/api/v1/sessions")).json()
            tree = (await client.get(f"/api/v1/sessions/{sessions[0]['id']}/tree")).json()
            swipe_id = tree["active_path"][0]["swipes"][0]["id"]

            # 1) First streaming request -> emits per-sentence audio_chunk SSE events + audio_complete
            events: list[tuple[str, dict]] = []
            async with client.stream(
                "POST",
                "/api/v1/media/tts/stream",
                json={"swipe_id": swipe_id, "engine": "indextts"},
            ) as resp:
                assert resp.status_code == 200
                cur_ev = ""
                async for line in resp.aiter_lines():
                    if line.startswith("event:"):
                        cur_ev = line.split(":", 1)[1].strip()
                    elif line.startswith("data:"):
                        events.append((cur_ev, json.loads(line.split(":", 1)[1].strip())))

            chunk_evs = [d for name, d in events if name == "audio_chunk"]
            done_evs = [d for name, d in events if name == "audio_complete"]
            assert len(chunk_evs) >= 2
            assert chunk_evs[0]["data_url"].startswith("data:audio/wav;base64,")
            assert len(done_evs) == 1
            assert done_evs[0]["cached"] is False
            assert done_evs[0]["emotion_used"] == "shy"  # Auto-mapped from starter swipe's <status>.mood "微醺期盼"!
            assert len(stream_calls) == 1
            assert len(stream_calls[0]["emo_vector"]) == 8

            # 2) Second streaming request -> instant disk cache hit (0 chunks re-synthesized!)
            events2: list[tuple[str, dict]] = []
            async with client.stream(
                "POST",
                "/api/v1/media/tts/stream",
                json={"swipe_id": swipe_id, "engine": "indextts"},
            ) as resp:
                assert resp.status_code == 200
                cur_ev = ""
                async for line in resp.aiter_lines():
                    if line.startswith("event:"):
                        cur_ev = line.split(":", 1)[1].strip()
                    elif line.startswith("data:"):
                        events2.append((cur_ev, json.loads(line.split(":", 1)[1].strip())))

            assert len([d for name, d in events2 if name == "audio_chunk"]) == 0
            done2 = [d for name, d in events2 if name == "audio_complete"]
            assert len(done2) == 1 and done2[0]["cached"] is True
            assert len(stream_calls) == 1

    await dispose_engine()
    get_settings.cache_clear()


@pytest.mark.asyncio
async def test_m3_tts_cache_runware_image_and_spicy_video_state_machine(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("DATA_DIR", str(tmp_path / "data"))
    monkeypatch.setenv("APP_PIN", "")
    monkeypatch.setenv("NANOGPT_API_KEY", "")
    monkeypatch.setenv("RUNWARE_API_KEY", "")
    get_settings.cache_clear()
    await dispose_engine()

    # Mock edge-tts network call cleanly so tests run fast & deterministically offline
    synth_calls: list[str] = []

    async def fake_edge_tts(*, text: str, output_path: Path, voice: str = "", rate: str = "", pitch: str = "") -> None:
        synth_calls.append(text)
        output_path.parent.mkdir(parents=True, exist_ok=True)
        output_path.write_bytes(b"ID3\x04\x00\x00\x00\x00\x00\x00FAKE_MP3_AUDIO")

    monkeypatch.setattr(tts_router_mod, "synthesize_edge_tts_direct", fake_edge_tts)

    # Mock NanoGPT Spicy Video submit / poll / download to verify full async state machine
    poll_counter = {"n": 0}
    submitted_data_uris: list[str] = []

    async def fake_submit_video(*, model: str, motion_prompt: str, image_data_uri: str, duration_sec: int = 5, aspect_ratio=None, **kwargs):
        submitted_data_uris.append(image_data_uri)
        return "run_spicy_7788", None

    async def fake_poll_video(*, external_task_id: str, model: str, **kwargs):
        poll_counter["n"] += 1
        if poll_counter["n"] == 1:
            return VideoPollResult(state="processing", progress_pct=55)
        return VideoPollResult(
            state="completed",
            progress_pct=100,
            video_url="https://cdn.example.invalid/spicy.mp4",
            cost_usd=0.08,
        )

    async def fake_download_video(*, video_url: str, fallback_poster_rel_path: str | None = None, duration_sec: float | None = None, **kwargs):
        cfg = get_settings()
        rel = "videos/2026/11/test_spicy.mp4"
        abs_p = cfg.media_dir / rel
        abs_p.parent.mkdir(parents=True, exist_ok=True)
        abs_p.write_bytes(b"\x00\x00\x00\x18ftypmp42FAKE_MP4")
        return DownloadedVideoFile(
            storage_path=rel,
            thumbnail_path=fallback_poster_rel_path,
            mime_type="video/mp4",
            file_size_bytes=abs_p.stat().st_size,
            duration_sec=duration_sec,
        )

    monkeypatch.setattr(job_manager_mod, "submit_nanogpt_video", fake_submit_video)
    monkeypatch.setattr(job_manager_mod, "poll_nanogpt_video_status", fake_poll_video)
    monkeypatch.setattr(job_manager_mod, "download_video_to_media", fake_download_video)

    # Speed up polling loop sleep inside test
    real_sleep = asyncio.sleep

    async def fast_sleep(sec: float):
        await real_sleep(min(sec, 0.02))

    monkeypatch.setattr(job_manager_mod.asyncio, "sleep", fast_sleep)

    app = create_app()
    async with app.router.lifespan_context(app):
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://testserver") as client:
            # 1) Starter data has presets & session
            civitai = (await client.get("/api/v1/civitai-resources")).json()
            assert len(civitai) >= 3
            voices = (await client.get("/api/v1/voice-profiles")).json()
            assert len(voices) >= 1

            # Upload reference .wav to voice profile
            ref_resp = await client.post(
                f"/api/v1/voice-profiles/{voices[0]['id']}/ref-audio",
                files={"file": ("sample.wav", b"RIFF....WAVEfmt ", "audio/wav")},
            )
            assert ref_resp.status_code == 200
            assert ref_resp.json()["indextts_ref_audio_url"] is not None

            sessions = (await client.get("/api/v1/sessions")).json()
            session_id = sessions[0]["id"]
            tree = (await client.get(f"/api/v1/sessions/{session_id}/tree")).json()
            swipe = tree["active_path"][0]["swipes"][0]
            swipe_id = swipe["id"]

            # 2) Switch TTS engine runtime to edge & test pure-dialogue TTS + content cache hit
            sw_eng = await client.patch("/api/v1/system/tts-engine", json={"engine": "edge"})
            assert sw_eng.status_code == 200
            assert sw_eng.json()["tts_engine"] == "edge"

            tts1 = (await client.post("/api/v1/media/tts", json={"swipe_id": swipe_id})).json()
            assert tts1["cached"] is False
            assert tts1["engine_used"] == "edge"
            assert len(synth_calls) == 1
            # Verify strictly pure spoken dialogue (no *actions* leaked!)
            assert "*" not in synth_calls[0]
            assert "落地窗外" not in synth_calls[0]
            assert "比平时晚了二十分钟" in synth_calls[0]

            # Audio file served via /media
            aud_resp = await client.get(tts1["media_asset"]["url"])
            assert aud_resp.status_code == 200

            # Second TTS request MUST hit content-addressed cache without calling edge-tts again
            tts2 = (await client.post("/api/v1/media/tts", json={"swipe_id": swipe_id})).json()
            assert tts2["cached"] is True
            assert len(synth_calls) == 1

            # 3) Prompt enhancer fallback works cleanly without API key
            enh = (
                await client.post(
                    "/api/v1/media/prompt-enhance",
                    json={"swipe_id": swipe_id, "target_style": "semi_realistic"},
                )
            ).json()
            assert enh["positive_prompt"]
            assert enh["negative_prompt"]

            # 4) Submit Runware/demo image job (202 Accepted) -> poll until completed
            img_job_resp = await client.post(
                "/api/v1/media/image",
                json={
                    "swipe_id": swipe_id,
                    "model_air_id": "demo/warm-canvas",
                    "loras": [{"air_id": "civitai:58390@62833", "weight": 0.75}],
                    "positive_prompt": enh["positive_prompt"],
                    "negative_prompt": enh["negative_prompt"],
                    "width": 512,
                    "height": 640,
                },
            )
            assert img_job_resp.status_code == 202
            img_job_id = img_job_resp.json()["id"]

            img_job_data = None
            for _ in range(50):
                img_job_data = (await client.get(f"/api/v1/media/jobs/{img_job_id}")).json()
                if img_job_data["status"] in ("completed", "failed"):
                    break
                await real_sleep(0.05)

            assert img_job_data is not None
            assert img_job_data["status"] == "completed", img_job_data
            img_asset = img_job_data["result_media_asset"]
            assert img_asset["media_type"] == "image"
            assert img_asset["thumbnail_url"] is not None
            assert (await client.get(img_asset["url"])).status_code == 200

            # 5) Submit NanoGPT Spicy Video from generated image (corner "转视频" closed loop!)
            vid_job_resp = await client.post(
                "/api/v1/media/video",
                json={
                    "source_media_id": img_asset["id"],
                    "swipe_id": swipe_id,
                    "model": "wan-22-spicy",
                    "motion_prompt": "gentle breathing, soft hair sway in warm candlelight",
                    "duration_sec": 5,
                },
            )
            assert vid_job_resp.status_code == 202
            vid_job_id = vid_job_resp.json()["id"]

            vid_job_data = None
            for _ in range(60):
                vid_job_data = (await client.get(f"/api/v1/media/jobs/{vid_job_id}")).json()
                if vid_job_data["status"] in ("completed", "failed"):
                    break
                await real_sleep(0.05)

            assert vid_job_data is not None
            assert vid_job_data["status"] == "completed", vid_job_data
            assert submitted_data_uris and submitted_data_uris[0].startswith("data:image/jpeg;base64,")
            vid_asset = vid_job_data["result_media_asset"]
            assert vid_asset["media_type"] == "video"
            assert vid_asset["source_media_id"] == img_asset["id"]
            assert vid_asset["thumbnail_url"] is not None
            assert (await client.get(vid_asset["url"])).status_code == 200

            # 6) Verify both image and video are attached to the swipe in session tree & gallery
            tree2 = (await client.get(f"/api/v1/sessions/{session_id}/tree")).json()
            attached_types = {a["media_type"] for a in tree2["active_path"][0]["swipes"][0]["media_assets"]}
            assert {"audio", "image", "video"}.issubset(attached_types)

            gallery = (await client.get("/api/v1/media/gallery")).json()
            assert len(gallery) == 2

            # 7) GPU unload endpoint succeeds cleanly
            unload_resp = await client.post("/api/v1/system/gpu/unload")
            assert unload_resp.status_code == 200
            assert unload_resp.json()["indextts_loaded"] is False

    await dispose_engine()
    get_settings.cache_clear()


def test_m3_llm_status_emo_vector_director() -> None:
    from app.services.semantic_splitter import split_semantic_content
    from app.services.tts_router import resolve_emotion_vector

    raw = (
        '*她耳尖微红，却仍扬起下巴瞪你。*\n'
        '"哼，谁稀罕你的关心。"\n'
        '<status>\n'
        '{"affinity": 60, "intimacy": 48, "mood": "嘴硬却心动", '
        '"emo_vector": [0.15, 0.35, 0.0, 0.2, 0.15, 0.0, 0.15, 0.0], "emo_alpha": 0.82}\n'
        '</status>'
    )
    split = split_semantic_content(raw)
    assert split.status_json is not None
    assert split.status_json["emo_vector"] == [0.15, 0.35, 0.0, 0.2, 0.15, 0.0, 0.15, 0.0]
    assert split.status_json["emo_alpha"] == 0.82
    assert "extras" not in split.status_json

    # 1) Auto mode prefers LLM-directed 8D emo_vector + emo_alpha over profile default alpha
    vec, alpha, label = resolve_emotion_vector(
        mood_text=split.status_json["mood"],
        spoken_text=split.spoken_text,
        status_emo_vector=split.status_json["emo_vector"],
        status_emo_alpha=split.status_json["emo_alpha"],
        profile_emo_alpha=0.60,
    )
    assert vec == [0.15, 0.35, 0.0, 0.2, 0.15, 0.0, 0.15, 0.0]
    assert alpha == 0.82
    assert label == "LLM·嘴硬却心动"

    # 2) Explicit manual preset overrides LLM vector
    vec2, _, label2 = resolve_emotion_vector(
        mood_text=split.status_json["mood"],
        status_emo_vector=split.status_json["emo_vector"],
        emo_preset="sad",
    )
    assert label2 == "sad"
    assert vec2[2] > 0.5

    # 3) Legacy turns without emo_vector still match expanded rich RP moods (not calm!)
    _, _, leg1 = resolve_emotion_vector(mood_text="被冒犯却起了兴趣")
    _, _, leg2 = resolve_emotion_vector(mood_text="被搅得发软却嘴硬")
    assert leg1 != "calm"
    assert leg2 != "calm"


@pytest.mark.asyncio
async def test_m3_runware_character_card_img2img_and_ip_adapter(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    import io
    from PIL import Image
    from app.services.runware_service import generate_runware_image

    monkeypatch.setenv("DATA_DIR", str(tmp_path / "data"))
    monkeypatch.setenv("RUNWARE_API_KEY", "rw_test_key")
    get_settings.cache_clear()

    # Create a real local character card portrait PNG
    ref_png = tmp_path / "char_card.png"
    Image.new("RGBA", (640, 960), (210, 140, 150, 255)).save(ref_png, format="PNG")

    # Mock Runware HTTP responses
    fake_webp_buf = io.BytesIO()
    Image.new("RGB", (512, 512), (240, 220, 210)).save(fake_webp_buf, format="WEBP")
    fake_webp = fake_webp_buf.getvalue()

    captured_payloads: list[dict] = []

    class FakeResp:
        def __init__(self, status_code=200, json_data=None, content=b""):
            self.status_code = status_code
            self._json = json_data
            self.content = content
            self.text = ""

        def json(self):
            return self._json

    class FakeClient:
        async def post(self, url, headers=None, json=None, timeout=None):
            captured_payloads.append(json[0])
            return FakeResp(200, {"data": [{"imageURL": "https://cdn.example.invalid/out.webp", "seed": 42, "cost": 0.002}]})

        async def get(self, url, timeout=None):
            return FakeResp(200, content=fake_webp)

    await generate_runware_image(
        model_air_id="civitai:818750@915538",
        positive_prompt="1girl, warm lamplight",
        reference_image_path=ref_png,
        reference_mode="both",
        reference_strength=0.74,
        ip_adapter_model="runware:55@2",
        ip_adapter_weight=0.65,
        client=FakeClient(),
    )

    assert len(captured_payloads) == 1
    sent = captured_payloads[0]
    assert sent["seedImage"].startswith("data:image/jpeg;base64,")
    assert sent["strength"] == 0.74
    assert sent["ipAdapters"][0]["model"] == "runware:55@2"
    assert sent["ipAdapters"][0]["weight"] == 0.65
    assert sent["ipAdapters"][0]["guideImages"][0].startswith("data:image/jpeg;base64,")
    get_settings.cache_clear()
