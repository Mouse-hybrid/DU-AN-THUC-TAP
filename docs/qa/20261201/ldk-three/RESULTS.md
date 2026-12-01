# Three existing UI branches — 01/12/2026

CI: https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/actions/runs/46651142309 (success).
App: 4347b23e03ba3b5e24d90034cf8bfc79649cb3dd before/after. Producer QA: 33f65afdcc96aabed41569eab07347b6e21662bd, attempt 1.
Run: RUN-20261201125640115-LDK3. Fixture: three Cơm tấm sườn at 55000 plus five Nước cam at 30000, two stations, total315000. No shared menu/config/PIN changes.

- QA-DASH-006: existing KDS station filter API/UI IDs correct; switch/all no duplicate; read-only state stable. New role dashboard unexecuted.
- QA-DASH-015: live PaymentPanel total/remaining 315000→283500→315000, no reload, no payment, two owned UI reward writes, apply/remove audit once. New role dashboard unexecuted.
- QA-KDS-020: all three viewports measured, current content visible/horizontally readable, Tab focus correct, no UI writes. No separate priority label or per-dish ETA in current UI; elapsed/SLA is not ETA.

All three branch results PASSED; top result PASSED_BRANCH_ONLY. Full cases retain Not Executed; zero full-case Pass additions. Phase2 remains60/71, UX40/42, separate new suite1/60.
Cleanup verified: owned order CLOSED, Q3-1 AVAILABLE, no active own ticket, own reward inactive. Cleanup CASH is fixture cleanup, not payment acceptance evidence.

Ten original PNGs downloaded, fingerprint-validated and visually reviewed. Magenta areas are explicit Playwright masks on other fixture rows/cards; they are not product defects. Browser credentials are not captured. PNGs remain in CI artifact and the separately delivered images ZIP; JSON/gate/hashes retained here. Copy text is delivered directly in chat, not bundled with evidence.
