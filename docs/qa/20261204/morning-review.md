# QAQC morning handoff —04/12/2026

QA-KDS-020 Passed after deployed PR160. CI47243559440 attempt1; producer ba8a2464b0fc299d4e3a941958f9aa11021dacf4; run QA_KDS_RETEST020_20261204012727175. Main/live app pinned before/after to ab73dddae5285fa9149791bdf7cbb171f49ba736. PR154 remains draft/unmerged; no app or deployment change by QA.

## Acceptance evidence

Three exact owned RUSH/VIP/ALLERGY tickets, two tables/orders, two stations, six sizes:375×812,768×1024,1366×768,1280×720,1440×900,1920×1080. Eighteen ticket scans confirm table/order identity, full name, priority, ETA and long allergy note against API. Zero detected clipping, neighbor occlusion, content outside card or inaccessible action trial. Actual mouse and keyboard actions only at1920×1080:HTTP200, exact target PREPARING, other items unchanged; keyboard focus visible. This does not claim actual mouse/keyboard execution at every viewport.

Supervisor and Kitchen roles/outlet QA3 verified. Owned cleanup, empty owned queue, serving/financial dashboard counters, foreign layout and business snapshot of three pre-existing tables restored; app SHA stable. No payment/shared-menu/config writes. Eighteen policy checks plus4 geometry and3 required-field DOM checks passed before credentials. These25 runner checks are not25 business testcases.

Artifact15792331150:SHA2568e13e83f0e75f57bbcd390eca9854a10707abe45f7ed0e3ec6301213d93064cb. All24 PNG hashes/decoding verified; viewport overview, allergy notes at all sizes and affected RUSH/VIP cards visually inspected. No private recovery or financial screenshot included. Raw JSON/gate/PNG retained in evidence package.

## Readiness and CI review

Reviewed31 branch heads, PR154 and new B.E/F.E PR155–162, main changes, deploy/migration and result docs. BackendCI47159758257/deploy144454829063 succeeded; logs show backup and alembic upgrade head. Exact live DB revision was not independently queried. /version, /health and /ready HTTP200, database connected, independently reconfirmed after execution.

Post-deploy CD47163143218:verification succeeded; SIT job144456120145 failed sandbox Return waitForURL120000ms,13/16, cleanup=true in gate log. Root cause remains unclassified pending existing redirect evidence; no payment rerun or new product defect asserted.

No new RFI decision in reviewed PR comments/reviews/threads or main changes. PR154 CodeQL permissions thread is resolved; existing Copilot changes preserved. API client blob5a4733ed0da20b49a0d35a9fcce9dbf337729820 unchanged, so016 was not rerun. New KDS perf change is source readiness, not load acceptance; no ops/load/Redis action executed.

## Runner incidents excluded from product verdict

CI47242625524 and47242804826 stopped at375px because the runner expected bare table code while the DOM includes visually hidden “Bàn ”. Both cleaned owned fixtures, restored dashboard/foreign layout and kept SHA stable. No PNG/product verdict accepted from those runs. Delayed Actions registration caused the queued second run to start before the no-op queue guard registered; staging concurrency serialized them.699fb890 run47242707319 was cancelled; two1eab5bd guard jobs were no-ops. The assertion was corrected against deployed KdsTicket source and only ba8a246/47243559440 supplies acceptance. No accepted branch was repeated to increase coverage counts.

## Preserved results and remaining prerequisites

- KDS020 Failed03/12 onb290 /CI47097733133 remains historical;04/12 retest changes current status to Passed. One status becomes Passed; no new testcase ID or overall workbook total claimed.
- DASH017 Passed, LAY004/005/013/014 Passed6d911a1 and KDS008 Passed4347b23 retained without rerun.
- LAY009 full Pending RFI03; LAY010 full Pending independent-chair/subcell policy. Accepted branches retain03/12 evidence.
- LAY016 historical Failed81a2849 remains:retry PATCH beforeGET after lost committed response; temporary rollback followed by consistentGET/refresh/reload. No duplicate/permanent UI-stuck claim. Requires deployed related fix or confirmed Expected.
- DASH001/002/005/007/009/010/018 full Pending. Retain03/12 branch evidence. Need RFI06/09/11/07 decisions and complete no-payment cleanup for remaining pickup/served/BILLING/refire branches. Do not enter unsafe states; date/shift filters not confirmed.
- Prioritize RFI/cleanup prerequisites and classify CD sandbox Return evidence for handoff. No further write test is justified by reviewed changes.

## Workbook copy guidance

Read-only source check confirms Test Cases A59=QA-KDS-020, K:N actual/status/date/tester, Q:V notes/evidence/endpoint/Postman/source/RFI; Execution Log A:M. Uploaded workbook is dated02/12 and may lag user edits:verify local A59 before paste. Do not replace workbook or recalculate totals from old source. Append execution rows on new blank lines. Two runner Blocked executions remain in JSON, separate from current Passed acceptance.

Nhật ký04/12/2026: Rà soát cập nhật B.E/F.E và CI/CD; retest KDS-020 sau khi bản sửa được triển khai, đạt trên6 kích thước màn hình. Đối chiếu UI/API, xác minh cleanup và dữ liệu không liên quan; lưu evidence, tổng hợp các yêu cầu còn chờ để bàn giao QAQC.
