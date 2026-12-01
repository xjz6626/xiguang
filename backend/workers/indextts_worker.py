"""Standalone IndexTTS-2.5 subprocess worker hardened for RTX 3060 Laptop (5.67 GiB VRAM).

Key production safeguards baked in:
1. Forced offline & fragmentation-safe env BEFORE importing torch/transformers:
   - PYTORCH_CUDA_ALLOC_CONF=expandable_segments:True
   - HF_HUB_OFFLINE=1, TRANSFORMERS_OFFLINE=1, USE_MODELSCOPE=false, HF_HUB_DISABLE_XET=1
   - Proxy env stripped so local inference never touches external proxy ports.
2. Exact IndexTTS-2.5 initialization:
   - Prefers `indextts.infer_v2_5.IndexTTS2` (falls back to `infer_v2` / `infer`)
   - Hard locks `use_bf16=True`, `use_cuda_kernel=False`, `use_qwen_emo=False`, `use_deepspeed=False`
     (saves ~1.2 GiB VRAM by offloading emotion control to 8D `emo_vector` presets).
3. In-memory synthesis (`output_path=None`) + per-sentence streaming (`synth_stream`):
   - Emits base64 WAV chunks immediately after each 25-35 char short sentence for 3-4s TTFA,
     then writes a single concatenated WAV file to disk for future instant cache hits.
   - Wraps every chunk in `torch.inference_mode()` and calls `torch.cuda.empty_cache()`
     between chunks to prevent BigVGAN allocator fragmentation OOM.
4. Optional CUDA warmup with a tiny 3-char utterance upon first load.
"""

from __future__ import annotations

import os

