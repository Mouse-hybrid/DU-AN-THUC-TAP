# Expeditor readiness — 04/12/2026

Result: **PASSED_READINESS_ONLY**. No full workbook testcase upgrade. Real business lifecycle **NOT_EXECUTED**. Existing accepted Layout/KDS/dashboard tests were not rerun.

- Run: QA_EXPO_RO_20261204064500418
- App before/after: fe70a35e494923f5b12e17aa5ba283f748d9f4d9
- QA producer: effe3047aab136fb8e82d4d3189eb232e217c809
- CI: https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/actions/runs/47283686488 , attempt1, success; job144875114945
- Artifact15816885410: SHA256 61a29b59dc35f0bd8bf2d455d2bc3ed0e5e197e38cb00d8293a9cc35b0eab731
- Six policy/oracle/redaction helper tests passed before credentials. Fresh whole-change review resolved two potential artifact leaks before publication. No live business screenshots or raw assertion diagnostics retained.

## Real staging execution

/version, /health and /ready HTTP200; staging environment, status ok/ready, database connected. Four known QA3 accounts verified against role/outlet and GET /auth/me permissions.

| Role | Relevant current permission | Expeditor API | Direct UI route |
|---|---|---|---|
| SUPERVISOR | VIEW_KDS, SERVE_FOOD | 200; empty | Allowed; empty; refresh GET and exact Expeditor nav active |
| KITCHEN | VIEW_KDS | 200; empty | Allowed; empty; refresh GET and exact Expeditor nav active |
| WAITER | SERVE_FOOD, no VIEW_KDS | 200; empty | Redirect /tables |
| CASHIER | Neither permission | 403 | Redirect /tables |

Observed API/UI difference for Waiter follows current source contracts: API accepts VIEW_KDS OR SERVE_FOOD; UI route/navigation requires VIEW_KDS. UI policy question: should SERVE_FOOD-only users be able to enter the Expeditor screen, or is the endpoint shared for other consumers while this screen stays kitchen-only? No product defect inferred without that decision.

## Browser-only UI fixtures

Three intercepted GET responses, only inside Kitchen browser context, no server resource created. Exact fake table QA-UI-EXPO, four distinct item lines, quantities1/2/1/3 (seven portions), same fake session/items across states:

- IN_PROGRESS: 0/4 món xong, Đang làm.
- PARTIAL_READY: only quantity2 line READY; 1/4 món xong, Có món đã xong.
- ALL_READY: 4/4 món xong, Đủ món, mang ra được.

Checked exact card, all quantities/names, note, item status labels, state/count and refresh. These prove rendering from contract-shaped HTTP fixtures; they do not prove backend aggregation, real state transitions, multi-station grouping, FIFO or real business lifecycle. All three PNGs decoded, hashed and visually inspected at1366×900. No broader responsive acceptance claimed.

## Integrity and scope

No business writes or owned fixtures. Only four known authentication POSTs outside browsers; every browser mutation denied, zero attempted browser writes. Cleanup NOT_REQUIRED_NO_FIXTURE. Before/after hashes equal for foreign layout, foreign business/session/order/item state, cashier financial baseline, durable kitchen queue and Expeditor response. No token/PIN/private recovery uploaded. Full SHA stable before/after. A baseline mismatch would have blocked acceptance, without attributing it to product failure.

## Source/deployment review

Main/current deploy fe70a35 from merged PR166. BackendCI47273877526 deployjob144850968774 succeeded; backup and alembic upgrade head observed in previous build review. PostdeployCD47276540577 verify-staging succeeded but SIT failed13/16 with page.waitForURL timeout; root cause remains unclassified, no payment/SIT rerun. PR167(admin stations/modifiers/loyalty) still open at583d81af832628cdfd15d6ea5e52cae64383f475. PR168(PWA) still open at77023883af82184b7e99c256e7e31bec8f7a353e; its branch BackendCI is not staging execution acceptance. No PR154 issue comments at this review. No deploy/merge/app changes made.

## Next priority

Review complete cleanup for real Expeditor four-line/two-station lifecycle on the current approval/void contract before creating business data. Then execute only remaining IN_PROGRESS→PARTIAL_READY→ALL_READY backend/UI branches if cleanup is proven without payment/shared PIN/config writes. Keep Waiter UI policy question separate. Preserve prior statuses and evidence; do not alter workbook counts from this supplemental readiness run.
