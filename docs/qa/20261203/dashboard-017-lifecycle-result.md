# Dashboard QA next results — 03 December 2026

**One newly Passed testcase: QA-DASH-017.** QA-DASH001/007/002/005 remain full-case Pending despite verified deployed branches. Prior KDS020 failure and historical Layout statuses are unchanged; no old Passed branches rerun. App pinned before/after both runs: `b290f803f63a6251cbf7904e74adfff04b9c08f8`.

## QA-DASH-017 — Passed

[CI47100310059](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/actions/runs/47100310059), attempt1, producer `fc05d4220020aeae867745ef741754a78e127e5f`, run `QA_DASH017_20261203115418278` (18:54VN).

Each WAITER/KITCHEN/CASHIER browser passed six branches: controlled slow loading without fake zeros; empty200; initial500 without KPI substitution and real retry; cached500 retaining explicit nonzero browser-only fixture values with stale warning; offline with a real browser socket closed and stale values retained; online recovery with real socket reconnection and fresh pass-through REST/KPI match without duplicate values. Eighteen role/phase checks are **one testcase**, not eighteen.

HTTP slow/empty/500 and nonzero sentinel data were injected only into the browser GET route, never applied to backend data. Reconnection and fresh GET are observed in recovery phase; strict socket-open→GET causal timestamp order was not instrumented. No server/Redis outage, business/fixture writes or auth role changes. Table state hash unchanged; stable app SHA; cleanup gate true. Three helper policy tests passed before credentials.

Artifact15714568716, originalZIP SHA256 `d21cdfa9ac39831ec68e5e330c2ea50f470990e562e9ceef7756b25ee3f21d78`; ZIP integrity and18 PNG hashes verified. Delivery derivative excludes all cashier captures and rawZIP because the original cashier recovery image contains live payment aggregates; original evidence remains internal and hashes preserved. Do not claim those captures were never uploaded.

## Owned lifecycle — PASSED_BRANCH_ONLY

[CI47101769559](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/actions/runs/47101769559), attempt1, producer `15f1cc65580dbce6286558d92a0b28203a6a6434`, run `QA_DASH_LIFE_20261203120322418` (19:03VN). Twenty policy/ownership/cleanup helper tests passed before credentials, including bounded lost-receipt reconciliation tests. No live lost-response fault was injected during this run; all ordinary cleanup receipts succeeded on first pass.

Owned resources: one area, two tables/sessions, one order, two items in two stations with quantity1/3. Nine observed API checkpoints and21 API/UI comparisons completed. Actual sanitized own queue/item/station/status snapshots saved, not just expected values. UI updated without manual refresh between mutations; this is automatic convergence, not an assertion that each refresh was caused by a recorded matching WebSocket event.

- Open one empty session: serving+1,seated+1; reload does not duplicate it. Open second: serving+2,seated+2. Add an order on first table: seated delta becomes1.
- SENT: two queued tickets/four portions across Bếp bánh mì and Quầy bar. PREPARING transitions preserve exact item IDs/quantities/stations and move only intended bucket.
- READY quantity3: waiter one line, table three portions. Both READY: waiter two lines/table four portions; done_today delta two tickets/four portions. No active owned queue entries remain at READY.
- Own unpaid order subtotal/total340,000VND matches cashier serving/unpaid details and API. No payment/discount/shared-menu/config write; collected/refunded/net/cash counters unchanged.
- Own READY list row opens exact table ID; Back preserves counters and performs no browser business write.
- Cleanup recalls READY, voids own items, cancels own sessions/closes order, archives tables/area. Counters restore to baseline, including done_today after recall; other table business/layout state unchanged. Exact app SHA stable.

Artifact15714339193, originalZIP SHA256 `acac71c0c67e9405a7e1c7735b02a2b491940bf34ddd43dca3d52b0455899980`; five PNG hashes/decoding verified and all five inspected. No cashier image or private recovery file was produced in this lifecycle artifact.

## Status boundaries and next work

| Case | Workbook row | Full status | Coverage / remaining |
| --- | --- | --- | --- |
| QA-DASH-001 |22| Pending | open/reload/seated-to-ordered branch verified; RFI-LDK06 units/acceptance remains |
| QA-DASH-002 |23| Pending | READY qty3 observed; original qty2 and pickup/served not executed because payment-free cleanup is unavailable |
| QA-DASH-005 |26| Pending | exact READY row navigation/Back verified; BILLING/filter branches remain |
| QA-DASH-007 |28| Pending | quantity1/3, two stations and SENT/PREPARING/READY counts verified; RFI-LDK06 remains |
| QA-DASH-017 |38| Passed | full listed browser fault/recovery branches executed on three roles |

Next: confirm RFI-LDK06 and cleanable lifecycle coverage; prepare owned BILLING/filter coverage only after a cancellation path is proven. Keep financial payment/refund/sandbox cases unexecuted under the current no-payment constraint. KDS020 remains a separate F.E overflow defect awaiting deployed fix. No workbook overwrite, TXT, app change, merge or deploy.
