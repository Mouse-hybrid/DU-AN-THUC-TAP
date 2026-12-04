"""Thanh toán v2 (Backlog R1): một đơn trả nhiều lần, nhiều hình thức, hủy lần ghi nhầm, hoàn tiền.

POST /api/v1/orders/{order_id}/payments     — nhận 1 lần tiền (tiền mặt, thẻ); đủ tiền thì PAID
GET  /api/v1/orders/{order_id}/payments     — các lần thanh toán + tổng đã thu, còn phải thu
POST /api/v1/payments/{payment_id}/cancel   — Supervisor hủy lần ghi nhầm khi đơn chưa PAID
POST /api/v1/payments/{payment_id}/refunds  — Supervisor hoàn tiền (một phần hoặc hết) sau PAID

Mọi API ghi đều khóa dòng đơn (như /pay) nên hai thu ngân bấm cùng lúc không thu trùng
(BRD "No duplicate payment"), và cần Idempotency-Key để bấm lại không ghi 2 lần.
VNPay (R2) sẽ dùng chung bảng payment với trạng thái PENDING.
"""

from __future__ import annotations

import uuid
from datetime import datetime, timezone
from decimal import Decimal

from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.v1.orders import (
    _load_order_or_404,
    _publish_order_updated,
    finalize_paid_order,
    lock_order_for_payment,
    publish_order_paid,
)
from app.core import vietqr, vnpay
from app.core.approval import Approval, approval_gate, consume_approval
from app.core.audit import write_audit_log
from app.core.deps import (
    CurrentStaff,
    get_idempotent_response,
    hash_request_body,
    require_idempotency_key,
    require_permission,
)
from app.core.loyalty import REASONS, price_order, reverse_order_points
from app.core.payments import (
    WAITING_STATUSES,
    active_vnpay_link,
    order_payments,
    payment_totals,
    reserved_amount,
)
from app.core.permissions import Permission
from app.core.rbac import role_has
from app.db.base import get_session
from app.db.models import IdempotencyKey, Order, Outlet, Payment, PaymentRefund
from app.schemas.payments import (
    BankTransferOut,
    CancelPaymentRequest,
    CreatePaymentRequest,
    OrderPaymentsOut,
    PaymentOut,
    PaymentRecordedOut,
    PaymentSummaryOut,
    RefundPaymentRequest,
)

router = APIRouter(tags=["payments"])

_ZERO = Decimal("0")


def _summary(session: Session, order: Order, payments: list[Payment]) -> PaymentSummaryOut:
    total = price_order(session, order).total
    totals = payment_totals(payments)
    unpaid = order.status not in ("PAID", "CLOSED")
    return PaymentSummaryOut(
        total=total,
        paid=totals.paid,
        refunded=totals.refunded,
        remaining=totals.remaining(total) if unpaid else _ZERO,
        pending=reserved_amount(payments, datetime.now(timezone.utc)) if unpaid else _ZERO,
    )


def client_ip(request: Request) -> str:
    """IP máy gọi API (sau nginx: X-Forwarded-For), gửi VNPay làm vnp_IpAddr."""
    forwarded = request.headers.get("x-forwarded-for", "")
    if forwarded:
        return forwarded.split(",")[0].strip()[:45]
    return request.client.host if request.client else "127.0.0.1"


def _bank_transfer(
    session: Session, order: Order, summary: PaymentSummaryOut
) -> BankTransferOut | None:
    amount = summary.remaining - summary.pending
    if order.status != "BILLING" or amount <= 0:
        return None
    table = order.table_session.table
    outlet = session.get(Outlet, table.outlet_id)
    if not (outlet.bank_bin and outlet.bank_account_no):
        return None
    purpose = f"NOVA {table.code} {order.id.hex[-4:].upper()}"
    return BankTransferOut(
        qr_payload=vietqr.build_payload(outlet.bank_bin, outlet.bank_account_no, amount, purpose),
        bank_bin=outlet.bank_bin,
        account_no=outlet.bank_account_no,
        account_name=outlet.bank_account_name,
        amount=amount,
        purpose=purpose,
    )


