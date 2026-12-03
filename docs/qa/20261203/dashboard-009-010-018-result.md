# Dashboard009/010/018 followup — 03 December 2026

**PASSED_BRANCH_ONLY. No new full Passed or Failed testcase.** Full QA-DASH009/010/018 remain Pending. App before/after `b290f803f63a6251cbf7904e74adfff04b9c08f8`. Prior QA-DASH017 Passed and KDS020 Failed unchanged; no completed cases rerun.

[CI47105673416](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/actions/runs/47105673416), attempt1. QA producer `f81576dc12f548bddf2bedb0f7086d49ee8f2844`; run `QA_DASH_FOLLOW_20261203122714686` at19:27VN. Twenty-four policy checks plus four real browser DOM geometry checks passed **before credentials**; those are runner checks, not28 business testcases.

## Observed branches

| Case / workbook row | Observed execution | Remaining full-case scope |
| --- | --- | --- |
| QA-DASH009 /30 | Two NORMAL tickets; promote exact second owned item to RUSH. API start_now IDs and UI name order update; Gấp label assertion passes. Global /kitchen link contains exact owned target with Gấp. | RFI-LDK09 deadline/latest-start/urgency/FIFO/aging policy; link is global, no direct item deep link claimed. |
| QA-DASH010 /31 | READY→recall→PREPARING→READY keeps same queue ID and started_at; clears done_at on recall. Done_today delta1→0→1, in-progress0→1→0, waiter ready1→0→1. No second DONE ticket. | RFI-LDK11 attempt/timer/completion rules and refire coverage. |
| QA-DASH018 /39 | WAITER/KITCHEN/CASHIER at375×812,768×1024,1366×768: actual API/KPI match; selected heading/list/label fields show no detected clipping/neighbor occlusion. Refresh trial-click succeeds; page horizontal overflow0 in all nine combinations. | RFI-LDK07 day/shift/timezone/SLA semantics. Current UI has today-VN only, no date/shift filter; no midnight/shared-clock probe. Not a universal accessibility audit. |

The cashier UI was asserted and measured against real API before capture. Images mask financial KPI values/notes and the detail grid; metric text is redacted. No new cashier payment writes.

## Evidence limitation discovered during image review

`priority_rush_dashboard.png` was captured immediately after Back and shows loading. It is **not** visual proof of the RUSH label/order and is omitted from the delivery ZIP. Earlier live Playwright UI/API assertions established the order/label, and KDS target assertion passed; the JSON records exact IDs. No fixture rerun merely to replace the image. This is an evidence capture limitation, not a demonstrated product loading defect.

Other ten PNGs (nine responsive +recall) are useful; all eleven originals were hash-checked, decoded and visually inspected. Original artifact15718651559 SHA256 `d0e784993e7430f7f22326c9d4931e6537a224aa7e714f536976f32b8c907113`. Delivery manifest preserves hashes of included files and original artifact provenance; no raw nestedZIP or private recovery keys.

## Cleanup and blocked branches

Owned area/two tables, one session/order, two qty1 STARTER items at Bếp bánh mì. Initial active kitchen queue was empty. All ordinary cleanup actions succeeded on first pass: recall READY, void own items, cancel session/close order, archive tables and area. Dashboard/cashier counters restored; other table business/layout state unchanged; exact app SHA stable. No blocked/unapproved browser writes, payment, shared-menu/config writes, app changes, merge or deployment. Existing Copilot permissions changefe0bc359 on QA branch preserved.

BILLING is not attempted: request-billing locks the order, void rejects BILLING, session cancel requires all items VOIDED. Refire is not attempted: requires PICKED_UP/SERVED and leaves original DONE history that cannot be restored through the current allowed APIs. These are prerequisite/cleanup limits, not newly demonstrated product failures.

## Handoff

Keep RFI-LDK09/11/07 open and full cases Pending; do not add three Passed from these branches. Read existing JSON evidence before any rerun. Next useful actions are confirming Expected/policy, defining an isolated cleanup path for billing/refire, and retesting KDS020 only after a relevant fix is deployed. No workbook overwrite or TXT generated. DraftPR154 remains QA-only and unmerged.
