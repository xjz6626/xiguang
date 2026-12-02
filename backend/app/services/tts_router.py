"""Dual-Engine Voice Router hardened for RTX 3060 6GB VRAM + IndexTTS-2.5.

Upgrades incorporated from RTX 3060 6GB real-hardware benchmarks:
- Hard short-sentence chunking (25-35 CJK chars max per chunk -> keeps semantic codes < 190,
  eliminating BigVGAN stage OOM on long utterances).
- Zero-VRAM 8D Emotion Vector mapper (`[高兴, 愤怒, 悲伤, 恐惧, 反感, 低落, 惊讶, 自然]`,
  `emo_alpha = 0.62~0.72`) automatically driven by RP `<status>.mood` or manual preset!
- Auto language detection (`ZH` / `EN` / `JA`) passed explicitly to `infer_v2_5.IndexTTS2.infer()`.
- Forced offline env (`HF_HUB_OFFLINE=1`, `TRANSFORMERS_OFFLINE=1`, `USE_MODELSCOPE=false`,
  `HF_HUB_DISABLE_XET=1`, `PYTORCH_CUDA_ALLOC_CONF=expandable_segments:True`) on worker spawn.
- Per-sentence streaming generator (`synthesize_stream`) delivering first-sentence WAV in ~3-4s
  while persisting the concatenated complete WAV to disk cache when finished.
- Optional startup/manual CUDA warmup (`warmup()`).
"""

from __future__ import annotations

import asyncio
import base64
import hashlib
import io
import json
import os
import re
import sys
import time
import wave
from collections.abc import AsyncGenerator
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from typing import Any

import httpx

from app.core.config import Settings, get_settings
from app.core.events import get_event_bus
from app.models.base import new_id
from app.services.gpu_monitor import query_gpu_vram

WORKER_SCRIPT = Path(__file__).resolve().parents[2] / "workers" / "indextts_worker.py"

EDGE_TTS_PRESET_VOICES: list[dict[str, str]] = [
    {"id": "zh-CN-XiaoyiNeural", "label": "晓伊 · 温柔细腻女声 (推荐)"},
    {"id": "zh-CN-XiaoxiaoNeural", "label": "晓晓 · 自然清亮女声"},
    {"id": "zh-CN-XiaohanNeural", "label": "晓涵 · 温婉知性女声"},
    {"id": "zh-CN-XiaomengNeural", "label": "晓梦 · 娇俏柔和女声"},
    {"id": "zh-CN-YunxiNeural", "label": "云希 · 沉稳年轻男声"},
    {"id": "ja-JP-NanamiNeural", "label": "Nanami · 日语温柔女声"},
    {"id": "en-US-AvaMultilingualNeural", "label": "Ava · 多语种自然女声"},
]

# 8D IndexTTS-2.5 emotion vectors: [高兴, 愤怒, 悲伤, 恐惧, 反感, 低落, 惊讶, 自然]
EMOTION_PRESETS: dict[str, dict[str, Any]] = {
    "auto": {"label": "跟随 <status> 情绪自动演技", "vector": None, "alpha": 0.68},
    "shy": {
        "label": "害羞 / 微醺试探",
        "vector": [0.28, 0.0, 0.0, 0.22, 0.0, 0.05, 0.15, 0.30],
        "alpha": 0.68,
    },
    "gentle": {
        "label": "温柔 / 依恋纵容",
        "vector": [0.42, 0.0, 0.0, 0.0, 0.0, 0.0, 0.05, 0.53],
        "alpha": 0.65,
    },
    "happy": {
        "label": "开心 / 轻快欢喜",
        "vector": [0.68, 0.0, 0.0, 0.0, 0.0, 0.0, 0.10, 0.22],
        "alpha": 0.70,
    },
    "angry": {
        "label": "傲娇 / 恼怒吃醋",
        "vector": [0.0, 0.55, 0.05, 0.0, 0.15, 0.0, 0.05, 0.20],
        "alpha": 0.66,
    },
    "sad": {
        "label": "委屈 / 伤心难过",
        "vector": [0.0, 0.0, 0.56, 0.10, 0.0, 0.24, 0.0, 0.10],
        "alpha": 0.70,
    },
    "melancholic": {
        "label": "慵懒 / 低落疲惫",
        "vector": [0.0, 0.0, 0.14, 0.0, 0.0, 0.56, 0.0, 0.30],
        "alpha": 0.64,
    },
    "afraid": {
        "label": "紧张 / 害怕忐忑",
        "vector": [0.0, 0.0, 0.05, 0.55, 0.0, 0.10, 0.15, 0.15],
        "alpha": 0.68,
    },
    "surprised": {
        "label": "惊讶 / 意外心动",
        "vector": [0.12, 0.0, 0.0, 0.08, 0.0, 0.0, 0.65, 0.15],
        "alpha": 0.70,
    },
    "disgusted": {
        "label": "嫌弃 / 反感冷淡",
        "vector": [0.0, 0.18, 0.0, 0.0, 0.62, 0.0, 0.0, 0.20],
        "alpha": 0.65,
    },
    "calm": {
        "label": "自然 / 平静叙事",
        "vector": [0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0],
        "alpha": 0.60,
    },
}

