from __future__ import annotations

import uuid
from datetime import datetime
from decimal import Decimal
from typing import Literal

from pydantic import BaseModel

DashboardView = Literal["waiter", "kitchen", "cashier"]


class ReadyItemOut(BaseModel):
    """Một dòng món READY chờ mang ra. `ready_since` = `done_at` của phiếu bếp mới nhất của dòng
    món (null nếu không có); `waited_minutes` làm tròn xuống, tính lúc gọi API."""

    table_id: uuid.UUID
    table_code: str
    order_id: uuid.UUID
    order_item_id: uuid.UUID
    menu_item_name: str
    image_url: str | None
    quantity: int
    ready_since: datetime | None
    waited_minutes: int | None


class BillingTableOut(BaseModel):
    """Bàn BILLING. `billing_since` = lần ghi audit ORDER_BILLING_REQUESTED mới nhất của đơn
    BILLING sớm nhất trên bàn, không có thì `updated_at` của đơn; null nếu bàn không có đơn
    BILLING. `guest_count` null nếu bàn không có phiên đang mở."""

    table_id: uuid.UUID
    table_code: str
    guest_count: int | None
    billing_since: datetime | None
    waited_minutes: int | None


class QrPendingItemOut(BaseModel):
    """Món khách tự gọi qua QR (source QR, CREATED) đang chờ phục vụ xác nhận gửi bếp."""

    table_id: uuid.UUID
    table_code: str
    order_item_id: uuid.UUID
    menu_item_name: str
    image_url: str | None
    quantity: int
    ordered_at: datetime | None
    waited_minutes: int | None


class CleaningTableOut(BaseModel):
    """Bàn CLEANING chờ dọn; `since` = lúc phiên gần nhất của bàn đóng."""

    table_id: uuid.UUID
    table_code: str
    since: datetime | None
    waited_minutes: int | None


class WaiterDashboardOut(BaseModel):
    """Số tức thời. `ready_items` đếm DÒNG món READY của các phiên đang mở (không cộng quantity,
    khác `ready_items` ở GET /tables vốn cộng quantity). `ready_list` đúng các dòng đó, chờ lâu
    nhất trước, tối đa 30. `qr_pending_list`: món QR chờ xác nhận, chờ lâu nhất trước.
    `cleaning_list`: bàn chờ dọn, chờ lâu nhất trước."""

    tables_serving: int
    # Trong số tables_serving: bàn OCCUPIED chưa gọi món nào (trừ món hủy), cùng cách GET /tables
    # tô màu "Đã mở, chưa gọi món" (status OCCUPIED và ordered_items = 0).
    tables_seated: int
    ready_items: int
    billing_tables: int
    qr_pending_items: int
    cleaning_tables: int
    ready_list: list[ReadyItemOut]
    ready_list_truncated: bool
    billing_list: list[BillingTableOut]
    qr_pending_list: list[QrPendingItemOut]
    cleaning_list: list[CleaningTableOut]


class TicketCount(BaseModel):
    """Số phiếu bếp và tổng số phần (OrderItem.quantity) của các phiếu đó."""

    tickets: int
    quantity: int


class StationLoadOut(BaseModel):
    """Tải một trạm bếp đang hoạt động; `late` là phần của `in_progress` đã quá ngưỡng trễ."""

    station_id: uuid.UUID
    station_name: str
    queued: TicketCount
    in_progress: TicketCount
    late: TicketCount


class LateTicketOut(BaseModel):
    """Phiếu IN_PROGRESS đang trễ; `late_minutes` = phút đã nấu trừ ngưỡng trễ."""

    queue_id: uuid.UUID
    table_code: str
    menu_item_name: str
    image_url: str | None
    quantity: int
    station_name: str
    started_at: datetime | None
    late_minutes: int


class QueuedDishOut(BaseModel):
    """Món đang chờ (QUEUED + IN_PROGRESS) gom theo menu_item, chỉ món có từ 2 phiếu trở lên
    (nên nấu gom), nhiều phần nhất trước, tối đa 6."""

    menu_item_id: uuid.UUID
    menu_item_name: str
    image_url: str | None
    tickets: int
    quantity: int
    table_codes: list[str]


class StartNowTicketOut(BaseModel):
    """Phiếu QUEUED đã tới giờ nên bắt đầu (suggested_start_at của GET /kitchen/queue <= lúc gọi)
    mà bếp chưa bấm nấu. `overdue_minutes` = phút đã quá giờ nên bắt đầu."""

    queue_id: uuid.UUID
    table_code: str
    menu_item_name: str
    image_url: str | None
    quantity: int
    station_name: str
    priority: str
    overdue_minutes: int


