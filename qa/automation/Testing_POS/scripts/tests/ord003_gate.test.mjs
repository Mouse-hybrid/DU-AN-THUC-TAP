import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
const checker=path.resolve('scripts/check_ord003_report.mjs');
for(const [name,mutate,pass] of [
 ['complete approval evidence accepted',null,true],
 ['failed order cleanup rejected',r=>r.cleanup_pass=false,false],
 ['active owned approver rejected',r=>r.staff_cleanup.locked=false,false],
 ['branch-only label rejected',r=>r.result='PASSED_BRANCH_ONLY',false],
 ['incorrect denial status rejected',r=>r.http.wrong_pin=200,false],
 ['wrong app SHA rejected',r=>r.build_after='b'.repeat(40),false],
 ['unrecorded supervisor policy rejected',r=>delete r.supervisor_no_header_policy,false],
 ['false atomic denial assertion rejected',r=>r.checks.missing_and_wrong_pin_denied_atomically=false,false],
 ['missing grant audit assertion rejected',r=>r.checks.approval_grant_audit_once=false,false],
 ['stale CI evidence rejected',r=>r.ci_run_id='122',false]
])test(name,()=>{const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ord003-gate-'));try{
const keys=['missing_and_wrong_pin_denied_atomically','missing_and_invalid_header_denied_atomically','approval_bound_to_entity_action_requester','only_preparing_target_voided','only_target_ticket_cancelled','actor_approver_time_audit_once','same_key_replay_no_duplicate','no_payment_before_cleanup','owned_wrong_pin_audit_once','audit_omits_private_values','approval_grant_audit_once'];
const r={test_ref:'P2-ORD-003',run_id:'unit-test',ci_run_id:'123',result:'PASSED',cleanup_pass:true,staff_cleanup:{locked:true},build_stable:true,staging_commit:'a'.repeat(40),build_after:'a'.repeat(40),secrets_recorded:false,checks:Object.fromEntries(keys.map(k=>[k,true])),http:{missing_approval:403,missing_pin:422,wrong_pin:401,invalid_approval:403,wrong_entity:403,wrong_action:403,wrong_requester:403,approved_void:200,same_key_replay:200},supervisor_no_header_policy:'DIRECT_OVERRIDE_ALLOWED',audit:{void_count:1,grant_count:1,wrong_pin_count:1,approved_by:'owned'}};
mutate?.(r);const file=path.join(dir,'ORD003.json');fs.writeFileSync(file,JSON.stringify(r));const child=spawnSync(process.execPath,[checker,file,'a'.repeat(40),'123'],{encoding:'utf8'});assert.equal(child.status,pass?0:1,child.stderr);assert.equal(JSON.parse(fs.readFileSync(path.join(dir,'GATE.json'))).result,pass?'PASSED':'FAILED');
}finally{fs.rmSync(dir,{recursive:true,force:true});}});