EMO_AXIS_LABELS: tuple[str, ...] = ("高兴", "愤怒", "悲伤", "恐惧", "反感", "低落", "惊讶", "自然")

_MOOD_KEYWORD_RULES: list[tuple[tuple[str, ...], str]] = [
    (
        (
            "害羞", "羞涩", "羞耻", "微醺", "撩拨", "试探", "期盼", "羞", "脸红", "暧昧", "悸动",
            "发软", "酥", "动情", "沉沦", "挑逗", "喘", "发烫", "情动", "shy", "blush", "fluster",
        ),
        "shy",
    ),
    (
        (
            "温柔", "依恋", "纵容", "宠溺", "暖", "甜", "柔情", "亲昵", "安抚", "眷恋", "体贴",
            "gentle", "warm", "affection", "tender",
        ),
        "gentle",
    ),
    (
        (
            "开心", "高兴", "愉悦", "欢喜", "兴奋", "笑", "轻快", "兴趣", "兴致", "调侃", "戏谑",
            "打趣", "坏笑", "得意", "玩味", "happy", "joy", "cheerful", "amused", "playful",
        ),
        "happy",
    ),
    (
        (
            "生气", "愤怒", "恼怒", "傲娇", "吃醋", "醋意", "不满", "气鼓鼓", "嘴硬", "冒犯",
            "恼羞", "倔强", "强势", "咬牙", "挑衅", "不服", "angry", "annoyed", "tsundere",
        ),
        "angry",
    ),
    (
        ("委屈", "伤心", "难过", "哭", "泪", "心碎", "悲伤", "楚楚", "哽咽", "sad", "cry"),
        "sad",
    ),
    (
        ("慵懒", "低落", "失落", "疲惫", "孤单", "寂寞", "忧郁", "倦怠", "无力", "melanchol", "tired", "lazy"),
        "melancholic",
    ),
    (
        ("害怕", "紧张", "恐惧", "不安", "忐忑", "慌张", "失控", "颤抖", "惊慌", "afraid", "nervous", "scared"),
        "afraid",
    ),
    (
        ("惊讶", "震惊", "意外", "吃惊", "惊呼", "错愕", "诧异", "surpris", "shock"),
        "surprised",
    ),
    (
        ("厌恶", "反感", "嫌弃", "冷漠", "轻蔑", "嘲讽", "嗤笑", "鄙夷", "disgust", "scorn"),
        "disgusted",
    ),
]

_SPOKEN_CUE_RULES: list[tuple[re.Pattern[str], str]] = [
    (re.compile(r"(唔[…\.、，\s]*嗯|哈[…\.、，\s]*啊|嗯[…\.]+啊|别[…\.]+碰|好烫|发软)"), "shy"),
    (re.compile(r"(呸|滚开|混蛋|找死|谁准你|敢碰|就这点|也配)"), "angry"),
    (re.compile(r"(呜呜|好痛|别走|对不起|求你)"), "sad"),
    (re.compile(r"(哈哈|太好了|真开心|喜欢你)"), "happy"),
]


def _sanitize_emo_vector(raw: Any) -> list[float] | None:
    if not isinstance(raw, (list, tuple)) or len(raw) < 8:
        return None
    vec: list[float] = []
    for item in raw[:8]:
        if isinstance(item, bool):
            return None
        try:
            vec.append(round(max(0.0, min(1.0, float(item))), 3))
        except (TypeError, ValueError):
            return None
    if sum(vec) <= 0.0:
        return None
    return vec


def _label_llm_emo_vector(vec: list[float], mood_text: str | None) -> str:
    clean_mood = (mood_text or "").strip()
    if clean_mood:
        short = clean_mood if len(clean_mood) <= 10 else f"{clean_mood[:9]}…"
        return f"LLM·{short}"
    ranked = sorted(
        ((val, EMO_AXIS_LABELS[idx]) for idx, val in enumerate(vec[:8]) if val > 0.05),
        reverse=True,
    )
    if not ranked:
        return "LLM·自然"
    top_names = "+".join(name for _, name in ranked[:2])
    return f"LLM·{top_names}"


_KANA_RE = re.compile(r"[\u3040-\u30ff]")
_CJK_RE = re.compile(r"[\u4e00-\u9fff]")
_STRONG_SPLIT_RE = re.compile(r"(?<=[。！？!?…\n])")
_SOFT_SPLIT_RE = re.compile(r"(?<=[，,；;：:、])|(?<=——)")


def detect_tts_lang(text: str) -> str:
    """Detect IndexTTS-2.5 language code: 'ZH', 'JA', or 'EN'."""
    if _KANA_RE.search(text):
        return "JA"
    if _CJK_RE.search(text):
        return "ZH"
    return "EN"


