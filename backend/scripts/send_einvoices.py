#!/usr/bin/env python3
"""Gửi hóa đơn điện tử (specs/003-vat-hoa-don US4, research R-5): lấy các phiếu PENDING/RETRYING
đã đến hạn, gửi từng phiếu tới nhà cung cấp, commit từng phiếu.

  gửi được          → ISSUED (có số hóa đơn, mã tra cứu)
  lỗi, còn lần thử  → RETRYING, hẹn lần sau (5, 10, 20... phút, tối đa 2 giờ)
  lỗi, hết lần thử  → FAILED, audit ngoại lệ, Supervisor gửi lại tay

Khóa phiếu bằng FOR UPDATE SKIP LOCKED: hai lần chạy chồng nhau không gửi trùng một phiếu.
Chạy 5 phút một lần bằng .github/workflows/send-einvoices.yml. EINVOICE_PROVIDER=none thì thoát.

  python scripts/send_einvoices.py            # gửi
  python scripts/send_einvoices.py --dry-run  # chỉ đếm số phiếu đến hạn
"""

from __future__ import annotations

import argparse
import sys
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from sqlalchemy import or_, select  # noqa: E402

from app.core.einvoice import SENDABLE_STATUSES, get_provider, issue_einvoice  # noqa: E402
from app.db.models import EInvoice  # noqa: E402

BATCH_LIMIT = 100


def _due_query(now: datetime):
    return (
        select(EInvoice)
        .where(
            EInvoice.status.in_(SENDABLE_STATUSES),
            or_(EInvoice.next_attempt_at.is_(None), EInvoice.next_attempt_at <= now),
        )
        .order_by(EInvoice.next_attempt_at)
    )


def count_due(session, now: datetime) -> int:
    return len(list(session.scalars(_due_query(now).limit(BATCH_LIMIT))))


def run(session, now: datetime, provider) -> dict[str, int]:
    counts: dict[str, int] = {}
    for _ in range(BATCH_LIMIT):
        e_invoice = session.scalar(_due_query(now).limit(1).with_for_update(skip_locked=True))
        if e_invoice is None:
            break
        issue_einvoice(session, e_invoice, provider=provider, now=now)
        session.commit()
        counts[e_invoice.status] = counts.get(e_invoice.status, 0) + 1
    return counts


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()

    provider = get_provider()
    if provider is None:
        print("Chưa cấu hình nhà cung cấp hóa đơn điện tử (EINVOICE_PROVIDER=none), bỏ qua")
        return
    from app.db.base import SessionLocal

    if SessionLocal is None:
        sys.exit("Chưa cấu hình database (DATABASE_URL hoặc DB_*)")
    now = datetime.now(timezone.utc)
    with SessionLocal() as session:
        if args.dry_run:
            print(f"Phiếu đến hạn gửi: {count_due(session, now)}")
            return
        counts = run(session, now, provider)
    summary = ", ".join(f"{k}: {v}" for k, v in sorted(counts.items())) or "không có phiếu nào"
    print(f"Gửi hóa đơn điện tử ({provider.name}): {summary}")


if __name__ == "__main__":
    main()
