# QA-LAY-004 / QA-LAY-005 execution

Application: `6d911a145e1f8acf003bd1242360a362a733aa0c`.
QA baseline: `788f68674f54d5ad6617799b2f77c6b8dba1ff3c`.
Scope: admin Layout position persistence and moving an already placed empty table.
Reference: `specs/008-layout-nha-hang/spec.md` at the application SHA and the two existing workbook cases.

1. Add a fail-closed report validator and negative unit tests. Verify failures before implementation, then pass the suite.
2. Add an isolated Playwright execution script. Pin staging before writes; create one uniquely named area/table via API fixture setup. Use real mouse drag, automatic Supervisor login in two independent browser contexts, reload and API reconciliation. Record PNG hashes, application/QA SHA and CI provenance. Never create sessions, orders or payments.
3. Cleanup only the owned AVAILABLE/session-free table and empty owned area; verify both absent from active lists. Check other table layout records unchanged. A hidden table remains readable by ID in this backend; active-list absence is the deletion assertion.
4. Add a staging-concurrency workflow on the isolated QA branch, using the existing PIN secret. Always validate and upload JSON/PNG, including failures. Publish a draft PR to ONLY_TESTING; do not merge or deploy.
5. Review the whole change, execute CI, inspect artifacts, then provide workbook K:V copy text from actual results.

Shared interface: producer and validator require exactly QA-LAY-004/005, explicit true checks, artifact hashes, provenance, stable pinned build, two independent logins, expected layout-only writes and complete cleanup.
Review focus: ambiguous POST outcomes, cleanup ownership, pointer coordinates, unexpected UI writes, stale/partial evidence, leaked credentials.

Progress: isolated QA branch created; BE contract and UI handlers reviewed. No runtime result yet.

Verification ledger:
- Validator red: empty implementation accepted 11 invalid reports; 11 negative tests failed as expected.
- Validator green: 12/12 tests passed. Full existing Node gate suite plus new tests: 38/38 passed.
- Script syntax and YAML structure validated. Application main remains 6d911a1.
- Runtime CI still pending. Fresh whole-change review requested before publication.

Final review fixes: independent area cleanup on rejected/unknown table creation; persisted fixture identity before writes; complete PNG CRC/decompression and per-stage naming; position/identity snapshots; positive loaded-tab condition for cleanup screenshot; HTTPS staging; dependency installation isolated from PIN. Nine regression failures observed before fixes; 47/47 Node gate/cleanup tests pass after fixes. No review findings deferred.
