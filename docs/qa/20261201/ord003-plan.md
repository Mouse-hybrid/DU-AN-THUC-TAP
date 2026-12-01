# P2-ORD-003 current-contract execution

App4347b23, QA base97895f2. Scope: employee request via POST /auth/approve; header X-Approval-Token voids one PREPARING item. No shared PIN/account changes. Generate one owned Supervisor and its random password/PIN; only one wrong-PIN attempt; lock it at cleanup. Read-only invalid-ID probe records Supervisor direct-override/PIN-required policy without mutating an actual item.

Steps: (1) verify current app/contract; (2) update obsolete body-PIN script; (3) check atomic denials, token entity/action/requester binding, exact-once void/audit, same-key replay; (4) serve remaining owned item, close order/release table and lock owned approver independently; (5) run isolated CI with private login secret and fail-closed report gate; (6) inspect evidence and provide workbook cells. API-only case, no fabricated UI screenshot. Expiry and lockout tests remain outside this case.

Ruling: Supervisor without header follows configured optional behavior; the missing-header denial is asserted for WAITER with no OVERRIDE permission. Do not call a valid direct Supervisor action merely to infer configuration. Do not change server config or seed PIN. Security-attempt audits are allowed; denial snapshots compare order/history/payment/tickets and business audits.

Static review corrected two false-pass gaps before CI: include APPROVAL_GRANTED audit in the private-value scan; compare complete keep-item and keep-ticket snapshots, original cancelled-ticket ID and item cardinality. No staging run attempted before these fixes.

Complete: CI46573898056/RUN-20261201041121430-P2ORD003 PASSED; all11 checks and both cleanups true, app4347b23 stable, Supervisor mode DIRECT_OVERRIDE_ALLOWED.45/45 policy tests passed. Exact current-contract B74:V74 copy block supplied; workbook/shared gate not edited.