def _order_payments_out(session: Session, order: Order) -> OrderPaymentsOut:
    payments = order_payments(session, order.id)
    summary = _summary(session, order, payments)
    return OrderPaymentsOut(
        order_id=order.id,
        order_status=order.status,
        summary=summary,
        payments=[PaymentOut.model_validate(p) for p in payments],
        bank_transfer=_bank_transfer(session, order, summary),
    )


def _load_payment_and_order(
    session: Session, payment_id: uuid.UUID, current: CurrentStaff
) -> tuple[Payment, Order]:
    """Khóa phiên bàn, đơn rồi mới khóa dòng thanh toán, cùng thứ tự với API nhận tiền để không
    deadlock."""
    found = session.get(Payment, payment_id)
    if found is None or found.outlet_id != current.outlet_id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="Không tìm thấy lần thanh toán")
    order = lock_order_for_payment(session, found.order_id, current.outlet_id)
    payment = session.execute(
        select(Payment)
        .where(Payment.id == payment_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    ).scalar_one()
    return payment, order


def _replay(session: Session, key: str, endpoint: str, request_hash: str, expected: int):
    existing = get_idempotent_response(
        session, key=key, endpoint=endpoint, request_hash=request_hash
    )
    if existing is None:
        return None
    if existing.response_status != expected:
        raise HTTPException(existing.response_status, detail=existing.response_body)
    return existing.response_body


def _remember(
    session: Session, key: str, endpoint: str, request_hash: str, code: int, body: str
) -> None:
    session.add(
        IdempotencyKey(
            key=key,
            endpoint=endpoint,
            request_hash=request_hash,
            response_status=code,
            response_body=body,
        )
    )


@router.post(
    "/orders/{order_id}/payments",
    response_model=PaymentRecordedOut,
    status_code=status.HTTP_201_CREATED,
)
def create_payment(
    order_id: uuid.UUID,
    payload: CreatePaymentRequest,
    request: Request,
    idempotency_key: str = Depends(require_idempotency_key),
    current: CurrentStaff = Depends(require_permission(Permission.PROCESS_PAYMENT)),
    session: Session = Depends(get_session),
) -> PaymentRecordedOut:
    """Đơn phải ở BILLING. Không nhận quá số còn phải thu; tiền khách đưa dư thì là tiền thối,
    không phải trả vượt. Lần trả đủ tiền chạy đúng logic /pay: chốt ưu đãi, tích điểm, đóng
    phiên bàn khi là đơn cuối. VNPay (R2): tạo lần PENDING kèm link, kết quả xác nhận sau
    (app/api/v1/vnpay.py); link còn hạn thì giữ chỗ số tiền."""
    endpoint = f"POST /api/v1/orders/{order_id}/payments"
    request_hash = hash_request_body(payload.model_dump(mode="json"))
    replay = _replay(
        session, idempotency_key, endpoint, request_hash, status.HTTP_201_CREATED
    )
    if replay is not None:
        return PaymentRecordedOut.model_validate_json(replay)

    if payload.method != "CASH" and payload.cash_received is not None:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Chỉ thanh toán tiền mặt mới có tiền khách đưa",
        )
    if payload.method == "VNPAY" and not vnpay.is_configured():
        raise HTTPException(
            status.HTTP_503_SERVICE_UNAVAILABLE, detail="VNPay chưa được cấu hình"
        )

    order = lock_order_for_payment(session, order_id, current.outlet_id)
    if order.status != "BILLING":
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            detail=f"Order đang ở trạng thái '{order.status}', phải ở BILLING mới thanh toán được",
        )
    pricing = price_order(session, order)
    if pricing.invalid_reason:
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            detail=f"{REASONS[pricing.invalid_reason]}. Hãy gỡ ưu đãi rồi thanh toán lại",
        )
    if payload.expected_total is not None and payload.expected_total != pricing.total:
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            detail=(
                f"Tổng đơn trên máy chủ là {pricing.total:,.0f}đ, khác số lúc thu "
                f"({payload.expected_total:,.0f}đ), chênh "
                f"{pricing.total - payload.expected_total:+,.0f}đ"
            ),
        )
    payments = order_payments(session, order.id, for_update=True)
    now = datetime.now(timezone.utc)
    if payload.method == "VNPAY":
        existing_link = active_vnpay_link(payments, now)
        if existing_link is not None:
            return _respond(
                session, order, existing_link, idempotency_key, endpoint, request_hash
            )
    remaining = payment_totals(payments).remaining(pricing.total)
    allowed = remaining - reserved_amount(payments, now)
    if remaining <= 0:
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            detail="Đơn không còn số tiền phải thu, dùng /pay để chốt đơn",
        )
    if allowed <= 0:
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            detail="Đang chờ khách trả qua VNPay; kiểm tra lại hoặc hủy link trước",
        )
    amount = payload.amount if payload.amount is not None else allowed
    if amount > allowed:
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            detail=f"Số tiền vượt quá số còn phải thu ({allowed:,.0f}đ)",
        )

    if payload.method == "VNPAY":
        payment = Payment(
            order_id=order.id,
            outlet_id=current.outlet_id,
            method="VNPAY",
            amount=amount,
            status="PENDING",
            note=payload.note,
            created_by_staff_id=current.id,
        )
        session.add(payment)
        session.flush()
        url, create_date, expires_at = vnpay.build_payment_url(
            payment.id, amount, vnpay_order_info(order), client_ip(request), now
        )
        payment.payment_url = url
        payment.vnp_create_date = create_date
        payment.expires_at = expires_at
        payment.provider_ref = vnpay.txn_ref(payment.id)
        session.flush()
        write_audit_log(
            session,
            outlet_id=current.outlet_id,
            staff_id=current.id,
            action="PAYMENT_LINK_CREATED",
            entity_type="order",
            entity_id=order.id,
            payload={
                "payment_id": str(payment.id),
                "method": "VNPAY",
                "amount": amount,
                "expires_at": expires_at,
            },
        )
        result = _respond(session, order, payment, idempotency_key, endpoint, request_hash)
        _publish_order_updated(current, order, "PAYMENT_PENDING")
        return result

    cash_received = change_due = None
    if payload.method == "CASH":
        cash_received = payload.cash_received if payload.cash_received is not None else amount
        if cash_received < amount:
            raise HTTPException(
                status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="Tiền khách đưa ít hơn số tiền thanh toán",
            )
        change_due = cash_received - amount

    payment = Payment(
        order_id=order.id,
        outlet_id=current.outlet_id,
        method=payload.method,
        amount=amount,
        status="SUCCEEDED",
        cash_received=cash_received,
        change_due=change_due,
        provider_ref=payload.provider_ref,
        note=payload.note,
        created_by_staff_id=current.id,
    )
    session.add(payment)
    session.flush()
    write_audit_log(
        session,
        outlet_id=current.outlet_id,
        staff_id=current.id,
        action="PAYMENT_RECORDED",
        entity_type="order",
        entity_id=order.id,
        payload={
            "payment_id": str(payment.id),
            "method": payment.method,
            "amount": amount,
            "change_due": change_due,
            "remaining_after": remaining - amount,
        },
    )

    paid = None
    if amount == remaining:
        paid = finalize_paid_order(session, order, current)

    session.refresh(payment)
    result = PaymentRecordedOut(
        payment=PaymentOut.model_validate(payment),
        order_status=order.status,
        summary=_summary(session, order, order_payments(session, order.id)),
    )
    _remember(
        session,
        idempotency_key,
        endpoint,
        request_hash,
        status.HTTP_201_CREATED,
        result.model_dump_json(),
    )
    session.commit()
    if paid is not None:
        publish_order_paid(current, order, paid)
    else:
        _publish_order_updated(current, order, "PAYMENT_RECORDED")
    return result


