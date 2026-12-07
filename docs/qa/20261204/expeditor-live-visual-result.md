# Expeditor real lifecycle and new visual diagnosis — 04/12/2026

App pinned before/after both runs: `ddc59de52828e8ca1c31b5c7a176bdfe8440fe48`. Existing accepted Layout/KDS/dashboard/role branches were not rerun. No full workbook testcase upgrade; no totals inferred from the old workbook.

## Real business branch: PASSED_BRANCH_ONLY

CI https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/actions/runs/47329495134 , attempt1; producer `7b29029ef80132870cdcb17387b0abb64c2756fd`; run `QA_EXPO_LIVE_20261204115543700`. Ten new runner ownership/cleanup tests passed before credentials, including actual wire/execute sandbox recovery for408/503, original-key replay, PIN-required CREATED fallback and restart after table archival. These are helper checks, not product testcase counts.

Known QA3 Supervisor/Kitchen identities, outlet and required live permissions verified. Public version/health/ready HTTP200, staging, database connected. One owned area/table/session/order. CREATED pilot void200 established Supervisor cleanup capability on this run; no PIN guessed/set/reset. Pilot remained VOIDED and excluded from Expeditor. Four active distinct menu lines, quantities1/2/1/3, two existing active stations, NORMAL priority. Send bound to observed order version4, receipt confirmed exactly4 queue entries. API actions changed status; Playwright compared the real Expeditor UI and actual REST/queue.

| Checkpoint | Active line states | Ready count |
|---|---|---|
| SENT | Four SENT |0/4|
| PREPARING | Four PREPARING |0/4|
| PARTIAL_READY | Only quantity2 line READY |1/4|
| ALL_READY | Four READY |4/4|

Each checkpoint matches exact session/order/item/menu/note/quantity, station and queue state. Expeditor counts four lines despite seven portions. A GET whose request timestamp follows the actual refresh click was observed at each checkpoint; no exclusive causality claim over simultaneous polling. No HTTP response mocks in this business run. No cooking UI-button, priority/FIFO, pickup/served, refire, billing, payment or real17-minute timing acceptance.

Owned cleanup succeeded pass1: READY→recall→PREPARING→void, all5 stored lines VOIDED including pilot; session/order CLOSED, table AVAILABLE with no current session/orders, active table removed and owned area inactive. Four queue DONE entries recalled/voided and absent from active+DONE reads. Expeditor own group absent. Closed order/VOIDED audit history retained by supported API, not deleted from database. All27 business/cleanup requests had successful first receipts; no live lost-response injection. The always cleanup-only fallback was not needed. Browser mutation attempts0. Before/after hashes equal for foreign layout/business, three role dashboards including financial data, active+DONE queue, Expeditor, menu and stations. SHA stable.

## Visual branch: FAILED_VISUAL_BRANCH_BROWSER_FIXTURE

Review of the four original real-card PNGs found cropped labels at the card boundary. Those originals are retained unchanged and are not clean-layout acceptance. A NEW read-only geometry branch ran, without repeating the real lifecycle or making a business fixture: CI https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/actions/runs/47330750184 , attempt1, producer `ec69befd31d70b182b1a1a0371ccac174ce2c728`, run `QA_EXPO_VISUAL_20261204120417006`. Two DOM oracle controls passed before credentials.

Browser-only GET fixture reconstructed the accepted own PARTIAL_READY manifest plus one synthetic neighboring card; timestamp representative. Actual deployed Expeditor page1440×1000. First card width333.5px. DOM text ranges show5 containment violations: count `1/4 món xong` extends13.71875px beyond the card; four status labels extend3.71875px. The full-viewport screenshot visibly confirms border overflow into the gutter. No clipping ancestor or neighbor occlusion was detected; no assertion that tickets are hidden, data are wrong, or the state transition failed. Treat as one new low-impact visual containment issue, not five separate defects and not reopening historical QA-KDS-020.

Reproduction: open the deployed Expeditor UI with4 lines, quantities1/2/1/3, run-length unbroken note `QA_EXPO_LIVE_20261204115543700 L0…L3`, one READY and three PREPARING; inspect count/status text ranges against card border. Accepted real API payload already contained these notes. Browser fixture adds the neighboring group only for visual diagnosis. Expected by this supplemental visual oracle: visible count/status text stays within its own card. Actual remains readable on full page but exceeds the border. Check `.nova-expo-card` grid/flex child constraints and note wrapping during FE triage; no app fix made.

Visual run gate evidence_valid=true, errors=[], no business writes; baseline and SHA unchanged. CI failed because the new containment oracle found overflow. Initial CI47330359921 was only a runner DOM-control structure error, before credentials; excluded from product verdict. No scenario rerun to increase counts or replace accepted images.

## Review, provenance and limits

Main/staging advanced fromfe70a35 to currentddc59de through merged PR167(admin config),165(prod bootstrap),168(PWA),169(UI fixes),170(QR mobile),171(VietQR/images/queued SLA). Current BackendCI47322034763 deploy success; backup and migration0026→0027 observed. Postdeploy47324786311 verify passed but SIT8/16 failed with cleanup=true; root cause unclassified. We did not rerun SIT/payment flows. PR154 remains draft; resolved outdated workflow-permissions review preserved. No new RFI decision found in PR154 comments/reviews; old statuses and SHA histories preserved. PWA client code has changed, so future Layout016 retest needs a related-fix/Expected decision review rather than an unchanged-code claim.

A fresh whole-runner review caught bulk-send/cancel ownership and cleanup/evidence gaps before live. Fixes have regression proof and10 green checks. Cleanup cancellation has no atomic version parameter: isolated staging concurrency plus fresh no-foreign-merge/order/paid preconditions were checked; arbitrary outside actors racing the owned fixture cannot be ruled out atomically. Observed ownership drift aborts. The cleanup-only resume uses the original private ledger and original keys, never a new run fixture. Private recovery/PIN/JWT/idempotency keys were not uploaded.

All5 PNGs decoded, SHA256 checked and visually inspected; both downloaded original CI ZIP digests verified. PROVENANCE.json and SHA256.json locate source and file hashes. No TXT, workbook overwrite, merge/deploy, app/shared config/menu/payment change, or messages/comments to others.

## Handoff priorities

1. FE triage the new Expeditor count/status border overflow; retest only affected geometry after a related deployed fix or an explicit containment-policy change.
2. Expeditor priority/FIFO scenario3 and Waiter UI policy remain outside this accepted lifecycle branch. Keep broader workbook KDS013/016 and dashboard/viewport/RFI statuses unchanged.
3. Review PWA changes relevant to Layout016 recovery before deciding a targeted retest. Preserve historical Failed description: retry PATCH before reconciliation GET after lost committed response; no proven duplicate/permanent stuck state.
4. Resolve remaining RFIs/cleanup prerequisites and complete internship handoff; do not repeat accepted business branches.
