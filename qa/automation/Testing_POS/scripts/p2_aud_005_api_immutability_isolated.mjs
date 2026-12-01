import {assertOwnedOrder,assertActiveSession,assertCleaningSession} from './aud005_ownership.mjs';
import { randomUUID, createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
const base='http://160.191.47.17';
const pin=process.env.S2_STAGING_PIN || process.env.P2_QA_SEED_PASSWORD;
const expected=process.env.POS_EXPECTED_COMMIT, output=process.argv[2];
if (!pin || !/^[a-f0-9]{40}$/.test(expected || '') || !output) throw Error('Private QA PIN, full build SHA and output required');
const tokens={}, staff={}, owned={code:'Q3-1'};
let stopping=false, cleaning=false;
process.on('SIGTERM',()=>{stopping=true;});
const report={run_id:'RUN-'+new Date().toISOString().replace(/\D/g,'')+'-AUD005',test_ref:'PF-P2-AUD-005-ISOLATED',checked_at:new Date().toISOString(),
 ci_run_id:process.env.GITHUB_RUN_ID||null,ci_run_attempt:process.env.GITHUB_RUN_ATTEMPT||null,qa_source_sha:process.env.GITHUB_SHA||null,scope:'Fresh owned QA3 table/reward/payment audits; actor/time/entity; audit API PATCH/DELETE denial and stable business state. API-only, not DB or system-error log proof.',
 case_coverage:'FRESH_THREE_ACTION_AUDITS_AND_API_IMMUTABILITY_ONLY',full_case_status:'Skipped',remaining_coverage:['DB_LEVEL_IMMUTABILITY','SYSTEM_ERROR_SERVER_LOG_CORRELATION'],secrets_recorded:false,token_recorded:false,checks:{},cleanup_pass:false};
function checkpoint(){mkdirSync(dirname(output),{recursive:true});writeFileSync(output.replace(/\.json$/, '_ownership.json'),JSON.stringify({run_id:report.run_id,test_ref:report.test_ref,cleanup_verified:report.cleanup_pass===true,owned},null,2)+'\n');}
const safe=e=>{let s=String(e).replaceAll(pin,'<REDACTED>');for(const t of Object.values(tokens))s=s.replaceAll(t,'<REDACTED>');return s;};
async function req(method,path,role,body,key,extraHeaders={}){
  if(stopping&&!cleaning)throw Error('Execution budget reached; reserving time for owned cleanup');
  if(role&&!['GET','HEAD'].includes(method)&&owned.orderId&&path.split('?')[0].startsWith('/api/v1/orders/'+owned.orderId+'/')){
    const current=await order();
    if(!['PAID','CLOSED'].includes(current.status))assertActiveSession(await table(),owned);
    if(path.endsWith('/send-to-kitchen')||path.endsWith('/items'))path+='?expected_version='+current.current_version;
  }
  const headers={Accept:'application/json',...extraHeaders};
  if(role) headers.Authorization='Bearer '+tokens[role];
  if(body!==undefined)headers['Content-Type']='application/json';
  if(!['GET','HEAD'].includes(method))headers['Idempotency-Key']=key || randomUUID();
  if(!['GET','HEAD'].includes(method)&&role)checkpoint();
  const r=await fetch(base+path,{method,headers,body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(25000)});
  let data;try{data=await r.json();}catch{data=null;}return{http:r.status,data,request_id:r.headers.get('x-request-id')};
}
async function must(method,path,role,http,body,key){const r=await req(method,path,role,body,key);if(r.http!==http)throw Error(method+' '+path+': HTTP '+r.http+', expected '+http);return r.data;}
const order=async()=>{const o=await must('GET','/api/v1/orders/'+owned.orderId,'admin',200);assertOwnedOrder(o,owned);return o;};
const table=()=>must('GET','/api/v1/tables/'+owned.tableId,'admin',200);
async function version(){const v=await must('GET','/version',null,200);if(v.environment!=='staging')throw Error('Wrong environment');return v.commit;}
const sorted=rows=>[...rows].sort((a,b)=>a.id.localeCompare(b.id));
const digest=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const auditEntity=(type,id)=>must('GET','/api/v1/audit-logs?entity_type='+type+'&entity_id='+id+'&limit=500','admin',200);
async function reward(){const rows=await must('GET','/api/v1/rewards?active_only=false','admin',200);const r=rows.find(x=>x.id===owned.rewardId);check(r?.name===owned.rewardBody.name,'Reward ownership mismatch');return r;}
async function snapshot(){return {order:await order(),payments:await must('GET','/api/v1/orders/'+owned.orderId+'/payments','cashier',200),reward:await reward(),session_audit:sorted(await auditEntity('table_session',owned.sessionId)),reward_audit:sorted(await auditEntity('reward',owned.rewardId)),order_audit:sorted(await must('GET','/api/v1/audit-logs?order_id='+owned.orderId+'&limit=500','admin',200))};}
function check(value,label){if(!value)throw Error(label);return true;}
async function cleanup(){
  cleaning=true;
  if(owned.openPending&&!owned.sessionId)owned.sessionId=(await must('POST','/api/v1/tables/'+owned.tableId+'/open-session','waiter',201,{guest_count:1},owned.openKey)).id;
  if(owned.openPending&&!owned.sessionId)throw Error('CLEANUP REQUIRED: own session ID unconfirmed');
  if(!owned.sessionId)return true;
  if(owned.orderPending&&!owned.orderId)owned.orderId=(await must('POST','/api/v1/orders','waiter',201,{table_session_id:owned.sessionId},owned.orderKey)).id;
  if(owned.orderPending&&!owned.orderId)throw Error('CLEANUP REQUIRED: own order ID unconfirmed');
  const t=await table();
  if(t.current_session?.id===owned.sessionId)assertActiveSession(t,owned);
  else await assertOwnedCleaning(t);
  const ids=(t.orders||[]).filter(x=>x.table_session_id===owned.sessionId).map(x=>x.id);
  if(ids.length>1 || ids.some(id=>owned.orderId && id!==owned.orderId))throw Error('CLEANUP REQUIRED: unexpected order');
  if(ids.length&&!owned.orderId)throw Error('CLEANUP REQUIRED: unrecognized order');
  if(!owned.orderId) {
    throw Error('CLEANUP REQUIRED: empty session retained; table-ID-only cancellation is not ownership-bound');
  } else {
    let o=await order();if(o.table_session_id!==owned.sessionId)throw Error('CLEANUP REQUIRED: order ownership changed');
    const ownNotes=new Set(['QA '+report.run_id+' item']);
    if(o.items.some(x=>!ownNotes.has(x.note)))throw Error('CLEANUP REQUIRED: unrecognized item; no service/payment attempted');
    if(!o.items.length && o.status==='NEW') {
      throw Error('CLEANUP REQUIRED: empty order retained; table-ID-only cancellation is not ownership-bound');
    } else {
      if(o.items.some(x=>x.status==='CREATED'))await must('POST','/api/v1/orders/'+owned.orderId+'/send-to-kitchen','waiter',200);
      for(const item of (await order()).items){
        for(const [state,action,role] of [['SENT','start-cooking','kitchen'],['PREPARING','mark-ready','kitchen'],['READY','pickup','waiter'],['PICKED_UP','served','waiter']]){
          if((await order()).items.find(x=>x.id===item.id)?.status===state)await must('POST',`/api/v1/orders/${owned.orderId}/items/${item.id}/${action}`,role,200);
        }
      }
      if((await order()).items.some(x=>x.status!=='SERVED'))throw Error('CLEANUP REQUIRED: item not served');
      if(!['BILLING','PAID','CLOSED'].includes((await order()).status))await must('POST','/api/v1/orders/'+owned.orderId+'/request-billing','waiter',200);
      if((await order()).status==='BILLING')await must('POST','/api/v1/orders/'+owned.orderId+'/pay','cashier',200);
      if((await order()).status==='PAID')await must('POST','/api/v1/orders/'+owned.orderId+'/close','cashier',200);
      if((await table()).status==='CLEANING'){await assertOwnedCleaning(await table());await must('POST','/api/v1/tables/'+owned.tableId+'/mark-clean','waiter',200);}
    }
  }
  const final=await table();const queue=await must('GET','/api/v1/kitchen/queue','kitchen',200);
  report.cleanup_state={table_available:final.status==='AVAILABLE'&&!final.current_session,order_closed:!owned.orderId||(await order()).status==='CLOSED',no_active_ticket:!queue.some(x=>x.order_id===owned.orderId)};
  return Object.values(report.cleanup_state).every(Boolean);
}
async function assertOwnedCleaning(t){
 const rows=await must('GET','/api/v1/audit-logs?action=TABLE_SESSION_OPENED&sort=desc&limit=500','admin',200);
 const latest=rows.find(a=>a.entity_type==='table_session'&&a.payload?.table_id===owned.tableId);
 const paid=(await must('GET','/api/v1/audit-logs?order_id='+owned.orderId+'&action=ORDER_PAID&limit=100','admin',200)).find(a=>a.entity_id===owned.orderId);
 assertCleaningSession(t,owned,latest?.entity_id,paid);
}
async function cleanupReward(){
 cleaning=true;
 if(owned.rewardPending&&!owned.rewardId)owned.rewardId=(await must('POST','/api/v1/rewards','admin',201,owned.rewardBody,owned.rewardKey)).id;
 if(owned.rewardPending&&!owned.rewardId)throw Error('CLEANUP REQUIRED: reward ID unconfirmed');
 if(!owned.rewardId)return true;
 await reward();await must('PATCH','/api/v1/rewards/'+owned.rewardId,'admin',200,{is_active:false});
 return (await reward()).is_active===false;
}
function evidence(rows,action,type,id,role){
 const matches=rows.filter(x=>x.action===action&&x.entity_type===type&&x.entity_id===id);
 check(matches.length===1,'Audit action not exactly once: '+action);const a=matches[0];
 const stamp=Date.parse(a.created_at.endsWith('Z')||/[+-]\d\d:\d\d$/.test(a.created_at)?a.created_at:a.created_at+'Z');
 check(a.staff_id===staff[role].id&&a.staff_username===staff[role].username&&a.staff_role===staff[role].role&&stamp>=Date.parse(report.checked_at)-1000&&stamp<=Date.now()+1000,'Audit actor/time/entity mismatch: '+action);
 return {action,count:matches.length,id:a.id,staff_id:a.staff_id,staff_username:a.staff_username,staff_role:a.staff_role,entity_type:a.entity_type,entity_id:a.entity_id,created_at:a.created_at,payload:a.payload};
}
let before,failure,cleanupError,rewardError;
try{
 before=await version();report.staging_commit=before;check(before===expected,'PENDING_BUILD: pinned SHA differs');
 check(/^[a-f0-9]{40}$/.test(report.qa_source_sha||''),'QA source SHA required');
 const spec=await must('GET','/openapi.json',null,200);
 const routes=Object.entries(spec.paths).filter(([p])=>p.startsWith('/api/v1/audit-logs'));
 report.checks.audit_contract_get_only=check(routes.length>=3&&routes.every(([,v])=>Object.keys(v).filter(k=>['get','post','patch','delete','put'].includes(k)).every(k=>k==='get')),'Unexpected audit write contract');
 for(const [role,username,wanted] of [['admin','qa3_admin','SUPERVISOR'],['waiter','qa3_waiter','WAITER'],['cashier','qa3_cashier','CASHIER'],['kitchen','qa3_kitchen','KITCHEN']]){
  const r=await must('POST','/api/v1/auth/login',null,200,{username,password:pin});
  check(r.staff?.role===wanted&&r.staff.username===username&&r.access_token,'PENDING_FIXTURE: QA role mismatch');tokens[role]=r.access_token;staff[role]=r.staff;
 }
 check(new Set(Object.values(staff).map(s=>s.outlet_id)).size===1&&!!staff.admin.outlet_id,'PENDING_FIXTURE: QA roles must share outlet');
 report.actors=Object.fromEntries(['admin','waiter','cashier'].map(role=>[role,{id:staff[role].id,username:staff[role].username,role:staff[role].role}]));
 const t=(await must('GET','/api/v1/tables','waiter',200)).find(t=>t.code===owned.code);check(t?.status==='AVAILABLE','PENDING_FIXTURE: Q3-1 must be AVAILABLE');owned.tableId=t.id;owned.note='QA '+report.run_id+' item';
 const menu=await must('GET','/api/v1/menu?available_only=true','waiter',200);const item=menu.find(x=>x.is_available&&x.station_id&&!x.has_modifiers&&Number(x.price)>1);check(item,'PENDING_FIXTURE: positive mapped item required');owned.menuId=item.id;
 owned.openPending=true;owned.openKey=randomUUID();owned.sessionId=(await must('POST','/api/v1/tables/'+t.id+'/open-session','waiter',201,{guest_count:1},owned.openKey)).id;
 owned.orderPending=true;owned.orderKey=randomUUID();owned.orderId=(await must('POST','/api/v1/orders','waiter',201,{table_session_id:owned.sessionId},owned.orderKey)).id;
 await must('POST','/api/v1/orders/'+owned.orderId+'/items','waiter',201,{items:[{menu_item_id:item.id,quantity:1,note:'QA '+report.run_id+' item'}]});
 owned.rewardBody={name:'QA AUD005 '+report.run_id,reward_type:'FIXED',value:'1.00',min_order_amount:'0'};owned.rewardPending=true;owned.rewardKey=randomUUID();
 owned.rewardId=(await must('POST','/api/v1/rewards','admin',201,owned.rewardBody,owned.rewardKey)).id;
 const applied=await must('POST','/api/v1/orders/'+owned.orderId+'/rewards','cashier',201,{reward_id:owned.rewardId});
 check(applied.applied_reward?.id,'Reward apply ID missing');await must('DELETE','/api/v1/orders/'+owned.orderId+'/rewards/'+applied.applied_reward.id,'cashier',200);
 await must('POST','/api/v1/orders/'+owned.orderId+'/send-to-kitchen','waiter',200);
 owned.itemId=(await order()).items.find(x=>x.note===owned.note&&x.menu_item_id===owned.menuId)?.id;check(owned.itemId,'Own item missing');
 for(const [action,role] of [['start-cooking','kitchen'],['mark-ready','kitchen'],['pickup','waiter'],['served','waiter']])await must('POST',`/api/v1/orders/${owned.orderId}/items/${owned.itemId}/${action}`,role,200);
 await must('POST','/api/v1/orders/'+owned.orderId+'/request-billing','waiter',200);
 const paid=await must('POST','/api/v1/orders/'+owned.orderId+'/payments','cashier',201,{method:'CASH'});owned.paymentId=paid.payment?.id;
 check(owned.paymentId&&paid.order_status==='PAID'&&paid.payment.status==='SUCCEEDED'&&Number(paid.summary.remaining)===0,'CASH payment not settled');
 const established=await snapshot();report.fingerprints={before:digest(established)};
 report.audit_evidence=[evidence(established.session_audit,'TABLE_SESSION_OPENED','table_session',owned.sessionId,'waiter'),evidence(established.reward_audit,'REWARD_CREATED','reward',owned.rewardId,'admin'),evidence(established.order_audit,'PAYMENT_RECORDED','order',owned.orderId,'cashier'),evidence(established.order_audit,'ORDER_REWARD_APPLIED','order',owned.orderId,'cashier'),evidence(established.order_audit,'ORDER_REWARD_REMOVED','order',owned.orderId,'cashier')];
 check(report.audit_evidence.find(x=>x.action==='PAYMENT_RECORDED').payload?.payment_id===owned.paymentId&&established.payments.payments.length===1,'Payment audit not bound to one ledger payment');
 report.checks.fresh_table_reward_payment_audits=true;report.checks.actor_time_entity_once=true;
 report.role_denials={};for(const role of ['waiter','cashier','kitchen']){const r=await req('GET','/api/v1/audit-logs?entity_id='+owned.orderId,role);report.role_denials[role]=r.http;check(r.http===403,'Lower role audit access unexpectedly allowed');}
 report.checks.lower_roles_audit_denied=true;
 report.mutation_probes=[];
 const targets=[['collection','/api/v1/audit-logs'],...['table','reward','payment'].map((label,i)=>[label,'/api/v1/audit-logs/'+report.audit_evidence[i].id])];
 for(const method of ['PATCH','DELETE'])for(const [target,path] of targets){
  const r=await req(method,path,'admin',method==='PATCH'?{action:'QA_AUD005_TAMPER',entity_id:owned.orderId}:undefined);
  const unchanged=digest(await snapshot())===report.fingerprints.before;report.mutation_probes.push({method,target,audit_id:target==='collection'?null:path.split('/').at(-1),http:r.http,unchanged});
  check([403,404,405].includes(r.http),'Audit write was not denied');check(unchanged,'Audit or business state changed after audit mutation attempt');
 }
 report.checks.patch_delete_denied=true;report.checks.audit_unchanged_after_each_attempt=true;report.checks.order_ledger_reward_unchanged=true;
 const traceId='qa-aud005-'+randomUUID();const trace=await req('GET','/api/v1/orders/'+randomUUID(),'admin',undefined,undefined,{'X-Request-ID':traceId});
 report.trace_probe={http:trace.http,request_id:trace.request_id,matches:trace.request_id===traceId,scope:'404 correlation header only; no 5xx or server log assertion'};
 report.checks.safe_404_request_id=check(trace.http===404&&trace.request_id===traceId,'Safe 404 request correlation missing');
 report.fingerprints.after=digest(await snapshot());check(report.fingerprints.before===report.fingerprints.after,'Final business/audit snapshot changed');
}catch(e){failure=safe(e);}
let orderClean=false,rewardClean=false;
try{orderClean=await cleanup();}catch(e){cleanupError=safe(e);}
try{rewardClean=await cleanupReward();}catch(e){rewardError=safe(e);}
report.cleanup_state={...(report.cleanup_state||{}),reward_inactive:rewardClean};report.cleanup_pass=orderClean&&rewardClean;
try{report.build_after=await version();}catch{report.build_after=null;}
report.build_stable=before===expected&&report.build_after===expected;
report.finished_at=new Date().toISOString();report.table_code=owned.code;report.order_id=owned.orderId;report.session_id=owned.sessionId;report.reward_id=owned.rewardId;report.payment_id=owned.paymentId;
report.result=!failure&&!cleanupError&&!rewardError&&report.cleanup_pass&&report.build_stable?'PASSED_BRANCH_ONLY':cleanupError||rewardError?'INCONCLUSIVE':failure?.includes('PENDING_')?'PENDING':'FAILED';
if(failure)report.error=failure;if(cleanupError||rewardError)report.cleanup_required=[cleanupError,rewardError].filter(Boolean);
checkpoint();mkdirSync(dirname(output),{recursive:true});writeFileSync(output,JSON.stringify(report,null,2)+'\n');
console.log('[P2-AUD-005] Result: '+JSON.stringify(report));if(report.result!=='PASSED_BRANCH_ONLY')process.exitCode=1;
