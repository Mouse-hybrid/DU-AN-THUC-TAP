# Dashboard followup scope — 03 December 2026

Continue user-authorized automation after QA-DASH017 Passed and counter branches completed. Main/staging still b290f803f63a6251cbf7904e74adfff04b9c08f8; no relevant deployed KDS020 fix or policy reply found. No rerun of017, prior lifecycle branches as standalone cases, or historical Layout/KDS Passed cases.

New coverage:
1. QA-DASH009(row30): two queued STARTER dishes on same station, normal→RUSH on exact owned last ticket; API dashboard start_now list and actual UI change order/label; global /kitchen link shows same owned target item tagged Gấp. No claim of a direct item deep link. Full Pending RFI-LDK09.
2. QA-DASH010(row31): READY→recall→PREPARING→READY on exact same queue ID; preserve started_at, clear done_at on recall; waiter readiness and kitchen done/in-progress counters follow, second completion does not duplicate DONE. Full Pending RFI-LDK11; refire excluded.
3. QA-DASH018(row39): three roles at375×812/768×1024/1366×768; real API/UI KPI agreement, heading/list/priority text clipping/occlusion and refresh-button trial reachability. Cashier financial regions masked before PNG capture, detail text omitted in metrics. Date/shift filters and midnight policy unsupported; full Pending unless unambiguous responsive failure is evidenced.

BILLING preflight found source guard `order.status in (BILLING,PAID,CLOSED)` rejects void; session cancel requires every item VOIDED. Refire requires PICKED_UP/SERVED and original DONE ticket history remains in day counters. No reliable complete restoration path under no-payment constraints, so do not create those states merely to reach dashboard branches.

Run one serialized staging workflow after policy/real-DOM checks, using existing secret, proven same-key create recovery and locked item note/quantity/ID ownership. One area/two tables, one open session/order, two qty1 items; initial active kitchen queue must be empty. Cleanup recall if READY, void, cancel, archive; compare dashboard/cashier/foreign-layout and table business baselines and exact app SHA. Cooperative480s cutoff, outer660+150s, job25min. Private recovery keys/token/PIN never uploaded.

Record JSON/gate/PNG/provenance/hashes and inspect images; reviewable draftPR154 only, no app changes/merge/deploy/comments, no workbook overwrite/TXT. Preserve unrelated Copilot workflow-permissions commitfe0bc359 on QA branch.
