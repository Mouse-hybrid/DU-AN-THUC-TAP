import { randomUUID, randomBytes, randomInt } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
const base='http://160.191.47.17';
const pin=process.env.S2_STAGING_PIN || process.env.P2_QA_SEED_PASSWORD;
const expected=process.env.POS_EXPECTED_COMMIT, output=process.argv[2];
if (!pin || !/^[a-f0-9]{40}$/.test(expected || '') || !output) throw Error('Private QA PIN, full build SHA and output required');
const tokens={}, owned={code:'Q3-1'}, privateValues=new Set([pin]);
const fixture={};
let stopping=false, cleaning=false;
process.on('SIGTERM',()=>{stopping=true;});
const report={run_id:'RUN-'+new Date().toISOString().replace(/\D/g,'')+'-P2ORD003',test_ref:'P2-ORD-003',checked_at:new Date().toISOString(),
  ci_run_id:process.env.GITHUB_RUN_ID || null,scope:'QA3 employee approval path: missing/wrong PIN and invalid/bound tokens denied atomically; correct Supervisor approval voids one PREPARING item once; actor/approver audit and owned order/account cleanup. API only. Shared PIN untouched; Supervisor no-header policy recorded separately.',
  case_coverage:'AUTH_APPROVE_HEADER_PREPARING_VOID_AND_REPLAY',secrets_recorded:false,checks:{},cleanup_pass:false};
