# Auto QA plan — morning05/12/2026

Scope is new/affected Layout/PWA/Expeditor branches only. No replay of accepted business scenarios to increase counts/change images. Read `docs/qa/20261204/pwa-layout016-impact-result.{md,json}` and `expeditor-live-visual-result.{md,json}` on current draftPR154 before creating any fixture. Current known QA results head bdb2fdf19d5170a81b37de1db4db022b94a7bd52 is historical; fetch fresh remote head and preserve other/bot changes via SHA lease. Main/staging reference ddc59de52828e8ca1c31b5c7a176bdfe8440fe48 is not a future live assertion.

## Execution update — morning05/12

Read `docs/qa/20261205/morning-pwa-layout-result.{md,json}` first. Actual owned PWA CI47468517799 was Blocked in WARM_CACHE and fully cleaned with baselines/SHA stable onb51b1af234e8e65f7180d8f61accc0d4034fa8e2. The generic phase error alone is not a product conclusion. Independent public no-login/no-fixture Chromium diagnostic CI47469212821 confirmed generated/real worker cache missing index.html and JS/CSS; offline navigation ERR_INTERNET_DISCONNECTED. Diagnostic CI success means collection succeeded, not PWA Passed. Config is disabled and used request ID retained. Do not create another PWA fixture until a related deployed fix or meaningful diagnostic/contract change; never replay the used ID/attempt. Keep QA-LAY-016 historical Failed; no retry-client/Expected change was found. No accepted business branch was rerun.

Next: prepare/review the missing Expeditor multi-group runner for US3.3 (A NORMAL older, B NORMAL newer, C RUSH => C,A,B), with complete original-ledger cleanup. Current accepted helper is single-table/four-active-line-specific and must not be run as the three-group test. This is a QA coverage prerequisite, not a product defect. Preserve Expeditor visual finding, RFI Pending statuses and all prior history. One05/12 actual-work diary paragraph already delivered with the morning result; do not repeat or rewrite it. Schedules unchanged.

## Prepared runner available — 04/12 evening

Read `docs/qa/20261204/pwa-layout-runner-preparation.md` and the latest preparation CI first. Runner: `qa/automation/Testing_POS/scripts/qa_pwa_layout.mjs`; workflow: `.github/workflows/qa-pwa-layout-prepared.yml`. Config is deliberately `enabled:false`, `app_sha:null`, `request_id:null`. No live fixture was authorized for the preparation turn. A preparation push must only run credential-free Node and localhost real-worker controls; the live job must be skipped.

Before a future authorized execution, repeat build/deploy/active-run review and read all new docs; only after checks/review pass, make a config-only commit with `enabled:true`, mode `OWNED_EMPTY_LAYOUT_ONLY`, a newly reviewed full deployed app SHA and a fresh `QA_PWA_...` request ID. A source-only push, unchanged request ID or run_attempt>1 cannot activate live. Do not re-run an enabled commit to create another fixture. Existing ledger means cleanup-only recovery with original keys/IDs; never replace it or choose another output folder to replay the same request. Keep schedules unchanged.

The runner proves cached owned GET after offline reload and disabled native controls. It does not force a room tab disabled by AppShell. Freshness scope is reconnect **then explicit reload**, worker-origin + worker-served page response and UI4,3; it does not prove automatic reconciliation or upgrade QA-LAY-016. Preparation local tests/loopback results are infrastructure checks, not staging testcase Passed. Latest source-only main review moved to01dab8307242c8c1eabf51aaee6732a1df26d26b(PR172/173/174, table/detail/mobile/scroll hints); this is not a live deployment pin. Review current deployment and changes again before selecting SHA.

## Priority1 — prerequisite and Layout016 decision

Review full branch/PR/CI/deploy/migration and RFI updates, /version via allowed channel, health/ready, fresh QA3 role/outlet and exact full SHA before/after. Check active/queued jobs and docs before fixture; no duplicates. Use concurrency group staging,cancel-in-progress:false. If no related reconciliation/retry fix or confirmed Expected change, preserve historical016 Failed and skip its already-executed lost-response branch. If a real relevant change is deployed, prepare only affected retest with browser GET completion/origin data distinguished from runner/cache; old runner must be adapted/reviewed, not run blindly. No duplicate/permanent-stuck claims without evidence.

