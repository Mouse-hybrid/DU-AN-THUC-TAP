import { readFileSync, writeFileSync } from 'node:fs';
import { join, basename } from 'node:path';
const [dir, sha, ciRun] = process.argv.slice(2);
const errors = [];
const required = {
  'P2-QR-008': ['public_api_table_bound','anonymous_browser_table_bound','staff_cross_outlet_404','foreign_order_id_never_leaks','three_owned_orders'],
  'P2-ORD-001': ['matching_version_accepted','all_stale_endpoints_409_current_version','stale_writes_leave_state_unchanged','same_key_replay_before_version_check','fresh_client_update_accepted','second_stale_patch_denied','no_payment_before_cleanup'],
};
const reports = [];
if (!dir || !/^[a-f0-9]{40}$/.test(sha || '') || !ciRun) errors.push('Missing immutable gate inputs');
for (const [name, file] of [['P2-QR-008','QR.json'],['P2-ORD-001','ORD.json']]) {
  try {
    const r = JSON.parse(readFileSync(join(dir, file), 'utf8'));
    reports.push(r);
    if (r.test_ref !== name || !r.run_id || !Number.isFinite(Date.parse(r.checked_at))) errors.push(name+': invalid report identity');
    if (String(r.ci_run_id) !== ciRun) errors.push(name+': stale CI run');
    if (r.staging_commit !== sha || r.build_after !== sha || r.build_stable !== true) errors.push(name+': build mismatch');
    if (r.result !== 'PASSED' || r.cleanup_pass !== true || r.secrets_recorded !== false) errors.push(name+': result/cleanup/privacy failed');
    if (!required[name].every(k => r.checks?.[k] === true) || !Object.values(r.checks || {}).every(v=>v === true)) errors.push(name+': missing or false checks');
    if (name === 'P2-QR-008') {
      if (r.browser_checks?.length !== 3 || new Set(r.browser_checks?.map(x=>x.code)).size !== 3 || new Set(r.browser_checks?.map(x=>x.screenshot)).size !== 3) errors.push(name+': three distinct browser tables/screenshots required');
      for (const row of r.browser_checks || []) {
        if (!row.screenshot || basename(row.screenshot) !== row.screenshot || !row.own_item_only) throw Error('Invalid screenshot reference');
        const png = readFileSync(join(dir, row.screenshot));
        if (!png.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) throw Error('Invalid PNG');
      }
    } else if (r.stale_probes?.length !== 7 || new Set(r.stale_probes?.map(p=>p.operation)).size !== 7 || !r.stale_probes.every(p=>p.http === 409 && p.matches === true)) errors.push(name+': incomplete stale mutation matrix');
  } catch { errors.push(name+': report or screenshot unavailable'); }
}
const passed = errors.length === 0;
const output = { checked_at: new Date().toISOString(), result: passed?'PASSED':'FAILED', application_sha:sha,
  ci_run_id:ciRun, qa_source_sha:process.env.EVIDENCE_QA_SHA || process.env.GITHUB_SHA || null,
  validation_run_id:process.env.GITHUB_RUN_ID || null, validator_source_sha:process.env.GITHUB_SHA || null,
  cases: reports.map(r=>({test_ref:r.test_ref,run_id:r.run_id,result:r.result,cleanup_pass:r.cleanup_pass})), errors };
if (dir) {
  writeFileSync(join(dir,'P2_TARGETED_GATE.json'),JSON.stringify(output,null,2)+'\n');
  writeFileSync(join(dir,'P2_TARGETED_SUMMARY.md'),`### Phase 2 targeted retest\n\nApplication: ${sha}\n\nQA source: ${output.qa_source_sha}\n\nBusiness evidence CI run: ${ciRun}\n\nValidation CI run: ${output.validation_run_id}\n\nValidator source: ${output.validator_source_sha}\n\n| Case | Run | Result | Cleanup |\n|---|---|---|---|\n`+output.cases.map(r=>`| ${r.test_ref} | ${r.run_id} | ${r.result} | ${r.cleanup_pass} |`).join('\n')+`\n\nGate: ${output.result}\n`+errors.map(e=>`- ${e}`).join('\n')+'\n');
}
console.log('P2 evidence gate '+output.result+'; '+JSON.stringify(output));
if (!passed) process.exitCode=1;
