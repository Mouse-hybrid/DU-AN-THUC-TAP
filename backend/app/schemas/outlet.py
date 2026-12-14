"""Cài đặt vận hành của cửa hàng."""

from __future__ import annotations

from decimal import Decimal
from typing import Literal

from pydantic import BaseModel, Field

QrSendMode = Literal["DIRECT", "CONFIRM"]


class OutletSettingsOut(BaseModel):
    """`qr_send_mode`: DIRECT = món khách gọi qua QR vào bếp ngay; CONFIRM = chờ phục vụ xác
    nhận rồi mới gửi bếp. `vat_rate`, `service_charge_rate`: % (0 = tắt). `prices_include_vat`:
    giá thực đơn đã gồm VAT. Đổi thuế/phí chỉ áp cho đơn chưa yêu cầu thanh toán."""

    name: str = ""
    address: str | None = None
    qr_send_mode: QrSendMode
    vat_rate: Decimal = Decimal("0")
    prices_include_vat: bool = False
    service_charge_rate: Decimal = Decimal("0")
    bank_bin: str | None = None
    bank_account_no: str | None = None
    bank_account_name: str | None = None


class OutletSettingsUpdate(BaseModel):
    """Gửi trường nào đổi trường đó. Trần 20% và 30% chỉ để chặn gõ nhầm, không phải con số
    nghiệp vụ (specs/003-vat-hoa-don data-model)."""

    # Tên in trên hóa đơn, màn hình; không được để trống. Địa chỉ: gửi chuỗi rỗng để xóa.
    name: str | None = Field(default=None, max_length=255)
    address: str | None = Field(default=None, max_length=500)
    qr_send_mode: QrSendMode | None = None
    vat_rate: Decimal | None = Field(default=None, ge=0, le=20, decimal_places=2)
    prices_include_vat: bool | None = None
    service_charge_rate: Decimal | None = Field(default=None, ge=0, le=30, decimal_places=2)
    # Tài khoản chuyển khoản VietQR. Gửi chuỗi rỗng để xóa.
    bank_bin: str | None = Field(default=None, pattern=r"^(\d{6})?$")
    bank_account_no: str | None = Field(default=None, pattern=r"^[0-9A-Za-z]{0,19}$")
    bank_account_name: str | None = Field(default=None, max_length=50)