def resolve_emotion_vector(
    *,
    mood_text: str | None = None,
    spoken_text: str | None = None,
    status_emo_vector: list[float] | None = None,
    status_emo_alpha: float | None = None,
    emo_preset: str | None = None,
    emo_vector_override: list[float] | None = None,
    emo_alpha_override: float | None = None,
    profile_emo_alpha: float | None = None,
) -> tuple[list[float], float, str]:
    """Resolve 8D emotion vector + alpha with priority:
    1. Explicit manual emo_preset (non-'auto')
    2. Upstream RP LLM `<status>.emo_vector` (+ `<status>.emo_alpha`) [0-VRAM, 0-latency]
    3. VoiceProfile manual `emo_vector` override
    4. Expanded `<status>.mood` keyword & spoken dialogue cue matching
    5. Calm neutral fallback
    """
    # 1. Explicit manual preset chosen in UI / request
    if emo_preset and emo_preset != "auto" and emo_preset in EMOTION_PRESETS:
        spec = EMOTION_PRESETS[emo_preset]
        vec = spec["vector"] or EMOTION_PRESETS["calm"]["vector"]
        raw_alpha = (
            emo_alpha_override
            if emo_alpha_override is not None
            else (profile_emo_alpha if profile_emo_alpha is not None else spec["alpha"])
        )
        return list(vec), round(max(0.25, min(1.0, float(raw_alpha))), 2), emo_preset

    # 2. LLM-directed 8D vector embedded directly inside `<status>` JSON
    llm_vec = _sanitize_emo_vector(status_emo_vector)
    if llm_vec is not None:
        raw_alpha = (
            emo_alpha_override
            if emo_alpha_override is not None
            else (status_emo_alpha if status_emo_alpha is not None else 0.78)
        )
        return (
            llm_vec,
            round(max(0.25, min(1.0, float(raw_alpha))), 2),
            _label_llm_emo_vector(llm_vec, mood_text),
        )

    # 3. Manual custom 8D vector on voice profile
    custom_vec = _sanitize_emo_vector(emo_vector_override)
    if custom_vec is not None:
        raw_alpha = (
            emo_alpha_override
            if emo_alpha_override is not None
            else (profile_emo_alpha if profile_emo_alpha is not None else 0.72)
        )
        return custom_vec, round(max(0.25, min(1.0, float(raw_alpha))), 2), "custom"

    # 4. Rich keyword match on `<status>.mood` (and spoken dialogue cues for legacy turns)
    mood = (mood_text or "").strip().lower()
    if mood:
        for keywords, preset_key in _MOOD_KEYWORD_RULES:
            if any(kw in mood for kw in keywords):
                spec = EMOTION_PRESETS[preset_key]
                raw_alpha = (
                    emo_alpha_override
                    if emo_alpha_override is not None
                    else (status_emo_alpha if status_emo_alpha is not None else max(0.72, float(spec["alpha"])))
                )
                return list(spec["vector"]), round(max(0.25, min(1.0, float(raw_alpha))), 2), preset_key

    spoken = (spoken_text or "").strip()
    if spoken:
        for pattern, preset_key in _SPOKEN_CUE_RULES:
            if pattern.search(spoken):
                spec = EMOTION_PRESETS[preset_key]
                raw_alpha = (
                    emo_alpha_override
                    if emo_alpha_override is not None
                    else (status_emo_alpha if status_emo_alpha is not None else max(0.70, float(spec["alpha"])))
                )
                return list(spec["vector"]), round(max(0.25, min(1.0, float(raw_alpha))), 2), preset_key

    calm = EMOTION_PRESETS["calm"]
    raw_alpha = (
        emo_alpha_override
        if emo_alpha_override is not None
        else (profile_emo_alpha if profile_emo_alpha is not None else calm["alpha"])
    )
    return list(calm["vector"]), round(max(0.25, min(1.0, float(raw_alpha))), 2), "calm"


def _effective_len(segment: str) -> int:
    """Weighted length: CJK char counts as 1.0, Latin char counts as 0.3 (approx 32 CJK ≈ 105 EN chars)."""
    cjk = len(_CJK_RE.findall(segment)) + len(_KANA_RE.findall(segment))
    other = max(0, len(segment) - cjk)
    return cjk + int(other * 0.32)


def split_tts_short_chunks(
    text: str,
    *,
    max_units: int = 32,
    min_merge_units: int = 10,
    lang_override: str | None = None,
) -> list[dict[str, str]]:
    """Actively split dialogue into 25-35 char safe short chunks to prevent BigVGAN OOM (>190 codes)."""
    cleaned = re.sub(r"[ \t]+", " ", (text or "").strip())
    if not cleaned:
        return []

    raw_pieces: list[str] = []
    for strong in _STRONG_SPLIT_RE.split(cleaned):
        part = strong.strip()
        if not part:
            continue
        if _effective_len(part) <= max_units:
            raw_pieces.append(part)
            continue

        # Too long -> split on soft punctuation (commas, semicolons, dashes)
        sub_parts = [s.strip() for s in _SOFT_SPLIT_RE.split(part) if s.strip()]
        for sub in sub_parts:
            if _effective_len(sub) <= max_units:
                raw_pieces.append(sub)
            else:
                # Hard-slice run-on clauses so NO chunk ever risks BigVGAN OOM
                buf = ""
                for ch in sub:
                    buf += ch
                    if _effective_len(buf) >= max_units:
                        raw_pieces.append(buf.strip())
                        buf = ""
                if buf.strip():
                    raw_pieces.append(buf.strip())

    # Merge tiny fragments (e.g., "嗯。" + short next clause) ONLY if combined stays safely <= max_units
    merged: list[str] = []
    for piece in raw_pieces:
        if not merged:
            merged.append(piece)
            continue
        prev = merged[-1]
        if (
            _effective_len(prev) < min_merge_units
            and _effective_len(prev) + _effective_len(piece) <= max_units
        ):
            sep = "" if (_CJK_RE.search(prev) or _CJK_RE.search(piece)) else " "
            merged[-1] = f"{prev}{sep}{piece}"
        else:
            merged.append(piece)

    return [
        {
            "text": seg,
            "lang": (lang_override or detect_tts_lang(seg)).upper(),
        }
        for seg in merged
        if seg.strip()
    ]


