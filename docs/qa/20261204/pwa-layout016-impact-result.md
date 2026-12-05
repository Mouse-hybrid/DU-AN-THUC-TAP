# PWA impact on QA-LAY-016 — read-only review, 04/12/2026

## Decision

No evidence of a deployed read-before-retry fix on app `ddc59de52828e8ca1c31b5c7a176bdfe8440fe48`. Preserve QA-LAY-016 **historical Failed**, app81a2849f822c887fc0863de17b37ffb5bdcecc64, CI46888192849. Do not rerun the accepted before-send branch or the historical post-commit failure without a relevant new fix or a confirmed Expected decision. Source/local characterization is not current staging execution acceptance and does not change testcase status.

Historical finding remains narrow: browser retried position PATCH after lost committed response before a completed browser GET tables/list reconciliation; transient UI rollback then GET/refresh/reload matched. No proven duplicate or permanently stuck UI. Historical runner46887657315 used detail coordinates and is invalid for product conclusion; corrected producer050710c568e43b7aef714e0980d0dfc6f8e77881 is preserved.

## Reviewed current paths

- `frontend/src/api/tables.ts`: updateTable calls PATCH `/tables/{id}` through apiRequest with the supplied idempotency key.
- `frontend/src/api/client.ts`: PWA apiRequest adds GET overlays and eligible outbox routes. Nonqueueable writes still use requestDirect, which makes up to2 network attempts with unchanged options. No reconciliation GET is inserted in that loop.
- `frontend/src/offline/outbox.ts`: QUEUE_ROUTES excludes PATCH `/tables/{id}` and PATCH `/areas/{id}`. Open session/orders/basic service operations are queueable. Do not infer that offline layout editing is supported from the existence of outbox.
- `frontend/src/pages/AdminLayoutPage.tsx`: optimistic applyUpdate, rollback on error, deferred refresh for404/409; no network-failure GET before the inner retry. Realtime refresh is deferred while a layout save is pending.
- `frontend/src/components/AppShell.tsx`: offline `/admin` contents wrapped in disabled fieldset with network-required legend. This is a NEW PWA behavior to validate, not an AdminLayout source-absence defect.
- `frontend/vite.config.ts`: service-worker NetworkFirst, timeout4s,200-only cache for tables/areas and other permitted GETs, cache nova-api, maxAge7days. A200 browser GET may be cached during offline/slow network. A response from the service worker alone does not prove fresh origin data.
- `frontend/src/auth/storage.ts`: clearAuth requests deletion of nova-api; this review did not execute logout/cache isolation or assert its acceptance.
- Legacy QA-LAY-016 runner explicitly creates context with serviceWorkers:block. Its evidence does not establish actual PWA cache behavior. A future legacy retest and a new serviceWorkers:allow PWA branch must be distinguished.

PR168 body describes an earlier read-only phase, while the current pinned spec/tasks/source include outbox PhasesB–D. Current code and contract were read directly; no payment/outbox service-flow execution was authorized or performed in this review.

## Local characterization evidence

Pinned TypeScript modules client/storage/outbox/idempotency transformed only to remove types, resolve ESM extensions and supply the build environment placeholder. Browser globals and fetch are local doubles; no real JWT, staging authentication, service worker, React UI or business request. Four checks passed:

1. Actual isQueueable: table PATCHfalse; area PATCHfalse; open-session POSTtrue as a positive classification control.
2. Online two fake response-loss errors: PATCH,PATCH, same local key, no GET before retry, outbox entries0.
3. Online first fake response-loss then fake success: PATCH,PATCH, same key, no GET before retry, outbox entries0.
4. navigator.offline table PATCH: transport calls0, outbox entries0.

These establish source routing/retry behavior only. They do not prove a server commit, duplicate prevention, actual UI rollback, browser cached freshness or current QA-LAY-016 result. The actual staged server was only checked at public /version, /health, /ready before/after; SHA stayedddc59de, health/ready200 and database connected. No fixture/authenticated business run now. PR143 issue comments had no new Expected decision. Existing PR154 evening result remains unchanged.

## Morning selection

1. Recheck overnight main/staging/source/reviews/deploy/migration and CI before choosing a pinned full SHA. Retest016 only if reconciliation/retry changes or explicit Expected decision now establish new readiness. No retest merely because PWA merged.
2. Prioritize a NEW supplemental PWA Layout branch with real activated service worker, isolated QA3 context, one owned empty area/table and no session/order/payment: cache snapshot/reload offline, disabled admin controls/network legend, no layout PATCH queued/sent offline, reconnect fresh layout. Use authoritative coordinates only from GET tables list. Distinguish independent runner reads from browser reads and cached200 from origin freshness.
3. If eligible, test the still-unexecuted Expeditor US3 scenario3 grouping order only: later RUSH group first, two NORMAL groups FIFO. This is not the already-passed per-item KDS008 priority suite or the four-line Expeditor lifecycle.
4. Expeditor containment diagnosis only after a related deployed fix/policy change. Otherwise preserve existing evidence and complete handoff. Keep09:00 handoff read-only and all other schedules unchanged.
