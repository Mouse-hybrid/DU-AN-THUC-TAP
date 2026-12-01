# QA acceptance proposals before 2026-12-08

Status: QA proposal for BE/FE/PO review. No implementation or business acceptance claimed.
Baseline checked: application 4347b23, QA 1899c93. Existing 116/71/42 suites retain their historical results.

## Table layout and furniture palette

- LAYOUT-01: authorized manager drags an unplaced table/chair into an allowed hall. Saved object ID, hall and position survive reload/login on a second client.
- LAYOUT-02: move/reposition or return an eligible object to the palette without duplicates, lost chairs or invalid coordinates. Failed save is shown and does not look persisted.
- LAYOUT-03: unauthorized staff cannot save a layout through UI or direct API; cross-outlet writes are denied.
- LAYOUT-04: conflicting edits from two clients are handled explicitly. Behaviour for occupied/merged tables, resize/rotation, boundaries and overlapping objects needs PO/BE/FE agreement before expected results are frozen.
- Open contract: object model for chairs vs table seats, stable IDs, placement coordinates, permissions and operation history. Current table-area assignment is not this layout contract.

## Role dashboards

- DASH-01: Waiter counters for active tables, ready items and billing requests match APIs and update after served/transfer/merge.
- DASH-02: Kitchen queue/workload and completion/late counters match the same item identities on KDS.
- DASH-03: Cashier unpaid/partial/pending/paid totals match payment ledger; pending/failed is not counted as collected.
- DASH-04: each role sees only authorized metrics for its outlet. Empty/error/reconnect states are handled; no misleading zero when data failed to load.
- Open contract: reporting window, timezone, count units (item lines vs portions vs orders), refresh policy and access to revenue/customer details.

## Per-item preparation-time scheduling

- ETA-01: configured preparation duration is validated, stored/snapshotted per ordered item and returned by the API. Examples 34 min for pho and 15 min for spring rolls are QA input examples, not approved restaurant rules.
- ETA-02: common serving deadline example 12:40 yields latest-start estimates 12:06 and 12:25 respectively, subject to the approved scheduling rule and station capacity.
- ETA-03: waiting time, urgency and deadline changes produce deterministic queue ordering, with an explicit tie-break rule. Test rush updates, large quantities, multiple stations and no starvation of waiting items.
- ETA-04: start/ready/pickup/served and recall/refire preserve the approved timing semantics. Clock-controlled tests cover boundaries without making users wait 34 minutes.
- Open contract: start of timer, target serving time, quantity/batch effects, priority overrides and treatment of ALLERGY/VIP. Existing default SLA 8/12/15 minutes must be reconciled with per-dish duration; existing RUSH/VIP/ALLERGY/NORMAL sorting is not ETA scheduling.

## SIT, UAT and system description

- Keep the original 16-step run as a baseline. Add traceable layout -> table open -> POS/QR -> ETA/KDS -> served -> cashier -> paid -> cleaned dashboard checks on one owned fixture.
- UAT needs role representatives to review usability and metrics; automated Passed is functional evidence, not business sign-off.
- Record application/QA SHA, new acceptance IDs, JSON/PNG evidence, cleanup and known defects. Describe roles, screens, APIs/state transitions, integrations and CI/CD in the system document.
- Proposed delivery checkpoints: scope/contracts on Dec 1; stable feature build by Dec 3; main SIT/UAT on Dec 4; final retest/handover by Dec 7. These are proposed team targets, not BE/FE commitments.
