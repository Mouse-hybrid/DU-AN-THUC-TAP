# Evening QA review — 03 December 2026

Execution order: **1 → 3 → 4 → 2 → 4**. App pinned before/after to `b290f803f63a6251cbf7904e74adfff04b9c08f8`. No app edits, merge, deploy, shared configuration changes, or payment writes.

## Result

**QA-KDS-020: Failed — BUG-KDS-020-20261203-01.** Ticket content overflows its card; a neighboring ticket hides text. Required viewport768×1024 hides the RUSH note. Extra1440×900 hides RUSH/VIP name, ETA and note;1920×1080 hides part of a note.375/1366/1280 also have outside-card observations, which were not automatically treated as critical. Eight means field/viewport occlusion occurrences, **one defect**, not eight defects.

Reproduce with two owned tables, three queued items, RUSH/VIP/ALLERGY priority, long names and long notes, all stations visible on `/kitchen`. At1440×900 inspect adjacent RUSH/VIP cards; at768×1024 inspect the first note. Expected: table/dish/priority/time/note remain readable without neighboring-card occlusion. Actual: text crosses the card and is covered by the next card. Long allergy note is also visibly outside its card. Severity/priority proposed High; owner F.E role; Open. Do not infer a backend scheduling defect.

All18 card/button hit and trial-click checks passed across six viewports. Actual mouse and keyboard activation were tested at1920×1080 only: both200, PREPARING on the exact intended item, other items unchanged. No claim of actual action execution at every width.

## Evidence and gates

- Producer `3c0f502f33958aeef3e6abb962f5b62a9eeb6eca`; [CI47097733133](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/actions/runs/47097733133), attempt1; run `QA_KDS_UI020_20261203113800980`, 18:38VN. CI failure is the recorded product verdict; execution gate is valid.
- 13 ownership/geometry policy tests +4 real browser DOM extraction checks passed **before credentials or fixture writes**. These are runner checks, not17 business testcases.
- `evidence_valid=true`, `cleanup_pass=true`, `build_stable=true`, foreign layout unchanged, no blocked/unapproved browser writes. Owned resources: one area, two tables, two sessions/orders, three items. Items voided, sessions cancelled/orders closed, tables/area archived; queue and serving delta restored to0.
- Artifact15714003021 SHA256 `3189a36002eb0a9ffce8ab1e40ea70cd53cb49eaef6a38027bef8624b35a0d4d`; ZIP integrity and27 PNG hashes decoded/verified. Reviewed six viewport images, key card images and dashboard images. No private recovery manifest or credentials uploaded.

## Other ordered phases

1. Current main/deploy: BackendCI47090485048 and deploy job144206892907 succeeded. Deploy ran `alembic upgrade head`; health/ready/OpenAPI verified on pinnedb290. Public preflight CI47093885619 passed. New PR150 adds prep snapshot/ETA; PR153 adds role dashboards. This is readiness, not acceptance inferred from merge.
3. Mapped morning supplemental5AUTO checks to exact workbook Expected in `evening-auto-mapping.md`. No extra Passed added. QA-KDS004/012/013 remain partial/Pending; note autosave and composer scrolling are supplemental.
4. Initial read-only dashboard CI47094770458 passed: twelve4role×3view API combinations (six200/six403), anonymous401; six permitted UI renders. QA3 role/outlet claims checked using existing secrets. No fixture/business writes.
2. Actual KDS020 execution above. Natural time, no clock mock; no repetition of morning five checks or17-minute wait.
4. Final dashboard: fourteen KPI labels/values/notes match the exact API responses rendered in WAITER/KITCHEN/CASHIER UI. During owned activity: two serving tables, one queued item and two in progress; after cleanup: zero owned queue and serving delta0. Collected/refunded/net/cash counters unchanged. Full dashboard cases remain Pending where cross-outlet, payment lifecycle or RFI policy coverage is missing.

## History and handoff

Keep QA-LAY004/005/013/014 historical Passed on6d911a1; QA-KDS008 historical priority/FIFO Passed on4347b23. QA-LAY009 Pending RFI-LDK03 and010 full Pending despite verified table branches; neither rerun tonight. QA-LAY016 historical Failed on81a2849 retained. API retry client Git blob is identical to current (`5a4733ed0da20b49a0d35a9fcce9dbf337729820`), and no relevant deployed fix or Expected decision was found, so016 was not retested.

Next: F.E review/fix the KDS ticket sizing/overflow defect; retest020 only once relevant fix is deployed. Confirm remaining Layout boundary/chair and dashboard outlet policies; then execute uncovered branches with owned fixtures. Preserve build-specific history for internship handoff. No workbook overwritten and no TXT generated.
