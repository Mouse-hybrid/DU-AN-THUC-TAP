"""Hóa đơn và hóa đơn điện tử (specs/003-vat-hoa-don US3, US4; contracts/vat-hoa-don.md).

GET  /api/v1/orders/{id}/invoice         — dữ liệu in hóa đơn (bản xem trước nếu chưa PAID).
PUT  /api/v1/orders/{id}/vat-request     — lưu thông tin xuất hóa đơn VAT của khách.
GET  /api/v1/orders/{id}/e-invoice       — trạng thái phiếu hóa đơn điện tử.
POST /api/v1/orders/{id}/e-invoice/retry — Supervisor gửi lại tay phiếu FAILED/RETRYING.

Thanh toán không gọi nhà cung cấp hóa đơn điện tử; phiếu được gửi bởi scripts/send_einvoices.py.
"""

from __future__ import annotations

import uuid
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.v1.orders import _load_order_or_404, lock_order_for_payment
from app.core.audit import write_audit_log
from app.core.deps import (
    CurrentStaff,
    get_idempotent_response,
    hash_request_body,
    require_idempotency_key,
    require_permission,
)
from app.core.einvoice import EDITABLE_STATUSES, get_provider, issue_einvoice, queue_on_paid
from app.core.invoice import build_invoice
from app.core.permissions import Permission
from app.db.base import get_session
from app.db.models import EInvoice, IdempotencyKey
from app.schemas.einvoice import EInvoiceOut, EInvoiceRetryIn, InvoiceOut, VatRequestIn

router = APIRouter(prefix="/orders", tags=["invoice"])

_PAID_STATUSES = ("PAID", "CLOSED")


def _e_invoice(session: Session, order_id: uuid.UUID, *, for_update: bool) -> EInvoice | None:
    stmt = select(EInvoice).where(EInvoice.order_id == order_id)
    if for_update:
        stmt = stmt.with_for_update()
    return session.scalar(stmt)


def _replay(existing: IdempotencyKey) -> EInvoiceOut:
    if existing.response_status != status.HTTP_200_OK:
        raise HTTPException(existing.response_status, detail=existing.response_body)
    return EInvoiceOut.model_validate_json(existing.response_body)


def _remember(session: Session, key: str, endpoint: str, request_hash: str, out: EInvoiceOut):
    session.add(
        IdempotencyKey(
            key=key,
            endpoint=endpoint,
            request_hash=request_hash,
            response_status=status.HTTP_200_OK,
            response_body=out.model_dump_json(),
        )
    )


@router.get("/{order_id}/invoice", response_model=InvoiceOut)
def get_invoice(
    order_id: uuid.UUID,
    current: CurrentStaff = Depends(require_permission(Permission.PROCESS_PAYMENT)),
    session: Session = Depends(get_session),
) -> InvoiceOut:
    """Hóa đơn của đơn: món, các dòng tiền, các lần đã thu, yêu cầu VAT (không có email).
    Đơn chưa PAID trả `is_preview: true`."""
    order = _load_order_or_404(session, order_id, current.outlet_id, for_update=False)
    return build_invoice(session, order)


