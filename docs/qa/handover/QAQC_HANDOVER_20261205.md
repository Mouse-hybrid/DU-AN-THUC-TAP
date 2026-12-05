# Bàn giao QAQC — Nguyễn Hà Đăng Khoa — 05/12/2026

Hồ sơ 12 tuần thực tập; chuẩn bị mốc hoàn tất trước **08/12**. Chốt rà soát lúc **05/12/2026 10:11:49 +07:00**. Chỉ đọc GitHub, artifact đã có và public `/version`; không chạy test nghiệp vụ/tải mới, đổi PIN/cấu hình, sửa workbook, xóa nhánh/evidence, merge hoặc deploy. Nhánh tài liệu tách từ ONLY_TESTING. Danh mục nhánh/PR dưới đây là snapshot trước khi tạo nhánh và Draft PR bàn giao. Nhánh/PR mới của tài liệu này không được cộng vào các số28/175/6.

## 1. Trạng thái hiện hành đã xác minh

| Thành phần | Kết quả |
|---|---|
| Phạm vi GitHub | Đủ **28 nhánh**, **175 PR** qua hai trang100+75; **6 PR đang mở**. Đã đối chiếu HEAD/ancestry, PR liên quan, review submissions và Actions đúng SHA. |
| main | `b51b1af234e8e65f7180d8f61accc0d4034fa8e2` — merge PR175 ngày04/12 23:50 giờ Việt Nam. |
| ONLY_TESTING | `6a4c9055f04b254c6d1c85012d6a6a53bb5a88e7` — PR117, **131 và132 đều đã merge ngày04/12**, không còn chờ Draft. |
| Staging | HTTPS `/version` HTTP200 lúc **05/12 09:57:04 VN**, IP HTTP200 lúc09:57:12; cùng full SHA main trên, `environment=staging`, `built_at=2026-12-04T17:10:58Z`. Mốc71db1e6/788f686 chỉ còn là lịch sử. |
| Backend CI/deploy | [47380508389](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/actions/runs/47380508389): test, frontend, Docker và deploy-staging Success; có bước migration Postgres và test Redis. Không đồng nghĩa mọi testcase QA Passed. |
| QA CD mới nhất | [47384447083](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/actions/runs/47384447083): verify-staging/ba gate **Success**; SIT **Failed**; job kết luận **Failed**. Chưa đủ cơ sở kết luận release QA Passed. |
| Ứng dụng chưa deploy | [PR176](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/pull/176) Ready, CI Success: sửa dấu hiệu vuốt ngang khi đổi cỡ chữ. Nhánh `fix/loi-vat-truoc-golive` còn commitaa6a212 sau HEAD đã merge củaPR169; chưa thấy CI đúng HEAD này. |

