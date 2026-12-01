"""Lightweight NVIDIA GPU VRAM monitor via nvidia-smi (zero compile dependencies)."""

from __future__ import annotations

import asyncio
import shutil
from dataclasses import dataclass


@dataclass(slots=True)
class GPUInfo:
    available: bool
    name: str | None = None
    vram_used_mb: int | None = None
    vram_total_mb: int | None = None


async def query_gpu_vram() -> GPUInfo:
    """Query local NVIDIA GPU name & VRAM usage without touching CUDA context."""
    exe = shutil.which("nvidia-smi")
    if not exe:
        return GPUInfo(available=False)
    try:
        proc = await asyncio.create_subprocess_exec(
            exe,
            "--query-gpu=name,memory.used,memory.total",
            "--format=csv,noheader,nounits",
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.DEVNULL,
        )
        stdout, _ = await asyncio.wait_for(proc.communicate(), timeout=3.0)
        if proc.returncode != 0 or not stdout:
            return GPUInfo(available=False)
        first_line = stdout.decode("utf-8", errors="replace").strip().splitlines()[0]
        parts = [p.strip() for p in first_line.split(",")]
        if len(parts) >= 3:
            return GPUInfo(
                available=True,
                name=parts[0],
                vram_used_mb=int(float(parts[1])),
                vram_total_mb=int(float(parts[2])),
            )
    except Exception:
        pass
    return GPUInfo(available=False)