@dataclass(slots=True)
class TTSResult:
    storage_path: str
    mime_type: str
    file_size_bytes: int
    engine_used: str
    model_name: str
    duration_sec: float | None = None
    emotion_used: str | None = None
    fallback_used: bool = False
    fallback_reason: str | None = None


@dataclass(slots=True)
class TTSStreamEvent:
    kind: str  # chunk | complete | error
    index: int = 0
    total: int = 1
    wav_b64: str | None = None
    result: TTSResult | None = None
    error: str | None = None


def build_audio_cache_key(
    *,
    engine: str,
    voice_key: str,
    params: dict[str, Any],
    text: str,
) -> str:
    raw = json.dumps(
        {
            "engine": engine,
            "voice": voice_key,
            "params": params,
            "text": text.strip(),
        },
        ensure_ascii=False,
        sort_keys=True,
    )
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()[:32]


def _resolve_indextts_python(indextts_dir: Path) -> Path | None:
    override = os.environ.get("INDEXTTS_PYTHON", "").strip()
    if override and Path(override).is_file():
        return Path(override)
    candidates = [
        indextts_dir / ".venv" / "bin" / "python",
        indextts_dir / ".venv" / "Scripts" / "python.exe",
        indextts_dir / "venv" / "bin" / "python",
        indextts_dir / "venv" / "Scripts" / "python.exe",
    ]
    for c in candidates:
        if c.is_file():
            return c
    return Path(sys.executable) if indextts_dir.exists() else None


