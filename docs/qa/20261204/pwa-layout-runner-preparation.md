# AUTO-PWA-LAYOUT — runner preparation, 04/12/2026

Status: PREPARED_NOT_EXECUTED. No staging authentication, fixture or business test in this preparation turn. No full testcase upgrade; QA-LAY-016 retains its historical Failed result. Existing schedules, app/main and workbook remain unchanged.

## Scope

QA-only runner on draftPR154. One ephemeral Chromium context with real service worker enabled; only an owned empty area/table for a future authorized run. Warm actual cache2,2, verify native admin offline lock and a new worker-served owned GET after offline reload; do not force a disabled room tab. One guarded runner API discriminator2,2→4,3 while the browser is offline, then reconnect and explicit reload. Freshness requires matching worker-origin and page responses containing the exact owned ID/coordinates, plus UI/list agreement. This does not assert automatic reconnect reconciliation or retest016.

All browser network mutations are blocked; request-event telemetry also records POST attempts answered synthetically by a worker. Only exact own API create/move/archive payloads are registered. Table detail verifies identity/empty, coordinates come from tables list. No sessions/orders/payment/menu/config writes. Public records contain hashes of foreign layout/business/three dashboards/finance/queue/menu/stations, not raw metrics. Screenshots are limited to two known files and masked; private recovery/key/token/PIN never uploaded.

## Recovery and review

30 local Node controls passed at preparation. Full syntax and workflow-disabled checks passed. The fresh whole-change review found nine initial Important issues; fixes added for sticky interrupted-create ambiguity, GET reconciliation before archive retry, atomic reports and ledger-only cleanup recovery, exact pre-move origin, sticky observed baseline/SHA drift, a distinct offline-reload request epoch, synthetic-worker mutation telemetry, a separate preparation concurrency group, and exclusive original-ledger reservation. Definite first-response application rejection remains distinct from an unknown committed result. Cleanup-only never creates a new intent. Table archive receipt follows actual TableOut (no is_active field); active-list absence is required after archive.

Follow-up review also caught a parseable stale public report suppressing required cleanup; private ledger completion now controls skipping, malformed public collections fall back to ledger cleanup, and evidence stays blocked. Two regression controls cover these cases.

CI47377168896, attempt1, producer2a9c2c68c8c2f8ce5256631776361633603c3c9a: success. Preparation job145195242730 passed all30 Node controls and real Chromium localhost SW controls (activation/control, cached offline GET, distinct fresh worker-origin/page GET after reconnect, blocked page/worker network POST, synthetic-worker POST attempt telemetry). Local server received0 POST. Live job145195641799 was Skipped. Browser control result explicitly records production_acceptance:false. The local executable wrapper has no browser binary; browser checks ran in CI Playwright1.63.0 image, not locally. Local transport doubles test runner behavior only. See paired JSON for provenance and SHA256 source manifest.

[CI preparation passed](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/actions/runs/47377168896) · [DraftPR154](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/pull/154). No authenticated staging run, no fixture, no product status change. Existing npm lockfile audit notices were observed during install; no dependency/app changes or audit investigation in this preparation scope.

## Activation

`pwa_layout_config.json` remains disabled with null app SHA/request ID. Preparation CI has no staging secret and uses a separate concurrency group. The future live job has shared `staging` concurrency with cancel-in-progress:false, and can activate only on a changed enabled config with a new request ID and attempt1 after successful preparation. The main CLI additionally requires --execute and OWNED_EMPTY_LAYOUT_ONLY consent. Any original ledger blocks a second execution; recover it, do not create a fresh fixture.

Before enabling: refresh main/PR/CI/deploy/migration, health/ready/version through allowed channels, exact role/outlet and scope/cleanup readiness. Source main advanced fromddc59de to01dab8307242c8c1eabf51aaee6732a1df26d26b while preparing (PR172/173/174). These frontend changes do not provide execution acceptance or automatically fix016. No staging build selected tonight.
