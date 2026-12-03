"""Realtime bàn/bếp qua WebSocket (BE-S1-07, ADR 0002; R11 chạy nhiều tiến trình).

Mô hình: client mở `GET /api/v1/ws?token=<JWT>&channel=kitchen|tables`. Server chỉ đẩy sự kiện
xuống (kênh một chiều); client gửi chuỗi "ping" để giữ kết nối và nhận lại
{"type": "pong", "pid": <tiến trình uvicorn giữ kết nối>}.
Mọi kết nối được tách theo (outlet, channel) nên một outlet không bao giờ nhận sự kiện của outlet
khác.

Nhiều tiến trình (specs/007-realtime-nhieu-tien-trinh): mỗi tiến trình uvicorn chỉ giữ các
WebSocket kết nối vào chính nó. Khi có `REDIS_URL`:
- `publish()` gửi sự kiện lên kênh Redis `REDIS_CHANNEL`;
- mỗi tiến trình chạy một task nghe kênh đó (`start_listener`, gọi lúc app khởi động) và đẩy sự
  kiện xuống các WebSocket của mình. Tiến trình gửi cũng nhận lại sự kiện của chính nó, nên mỗi
  WebSocket nhận đúng một lần.
Không có `REDIS_URL` (dev, test, 1 tiến trình): đẩy thẳng trong tiến trình như trước.
Redis lỗi: `publish()` đẩy trong tiến trình hiện tại (client ở tiến trình khác lỡ sự kiện này;
client vẫn tự tải lại định kỳ) và ghi log, không bao giờ làm hỏng giao dịch đã commit.

Các endpoint REST là hàm sync (chạy trong threadpool) nên không `await` được: đẩy trong tiến
trình dùng `asyncio.run_coroutine_threadsafe` vào event loop đã lưu lúc khởi động hoặc lúc có
client kết nối.
"""

from __future__ import annotations

import asyncio
import contextlib
import json
import logging
import uuid
from collections import defaultdict
from datetime import datetime, timezone
from typing import Any

from fastapi import WebSocket

from app.core import config

logger = logging.getLogger(__name__)

CHANNELS = ("kitchen", "tables")
REDIS_CHANNEL = "pos:realtime"
_RECONNECT_SECONDS = (1, 2, 5, 10)