## Priority2 — new real PWA Layout branch

Read current specs009/admin-offline rule and source, prepare a QA-only runner/checker with local policy checks/review before secret. New ephemeral browser context with serviceWorkers:allow. Verify real service worker activation/control; do not substitute blocked/mocked worker. One run-owned empty area/table, original-key create recovery and guarded coordinate writes/cleanup only; no session/order/payment/menu/config/PIN write.

Warm actual area/table cache at known list coordinates(2,2), confirm own ID. Take browser context offline without disrupting server/network services. Reload cached layout and verify same snapshot/ID; offline banner and disabled admin fieldset/controls with network-required message; attempts must not send or enqueue an owned layout PATCH. Outbox entries must remain unchanged/empty. Do not force an event through disabled UI to manufacture a write.

Optional controlled freshness discriminator: while browser offline, update only that owned empty table through runner API to a distinct allowed position(4,3), after identity/empty check. Offline browser must retain the earlier cached snapshot; after reconnect a fresh browser GET/UI must match authoritative GET tables list(4,3). Distinguish cached200/fromServiceWorker from actual freshness: worker may proxy fresh network too. Record browser request/response timeline/returned owned coordinates; independent runner verification is not browser reconciliation. If worker/freshness instrumentation is not established, mark affected coverage Blocked rather than Pass. No service shutdown/Redis stop or clock change.

Close only this ephemeral worker/cache context after confirming no pending writes, then owned cleanup with bounded receipt reconciliation and GET verification. Verify all foreign layout/business, financial/dashboard/queue baselines and app SHA unchanged. Real PWA browser branch is supplemental; no full016 status upgrade from it.

## Priority3 — remaining Expeditor grouping order

If no newer run already covers it and current contract/rights/cleanup are ready, prepare three owned table groups: older NORMAL A, newer NORMAL B, later RUSH C. Expected Expeditor group order C,A,B. Check exact group session/order/item identities and UI/API order. This is a NEW group-order branch, not per-item KDS008 or prior four-line lifecycle. Do not extend to VIP-vsALLERGY policy ambiguity, refire/pickup/served/BILLING/payment. Prove current approval cleanup capability via CREATED pilot/DELETE fallback before sending, use version-bound send and no-foreign-merge/order/paid cancel guards. Reuse current guarded recovery patterns, never guess PIN or change settings.

## Priority4 — fixes/handoff

Retest Expeditor border overflow only after related fix/policy change. Existing functionalCI47329495134 accepted four-line/two-station0/4→1/4→4/4; visualCI47330750184 confirmed count13.71875px/status3.71875px beyond border with no clipping/occlusion; initial47330359921 only runner preflight. Preserve KDS020 historicalPassedab73, LAY017Passedfe70, all earlier accepted/Pending/Failed histories. Handoff09:00 remains read-only; do not change its schedule or trigger any payment/load/SIT rerun.

## Delivery and limits

Only owned ID/payload mutations, existing S2_STAGING_PIN secret in Actions, no PIN/JWT/idempotency/private recovery upload. Cooperative deadline plus cleanup budget, graceful stop and original-ledger cleanup-only resume. Do not adopt by same session/menu alone; exact IDs/note/quantity required. No app changes, merge/deploy, DB writes or messages/comments to others. QA-only draft PR/docs allowed. RecordJSON/gate/PNG/provenance app/QA/CI/attempt, verify ZIP/PNG hashes and inspect images, mask finance/foreign data. Source/local checks are not staging acceptance. If blocked/no new eligible scope, finish read-only handoff instead of forcing writes. No TXT/workbook overwrite; copy updates directly into chat and append Execution LogA:M only for actual runs. No old-workbook totals. Do not resend04/12 diary; at most one05/12 actual-work paragraph at final completion, never projected work as done.


