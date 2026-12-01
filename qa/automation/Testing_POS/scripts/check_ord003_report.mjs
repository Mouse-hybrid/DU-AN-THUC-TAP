import fs from 'node:fs';
import path from 'node:path';
const [file,sha,ci]=process.argv.slice(2),errors=[];
const checks=['missing_and_wrong_pin_denied_atomically','missing_and_invalid_header_denied_atomically','approval_bound_to_entity_action_requester','only_preparing_target_voided','only_target_ticket_cancelled','actor_approver_time_audit_once','same_key_replay_no_duplicate','no_payment_before_cleanup','owned_wrong_pin_audit_once','audit_omits_private_values','approval_grant_audit_once'];
try{
 const r=JSON.parse(fs.readFileSync(file));
 if(r.test_ref!=='P2-ORD-003'||!r.run_id||String(r.ci_run_id)!==ci)errors.push('report identity/run mismatch');
 if(r.result!=='PASSED'||r.cleanup_pass!==true||r.staff_cleanup?.locked!==true||r.build_stable!==true||r.staging_commit!==sha||r.build_after!==sha||!/^[a-f0-9]{40}$/.test(sha||''))errors.push('result/cleanup/build mismatch');
 if(!checks.every(k=>r.checks?.[k]===true)||r.secrets_recorded!==false)errors.push('checks/privacy mismatch');
 const expected={missing_approval:403,missing_pin:422,wrong_pin:401,invalid_approval:403,wrong_entity:403,wrong_action:403,wrong_requester:403,approved_void:200,same_key_replay:200};
 if(!Object.entries(expected).every(([k,v])=>r.http?.[k]===v))errors.push('HTTP coverage incomplete');
 if(!['DIRECT_OVERRIDE_ALLOWED','PIN_REQUIRED'].includes(r.supervisor_no_header_policy))errors.push('Supervisor policy not recorded');
 if(r.audit?.grant_count!==1||r.audit?.void_count!==1||r.audit?.wrong_pin_count!==1||!r.audit?.approved_by)errors.push('audit coverage incomplete');
}catch{errors.push('report unavailable');}
const result={test_ref:'P2-ORD-003',result:errors.length?'FAILED':'PASSED',ci_run_id:ci,application_sha:sha,qa_source_sha:process.env.GITHUB_SHA||null,errors};
fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(path.join(path.dirname(file),'GATE.json'),JSON.stringify(result,null,2)+'\n');
console.log('[P2-ORD-003-GATE] '+JSON.stringify(result));if(errors.length)process.exitCode=1;
