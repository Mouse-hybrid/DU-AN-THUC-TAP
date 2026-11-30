"""Hóa đơn và hóa đơn điện tử (specs/003-vat-hoa-don US3, US4, contracts/vat-hoa-don.md)."""

from __future__ import annotations

import re
import uuid
from datetime import datetime
from decimal import Decimal

from pydantic import BaseModel, Field, field_validator

from app.schemas.orders import PricingRatesOut

# research R-7: 10 số, hoặc 10 số + "-" + 3 số cho đơn vị phụ thuộc.
TAX_CODE_PATTERN = re.compile(r"^\d{10}(-\d{3})?$")
EMAIL_PATTERN = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


class InvoiceOutletOut(BaseModel):
    name: str
    address: str | None = None


class InvoiceItemOut(BaseModel):
    name: str
    quantity: int
    unit_price: Decimal
    modifiers: list[str] = []
    line_total: Decimal


class InvoicePaymentOut(BaseModel):
    method: str
    amount: Decimal
    refunded_amount: Decimal = Decimal("0")
    paid_at: datetime | None = None
    provider_txn_no: str | None = None


class InvoiceVatRequestOut(BaseModel):
    buyer_tax_code: str
    buyer_name: str
    e_invoice_status: str


class InvoiceOut(BaseModel):
    """`is_preview` = đơn chưa PAID, FE in chữ "Tạm tính". Không có email người mua."""

    is_preview: bool
    outlet: InvoiceOutletOut
    order_id: uuid.UUID
    table_code: str
    created_at: datetime
    paid_at: datetime | None = None
    items: list[InvoiceItemOut]
    subtotal: Decimal
    discount_total: Decimal = Decimal("0")
    discount_label: str | None = None
    service_charge: Decimal = Decimal("0")
    tax_total: Decimal = Decimal("0")
    total: Decimal
    pricing_rates: PricingRatesOut
    payments: list[InvoicePaymentOut] = []
    customer_phone_masked: str | None = None
    vat_request: InvoiceVatRequestOut | None = None


class VatRequestIn(BaseModel):
    buyer_tax_code: str = Field(min_length=10, max_length=14)
    buyer_name: str = Field(min_length=1, max_length=255)
    buyer_address: str = Field(min_length=1, max_length=1000)
    buyer_email: str = Field(min_length=3, max_length=255)

    @field_validator("buyer_tax_code")
    @classmethod
    def _tax_code(cls, value: str) -> str:
        value = value.strip()
        if not TAX_CODE_PATTERN.match(value):
            raise ValueError("Mã số thuế phải gồm 10 số, hoặc 10 số kèm '-' và 3 số")
        return value

    @field_validator("buyer_email")
    @classmethod
    def _email(cls, value: str) -> str:
        value = value.strip()
        if not EMAIL_PATTERN.match(value):
            raise ValueError("Email nhận hóa đơn không đúng định dạng")
        return value

    @field_validator("buyer_name", "buyer_address")
    @classmethod
    def _not_blank(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("Không được để trống")
        return value


class EInvoiceOut(BaseModel):
    status: str
    attempts: int
    next_attempt_at: datetime | None = None
    last_error: str | None = None
    provider_invoice_no: str | None = None
    provider_lookup_code: str | None = None
    issued_at: datetime | None = None
    buyer_tax_code: str
    buyer_name: str
    buyer_address: str
    buyer_email: str

    model_config = {"from_attributes": True}


class EInvoiceRetryIn(BaseModel):
    reason: str = Field(min_length=1, max_length=500)

    @field_validator("reason")
    @classmethod
    def _not_blank(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("Cần ghi lý do gửi lại")
        return value
