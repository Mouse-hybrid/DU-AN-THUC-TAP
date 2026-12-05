# SDD ledger — plan: docs/superpowers/plans/2026-12-03-dashboard-qa-next.md

Pre-flight: Task1 produces dashboard_qa_contract.mjs; Task2 consumes assertKpis/readOnlyBrowser/observeBrowserSockets unchanged. Both pin b290. No conflicting interface.

Ruling: Use the existing isolated QA GitHub branch/native Git data operations — local directory is a source mirror without commit history; no main/app checkout is modified. The review base remains PR148 and all additions are QA-only.

Task1: completed live CI47100310059, producerfc05d4220020aeae867745ef741754a78e127e5f. 3 helper tests RED(module missing)→GREEN before live. QA-DASH017 six browser fault/recovery observations ×three roles Passed, no business/fixture writes, unchanged baseline/stableb290. ZIPd21cdfa9ac39831ec68e5e330c2ea50f470990e562e9ceef7756b25ee3f21d78 and18 PNG hashes verified; screenshots inspected. Reconnect observation plus fresh REST recorded; no claim of strict event→GET causal timestamp order.

Final review: fresh reviewer review_dashboard_next. Important fixes before Task2 live:
- Full cashier screenshot removed; cashier serving/unpaid DOM text now compared to API so unchanged KPI cards do not yield a vacuous pass.
- Workflow25min covers setup180+180 and660+150 outer execution cutoff. Cooperative480s reserves cleanup.
- Separate qa_dashboard_owned.mjs avoids touching prior producer/shared harness or triggering completed KDS020 again. Bounded2pass cleanup rereads actual owned item/session/table/area state after lost receipt; helper tests cover lost recall/cancel/archive and persistent failure.
- Orders are accepted only by direct own create/same-key replay; items require attempted menu +exact run note/quantity and locked ID, reject duplicates/unrelated orders. Four policy tests RED(module missing)→GREEN; complete helper suite20/20.
- Mandatory table list presence; sanitized observed API/own queue snapshots saved; UI updates described as automatic convergence, not assumed WS causality.

Ruling: Full001/007 stay Pending RFI-LDK06;002 uses qty2/pickup/served in Expected, so qty3 READY is partial only;005 READY navigation partial excludes BILLING/filter. No policy acceptance inferred from implementation.

Ruling: Original017 CI artifact includes cashier screenshots of live aggregate amounts. Keep raw ZIP internal; redistributed derivative excludes every cashier image and original ZIP, preserving original SHA provenance. No claim that cashier captures were never uploaded.

Task2: complete liveCI47101769559, producer15f1cc65580dbce6286558d92a0b28203a6a6434.20/20 helper tests;9 API checkpoints/21 UI comparisons. PASSED_BRANCH_ONLY, cleanup/dashboard restoration/foreign-state preservation/stableb290 true. ZIPacac71c0c67e9405a7e1c7735b02a2b491940bf34ddd43dca3d52b0455899980 verified, five PNGs decoded/hash-checked and inspected. No live receipt-loss fault, ordinary cleanup firstpass succeeded.

Task3: resultJSON/MD prepared; delivery derivative excludes cashier images/rawZIP/private keys; all included file hashes verified. New fullPass only017; preserve Pending branches and prior failures. No deferred minor findings.
