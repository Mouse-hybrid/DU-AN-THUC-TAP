# Morning QA — 05/12/2026

AUTO-PWA-LAYOUT: **Blocked**, no full testcase upgrade. Main and verified staging b51b1af234e8e65f7180d8f61accc0d4034fa8e2. No already-accepted Layout/KDS/dashboard business branch was rerun. QA-LAY-016 keeps historical Failed; current client/Layout/PWA/spec fingerprints are unchanged and no Expected decision was found.

## Readiness and execution

All current branches/open PRs and relevant review/comments/CI were inspected. PR176 is open, not deployed acceptance. BackendCI47380508389 and deploy job145219845076 succeeded, including upgrade-head and postdeploy read-only checks. Postdeploy47384447083 verification passed but SIT failed; no SIT/payment/load rerun or cause claim. Fresh public CI47468380084 recorded /version, health, ready/database and OpenAPI HTTP200, same full SHA before/after. No active/queued run before activation. Existing morning automation was paused with no last run; no schedule was changed. Handoff task remains independent and read-only.

Actual PWA CI47468517799/attempt1, producer6e77be8abcbcd24c50d8da58335d38f7feb13e74, runQA_PWA_20261205_MORNING_A1: QA3 Supervisor/outlet/TABLE_LAYOUT_MANAGE verified, worker activated/controlling, owned area+table created201 at authoritative list2,2. Stopped in WARM_CACHE with a sanitized generic error. This phase includes tab selection, UI geometry and cache proof; the public artifact does not identify the precise failed substep. Do not classify that error by itself as a product defect. Offline owned-layout lock/reload, API move4,3 and reconnect freshness were NOT executed. Actual page table GET200 contained own2,2 but was not worker-served.

Owned table3545ca10-4e4e-4cc0-b8b7-92d11c20a33c/codePW653258 and area5d6199f9-417d-4edd-ada4-d8510c340847 were archived200 and read back. Cleanup, foreign layout/business, three dashboards including financial hashes, active/DONE queue, Expeditor, menu/stations and full SHA checks passed. Browser writes0; no session/order/payment. Source ZIP15910572223 SHA25682ccad89eab417b1521943853e817684eee061fc0382d6a29684a3213d6aba0d verified. Live activation was disabled afterwards, retaining the used request ID.

## New finding QA-PWA-BUILD-001

Independent **public unauthenticated** Chromium diagnostic CI47469212821/attempt1, producer8fdd63c059e5f7c0d459596bae1dfa262f74220f. No secret, login or fixture; all browser writes blocked. The real /sw.js controls the page, but its generated precache and actual cache contain only five icon assets plus manifest: no index.html and no JS/CSS. Online login rendered. After offline reload, navigation failed ERR_INTERNET_DISCONNECTED; login did not render, PNG is a blank viewport. Both version reads matched b51b1af. The anonymous menu401 is an expected auth guard, not an API defect.

This confirms a deployed PWA app-shell readiness problem. It does **not** execute the full logged-in PWA user story or upgrade/retest QA-LAY-016. Diagnostic CI green means collection succeeded, not PWA Passed. Public worker SHA2569bb10760d22073d0b14a60649e0c05a9fab84a81c5a04f72eec8cd1679beb9cc matches the independent public worker fetch CI47468887894. Workbox source requires the navigation fallback URL to exist in its precache; failure during fallback binding is a plausible mechanism before runtime routes register, but no runtime worker exception was captured. Keep this mechanism explicitly an inference.

F.E/build-deploy should inspect generated precache, build output/glob directory and index/assets. QA did not edit app, merge, deploy or send comments/messages to others. Retest only the affected new PWA branches after a related fix is deployed. Source shell ZIP15910508683 SHA2564ab6e8dacc83f604e758a46a960089d617d5d9d4bbcdf20a1d530bad5f91f0ae and both PNG hashes/CRC verified; images visually inspected. No personal/financial data in the public login/blank PNGs.

## Remaining priorities

Expeditor three-group ordering remains **Not Executed**: contract/source define laterRUSH C before NORMAL A/B FIFO, but the accepted live helper is single-table/four-active-line-specific. A reviewed multi-group ownership/recovery/cleanup manifest is required before sending three real groups. This is a QA coverage prerequisite, not a product or environment defect. Prepare/review that runner next; prove actual queued_at A<B and UI/API C,A,B, with CREATED cleanup pilot before send. Existing lifecycle/per-item priority passes are preserved.

No related deployed Expeditor containment fix or RFI decision identified; do not rerun accepted branches or change Pending fullcases. No workbook overwrite/TXT/new totals. One actual-work diary paragraph for05/12 is delivered once in chat. Config remains disabled. Evidence/provenance and copyable Execution Log row accompany this result.

Sources: [public readiness](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/actions/runs/47468380084), [PWA owned run](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/actions/runs/47468517799), [public shell diagnostic](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/actions/runs/47469212821), [draftPR154](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/pull/154), [Workbox navigation binding source](https://github.com/GoogleChrome/workbox/blob/v7/packages/workbox-precaching/src/PrecacheController.ts).
