# KDS suggested scenarios: executable QA plan

User explicitly requested autonomous Playwright execution of all five suggested scenarios and a real 17-minute wait on 2026-12-03.

## Design and execution

- Use the existing Playwright 1.63 lockfile, the reviewed application commit 96ae374d2e4bf3696e320ccd0d3a5396d124ce04, QA3 supervisor and dedicated uniquely named area/tables.
- API creates isolated fixtures; browser performs menu selection, quantity edits, sending, KDS rendering and kitchen actions. Separate browser contexts are not separate physical devices.
- Five separately recorded business scenarios: three-table starter batching with an immediate stew; 25/8-minute mains with 17 minutes of real elapsed time; dessert before and after actual main completion; unsaved note survives quantity autosave; real wheel scroll reaches the final line in a long order.
- No clock mocking, menu edits, payment requests, existing-table writes or production deployment.
- Check algorithm timestamps and exact owned table/order/item identity alongside UI labels; prevent cross-order/station substitution and unrelated batching.
- Collect JSON, screenshots and Playwright HTML. Disable traces, video, saved browser auth and request body logging.
- Cleanup only owned resources: READY -> recall -> void, other active items -> void, session cancel, tables and area inactive; verify empty owned queue, closed orders, inactive resources, unchanged non-owned layout and stable application SHA.

## Implementation tasks

1. Add policy tests before implementation: owned-write allowlist, foreign IDs and dangerous payment paths rejected, exact batch membership, 17-minute server timestamp delta, and missing/duplicate queue entries rejected.
2. Add minimal shared policy module and run its Node tests; no credential required.
3. Implement isolated Playwright runner and narrowly scoped config with one wrapper and five named steps/results, a bounded real-time poll and guaranteed finally cleanup.
4. Add branch-only push workflow using existing private S2_STAGING_PIN on the staging runner, concurrency group staging, 30-minute job budget and artifacts without credentials.
5. Verify syntax, Node policy tests and Playwright test discovery locally; run actual staging UI through Actions. Report business outcomes separately from policy checks and cleanup.

## Review focus

- Ambiguous POST responses: retain idempotency keys and recover only owned fixture creates, before cleanup.
- Partial initialization and test assertion failures: independent cleanup and evidence saving.
- READY items cannot be voided directly: recall first; never fabricate payment.
- Batch metadata from unrelated tables: classify environment interference rather than false pass.
- Delayed render after deadline: observe natural refresh first, record explicit refresh separately; do not replace a natural-refresh failure with a pass.