@router.put("/{order_id}/vat-request", response_model=EInvoiceOut)
def save_vat_request(
    order_id: uuid.UUID,
    payload: VatRequestIn,
    idempotency_key: str = Depends(require_idempotency_key),
    current: CurrentStaff = Depends(require_permission(Permission.PROCESS_PAYMENT)),
    session: Session = Depends(get_session),
) -> EInvoiceOut:
    """Lưu thông tin xuất hóa đơn VAT, trước hoặc sau khi thanh toán. Đơn đã PAID thì phiếu vào
    hàng chờ gửi ngay; chưa PAID thì chờ tới lúc chốt đơn. Phiếu đã phát hành thì 409."""
    endpoint = f"PUT /api/v1/orders/{order_id}/vat-request"
    request_hash = hash_request_body(payload.model_dump(mode="json"))
    existing = get_idempotent_response(
        session, key=idempotency_key, endpoint=endpoint, request_hash=request_hash
    )
    if existing is not None:
        return _replay(existing)

    order = lock_order_for_payment(session, order_id, current.outlet_id)
    if not any(item.status != "VOIDED" for item in order.items):
        raise HTTPException(status.HTTP_409_CONFLICT, detail="Đơn không có món, không xuất hóa đơn")
    e_invoice = _e_invoice(session, order.id, for_update=True)
    if e_invoice is not None and e_invoice.status not in EDITABLE_STATUSES:
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            detail="Hóa đơn điện tử đã phát hành, muốn sửa phải làm hóa đơn điều chỉnh",
        )
    if e_invoice is None:
        e_invoice = EInvoice(order_id=order.id, outlet_id=current.outlet_id, status="REQUESTED")
        session.add(e_invoice)
    e_invoice.buyer_tax_code = payload.buyer_tax_code
    e_invoice.buyer_name = payload.buyer_name
    e_invoice.buyer_address = payload.buyer_address
    e_invoice.buyer_email = payload.buyer_email
    session.flush()
    write_audit_log(
        session,
        outlet_id=current.outlet_id,
        staff_id=current.id,
        action="VAT_REQUEST_SAVED",
        entity_type="e_invoice",
        entity_id=e_invoice.id,
        payload={
            "order_id": str(order.id),
            "buyer_tax_code": e_invoice.buyer_tax_code,
            "status": e_invoice.status,
        },
    )
    if order.status in _PAID_STATUSES:
        queue_on_paid(session, order, current.id, e_invoice)

    out = EInvoiceOut.model_validate(e_invoice)
    _remember(session, idempotency_key, endpoint, request_hash, out)
    session.commit()
    return out


@router.get("/{order_id}/e-invoice", response_model=EInvoiceOut)
def get_e_invoice(
    order_id: uuid.UUID,
    current: CurrentStaff = Depends(require_permission(Permission.PROCESS_PAYMENT)),
    session: Session = Depends(get_session),
) -> EInvoiceOut:
    order = _load_order_or_404(session, order_id, current.outlet_id, for_update=False)
    e_invoice = _e_invoice(session, order.id, for_update=False)
    if e_invoice is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="Đơn không có yêu cầu hóa đơn VAT")
    return EInvoiceOut.model_validate(e_invoice)


@router.post("/{order_id}/e-invoice/retry", response_model=EInvoiceOut)
def retry_e_invoice(
    order_id: uuid.UUID,
    payload: EInvoiceRetryIn,
    idempotency_key: str = Depends(require_idempotency_key),
    current: CurrentStaff = Depends(require_permission(Permission.PAYMENT_REFUND)),
    session: Session = Depends(get_session),
) -> EInvoiceOut:
    """Gửi lại ngay (chờ tối đa EINVOICE_TIMEOUT_SECONDS), đặt lại số lần thử. Chỉ cho phiếu
    FAILED hoặc RETRYING."""
    endpoint = f"POST /api/v1/orders/{order_id}/e-invoice/retry"
    request_hash = hash_request_body(payload.model_dump(mode="json"))
    existing = get_idempotent_response(
        session, key=idempotency_key, endpoint=endpoint, request_hash=request_hash
    )
    if existing is not None:
        return _replay(existing)

    order = lock_order_for_payment(session, order_id, current.outlet_id)
    e_invoice = _e_invoice(session, order.id, for_update=True)
    if e_invoice is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="Đơn không có yêu cầu hóa đơn VAT")
    if e_invoice.status not in ("FAILED", "RETRYING"):
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            detail=f"Phiếu đang ở trạng thái '{e_invoice.status}', không gửi lại được",
        )
    provider = get_provider()
    if provider is None:
        raise HTTPException(
            status.HTTP_409_CONFLICT, detail="Chưa cấu hình nhà cung cấp hóa đơn điện tử"
        )

    e_invoice.attempts = 0
    write_audit_log(
        session,
        outlet_id=current.outlet_id,
        staff_id=current.id,
        action="EINVOICE_RETRY_MANUAL",
        entity_type="e_invoice",
        entity_id=e_invoice.id,
        payload={"order_id": str(order.id), "reason": payload.reason},
    )
    issue_einvoice(
        session, e_invoice, provider=provider, now=datetime.now(timezone.utc), staff_id=current.id
    )
    out = EInvoiceOut.model_validate(e_invoice)
    _remember(session, idempotency_key, endpoint, request_hash, out)
    session.commit()
    return out
