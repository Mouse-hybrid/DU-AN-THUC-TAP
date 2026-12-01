# QA targeted retest 2026-12-01

Application SHA: 4347b23e03ba3b5e24d90034cf8bfc79649cb3dd. QA base: ONLY_TESTING 1899c93.

1. Review QR-008 existing owned-fixture implementation and current contract. Use all three token-bound tables; unsupported order-ID routes are only diagnostic probes. Record supported full-case coverage explicitly.
2. Add ORD-001 API execution: two authorized clients, matching and stale versions across order mutation endpoints, current_version in conflict responses, idempotent replay, stable items/versions/ledger/audit, owned cleanup.
3. Add a fail-closed evidence validator and positive/negative policy tests before implementation. Require exact build, current CI run, all checks, both cleanups and three real PNG evidence files.
4. Add one isolated-branch push workflow on the existing staging runner, with staging concurrency, private S2_STAGING_PIN, bounded processes, sanitized artifact upload even on failure. Do not deploy or merge.
5. Run the two cases serially, inspect actual reports and PNGs, and return copy/paste workbook results only when complete.
6. Prepare acceptance criteria and open decisions for table layout, role dashboards and per-item preparation-time scheduling. These are proposed designs, not implemented or accepted business scope.

## Execution ledger
- Existing baseline worktree had an unrelated dirty gate manifest. New isolated branch created from immutable QA base; original files left untouched.
- Local PIN and gh auth are absent. Use the already authorized GitHub Actions secret on the runner; never retrieve or print it.
- Ruling: retain supported token-scoped QR contract. Passing QR-008 requires full three-table API/UI isolation and cross-outlet denial, not a nonexistent public order-ID API.
- Validator RED: 7 policy tests failed before its implementation. GREEN: 26/26 combined existing SIT, Phase 2/UX and targeted policy tests passed; two further duplicate-evidence checks passed (9/9 targeted). JavaScript syntax, YAML parse and whitespace checks passed.
- Static review corrected the Payment v2 envelope assertion, removed unsupported-route status from the supported QR gate, added owned-item verification and retained-key create reconciliation. SIGTERM reserves cleanup time; ownership checkpoints contain no tokens or PIN.
- Existing authorized staging uses the configured HTTP origin; this QA change does not alter infrastructure or credentials.
- Business run 46558440999 produced PASSED for QR-008 and ORD-001 with cleanup and stable 4347b23. Host validation failed because Node is container-only on the staging runner. Fix validation to use the pinned Docker image; an explicit evidence-only recovery downloads that original artifact and preserves its CI run and QA SHA. It does not repeat business writes.
