# P2-AUD-005 — API branch evidence

This change adds a one-run staging check, not a new full-case Pass. Phase2 remains 60/71 Passed until an independently verified full case changes.

The runner creates its own QA3 session, one item, one FIXED reward and one CASH payment. It checks table/reward/payment audit actor, timestamp and entity; reward apply/remove; lower-role read denial; PATCH/DELETE denials against only its fresh audit IDs; unchanged audit and business snapshots; request-ID propagation on a harmless 404. Order/table and reward cleanup run independently even after a test failure.

CI pins application build and QA checkout; uses the existing private S2_STAGING_PIN; reserves cleanup time; uploads only AUD005.json and GATE.json. Ownership recovery keys remain on the runner and are excluded from artifacts.

## Full case remains Skipped

- API 404/405 denial demonstrates the observed HTTP behavior only. It does not demonstrate database-level append-only enforcement.
- A 404 X-Request-ID demonstrates request-ID propagation only. It does not prove actual 5xx traceback/log retrieval.
- No fault is induced in shared staging. No seed PIN, outlet tax/config, or existing business fixture is changed.

## BE evidence needed to close the remaining coverage

Provide an approved append-only audit policy with read-only evidence of database/service enforcement, and one sanitized staging system-error example whose response request_id matches server log/trace. If a fault-injection test is needed, provide an isolated QA hook/fixture and its contract first. Never provide signing keys, PINs, tokens or unredacted customer data.
