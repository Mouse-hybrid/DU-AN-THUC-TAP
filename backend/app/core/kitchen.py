"""Ưu tiên món trên màn bếp (specs/006-kds-thu-gon, research R-2).

`RUSH` (món làm lại, khách đang chờ) > `VIP` > `ALLERGY` > `NORMAL`. PO muốn đổi thứ tự
VIP/ALLERGY thì chỉ sửa `PRIORITY_RANK`.

Cùng mức ưu tiên, món xếp theo giờ nên bắt đầu nấu (`plan_cooking`), không theo giờ vào hàng đợi.
"""

from __future__ import annotations

import uuid
from collections import defaultdict
from collections.abc import Iterable
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Literal

from sqlalchemy import case

PRIORITIES = ("NORMAL", "VIP", "ALLERGY", "RUSH")
Priority = Literal["NORMAL", "VIP", "ALLERGY", "RUSH"]
# Khách QR chỉ báo được dị ứng; VIP và RUSH là quyết định của nhân viên (research R-3).
QrPriority = Literal["NORMAL", "ALLERGY"]

PRIORITY_RANK = {"RUSH": 0, "VIP": 1, "ALLERGY": 2, "NORMAL": 3}


def priority_rank(priority: str | None) -> int:
    return PRIORITY_RANK.get(priority or "NORMAL", PRIORITY_RANK["NORMAL"])


def priority_order_by(column):
    """Biểu thức ORDER BY: món ưu tiên cao (rank nhỏ) lên trước."""
    return case(PRIORITY_RANK, value=column, else_=PRIORITY_RANK["NORMAL"])


@dataclass(frozen=True)
class CookTicket:
    id: uuid.UUID  # kitchen_queue.id
    order_id: uuid.UUID
    station_id: uuid.UUID
    menu_item_id: uuid.UUID
    status: str  # "QUEUED" | "IN_PROGRESS"
    quantity: int
    prep_minutes: int
    queued_at: datetime  # aware UTC
    started_at: datetime | None  # aware UTC
    table_code: str = ""
    course: str = "MAIN"  # STARTER | MAIN | DESSERT (menu_item.course)


@dataclass(frozen=True)
class CookPlan:
    suggested_start_at: datetime  # lúc nên bắt đầu nấu (của cả mẻ)
    batch_count: int  # số phiếu QUEUED trong mẻ (kể cả chính nó)
    batch_quantity: int  # tổng số phần của các phiếu trong mẻ
    batch_tables: tuple[str, ...] = ()  # mã bàn trong mẻ (không trùng, đã sắp)


def _batch_window(prep_minutes: int) -> timedelta:
    return timedelta(minutes=max(2, prep_minutes))


def plan_cooking(tickets: Iterable[CookTicket]) -> dict[uuid.UUID, CookPlan]:
    """Gợi ý giờ bắt đầu nấu cho các phiếu QUEUED (chỉ hiển thị, không đổi trạng thái).

    Thứ tự ra món theo `course`:
    - STARTER (khai vị, gỏi, salad, đồ uống): ra trước để phục vụ khách ngay, nên
      `latest_start` = lúc vào hàng đợi (nấu ngay), không chờ món chính.
    - MAIN: trong một đơn ở một trạm, các món chính ra cùng lúc: `due_at` = mốc xong muộn nhất
      của các món chính (giờ bắt đầu + thời gian nấu, phiếu IN_PROGRESS tính từ `started_at`);
      `latest_start = due_at - prep_minutes` (giờ muộn nhất còn kịp).
    - DESSERT: ra sau món chính: bắt đầu khi món chính của đơn (mọi trạm) xong; đơn không có
      món chính thì nấu ngay.
    Giữa các đơn khác nhau,
    người gọi xếp phiếu của trạm theo (ưu tiên, latest_start, queued_at): deadline sớm nhất làm
    trước, nên món lâu của đơn vào trước có thể đứng trên món nhanh của đơn vào sau và ngược lại.

    Gom mẻ: các phiếu cùng món, cùng trạm có latest_start cách phiếu sớm nhất của mẻ không quá
    max(2, prep_minutes) phút thì vào chung một mẻ; cả mẻ dùng latest_start sớm nhất. Phiếu ngoài
    cửa sổ tách mẻ riêng.

    Ví dụ: đơn có "Cá kho tộ" 25' và "Cơm chiên" 8' gửi lúc t thì kho nấu ngay, cơm chiên nên
    nấu lúc t+17; gỏi (khai vị) nấu ngay để ra trước. Ba bàn cùng gọi gỏi trong vài phút thì ba
    phiếu gỏi chung một mẻ, batch_count=3.
    Trả dict chỉ cho phiếu QUEUED.

    shortcut: chưa tính số người/bếp cùng lúc (công suất bếp), nâng cấp khi cần xếp lịch thật.
    """
    tickets = list(tickets)

    def anchor(t: CookTicket) -> datetime:
        if t.status == "IN_PROGRESS" and t.started_at is not None:
            return t.started_at
        return t.queued_at

    due_at: dict[tuple[uuid.UUID, uuid.UUID], datetime] = {}  # (đơn, trạm) -> món chính xong
    mains_done: dict[uuid.UUID, datetime] = {}  # đơn -> món chính (mọi trạm) xong
    for t in tickets:
        if t.course != "MAIN":
            continue
        done = anchor(t) + timedelta(minutes=t.prep_minutes)
        key = (t.order_id, t.station_id)
        if key not in due_at or done > due_at[key]:
            due_at[key] = done
        if t.order_id not in mains_done or done > mains_done[t.order_id]:
            mains_done[t.order_id] = done

    groups: dict[tuple[uuid.UUID, uuid.UUID], list[tuple[datetime, CookTicket]]] = defaultdict(
        list
    )
    for t in tickets:
        if t.status != "QUEUED":
            continue
        if t.course == "MAIN":
            latest_start = due_at[(t.order_id, t.station_id)] - timedelta(minutes=t.prep_minutes)
        elif t.course == "DESSERT":
            latest_start = max(anchor(t), mains_done.get(t.order_id, anchor(t)))
        else:  # STARTER: ra trước, nấu ngay
            latest_start = anchor(t)
        groups[(t.station_id, t.menu_item_id)].append((latest_start, t))

    plans: dict[uuid.UUID, CookPlan] = {}
    for group in groups.values():
        group.sort(key=lambda pair: (pair[0], pair[1].queued_at))
        batches: list[list[tuple[datetime, CookTicket]]] = []
        for pair in group:
            window = _batch_window(pair[1].prep_minutes)
            if batches and pair[0] - batches[-1][0][0] <= window:
                batches[-1].append(pair)
            else:
                batches.append([pair])
        for batch in batches:
            plan = CookPlan(
                suggested_start_at=batch[0][0],
                batch_count=len(batch),
                batch_quantity=sum(t.quantity for _, t in batch),
                batch_tables=tuple(sorted({t.table_code for _, t in batch if t.table_code})),
            )
            for _, t in batch:
                plans[t.id] = plan
    return plans
