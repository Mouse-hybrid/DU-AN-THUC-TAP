# AUTO-PWA-LAYOUT runner preparation

User authorization: prepare runner and local checks only tonight; no staging fixture or authenticated execution. Existing plan: docs/qa/20261205/morning-auto-plan.md, spec009 US1/admin-offline rule. Keep QA-LAY-016 historicalFailed and all accepted branches unchanged. Native isolated QA files only, publish to existing draftPR154 with fresh remote-base SHA lease. Do not alter app/main, merge, deploy, schedules, workbook or diary.

## Tasks and interfaces
1. RED→GREEN pure policy/acceptance tests: disabled default, explicit reviewed config+consent+attempt1, exact own writes, list-coordinate identity, sticky ambiguous receipts, origin-vs-worker cache proof, no false acceptance. Config gate feeds API harness; browser proof feeds move guard and acceptance.
2. Implement one-empty-area/table API harness: exact original intents/keys, safe receipt validation, bounded recover creates/cleanup every pass, original-ledger cleanup-only resume, atomic private/report writes. No session/order/payment/shared config/menu writes. Baseline foreign layout/business/three dashboards/financial/durable queue/menu/stations. Coordinates from list; detail identity/empty only. Interruption after archive must reconcile by GET before retry.
3. Implement Chromium serviceWorkers:allow runner: real activation/control, same-origin read-only guard for page and worker requests; cache warm(2,2), offline reload, native disabled admin controls/banner/outbox0, independent own API move(4,3) while browser offline, reconnect origin+page GET/UI(4,3). Record only own coordinates and safe path/method/status/owner, never headers/tokens/foreign payload. Freshness requires observed worker-origin response AND page response with new content; fromServiceWorker200 alone insufficient.
4. Add local loopback SW control test, never staging: real worker cache/offline/reconnect and worker-origin mutation guard with server receiving zero POST. Test infrastructure, not production acceptance. Local binary unavailable here; run loopback controls on credential-free CI browser image. Pure checks run locally first.
5. Workflow defaults disabled. Push source runs preparation checks only, no secret/live job. Future live job requires a changed config with enabledtrue, new request_id, full reviewed app SHA, mode OWNED_EMPTY_LAYOUT_ONLY and attempt1. Main runner also needs --execute + matching consent. Re-run attempt must not create another fixture. Graceful stop and always cleanup-only original ledger. No live enable in this preparation.
6. One fresh whole-change review; fix important findings with regression checks. Publish QA files/configdisabled via SHA lease, inspect prep CI and confirm live job skipped. Document Prepared/NotExecuted, no testcase Passed. Update plan instructions for future task, not task schedules.

## Review focus
Secrets/artifact allowlist, worker-owned mutation bypass, stale cache treated as origin, default CLI networking, duplicate executions, wrong resource adoption, opaque408/499 receipts, archive lost-receipt resume, cancellation budget and incomplete proof accepted as Pass.

## Rulings
- Native Git API branch/mirror isolation is already authorized and used in this workspace; do not reset the user's unrelated local checkout.
- Preparation CI contains only local/loopback controls, no credentials. Live config remains disabled tonight even if source/staging moves.
- App source/ref review at start ddc59de; execution pin is populated only after the morning review. A source change alone never upgrades016 or triggers a live job.
