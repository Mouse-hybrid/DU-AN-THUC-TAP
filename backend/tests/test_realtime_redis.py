"""Realtime nhiều tiến trình qua Redis pub/sub (specs/007, R11).

Không cần Redis thật: client Redis được thay bằng đối tượng giả ghi lại lệnh publish, rồi đưa
envelope vào `dispatch_envelope` của một ConnectionManager khác để mô phỏng tiến trình thứ hai.
Có biến môi trường REDIS_TEST_URL thì chạy thêm test với Redis thật.
"""

from __future__ import annotations

import asyncio
import json
import os
import uuid

import pytest

from app.core import config, realtime
from app.core.realtime import REDIS_CHANNEL, ConnectionManager
from tests.test_realtime import FakeWebSocket


class FakeRedis:
    def __init__(self, fail: bool = False) -> None:
        self.published: list[tuple[str, str]] = []
        self._fail = fail

    def publish(self, channel: str, message: str) -> int:
        if self._fail:
            raise ConnectionError("redis down")
        self.published.append((channel, message))
        return 1


def test_publish_with_redis_sends_envelope_instead_of_local_push():
    async def scenario():
        manager = ConnectionManager()
        outlet = uuid.uuid4()
        ws = FakeWebSocket()
        await manager.connect(ws, outlet, "kitchen")
        manager._redis = FakeRedis()
        manager.publish(outlet, "kitchen", "kitchen.ticket_created", {"order_id": "o1"})
        await asyncio.sleep(0.05)
        return manager, outlet, ws

    manager, outlet, ws = asyncio.run(scenario())
    # Không đẩy thẳng: socket sẽ nhận khi listener nhận lại từ Redis (tránh nhận 2 lần).
    assert ws.sent == []
    [(channel, raw)] = manager._redis.published
    assert channel == REDIS_CHANNEL
    envelope = json.loads(raw)
    assert envelope["outlet_id"] == str(outlet)
    assert envelope["channel"] == "kitchen"
    assert envelope["message"]["type"] == "kitchen.ticket_created"
    assert envelope["message"]["data"] == {"order_id": "o1"}


def test_event_from_other_process_reaches_local_socket_once():
    async def scenario():
        sender, receiver = ConnectionManager(), ConnectionManager()
        sender._redis = FakeRedis()
        outlet, other_outlet = uuid.uuid4(), uuid.uuid4()
        ws_kitchen, ws_tables, ws_other = FakeWebSocket(), FakeWebSocket(), FakeWebSocket()
        await receiver.connect(ws_kitchen, outlet, "kitchen")
        await receiver.connect(ws_tables, outlet, "tables")
        await receiver.connect(ws_other, other_outlet, "kitchen")
        sender.publish(outlet, "kitchen", "kitchen.item_status", {"status": "READY"})
        for _, raw in sender._redis.published:
            await receiver.dispatch_envelope(raw.encode())  # redis trả bytes
        return ws_kitchen, ws_tables, ws_other

    ws_kitchen, ws_tables, ws_other = asyncio.run(scenario())
    assert len(ws_kitchen.sent) == 1
    assert json.loads(ws_kitchen.sent[0])["data"] == {"status": "READY"}
    assert ws_tables.sent == []
    assert ws_other.sent == []


def test_dispatch_ignores_malformed_or_unknown_channel():
    async def scenario():
        manager = ConnectionManager()
        outlet = uuid.uuid4()
        ws = FakeWebSocket()
        await manager.connect(ws, outlet, "kitchen")
        await manager.dispatch_envelope("not json")
        await manager.dispatch_envelope(json.dumps({"outlet_id": "x", "channel": "kitchen"}))
        await manager.dispatch_envelope(
            json.dumps({"outlet_id": str(outlet), "channel": "admin", "message": {"type": "X"}})
        )
        return ws

    assert asyncio.run(scenario()).sent == []


def test_redis_failure_falls_back_to_local_push():
    async def scenario():
        manager = ConnectionManager()
        outlet = uuid.uuid4()
        ws = FakeWebSocket()
        await manager.connect(ws, outlet, "tables")
        manager._redis = FakeRedis(fail=True)
        # publish gọi từ endpoint sync (threadpool), không phải từ event loop.
        await asyncio.to_thread(manager.publish, outlet, "tables", "table.updated", {"id": "t1"})
        await asyncio.sleep(0.05)
        return ws

    ws = asyncio.run(scenario())
    assert len(ws.sent) == 1
    assert json.loads(ws.sent[0])["type"] == "table.updated"


def test_start_listener_without_redis_url_keeps_local_mode(monkeypatch):
    monkeypatch.setattr(config, "REDIS_URL", "")

    async def scenario():
        manager = ConnectionManager()
        await manager.start_listener()
        state = (manager._redis, manager._listener, manager._loop is not None)
        await manager.stop_listener()
        return state

    assert asyncio.run(scenario()) == (None, None, True)


def test_listener_survives_unreachable_redis(monkeypatch):
    """Redis không chạy: app vẫn khởi động, publish rơi về đẩy trong tiến trình."""
    monkeypatch.setattr(config, "REDIS_URL", "redis://127.0.0.1:1/0")
    monkeypatch.setattr(realtime, "_RECONNECT_SECONDS", (0.01,))

    async def scenario():
        manager = ConnectionManager()
        await manager.start_listener()
        outlet = uuid.uuid4()
        ws = FakeWebSocket()
        await manager.connect(ws, outlet, "kitchen")
        await asyncio.to_thread(manager.publish, outlet, "kitchen", "X")
        await asyncio.sleep(0.1)
        alive = manager._listener is not None and not manager._listener.done()
        await manager.stop_listener()
        return ws, alive

    ws, alive = asyncio.run(scenario())
    assert alive
    assert len(ws.sent) == 1


@pytest.mark.skipif(not os.getenv("REDIS_TEST_URL"), reason="cần REDIS_TEST_URL (Redis thật)")
def test_two_managers_over_real_redis(monkeypatch):
    monkeypatch.setattr(config, "REDIS_URL", os.environ["REDIS_TEST_URL"])

    async def scenario():
        a, b = ConnectionManager(), ConnectionManager()
        await a.start_listener()
        await b.start_listener()
        await asyncio.sleep(0.3)  # chờ subscribe xong
        outlet = uuid.uuid4()
        ws_a, ws_b = FakeWebSocket(), FakeWebSocket()
        await a.connect(ws_a, outlet, "kitchen")
        await b.connect(ws_b, outlet, "kitchen")
        await asyncio.to_thread(a.publish, outlet, "kitchen", "X")
        await asyncio.sleep(0.3)
        await a.stop_listener()
        await b.stop_listener()
        return ws_a, ws_b

    ws_a, ws_b = asyncio.run(scenario())
    assert len(ws_a.sent) == 1
    assert len(ws_b.sent) == 1