class IndexTTSSubprocessManager:
    """Manages IndexTTS-2.5 subprocess lifecycle, offline env, single-GPU lock, warmup & VRAM unload."""

    def __init__(self, settings: Settings | None = None) -> None:
        self._settings = settings or get_settings()
        self._lock = asyncio.Lock()
        self._proc: asyncio.subprocess.Process | None = None
        self._warmed_up: bool = False
        self._last_used_monotonic: float = 0.0
        self._watchdog_task: asyncio.Task[None] | None = None

    @property
    def is_loaded(self) -> bool:
        return self._proc is not None and self._proc.returncode is None

    @property
    def is_warmed_up(self) -> bool:
        return self.is_loaded and self._warmed_up

    async def _broadcast_gpu_status(self) -> None:
        info = await query_gpu_vram()
        await get_event_bus().publish(
            "gpu_status",
            {
                "indextts_loaded": self.is_loaded,
                "indextts_warmed_up": self.is_warmed_up,
                "gpu_name": info.name,
                "vram_used_mb": info.vram_used_mb,
                "vram_total_mb": info.vram_total_mb,
            },
        )

    def _start_watchdog(self) -> None:
        idle_limit = int(get_settings().indextts_idle_unload_seconds)
        if idle_limit <= 0:
            # 0 means stay resident 24/7 unless user clicks manual unload
            return
        if self._watchdog_task and not self._watchdog_task.done():
            return
        self._watchdog_task = asyncio.create_task(self._idle_watchdog_loop())

    async def _idle_watchdog_loop(self) -> None:
        idle_limit = max(30, int(get_settings().indextts_idle_unload_seconds))
        while True:
            await asyncio.sleep(15)
            if not self.is_loaded:
                return
            if time.monotonic() - self._last_used_monotonic >= idle_limit:
                await self.unload()
                return

    async def _ensure_worker_started(self) -> asyncio.subprocess.Process:
        if self._proc is not None and self._proc.returncode is None:
            return self._proc

        settings = get_settings()
        indextts_dir = Path(settings.indextts_dir).expanduser().resolve()
        if not indextts_dir.exists():
            raise FileNotFoundError(
                f"未找到本地 IndexTTS-2.5 目录 ({indextts_dir})，请检查 .env 中的 INDEXTTS_DIR 配置"
            )
        py_exe = _resolve_indextts_python(indextts_dir)
        if not py_exe:
            raise FileNotFoundError(f"未在 {indextts_dir} 找到可用的 Python 环境")

        # Hardened offline + low-fragmentation environment (zero proxy, zero HF/ModelScope network probe)
        clean_env = {
            k: v
            for k, v in os.environ.items()
            if k.upper() not in ("HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY")
        }
        clean_env.update(
            {
                "PYTORCH_CUDA_ALLOC_CONF": "expandable_segments:True",
                "PYTORCH_ALLOC_CONF": "expandable_segments:True",
                "HF_HUB_OFFLINE": "1",
                "TRANSFORMERS_OFFLINE": "1",
                "USE_MODELSCOPE": "false",
                "HF_HUB_DISABLE_XET": "1",
            }
        )

        cmd = [str(py_exe), str(WORKER_SCRIPT), "--indextts-dir", str(indextts_dir)]
        if settings.indextts_use_bf16:
            cmd.append("--bf16")

        proc = await asyncio.create_subprocess_exec(
            *cmd,
            stdin=asyncio.subprocess.PIPE,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
            env=clean_env,
            limit=32 * 1024 * 1024,
        )
        assert proc.stdout is not None
        ready_line = await asyncio.wait_for(proc.stdout.readline(), timeout=30.0)
        if not ready_line:
            stderr_out = ""
            if proc.stderr:
                stderr_out = (await proc.stderr.read()).decode("utf-8", errors="replace")[-400:]
            raise RuntimeError(f"IndexTTS 子进程启动失败: {stderr_out}")

        self._proc = proc
        self._warmed_up = False
        self._last_used_monotonic = time.monotonic()
        self._start_watchdog()
        return proc

    async def warmup(self, ref_audio_path: Path | None = None) -> dict[str, Any]:
        """Pre-load weights in BF16 (use_qwen_emo=False) and optionally run 1 tiny CUDA warmup utterance."""
        async with self._lock:
            proc = await self._ensure_worker_started()
            assert proc.stdin is not None and proc.stdout is not None
            payload = {
                "cmd": "load",
                "warmup_ref_audio": str(ref_audio_path) if ref_audio_path and ref_audio_path.is_file() else None,
            }
            proc.stdin.write((json.dumps(payload, ensure_ascii=False) + "\n").encode("utf-8"))
            await proc.stdin.drain()
            resp_line = await asyncio.wait_for(proc.stdout.readline(), timeout=120.0)
            if not resp_line:
                await self._terminate_locked()
                raise RuntimeError("IndexTTS 预热加载时意外退出")
            resp = json.loads(resp_line.decode("utf-8"))
            if not resp.get("ok"):
                raise RuntimeError(str(resp.get("error") or "IndexTTS 预热加载失败"))
            self._warmed_up = bool(resp.get("warmed_up"))
            self._last_used_monotonic = time.monotonic()
        await self._broadcast_gpu_status()
        return resp

    async def synthesize_chunks_stream(
        self,
        *,
        chunks: list[dict[str, str]],
        ref_audio_path: Path,
        output_path: Path,
        emo_vector: list[float] | None,
        emo_alpha: float | None,
        params: dict[str, Any] | None = None,
        stream_chunks: bool = True,
    ) -> AsyncGenerator[dict[str, Any], None]:
        """Serialize on single-GPU lock and yield chunk events as each short sentence finishes."""
        async with self._lock:
            proc = await self._ensure_worker_started()
            assert proc.stdin is not None and proc.stdout is not None
            self._last_used_monotonic = time.monotonic()

            req = {
                "cmd": "synth_stream" if stream_chunks else "synth",
                "chunks": chunks,
                "ref_audio": str(ref_audio_path),
                "output_path": str(output_path),
                "emo_vector": emo_vector,
                "emo_alpha": emo_alpha,
                "params": params or {},
            }
            proc.stdin.write((json.dumps(req, ensure_ascii=False) + "\n").encode("utf-8"))
            await proc.stdin.drain()

            completed = False
            try:
                while True:
                    line = await asyncio.wait_for(proc.stdout.readline(), timeout=180.0)
                    if not line:
                        await self._terminate_locked()
                        raise RuntimeError("IndexTTS 子进程推理中途意外退出")
                    msg = json.loads(line.decode("utf-8"))
                    self._last_used_monotonic = time.monotonic()

                    ev_type = msg.get("event")
                    if ev_type == "chunk":
                        self._warmed_up = True
                        yield msg
                    elif ev_type == "done" or msg.get("ok") is True:
                        self._warmed_up = True
                        completed = True
                        yield msg
                        break
                    else:
                        completed = True
                        if msg.get("oom"):
                            await self._terminate_locked()
                        raise RuntimeError(str(msg.get("error") or "IndexTTS 推理失败"))
            except BaseException:
                if not completed:
                    # Keep pipe synchronized: drain remaining lines briefly, else reset worker
                    try:
                        while True:
                            leftover = await asyncio.wait_for(proc.stdout.readline(), timeout=15.0)
                            if not leftover:
                                await self._terminate_locked()
                                break
                            lm = json.loads(leftover.decode("utf-8"))
                            if lm.get("event") == "done" or lm.get("ok") is not None:
                                break
                    except Exception:
                        await self._terminate_locked()
                raise

        await self._broadcast_gpu_status()

    async def _terminate_locked(self) -> None:
        if self._proc is None:
            return
        proc = self._proc
        self._proc = None
        self._warmed_up = False
        if proc.returncode is None:
            try:
                if proc.stdin:
                    proc.stdin.write(b'{"cmd":"shutdown"}\n')
                    await proc.stdin.drain()
                await asyncio.wait_for(proc.wait(), timeout=3.0)
            except Exception:
                try:
                    proc.kill()
                    await proc.wait()
                except Exception:
                    pass

    async def unload(self) -> bool:
        """Gracefully exit the IndexTTS worker subprocess, reclaiming 100% of VRAM."""
        was_loaded = self.is_loaded
        async with self._lock:
            await self._terminate_locked()
        await self._broadcast_gpu_status()
        return was_loaded


