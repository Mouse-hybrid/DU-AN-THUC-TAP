# Expeditor three-group RUSH/FIFO — 05/12/2026

**PASSED_BRANCH_ONLY** — supplemental functional branch, **0 full testcase upgrades**.

A NORMAL and B NORMAL were sent first, then C RUSH. Actual queue timestamps prove A < B < C. Real API, initial browser GET, native-button refresh GET and visible DOM all gave relative group order **C → A → B**. C showed **Gấp**; each group showed its exact table/item/note/quantity, one SENT line, **0/1 món xong**, **Đang làm**. No HTTP response fixtures; no browser business writes. The browser context deliberately blocked service workers, so this result makes no PWA/offline/QA-LAY-016 claim.

| Provenance | Value |
| --- | --- |
| Run | QA_EXPO_ORDER_20261205_EVENING_A1 |
| App before/after | b51b1af234e8e65f7180d8f61accc0d4034fa8e2 |
| QA producer | 75085dd6ce59c76e29e1aaca09107639024fd432 |
| CI / attempt | [47531851005](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/actions/runs/47531851005) / 1 |
| QA draft | [PR154](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/pull/154), base qa/kds-suggested-20261203 |
| Owned fixture | One area, three tables/sessions/orders; one active line per group; a CREATED pilot in A was voided before sends |
| Menu | Existing Nước khoáng 500ml, quantity1, same existing station; no shared menu/config writes |
| Readiness | /version, /health, /ready before credentials; Supervisor/Kitchen roles and QA3 outlet verified |
| Cleanup | All groups and area confirmed; baseline unchanged; full SHA stable |
| Source artifact | 15937671586; SHA256 b9e397d953d94f24906e88184dfb6c3611c074076a583186e7823be6662d03ad |

Queue timestamps UTC: A **14:41:57.439578**, B **14:41:58.540718**, C **14:41:59.586608** on05/12. FIFO was established from server queue timestamps, not client request order alone. Native trusted refresh returned200, from_worker=false. Initial and refreshed data independently matched exact owned identities.

Cleanup verified every owned group independently, canceled empty/unpaid sessions after all owned items were voided, then archived tables and empty area. Layout/business/three-role dashboards including financial baseline/queue/Expeditor/menu/stations hashes matched before/after; no payment requests. Private recovery keys, credentials and raw financial metrics are not uploaded.

The source artifact ZIP digest and archive integrity were verified. Its six-file allowlist contains only ORDER.json, GATE.json and four PNGs. Public API/browser/UI proof was recomputed locally; all PNG hashes, CRC, decompression and dimensions were checked, and all four images were viewed. The private evidence seal and cleanup manifest were checked inside CI before upload; the private ledger is intentionally absent from downloadable evidence.

Preparation CI47531623027 passed38 Node controls, one Git-history control and real Chromium loopback controls for exact/visible/nonstale DOM and native refresh attribution (later polling excluded). These are QA-runner checks, not extra product testcase passes. Three earlier preparation failures involved runner/localhost controls; live jobs were skipped, with no staging fixtures or secrets in those jobs.

## Limits and preserved findings

Only relative table-group RUSH/NORMAL ordering was accepted, with one line per group and one station. This does not repeat or upgrade the earlier four-line/two-station lifecycle branch, KDS008, KDS020, dashboard branches, PWA or Layout cases. Existing Expeditor border overflow remains visible in these captures; the previous visual finding is retained, with no new visual pass. VIP/ALLERGY, refire/pickup/served/BILLING/date/shift remain outside this scope.

Main remained b51b1af after execution. PR154 remained open/draft, with no new issue comments or human review decision. PR176's source-only change is not deployment acceptance. No app/main edits, merge, deployment, schedules, workbook or diary updates were made. The used activation is disabled in the results commit while retaining its request ID, so source-only updates cannot start another fixture.

Next: wait for a related deployed PWA cache/build fix and retain QA-PWA-BUILD-001; retest QA-LAY-016 only after deployed retry changes or confirmed Expected; retest Expeditor visual overflow only after a related deployed fix. Resolve outstanding RFI/cleanup prerequisites before selecting further write branches. Do not rerun already accepted branches to refresh images or counts.
