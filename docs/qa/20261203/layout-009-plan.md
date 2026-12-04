# QA-LAY-009 — boundary execution on96ae374

Execute the existing Pending testcase using owned empty QA3 fixtures. Current application contains PR144 dynamic area dimensions and table shapes, plus PR145 kitchen changes. Pin96ae374d2e4bf3696e320ccd0d3a5396d124ce04 before auth/writes and after cleanup. Do not rerun earlier Passed cases or016 without a relevant fix.

## Contract and classification

Area dimensions: cols8..40,rows6..30; default20x12. Table coordinate schema remains0..1000. Current _ensure_spot_free checks overlap but does not bound the table against area.cols/rows. UI snapAt rejects drops outside canvas and cellOf/moveTableTo clamp by footprint. These are separate observable contracts. RFI-LDK-03 and the workbook's no-unreachable-position expectation are not silently closed. Result is PARTIAL / testcase Pending when verified branches complete; API acceptance outside the visible area is recorded as a policy gap, not hidden or promoted to full Passed.

## Matrix

1. RECT4(2x2), default20x12 and own resized23x15: a real positive drag confirms instrumentation; outside-left/right/top/bottom drops preserve position and send no mutation; arrows at(0,0) and(cols-2,rows-2) preserve boundary coordinates with no mutation.
2. API PATCH pos_x/pos_y=-1 or1001 returns422 with unchanged own snapshot.
3. Schema boundary1000 for both axes: record actual HTTP and server coordinates, then immediately restore the owned empty table to(2,2). No shared table is touched.
4. Footprints RECT4=2x2,RECT10=6x2,RECT10 rotated=2x6,ROUND12=4x4,STOOL1=1x1: exact edge placement accepted; probe one cell beyond area x/y within schema and record acceptance/rejection, restore immediately. STOOL remains a table entity; do not claim an independently linked chair model.

## Safety and evidence

Reuse existing cleanupOwned and exact-role/outlet verification. Context-wide browser write guard starts before UI login; only one exact login and one planned positive-control positional PATCH can be forwarded. No session/order/payment, resize of shared areas, seed or permission changes. Direct API mutations use only the one recorded fixture ID and planned payloads; ambiguous creates retain private idempotency recovery keys. Public errors contain fixed codes, not order/session assertion diffs. GET tables list supplies positions/shape; detail supplies identity and empty-state verification. Snapshot unrelated active layouts including dimensions/decor and compare before/after. Screenshot only owned canvas; no mask over the inspected table. Record app/QA/run/attempt, UI attempts, statuses, snapshots, hashes and cleanup. Require original image bytes and reject any fake full Passed claim.

## Steps

- [x] RED/GREEN Node policy tests: initial23 failures, then review regressions RED/GREEN;85/85 relevant Node policy/cleanup tests pass.
- [x] Implement runner and branch-scoped staging-serialized workflow using existing private secret only at execution time; syntax and YAML/artifact allowlist validated.
- [x] Published isolated draft PR146. Initial47007349450 Blocked by old accessible label before boundary execution; corrected producer464b436 ran47007745116 successfully as PASSED_BRANCH_ONLY on96ae374.86/86 Node policy checks passed in final CI. No full Passed promotion.
- [x] Original artifact SHA256011746138b4eead1fb76f87d87d6c6e2aa228cebb1e2a3aa070d92acbc1140f9 verified; all4PNG CRC/hash checked and visually reviewed. Cleanup+stableSHA true. Saved QA_LAYOUT_009_20261203.zip and full TSV K12:V12 in QAQC_Copy_Layout_009_20261203.txt. Historical case statuses preserved.

## Review decisions

Initial live CI47007349450 was Blocked by the old accessible-name prefix before any boundary operation; cleanup_pass=true and stable96ae374 verified. PR144 changed RECT labels to "Bàn vuông / chữ nhật CODE,4 chỗ". Selector regression observed RED then GREEN; the corrected runner uses the current exact owned label. This initial run is runner-only evidence, not a product failure.

API acceptance at1000 and one cell beyond visible footprint is an observation of the pinned source contract, not an approved new Expected. Full testcase remains Pending RFI-LDK-03 even when the branch gate succeeds. Client drop checks prove an on-screen owned start, real active drag and release over a non-null neutral element. Node API writes are limited to enumerated fixture paths and exact planned bodies/statuses. All POST create/replay bodies are identity-validated before their IDs can be reused. Every PATCH checks empty ownership immediately before sending; every external-position probe restores independently in finally and records its restore trace/snapshot. Product observations are fixed issue codes separate from unavailable prerequisites. No payload containing real orders/session or raw exception diffs is published.
