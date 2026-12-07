# Morning evidence mapping reviewed before evening dashboard/KDS execution

Source workbook QAQC_LAYOUT_DASHBOARD_KDS_test(1).xlsx (Library libfile_3e1901b7c51c8191ab1e2a7149dd4e31), last saved 02/12; user-confirmed manual updates in this chat are preserved, not overwritten. UX workbook POS_QAQC_UX_UI_Testcases(1).xlsx (libfile_2028fe9825c8819187d3521b734a6af8), latest uploaded02/12, read-only. Current local user edits may be newer than uploaded files.

| Evidence | Existing testcase coverage | Decision |
|---|---|---|
| AUTO-NOTE | No exact testcase for unsaved order note plus quantity autosave in the60-case new workbook or42-case UX workbook | Supplemental execution log only; no invented TC ID |
| AUTO-LONG-ORDER | Twelve-line order composer scroll. S4-UX-042 covers Tables/Summary/KDS readability at375/768/1366 and is historical Passed on7d732d4, not the order composer | Preserve separate AUTO result; no reuse to upgrade042 |
| AUTO-STARTER-BATCH | Partial QA-KDS-012: three tables x one starter, prep3min, exact batch count/quantity/table list | Does not cover qty1/2/5, prep15min or approved capacity formula RFI-LDK-10; full012 Pending |
| AUTO-MAIN-17M | Partial QA-KDS-004: same order/station25/8min and relative suggested starts, real17min wait | Workbook004 uses34/15min and requested12:40 deadline/latest-start12:06/12:25, RFI-LDK-09. No full004 Passed |
| AUTO-DESSERT | Partial QA-KDS-013: cross-station dessert gating verified before/after main READY | Does not prove aggregate order ETA/multi-station scheduling policy RFI-LDK-10. Full013 Pending |

Morning producers remain app96ae374. PR150 now adds prep snapshot and eta_at; source/deploy alone does not pass QA-KDS-001/003. QA-KDS-003 still needs two owned items before/after a controlled owned-menu prep edit plus version/audit checks.

QA-KDS-020 row59 is now executable on reviewed b290f803: item ETA and priority labels are present; required viewport375x812,768x1024,1366x768, long allergy note and keyboard access. Add the user's requested1280/1440/1920 desktop widths without repeating morning batching/dessert/17-minute functional cases. Historical KDS008 and S4-UX-042 remain tied to their original SHA.

Execution order checkpoint: phase1 public readiness CI47093885619 PASSED on b290f803, health/ready/OpenAPI200, stable SHA and zero authentication/fixture writes. Mapping phase3 complete before authenticated dashboard phase4. No workbook modifications or TXT output.
