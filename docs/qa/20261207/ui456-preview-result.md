# UI4/5/6 source-preview result — 07/12/2026

PASSED_PREVIEW_BRANCH_ONLY. Eight Chromium HTTP-fixture checks passed; three independent baseline controls recognized the previous behavior. Full staging testcase upgrades: 0. Cashier live API/query batching remains Blocked until related source is deployed.

CI: https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/actions/runs/47737359155 (attempt1). QA producer0c139b2c0ce937a7b22f71c54e164cdbd11eb067. Immutable sources: PR1787cd947db34946948f4c7fbf18d0f88ca827dafdd, PR1761c82a727bb0e7c06ffa4e1dcdc9fb373398b50e9; baselineb51b1af234e8e65f7180d8f61accc0d4034fa8e2. Built actual router/components/CSS; no tracked app edits. Node guards11/11; source unit tests12/12,11/11,11/11; all3 builds passed.

## Executed checks

| Scope | Actual result |
| --- | --- |
| Order UI1600×860,1280×800,1024×768,375×812 | Six lines/10 portions; collapsed note controls; send button in viewport and five-point hit-testable; last delete action reachable and send still reachable. |
| Order actions375×812 | Unsaved note survives quantity increase; save note; RUSH summary; collapse; remove last qty2 line; send label9 portions; five exact fixture writes and expected_version9; five remaining exact IDs SENT; no outbox. |
| Native scroll hint | Actual admin staff scroller right/both/left at scroll positions; font6→30→6→30 toggles fit/overflow and computed mask;375/812 responsive cue. |
| Anonymous QR375/1024 | Note immediately rendered without old allergy toggle; value Ít cay QA survives quantity1→2; no HTTP mutation. |

Runtime Docker network none, only lo interface. navigator.onLine explicitly true for ONLINE HTTP-fixture preview; service workers blocked, WS closed. No credentials, no staging requests by preview, no real business writes. Fake supervisor for order/admin, anonymous QR. Not PWA or real-role acceptance. Exact fixture schemas/versions verified against repository OpenAPI. No real cleanup or foreign financial baseline claim because no live fixture was created.

## Fresh staging/deploy review

Public CI47737762912 attempt1 producerb406ee9207b87c5add983f4a8dd8fc5d366d63a8: /version before/after bothb51b1af234e8e65f7180d8f61accc0d4034fa8e2; healthok, ready/databaseconnected; nine public GET200 including bounded HTML/CSS/JS fingerprints. Worker SHA9bb10760d22073d0b14a60649e0c05a9fab84a81c5a04f72eec8cd1679beb9cc unchanged vs05/12. No functional PWA acceptance.

Mainbf2470f03e9cff30e2656553448de266159778bd includes PR176. Backend CI47735633788 test/build jobs passed, deployjob146360838430 Cancelled; overall Cancelled, cause not established. No deploy rerun requested. PR17848490ec0ca04db0ab48a221d21f5ccc295f66080 remains open; active source CI47736911948, no queued runs at final review. Delta7cd→484 only scrollHint.ts matches separately tested PR176 blob; combined484 build was NOT browser-tested. PR154 stays draft/baseqa/kds-suggested-20261203.

Cashier API, PWA/offline freshness, QA-LAY-016 and Expeditor border retests remain waiting for related deployed fix/contract readiness. Historical Passed/Failed/Pending evidence remains unchanged. No accepted branch was rerun merely for count or replacement pictures.

## Runner diagnosis and evidence limits

CI47736046027 diagnostic only despite green (weaker isolation/oracles). CI47736721556 and47736961992 excluded: network-none made Chromium offline and app correctly queued a local change; explicit online override preserves isolated fixture HTTP scope and adds no-outbox regression. No product failure concluded from these runs.

Initial QA preview/public jobs reused group staging. Future credential-free jobs now have separate groups qa-ui456-preview/qa-public-readiness; mutating staging lock remains. Exact relation to cancelled deploy is unproven; no explicit cancel/merge/deploy action. Reference: https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/control-workflow-concurrency .

Source artifact16024556604 SHA25697cbbcb4e1094afbc3d8073e0cc35c95836d4d7b535d5910d505dce32797c2fe; public artifact16024931475 SHA2565a180a9291d94a28ef357fec856efab30b6195fc34c590fe356cc07cf8e48d4a. ZIP allowlist/CRC, all10 PNG SHA/chunkCRC/inflate/dimensions verified and all10 images viewed. Original artifacts unchanged.

Privacy masks cover mobile send regions: those PNGs provide context, not visual send proof; runtime DOM geometry/multipoint hit-tests and exact receipts provide that evidence. QR note is outside captured viewport in both QR PNGs, so note persistence is DOM-asserted, not shown by PNG. Scroll812 viewport does not show the staff table; scroller transitions are measured in JSON. Do not use these images alone for those claims. No rerun merely to replace images.

Next eligible work: verify actual deployment of PR176/178, re-review combined deployed scope and guard/cleanup prerequisites, then only affected live branches. Do not rerun already accepted source-preview branches without changed source/policy.
