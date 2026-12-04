# QA-DASH-006 / QA-DASH-015 / QA-KDS-020 — one isolated CI run

Base QA: ONLY_TESTING 788f68674f54d5ad6617799b2f77c6b8dba1ff3c. App pinned 4347b23e03ba3b5e24d90034cf8bfc79649cb3dd.

User authorized execution of the three case IDs. Current new-feature prerequisites are absent: no separate role dashboard acceptance/mapping; no per-dish ETA contract. Execute the available existing UI/API branches, preserve these blockers and full-case Not Executed; never silently substitute elapsed SLA for ETA or an order bill for a new dashboard.

1. Add report gate and negative tests; exact fixture menu/quantity recipe and ownership guard tests.
2. Log in four QA3 roles privately; select two mapped station menu items plus required modifiers whose quantities total 315000. No existing menu/config changes. Open one owned session/order and create one own percent reward. Check station UI tabs against exact API ticket IDs; three PNG.
3. Check one allergy-note ticket at 375x812, 768x1024 and 1366x768; table/item/note/timer/action, horizontal text geometry and Tab focus. Record absent ETA/priority-label separately, do not invent full case Pass. Three PNG.
4. Service only the owned items by API; request billing. Cashier UI apply/remove owned 10% reward; payment panel total/remaining 315000→283500→315000, no page reload/payment and exactly two reward writes. Three PNG.
5. Independently clean the order/table and reward. Check only owned identities before writes; latest table-session audit + closing payment chain before mark-clean; fail closed on observed interference. Final table PNG.
6. Gate fail-closed, upload sanitized report/gate/PNGs only, reserve cleanup time. Run on existing staging CI secret. Review downloaded evidence and prepare direct chat copy blocks; no workbook/snapshot edits or merge.

Review focus: exact station-to-UI IDs; integer money; no false full Pass; only owned writes/cleanup; privacy in PNG; stale response/selector behavior; image/provenance verification.
