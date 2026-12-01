import { readFileSync, appendFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';

const manifest = JSON.parse(readFileSync(new URL('./phase2_ux_gate_manifest.json', import.meta.url), 'utf8'));
const fail = message => { throw new Error(`Phase 2 / UX UI gate: ${message}`); };
if (manifest.schema !== 1 || !/^[0-9a-f]{40}$/.test(manifest.build)) fail('invalid manifest');
if (manifest.suites?.length !== 2) fail('expected two suites');
const targetedChecks = {
  'P2-QR-008': ['public_api_table_bound','anonymous_browser_table_bound','staff_cross_outlet_404','foreign_order_id_never_leaks','three_owned_orders'],
  'P2-ORD-001': ['matching_version_accepted','all_stale_endpoints_409_current_version','stale_writes_leave_state_unchanged','same_key_replay_before_version_check','fresh_client_update_accepted','second_stale_patch_denied','no_payment_before_cleanup'],
  'P2-ORD-003': ['missing_and_wrong_pin_denied_atomically','missing_and_invalid_header_denied_atomically','approval_bound_to_entity_action_requester','only_preparing_target_voided','only_target_ticket_cancelled','actor_approver_time_audit_once','same_key_replay_no_duplicate','no_payment_before_cleanup','owned_wrong_pin_audit_once','approval_grant_audit_once','audit_omits_private_values'],
};
function validateTargeted(row, report) {
  const required = targetedChecks[row.id];
  const uuid = value => typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);
  if (!required || !/^RUN-\d{17}-[A-Z0-9]+$/.test(row.evidence_run_id || '') || row.evidence_test_ref !== row.id || report.test_ref !== row.id || report.result !== 'PASSED' ||
      report.staging_commit !== row.evidence_build || !/^[a-f0-9]{40}$/.test(row.evidence_build || '') ||
      !Number.isFinite(Date.parse(report.checked_at)) || !/^\d+$/.test(row.evidence_ci_run_id || '') ||
      report.ci_run_id !== row.evidence_ci_run_id || !/^[a-f0-9]{40}$/.test(row.evidence_qa_sha || '') ||
      !required.every(k => report.checks?.[k] === true) || !Object.values(report.checks || {}).every(v => v === true))
    fail(`${row.id}: targeted coverage, run, checks or provenance mismatch`);
  if (!/^evidence\/qa20261201\/[A-Za-z0-9_.-]+\.json$/.test(row.evidence_gate_file || ''))
    fail(`${row.id}: missing or invalid producer gate reference`);
  const bytes = readFileSync(new URL('../' + row.evidence_gate_file, import.meta.url));
  if (createHash('sha256').update(bytes).digest('hex') !== row.evidence_gate_sha256)
    fail(`${row.id}: producer gate fingerprint differs`);
  const gate = JSON.parse(bytes);
  if (gate.result !== 'PASSED' || !Array.isArray(gate.errors) || gate.errors.length !== 0 ||
      gate.ci_run_id !== row.evidence_ci_run_id || gate.application_sha !== row.evidence_build || gate.qa_source_sha !== row.evidence_qa_sha)
    fail(`${row.id}: producer gate result or provenance mismatch`);
  if (row.id === 'P2-QR-008') {
    const codes = ['Q3-1','Q3-2','Q2-1'];
    if (report.token_recorded !== false || report.browser_checks?.length !== 3 ||
        !codes.every(code => report.browser_checks.some(x => x.code === code && x.own_item_only === true)) ||
        new Set(report.browser_checks.map(x => x.screenshot)).size !== 3 ||
        !report.browser_checks.every(x => /^[A-Za-z0-9_.-]+\.png$/.test(x.screenshot || '')) ||
        report.cross_order_probes?.length !== 6 || new Set(report.cross_order_probes.map(x => x.from + '>' + x.to)).size !== 6 ||
        !report.cross_order_probes.every(x => codes.includes(x.from) && codes.includes(x.to) && x.from !== x.to && x.token_scoped === true) ||
        report.http?.qa3_to_qa2_order !== 404 || report.http?.qa2_to_qa3_order !== 404 ||
        report.cleanup_state?.length !== 4 || !['Q3-1','Q3-2','Q2-1','QA2 owned menu'].every(code => report.cleanup_state.some(x => x.code === code && x.clean === true)))
      fail(`${row.id}: three-table API/UI isolation or cleanup incomplete`);
  } else {
    if (!['order_closed','table_available','no_active_ticket'].every(k => report.cleanup_state?.[k] === true))
      fail(`${row.id}: order/table/ticket cleanup incomplete`);
    if (row.id === 'P2-ORD-001') {
      const ops = ['POST /items','PATCH /items/{id}','DELETE /items/{id}','POST /send-to-kitchen','POST /items/{id}/void','POST /items/{id}/refire','POST /split'];
      const observed = new Set(report.stale_probes?.map(p => p.operation.replace(/\/items\/[a-f0-9-]{36}/g,'/items/{id}')));
      if (report.stale_probes?.length !== 7 || !ops.every(op => observed.has(op)) ||
          !report.stale_probes.every(p => p.http === 409 && p.matches === true && p.current_version === report.versions?.after_add) ||
          !Number.isInteger(report.versions?.initial) || report.versions.after_add !== report.versions.initial + 1 ||
          report.versions.after_fresh_patch !== report.versions.after_add + 1)
        fail(`${row.id}: stale-version endpoint matrix incomplete`);
    } else {
      const http = {missing_approval:403,missing_pin:422,wrong_pin:401,invalid_approval:403,wrong_entity:403,wrong_action:403,wrong_requester:403,approved_void:200,same_key_replay:200};
      if (!uuid(report.owned_approver_id) || !uuid(report.audit?.actor_id) || report.audit.actor_id === report.owned_approver_id || !Object.entries(http).every(([k,v]) => report.http?.[k] === v) || report.staff_cleanup?.locked !== true ||
          report.staff_cleanup?.staff_id !== report.owned_approver_id || report.audit?.approved_by !== report.owned_approver_id ||
          !['void_count','grant_count','wrong_pin_count'].every(k => report.audit?.[k] === 1) ||
          !['DIRECT_OVERRIDE_ALLOWED','PIN_REQUIRED'].includes(report.supervisor_no_header_policy) || gate.test_ref !== row.id)
        fail(`${row.id}: approval scope, audit, HTTP or account cleanup incomplete`);
    }
  }
  if (row.id !== 'P2-ORD-003' && (gate.cases?.length !== 2 ||
      !['P2-QR-008','P2-ORD-001'].every(id => gate.cases.some(x => x.test_ref === id && x.result === 'PASSED' && x.cleanup_pass === true)) ||
      gate.cases.find(x => x.test_ref === row.id)?.run_id !== row.evidence_run_id))
    fail(`${row.id}: original producer gate does not bind this case/run`);
}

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
    if (targetedChecks[row.id] && row.status === 'Passed' && (!row.evidence_file || row.evidence_format !== 'phase2-targeted-v1'))
      fail(`${row.id}: verified targeted report required`);
    if (row.evidence_file) {
      if (!/^evidence\/(?:qa27|qa20261201)\/[A-Za-z0-9_.-]+\.json$/.test(row.evidence_file))
        fail(`${row.id}: invalid supplemental evidence path`);
      const bytes = readFileSync(new URL('../' + row.evidence_file, import.meta.url));
      if (createHash('sha256').update(bytes).digest('hex') !== row.evidence_sha256)
        fail(`${row.id}: supplemental evidence fingerprint differs`);
      const report = JSON.parse(bytes);
      if (row.status !== 'Passed' || report.run_id !== row.evidence_run_id ||
          report.build_after !== row.evidence_build ||
          report.build_stable !== true || report.cleanup_pass !== true || report.secrets_recorded !== false)
        fail(`${row.id}: supplemental run does not establish an isolated Pass`);
      if (row.evidence_format === 'phase2-targeted-v1') {
        validateTargeted(row, report);
      } else if (row.evidence_format === 'uat-full-video-v1') {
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
let qaGateRevision = 'unavailable (no git checkout)';
try {
  const revision = execFileSync('git',['rev-parse','HEAD'],{cwd:new URL('.',import.meta.url),encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim();
  if (/^[a-f0-9]{40}$/.test(revision)) qaGateRevision = revision;
} catch {}
const lines = ['## Phase 2 and UX/UI historical evidence gate', '',
  '| Suite | Passed | Threshold | Source SHA-256 |', '|---|---:|---:|---|',
  ...results.map(x => `| ${x.suite} | ${x.passed}/${x.total} | ${x.suite === 'phase2' ? '≥80%' : '>90%'} | \`${x.source_sha256}\` |`),
  '', ...manifest.suites.filter(x => x.source_adjustment).map(x => `Supplement (${x.suite}): ${x.source_adjustment}`),
  '', ...manifest.suites.flatMap(s => s.cases.filter(x => x.evidence_file).map(x =>
    `Supplemental run ${x.id}: \`${x.evidence_run_id}\`; application SHA \`${x.evidence_build}\`; source SHA-256 \`${x.evidence_sha256}\`.`)),
  '', `QA gate revision: ${qaGateRevision}.`,
  '', 'Historical workbook fingerprints are preserved. Three Dec-1 Phase2 supplements retain their own application/QA SHAs and successful producer-gate fingerprints; QR images were checked by that producer, not re-rendered here. The separate Layout/Dashboard/KDS suite is excluded.',
  '', `Baseline staging build: \`${manifest.build}\`. Statuses are an evidence snapshot; this job does not rerun PIN-protected cases.`, ''];
console.log(lines.join('\n'));
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join('\n'));
