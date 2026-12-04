import fs from 'node:fs';
import path from 'node:path';
const [file,sha,ci,qa]=process.argv.slice(2),errors=[];
const keys=['fresh_table_reward_payment_audits','actor_time_entity_once','audit_contract_get_only','lower_roles_audit_denied','patch_delete_denied','audit_unchanged_after_each_attempt','order_ledger_reward_unchanged','safe_404_request_id'];
try{
 const r=JSON.parse(fs.readFileSync(file));
 if(r.test_ref!=='PF-P2-AUD-005-ISOLATED'||!r.run_id||String(r.ci_run_id)!==ci||!/^\d+$/.test(ci||''))errors.push('identity/producer CI mismatch');
 if(!/^[a-f0-9]{40}$/.test(qa||'')||r.qa_source_sha!==qa)errors.push('QA source mismatch');
 if(!/^[a-f0-9]{40}$/.test(sha||'')||r.staging_commit!==sha||r.build_after!==sha||r.build_stable!==true)errors.push('application build mismatch');
 if(r.result!=='PASSED_BRANCH_ONLY'||r.full_case_status!=='Skipped'||!['DB_LEVEL_IMMUTABILITY','SYSTEM_ERROR_SERVER_LOG_CORRELATION'].every(x=>r.remaining_coverage?.includes(x)))errors.push('full case must remain Skipped with limitations');
 if(r.cleanup_pass!==true||!['order_closed','table_available','no_active_ticket','reward_inactive'].every(k=>r.cleanup_state?.[k]===true))errors.push('owned cleanup incomplete');
 if(!keys.every(k=>r.checks?.[k]===true)||r.secrets_recorded!==false||r.token_recorded!==false)errors.push('checks/privacy incomplete');
 const uuid=x=>/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(x||'');
 const utc=x=>Date.parse(typeof x==='string'&& !/(Z|[+-]\d\d:\d\d)$/.test(x)?x+'Z':x);
 const started=utc(r.checked_at),finished=utc(r.finished_at);
 if(!Number.isFinite(started)||!Number.isFinite(finished)||finished<started||!/^\d+$/.test(r.ci_run_attempt||''))errors.push('run timestamps/attempt incomplete');
 const coverage=[['TABLE_SESSION_OPENED','table_session',r.session_id,'waiter','WAITER'],['REWARD_CREATED','reward',r.reward_id,'admin','SUPERVISOR'],['PAYMENT_RECORDED','order',r.order_id,'cashier','CASHIER'],['ORDER_REWARD_APPLIED','order',r.order_id,'cashier','CASHIER'],['ORDER_REWARD_REMOVED','order',r.order_id,'cashier','CASHIER']];
 if(!coverage.every(([action,type,id,role,wanted])=>{
  const actor=r.actors?.[role],rows=r.audit_evidence?.filter(a=>a.action===action)||[];const a=rows[0];
  return uuid(id)&&uuid(actor?.id)&&actor?.username==='qa3_'+role&&actor?.role===wanted&&rows.length===1&&a.count===1&&uuid(a.id)&&a.staff_id===actor.id&&a.staff_username===actor.username&&a.staff_role===wanted&&a.entity_type===type&&a.entity_id===id&&utc(a.created_at)>=started-1000&&utc(a.created_at)<=finished+1000;
 })||!uuid(r.payment_id)||r.audit_evidence?.find(a=>a.action==='PAYMENT_RECORDED')?.payload?.payment_id!==r.payment_id)errors.push('fresh actor/time/entity/payment binding incomplete');
 const targetIds={collection:null,table:r.audit_evidence?.find(a=>a.action==='TABLE_SESSION_OPENED')?.id,reward:r.audit_evidence?.find(a=>a.action==='REWARD_CREATED')?.id,payment:r.audit_evidence?.find(a=>a.action==='PAYMENT_RECORDED')?.id};
 if(!['PATCH','DELETE'].every(method=>Object.entries(targetIds).every(([target,id])=>r.mutation_probes?.some(p=>p.method===method&&p.target===target&&p.audit_id===id&&[403,404,405].includes(p.http)&&p.unchanged===true))))errors.push('mutation denial coverage incomplete');
 if(!['waiter','cashier','kitchen'].every(role=>r.role_denials?.[role]===403))errors.push('role guard incomplete');
 if(r.trace_probe?.http!==404||r.trace_probe?.matches!==true||!r.trace_probe?.request_id)errors.push('safe request trace incomplete');
 if(!/^[a-f0-9]{64}$/.test(r.fingerprints?.before||'')||r.fingerprints.before!==r.fingerprints.after)errors.push('state fingerprint mismatch');
}catch{errors.push('report unavailable');}
const out={test_ref:'PF-P2-AUD-005-ISOLATED',result:errors.length?'FAILED':'PASSED_BRANCH_ONLY',full_case_status:'Skipped',application_sha:sha,qa_source_sha:qa,ci_run_id:ci,errors};
fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(path.join(path.dirname(file),'GATE.json'),JSON.stringify(out,null,2)+'\n');
console.log('[P2-AUD-005-GATE] '+JSON.stringify(out));if(errors.length)process.exitCode=1;
