# SDD ledger — plan: docs/qa/20261201/aud005/PLAN.md
Pre-flight: runner produces branch-only JSON; gate consumes exact app/QA/CI and cleanup evidence; Phase2 manifest remains untouched.
Ruling: retain full-case Skipped — safe API probes cannot establish database constraints or actual 5xx server-log correlation.
Task 1: in progress; positive and negative gate tests first.
Task 1: complete — gate positive test initially failed without checker, then 14/14 policy tests passed. Rejects promoted Pass, stale producer/build, mutation success, changed state and missing cleanup.
Task 2: implemented — fresh owned session/order/reward/payment, 8 audit write-denial probes, 3 lower-role guards, safe 404 request ID, independent reward cleanup. No 5xx induced.
Task 3: local policy suite 76/76; Node syntax passed. Await whole-branch review and staging CI.
Ruling: only the eight specified mutation probes target fresh QA audit IDs and the unsupported collection route. No external outage or intentional 5xx injection is within this run.
Final review: three important findings: item ownership before service, attribution of a CLEANING table to a later session, and stale/unrelated actor/entity audit accepted by gate.
Final: fixed — pure ownership guards reject foreign items/orders/sessions and wrong CLEANING chain; all order writes recheck ownership, send/add use expected_version; 9 guard tests RED→GREEN. Empty-session table-ID-only cancel removed; fail closed with cleanup_required if no safe cleanup exists.
Final: fixed — gate binds all five fresh UUID audits to actors/roles/session/reward/order/payment and run timestamps; 7 adversarial tests RED→GREEN. Producer preserves actor role.
Final: fixed minor — run attempt recorded in report and artifact name.
Final: Ruling: table mark-clean API lacks an atomic session precondition. Use staging CI serialization plus revalidated latest table-session audit and own closing-payment audit immediately before mark-clean; fail closed on observed interference. A concurrent external writer between check and action remains a server contract limit, not proven prevented by this API test.
Task 3: complete — 92/92 local policy/ownership checks. CI 46644502158 on QA 22ede41526132bfadbe2ceba84dbb229d5ba16ee completed success; app 4347b23 stable; eight live check groups true; order CLOSED, Q3-1 AVAILABLE, no active own ticket, own reward inactive. Exact downloaded report revalidated locally; result PASSED_BRANCH_ONLY and full-case Skipped.
Task 4: evidence JSON/gate, 12-column K:V copy file and BE evidence request prepared. User workbook and Phase2 counts unchanged.
