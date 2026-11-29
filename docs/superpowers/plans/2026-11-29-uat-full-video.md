# UAT Full Video Implementation Plan

**Goal:** One owned UAT-POS-001..016 scenario, a continuous masked UI video, PNG/CSV/JSON evidence, then evidence-based workbook/report finalization after execution.

**Architecture:** Reuse the already passed UAT action locators and financial assertions. Maintain independent authenticated role contexts and one private masked-view recorder. Main session/order is continuous through transfer/merge/payment/cleanup.

**Tech Stack:** Playwright TypeScript, Node CJS helpers/tests, existing GitHub QA branch.

**Spec:** docs/superpowers/specs/2026-11-29-uat-full-video-design.md

## Constraints and review focus
- Exact SHA pin, private S2_STAGING_PIN, QA3 ownership and no concurrent shared-table run.
- Same bill across 16 steps; do not call API setup a UI business action.
- Mask clipboard and phone before encoding; refuse all non-POS origins and API URLs.
- Keep the Cashier page after PAID; refresh its existing order selection instead of reloading its route.
- Failed/manual-mismatch runs retain video and owned cleanup; do not report a pass.

## Tasks
- [x] Add recorder privacy-policy tests; observe failure; implement origin/mask policy and live recorder.
- [x] Build full UI scenario from the passed 001..011 actions and 012..016 financial assertions; record timeline and role changes.
- [x] Reconcile same session/items/tickets/payments/points/audit and perform visible UI close/clean actions.
- [x] Run helper tests, TypeScript, syntax and Playwright discovery; inspect video generation locally with a synthetic non-sensitive page if browser runtime exists.
- [ ] Publish verified immutable code to QA branch and give one PowerShell execution block.
- [ ] After the user returns output/video evidence: update the current Library-backed UAT workbook and report section, render/review, preserve sign-off status and historical evidence.

Validation note: helper/privacy tests, TypeScript and Playwright discovery pass. Native video smoke could not launch locally because /usr/bin/chromium points to a missing real binary; workstation execution is still required. No live staging calls were made from this workspace.

Independent static review found and resolved: QR-token-bearing assertion labels and the omitted duplicate-send UI action. All 19 helper/privacy tests pass. The recorder forces a masked-proxy paint without waiting on background-tab animation frames.