# MUST be set before importing torch, transformers, or huggingface_hub
os.environ["PYTORCH_CUDA_ALLOC_CONF"] = "expandable_segments:True"
os.environ["PYTORCH_ALLOC_CONF"] = "expandable_segments:True"
os.environ["HF_HUB_OFFLINE"] = "1"
os.environ["TRANSFORMERS_OFFLINE"] = "1"
os.environ["USE_MODELSCOPE"] = "false"
os.environ["HF_HUB_DISABLE_XET"] = "1"
for _proxy_key in ("HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "http_proxy", "https_proxy", "all_proxy"):
    os.environ.pop(_proxy_key, None)

import argparse
import base64
import contextlib
import gc
import inspect
import io
import json
import sys
import traceback
import wave
from pathlib import Path
from typing import Any


def _emit(payload: dict[str, Any]) -> None:
    sys.stdout.write(json.dumps(payload, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def _to_int16_pcm_and_sr(raw_ret: Any) -> tuple[int, bytes, int]:
    """Normalize IndexTTS `infer(..., output_path=None)` return into (sample_rate, pcm16, channels)."""
    import numpy as np  # type: ignore

    sample_rate = 22050
    audio_data: Any = raw_ret

    if isinstance(raw_ret, (tuple, list)) and len(raw_ret) >= 2:
        a, b = raw_ret[0], raw_ret[1]
        if isinstance(a, (int, float)) and not isinstance(b, (int, float)):
            sample_rate = int(a)
            audio_data = b
        elif isinstance(b, (int, float)) and not isinstance(a, (int, float)):
            sample_rate = int(b)
            audio_data = a

    if hasattr(audio_data, "detach") and hasattr(audio_data, "cpu"):
        audio_data = audio_data.detach().cpu().float().numpy()

    arr = np.asarray(audio_data)
    if arr.ndim == 2:
        if arr.shape[0] <= 2 and arr.shape[1] > 2:
            arr = arr.T
        channels = int(arr.shape[1])
    else:
        arr = arr.reshape(-1)
        channels = 1

    if np.issubdtype(arr.dtype, np.floating):
        arr = np.clip(arr, -1.0, 1.0)
        pcm16 = (arr * 32767.0).astype("<i2").tobytes()
    elif arr.dtype == np.int16:
        pcm16 = arr.astype("<i2").tobytes()
    else:
        arr = np.clip(arr.astype(np.float32), -32768.0, 32767.0)
        pcm16 = arr.astype("<i2").tobytes()

    return sample_rate, pcm16, channels


def _encode_wav_bytes(sample_rate: int, pcm16: bytes, channels: int = 1) -> bytes:
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(channels)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        wf.writeframes(pcm16)
    return buf.getvalue()


def _silence_pcm16(sample_rate: int, duration_ms: int = 140, channels: int = 1) -> bytes:
    num_samples = int(sample_rate * (duration_ms / 1000.0)) * channels
    return b"\x00\x00" * max(0, num_samples)


class IndexTTSRunner:
    def __init__(self, indextts_dir: Path, use_bf16: bool = True) -> None:
        self.indextts_dir = indextts_dir.expanduser().resolve()
        self.use_bf16 = use_bf16
        self._model: Any = None
        self._version: str = "unloaded"
        self._infer_params: set[str] = set()
        self._warmed_up: bool = False

    def load(self, warmup_ref_audio: str | None = None) -> dict[str, Any]:
        if self._model is not None:
            if warmup_ref_audio and not self._warmed_up:
                self._run_warmup(warmup_ref_audio)
            return {
                "ok": True,
                "already_loaded": True,
                "version": self._version,
                "warmed_up": self._warmed_up,
            }

        if not self.indextts_dir.exists():
            raise FileNotFoundError(f"IndexTTS 目录不存在: {self.indextts_dir}")

        if str(self.indextts_dir) not in sys.path:
            sys.path.insert(0, str(self.indextts_dir))

        ckpt_dir = self.indextts_dir / "checkpoints"
        cfg_path = ckpt_dir / "config.yaml"
        if not cfg_path.exists():
            raise FileNotFoundError(f"未找到 IndexTTS 配置文件: {cfg_path}")

        with contextlib.redirect_stdout(sys.stderr):
            cls: Any = None
            for mod_name, cls_name, ver in (
                ("indextts.infer_v2_5", "IndexTTS2", "v2.5"),
                ("indextts.infer_v2", "IndexTTS2", "v2.0"),
                ("indextts.infer", "IndexTTS", "v1"),
            ):
                try:
                    mod = __import__(mod_name, fromlist=[cls_name])
                    cls = getattr(mod, cls_name)
                    self._version = ver
                    break
                except (ImportError, AttributeError):
                    continue

            if cls is None:
                raise ImportError("无法导入 indextts.infer_v2_5 / infer_v2 / infer")

            init_sig = inspect.signature(cls.__init__)
            accepted = set(init_sig.parameters.keys())
            kwargs: dict[str, Any] = {}
            if "cfg_path" in accepted:
                kwargs["cfg_path"] = str(cfg_path)
            if "model_dir" in accepted:
                kwargs["model_dir"] = str(ckpt_dir)
            if "use_bf16" in accepted:
                kwargs["use_bf16"] = self.use_bf16
            if "use_fp16" in accepted:
                kwargs["use_fp16"] = False
            if "is_fp16" in accepted and "use_bf16" not in accepted:
                kwargs["is_fp16"] = self.use_bf16
            if "use_cuda_kernel" in accepted:
                kwargs["use_cuda_kernel"] = False
            if "use_qwen_emo" in accepted:
                kwargs["use_qwen_emo"] = False
            if "use_deepspeed" in accepted:
                kwargs["use_deepspeed"] = False

            self._model = cls(**kwargs)
            self._infer_params = set(inspect.signature(self._model.infer).parameters.keys())

        if warmup_ref_audio and Path(warmup_ref_audio).is_file():
            self._run_warmup(warmup_ref_audio)

        return {
            "ok": True,
            "version": self._version,
            "use_bf16": self.use_bf16,
            "use_qwen_emo": False,
            "warmed_up": self._warmed_up,
        }

    def _clear_cuda_cache(self) -> None:
        try:
            import torch  # type: ignore

            if torch.cuda.is_available():
                torch.cuda.empty_cache()
        except Exception:
            pass
        gc.collect()

    def _infer_single_chunk_pcm(
        self,
        *,
        text: str,
        ref_audio: str,
        lang: str,
        emo_vector: list[float] | None,
        emo_alpha: float | None,
        extra_params: dict[str, Any],
    ) -> tuple[int, bytes, int]:
        import torch  # type: ignore

        with contextlib.redirect_stdout(sys.stderr), torch.inference_mode():
            if self._version in ("v2.5", "v2.0"):
                kwargs: dict[str, Any] = {}
                if "spk_audio_prompt" in self._infer_params:
                    kwargs["spk_audio_prompt"] = ref_audio
                elif "voice" in self._infer_params:
                    kwargs["voice"] = ref_audio
                if "text" in self._infer_params:
                    kwargs["text"] = text
                if "output_path" in self._infer_params:
                    kwargs["output_path"] = None
                if "lang" in self._infer_params:
                    kwargs["lang"] = lang
                if "verbose" in self._infer_params:
                    kwargs["verbose"] = False
                if emo_vector and "emo_vector" in self._infer_params:
                    raw_vec = [max(0.0, float(x)) for x in emo_vector[:8]]
                    # Scale vector by emo_alpha (since IndexTTS2.infer only uses emo_alpha for emo_audio_prompt)
                    # then apply IndexTTS-2.5's official normalize_emo_vec(apply_bias=True) so sum <= 0.8
                    alpha_scale = max(0.25, min(1.0, float(emo_alpha))) if emo_alpha is not None else 0.78
                    vec_sum = sum(raw_vec)
                    if vec_sum > 0:
                        # Normalize direction to unit sum first if caller passed unnormalized proportions,
                        # then scale by alpha_scale so emo_alpha smoothly controls emotion strength.
                        unit_vec = [v / vec_sum for v in raw_vec] if vec_sum > 1.0 else raw_vec
                        scaled_vec = [v * alpha_scale for v in unit_vec]
                    else:
                        scaled_vec = raw_vec
                    if hasattr(self._model, "normalize_emo_vec"):
                        final_vec = self._model.normalize_emo_vec(scaled_vec, apply_bias=True)
                    else:
                        s = sum(scaled_vec)
                        final_vec = [v * (0.8 / s) for v in scaled_vec] if s > 0.8 else scaled_vec
                    kwargs["emo_vector"] = [float(x) for x in final_vec]
                if emo_alpha is not None and "emo_alpha" in self._infer_params:
                    kwargs["emo_alpha"] = float(emo_alpha)
                if extra_params.get("emo_audio_prompt") and "emo_audio_prompt" in self._infer_params:
                    kwargs["emo_audio_prompt"] = str(extra_params["emo_audio_prompt"])

                ret = self._model.infer(**kwargs)
                if ret is not None:
                    res = _to_int16_pcm_and_sr(ret)
                    del ret
                    self._clear_cuda_cache()
                    return res

                import tempfile

                with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as tf:
                    tmp_path = Path(tf.name)
                try:
                    kwargs["output_path"] = str(tmp_path)
                    self._model.infer(**kwargs)
                    with wave.open(str(tmp_path), "rb") as wf:
                        sr = wf.getframerate()
                        ch = wf.getnchannels()
                        pcm = wf.readframes(wf.getnframes())
                    self._clear_cuda_cache()
                    return sr, pcm, ch
                finally:
                    tmp_path.unlink(missing_ok=True)
            else:
                import tempfile

                with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as tf:
                    tmp_path = Path(tf.name)
                try:
                    self._model.infer(ref_audio, text, str(tmp_path))
                    with wave.open(str(tmp_path), "rb") as wf:
                        sr = wf.getframerate()
                        ch = wf.getnchannels()
                        pcm = wf.readframes(wf.getnframes())
                    self._clear_cuda_cache()
                    return sr, pcm, ch
                finally:
                    tmp_path.unlink(missing_ok=True)

    def _run_warmup(self, ref_audio: str) -> None:
        if self._warmed_up or self._model is None or not Path(ref_audio).is_file():
            return
        try:
            self._infer_single_chunk_pcm(
                text="你好呀。",
                ref_audio=ref_audio,
                lang="ZH",
                emo_vector=None,
                emo_alpha=None,
                extra_params={},
            )
            self._warmed_up = True
        except Exception as exc:
            sys.stderr.write(f"[IndexTTS Warmup Warning] {exc}\n")

    def synthesize_stream(
        self,
        *,
        chunks: list[dict[str, str]],
        ref_audio: str,
        output_path: str,
        emo_vector: list[float] | None,
        emo_alpha: float | None,
        params: dict[str, Any],
        stream_chunks: bool = True,
    ) -> dict[str, Any]:
        if self._model is None:
            self.load()
        if not Path(ref_audio).is_file():
            raise FileNotFoundError(f"参考音频不存在: {ref_audio}")

        all_pcm = bytearray()
        final_sr = 22050
        final_ch = 1
        total = len(chunks)

        for idx, item in enumerate(chunks):
            chunk_text = str(item.get("text") or "").strip()
            chunk_lang = str(item.get("lang") or "ZH").upper()
            if not chunk_text:
                continue

            sr, pcm16, ch = self._infer_single_chunk_pcm(
                text=chunk_text,
                ref_audio=ref_audio,
                lang=chunk_lang,
                emo_vector=emo_vector,
                emo_alpha=emo_alpha,
                extra_params=params,
            )
            self._warmed_up = True
            final_sr, final_ch = sr, ch

            if idx > 0 and all_pcm:
                all_pcm.extend(_silence_pcm16(sr, duration_ms=140, channels=ch))
            all_pcm.extend(pcm16)

            if stream_chunks:
                chunk_wav = _encode_wav_bytes(sr, pcm16, ch)
                _emit(
                    {
                        "event": "chunk",
                        "index": idx,
                        "total": total,
                        "sample_rate": sr,
                        "wav_b64": base64.b64encode(chunk_wav).decode("ascii"),
                    }
                )

        if not all_pcm:
            raise RuntimeError("IndexTTS 未生成任何音频帧")

        out_file = Path(output_path)
        out_file.parent.mkdir(parents=True, exist_ok=True)
        full_wav = _encode_wav_bytes(final_sr, bytes(all_pcm), final_ch)
        out_file.write_bytes(full_wav)

        total_samples = len(all_pcm) // (2 * max(1, final_ch))
        duration_sec = round(total_samples / max(1, final_sr), 2)
        return {
            "event": "done",
            "ok": True,
            "output_path": str(out_file),
            "sample_rate": final_sr,
            "duration_sec": duration_sec,
            "chunks_count": total,
        }


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--indextts-dir", required=True)
    parser.add_argument("--bf16", action="store_true", default=True)
    args = parser.parse_args()

    runner = IndexTTSRunner(Path(args.indextts_dir), use_bf16=args.bf16)
    _emit({"ready": True, "pid": os.getpid()})

    for raw_line in sys.stdin:
        line = raw_line.strip()
        if not line:
            continue
        try:
            req = json.loads(line)
        except json.JSONDecodeError as exc:
            _emit({"ok": False, "error": f"Invalid JSON: {exc}"})
            continue

        cmd = req.get("cmd")
        if cmd == "ping":
            _emit({"ok": True, "loaded": runner._model is not None, "warmed_up": runner._warmed_up})
        elif cmd == "load":
            try:
                _emit(runner.load(warmup_ref_audio=req.get("warmup_ref_audio")))
            except Exception as exc:
                _emit({"ok": False, "error": str(exc), "trace": traceback.format_exc()[-600:]})
        elif cmd in ("synth", "synth_stream"):
            try:
                raw_chunks = req.get("chunks")
                if not isinstance(raw_chunks, list) or not raw_chunks:
                    raw_chunks = [{"text": str(req.get("text") or ""), "lang": str(req.get("lang") or "ZH")}]
                res = runner.synthesize_stream(
                    chunks=raw_chunks,
                    ref_audio=str(req.get("ref_audio") or ""),
                    output_path=str(req.get("output_path") or ""),
                    emo_vector=req.get("emo_vector"),
                    emo_alpha=req.get("emo_alpha"),
                    params=req.get("params") if isinstance(req.get("params"), dict) else {},
                    stream_chunks=(cmd == "synth_stream"),
                )
                _emit(res)
            except Exception as exc:
                err_name = type(exc).__name__
                is_oom = "OutOfMemory" in err_name or "out of memory" in str(exc).lower()
                _emit(
                    {
                        "event": "error",
                        "ok": False,
                        "oom": is_oom,
                        "error": f"{err_name}: {exc}",
                        "trace": traceback.format_exc()[-600:],
                    }
                )
        elif cmd == "shutdown":
            _emit({"ok": True, "bye": True})
            break
        else:
            _emit({"ok": False, "error": f"Unknown command: {cmd}"})


if __name__ == "__main__":
    main()
