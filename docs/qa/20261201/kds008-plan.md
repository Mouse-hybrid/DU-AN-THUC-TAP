# QA-KDS-008 baseline execution

Scope: execute the new workbook case QA-KDS-008 against pinned app4347b23. Five owned SENT items in one station, RUSH/VIP/ALLERGY/NORMAL order, FIFO of two NORMAL items. UI login automatically using the existing secret, read-only Kitchen UI at1366x900, two PNGs before/after reload. Owned API fixture cleanup only. No per-dish ETA, clock, layout, dashboard or business sign-off claim.

1. Verify current staging/main and contract. Complete:4347b23; no newer BE/FE feature branch found in branch inventory.
2. Reuse proven owned-session cleanup and retained create keys. Complete: checker and runner syntax/YAML checks clean;16/16 targeted+KDS evidence policy tests passed.
3. Static review of runner, gate, workflow against pinned source. Complete: no important findings.
4. Push only new KDS workflow/script paths to isolated qa/p2-targeted-20261201; existing P2 workflow path filters exclude this change. Run serially under staging concurrency/private PIN; no seed PIN change, no app deploy/merge.
5. Inspect actual JSON and two PNGs, preserve run/SHA/cleanup, then provide exact workbook copy cells. Do not edit the user workbook or assume Passed.

Execution complete: CI46561790397, RUN-20261201023222204-QAKDS008, all8checks=true, cleanup/build stable=true; two PNGs visually reviewed.35/35 evidence policy tests passed. Workbook not modified; exact K47:V47 copy block provided.