Nguồn: [HTTPS version](https://staging.novapos.io.vn/version), [IP version](http://160.191.47.17/version), [branches](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/branches). `/version` không xác nhận độc lập revision DB, secret hay production.

## 2. Công việc QAQC và ba bộ testcase

Tài sản đã làm: phân tích yêu cầu/BR, thiết kế và truy vết testcase; Postman/API, Playwright/Cypress smoke và owned-fixture flows; kiểm phân quyền/outlet, idempotency, bàn–session–order–ticket, ledger/reward/audit; DES-QA-05 KDS Routing & Refire; phân loại defect với lỗi runner/selector/auth/fixture; lưu JSON/PNG/CSV/video cùng app/QA SHA, CI và cleanup; gate, CI/CD, SIT16 và UAT chức năng có hỗ trợ.

| Bộ | Snapshot gate đã kiểm | Ngưỡng được dùng | Giới hạn |
|---|---|---|---|
| Phase1 | **114/116 Passed** (98,28%); TC_EXT_018 Failed, TC_API_12_001 Not Executed | Ít nhất105/116 | CD có thêm2/2 smoke trênb51b1af; **không cộng thành116 testcase Passed mới**. |
| Phase2 | **60/71 Passed** (84,51%);9 Skipped,2 Pending | ≥80%, tối thiểu57/71 | Lịch sử57 +3 evidence bổ sung QR008/ORD001/ORD003; không chạy lại71 ca trên build mới. |
| UX/UI | **40/42 Passed** (95,24%); S4-UX-028 Not Executed, S4-UX-040 Failed lịch sử | >90%, tối thiểu38/42 | Fix focus/Esc PR156/159 đã merge; chưa có retest QA được xác minh để nâng040. |

Nguồn: [Phase1 baseline](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/blob/6a4c9055f04b254c6d1c85012d6a6a53bb5a88e7/qa/automation/Testing_POS/phase1-historical-baseline.json), [Phase2/UX manifest](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/blob/6a4c9055f04b254c6d1c85012d6a6a53bb5a88e7/qa/automation/Testing_POS/scripts/phase2_ux_gate_manifest.json), [CD log](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/actions/runs/47384447083). `manifest.build=b99723b…`, filename và hash workbook là metadata lịch sử: giữ nguyên, ghi deployed SHA ở trường riêng. Không thay hash nguồn để làm evidence cũ trông như mới.

**11 ca Phase2 còn chờ đủ phạm vi:**

| ID | Full status trong snapshot | Việc cần làm / chủ trì đề xuất |
|---|---|---|
| P2-PAY-008 | Skipped | PO chốt VAT/phí và fixture; B.E/QA đối soát phân bổ từng bill. Không bật thuế/phí dùng chung trong lượt này. |
| P2-USR-002 | Pending | PO/B.E chốt audit cho request quản lý staff bị từ chối. |
| P2-USR-005 | Pending | B.E cung cấp log che secret; PO chốt bắt buộc đổi mật khẩu. Nhánh reset/response/audit không thay full case. |
| P2-USR-006 | Skipped | B.E/PO/QA đối chiếu contract testcase: login password, approval PIN và lockout là những phạm vi khác nhau. |
| P2-USR-007 | Skipped | PO/B.E chốt refresh/session contract. |
| P2-AUD-005 | Skipped | PR131 đã merge nhưng chỉ **PASSED_BRANCH_ONLY**. Còn DB-level append-only và system-error response request_id khớp log/trace thật;404/405 không chứng minh bất biến DB. |
| P2-QR-007 | Skipped | Còn nhánh token hết hạn trên staging theo authoritative expires_at/fixture hợp lệ; invalid/revoked đã có evidence. Không suy expired từ chờ30 phút khi chưa tới hạn. |
| P2-MON-001/002 | Skipped | B.E đã gửi Sentry event03/12; QA cần xem đủ release/masking/request_id và đối chiếu Expected trước nâng trạng thái. |
| P2-MON-003/004 | Skipped | B.E/Ops/PO chốt ngưỡng, owner, alert/escalation/dedup và evidence kích hoạt. |

[Sentry test47107732792](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/actions/runs/47107732792) Success trênb290f80. [Comment B.E03/12](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/issues/118#issuecomment-7384122832) báo event_id`aaaee599f074408abcb03d5ce1ab469a`, che phone/QR và có TraceID; rule“>10 lần/giờ” còn bổ sung sau. Đây là evidence B.E cung cấp, chưa phải QA kiểm trực tiếp Sentry UI hoặc toàn bộMON. Không đọc/đưa DSN vào hồ sơ.

CARD xác nhận tại POS và VNPay signed Return theo [ADR0004](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/blob/b51b1af234e8e65f7180d8f61accc0d4034fa8e2/docs/architecture/adr/0004-chot-rfi-pha-2.md); không mở lại chờ card gateway/IPN để ghi Phase2 Passed.

## 3. SIT16 và UAT/video/ảnh

**SIT lịch sử:** giữ các lượt16/16 cũ, ví dụ [46009001648](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/actions/runs/46009001648) trên18105a8 và [46868449747](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/actions/runs/46868449747) trên6d911a1. Không dùng chúng làm SIT Passed củab51b1af.

**SIT mới nhất:** report`RUN-20261204171317667-SITPOS001`, app trước/sau`b51b1af234e8e65f7180d8f61accc0d4034fa8e2`; **8 Passed,1 Failed,7 Not Executed**, cleanup=true, build_stable=true. Bước09 timeout15s khi tìm textbox“Ghi chú cho Baguette kèm bơ”; bước10–16 chưa chạy. Đã đọc JSON/gate của artifact15865396912, kiểm ZIP SHA256`3e1cacb13eca0c8469066c6d61f557463a6bc64c2a85e4e5c8b4a19c08c6a845`. Xác nhận lỗi thực thi/locator, **chưa kết luận defect nghiệp vụ**. QA chủ trì đối chiếu UI mới, F.E hỗ trợ DOM/accessibility. Return timeout13/16 ở build trước là một lịch sử khác.

**UAT full29/11:** [JSON gốc](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/blob/6a4c9055f04b254c6d1c85012d6a6a53bb5a88e7/qa/automation/Testing_POS/evidence/qa27/UAT_FULL_VIDEO_20261129115318466.json) ghi16/16 automated checks, overall`PASSED_AUTOMATED_AND_ASSISTED_CHECKS`, app18105a8 ổn định và cleanup đạt. Một phiên chính liên tục tới dọn bàn; video`UAT_FULL_VIDEO_20261129115318466_FULL_UI.webm` dài177.562ms (~2:58), **58 ảnh +2 CSV audit**. Bộ30 ảnh chính là lựa chọn từ evidence, không phải một run UAT khác.

Video không âm thanh và không quay form gateway. Phone scan được kế thừa đúng build từ`UAT_008_011_20261129050057384`, không quét lại trong video. Không khẳng định đã nghe loa thật. Lượt bàn giao này kiểm JSON/manifest và hồ sơ review, **không xem lại bytes video/58 ảnh/2CSV**; người nhận cần đối chiếu archive QAQC đang giữ.

UAT ghi rõ **no business sign-off**. Cần người đại diện nghiệp vụ/PO ký tên, ngày, build, phạm vi và rủi ro chấp nhận. QAQC test hoặc đại diện quét QR không tự tạo chữ ký nghiệm thu kinh doanh.

## 4. CI/CD và cách đọc kết quả

[Workflow trênmain](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/blob/b51b1af234e8e65f7180d8f61accc0d4034fa8e2/.github/workflows/three-gates-postdeploy.yml): BackendCI pushmain Success → ghi app SHA và checkout ONLY_TESTING SHA → version/health/guard → historical gates + smoke mới → SIT dùng immutable app/QA SHA → job kết luận yêu cầu cả hai stage Success. Required Failed/Skipped phải làm đỏ; upload evidence vẫn chạy sau lỗi.

CD47384447083 ghi đúng QA source`6a4c9055f04b254c6d1c85012d6a6a53bb5a88e7` và đỏ khi SIT đỏ: cơ chế kết luận hoạt động, nhưng **pipeline hiện tại chưa xanh hoàn chỉnh**. Hai smoke không phải116ca; route HTML200 không phải chức năng UI Passed; `--list` chỉ discovery.

[47468887931](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/actions/runs/47468887931) xanh vì preparation; jobowned-pwa-live **Skipped** sau khi activation đã tắt. [47469212821](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/actions/runs/47469212821) xanh là chẩn đoán public thu thập thành công, không phải PWA Passed. [46018397853](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/actions/runs/46018397853) cố ý Failed để kiểm gate âm, không phải defect ứng dụng. `PASSED_BRANCH_ONLY` không cộng full Passed.

Deploy có backup/rollback image theoPR155; QA CD đỏ không tự rollback nghiệp vụ. Không diễn tập rollback/restore DB hôm nay. Production novapos.io.vn không thay evidence staging.

## 5. Bộ mới60ca Layout / Dashboard / KDS

Thông tin“chưa có build” đã cũ: Layout139/142/144, thời gian chế biến–gợi ý–ETA snapshot145/150, dashboard ba vai trò153, Expeditor166, PWA168, SLA/VietQR171 đã merge vào main. **Có code/deploy không đồng nghĩa mọi RFI/testcase được nghiệm thu.** Không cộng60ca mới vào116/71/42.

Đã đối chiếu **8 ID có full-case Passed evidence**; đây là danh sách xác minh, **không chốt tổng workbook offline là8/60**, cũng không nói cả8 vừa chạy trênb51b1af:

| ID | Build đã kiểm / phạm vi | CI evidence |
|---|---|---|
| QA-KDS-008 |4347b23, ưu tiên/FIFO cũ, không phải toàn bộETA mới|[46561790397](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/actions/runs/46561790397)|
| QA-LAY-004/005 |6d911a1, persistence/context và drag|[46875752427](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/actions/runs/46875752427); context độc lập, không phải2máy vật lý|
| QA-LAY-013/014 |6d911a1, default-role và cách ly hai chiều QA2/QA3|[46882167304](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/actions/runs/46882167304)|
| QA-DASH-017 |b290f80, loading/error/offline/recovery trên3vai trò|[47100310059](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/actions/runs/47100310059); browser faults, không gây server outage|
| QA-KDS-020 |ab73ddd, retest sauPR160 trên6viewport|[47243559440](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/actions/runs/47243559440); Failed03/12 giữ như lịch sử|
| QA-LAY-017 |fe70a35, trusted-touch3viewport|[47280846366](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/actions/runs/47280846366); chưa phải thiết bị vật lý|

Nguồn: [KDS020 retest](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/blob/14199f9942a234b1c0e7c2b962d9eeb803bd91b5/docs/qa/20261204/morning-review.md), [LAY017](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/blob/14199f9942a234b1c0e7c2b962d9eeb803bd91b5/docs/qa/20261204/layout-017-result.md), [DASH017/lifecycle](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/blob/14199f9942a234b1c0e7c2b962d9eeb803bd91b5/docs/qa/20261203/dashboard-017-lifecycle-result.md). Saved-workbookmetadata mới nhất tìm được vẫn02/12, chưa phản ánh các lượt03–05/12. Chỉnh sửa trên máy/GoogleSheets chưa được cung cấp lại; không tính tổng từ bản cũ.

Giữ riêng: LAY009/010 full **Pending** dù clamp/table-overlap đã có nhánh đạt; còn RFI03/ghế độc lập/subcell policy. LAY016 **Failed lịch sử81a2849** vì retryPATCH trước GETreconciliation sau mất response đãcommit; chưa chứng minh ghi trùng hay kẹt UI vĩnh viễn. DASH001/002/005/007/009/010/018 fullPending vì policy/coverage/cleanup. NămAUTO KDS đã có functional evidence, gồm chờ thật17phút, không tự nângKDS004/012/013. Expeditor lifecycle04/12 chỉPASSED_BRANCH_ONLY; thứ tự ba nhóm cònNotExecuted.

## 6. Việc còn lại và ưu tiên trước08/12

| Ưu tiên / mục | Trạng thái đúng và việc tiếp theo | Chủ trì đề xuất |
|---|---|---|
|P0 — SIT/CD b51b1af|Failed tạiQRnote,8/16. Đối chiếu selector/luồng UI mới; sau review mới rerun đúng scope. Không nới Expected để có xanh.|QAQC +F.E hỗ trợ DOM|
|P1 — QA-PWA-BUILD-001|Finding05/12: worker chỉprecache5icon+manifest, thiếuindexHTML/JS/CSS; offline reload khôngrender. [47469212821](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/actions/runs/47469212821). Kiểm build output/glob/precache; fallback binding chỉ là giả thuyết nguyên nhân.|F.E/build-deploy|
|P1 — AUTO-PWA-LAYOUT|Blocked tạiWARM_CACHE, cleanup đạt; offline/reconnect chưa chạy. Generic runnererror chưa đủ kết luận product defect. [47468517799](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/actions/runs/47468517799).|QAQC sau fix readiness|
|P1 — Expeditor containment|Một findingvisual mới04/12, khácKDS020: count vượtviền13,71875px, status3,71875px tại1440×1000. BrowserGETfixture; không có neighbor occlusion. [47330750184](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/actions/runs/47330750184).|F.E triage, QA retest sau fix|
|P1 — LAY016|Giữ Failed lịch sử; cần fix read-before-retry hoặc quyết định Expected. PWA merge không tự sửa tablePATCH retry.|F.E/PO, QAQC|
|P1 — S4-UX-040|Fix156/159 đã deploy, cần retest focus/Tab/ShiftTab/Esc/returnfocus. Chưa tăng40/42.|QAQC/F.E|
|P1 — Performance200|Lần đo gần nhấtNOTMET; chưa đủ evidence bản mới sauN+1 fix158. Thống nhất khung đo/rủi ro; không chạy tải trong lượt này.|B.E/Ops, PO chấp nhận NFR|
|P1 — Audit/monitoring/RFI|AUD005/USR/MON/VAT và LDK06/07/09/11 cần evidence hoặc policy còn thiếu; không đóng từ branch-only.|B.E/Ops/PO; QA đối chiếu|
|P1 — Business sign-off|Ký scope/build/rủi ro; TestSummary và archive minh chứng12tuần. Functional evidence không thay chữ ký.|PO/đại diện vai trò, QAQC|
|P2 — PR176, commitFEaa6a212|Review/triage phần chưa deploy; kiểm ảnh hưởng sau merge/deploy. Không tự merge.|F.E/maintainer|
|P2 — Chuỗi draftQA|Review141→143→148→154 và nhánh147.146 đã merge vào143, chưa phải ONLY_TESTING. Bảo toàn producer/evidence.|QAQC/maintainer|

Đề xuất:05–06/12 phân loại SIT/PWA, chốt owner/RFI và evidence thiếu;07/12 retest đúng phần đã fix, đối chiếu tracker; trước08/12 PO quyết định nghiệm thu/phạm vi và rủi ro còn mở. Đây là thứ tự QA đề xuất, không phải cam kết thay team.

## 7. Tải20/200 và realtime

[Runbook](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/blob/b51b1af234e8e65f7180d8f61accc0d4034fa8e2/docs/runbooks/load-test.md) và [CSV nguồn03/12](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/tree/b51b1af234e8e65f7180d8f61accc0d4034fa8e2/docs/runbooks/load-test-results/2026-12-03) đã đọc, không chạy tải mới.

| Phép đo | Build/điều kiện | Kết luận |
|---|---|---|
|20user|73e9412,4workers,2phút|CSV4274request,0failure; thêm mónp95350ms, gửi bếpp95410ms: **đạt** ngưỡng1s/2s, không5xx.|
|200user|73e9412,4workers,10phút|CSV34137request/51failure (~0,15%); thêm mónp957800ms, gửi bếpp958700ms;9×503: **NOTMET**.|
|RealtimeRedis|c65e412,[47041691124](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/actions/runs/47041691124)|Evidence12WS ở3PID, đúng1lần/cáchly; Redis ngắt20s, nhận lại sau8s. Không chứng minh tải200đạt.|

Verify không trùng và cleanup của hai lượt tải được B.E/Ops ghi trong runbook; không truy vấn DB lại hôm nay. Có sai khác cần đối chiếu: runbook34140request/gửi1155, CSVcommitted34137/gửi1154; p95 và9×503 thống nhất. Không âm thầm sửa số.

PR158 sửaN+1 KDS sau phép đo trên; dashboard thu ngân cònN+1 theoPR158. Chưa tìm thấy evidence200sau158 trong CSV/runbook đã rà; không khẳng định chưa từng chạy ngoài các nguồn này. Bản hiện hành **chưa được xác minh đạt200**, không suy Passed từCI/SIT.

## 8. README/.md/.txt cần cập nhật

Giữ tài liệu có ngày như snapshot lịch sử; append correction/link hiện hành. Chỉ thêm hai file bàn giao trong PR này, không sửa các tài liệu gốc dưới đây.

| File / nguồn | Nội dung cần bổ sung | Owner |
|---|---|---|
|[README củaQA](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/blob/6a4c9055f04b254c6d1c85012d6a6a53bb5a88e7/README.md) và[main](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/blob/b51b1af234e8e65f7180d8f61accc0d4034fa8e2/README.md)|Mô tả hệ thống thật thay“mock/shell”ở phần hiện trạng; link QA workspace/handover. Giữ mốc Sprint0 như lịch sử.|QAQC+B.E/F.E|
|[qa/README.md](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/blob/6a4c9055f04b254c6d1c85012d6a6a53bb5a88e7/qa/README.md)|Chuẩn hóa6status; định nghĩa branch-only, app/QA SHA, cleanup và sign-off.|QAQC|
|[qa/reports/README.md](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/blob/6a4c9055f04b254c6d1c85012d6a6a53bb5a88e7/qa/reports/README.md)|Index ba bộ/SIT/UAT/bộ mới/TestSummary, ngày/SHA/owner; tách historical và current execution.|QAQC|
|[qa/evidence/README.md](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/blob/6a4c9055f04b254c6d1c85012d6a6a53bb5a88e7/qa/evidence/README.md)|Manifest JSON/PNG/CSV/video, hash/run/CI, privacy, archive trước artifact expiry14ngày.|QAQC|
|[qa/defects/README.md](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/blob/6a4c9055f04b254c6d1c85012d6a6a53bb5a88e7/qa/defects/README.md)|Index PWA/Expeditor/LAY016; KDS020 Failed03/12→Passed04/12; UX040 fixawaitretest; tách runnerincident.|QAQC|
|[SIT integration27/11](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/blob/6a4c9055f04b254c6d1c85012d6a6a53bb5a88e7/qa/automation/Testing_POS/evidence/sit-pos-001/INTEGRATION_20261127.md)|Append SIT8/16 Failedb51b1af/QA6a4c905; giữ các16/16 cũ.|QAQC|
|[UAT handoff16/11](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/blob/6a4c9055f04b254c6d1c85012d6a6a53bb5a88e7/qa/automation/Testing_POS/docs/S4_UAT_HANDOFF_20261116.md) và[S4freeze](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/blob/6a4c9055f04b254c6d1c85012d6a6a53bb5a88e7/qa/automation/Testing_POS/docs/S4_QA_Freeze_Test_Summary_Carryover_20261116.md)|Ghi rõ freezehistory, link UAT16/video/58ảnh/2CSV/phone evidence và businesssign-off còn thiếu.|QAQC/PO|
|[Acceptance01/12](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/blob/6a4c9055f04b254c6d1c85012d6a6a53bb5a88e7/docs/qa/20261201/new-scope-acceptance.md) và[kds008copy](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/blob/6a4c9055f04b254c6d1c85012d6a6a53bb5a88e7/docs/qa/20261201/kds008-result-copy.md)|Giữ đề xuất01/12; append triển khai139–175, danh sách8fullPassed và phần Pending. Không giữ“chưa có build”như hiện trạng.|QAQC/PO|
|[frontend/HANDOVER.md](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/blob/b51b1af234e8e65f7180d8f61accc0d4034fa8e2/frontend/HANDOVER.md) và[PHASE2-READINESS.md](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/blob/b51b1af234e8e65f7180d8f61accc0d4034fa8e2/frontend/PHASE2-READINESS.md)|Đối chiếu adminconfig167, PWA phases, VietQR171, approvalUI166, CORS164; chỉnh bảng“chưa làm”mâu thuẫn và link QA E2E.|F.E/B.E|
|[spec008](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/blob/b51b1af234e8e65f7180d8f61accc0d4034fa8e2/specs/008-layout-nha-hang/spec.md)|Bảng ngoài phạm vi chưa cập nhật xoay/trang trí/round/size/undo đã có142/144; đối chiếu RFI ghế/chồng lấn/subcell, không tự chốt policy.|B.E/F.E/PO|
|[spec009](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/blob/b51b1af234e8e65f7180d8f61accc0d4034fa8e2/specs/009-pos-offline-pwa/spec.md)|Tách phase và routequeueable; layout không outbox; cached200 khác originfresh; ghi finding app-shell05/12.|F.E/PO/QAQC|
|[load-test.md](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/blob/b51b1af234e8e65f7180d8f61accc0d4034fa8e2/docs/runbooks/load-test.md)|Giải thích lệch CSV/runbook; thêm số sau158 khi có; giữ73e9412 NOTMET, không gán chob51.|B.E/Ops|
|[monitoring.md](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/blob/b51b1af234e8e65f7180d8f61accc0d4034fa8e2/docs/runbooks/monitoring.md)|Append Sentry event03/12, quyềnQA, release/request_id và alert>10/h còn thiếu; không lưuDSN.|B.E/Ops/QAQC|
|[backlog0001](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/blob/b51b1af234e8e65f7180d8f61accc0d4034fa8e2/docs/architecture/backlog/0001-backend-viec-con-lai.md)|Tách đãcode/deploy/đãQA/chờPO; cập nhật mốc08/12. PRmerge không phải nghiệm thu.|B.E/PO|
|[PR141description](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/pull/141) vàdraft143/147/148/154|Append013/014đãPassed,142đãmerge; không xóa lịch sử build/scope. Chuỗi draft chưa có quyết định tích hợp.|QAQC/maintainer|

## 9. Toàn bộ28nhánh tại thời điểm rà soát

CI tại HEAD chỉ liệt kê tối đa3run mới nhất đúng SHA. Commit docs-only không có run không có nghĩa producer cũ chưa chạy. Giữ nguyên mọi nhánh; không xóa trong lượt này.

| Nhánh | Full HEAD | PR / nhận định | Actions tại HEAD |
|---|---|---|---|
|`ONLY_TESTING`|`6a4c9055f04b254c6d1c85012d6a6a53bb5a88e7`|PR117/131/132 merged; QA baseline|[Playwright Smoke Testing](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/actions/runs/47287253926): success; [Sprint 4 QA Safe Regression](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/actions/runs/47287253873): success; [Phase 1 evidence-gated QA](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/actions/runs/47287253917): success|
|`chore/backend-bootstrap`|`b3b95feacbfb609ca20b3143beca31b24eb63ca5`|[#1](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/pull/1) merged; HEAD chứa trong main|[Code scanning AI findings on PR #1](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/actions/runs/35207074258): failure; [Backend CI](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/actions/runs/35207072992): success; [Backend CI](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/actions/runs/35206891574): success|
|`ci/frontend-pipeline`|`733311188c904d4d52c6d92d12f40fe0ab831023`|[#17](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/pull/17) merged; HEAD chứa trong main|[Code scanning AI findings on PR #17](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/actions/runs/37890735293): success; [Backend CI](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/actions/runs/37890731137): success; [PR #17](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/actions/runs/37890727949): success|
|`docs/qa-test-pack`|`e12e9d11791c398a0def105475bdb5fd89ccccbf`|[#15](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/pull/15) merged; HEAD chứa trong main|[Code scanning AI findings on PR #15](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/actions/runs/37740174503): success; [Backend CI](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/actions/runs/37740169558): success; [PR #15](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/actions/runs/37740168161): success|
|`feat/auto-deploy-staging`|`505be3f5d29c0decd18bc5f03a53cbba85bdb01a`|[#9](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/pull/9) merged; HEAD chứa trong main|[Code scanning AI findings on PR #9](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/actions/runs/36090932439): failure; [Backend CI](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/actions/runs/36090931495): success; [PR #9](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/actions/runs/36090927744): success|
|`feat/fe-support-apis`|`9dcc59bb3a0ee3819993630e24d7c98bc7867953`|[#14](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/pull/14) merged; HEAD chứa trong main|[Code scanning AI findings on PR #14](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/actions/runs/37738413067): success; [Backend CI](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/actions/runs/37738408555): success; [PR #14](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/actions/runs/37738406468): success|
|`feat/global-exception-handler`|`01c328acb3d53f2766c1d5aa8597f883686206ca`|[#11](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/pull/11) merged; HEAD chứa trong main|[Code scanning AI findings on PR #11](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/actions/runs/36397784806): success; [Backend CI](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/actions/runs/36397783451): success; [PR #11](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/actions/runs/36397776335): success|
|`feat/jwt-auth-rbac-vertical-slice`|`cce090caf01bd7976f8ab5aea179bcc821bd3c7b`|[#6](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/pull/6) merged; HEAD chứa trong main|[Code scanning AI findings on PR #6](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/actions/runs/35831238152): failure; [Backend CI](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/actions/runs/35831235917): success; [PR #6](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/actions/runs/35831232503): success|
|`feat/kitchen-realtime`|`fdc9fe2f8edb7810f60627857b0eb69a832d567d`|[#12](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/pull/12) merged; HEAD chứa trong main|[Code scanning AI findings on PR #12](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/actions/runs/37273129708): success; [Backend CI](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/actions/runs/37273125558): success; [PR #12](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/actions/runs/37273123546): success|
|`feat/menu-and-kitchen-lifecycle`|`f48ecaad3e85fe6d86e8e65dd3c9a1ae4bb609ac`|[#10](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/pull/10) merged; HEAD chứa trong main|[Code scanning AI findings on PR #10](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/actions/runs/36375662015): success; [Backend CI](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/actions/runs/36375660695): success; [PR #10](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/actions/runs/36375658627): success|
|`feat/mock-ui-v1`|`9c762b87d1835692dbe1b63fd9655d5d5850cbec`|[#5](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/pull/5) merged; HEAD chứa trong main|[Backend CI](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/actions/runs/35680723329): success; [Code scanning AI findings on PR #5](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/actions/runs/35680724187): failure; [PR #5](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/actions/runs/35680720113): success|
|`feat/order-item-modify-openapi`|`9b00dfb1d28d4895d263ab8368e5109a11529671`|[#13](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/pull/13) merged; HEAD chứa trong main|[Code scanning AI findings on PR #13](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/actions/runs/37283200125): success; [Backend CI](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/actions/runs/37283195286): success; [PR #13](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/actions/runs/37283192246): success|
|`feat/staging-foundation`|`150dff41f1b70313e7fcdb2696e60553a5928811`|[#4](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/pull/4) merged; HEAD chứa trong main|[Code scanning AI findings on PR #4](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/actions/runs/35677728307): failure; [Backend CI](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/actions/runs/35677727494): success; [PR #4](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/actions/runs/35677724197): success|
|`fix/ci-token-permissions`|`332ce1c16796611c8f2ae83c46091f91ac500546`|[#2](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/pull/2) merged; HEAD chứa trong main|[Code scanning AI findings on PR #2](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/actions/runs/35210668986): success; [Backend CI](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/actions/runs/35210668054): success; [PR #2](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/actions/runs/35210664576): success|
|`fix/dockerfile-copy-scripts`|`7d2f24e3cbb7d85ae280d7da2c22eaac05463075`|[#7](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/pull/7) merged; HEAD chứa trong main|[Code scanning AI findings on PR #7](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/actions/runs/35833583726): failure; [Backend CI](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/actions/runs/35833583348): success; [PR #7](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/actions/runs/35833578125): success|
|`fix/loi-vat-truoc-golive`|`aa6a2129663516315a6636a81fd7ac649ccedb51`|[#169](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/pull/169) merged; HEAD mới khác HEAD đã merge, còn1commit ngoài main|Không thấy run đúng HEAD; xem producer trong result docs|
|`fix/nginx-websocket`|`9156abe0bdcc3d750fb6af610b015109768afd6a`|[#16](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/pull/16) merged; HEAD chứa trong main|[Code scanning AI findings on PR #16](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/actions/runs/37743292184): success; [Backend CI](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/actions/runs/37743290956): success; [PR #16](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/actions/runs/37743285389): success|
|`fix/pytest-security`|`4bc144c8dcba7e88a08bc636e8dd38081f7d4a1d`|[#3](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/pull/3) merged; HEAD chứa trong main|[Code scanning AI findings on PR #3](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/actions/runs/35211294446): failure; [Backend CI](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/actions/runs/35211293748): success; [PR #3](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/actions/runs/35211289486): success|
|`fix/vuot-ngang-doi-co-chu`|`0b71ec3db7f3975427835ad1464aaf0cf36d02db`|[#176](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/pull/176) Ready/open|[Backend CI](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/actions/runs/47380840117): success; [PR #176](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/actions/runs/47380837169): success|
|`main`|`b51b1af234e8e65f7180d8f61accc0d4034fa8e2`|PR175 merged; deployed|[Expire loyalty points](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/actions/runs/47466431441): success; [Backup production DB](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/actions/runs/47465412022): success; [Backup staging DB](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/actions/runs/47464130728): success; BackendSuccess/CDSITFailed ở§1|
|`qa/evening-review-20261203`|`14199f9942a234b1c0e7c2b962d9eeb803bd91b5`|[#154](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/pull/154) Draft/open|Không thấy run đúng HEAD; xem producer trong result docs|
|`qa/kds-suggested-20261203`|`e02fb217ef1f9fed930d1052689e4a6b657fe325`|[#148](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/pull/148) Draft/open|Không thấy run đúng HEAD; xem producer trong result docs|
|`qa/layout-004-005-20261202`|`7c825619b314955709b148038b60f4a756657adb`|[#141](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/pull/141) Draft/open|[Phase 1 evidence-gated QA](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/actions/runs/46882177976): success; [Sprint 4 QA Safe Regression](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/actions/runs/46882177842): success; [Playwright Smoke Testing](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/actions/runs/46882177722): success|
|`qa/layout-overlap-010-20261203`|`4d16fb02df37176daa11d0dd4f074f584e42678f`|[#147](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/pull/147) Draft/open|Không thấy run đúng HEAD; xem producer trong result docs|
|`qa/layout-recovery-016-20261202`|`dde11a34b25ab930a1d068cc011e35032debfa70`|[#143](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/pull/143) Draft/open|Không thấy run đúng HEAD; xem producer trong result docs|
|`qa/sit-cd-preflight`|`8376fbce4ea38163bbdf781c2e47429942752917`|Evidence/preflight lịch sử; không thấy PR riêng|[QA gates and SIT integration preflight](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/actions/runs/46019316496): success|
|`qa/sit-gate-negative-probes`|`3d9f34dcb7a834cde046ded2902de1fb938e81d9`|Evidence/preflight lịch sử; không thấy PR riêng|[SIT controlled failure probes](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/actions/runs/46018397853): failure|
|`qa/uat-readiness-20261129`|`2744852f2a78050057b6193629cfb08da01addb4`|Evidence/preflight lịch sử; không thấy PR riêng|Không thấy run đúng HEAD; xem producer trong result docs|

Đã đọc review submissions của PR liên quan các nhánh khi có PR, cộng131/132; chưa thấy APPROVED formal cho6PR đang mở. PR154 có botCOMMENTED, không thay quyết định maintainer hoặc sign-off PO. Có legacy AI scanfailure tháng9 trong bảng; chưa rà lại nguyên nhân scan và không tự gán thành defect hiện hành.

16 HEAD legacy đã là ancestor main;8nhánhQA giữ evidence/stack;2nhánh ứng dụng còn việc176/aa6a212; main+ONLY_TESTING là2nhánh chuẩn. Tích hợp/xóa nhánh là quyết định maintainer sau review, không thực hiện ở đây.

## 10. Giới hạn và điều kiện nhận bàn giao

Chưa có workbook/GoogleSheets sau02/12 để chốt tổng người dùng đã sửa; chưa truy cập trực tiếp Sentry UI/server log/live DB revision/production; không xem lại bytes toàn bộ UAT media trong lượt này. Evidence đường dẫn Windows cần mở archive/manifest người dùng đang giữ. Manifest Phase2 còn ghi filename gốc của RWD-001 chưa được xác minh; cần bổ sung mapping/hash file gốc, không tự thay Passed lịch sử hoặc dựng lại bằng chứng. File có financial/PII giữ nội bộ, không publish lại. Artifact CI thường giữ14ngày: archive phần cần lưu trước khi hết hạn, không xóa raw Failed/Blocked records.

Điều kiện hoàn tất: người nhận xác nhận quyền đọc QA branch và archive; owner/PO chốt Expected/rủi ro; SIT bản mới và các fix quan trọng có retest đúng scope; TestSummary tách history/current; business sign-off ký riêng. **Lượt rà soát này không phát sinh Pass mới và không chứng nhận go-live.**

Nội dung copy tracker/testcase tách riêng tại [QAQC_COPY_TRACKER_20261205.txt](QAQC_COPY_TRACKER_20261205.txt). Đối chiếu TCID/header trên file cục bộ trước khi dán; không ghi đè Expected hoặc evidence lịch sử.
