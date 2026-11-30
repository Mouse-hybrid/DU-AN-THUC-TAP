"""Dữ liệu in hóa đơn của một đơn (specs/003-vat-hoa-don US3). Dùng chung cho
`GET /orders/{id}/invoice` và dữ liệu gửi nhà cung cấp hóa đơn điện tử."""

from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.loyalty import price_order
from app.core.payments import COLLECTED_STATUSES, order_payments
from app.core.pii import mask_phone
from app.db.models import Customer, EInvoice, MenuItem, Order, Outlet
from app.schemas.einvoice import (
    InvoiceItemOut,
    InvoiceOut,
    InvoiceOutletOut,
    InvoicePaymentOut,
    InvoiceVatRequestOut,
)
from app.schemas.orders import PricingRatesOut

_PAID_STATUSES = ("PAID", "CLOSED")


def build_invoice(session: Session, order: Order) -> InvoiceOut:
    table = order.table_session.table
    outlet = session.get(Outlet, table.outlet_id)
    live = sorted(
        (item for item in order.items if item.status != "VOIDED"), key=lambda i: i.created_at
    )
    names = dict(
        session.execute(
            select(MenuItem.id, MenuItem.name).where(
                MenuItem.id.in_({item.menu_item_id for item in live})
            )
        ).all()
    )
    items = [
        InvoiceItemOut(
            name=names.get(item.menu_item_id, ""),
            quantity=item.quantity,
            unit_price=item.unit_price,
            modifiers=[m.option_name for m in item.modifiers],
            line_total=item.unit_price * item.quantity,
        )
        for item in live
    ]
    pricing = price_order(session, order)
    payments = [
        InvoicePaymentOut(
            method=p.method,
            amount=p.amount,
            refunded_amount=p.refunded_amount,
            paid_at=p.provider_paid_at or p.created_at,
            provider_txn_no=p.provider_txn_no,
        )
        for p in order_payments(session, order.id)
        if p.status in COLLECTED_STATUSES
    ]
    customer = session.get(Customer, order.customer_id) if order.customer_id else None
    e_invoice = session.scalar(select(EInvoice).where(EInvoice.order_id == order.id))
    paid = order.status in _PAID_STATUSES
    return InvoiceOut(
        is_preview=not paid,
        outlet=InvoiceOutletOut(name=outlet.name, address=outlet.address),
        order_id=order.id,
        table_code=table.code,
        created_at=order.created_at,
        paid_at=(order.paid_at or order.updated_at) if paid else None,
        items=items,
        subtotal=pricing.subtotal,
        discount_total=pricing.discount,
        discount_label=pricing.active.reward_name if pricing.active and pricing.discount else None,
        service_charge=pricing.service_charge,
        tax_total=pricing.tax_total,
        total=pricing.total,
        pricing_rates=PricingRatesOut.from_rates(pricing.rates),
        payments=payments,
        customer_phone_masked=mask_phone(customer.phone) if customer else None,
        vat_request=(
            InvoiceVatRequestOut(
                buyer_tax_code=e_invoice.buyer_tax_code,
                buyer_name=e_invoice.buyer_name,
                e_invoice_status=e_invoice.status,
            )
            if e_invoice
            else None
        ),
    )
