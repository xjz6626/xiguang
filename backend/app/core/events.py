"""In-process async EventBus for global Server-Sent Events (media jobs, GPU status)."""

from __future__ import annotations

import asyncio
import json
from collections.abc import AsyncGenerator
from typing import Any


class EventBus:
    def __init__(self) -> None:
        self._subscribers: set[asyncio.Queue[tuple[str, dict[str, Any]]]] = set()

    async def publish(self, event_name: str, data: dict[str, Any]) -> None:
        dead: list[asyncio.Queue[tuple[str, dict[str, Any]]]] = []
        for queue in list(self._subscribers):
            try:
                queue.put_nowait((event_name, data))
            except asyncio.QueueFull:
                dead.append(queue)
        for queue in dead:
            self._subscribers.discard(queue)

    async def subscribe(self, heartbeat_seconds: float = 20.0) -> AsyncGenerator[str, None]:
        queue: asyncio.Queue[tuple[str, dict[str, Any]]] = asyncio.Queue(maxsize=128)
        self._subscribers.add(queue)
        try:
            yield ": connected\n\n"
            while True:
                try:
                    event_name, payload = await asyncio.wait_for(
                        queue.get(),
                        timeout=heartbeat_seconds,
                    )
                    serialized = json.dumps(payload, ensure_ascii=False)
                    yield f"event: {event_name}\ndata: {serialized}\n\n"
                except TimeoutError:
                    yield ": keep-alive\n\n"
        finally:
            self._subscribers.discard(queue)


_bus = EventBus()


def get_event_bus() -> EventBus:
    return _bus