class KitchenDashboardOut(BaseModel):
    """Theo phiếu bếp (KitchenQueue). `workload` = queued + in_progress. `late_in_progress` =
    đang nấu quá ngưỡng DELAYED (đúng tập `GET /kitchen/queue?delayed_only=true`). `done_today`
    tính từ 00:00 giờ VN; `late_done_today` = trong đó nấu lâu >= `late_after_minutes`.
    `start_now` / `start_now_list`: phiếu chờ đã tới giờ nên bắt đầu, theo đúng thứ tự KDS.
    `by_station` chỉ gồm trạm đang hoạt động."""

    queued: TicketCount
    in_progress: TicketCount
    workload: TicketCount
    late_in_progress: TicketCount
    start_now: TicketCount
    done_today: TicketCount
    late_done_today: TicketCount
    late_after_minutes: int
    by_station: list[StationLoadOut]
    start_now_list: list[StartNowTicketOut]
    late_list: list[LateTicketOut]
    top_queued_dishes: list[QueuedDishOut]


class MoneyBucket(BaseModel):
    """Số đơn đang mở và số tiền của nhóm (mỗi đơn chỉ vào đúng một nhóm)."""

    orders: int
    amount: Decimal


class BillingOrderOut(BaseModel):
    """Một đơn BILLING trong hàng chờ thanh toán. `remaining` = tổng − đã thu; `pending` = tiền
    đang giữ chỗ bởi link VNPay còn hạn. `billing_since` = lần audit ORDER_BILLING_REQUESTED mới
    nhất (không có thì `updated_at`). Không có tên/SĐT khách."""

    order_id: uuid.UUID
    table_id: uuid.UUID
    table_code: str
    guest_count: int | None
    total: Decimal
    paid: Decimal
    pending: Decimal
    remaining: Decimal
    billing_since: datetime | None
    waited_minutes: int | None


class ServingSummaryOut(BaseModel):
    """Đơn đang mở chưa yêu cầu thanh toán (NEW/SENT/SERVED, tổng > 0): số bàn và tạm tính."""

    tables: int
    estimated_total: Decimal


class VnpayPendingOut(BaseModel):
    """Link VNPay đang chờ khách quét (PENDING, chưa hết hạn)."""

    payment_id: uuid.UUID
    table_id: uuid.UUID
    table_code: str
    amount: Decimal
    expires_at: datetime | None
    minutes_left: int | None


class FailedPaymentOut(BaseModel):
    """Lần thanh toán FAILED/EXPIRED/UNKNOWN trong 60 phút gần nhất của đơn còn mở (cần thu lại)."""

    payment_id: uuid.UUID
    table_id: uuid.UUID
    table_code: str
    method: str
    status: str
    amount: Decimal
    at: datetime | None


class RefundTodayOut(BaseModel):
    """Một lần hoàn tiền hôm nay. Không kèm lý do: lý do là chữ tự do, có thể có thông tin khách."""

    refund_id: uuid.UUID
    table_code: str
    method: str
    amount: Decimal
    at: datetime | None


class MethodTotalOut(BaseModel):
    method: str
    amount: Decimal
    count: int


class CashierDashboardOut(BaseModel):
    """Đơn đang mở (NEW/SENT/SERVED/BILLING) có tổng > 0 và còn phải thu > 0, xếp theo thứ tự:
    `pending` (còn link VNPay chờ, amount = số tiền đang giữ chỗ), `partially_paid` (đã thu một
    phần, amount = còn phải thu), `unpaid` (chưa thu gì). `outstanding_total` = tổng còn phải
    thu của mọi đơn đó. Các số `*_today` tính từ 00:00 giờ VN; chỉ lần thanh toán đã thu
    (SUCCEEDED/REFUNDED) mới vào `collected_today`.

    Việc của thu ngân: `billing_queue` (đơn BILLING còn phải thu, chờ lâu nhất trước),
    `vnpay_pending`, `failed_recent`, `refunds_today`; đối soát: `collected_by_method` (tổng
    bằng `collected_today`) và `cash_expected` = tiền mặt đã thu − tiền mặt đã hoàn hôm nay.
    shortcut: đối soát theo ngày, chưa có ca làm việc/tiền đầu ca; thêm khi có chức năng ca."""

    unpaid: MoneyBucket
    partially_paid: MoneyBucket
    pending: MoneyBucket
    outstanding_total: Decimal
    collected_today: Decimal
    refunded_today: Decimal
    net_collected_today: Decimal
    cash_expected: Decimal
    serving: ServingSummaryOut
    # Tổng của cả hàng chờ (trước khi cắt billing_queue còn 50): số đơn và tổng còn phải thu.
    billing_waiting: MoneyBucket
    billing_queue: list[BillingOrderOut]
    vnpay_pending: list[VnpayPendingOut]
    failed_recent: list[FailedPaymentOut]
    refunds_today: list[RefundTodayOut]
    collected_by_method: list[MethodTotalOut]


class DashboardOut(BaseModel):
    """Chỉ khối của `view` được điền, các khối khác là null. `day_start` = 00:00 hôm nay giờ
    Việt Nam (UTC+7), dạng UTC."""

    view: DashboardView
    generated_at: datetime
    day_start: datetime
    waiter: WaiterDashboardOut | None = None
    kitchen: KitchenDashboardOut | None = None
    cashier: CashierDashboardOut | None = None