async def synthesize_edge_tts_direct(
    *,
    text: str,
    output_path: Path,
    voice: str = "zh-CN-XiaoyiNeural",
    rate: str = "+0%",
    pitch: str = "+0Hz",
) -> None:
    """Synthesize speech using Microsoft edge-tts over a strictly DIRECT (no-proxy) connection."""
    import edge_tts  # type: ignore

    output_path.parent.mkdir(parents=True, exist_ok=True)
    saved_env: dict[str, str] = {}
    proxy_keys = ("HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "http_proxy", "https_proxy", "all_proxy")
    for k in proxy_keys:
        if k in os.environ:
            saved_env[k] = os.environ.pop(k)
    try:
        comm = edge_tts.Communicate(
            text=text,
            voice=voice or "zh-CN-XiaoyiNeural",
            rate=rate or "+0%",
            pitch=pitch or "+0Hz",
            proxy=None,
        )
        await comm.save(str(output_path))
    finally:
        for k, v in saved_env.items():
            os.environ[k] = v


async def synthesize_audiocpp_chunk_direct(
    *,
    text: str,
    base_url: str,
    model: str,
    voice: str,
) -> bytes:
    """Call local audio.cpp OpenAI-compatible /v1/audio/speech strictly DIRECT (zero proxy)."""
    endpoint = f"{base_url.rstrip('/')}/v1/audio/speech"
    payload = {
        "model": model or "index-tts2.5",
        "voice": voice or "sample",
        "input": text,
        "response_format": "wav",
    }
    async with httpx.AsyncClient(proxy=None, trust_env=False, timeout=120.0) as client:
        resp = await client.post(
            endpoint,
            headers={"Authorization": "Bearer local", "Content-Type": "application/json"},
            json=payload,
        )
    if resp.status_code >= 400:
        raise RuntimeError(f"audio.cpp 返回 {resp.status_code}: {resp.text[:200]}")
    if not resp.content or len(resp.content) < 44:
        raise RuntimeError("audio.cpp 返回空音频数据")
    return resp.content


def _concat_wav_chunks(wav_chunks: list[bytes], silence_ms: int = 120) -> tuple[bytes, float]:
    """Concatenate multiple WAV byte buffers into one clean WAV file + duration_sec."""
    if not wav_chunks:
        return b"", 0.0
    if len(wav_chunks) == 1:
        try:
            with wave.open(io.BytesIO(wav_chunks[0]), "rb") as wf:
                dur = round(wf.getnframes() / max(1, wf.getframerate()), 2)
                return wav_chunks[0], dur
        except Exception:
            return wav_chunks[0], 0.0

    sr = 24000
    ch = 1
    sw = 2
    pcm_all = bytearray()
    for idx, raw in enumerate(wav_chunks):
        with wave.open(io.BytesIO(raw), "rb") as wf:
            if idx == 0:
                sr = wf.getframerate()
                ch = wf.getnchannels()
                sw = wf.getsampwidth()
            else:
                gap_frames = int(sr * (silence_ms / 1000.0))
                pcm_all.extend(b"\x00" * (gap_frames * ch * sw))
            pcm_all.extend(wf.readframes(wf.getnframes()))

    out = io.BytesIO()
    with wave.open(out, "wb") as wf:
        wf.setnchannels(ch)
        wf.setsampwidth(sw)
        wf.setframerate(sr)
        wf.writeframes(bytes(pcm_all))
    total_frames = len(pcm_all) / max(1, ch * sw)
    return out.getvalue(), round(total_frames / max(1, sr), 2)


def ensure_audiocpp_voice_wav(ref_audio_abs: Path, voice_dir: Path) -> str:
    """Ensure a VoiceProfile's reference audio (wav/mp3/flac/ogg) exists as a PCM .wav
    inside audio.cpp's voice-library directory, returning its voice stem ID.
    """
    import shutil

    voice_dir.mkdir(parents=True, exist_ok=True)
    voice_id = ref_audio_abs.stem
    dst_wav = voice_dir / f"{voice_id}.wav"

    needs_sync = (
        not dst_wav.is_file()
        or dst_wav.stat().st_size < 44
        or ref_audio_abs.stat().st_mtime > dst_wav.stat().st_mtime
    )
    if not needs_sync:
        return voice_id

    if ref_audio_abs.suffix.lower() == ".wav":
        shutil.copy2(ref_audio_abs, dst_wav)
        return voice_id

    import miniaudio

    decoded = miniaudio.decode_file(
        str(ref_audio_abs),
        output_format=miniaudio.SampleFormat.SIGNED16,
        nchannels=1,
        sample_rate=24000,
    )
    tmp_wav = voice_dir / f"{voice_id}.tmp.wav"
    with wave.open(str(tmp_wav), "wb") as wf:
        wf.setnchannels(decoded.nchannels)
        wf.setsampwidth(2)
        wf.setframerate(decoded.sample_rate)
        wf.writeframes(decoded.samples.tobytes())
    tmp_wav.replace(dst_wav)
    return voice_id


class VoiceRouter:
    def __init__(self, settings: Settings | None = None) -> None:
        self._settings = settings or get_settings()
        self.indextts = IndexTTSSubprocessManager(self._settings)
        self._audiocpp_lock = asyncio.Lock()

    async def synthesize_stream(
        self,
        *,
        text: str,
        engine: str,
        ref_audio_rel_path: str | None = None,
        indextts_params: dict[str, Any] | None = None,
        mood_text: str | None = None,
        status_emo_vector: list[float] | None = None,
        status_emo_alpha: float | None = None,
        emo_preset: str | None = None,
        emo_alpha: float | None = None,
        lang_override: str | None = None,
        edge_voice_id: str | None = None,
        edge_rate: str = "+0%",
        edge_pitch: str = "+0Hz",
        allow_fallback: bool = True,
    ) -> AsyncGenerator[TTSStreamEvent, None]:
        cleaned = text.strip()
        if not cleaned:
            raise ValueError("可朗读台词为空")

        settings = get_settings()
        now = datetime.now()
        rel_dir = Path("audio") / now.strftime("%Y") / now.strftime("%m")
        abs_dir = settings.media_dir / rel_dir
        abs_dir.mkdir(parents=True, exist_ok=True)

        if engine == "audiocpp":
            try:
                base_url = settings.audiocpp_base_url.strip() or "http://127.0.0.1:8080"
                model_id = settings.audiocpp_model.strip() or "index-tts2.5"
                voice_id = settings.audiocpp_voice.strip() or "sample"
                if ref_audio_rel_path:
                    ref_abs = (settings.media_dir / ref_audio_rel_path).resolve()
                    if ref_abs.is_file():
                        voice_dir = Path(settings.audiocpp_voice_dir)
                        if not voice_dir.is_absolute():
                            voice_dir = (Path(__file__).resolve().parents[3] / voice_dir).resolve()
                        voice_id = await asyncio.to_thread(
                            ensure_audiocpp_voice_wav, ref_abs, voice_dir
                        )
                chunks = split_tts_short_chunks(cleaned, max_units=45, lang_override=lang_override)
                if not chunks:
                    chunks = [{"text": cleaned, "lang": "ZH"}]

                wav_parts: list[bytes] = []
                async with self._audiocpp_lock:
                    for idx, item in enumerate(chunks):
                        chunk_wav = await synthesize_audiocpp_chunk_direct(
                            text=item["text"],
                            base_url=base_url,
                            model=model_id,
                            voice=voice_id,
                        )
                        wav_parts.append(chunk_wav)
                        yield TTSStreamEvent(
                            kind="chunk",
                            index=idx,
                            total=len(chunks),
                            wav_b64=base64.b64encode(chunk_wav).decode("ascii"),
                        )

                full_wav, dur_sec = _concat_wav_chunks(wav_parts, silence_ms=120)
                fname = f"{new_id('aud')}.wav"
                out_abs = abs_dir / fname
                out_abs.write_bytes(full_wav)
                yield TTSStreamEvent(
                    kind="complete",
                    result=TTSResult(
                        storage_path=(rel_dir / fname).as_posix(),
                        mime_type="audio/wav",
                        file_size_bytes=len(full_wav),
                        engine_used="audiocpp",
                        model_name=f"{model_id}:{voice_id}",
                        duration_sec=dur_sec,
                        emotion_used=model_id,
                    ),
                )
                return
            except Exception as exc:
                if not allow_fallback:
                    raise
                fallback_reason = f"本地 audio.cpp ({settings.audiocpp_base_url}) 不可用: {exc}"
                fname = f"{new_id('aud')}.mp3"
                out_abs = abs_dir / fname
                voice_id = edge_voice_id or settings.edge_tts_default_voice
                await synthesize_edge_tts_direct(
                    text=cleaned,
                    output_path=out_abs,
                    voice=voice_id,
                    rate=edge_rate,
                    pitch=edge_pitch,
                )
                yield TTSStreamEvent(
                    kind="complete",
                    result=TTSResult(
                        storage_path=(rel_dir / fname).as_posix(),
                        mime_type="audio/mpeg",
                        file_size_bytes=out_abs.stat().st_size,
                        engine_used="edge",
                        model_name=voice_id,
                        fallback_used=True,
                        fallback_reason=fallback_reason,
                    ),
                )
                return

        if engine == "indextts":
            try:
                if not ref_audio_rel_path:
                    raise FileNotFoundError("当前音色尚未上传 IndexTTS-2.5 参考音频 (.wav)")
                ref_abs = (settings.media_dir / ref_audio_rel_path).resolve()
                chunks = split_tts_short_chunks(cleaned, max_units=32, lang_override=lang_override)
                emo_vec, resolved_alpha, emo_label = resolve_emotion_vector(
                    mood_text=mood_text,
                    spoken_text=cleaned,
                    status_emo_vector=status_emo_vector,
                    status_emo_alpha=status_emo_alpha,
                    emo_preset=emo_preset or (indextts_params or {}).get("emo_preset"),
                    emo_vector_override=(indextts_params or {}).get("emo_vector"),
                    emo_alpha_override=emo_alpha,
                    profile_emo_alpha=(indextts_params or {}).get("emo_alpha"),
                )

                fname = f"{new_id('aud')}.wav"
                out_abs = abs_dir / fname
                duration_sec: float | None = None

                async for msg in self.indextts.synthesize_chunks_stream(
                    chunks=chunks,
                    ref_audio_path=ref_abs,
                    output_path=out_abs,
                    emo_vector=emo_vec,
                    emo_alpha=resolved_alpha,
                    params=indextts_params,
                    stream_chunks=True,
                ):
                    if msg.get("event") == "chunk":
                        yield TTSStreamEvent(
                            kind="chunk",
                            index=int(msg.get("index", 0)),
                            total=int(msg.get("total", len(chunks))),
                            wav_b64=str(msg.get("wav_b64") or ""),
                        )
                    elif msg.get("event") == "done" or msg.get("ok"):
                        duration_sec = msg.get("duration_sec")

                yield TTSStreamEvent(
                    kind="complete",
                    result=TTSResult(
                        storage_path=(rel_dir / fname).as_posix(),
                        mime_type="audio/wav",
                        file_size_bytes=out_abs.stat().st_size,
                        engine_used="indextts",
                        model_name="indextts-2.5-bf16",
                        duration_sec=duration_sec,
                        emotion_used=emo_label,
                    ),
                )
                return
            except Exception as exc:
                if not allow_fallback:
                    raise
                fallback_reason = str(exc)
                fname = f"{new_id('aud')}.mp3"
                out_abs = abs_dir / fname
                voice_id = edge_voice_id or settings.edge_tts_default_voice
                await synthesize_edge_tts_direct(
                    text=cleaned,
                    output_path=out_abs,
                    voice=voice_id,
                    rate=edge_rate,
                    pitch=edge_pitch,
                )
                yield TTSStreamEvent(
                    kind="complete",
                    result=TTSResult(
                        storage_path=(rel_dir / fname).as_posix(),
                        mime_type="audio/mpeg",
                        file_size_bytes=out_abs.stat().st_size,
                        engine_used="edge",
                        model_name=voice_id,
                        fallback_used=True,
                        fallback_reason=fallback_reason,
                    ),
                )
                return

        # Direct Edge-TTS path (fast ~1s single clip)
        fname = f"{new_id('aud')}.mp3"
        out_abs = abs_dir / fname
        voice_id = edge_voice_id or settings.edge_tts_default_voice
        await synthesize_edge_tts_direct(
            text=cleaned,
            output_path=out_abs,
            voice=voice_id,
            rate=edge_rate,
            pitch=edge_pitch,
        )
        yield TTSStreamEvent(
            kind="complete",
            result=TTSResult(
                storage_path=(rel_dir / fname).as_posix(),
                mime_type="audio/mpeg",
                file_size_bytes=out_abs.stat().st_size,
                engine_used="edge",
                model_name=voice_id,
            ),
        )

    async def synthesize(
        self,
        *,
        text: str,
        engine: str,
        ref_audio_rel_path: str | None = None,
        indextts_params: dict[str, Any] | None = None,
        mood_text: str | None = None,
        status_emo_vector: list[float] | None = None,
        status_emo_alpha: float | None = None,
        emo_preset: str | None = None,
        emo_alpha: float | None = None,
        lang_override: str | None = None,
        edge_voice_id: str | None = None,
        edge_rate: str = "+0%",
        edge_pitch: str = "+0Hz",
        allow_fallback: bool = True,
    ) -> TTSResult:
        final_res: TTSResult | None = None
        async for ev in self.synthesize_stream(
            text=text,
            engine=engine,
            ref_audio_rel_path=ref_audio_rel_path,
            indextts_params=indextts_params,
            mood_text=mood_text,
            status_emo_vector=status_emo_vector,
            status_emo_alpha=status_emo_alpha,
            emo_preset=emo_preset,
            emo_alpha=emo_alpha,
            lang_override=lang_override,
            edge_voice_id=edge_voice_id,
            edge_rate=edge_rate,
            edge_pitch=edge_pitch,
            allow_fallback=allow_fallback,
        ):
            if ev.kind == "complete" and ev.result is not None:
                final_res = ev.result
        if final_res is None:
            raise RuntimeError("语音合成未返回结果")
        return final_res


_voice_router: VoiceRouter | None = None


def get_voice_router() -> VoiceRouter:
    global _voice_router
    if _voice_router is None:
        _voice_router = VoiceRouter()
    return _voice_router