function checkpoint(){mkdirSync(dirname(output),{recursive:true});writeFileSync(output.replace(/\.json$/, '_ownership.json'),JSON.stringify({run_id:report.run_id,test_ref:report.test_ref,cleanup_verified:report.cleanup_pass===true,owned,fixture},null,2)+'\n');}
const safe=e=>{let s=String(e).replaceAll(pin,'<REDACTED>');for(const t of [...Object.values(tokens),...privateValues])if(t)s=s.replaceAll(t,'<REDACTED>');return s;};
async function req(method,path,role,body,key,approval){
  if(stopping&&!cleaning)throw Error('Execution budget reached; reserving time for owned cleanup');
  const headers={Accept:'application/json'};
  if(role) headers.Authorization='Bearer '+tokens[role];
  if(approval)headers['X-Approval-Token']=approval;
  if(body!==undefined)headers['Content-Type']='application/json';
  if(!['GET','HEAD'].includes(method)&&path!=='/api/v1/auth/approve')headers['Idempotency-Key']=key || randomUUID();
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
  const queue=(await must('GET','/api/v1/kitchen/queue','kitchen',200)).filter(x=>x.order_id===owned.orderId).map(({elapsed_minutes,sla_status,...r})=>r);
  const businessAudit=audit.filter(x=>/^(ORDER_|PAYMENT_)/.test(x.action));
  return{o,versions,audit:businessAudit,payments,queue};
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
    await must('POST','/api/v1/tables/'+owned.tableId+'/session/cancel','waiter',200,{reason:'QA ORD003 owned empty-session cleanup'});
  } else {
    let o=await order();if(o.table_session_id!==owned.sessionId)throw Error('CLEANUP REQUIRED: order ownership changed');
    const ownNotes=new Set([' void',' keep'].map(s=>'QA '+report.run_id+s));
    if(o.items.some(x=>!ownNotes.has(x.note)))throw Error('CLEANUP REQUIRED: unrecognized item; no service/payment attempted');
    if(!o.items.length && o.status==='NEW') {
      await must('POST','/api/v1/tables/'+owned.tableId+'/session/cancel','waiter',200,{reason:'QA ORD003 owned empty-order cleanup'});
    } else {
      if(o.items.some(x=>x.status==='CREATED'))await must('POST','/api/v1/orders/'+owned.orderId+'/send-to-kitchen','waiter',200);
      for(const item of (await order()).items){
        for(const [state,action,role] of [['SENT','start-cooking','kitchen'],['PREPARING','mark-ready','kitchen'],['READY','pickup','waiter'],['PICKED_UP','served','waiter']]){
          if((await order()).items.find(x=>x.id===item.id)?.status===state)await must('POST',`/api/v1/orders/${owned.orderId}/items/${item.id}/${action}`,role,200);
        }
      }
      if((await order()).items.some(x=>!['SERVED','VOIDED'].includes(x.status)))throw Error('CLEANUP REQUIRED: item not served');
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

async function cleanupStaff(){
 cleaning=true;
 if(!fixture.createAttempted)return true;
 if(!fixture.id){
  const all=await must('GET','/api/v1/staff','admin',200);
  const found=all.filter(x=>x.username===fixture.username);
  if(found.length!==1)throw Error('CLEANUP REQUIRED: own staff create unconfirmed');
  fixture.id=found[0].id;
 }
 const staff=await must('GET','/api/v1/staff/'+fixture.id,'admin',200);
 if(staff.username!==fixture.username||staff.full_name!==fixture.full_name||staff.outlet_id!==fixture.outlet_id||fixture.id===fixture.adminId)throw Error('CLEANUP REQUIRED: staff ownership mismatch');
 await must('POST','/api/v1/staff/'+fixture.id+'/lock','admin',200);
 const final=await must('GET','/api/v1/staff/'+fixture.id,'admin',200);
 report.staff_cleanup={staff_id:fixture.id,locked:final.is_active===false};
 return final.is_active===false;
}
let before,failure,cleanupErrors=[];
try{
 before=await version();report.staging_commit=before;check(before===expected,'PENDING_BUILD: pinned SHA mismatch');
 const spec=await must('GET','/openapi.json',null,200);
 check(spec.paths?.['/api/v1/auth/approve']?.post&&spec.paths?.['/api/v1/auth/pin']?.put,'PENDING_CONTRACT: approval endpoints absent');
 for(const [role,username,wanted] of [['admin','qa3_admin','SUPERVISOR'],['waiter','qa3_waiter','WAITER'],['cashier','qa3_cashier','CASHIER'],['kitchen','qa3_kitchen','KITCHEN']]){
  const r=await req('POST','/api/v1/auth/login',null,{username,password:pin});
  check(r.http===200&&r.data?.staff?.role===wanted&&r.data?.access_token,'PENDING_FIXTURE: '+username+' login/role');tokens[role]=r.data.access_token;
 }
 const admin=await must('GET','/api/v1/auth/me','admin',200),waiter=await must('GET','/api/v1/auth/me','waiter',200);
 check(admin.outlet_id===waiter.outlet_id,'PENDING_FIXTURE: outlets differ');
 const perms=await must('GET','/api/v1/staff/permissions','admin',200),override=perms.find(x=>x.permission==='OVERRIDE');
 check(override?.roles?.includes('SUPERVISOR')&&!override.roles.includes('WAITER'),'PENDING_FIXTURE: approval roles not default');
 const dummy=await req('POST','/api/v1/orders/'+randomUUID()+'/items/'+randomUUID()+'/void','admin',{reason:'QA read-only gate policy probe'});
 report.supervisor_no_header_policy=dummy.http===404?'DIRECT_OVERRIDE_ALLOWED':dummy.http===403&&dummy.data?.detail==='Cần quản lý duyệt bằng PIN'?'PIN_REQUIRED':'UNEXPECTED';
 check(report.supervisor_no_header_policy!=='UNEXPECTED','PENDING_CONTRACT: supervisor policy probe unexpected HTTP '+dummy.http);
 fixture.username='qa_p2ord003_'+Date.now()+'_'+randomBytes(3).toString('hex');fixture.full_name='QA '+report.run_id;fixture.outlet_id=admin.outlet_id;fixture.adminId=admin.id;
 const password='Qa!'+randomBytes(20).toString('hex');privateValues.add(password);
 let ownPin;
 do{ownPin=String(randomInt(100000,1000000));}while(new Set([...ownPin.slice(1)].map((v,i)=>Number(v)-Number(ownPin[i]))).size===1);
 privateValues.add(ownPin);const wrongPin=String((Number(ownPin)+1)%1000000).padStart(6,'0');privateValues.add(wrongPin);
 fixture.createAttempted=true;
 const created=await must('POST','/api/v1/staff','admin',201,{username:fixture.username,password,full_name:fixture.full_name,role:'SUPERVISOR'});
 fixture.id=created.id;check(created.outlet_id===admin.outlet_id&&created.username===fixture.username,'PENDING_FIXTURE: owned approver mismatch');
 const auth=await must('POST','/api/v1/auth/login',null,200,{username:fixture.username,password});tokens.approver=auth.access_token;
 check(auth.staff?.id===fixture.id&&auth.staff?.role==='SUPERVISOR'&&tokens.approver,'PENDING_FIXTURE: approver login mismatch');
 check((await must('PUT','/api/v1/auth/pin','approver',200,{current_password:password,pin:ownPin})).has_pin===true,'Owned approver PIN setup failed');
 const t=(await must('GET','/api/v1/tables','waiter',200)).find(x=>x.code===owned.code);
 check(t?.status==='AVAILABLE','PENDING_FIXTURE: Q3-1 unavailable');owned.tableId=t.id;
 const menu=(await must('GET','/api/v1/menu?available_only=true','waiter',200)).find(x=>x.is_available&&x.station_id&&!x.has_modifiers&&Number(x.price)>0);check(menu,'PENDING_FIXTURE: mapped menu absent');
 owned.openPending=true;owned.openKey=randomUUID();owned.sessionId=(await must('POST','/api/v1/tables/'+t.id+'/open-session','waiter',201,{guest_count:1},owned.openKey)).id;
 owned.orderPending=true;owned.orderKey=randomUUID();owned.orderId=(await must('POST','/api/v1/orders','waiter',201,{table_session_id:owned.sessionId},owned.orderKey)).id;
 const path='/api/v1/orders/'+owned.orderId;
 const notes=[' void',' keep'].map(s=>'QA '+report.run_id+s);
 await must('POST',path+'/items','waiter',201,{items:notes.map(note=>({menu_item_id:menu.id,quantity:1,note}))});
 const o=await order();check(o.items.length===2,'Two owned lines required');
 const target=o.items.find(x=>x.note===notes[0]),keep=o.items.find(x=>x.note===notes[1]);check(target&&keep,'Owned item identities missing');
 owned.itemId=target.id;owned.keepId=keep.id;
 await must('POST',path+'/send-to-kitchen','waiter',200);
 await must('POST',path+'/items/'+target.id+'/start-cooking','kitchen',200);
 const beforeState=await snapshot();check(beforeState.o.items.find(x=>x.id===target.id).status==='PREPARING','Target not PREPARING');
 const voidPath=path+'/items/'+target.id+'/void',body={reason:'QA '+report.run_id+' approved void'};
 report.http={};
 async function denied(label,method,url,role,data,http,token){
  const r=await req(method,url,role,data,undefined,token);report.http[label]=r.http;
  check(r.http===http,label+' expected '+http+', got '+r.http);
  check(JSON.stringify(await snapshot())===JSON.stringify(beforeState),label+' changed order/history/business audit/payment/tickets');
 }
 await denied('missing_approval', 'POST',voidPath,'waiter',body,403);
 const request={action:'ORDER_ITEM_VOID',entity_id:target.id,approver_username:fixture.username};
 await denied('missing_pin','POST','/api/v1/auth/approve','waiter',request,422);
 await denied('wrong_pin','POST','/api/v1/auth/approve','waiter',{...request,pin:wrongPin},401);
 await denied('invalid_approval','POST',voidPath,'waiter',body,403,'invalid-qa-token');
 report.checks.missing_and_wrong_pin_denied_atomically=true;report.checks.missing_and_invalid_header_denied_atomically=true;
 const grant=await must('POST','/api/v1/auth/approve','waiter',200,{...request,pin:ownPin});
 check(grant.approval_token&&grant.approved_by?.id===fixture.id&&Date.parse(grant.expires_at)>Date.now(),'Approval grant invalid');privateValues.add(grant.approval_token);
 await denied('wrong_entity','POST',path+'/items/'+keep.id+'/void','waiter',body,403,grant.approval_token);
 await denied('wrong_action','POST',path+'/items/'+target.id+'/refire','waiter',undefined,403,grant.approval_token);
 await denied('wrong_requester','POST',voidPath,'cashier',body,403,grant.approval_token);
 report.checks.approval_bound_to_entity_action_requester=true;
 const key=randomUUID(),valid=await req('POST',voidPath,'waiter',body,key,grant.approval_token);report.http.approved_void=valid.http;check(valid.http===200,'Approved void HTTP '+valid.http);
 const after=await snapshot();
 const identity=x=>Object.fromEntries(['id','menu_item_id','quantity','unit_price','note','source','priority','modifiers'].map(k=>[k,x[k]]));
 const unchangedTarget=JSON.stringify(identity(after.o.items.find(x=>x.id===target.id)||{}))===JSON.stringify(identity(beforeState.o.items.find(x=>x.id===target.id)));
 const unchangedKeep=JSON.stringify(after.o.items.find(x=>x.id===keep.id))===JSON.stringify(beforeState.o.items.find(x=>x.id===keep.id));
 report.checks.only_preparing_target_voided=check(after.o.id===beforeState.o.id&&after.o.table_session_id===beforeState.o.table_session_id&&after.o.status===beforeState.o.status&&after.o.items.length===2&&unchangedTarget&&unchangedKeep&&after.o.items.find(x=>x.id===target.id)?.status==='VOIDED'&&after.o.items.find(x=>x.id===keep.id)?.status==='SENT'&&after.o.current_version===beforeState.o.current_version+1,'Approved void changed wrong items/version');
 const cancelled=(await must('GET','/api/v1/kitchen/queue?status=CANCELLED','kitchen',200)).filter(x=>x.order_item_id===target.id);
 const keepTickets=after.queue.filter(x=>x.order_item_id===keep.id),beforeKeepTickets=beforeState.queue.filter(x=>x.order_item_id===keep.id);
 const beforeTarget=beforeState.queue.find(x=>x.order_item_id===target.id);
 report.checks.only_target_ticket_cancelled=check(keepTickets.length===1&&JSON.stringify(keepTickets)===JSON.stringify(beforeKeepTickets)&&after.queue.length===1&&cancelled.length===1&&cancelled[0].id===beforeTarget?.id&&!!cancelled[0].done_at&&!after.queue.some(x=>x.order_item_id===target.id)&&after.queue.some(x=>x.order_item_id===keep.id&&x.status==='QUEUED'),'Ticket cancellation mismatch');
 const events=after.audit.filter(x=>x.action==='ORDER_ITEM_VOIDED'&&x.entity_id===target.id);
 report.checks.actor_approver_time_audit_once=check(events.length===1&&events[0].staff_id===waiter.id&&events[0].payload?.approved_by===fixture.id&&!!events[0].payload?.approval_id&&Number.isFinite(Date.parse(events[0].created_at)),'Audit actor/approver/time mismatch');
 const retry=await req('POST',voidPath,'waiter',body,key,grant.approval_token);report.http.same_key_replay=retry.http;
 report.checks.same_key_replay_no_duplicate=check(retry.http===200&&JSON.stringify(retry.data)===JSON.stringify(valid.data)&&JSON.stringify(await snapshot())===JSON.stringify(after),'Void replay changed state');
 report.checks.no_payment_before_cleanup=check(after.payments.payments.length===0,'Unexpected payment before cleanup');
 const securityAudit=await must('GET','/api/v1/audit-logs?entity_type=staff&entity_id='+fixture.id+'&limit=100','admin',200);
 const pinFailures=securityAudit.filter(x=>x.action==='APPROVAL_PIN_FAILED'&&x.staff_id===waiter.id);
 report.checks.owned_wrong_pin_audit_once=check(pinFailures.length===1,'Wrong PIN audit count mismatch');
 const grantAudit=await must('GET','/api/v1/audit-logs?entity_type=approval_grant&entity_id='+events[0].payload.approval_id+'&limit=100','admin',200);
 const granted=grantAudit.filter(x=>x.action==='APPROVAL_GRANTED'&&x.staff_id===waiter.id&&x.payload?.approved_by===fixture.id&&x.payload?.entity_id===target.id&&x.payload?.action==='ORDER_ITEM_VOID');
 report.checks.approval_grant_audit_once=check(granted.length===1,'Approval grant audit count/binding mismatch');
 const businessAudit=JSON.stringify([...after.audit,...securityAudit,...grantAudit]);
 report.checks.audit_omits_private_values=check([...privateValues].every(value=>!businessAudit.includes(value)),'Audit exposes secret');
 report.audit={void_count:events.length,grant_count:granted.length,wrong_pin_count:pinFailures.length,actor_id:waiter.id,approved_by:fixture.id};
 report.order_id=owned.orderId;report.item_id=target.id;report.owned_approver_id=fixture.id;
 report.policy_scope='Employee approval header path; direct Supervisor optional according to recorded configuration. Expiry/lockout policy outside this case.';
}catch(e){failure=safe(e);}
let orderClean=false,staffClean=false;
try{orderClean=await cleanup();}catch(e){cleanupErrors.push(safe(e));}
try{staffClean=await cleanupStaff();}catch(e){cleanupErrors.push(safe(e));}
report.cleanup_pass=orderClean&&staffClean;
try{report.build_after=await version();}catch{report.build_after=null;}
report.build_stable=before===expected&&report.build_after===expected;
report.result=!failure&&!cleanupErrors.length&&report.cleanup_pass&&report.build_stable?'PASSED':cleanupErrors.length?'INCONCLUSIVE':failure?.includes('PENDING_')?'PENDING':'FAILED';
if(failure)report.error=failure;if(cleanupErrors.length)report.cleanup_required=cleanupErrors;
checkpoint();mkdirSync(dirname(output),{recursive:true});writeFileSync(output,JSON.stringify(report,null,2)+'\n');
console.log('[P2-ORD-003] Result: '+JSON.stringify(report));if(report.result!=='PASSED')process.exitCode=1;
