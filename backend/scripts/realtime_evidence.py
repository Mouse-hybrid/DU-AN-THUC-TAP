#!/usr/bin/env python3
"""Bằng chứng realtime trên staging (R11, specs/007): chạy TRONG container `api`.

Kiểm 3 điều, in JSON, exit 1 nếu có điều không đạt:
  1. Đúng một lần giữa các tiến trình: mở nhiều WebSocket vào API (uvicorn chia kết nối cho các
     tiến trình), gửi sự kiện thử qua Redis như `manager.publish`; mỗi kết nối phải nhận mỗi sự
     kiện đúng 1 lần.
  2. Cách ly: kết nối của outlet khác và của kênh khác không nhận sự kiện không phải của mình.
  3. Phục hồi khi Redis lỗi (chỉ khi có --outage): sau bước 1-2 in dòng PHASE1_DONE rồi chờ
     workflow tắt Redis. Trong lúc Redis tắt: API vẫn trả /health 200 và WebSocket vẫn trả lời
     ping. Redis bật lại: đo số giây tới khi mọi kết nối lại nhận sự kiện mới.

Chỉ đọc: không ghi DB. Token tạo tại chỗ bằng JWT_SECRET_KEY của container, không in ra.
Sự kiện thử có type "evidence.probe", client POS bỏ qua type lạ.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import sys
import time
import urllib.request
import uuid
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from sqlalchemy import select  # noqa: E402

from app.core import config  # noqa: E402
from app.core.realtime import REDIS_CHANNEL  # noqa: E402
from app.core.security import create_access_token  # noqa: E402
from app.db.models import Outlet, Staff  # noqa: E402

API = "127.0.0.1:8000"
LT_OUTLET = "Load test"


def _token(staff: Staff) -> str:
    return create_access_token(
        staff_id=staff.id, outlet_id=staff.outlet_id, role=staff.role,
        token_version=staff.token_version,
    )


def _pick_staff(session) -> tuple[Staff, Staff]:
    lt = session.execute(select(Outlet).where(Outlet.name == LT_OUTLET)).scalar_one_or_none()
    if lt is None:
        sys.exit("Chưa có outlet Load test (scripts/loadtest_data.py prepare)")
    mine = session.execute(
        select(Staff).where(Staff.outlet_id == lt.id, Staff.is_active.is_(True))
    ).scalars().first()
    other = session.execute(
        select(Staff)
        .where(Staff.outlet_id != lt.id, Staff.is_active.is_(True))
        .order_by(Staff.username.like("qa3_%").desc(), Staff.username)
    ).scalars().first()
    if mine is None or other is None:
        sys.exit("Cần 1 tài khoản đang hoạt động ở outlet Load test và 1 ở outlet khác")
    return mine, other


class Sock:
    def __init__(self, name: str, outlet: uuid.UUID, channel: str, token: str) -> None:
        self.name, self.outlet, self.channel, self.token = name, str(outlet), channel, token
        self.probes: list[str] = []
        self.pongs = 0
        self.pid: int | None = None  # tiến trình uvicorn giữ kết nối (từ pong)
        self.ws = None

    async def run(self) -> None:
        import websockets

        url = f"ws://{API}/api/v1/ws?token={self.token}&channel={self.channel}"
        async with websockets.connect(url, ping_interval=None) as ws:
            self.ws = ws
            async for raw in ws:
                msg = json.loads(raw)
                if msg.get("type") == "pong":
                    self.pongs += 1
                    self.pid = msg.get("pid", self.pid)
                elif msg.get("type") == "evidence.probe":
                    self.probes.append(msg["data"]["probe"])


def _publish(redis_client, outlet: str, channel: str, probe: str) -> None:
    envelope = {
        "outlet_id": outlet,
        "channel": channel,
        "message": {"type": "evidence.probe", "channel": channel, "data": {"probe": probe}},
    }
    redis_client.publish(REDIS_CHANNEL, json.dumps(envelope))


def _redis_up(redis_client) -> bool:
    try:
        return bool(redis_client.ping())
    except Exception:  # noqa: BLE001
        return False


def _health() -> int:
    try:
        with urllib.request.urlopen(f"http://{API}/health", timeout=3) as resp:
            return resp.status
    except Exception:  # noqa: BLE001
        return 0


async def main(outage: bool) -> int:
    import redis

    if not config.REDIS_URL:
        sys.exit("Không có REDIS_URL: API chạy 1 tiến trình, không có gì để kiểm")
    from app.db.base import SessionLocal

    with SessionLocal() as session:
        mine, other = _pick_staff(session)
        a_out, b_out = mine.outlet_id, other.outlet_id
        a_tok, b_tok = _token(mine), _token(other)

    socks = (
        [Sock(f"A-kitchen-{i}", a_out, "kitchen", a_tok) for i in range(8)]
        + [Sock(f"A-tables-{i}", a_out, "tables", a_tok) for i in range(2)]
        + [Sock(f"B-kitchen-{i}", b_out, "kitchen", b_tok) for i in range(2)]
    )
    tasks = [asyncio.create_task(s.run()) for s in socks]
    await asyncio.sleep(2)
    if any(s.ws is None for s in socks):
        print(json.dumps({"error": "không mở được đủ WebSocket"}))
        return 1
    for s in socks:
        await s.ws.send("ping")
    await asyncio.sleep(1)

    rc = redis.Redis.from_url(config.REDIS_URL, socket_timeout=1, socket_connect_timeout=1)
    run = uuid.uuid4().hex[:8]
    sent = {
        ("A", "kitchen"): [f"{run}-ak{i}" for i in range(5)],
        ("A", "tables"): [f"{run}-at{i}" for i in range(2)],
        ("B", "kitchen"): [f"{run}-bk{i}" for i in range(2)],
    }
    outlets = {"A": str(a_out), "B": str(b_out)}
    for (o, ch), probes in sent.items():
        for p in probes:
            _publish(rc, outlets[o], ch, p)
    await asyncio.sleep(2)

    def expected(s: Sock) -> list[str]:
        return sent[("A" if s.outlet == str(a_out) else "B", s.channel)]

    per_sock = {s.name: sorted(s.probes) == sorted(expected(s)) for s in socks}
    by_pid: dict[str, list[str]] = {}
    for s in socks:
        by_pid.setdefault(str(s.pid), []).append(s.name)
    result: dict = {
        "uvicorn_workers": config_workers(),
        "websockets": len(socks),
        # Sự kiện chỉ đi qua Redis: kết nối ở >= 2 tiến trình cùng nhận đúng 1 lần là bằng chứng.
        "processes_holding_sockets": len(by_pid),
        "sockets_by_pid": by_pid,
        "exactly_once_and_isolated": all(per_sock.values()) and len(by_pid) >= 2,
        "failed_sockets": [n for n, ok in per_sock.items() if not ok],
    }

    if outage:
        print("PHASE1_DONE", flush=True)
        t0 = time.monotonic()
        while _redis_up(rc) and time.monotonic() - t0 < 60:
            await asyncio.sleep(0.5)
        if _redis_up(rc):
            result["outage"] = "Redis không bị tắt trong 60 giây"
        else:
            await asyncio.sleep(3)
            before = [s.pongs for s in socks]
            for s in socks:
                await s.ws.send("ping")
            await asyncio.sleep(2)
            result["during_outage"] = {
                "health_status": _health(),
                "websockets_answer_ping": all(s.pongs > b for s, b in zip(socks, before)),
            }
            t1 = time.monotonic()
            while not _redis_up(rc) and time.monotonic() - t1 < 120:
                await asyncio.sleep(0.5)
            back_at = time.monotonic()
            a_kitchen = [s for s in socks if s.name.startswith("A-kitchen")]
            recovered, i = False, 0
            while time.monotonic() - back_at < 60:
                probe = f"{run}-rec{i}"
                _publish(rc, str(a_out), "kitchen", probe)
                await asyncio.sleep(1)
                i += 1
                if all(probe in s.probes for s in a_kitchen):
                    recovered = True
                    break
            dupes = any(len(s.probes) != len(set(s.probes)) for s in socks)
            result["recovery"] = {
                "recovered": recovered,
                "seconds_after_redis_back": round(time.monotonic() - back_at, 1),
                "duplicates": dupes,
            }

    for t in tasks:
        t.cancel()
    during, recovery = result.get("during_outage", {}), result.get("recovery", {})
    ok = result["exactly_once_and_isolated"] and (
        not outage
        or (
            during.get("health_status") == 200
            and during.get("websockets_answer_ping")
            and recovery.get("recovered")
            and recovery.get("duplicates") is False
        )
    )
    result["pass"] = bool(ok)
    print(json.dumps(result, ensure_ascii=False, indent=2))
    return 0 if ok else 1


def config_workers() -> str:
    import os

    return os.getenv("UVICORN_WORKERS", "1")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--outage", action="store_true", help="chờ workflow tắt/bật Redis")
    sys.exit(asyncio.run(main(parser.parse_args().outage)))
