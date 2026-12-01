# QA-KDS-008 – Passed, 01/12/2026

File cần cập nhật: **QAQC_LAYOUT_DASHBOARD_KDS_test.xlsx**.
Sheet **Test Cases**, kiểm A47 = QA-KDS-008 rồi dán khối dưới vào **K47:V47** (12 cột). Giữ A:J.

```tsv
API queue và UI KDS cùng thứ tự RUSH > VIP > ALLERGY > NORMAL-1 > NORMAL-2; hai NORMAL giữ FIFO theo queued_at. Reload giữ thứ tự; 5 item/ticket đúng station; 8/8 checks đạt; cleanup=true; build_stable=true.	Passed	01/12/2026 09:32:22 (VN)	Nguyễn Hà Đăng Khoa	ETA-01..04 (QA đề xuất)	Node API + Playwright Chromium – CI	Chỉ baseline ưu tiên hiện có trên 4347b23; không phải kiểm thử ETA/thời gian 34/15 phút hoặc chính sách ưu tiên mới. Không có UI business write.	RUN-20261201023222204-QAKDS008; CI https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/actions/runs/46561790397; KDS008.json + 2 PNG.	GET /api/v1/kitchen/queue (station_id/status); UI /kitchen; POST order items với priority.	N/A – chưa mapping Postman	SRC-CODE-01: app 4347b23e03ba3b5e24d90034cf8bfc79649cb3dd; QA 8933f9035e9583f4931052409a4d93a29a0f46e5	Baseline RUSH>VIP>ALLERGY>NORMAL, cùng mức FIFO đã kiểm trên API/UI. RFI-LDK-08/09 cho ETA mới vẫn Open.
```

Sheet **Execution Log**: thêm dòng trống cuối rồi dán vào cột A (A:M, 13 cột).

```tsv
RUN-20261201023222204-QAKDS008	01/12/2026 09:32:22 (VN)	Staging QA3	4347b23e03ba3b5e24d90034cf8bfc79649cb3dd	Node + Playwright Chromium	QA-KDS-008	5 SENT items/1 station; API + UI order and reload	RUSH>VIP>ALLERGY>NORMAL; FIFO; no UI write; cleanup	8/8 checks=true; 2 PNG; build stable; cleanup=true	Passed	CI 46561790397; KDS008.json + 2 PNG	Nguyễn Hà Đăng Khoa	Only existing priority baseline; new per-dish ETA excluded.
```

Sau cập nhật bộ mới: **1 Passed, 44 Pending, 15 Not Executed**, tổng 60; 1/60=1,67%. Phase 2 vẫn 59/71 theo hai kết quả trước, không cộng QA-KDS-008 vào Phase 2.

## Phạm vi và evidence

- Run RUN-20261201023222204-QAKDS008; CI 46561790397, app4347b23, QA8933f90.
- 5 item cùng station: thêm NORMAL-1 rồi NORMAL-2 trước, tiếp ALLERGY/VIP/RUSH; API/UI phải đưa RUSH/VIP/ALLERGY lên đầu đúng rule.
- Hai PNG thật đã xem: thứ tự trước và sau reload đúng. Nhãn priority trong ghi chú QA giúp nhận diện fixture; run này không chứng minh UI có badge urgency mới.
- Order CLOSED, bàn AVAILABLE, không active ticket; không thay PIN seed, không deploy/merge. API setup/cleanup tạo dữ liệu QA; UI chỉ đọc sau đăng nhập.
- 35/35 evidence-policy tests đạt; script/YAML checks đạt.

## Contract cần xử lý tiếp

Layout kéo thả, dashboard ba vai trò và ETA mỗi món chưa có contract tương ứng được xác nhận trên snapshot hiện tại. Không đổi các ca Pending sang Passed chỉ từ CI này.

P2-ORD-003: script cũ dò field PIN trong body VoidItemRequest, trong khi contract hiện hành dùng POST /api/v1/auth/approve rồi header X-Approval-Token; body void vẫn chỉ reason. Cần sửa script theo action/entity/requester và kiểm tra policy APPROVAL_PIN_REQUIRED trước khi chạy. Đây là lệch script/contract, chưa là defect BE. Không thử PIN sai trên account seed/shared.
