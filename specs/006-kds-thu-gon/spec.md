# Feature Specification: KDS bản thu gọn — ưu tiên món, thu hồi món, điều phối theo bàn

- **Feature Branch**: `feat/kds-thu-gon`
- **Created**: 2026-11-30
- **Status**: Draft
- **Hạng mục backlog**: R7 (Pha 3, P1), bản thu gọn vì còn 4 ngày tới hết Pha 3.
- **Nguồn**: BRD KDS Priority Handling, Item Re-fire / Recall (BR-KDS-EXC-006), Expeditor Control; backlog R7.

## Phạm vi

| Làm | Không làm ở bản này (lý do) |
|---|---|
| Mức ưu tiên món, món làm lại tự thành `RUSH`, hàng đợi xếp theo ưu tiên | Bước "nhận món" `ACCEPTED` (PO chưa chốt có bắt buộc không) |
| Thu hồi món đã báo xong về lại bếp | Trạng thái trạm `ONLINE/OFFLINE/HOLD` |
| `GET /kitchen/expeditor` gom món đang làm theo bàn | Báo món trễ CRITICAL lên quản lý (BR-KDS-SLA-010) |

## User Scenarios & Testing

### User Story 1 - Món ưu tiên lên đầu hàng đợi bếp (Priority: P1)

Khách VIP gọi món, hoặc món làm lại sau khi khách phàn nàn. Màn bếp đưa các món này lên trước món thường, kể cả khi vào sau.

**Acceptance Scenarios**:

1. **Given** waiter thêm món với `priority: "VIP"`, **When** bếp xem hàng đợi, **Then** món đó đứng trước các món `NORMAL` đang chờ, dòng có `priority`.
2. **Given** món đã phục vụ bị làm lại (`refire`), **When** bếp xem hàng đợi, **Then** món đó là `RUSH`, đứng đầu.
3. **Given** món chưa phục vụ, **When** `PATCH /orders/{id}/items/{item_id}/priority` đổi mức, **Then** lưu, audit trước/sau. Món đã phục vụ hoặc đã hủy thì 409.
4. **Given** không gửi `priority`, **Then** món là `NORMAL`, thứ tự như hiện nay (cũ nhất trước).

### User Story 2 - Thu hồi món báo xong nhầm (Priority: P1)

Bếp bấm "xong" nhầm món chưa làm xong. Bếp thu hồi để món quay lại trạng thái đang nấu, màn phục vụ không còn báo món sẵn sàng.

**Acceptance Scenarios**:

1. **Given** món `READY` chưa ai lấy, **When** `POST /orders/{id}/items/{item_id}/recall` có lý do, **Then** món về `PREPARING`, phiếu bếp về `IN_PROGRESS` (giữ thời điểm bắt đầu nấu để SLA tính tiếp), audit `ORDER_ITEM_RECALLED`, phát sự kiện realtime.
2. **Given** món không ở `READY` (đã lấy, đã phục vụ, đang nấu), **When** thu hồi, **Then** 409.

### User Story 3 - Màn điều phối gom theo bàn (Priority: P2)

Người điều phối (expeditor) xem mỗi bàn còn bao nhiêu món đang làm, bao nhiêu món đã xong, để gọi phục vụ mang ra cùng lúc.

**Acceptance Scenarios**:

1. **Given** bàn có 3 món đang làm, 1 món đã xong, **When** `GET /kitchen/expeditor`, **Then** bàn đó có `ready_count: 1`, `total: 4`, `state: "PARTIAL_READY"`, danh sách món kèm trạng thái và ưu tiên.
2. **Given** mọi món của bàn đã xong, **Then** `state: "ALL_READY"`. Chưa món nào xong thì `IN_PROGRESS`.
3. Bàn có món ưu tiên cao hơn đứng trước; cùng mức thì bàn chờ lâu hơn đứng trước.

## Requirements

- **FR-001**: `order_item.priority` ∈ `NORMAL | VIP | ALLERGY | RUSH`, mặc định `NORMAL`.
- **FR-002**: Thứ tự ưu tiên: `RUSH` > `VIP` > `ALLERGY` > `NORMAL`. [NEEDS CLARIFICATION: PO xác nhận `ALLERGY` có cần làm trước `VIP` không; hiện coi `ALLERGY` là cờ cần chú ý, không phải gấp.]
- **FR-003**: Thêm món (nhân viên và QR) nhận `priority` không bắt buộc; khách QR không đặt được `RUSH`, `VIP`.
- **FR-004**: `refire` đặt món thành `RUSH`.
- **FR-005**: `GET /kitchen/queue` xếp theo ưu tiên rồi theo thời gian vào hàng; mỗi dòng có `priority`.
- **FR-006**: `PATCH .../priority` (quyền `ORDER_WRITE`, Idempotency-Key), audit `ORDER_ITEM_PRIORITY_CHANGED`.
- **FR-007**: `POST .../recall` (quyền `KITCHEN_ACTION`, Idempotency-Key, `reason` bắt buộc), audit `ORDER_ITEM_RECALLED`.
- **FR-008**: `GET /kitchen/expeditor` (quyền `VIEW_KDS` hoặc `SERVE_FOOD`), gom món `SENT/ACCEPTED/PREPARING/READY` theo phiên bàn.

## Success Criteria

- **SC-001**: Không dùng `priority` thì toàn bộ test hiện có đạt, thứ tự hàng đợi như cũ.
