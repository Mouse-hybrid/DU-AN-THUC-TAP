# Layout/KDS readiness and PR178 impact — 07/12/2026

**Public readiness Passed; affected functional retests Blocked pending deployment. No full testcase status changed.**

[Read-only CI47733730523](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/actions/runs/47733730523), attempt1, QA producer424ce77fc0cefc17c1eebaebc6b0488d912b9e25. Six GETs returned200: /version, /health, /ready, /openapi.json, /sw.js, /version. Staging app before/after **b51b1af234e8e65f7180d8f61accc0d4034fa8e2**, health ok, ready/database connected. OpenAPI hash828e5d49ddd3cf1d216ff3a06edcd8d55908545d35f130f6bf7d9dc62f4d4536. Worker hash9bb10760d22073d0b14a60649e0c05a9fab84a81c5a04f72eec8cd1679beb9cc matches05/12. This proves build fingerprint/readiness only, not browser PWA/offline acceptance.

Initial review covered29 branches. During review a new fix branch/PR178 appeared, and PR176 head advanced, so the updated inventory contains30 branches. Candidate [PR178](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/pull/178), head7cd947db34946948f4c7fbf18d0f88ca827dafdd, is open/unmerged at the final source snapshot. It contains related changes for all three priorities: scoped minimatch overrides/PWA precache build, table/area noRetry and table refresh after network loss, Expeditor CSS containment. It also changes cashier payment query batching, order UI and QR notes, and adds an ERP stub. These are source changes; do not treat the PR description/local results as staging acceptance.

PR178 CI47733645985 frontend lint/typecheck/build succeeded; backend pytest remains in progress at the last check. No CI Vitest step was observed; local unit-test results in the PR body are author-reported. PR176 is still open, head1c82a727bb0e7c06ffa4e1dcdc9fb373398b50e9, CI47733695701 in progress. Main and the deployed app remained b51b1af. Last reviewed main BackendCI47380508389 and deploy job145219845076 succeeded, including deploy/migrate/healthcheck; no current DB migration revision was queried. Postdeploy SIT failure remains outside this run and was not rerun.

| Scope | Disposition |
| --- | --- |
| Public health/readiness/version/contract | Passed, read-only scope only |
| PWA Layout warm-cache/offline/reconnect | Retest Blocked until related fix deployed; historical readiness finding retained |
| QA-LAY-016 post-commit lost response | Retest Blocked until related fix deployed; historical Failed unchanged |
| Expeditor count/status border overflow | Retest Blocked until related CSS deployed; historical visual Failed unchanged |
| LAY009/010 and dashboard RFI cases | Pending; no new decisions in inspected PR/review channels |
| Prior Passed / accepted branches | Not rerun; fullcase upgrades0 |

No credentials/secret/login, fixtures, session/order/payment, browser execution, business-data reads or business writes were used. Role/outlet and owned cleanup are not applicable to public GET-only scope; business/dashboard/financial baselines were not rechecked. No new PNG was taken. Prior screenshot/hash checks belong to their historical runs, not this readiness run. Source artifact16022971952 SHA256b0104eef377e7220ec536df97f2142f9af3b755e3ba4ebc11107cb4f59692b64 was downloaded and checked for digest, ZIP integrity, exact one-file allowlist and provenance.

The user-started review checked the scheduled task before fixture decisions. Its record had no last_run/latest_result at that lookup; this alone is not proof it never executed. No schedule was changed. Live PWA and Expeditor activations remain disabled with used nonces retained. No workbook/TXT/learning diary, app edits, merge/deploy, load/SIT/payment runs or messages/comments to others were made.

See [targeted retest plan](pr178-targeted-retest-plan.md) before selecting a deployed build. Read latest CI/docs before any fixture to avoid overlap. If deployment is still absent, stop at read-only readiness and preserve all historical states.
