"""Mã VietQR chuyển khoản (chuẩn EMVCo của NAPAS) để khách quét bằng app ngân hàng.

Chỉ tạo chuỗi nội dung mã; FE vẽ thành QR. Không gọi dịch vụ ngoài, không xác nhận tiền về:
thu ngân xem app ngân hàng rồi ghi nhận khoản thu BANK_TRANSFER.
"""

from __future__ import annotations

import re
from decimal import Decimal


def _tlv(tag: str, value: str) -> str:
    return f"{tag}{len(value):02d}{value}"


def _crc16(data: str) -> str:
    crc = 0xFFFF
    for byte in data.encode("ascii"):
        crc ^= byte << 8
        for _ in range(8):
            crc = ((crc << 1) ^ 0x1021) if crc & 0x8000 else crc << 1
            crc &= 0xFFFF
    return f"{crc:04X}"


def build_payload(bank_bin: str, account_no: str, amount: Decimal, purpose: str) -> str:
    """`purpose` chỉ giữ chữ không dấu, số và khoảng trắng, tối đa 25 ký tự (app ngân hàng
    cắt hoặc từ chối nội dung dài/ có dấu)."""
    purpose = re.sub(r"[^A-Za-z0-9 ]", "", purpose)[:25].strip()
    beneficiary = _tlv("00", bank_bin) + _tlv("01", account_no)
    merchant = _tlv("00", "A000000727") + _tlv("01", beneficiary) + _tlv("02", "QRIBFTTA")
    body = (
        _tlv("00", "01")
        + _tlv("01", "12")
        + _tlv("38", merchant)
        + _tlv("53", "704")
        + _tlv("54", str(int(amount)))
        + _tlv("58", "VN")
        + (_tlv("62", _tlv("08", purpose)) if purpose else "")
        + "6304"
    )
    return body + _crc16(body)
