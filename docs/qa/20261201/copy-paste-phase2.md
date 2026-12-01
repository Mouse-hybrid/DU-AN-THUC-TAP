# Nội dung cập nhật Phase 2 ngày 01/12/2026

File: **AFG_POS_QAQC_71_Phase2_Bug_Report_update(2)(5).xlsx**. Chỉ cập nhật hai TC dưới đây. Bản workbook nguồn đang có 57 Passed, 12 Skipped, 2 Pending. Sau hai cập nhật: **59/71 Passed (83,10%), 10 Skipped, 2 Pending**. Đây là tổng hợp lịch sử cộng hai run mới, không phải chạy lại cả 71 ca trên 4347b23.

Sheet **Test Cases**. Dán từng khối vào ô đầu của vùng được ghi, không chèn/xóa cột. Mỗi khối có đúng 13 cột J→V. Giữ A→I.

## J48:V48

```tsv
Public /order và UI chỉ trả món của token bàn; không lộ order/ghi chú bàn khác, kể cả khác outlet; staff cross-outlet bị từ chối.	QA3 Q3-1/Q3-2 và QA2 Q2-1 đều đúng món riêng qua API/UI; 6 probe foreign order_id không lộ dữ liệu; staff cross-outlet 404. Có 3 PNG. Cleanup=true; build_stable=true.	Passed	01/12/2026 09:06:11 (VN)	Nguyễn Hà Đăng Khoa	BR-QR-004; outlet isolation	Có – Node API + Playwright anonymous Chromium	Đã gỡ blocker station QA2 bằng fixture món/category thuộc run, lưu inactive sau cleanup. Route order-ID không thuộc contract; không dùng nó làm điều kiện Passed.	RUN-20261201020611365-P2QR008; CI 46558440999; validation 46558842958; SHA 4347b23e03ba3b5e24d90034cf8bfc79649cb3dd; QR.json và 3 PNG trong artifact.	GET /api/v1/public/qr/{token}/order; GET /api/v1/orders/{order_id} cross-outlet; 3 anonymous QR UI contexts.	Chưa có Postman Pha 2	SRC-BRD; SRC-BOARD; SRC-CATALOG; OpenAPI 4347b23; PR #126	Contract token-scoped hiện hành đã thực thi; 3 bàn/2 outlet, không yêu cầu public order-ID lookup.
```

## J72:V72

```tsv
Stale expected_version trả 409 kèm detail.current_version; không ghi đè order/history/ledger/audit/ticket. Replay cùng key trả kết quả cũ.	Hai client: version 1→2→3. Cả 7 API stale trả 409/current_version=2; snapshot không đổi. Replay cùng key 201; fresh PATCH 200; stale PATCH tiếp theo 409. Không có payment/ticket trước cleanup; cleanup=true; build_stable=true.	Passed	01/12/2026 09:06:22 (VN)	Nguyễn Hà Đăng Khoa	S2-RFI-02; BE 22/10 Pha 2	Có – Node API isolated; UI không nằm trong run	Contract đã có trên PR #127. Run này kiểm đủ 7 version guards và replay; P2-ORD-002 giữ evidence riêng.	RUN-20261201020622919-P2ORD001; CI 46558440999; validation 46558842958; SHA 4347b23e03ba3b5e24d90034cf8bfc79649cb3dd; ORD.json.	expected_version query: POST items; PATCH/DELETE item; POST send-to-kitchen, void, refire, split.	Chưa có Postman Pha 2	SRC-BRD; SRC-BOARD; SRC-CATALOG; OpenAPI 4347b23; PR #127	Implemented on 4347b23: optional expected_version, mismatch 409/detail.current_version, idempotent replay checked before version guard.
```

## Execution Log

Dán hai dòng dưới vào cột A của **hai dòng trống cuối sheet Execution Log** (A→M, 13 cột). Giữ lịch sử run cũ.

```tsv
RUN-20261201020611365-P2QR008	01/12/2026 09:06:11 (VN)	Staging QA2/QA3	4347b23e03ba3b5e24d90034cf8bfc79649cb3dd	Node + Playwright Chromium	P2-QR-008	3-table token-scoped isolation + cross-outlet staff denial	Public own reads 200; staff foreign 404; no foreign data	Own reads 200; foreign staff 404; all 5 checks true	Passed	CI 46558440999 / validation 46558842958; QR.json + 3 PNG	Nguyễn Hà Đăng Khoa	Cleanup/build stable=true; QA2 owned menu/category archived inactive.
RUN-20261201020622919-P2ORD001	01/12/2026 09:06:22 (VN)	Staging QA3	4347b23e03ba3b5e24d90034cf8bfc79649cb3dd	Node API	P2-ORD-001	Two-client expected_version + 7 stale endpoints + same-key replay	Stale 409/current_version; replay original 201; snapshots stable	7/7 stale 409/version 2; replay 201; fresh PATCH 200; stale PATCH 409	Passed	CI 46558440999 / validation 46558842958; ORD.json	Nguyễn Hà Đăng Khoa	Version 1→2→3; no pre-cleanup payment/ticket; cleanup/build stable=true.
```

Không đổi kết quả SIT/UAT lịch sử sang SHA mới. Phase 1 và UX/UI không được chạy lại trong lượt này. Snapshot ba gate chung chưa được thay bằng workbook đã sửa; workflow targeted có report riêng.