def vnpay_order_info(order: Order) -> str:
    """Nội dung hiện trên trang VNPay: không dấu, không lộ thông tin khách."""
    return f"Thanh toan don {order.id.hex[-6:]}"


def _respond(
    session: Session,
    order: Order,
    payment: Payment,
    idempotency_key: str,
    endpoint: str,
    request_hash: str,
) -> PaymentRecordedOut:
    session.refresh(payment)
    result = PaymentRecordedOut(
        payment=PaymentOut.model_validate(payment),
        order_status=order.status,
        summary=_summary(session, order, order_payments(session, order.id)),
    )
    _remember(
        session,
        idempotency_key,
        endpoint,
        request_hash,
        status.HTTP_201_CREATED,
        result.model_dump_json(),
    )
    session.commit()
    return result


@router.get("/orders/{order_id}/payments", response_model=OrderPaymentsOut)
def list_order_payments(
    order_id: uuid.UUID,
    current: CurrentStaff = Depends(require_permission(Permission.PROCESS_PAYMENT)),
    session: Session = Depends(get_session),
) -> OrderPaymentsOut:
    order = _load_order_or_404(session, order_id, current.outlet_id, for_update=False)
    return _order_payments_out(session, order)


@router.post("/payments/{payment_id}/cancel", response_model=OrderPaymentsOut)
def cancel_payment(
    payment_id: uuid.UUID,
    payload: CancelPaymentRequest,
    idempotency_key: str = Depends(require_idempotency_key),
    current: CurrentStaff = Depends(require_permission(Permission.PROCESS_PAYMENT)),
    session: Session = Depends(get_session),
) -> OrderPaymentsOut:
    """Hủy lần thanh toán khi đơn còn BILLING (chưa đủ tiền). Đơn đã PAID thì dùng hoàn tiền,
    vì phiên bàn đã đóng và điểm đã tích.
    - Lần đã thu tiền (SUCCEEDED, ghi nhầm): cần quyền PAYMENT_REFUND (mặc định Supervisor).
    - Link VNPay đang chờ (PENDING, UNKNOWN): thu ngân hủy được (chưa có tiền), ví dụ khách
      đổi ý trả tiền mặt. VNPay sau đó vẫn báo đã trả thì ghi audit PAYMENT_LATE_SUCCESS."""
    endpoint = f"POST /api/v1/payments/{payment_id}/cancel"
    request_hash = hash_request_body(payload.model_dump(mode="json"))
    replay = _replay(session, idempotency_key, endpoint, request_hash, status.HTTP_200_OK)
    if replay is not None:
        return OrderPaymentsOut.model_validate_json(replay)

    payment, order = _load_payment_and_order(session, payment_id, current)
    if order.status != "BILLING":
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            detail=f"Order đang ở trạng thái '{order.status}', chỉ hủy được khi chưa trả xong",
        )
    if payment.status == "SUCCEEDED":
        if not role_has(session, current.outlet_id, current.role, Permission.PAYMENT_REFUND):
            raise HTTPException(
                status.HTTP_403_FORBIDDEN,
                detail="Hủy lần đã thu tiền cần quyền hủy/hoàn thanh toán",
            )
    elif payment.status not in WAITING_STATUSES:
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            detail=f"Lần thanh toán đang ở trạng thái '{payment.status}', không hủy được",
        )
    payment.status = "CANCELLED"
    payment.cancelled_by_staff_id = current.id
    payment.cancel_reason = payload.reason
    session.flush()
    write_audit_log(
        session,
        outlet_id=current.outlet_id,
        staff_id=current.id,
        action="PAYMENT_CANCELLED",
        entity_type="order",
        entity_id=order.id,
        payload={
            "payment_id": str(payment.id),
            "method": payment.method,
            "amount": payment.amount,
            "reason": payload.reason,
        },
    )
    result = _order_payments_out(session, order)
    _remember(
        session,
        idempotency_key,
        endpoint,
        request_hash,
        status.HTTP_200_OK,
        result.model_dump_json(),
    )
    session.commit()
    _publish_order_updated(current, order, "PAYMENT_CANCELLED")
    return result


