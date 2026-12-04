# P2-AUD-005 isolated API branch evidence

Base: ONLY_TESTING 788f68674f54d5ad6617799b2f77c6b8dba1ff3c.
Application: staging 4347b23e03ba3b5e24d90034cf8bfc79649cb3dd.

Source case: fresh payment/table/reward audits have actor/time/entity; users cannot edit/delete audits; system errors remain traceable. No existing evidence authorizes a full Pass for database immutability or system-error logging.

1. Add a fail-closed report gate and negative policy tests (RED then GREEN).
2. Create one owned QA3 session/order/item and FIXED reward. Apply/remove reward; service item, request billing and record full CASH through Payment v2. Read fresh audit rows.
3. PATCH/DELETE only the audit collection and IDs just created by this run. Require denial and unchanged audit/order/payment/reward snapshots. Observe request ID on a safe 404, not a forced system error.
4. Independently clean owned order/table and reward; no shared config, staff PIN, or pre-existing business fixture changes. Fail CI for missing checks or cleanup. Keep P2-AUD-005 Skipped and label branch PASSED_BRANCH_ONLY.
5. Run on secret-enabled staging runner. Review JSON/gate; retain exact app/QA/CI provenance. Deliver evidence and copy text; do not update user workbook or Phase2 pass count.

## Review focus
Cleanup ownership and lost response handling; no shared fixture adoption; no unsupported full Pass or 404-as-DB-proof; credential exclusion; evidence/provenance completeness.
