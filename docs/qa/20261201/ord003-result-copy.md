# P2-ORD-003 – kết quả và nội dung copy

**Passed theo luồng nhân viên xin Supervisor duyệt của contract hiện hành.** Đây không phải kết luận mọi thao tác Supervisor đều bắt buộc PIN trên staging.

File: **AFG_POS_QAQC_71_Phase2_Bug_Report_update(2)(5).xlsx**. Sheet **Test Cases**: kiểm A74=P2-ORD-003 rồi dán vào **B74:V74** (21 cột). Giữ A74. Khối này sửa cả title/steps/expected lỗi thời để khớp contract, không chỉ đổi Status.

```tsv
Nhân viên void món đang nấu bằng mã duyệt PIN Supervisor	Order Control Pha 2	Critical	Critical	Security	Order QA riêng có hai món PREPARING/SENT; WAITER không có OVERRIDE; Supervisor QA mới tạo có PIN riêng; seed không đổi; SHA/role/outlet xác minh trước chạy.	1. Ghi chế độ Supervisor qua probe ID không tồn tại. 2. WAITER thiếu header; xin duyệt thiếu/sai PIN; thử mã sai hoặc sai entity/action/requester. 3. Xin mã hợp lệ bằng POST /auth/approve rồi gửi header X-Approval-Token để void. 4. Replay cùng key; đối soát order/ticket/ledger/audit; đóng đơn, dọn bàn và khóa account QA.	Hai dòng món riêng, một PREPARING và một SENT; reason cố định; password/PIN tạo trong RAM, không ghi workbook.	Luồng WAITER: thiếu mã duyệt 403, thiếu PIN 422, PIN sai 401; token sai/binding sai 403, không đổi order/history/ledger/ticket/business audit. Mã hợp lệ void đúng item và cancel đúng ticket một lần; audit actor/approver/time đủ. Supervisor trực tiếp tuân cấu hình đã quan sát, không mặc định luôn yêu cầu PIN.	11/11 checks đạt: thiếu PIN 422; sai PIN 401; thiếu/sai token và sai entity/action/requester đều 403; valid void 200 và replay 200 không ghi trùng. Món/ticket còn lại nguyên trạng. Audit void/grant/wrong-PIN mỗi loại một lần, không có secret; cleanup order/table/account đạt, build ổn định.	Passed	01/12/2026 11:11:21 (VN)	Nguyễn Hà Đăng Khoa	S2-RFI-09; SEC-02 Pha 2	Có – Node API isolated trên CI; không có UI run	Đồng bộ contract PR #125/specs 004: PIN dùng tại auth/approve, không nằm trong body void. Staging hiện DIRECT_OVERRIDE_ALLOWED cho Supervisor không header; ca này kiểm luồng nhân viên xin duyệt. Không đổi flag/PIN seed. Expiry/lockout ngoài phạm vi.	RUN-20261201041121430-P2ORD003; CI https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/actions/runs/46573898056; ORD003.json; GATE.json; SHA 4347b23e03ba3b5e24d90034cf8bfc79649cb3dd	POST /api/v1/auth/approve; POST /api/v1/orders/{order_id}/items/{item_id}/void + X-Approval-Token; PUT /api/v1/auth/pin chỉ trên account QA mới tạo.	Chưa có Postman Pha 2	SRC-OPENAPI: 4347b23e03ba3b5e24d90034cf8bfc79649cb3dd; specs/004-duyet-pin; PR #125; QA 2ea7e7bcc5ae357e86aab597144d491eb177584d	Implemented employee approval header contract. Supervisor optional PIN theo cấu hình; expiry/lockout kiểm riêng. Giữ lịch sử Skipped do script dò body-PIN cũ.
```

Sheet **Execution Log**: thêm một dòng cuối rồi dán từ A (A:M, 13 cột). Giữ log Skipped cũ.

```tsv
RUN-20261201041121430-P2ORD003	01/12/2026 11:11:21 (VN)	Staging QA3	4347b23e03ba3b5e24d90034cf8bfc79649cb3dd	Node API / GitHub Actions	P2-ORD-003	PREPARING void qua auth/approve + X-Approval-Token, binding, audit và replay	No header 403; missing PIN 422; wrong PIN 401; invalid/binding 403; valid/replay 200	403/422/401/403/403/403/403; 200/200; 11/11 checks=true	Passed	CI 46573898056; ORD003.json + GATE.json	Nguyễn Hà Đăng Khoa	Owned Supervisor locked; order CLOSED/table AVAILABLE/no active ticket. Direct Supervisor override allowed per observed config; seed PIN untouched.
```

Sau khi hai ca P2-QR-008/P2-ORD-001 đã được cập nhật, thêm kết quả này nâng **59→60/71 Passed = 84,51%** (9 Skipped, 2 Pending). QA-KDS-008 thuộc bộ 60 ca riêng, không cộng vào 71 ca Phase 2. Chưa đổi snapshot gate chung hoặc workbook tự động.

## Evidence và giới hạn

Run RUN-20261201041121430-P2ORD003, CI46573898056, app4347b23, QA2ea7e7b. 11 checks, gate, build và cả hai cleanup đều đạt. Kiểm API, không tạo screenshot giả.

- Thiếu header 403; thiếu PIN 422; PIN sai 401; token sai hoặc sai entity/action/requester 403. Snapshot order/history/payment/ticket và business audit không đổi. Security audit về PIN sai được phép ghi.
- Mã đúng void đúng item PREPARING, cancel đúng ticket cũ; toàn bộ item và ticket còn lại giữ nguyên, không thêm dòng trùng. Actor là nhân viên xin duyệt; approved_by là Supervisor QA; audit đủ thời điểm và đúng một lần.
- Replay cùng Idempotency-Key trả kết quả cũ, không tạo audit/ghi nghiệp vụ thêm. Cả grant/staff/business audit không lộ PIN/password/token.
- Cleanup: order CLOSED, table AVAILABLE, không active ticket; Supervisor do run tạo đã locked. Không đổi account/PIN seed hoặc cấu hình server.
- Supervisor no-header mode=**DIRECT_OVERRIDE_ALLOWED**, kiểm bằng UUID không tồn tại; không void item thật để dò cấu hình. Việc này đúng thiết kế tùy chọn ở snapshot đã kiểm.
- Expiry, lockout, bắt buộc PIN toàn hệ thống và UI approval là phạm vi khác; không suy Pass từ case này.
- 45/45 evidence-policy tests đạt; syntax/YAML/whitespace checks đạt.
