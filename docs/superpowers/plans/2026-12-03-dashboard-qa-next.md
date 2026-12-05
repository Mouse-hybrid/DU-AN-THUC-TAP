# Dashboard QA next Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** Execute QA-DASH-017 and uncovered, reversible dashboard lifecycle branches on pinned QA3 staging.

**Architecture:** A browser-only fault runner exercises actual dashboard bundles against narrowly intercepted GET responses, followed by unmocked REST resynchronization after closing/reconnecting the real browser WebSocket. A second runner reuses the proven owned harness for two tables, two sessions, one order with quantity1/3 items in two stations; uses CREATED/SENT/PREPARING/READY then recall/void/cancel/archive cleanup. All browser business writes denied.

**Tech Stack:** Playwright1.63, Node, GitHub Actions self-hosted staging, existing S2_STAGING_PIN.

**Spec:** User-approved next order and Test Cases QA-DASH017/001/007/002/005 in QAQC_LAYOUT_DASHBOARD_KDS_test(1).xlsx; pinned app PR153 dashboard contract.

## Global Constraints

- Pin app b290f803f63a6251cbf7904e74adfff04b9c08f8 before/after; prove QA3 role/outlet.
- Serialize concurrency group staging, cancel-in-progress false. No app edits, merge/deploy or messages/comments.
- No payment, shared menu, config or unrelated fixture writes. No old Passed case reruns. No TXT/workbook overwrite.
- Never upload credentials, full socket URLs, private recovery keys or cashier screenshots containing payment information.
- Distinguish browser-injected HTTP/empty fixtures from actual backend observations; Pending RFI remains Pending.

## Review Focus

- Empty actual data must not make cached-error assertions vacuous: use explicit browser-only nonzero sentinel then500.
- Offline must close the browser socket and reconnect to real server; require new real GET after actual socket open.
- Every role/phase failure restores interception and closes its own context; tokens never appear in diagnostic output.
- Any ambiguous mutation is recovered through owned table/session/order identity; deadline reserves cleanup time.
- READY quantity3 means one waiter line, three table portions; recall removes DONE and cleanup restores counters.

### Task1: Browser fault and recovery runner

**Files:** scripts/qa_dashboard_fault017.mjs, scripts/dashboard_qa_contract.mjs, scripts/dashboard_qa_contract.test.mjs, .github/workflows/qa-dashboard-fault017-20261203.yml (scripts under qa/automation/Testing_POS).
**Interfaces:** pure zeroDashboard(dto) and cards(view,block); runner produces FAULT017.json/GATE.json and PNGs.
- [x] Implement isolated nonzero/empty fixtures and tests that preserve view/null blocks and original input.
- [x] For WAITER/KITCHEN/CASHIER validate controlled slow loading, empty200, fresh500, cached500, offline, actual socket reconnect/unmocked REST resync and no duplicates.
- [x] Guard all browser writes; prove unchanged table state and stable SHA; separate product assertion failure from access/environment errors.
- [x] Review before live execution; CI policies must pass before secrets; inspect all gates/hashes and relevant PNGs.

### Task2: Owned lifecycle branches

**Files:** scripts/qa_dashboard_lifecycle.mjs, .github/workflows/qa-dashboard-lifecycle-20261203.yml.
**Interfaces:** existing ownedHarness; report EVENING.json/GATE.json, actual API snapshots and PNGs.
- [x] Open two owned sessions, reload without double count; verify seated→ordered, quantity1/3 across two stations and exact IDs.
- [x] Exercise SENT→PREPARING→READY, station buckets, done_today, ready list, tables portion counts; verify three role UI values through real REST refreshes.
- [x] Read-only own READY row navigation and Back; cashier own order subtotal/unpaid delta, no payment writes.
- [x] Skip pickup/served due cleanup restriction; retain full001/007/002/005 Pending where policies/branches missing.
- [x] Cooperative deadline, owned cleanup, verify financial/dashboard/foreign state restored, stable SHA. Review before live mutation.

### Task3: Evidence and handoff

- [x] Commit reviewable QA-only result docs on existing draftPR154, preserve producer/app/CI/attempt separately.
- [x] Verify ZIP/PNG hashes, save evidence without TXT and provide inline TSV with exact IDs/ranges; no workbook modification.
