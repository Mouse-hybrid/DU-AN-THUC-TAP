import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
const checker=path.resolve('scripts/check_aud005_branch_report.mjs');
const sha='a'.repeat(40), qa='b'.repeat(40);
const keys=['fresh_table_reward_payment_audits','actor_time_entity_once','audit_contract_get_only','lower_roles_audit_denied','patch_delete_denied','audit_unchanged_after_each_attempt','order_ledger_reward_unchanged','safe_404_request_id'];
function valid(){
 const ids={session_id:'11111111-1111-4111-8111-111111111111',reward_id:'22222222-2222-4222-8222-222222222222',order_id:'33333333-3333-4333-8333-333333333333',payment_id:'44444444-4444-4444-8444-444444444444'};
 const actors={waiter:{id:'55555555-5555-4555-8555-555555555555',username:'qa3_waiter',role:'WAITER'},admin:{id:'66666666-6666-4666-8666-666666666666',username:'qa3_admin',role:'SUPERVISOR'},cashier:{id:'77777777-7777-4777-8777-777777777777',username:'qa3_cashier',role:'CASHIER'}};
 const audit_evidence=[['TABLE_SESSION_OPENED','table_session',ids.session_id,'waiter'],['REWARD_CREATED','reward',ids.reward_id,'admin'],['PAYMENT_RECORDED','order',ids.order_id,'cashier'],['ORDER_REWARD_APPLIED','order',ids.order_id,'cashier'],['ORDER_REWARD_REMOVED','order',ids.order_id,'cashier']].map(([action,entity_type,entity_id,role],i)=>({action,count:1,id:`88888888-8888-4888-8888-88888888888${i}`,staff_id:actors[role].id,staff_username:actors[role].username,staff_role:actors[role].role,entity_type,entity_id,created_at:'2026-12-01T00:00:01Z',payload:action==='PAYMENT_RECORDED'?{payment_id:ids.payment_id}:{}}));
 return {...ids,actors,checked_at:'2026-12-01T00:00:00Z',finished_at:'2026-12-01T00:00:10Z',test_ref:'PF-P2-AUD-005-ISOLATED',run_id:'RUN-unit-AUD005',ci_run_id:'123',ci_run_attempt:'1',qa_source_sha:qa,result:'PASSED_BRANCH_ONLY',full_case_status:'Skipped',remaining_coverage:['DB_LEVEL_IMMUTABILITY','SYSTEM_ERROR_SERVER_LOG_CORRELATION'],checks:Object.fromEntries(keys.map(k=>[k,true])),secrets_recorded:false,token_recorded:false,cleanup_pass:true,cleanup_state:{order_closed:true,table_available:true,no_active_ticket:true,reward_inactive:true},build_stable:true,staging_commit:sha,build_after:sha,audit_evidence,mutation_probes:['PATCH','DELETE'].flatMap(method=>['collection','table','reward','payment'].map((target,i)=>({method,target,audit_id:i?audit_evidence[i-1].id:null,http:404,unchanged:true}))),role_denials:{waiter:403,cashier:403,kitchen:403},trace_probe:{http:404,request_id:'qa-test',matches:true},fingerprints:{before:'c'.repeat(64),after:'c'.repeat(64)}};
}
for(const [name,mutate,pass] of [
 ['accept complete branch evidence',null,true],
 ['reject unrelated order audit',r=>r.audit_evidence[2].entity_id=r.reward_id,false],
 ['reject old audit timestamp',r=>r.audit_evidence[2].created_at='2026-11-01T00:00:00Z',false],
 ['reject missing role evidence',r=>delete r.audit_evidence[2].staff_role,false],
 ['reject wrong actor',r=>r.audit_evidence[0].staff_id=r.actors.admin.id,false],
 ['reject missing apply audit',r=>r.audit_evidence.splice(3,1),false],
 ['reject mismatched payment audit',r=>r.audit_evidence[2].payload.payment_id=r.reward_id,false],
 ['reject unrelated mutation target',r=>r.mutation_probes[1].audit_id=r.order_id,false],
 ['reject promoted full Pass',r=>r.result='PASSED',false],
 ['reject full-case Passed',r=>r.full_case_status='Passed',false],
 ['reject missing system-error limitation',r=>r.remaining_coverage=[],false],
 ['reject failed reward cleanup',r=>r.cleanup_state.reward_inactive=false,false],
 ['reject changed audit payload',r=>r.mutation_probes[2].unchanged=false,false],
 ['reject writable audit route',r=>r.mutation_probes[1].http=200,false],
 ['reject missing payment audit',r=>r.audit_evidence.pop(),false],
 ['reject stale producer CI',r=>r.ci_run_id='122',false],
 ['reject wrong QA SHA',r=>r.qa_source_sha='d'.repeat(40),false],
 ['reject wrong app SHA',r=>r.build_after='e'.repeat(40),false],
 ['reject false role guard',r=>r.role_denials.waiter=200,false],
 ['reject state fingerprint mismatch',r=>r.fingerprints.after='d'.repeat(64),false],
 ['reject omitted checks',r=>delete r.checks.actor_time_entity_once,false],
])test(name,()=>{const dir=fs.mkdtempSync(path.join(os.tmpdir(),'aud005-gate-'));try{const r=valid();mutate?.(r);const file=path.join(dir,'AUD005.json');fs.writeFileSync(file,JSON.stringify(r));const child=spawnSync(process.execPath,[checker,file,sha,'123',qa],{encoding:'utf8'});assert.equal(child.status,pass?0:1,child.stderr);const out=JSON.parse(fs.readFileSync(path.join(dir,'GATE.json')));assert.equal(out.result,pass?'PASSED_BRANCH_ONLY':'FAILED');assert.equal(out.full_case_status,'Skipped');}finally{fs.rmSync(dir,{recursive:true,force:true});}});
