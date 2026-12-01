import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
const base='http://160.191.47.17';
const pin=process.env.S2_STAGING_PIN || process.env.P2_QA_SEED_PASSWORD;
const expected=process.env.POS_EXPECTED_COMMIT, output=process.argv[2];
if (!pin || !/^[a-f0-9]{40}$/.test(expected || '') || !output) throw Error('Private QA PIN, full build SHA and output required');
const tokens={}, owned={code:'Q3-1'};
let stopping=false, cleaning=false;
process.on('SIGTERM',()=>{stopping=true;});
const report={run_id:'RUN-'+new Date().toISOString().replace(/\D/g,'')+'-P2ORD001',test_ref:'P2-ORD-001',checked_at:new Date().toISOString(),
  ci_run_id:process.env.GITHUB_RUN_ID || null,scope:'QA3 owned order: two authorized clients; seven stale mutation guards, idempotency replay, fresh update, stable order/history/audit/ledger/tickets; owned cleanup. UI excluded.',
  case_coverage:'SEVEN_STALE_ORDER_MUTATIONS_AND_REPLAY',secrets_recorded:false,checks:{},cleanup_pass:false};
function checkpoint(){mkdirSync(dirname(output),{recursive:true});writeFileSync(output.replace(/\.json$/, '_ownership.json'),JSON.stringify({run_id:report.run_id,test_ref:report.test_ref,cleanup_verified:report.cleanup_pass===true,owned},null,2)+'\n');}
const safe=e=>{let s=String(e).replaceAll(pin,'<REDACTED>');for(const t of Object.values(tokens))s=s.replaceAll(t,'<REDACTED>');return s;};
async function req(method,path,role,body,key){
  if(stopping&&!cleaning)throw Error('Execution budget reached; reserving time for owned cleanup');
  const headers={Accept:'application/json'};
  if(role) headers.Authorization='Bearer '+tokens[role];
  if(body!==undefined)headers['Content-Type']='application/json';
  if(!['GET','HEAD'].includes(method))headers['Idempotency-Key']=key || randomUUID();
  if(!['GET','HEAD'].includes(method)&&role)checkpoint();
  const r=await fetch(base+path,{method,headers,body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(25000)});
  let data;try{data=await r.json();}catch{data=null;}return{http:r.status,data};
}
async function must(method,path,role,http,body,key){const r=await req(method,path,role,body,key);if(r.http!==http)throw Error(method+' '+path+': HTTP '+r.http+', expected '+http);return r.data;}
const order=()=>must('GET','/api/v1/orders/'+owned.orderId,'admin',200);
const table=()=>must('GET','/api/v1/tables/'+owned.tableId,'admin',200);
async function version(){const v=await must('GET','/version',null,200);if(v.environment!=='staging')throw Error('Wrong environment');return v.commit;}
async function snapshot(){
  const o=await order();
  const versions=await must('GET','/api/v1/orders/'+owned.orderId+'/versions','admin',200);
  const audit=await must('GET','/api/v1/audit-logs?order_id='+owned.orderId+'&limit=500','admin',200);
  const payments=await must('GET','/api/v1/orders/'+owned.orderId+'/payments','cashier',200);
  const queue=(await must('GET','/api/v1/kitchen/queue','kitchen',200)).filter(x=>x.order_id===owned.orderId);
  return{o,versions,audit,payments,queue};
}
function check(value,label){if(!value)throw Error(label);return true;}
async function cleanup(){
  cleaning=true;
  if(owned.openPending&&!owned.sessionId)owned.sessionId=(await must('POST','/api/v1/tables/'+owned.tableId+'/open-session','waiter',201,{guest_count:1},owned.openKey)).id;
  if(owned.openPending&&!owned.sessionId)throw Error('CLEANUP REQUIRED: own session ID unconfirmed');
  if(!owned.sessionId)return true;
  if(owned.orderPending&&!owned.orderId)owned.orderId=(await must('POST','/api/v1/orders','waiter',201,{table_session_id:owned.sessionId},owned.orderKey)).id;
  if(owned.orderPending&&!owned.orderId)throw Error('CLEANUP REQUIRED: own order ID unconfirmed');
  const t=await table();
  if(t.current_session?.id!==owned.sessionId && !(t.status==='CLEANING'&&!t.current_session&&owned.orderId))throw Error('CLEANUP REQUIRED: session ownership changed');
  const ids=(t.orders||[]).filter(x=>x.table_session_id===owned.sessionId).map(x=>x.id);
  if(ids.length>1 || ids.some(id=>owned.orderId && id!==owned.orderId))throw Error('CLEANUP REQUIRED: unexpected order');
  if(ids.length&&!owned.orderId)throw Error('CLEANUP REQUIRED: unrecognized order');
  if(!owned.orderId) {
    await must('POST','/api/v1/tables/'+owned.tableId+'/session/cancel','waiter',200,{reason:'QA ORD001 owned empty-session cleanup'});
  } else {
    let o=await order();if(o.table_session_id!==owned.sessionId)throw Error('CLEANUP REQUIRED: order ownership changed');
    const ownNotes=new Set([' client A',' client B',' stale edit',' stale client A'].map(s=>'QA '+report.run_id+s));
    if(o.items.some(x=>!ownNotes.has(x.note)))throw Error('CLEANUP REQUIRED: unrecognized item; no service/payment attempted');
    if(!o.items.length && o.status==='NEW') {
      await must('POST','/api/v1/tables/'+owned.tableId+'/session/cancel','waiter',200,{reason:'QA ORD001 owned empty-order cleanup'});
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
      if((await table()).status==='CLEANING')await must('POST','/api/v1/tables/'+owned.tableId+'/mark-clean','waiter',200);
    }
  }
  const final=await table();const queue=await must('GET','/api/v1/kitchen/queue','kitchen',200);
  report.cleanup_state={table_available:final.status==='AVAILABLE'&&!final.current_session,order_closed:!owned.orderId||(await order()).status==='CLOSED',no_active_ticket:!queue.some(x=>x.order_id===owned.orderId)};
  return Object.values(report.cleanup_state).every(Boolean);
}
let before,failure,cleanupError;
try{
  before=await version();report.staging_commit=before;check(before===expected,'PENDING_BUILD: pinned SHA differs');
  const spec=await must('GET','/openapi.json',null,200);
  check(spec.paths?.['/api/v1/orders/{order_id}/items']?.post?.parameters?.some(p=>p.name==='expected_version'),'PENDING_CONTRACT: expected_version absent');
  for(const [role,username,wanted] of [['admin','qa3_admin','SUPERVISOR'],['waiter','qa3_waiter','WAITER'],['cashier','qa3_cashier','CASHIER'],['kitchen','qa3_kitchen','KITCHEN']]){
    const response=await req('POST','/api/v1/auth/login',null,{username,password:pin});
    check(response.http===200,'PENDING_FIXTURE: '+username+' login HTTP '+response.http);
    const r=response.data;
    check(r.staff?.role===wanted && !!r.access_token,'PENDING_FIXTURE: QA role mismatch');tokens[role]=r.access_token;
  }
  const tables=await must('GET','/api/v1/tables','waiter',200);const t=tables.find(x=>x.code===owned.code);
  check(t?.status==='AVAILABLE','PENDING_FIXTURE: Q3-1 must be AVAILABLE');owned.tableId=t.id;
  const menu=await must('GET','/api/v1/menu?available_only=true','waiter',200);
  const item=menu.find(x=>x.is_available&&x.station_id&&!x.has_modifiers);check(item,'PENDING_FIXTURE: mapped menu item required');
  owned.openPending=true;owned.openKey=randomUUID();
  owned.sessionId=(await must('POST','/api/v1/tables/'+t.id+'/open-session','waiter',201,{guest_count:1},owned.openKey)).id;
  owned.orderPending=true;owned.orderKey=randomUUID();
  owned.orderId=(await must('POST','/api/v1/orders','waiter',201,{table_session_id:owned.sessionId},owned.orderKey)).id;
  const initial=await order(), v0=initial.current_version;check(Number.isInteger(v0)&&v0>=1,'PENDING_FIXTURE: invalid current_version');
  const path='/api/v1/orders/'+owned.orderId, key=randomUUID();
  const body={items:[{menu_item_id:item.id,quantity:1,note:'QA '+report.run_id+' client A'}]};
  const accepted=await must('POST',path+'/items?expected_version='+v0,'waiter',201,body,key);
  const established=await snapshot(), v1=established.o.current_version;owned.itemId=established.o.items[0]?.id;
  report.checks.matching_version_accepted=check(v1===v0+1&&established.o.items.length===1&&!!owned.itemId,'Matching version did not create exactly one item/version');
  const probes=[['POST','/items',body],['PATCH','/items/'+owned.itemId,{note:'QA '+report.run_id+' stale edit'}],['DELETE','/items/'+owned.itemId,undefined],['POST','/send-to-kitchen',undefined],['POST','/items/'+owned.itemId+'/void',{reason:'QA stale void'}],['POST','/items/'+owned.itemId+'/refire',{reason:'QA stale refire'}],['POST','/split',{items:[{order_item_id:owned.itemId,quantity:1}]}]];
  report.stale_probes=[];
  for(const [method,suffix,data] of probes){
    const r=await req(method,path+suffix+'?expected_version='+v0,'admin',data);
    report.stale_probes.push({operation:method+' '+suffix,http:r.http,current_version:r.data?.detail?.current_version,matches:r.http===409&&r.data?.detail?.current_version===v1});
    check(report.stale_probes.at(-1).matches,'Stale operation did not return version conflict: '+method+' '+suffix);
    check(JSON.stringify(await snapshot())===JSON.stringify(established),'Stale mutation changed order/history/audit/payments/tickets');
  }
  report.checks.all_stale_endpoints_409_current_version=true;report.checks.stale_writes_leave_state_unchanged=true;
  const replay=await must('POST',path+'/items?expected_version='+v0,'waiter',201,body,key);
  report.checks.same_key_replay_before_version_check=check(JSON.stringify(replay)===JSON.stringify(accepted)&&JSON.stringify(await snapshot())===JSON.stringify(established),'Same-key replay changed response or persisted state');
  const freshNote='QA '+report.run_id+' client B';
  await must('PATCH',path+'/items/'+owned.itemId+'?expected_version='+v1,'admin',200,{note:freshNote});
  const fresh=await snapshot();
  report.checks.fresh_client_update_accepted=check(fresh.o.current_version===v1+1&&fresh.o.items[0].note===freshNote,'Fresh client update failed');
  const stalePatch=await req('PATCH',path+'/items/'+owned.itemId+'?expected_version='+v1,'waiter',{note:'QA '+report.run_id+' stale client A'});
  report.checks.second_stale_patch_denied=check(stalePatch.http===409&&stalePatch.data?.detail?.current_version===fresh.o.current_version&&JSON.stringify(await snapshot())===JSON.stringify(fresh),'Second stale edit changed persisted state');
  report.checks.no_payment_before_cleanup=check(Array.isArray(fresh.payments.payments)&&fresh.payments.payments.length===0&&fresh.queue.length===0,'Unexpected payment or ticket before cleanup');
  report.versions={initial:v0,after_add:v1,after_fresh_patch:fresh.o.current_version};report.http={matching_add:201,replay:201,fresh_patch:200,stale_patch:stalePatch.http};
}catch(e){failure=safe(e);}
try{report.cleanup_pass=await cleanup();}catch(e){cleanupError=safe(e);}
try{report.build_after=await version();}catch{report.build_after=null;}
report.build_stable=before===expected&&report.build_after===expected;
report.table_code=owned.code;report.order_id=owned.orderId;report.session_id=owned.sessionId;
report.result=!failure&&!cleanupError&&report.cleanup_pass&&report.build_stable?'PASSED':cleanupError?'INCONCLUSIVE':failure?.includes('PENDING_')?'PENDING':'FAILED';
if(failure)report.error=failure;if(cleanupError)report.cleanup_required=cleanupError;
checkpoint();
mkdirSync(dirname(output),{recursive:true});writeFileSync(output,JSON.stringify(report,null,2)+'\n');
console.log('[P2-ORD-001] Result: '+JSON.stringify(report));if(report.result!=='PASSED')process.exitCode=1;
