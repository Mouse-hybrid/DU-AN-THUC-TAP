from decimal import Decimal

from app.core.vietqr import _crc16, build_payload


def test_crc16_ccitt_false_check_value():
    assert _crc16("123456789") == "29B1"  # giá trị kiểm tra chuẩn của CRC-16/CCITT-FALSE


def test_payload_fields_and_crc():
    payload = build_payload("970436", "0123456789", Decimal("178200.00"), "NOVA B24 C1CA - bàn")
    assert payload.startswith("000201010212")
    assert "0010A000000727" in payload and "0208QRIBFTTA" in payload
    assert "5303704" in payload and "5406178200" in payload and "5802VN" in payload
    assert "0817NOVA B24 C1CA  bn" in payload  # bỏ ký tự có dấu/đặc biệt
    assert payload[-8:-4] == "6304" and payload[-4:] == _crc16(payload[:-4])
