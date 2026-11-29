# UAT 16-step continuous UI evidence

The QAQC user requested one final run covering UAT-POS-001..016, keeping the main table session/order throughout the scenario, and a continuous video from staff login to table cleanup. Existing isolated evidence stays valid and is not overwritten.

## Approach
A single new Playwright scenario reuses the verified role contexts, locators and financial assertions. UI creates the main and side fixtures and performs all business actions; API creates only an owned reward/customer and supports reconciliation/emergency cleanup. Capacity-warning cancellation is replayed; the already passed separate over-capacity-opening branch remains prior evidence. Browser QR submission is replayed; the same-build physical phone scan remains prior assisted evidence.

One dedicated local recorder captures masked live viewport images of the currently active role into a continuous WebM at approximately four source frames per second. Role changes retain their actual authenticated contexts. This avoids editing/concatenating unrelated runs and preserves the paid Cashier page. The VNPay provider context is excluded; the Cashier waiting screen remains on the video while the operator cancels the first link and completes the second. Return results are saved as masked PNGs and reconciled with the ledger.

## Invariants
- Pin the full staging application SHA and require Q3-1/Q3-2/Q3-3 AVAILABLE before writes.
- Keep source Q3-1 -> main Q3-2, side Q3-3, main guests 3 + side 1.
- Main bill: coffee with modifier quantity 2, side snack quantity 1, QR rice quantity 2; live subtotal determines the financial expectations (current 200000 -> 180000, CASH 90000 + VNPay 90000).
- Record real UIs, not mock results; redact password, phone, token/clipboard, QR and signed-link widgets before video frames are emitted.
- No card/OTP forms, signatures, PIN or full phone in video/reports. No trace or automatic video on real role/provider contexts.
- Native capture is of the masked live viewport stream, without audio; it is not a physical-camera or speaker test.
- All main-flow mutations occur via UI; setup-only reward/customer APIs and emergency cleanup are explicitly labelled.
- UAT acceptance/sign-off is not fabricated. Workbook/report publication waits for the user's final video-run output.
