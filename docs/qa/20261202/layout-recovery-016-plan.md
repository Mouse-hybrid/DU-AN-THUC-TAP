# QA-LAY-016: recovery after browser network failure

User authorized execution on 02/12/2026 after approving the sequence: verify staging, QA-LAY-016, then QA-LAY-009 and the table branch of QA-LAY-010. This change implements only 016. Existing Passed cases are not rerun.

## Design and scope

Reuse Playwright, private QA3 Supervisor secret, a new owned empty area/table, isolated checkout and the repository's staging concurrency group. Keep application code and shared settings unchanged. A browser-only request/response fault is preferable to disrupting the staging service. API-only simulations would not establish UI behavior.

Verify /version before authentication and pin SHA 81a2849f822c887fc0863de17b37ffb5bdcecc64 for the full run. Backend CI46882695621 completed successfully including deploy, migration and post-deploy SHA verification during implementation, so the earlier contemplated fallback to6d911a1 was removed. Recheck the SHA after cleanup. No fixture writes if version or secret is unavailable.

1. Abort the owned position PATCH before forwarding, including the client's bounded automatic retry. Require visible error, unchanged server state, reconciliation through reload, and a successful user retry.
2. Forward one owned PATCH, verify HTTP200 and committed server coordinates, then abort its browser response and its retry. Observe the real client's timeline: automatic retry before a completed browser GET of the table/list is a failure of the workbook's read-before-retry expectation. Record this separately from test-runner verification reads. Restore connectivity, reload and reconcile the same table identity and coordinates.

Only owned positional PATCHes are permitted in the authenticated browser. Block all other UI writes. No session/order/payment writes. Snapshot unrelated table/area layouts, verify empty fixture before every successful write and before cleanup. Soft-delete only the run's empty table and area; preserve idempotency recovery keys in a private local file excluded from artifacts. Upload redacted JSON and scoped PNGs only.

## Implementation plan

- [x] Write Node regression tests that reject false Pass, missing branches, app/QA/run mismatch, missing cleanup, wrong coordinates, forbidden writes and missing image evidence. Initial RED:28 failures; checker GREEN. Review regressions stale reads/abort linkage/UI trace also RED then GREEN.
- [x] Implement a fail-closed report checker, a body-safety predicate and Playwright runner using existing cleanupOwned. Record both branch results even when product assertions fail, then always clean up.
- [x] Add a branch-scoped workflow with staging serialization, credential-free installation/policy tests, exact checkout provenance and always-upload evidence.45/45 Node tests passed, including Blocked CLI classification; syntax and YAML/artifact allowlist checked.
- [ ] Publish on an isolated QA branch targeting ONLY_TESTING; run live CI once; inspect report, cleanup, provenance and PNGs. Product failure must remain Failed, prerequisite failure Blocked, and missing evidence never Passed.

## Review focus

Automatic retries versus completed browser reads; abort after a confirmed server commit; rejected fixture creation and independent area cleanup; secret/recovery-key exclusion; SHA changes; unexpected write bodies or foreign fixture IDs; stale screenshot/UI positions.

## Review decisions and verification

First live run46887657315 completed owned cleanup and stable81a2849 but is INVALID_FOR_PRODUCT_CONCLUSION: GET table detail omits layout coordinates, so the runner's snapshot incorrectly used null coordinates. Original raw report/artifact retained. Browser/list trace showed successful user retry to(3,2). Corrected coordinate snapshots to use GET tables list, keeping detail only for identity/occupancy. Regression reproduced RED then GREEN;46/46 policy/cleanup tests pass. Next run uses a new owned fixture only after the first cleanup was verified.

Independent pre-publication review found material gaps in context-wide guarding, GET start attribution, linked raw traces, ambiguous creation outcomes, error privacy and Blocked classification. Fixed them before live execution. Review regression tests were observed RED then GREEN;45/45 local policy and cleanup tests pass. Runner syntax and workflow structure checked. No product code changed.

The pinned client.ts source makes at most two attempts for network errors. Two injected failed attempts are the version-specific execution prerequisite, not a universal product requirement. A changed no-resend behavior is Blocked for scope reconciliation, never Failed solely for its retry count. First-branch failure blocks the post-commit branch when its independently verified empty(3,2) UI/server prerequisites have not been established. Reports initialize both branches explicitly.

Ambiguous create HTTP outcomes remain recoverable by the original idempotency keys. Cleanup may accept an HTTP200 replay but still verifies exact owned name/code/area and empty state before soft deletion. Unresolved outcomes remain cleanup-unknown and preserve the private recovery file. Occupancy/cleanup errors use fixed public codes; no order/session assertion diff is uploaded.
