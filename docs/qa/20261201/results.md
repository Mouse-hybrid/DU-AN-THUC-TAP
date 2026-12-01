# Kết quả QAQC ngày 01/12/2026

| TC | Kết quả thực tế | Phạm vi |
|---|---|---|
| P2-QR-008 | Passed | 3 bàn QA3 A/B, QA2 C; token-scoped API và anonymous UI; 6 foreign-ID probes; staff cross-outlet 404; 3 PNG |
| P2-ORD-001 | Passed | 7 stale-version guards 409/current_version; replay; fresh update; order/history/audit/ledger/tickets |

Application SHA: `4347b23e03ba3b5e24d90034cf8bfc79649cb3dd`.
Business QA SHA: `d45eeeb9603b933525bcd5fb453deec48e0777f5`.
Validator QA SHA: `c994d77981f63792373e552e9289ce6c8dcc0741`.
Business CI: [46558440999](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/actions/runs/46558440999).
Evidence validation CI: [46558842958](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/actions/runs/46558842958).

Cả hai run cleanup=true và build_stable=true. Gate kiểm JSON + 3 ảnh đạt, errors=[].
Đã xem cả ba ảnh: đúng mã bàn và một món/ghi chú riêng của run. API setup/cleanup tạo dữ liệu QA; đây không phải kiểm thử thao tác khách submit bằng UI ở lượt này.
QA2 menu/category được archive inactive, không xóa dữ liệu audit.
Hai ca nâng tổng workbook từ 57 lên 59/71 (83,10%) sau khi dán cập nhật; còn 10 Skipped + 2 Pending.
Giữ kết quả lịch sử của các ca khác, không gán lại SHA.

## Pipeline
Lượt nghiệp vụ đầu đạt cả hai ca nhưng bước kiểm evidence trên host Failed do thiếu Node.
Bản sửa chạy validator trong image Playwright cố định. CI 46558842958 chỉ tải và kiểm lại artifact của CI 46558440999, không lặp lại fixture writes.
Bước execution được bỏ qua có chủ đích trong lượt recovery; không dùng bước skipped làm kết quả Pass.
Validator giữ nguyên run ID và SHA producer, đồng thời ghi run/SHA validator riêng.
28/28 policy tests (SIT, Phase2/UX, targeted) đạt; YAML/syntax/whitespace checks đạt.
Không deploy/merge, không thay PIN và không chỉnh workbook.

## Evidence
[QR report](evidence/QR.json), [ORD report](evidence/ORD.json), [gate](evidence/P2_TARGETED_GATE.json).
[PNG fingerprints](evidence/screenshots.sha256).
Ảnh gốc trong artifact `p2-targeted-46558440999-attempt-1`; bản recovery có cùng ảnh và thêm gate/summary.
Hướng dẫn dán đúng cột: [copy-paste-phase2.md](copy-paste-phase2.md).

## Việc tiếp theo
[Đề xuất tiêu chí mới](new-scope-acceptance.md): layout kéo thả, dashboard ba vai trò, KDS thời gian từng món.
Các ID LAYOUT/DASH/ETA là tiêu chí mới, chưa cộng vào 71 ca Phase 2.
Cần BE/FE/PO chốt quyền layout, định nghĩa chỉ số dashboard, thời điểm bắt đầu tính ETA và quy tắc ưu tiên trước khi khóa expected result.
Bổ sung SIT/UAT cho tính năng mới khi có build ổn định. Bản mô tả hệ thống phải phản ánh đúng các tính năng đã triển khai.
