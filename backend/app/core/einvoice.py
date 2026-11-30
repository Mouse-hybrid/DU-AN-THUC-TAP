"""Hóa đơn điện tử (specs/003-vat-hoa-don US4, research R-5, R-6).

- Thanh toán không gọi nhà cung cấp: `queue_on_paid` chỉ chuyển phiếu sang PENDING trong
  transaction chốt đơn. `scripts/send_einvoices.py` (5 phút một lần) gọi `issue_einvoice`.
- Lỗi thì RETRYING, lùi lịch theo lũy thừa: 5, 10, 20, 40 phút..., tối đa 2 giờ. Đến
  `EINVOICE_MAX_ATTEMPTS` thì FAILED, audit ngoại lệ, chờ Supervisor gửi lại tay.
- Nhà cung cấp đứng sau `EInvoiceProvider`. Pha 3 chỉ có `StubProvider` (không gọi ra ngoài);
  Pha 4 thêm lớp cho nhà cung cấp thật và đặt `EINVOICE_PROVIDER`.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from typing import Protocol

from sqlalchemy.orm import Session

from app.core import config
from app.core.audit import write_audit_log
from app.core.invoice import build_invoice
from app.core.loyalty import price_order
from app.db.models import EInvoice, Order

RETRY_BASE = timedelta(minutes=5)
RETRY_MAX = timedelta(hours=2)
SENDABLE_STATUSES = ("PENDING", "RETRYING")
EDITABLE_STATUSES = ("REQUESTED", "PENDING", "RETRYING", "FAILED")


@dataclass(frozen=True)
class EInvoiceLine:
    name: str
    quantity: int
    unit_price: Decimal
    amount: Decimal


@dataclass(frozen=True)
class EInvoiceRequest:
    """`reference` = id phiếu: nhà cung cấp thật dùng làm mã tham chiếu phía bán để không phát
    hành trùng khi bên mình gửi lại sau lỗi mạng."""

    reference: str
    buyer_tax_code: str
    buyer_name: str
    buyer_address: str
    buyer_email: str
    vat_rate: Decimal
    prices_include_vat: bool
    service_charge: Decimal
    tax_total: Decimal
    total: Decimal
    lines: list[EInvoiceLine] = field(default_factory=list)


@dataclass(frozen=True)
class EInvoiceResult:
    ok: bool
    invoice_no: str | None = None
    lookup_code: str | None = None
    error: str | None = None


class EInvoiceProvider(Protocol):
    name: str

    def issue(self, request: EInvoiceRequest, *, timeout: float) -> EInvoiceResult: ...


class StubProvider:
    """Không gọi ra ngoài. `fail=True` (EINVOICE_STUB_FAIL) thì luôn lỗi, để thử đường gửi lại."""

    name = "stub"

    def __init__(self, fail: bool = False) -> None:
        self.fail = fail

    def issue(self, request: EInvoiceRequest, *, timeout: float) -> EInvoiceResult:
        if self.fail:
            return EInvoiceResult(ok=False, error="Nhà cung cấp không phản hồi (stub)")
        short = request.reference.replace("-", "")[:8].upper()
        return EInvoiceResult(ok=True, invoice_no=f"STUB-{short}", lookup_code=f"TRACUU-{short}")


def get_provider() -> EInvoiceProvider | None:
    """None = chưa cấu hình nhà cung cấp, không gửi gì (phiếu nằm PENDING)."""
    if config.EINVOICE_PROVIDER == "stub":
        return StubProvider(fail=config.EINVOICE_STUB_FAIL)
    return None


def _aware(value: datetime | None) -> datetime | None:
    if value is not None and value.tzinfo is None:  # SQLite trả datetime naive (UTC)
        return value.replace(tzinfo=timezone.utc)
    return value


def retry_delay(attempts: int) -> timedelta:
    return min(RETRY_BASE * (2 ** max(attempts - 1, 0)), RETRY_MAX)


def is_due(e_invoice: EInvoice, now: datetime) -> bool:
    due = _aware(e_invoice.next_attempt_at)
    return e_invoice.status in SENDABLE_STATUSES and (due is None or due <= now)


def _audit(
    session: Session,
    e_invoice: EInvoice,
    action: str,
    staff_id: uuid.UUID | None,
    **payload,
) -> None:
    # Không ghi email, tên, địa chỉ người mua vào audit; mã số thuế là dữ liệu doanh nghiệp.
    write_audit_log(
        session,
        outlet_id=e_invoice.outlet_id,
        staff_id=staff_id,
        action=action,
        entity_type="e_invoice",
        entity_id=e_invoice.id,
        payload={
            "order_id": str(e_invoice.order_id),
            "status": e_invoice.status,
            "attempts": e_invoice.attempts,
            **payload,
        },
    )


def queue_on_paid(
    session: Session, order: Order, staff_id: uuid.UUID | None, e_invoice: EInvoice | None
) -> None:
    """Gọi trong transaction chốt đơn PAID (hoặc khi lưu yêu cầu VAT cho đơn đã PAID). Không
    gọi nhà cung cấp. Đơn 0đ thì không xuất hóa đơn, phiếu giữ REQUESTED."""
    if e_invoice is None or e_invoice.status != "REQUESTED":
        return
    total = price_order(session, order).total
    if total <= 0:
        _audit(session, e_invoice, "EINVOICE_SKIPPED_ZERO_TOTAL", staff_id)
        return
    e_invoice.status = "PENDING"
    e_invoice.next_attempt_at = datetime.now(timezone.utc)
    session.flush()
    _audit(session, e_invoice, "EINVOICE_QUEUED", staff_id, total=str(total))


def build_request(session: Session, e_invoice: EInvoice, order: Order) -> EInvoiceRequest:
    invoice = build_invoice(session, order)
    lines = [
        EInvoiceLine(item.name, item.quantity, item.unit_price, item.line_total)
        for item in invoice.items
    ]
    if invoice.service_charge:
        lines.append(EInvoiceLine("Phí phục vụ", 1, invoice.service_charge, invoice.service_charge))
    return EInvoiceRequest(
        reference=str(e_invoice.id),
        buyer_tax_code=e_invoice.buyer_tax_code,
        buyer_name=e_invoice.buyer_name,
        buyer_address=e_invoice.buyer_address,
        buyer_email=e_invoice.buyer_email,
        vat_rate=invoice.pricing_rates.vat_rate,
        prices_include_vat=invoice.pricing_rates.prices_include_vat,
        service_charge=invoice.service_charge,
        tax_total=invoice.tax_total,
        total=invoice.total,
        lines=lines,
    )


def issue_einvoice(
    session: Session,
    e_invoice: EInvoice,
    *,
    provider: EInvoiceProvider,
    now: datetime,
    staff_id: uuid.UUID | None = None,
) -> EInvoice:
    """Gửi một phiếu (đã khóa) tới nhà cung cấp và ghi kết quả. Người gọi tự commit."""
    order = session.get(Order, e_invoice.order_id)
    try:
        result = provider.issue(
            build_request(session, e_invoice, order), timeout=config.EINVOICE_TIMEOUT_SECONDS
        )
    except Exception as exc:  # lỗi mạng, timeout, lỗi phía nhà cung cấp: không làm hỏng job
        result = EInvoiceResult(ok=False, error=f"{type(exc).__name__}: không gửi được")

    e_invoice.attempts += 1
    e_invoice.provider = provider.name
    if result.ok:
        e_invoice.status = "ISSUED"
        e_invoice.provider_invoice_no = result.invoice_no
        e_invoice.provider_lookup_code = result.lookup_code
        e_invoice.issued_at = now
        e_invoice.next_attempt_at = None
        e_invoice.last_error = None
        session.flush()
        _audit(session, e_invoice, "EINVOICE_ISSUED", staff_id, invoice_no=result.invoice_no)
        return e_invoice

    e_invoice.last_error = (result.error or "Lỗi không rõ")[:500]
    if e_invoice.attempts >= config.EINVOICE_MAX_ATTEMPTS:
        e_invoice.status = "FAILED"
        e_invoice.next_attempt_at = None
        session.flush()
        _audit(session, e_invoice, "EINVOICE_FAILED", staff_id, error=e_invoice.last_error)
    else:
        e_invoice.status = "RETRYING"
        e_invoice.next_attempt_at = now + retry_delay(e_invoice.attempts)
        session.flush()
        _audit(session, e_invoice, "EINVOICE_ATTEMPT_FAILED", staff_id, error=e_invoice.last_error)
    return e_invoice
