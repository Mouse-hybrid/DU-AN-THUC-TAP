# Layout security: QA-LAY-013 and QA-LAY-014

Pinned application: 6d911a145e1f8acf003bd1242360a362a733aa0c. Existing isolated QA branch and owned-cleanup helper from PR141 are reused; no shared branch merge/deploy.

Acceptance: workbook cases013(role read/edit matrix, UI and direct API) and014(two-way QA2/QA3 isolation, reads/writes and unchanged snapshots). Authority: merged PR139 and spec008 User Story3: TABLE_LAYOUT_MANAGE defaults to Supervisor, denied role403, cross-outlet404. PR142 is open/unmerged and is not staged coverage.

1. Add fail-closed evidence gate with negative tests for stale provenance, incomplete role/direction coverage, false unchanged checks, missing images and cleanup failures. Verify RED then GREEN.
2. API-login QA3 Supervisor/Cashier/Waiter/Kitchen and QA2 Supervisor once; stop on auth failure. Create one owned area and empty four-seat table in each outlet. Persist ownership before each POST. HTTPS and private PIN only in execution container.
3. Supervisor performs one UI position change. Each lower role reads own tables/areas, has PATCH table/area403, unchanged snapshots and denied UI layout route/menu. No session/order/payment writes.
4. In both directions, foreign tableGET404, foreign table/area PATCH404 with no fixture data in denial; lists/UI expose only own outlet fixtures. Verify all layout snapshots unchanged by denied attempts.
5. Independently cleanup both owned fixtures using original keys for uncertain create outcomes, check existing layouts unchanged, verify app SHA. Upload JSON/PNG and gate even on failure. No settings, permissions or seeded-account writes.
6. One fresh whole-change review, local gate tests/syntax/YAML checks, push isolated workflow on PR141, run live CI, inspect artifacts and deliver copy cells. Do not rerun already Passed004/005.

Review focus: two-way isolation, denied write mutation, positive Supervisor execution, cleanup after ambiguous failures, credential/PII leaks, fail-closed evidence.

Progress: specification and latest PRs checked. Implementation pending.

Verification ledger: gate stub accepted 14 invalid reports (negative tests failed as expected), then 16/16 new tests passed. A first full-suite command used the wrong cwd and discovered 0 tests; corrected to Testing_POS, full result63/63. Syntax and YAML checked. Fresh whole-change review requested; runtime pending.

Review resolution: keep bounded authorized tests on newly owned QA2/QA3 fixtures; no arbitrary foreign IDs. Fixed cancellation by aborting execution requests/browser and denying new execution requests while allowing owned cleanup; persist non-auth recovery keys/bodies before writes. Lower-role PNGs capture only loaded home headings; whole-outlet snapshot errors report no records. Non-JSON/extra-field denial bodies are rejected without publishing raw bodies. Gate rejects interrupted/error reports and cleanup errors. Seven reproducing regression failures observed before fixes; full suite71/71 after fixes. No technical finding deferred; runtime still pending.