@router.post(
    "/payments/{payment_id}/refunds",
    response_model=OrderPaymentsOut,
    status_code=status.HTTP_201_CREATED,
)
def refund_payment(
    payment_id: uuid.UUID,
    payload: RefundPaymentRequest,
    idempotency_key: str = Depends(require_idempotency_key),
    approval: Approval = Depends(approval_gate("PAYMENT_REFUND", "payment_id")),
    session: Session = Depends(get_session),
) -> OrderPaymentsOut:
    """Hoàn tiền sau khi đơn đã PAID/CLOSED, tối đa phần chưa hoàn của lần thanh toán đó. Đơn
    giữ nguyên trạng thái. Lần hoàn làm đơn được hoàn HẾT thì đảo điểm của khách (trả điểm đã
    đổi, thu điểm đã tích) và trả lại lượt dùng ưu đãi; hoàn một phần không đổi điểm
    (specs/002-rewards-dot-3, FR-001..004)."""
    current = approval.current
    endpoint = f"POST /api/v1/payments/{payment_id}/refunds"
    request_hash = hash_request_body(payload.model_dump(mode="json"))
    replay = _replay(
        session, idempotency_key, endpoint, request_hash, status.HTTP_201_CREATED
    )
    if replay is not None:
        return OrderPaymentsOut.model_validate_json(replay)

    payment, order = _load_payment_and_order(session, payment_id, current)
    if order.status not in ("PAID", "CLOSED"):
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            detail="Đơn chưa thanh toán xong; ghi nhầm thì hủy lần thanh toán thay vì hoàn tiền",
        )
    if payment.status != "SUCCEEDED":
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            detail=f"Lần thanh toán đang ở trạng thái '{payment.status}', không hoàn được",
        )
    refundable = Decimal(payment.amount) - Decimal(payment.refunded_amount)
    amount = payload.amount if payload.amount is not None else refundable
    if amount > refundable:
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            detail=f"Chỉ hoàn được tối đa {refundable:,.0f}đ cho lần thanh toán này",
        )

    session.add(
        PaymentRefund(
            payment_id=payment.id,
            order_id=order.id,
            amount=amount,
            reason=payload.reason,
            created_by_staff_id=current.id,
        )
    )
    payment.refunded_amount = Decimal(payment.refunded_amount) + amount
    if payment.refunded_amount == payment.amount:
        payment.status = "REFUNDED"
    session.flush()
    write_audit_log(
        session,
        outlet_id=current.outlet_id,
        staff_id=current.id,
        action="PAYMENT_REFUNDED",
        entity_type="order",
        entity_id=order.id,
        payload={
            "payment_id": str(payment.id),
            "method": payment.method,
            "amount": amount,
            "refunded_total": payment.refunded_amount,
            "reason": payload.reason,
            **consume_approval(session, approval),
        },
    )
    totals = payment_totals(order_payments(session, order.id))
    if totals.paid > 0 and totals.refunded >= totals.paid:
        _reverse_points(session, order, current)
    session.expire(payment, ["refunds"])
    result = _order_payments_out(session, order)
    _remember(
        session,
        idempotency_key,
        endpoint,
        request_hash,
        status.HTTP_201_CREATED,
        result.model_dump_json(),
    )
    session.commit()
    _publish_order_updated(current, order, "PAYMENT_REFUNDED")
    return result


def _reverse_points(session: Session, order: Order, current: CurrentStaff) -> None:
    reversal = reverse_order_points(session, order, current.id)
    if reversal is None:
        return
    write_audit_log(
        session,
        outlet_id=current.outlet_id,
        staff_id=current.id,
        action="POINTS_REVERSED",
        entity_type="order",
        entity_id=order.id,
        payload={
            "customer_id": str(order.customer_id),
            "redeemed_returned": reversal.redeemed_returned,
            "earned_taken": reversal.earned_taken,
        },
    )
    if reversal.shortfall:
        write_audit_log(
            session,
            outlet_id=current.outlet_id,
            staff_id=current.id,
            action="POINTS_REVERSAL_SHORTFALL",
            entity_type="order",
            entity_id=order.id,
            payload={"customer_id": str(order.customer_id), "points_not_taken": reversal.shortfall},
        )
