"""Ưu tiên món trên màn bếp (specs/006-kds-thu-gon, research R-2).

`RUSH` (món làm lại, khách đang chờ) > `VIP` > `ALLERGY` > `NORMAL`. PO muốn đổi thứ tự
VIP/ALLERGY thì chỉ sửa `PRIORITY_RANK`.
"""

from __future__ import annotations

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
