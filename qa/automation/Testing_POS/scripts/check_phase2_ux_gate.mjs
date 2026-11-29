import { readFileSync, appendFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const manifest = JSON.parse(readFileSync(new URL('./phase2_ux_gate_manifest.json', import.meta.url), 'utf8'));
const fail = message => { throw new Error(`Phase 2 / UX UI gate: ${message}`); };
if (manifest.schema !== 1 || !/^[0-9a-f]{40}$/.test(manifest.build)) fail('invalid manifest');
if (manifest.suites?.length !== 2) fail('expected two suites');
const results = [];
for (const [suiteName, total, required] of [['phase2', 71, 57], ['ux_ui', 42, 38]]) {
  const suite = manifest.suites.find(x => x.suite === suiteName);
  if (!suite || !/^[0-9a-f]{64}$/.test(suite.source_sha256) || suite.cases?.length !== total)
    fail(`${suiteName}: missing source snapshot or wrong case count`);
  const ids = new Set();
  for (const row of suite.cases) {
    if (!new RegExp(`^${suiteName === 'phase2' ? 'P2-' : 'S4-UX-'}[A-Z0-9-]+$`).test(row.id) || ids.has(row.id))
      fail(`${suiteName}: malformed or duplicate case ID`);
    ids.add(row.id);
    if (!['Passed', 'Failed', 'Pending', 'Skipped', 'Not Executed'].includes(row.status))
      fail(`${row.id}: unsupported status`);
    if (row.status === 'Passed' && !row.evidence?.trim()) fail(`${row.id}: missing evidence reference`);
    if (row.evidence_file) {
      if (!/^evidence\/qa27\/[A-Za-z0-9_.-]+\.json$/.test(row.evidence_file))
        fail(`${row.id}: invalid supplemental evidence path`);
      const bytes = readFileSync(new URL('../' + row.evidence_file, import.meta.url));
      if (createHash('sha256').update(bytes).digest('hex') !== row.evidence_sha256)
        fail(`${row.id}: supplemental evidence fingerprint differs`);
      const report = JSON.parse(bytes);
      if (row.status !== 'Passed' || report.run_id !== row.evidence_run_id ||
          report.build_after !== row.evidence_build ||
          report.build_stable !== true || report.cleanup_pass !== true || report.secrets_recorded !== false)
        fail(`${row.id}: supplemental run does not establish an isolated Pass`);
      if (row.evidence_format === 'uat-full-video-v1') {
        const requiredCases = Array.from({length: 16}, (_, i) => `UAT-POS-${String(i + 1).padStart(3, '0')}`);
        const requiredChecks = ['partial_cash_and_one_pending_vnpay_UI',
          'failed_return_keeps_cash_and_bill_unpaid', 'retry_UI_new_id_signed_return_settles_once'];
        if (row.id !== 'S4-UX-034' || row.evidence_test_ref !== 'UAT-POS-014' ||
            report.result !== 'PASSED_AUTOMATED_AND_ASSISTED_CHECKS' ||
            report.build_before !== row.evidence_build ||
            !Array.isArray(report.test_refs) || report.test_refs.length !== 16 ||
            !requiredCases.every(id => report.test_refs.includes(id) &&
              report.case_results?.[id] === 'PASSED_AUTOMATED_CHECKS') ||
            !requiredChecks.every(name => report.checks?.[name] === true) ||
            !['token_recorded', 'phone_recorded', 'card_recorded', 'signed_url_recorded']
              .every(name => report[name] === false))
          fail(`${row.id}: UAT mapping, case, retry checks or build do not establish a Pass`);
        const returns = Array.isArray(report.gateway_returns) ? report.gateway_returns : [];
        const cancelled = returns.find(x => x?.expected_branch === 'CANCEL');
        const succeeded = returns.find(x => x?.expected_branch === 'SUCCESS');
        const signed = (entry, status) => entry?.outcome === 'MATCH' &&
          Array.isArray(entry.confirmations) && entry.confirmations.some(x =>
            x?.source === 'return_signed' && x.status === status);
        if (returns.length !== 2 || !signed(cancelled, 'FAILED') || !signed(succeeded, 'SUCCEEDED') ||
            cancelled.ledger_status !== 'FAILED' || succeeded.ledger_status !== 'SUCCEEDED' ||
            typeof cancelled.payment_id !== 'string' || typeof succeeded.payment_id !== 'string' ||
            cancelled.payment_id === succeeded.payment_id ||
            cancelled.payment_id !== report.first_vnpay_payment_id ||
            succeeded.payment_id !== report.retry_payment_id ||
            report.signed_return_cancel !== true || report.signed_return_success !== true ||
            report.vnpay_confirmation_source !== 'return_signed')
          fail(`${row.id}: UAT signed Return or distinct retry payment evidence is invalid`);
      } else if (row.evidence_format !== undefined) {
        fail(`${row.id}: unsupported evidence format`);
      } else if (report.result !== 'PASSED' || report.test_ref !== row.evidence_test_ref ||
          report.staging_commit !== row.evidence_build) {
        fail(`${row.id}: supplemental run does not establish an isolated Pass`);
      }
    }
  }
  const passed = suite.cases.filter(x => x.status === 'Passed').length;
  if (passed < required) fail(`${suiteName}: ${passed}/${total} Passed; needs ${required}`);
  results.push({ suite: suiteName, passed, total, source_sha256: suite.source_sha256 });
}
const usr = manifest.suites[0].cases.find(x => x.id === 'P2-USR-008');
if (usr?.status !== 'Passed' || !usr.evidence.includes('RUN-20261126022523322-P2USR008'))
  fail('P2-USR-008 run is absent');
const lines = ['## Phase 2 and UX/UI historical evidence gate', '',
  '| Suite | Passed | Threshold | Source SHA-256 |', '|---|---:|---:|---|',
  ...results.map(x => `| ${x.suite} | ${x.passed}/${x.total} | ${x.suite === 'phase2' ? '≥80%' : '>90%'} | \`${x.source_sha256}\` |`),
  '', ...manifest.suites.filter(x => x.source_adjustment).map(x => `Supplement (${x.suite}): ${x.source_adjustment}`),
  '', ...manifest.suites.flatMap(s => s.cases.filter(x => x.evidence_file).map(x =>
    `Supplemental run ${x.id}: \`${x.evidence_run_id}\`; application SHA \`${x.evidence_build}\`; source SHA-256 \`${x.evidence_sha256}\`.`)),
  '', `Baseline staging build: \`${manifest.build}\`. Statuses are an evidence snapshot; this job does not rerun PIN-protected cases.`, ''];
console.log(lines.join('\n'));
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join('\n'));