class ConnectionManager:
    def __init__(self) -> None:
        self._connections: dict[tuple[str, str], set[WebSocket]] = defaultdict(set)
        self._loop: asyncio.AbstractEventLoop | None = None
        self._redis = None  # client sync để publish (redis.Redis)
        self._listener: asyncio.Task | None = None

    # ---- kết nối trong tiến trình -------------------------------------------------

    async def connect(self, websocket: WebSocket, outlet_id: uuid.UUID, channel: str) -> None:
        await websocket.accept()
        self._loop = asyncio.get_running_loop()
        self._connections[(str(outlet_id), channel)].add(websocket)

    def disconnect(self, websocket: WebSocket, outlet_id: uuid.UUID, channel: str) -> None:
        self._connections[(str(outlet_id), channel)].discard(websocket)

    def has_listeners(self, outlet_id: uuid.UUID, channel: str) -> bool:
        return bool(self._connections.get((str(outlet_id), channel)))

    async def broadcast(self, outlet_id: uuid.UUID, channel: str, message: dict[str, Any]) -> None:
        text = json.dumps(message, default=str)
        for websocket in list(self._connections.get((str(outlet_id), channel), ())):
            try:
                await websocket.send_text(text)
            except Exception:  # noqa: BLE001 - kết nối chết thì bỏ, không chặn client khác
                logger.info("Bỏ websocket đã đóng khỏi channel %s", channel)
                self.disconnect(websocket, outlet_id, channel)

    def _local_publish(self, outlet_id: uuid.UUID, channel: str, message: dict[str, Any]) -> None:
        loop = self._loop
        if loop is None or loop.is_closed() or not self.has_listeners(outlet_id, channel):
            return
        try:
            asyncio.run_coroutine_threadsafe(self.broadcast(outlet_id, channel, message), loop)
        except RuntimeError:
            logger.warning("Không đẩy được sự kiện %s (event loop không còn chạy)", message["type"])

    # ---- gửi sự kiện ---------------------------------------------------------------

    def publish(
        self,
        outlet_id: uuid.UUID,
        channel: str,
        event_type: str,
        data: dict[str, Any] | None = None,
    ) -> None:
        """Gọi được từ endpoint sync. Không bao giờ raise — realtime là phần phụ, lỗi ở đây
        không được làm hỏng giao dịch đã commit."""
        message = {
            "type": event_type,
            "channel": channel,
            "data": data or {},
            "at": datetime.now(timezone.utc).isoformat(),
        }
        if self._redis is not None:
            envelope = json.dumps(
                {"outlet_id": str(outlet_id), "channel": channel, "message": message},
                default=str,
            )
            try:
                self._redis.publish(REDIS_CHANNEL, envelope)
                return
            except Exception:  # noqa: BLE001 - Redis lỗi: vẫn đẩy cho client cùng tiến trình
                logger.warning("Redis publish lỗi, chỉ đẩy trong tiến trình (%s)", event_type)
        self._local_publish(outlet_id, channel, message)

    # ---- nghe Redis ----------------------------------------------------------------

    async def dispatch_envelope(self, raw: str | bytes) -> None:
        """Một sự kiện nhận từ Redis -> đẩy cho WebSocket của tiến trình này."""
        try:
            envelope = json.loads(raw)
            outlet_id = uuid.UUID(envelope["outlet_id"])
            channel = envelope["channel"]
            message = envelope["message"]
        except (ValueError, KeyError, TypeError):
            logger.warning("Bỏ sự kiện realtime sai định dạng từ Redis")
            return
        if channel in CHANNELS and self.has_listeners(outlet_id, channel):
            await self.broadcast(outlet_id, channel, message)

    async def _listen(self, url: str) -> None:
        import redis.asyncio as aioredis

        attempt = 0
        while True:
            client = aioredis.from_url(url)
            try:
                pubsub = client.pubsub(ignore_subscribe_messages=True)
                await pubsub.subscribe(REDIS_CHANNEL)
                attempt = 0
                logger.info("Realtime: đang nghe Redis kênh %s", REDIS_CHANNEL)
                async for item in pubsub.listen():
                    if item.get("type") == "message":
                        await self.dispatch_envelope(item["data"])
            except asyncio.CancelledError:
                raise
            except Exception:  # noqa: BLE001 - mất Redis: thử kết nối lại, không làm chết app
                delay = _RECONNECT_SECONDS[min(attempt, len(_RECONNECT_SECONDS) - 1)]
                attempt += 1
                logger.warning("Realtime: mất kết nối Redis, thử lại sau %ss", delay)
                await asyncio.sleep(delay)
            finally:
                with contextlib.suppress(Exception):
                    await client.aclose()

    async def start_listener(self) -> None:
        """Gọi lúc app khởi động (mỗi tiến trình một lần). Không có REDIS_URL thì không làm gì."""
        self._loop = asyncio.get_running_loop()
        if not config.REDIS_URL or self._listener is not None:
            return
        import redis

        self._redis = redis.Redis.from_url(
            config.REDIS_URL, socket_timeout=0.5, socket_connect_timeout=0.5
        )
        self._listener = asyncio.create_task(self._listen(config.REDIS_URL))

    async def stop_listener(self) -> None:
        if self._listener is not None:
            self._listener.cancel()
            with contextlib.suppress(asyncio.CancelledError, Exception):
                await self._listener
            self._listener = None
        if self._redis is not None:
            with contextlib.suppress(Exception):
                self._redis.close()
            self._redis = None


manager = ConnectionManager()
