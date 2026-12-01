import { chromium, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
const base='http://160.191.47.17';
const pin=process.env.S2_STAGING_PIN || process.env.P2_QA_SEED_PASSWORD;
const expected=process.env.POS_EXPECTED_COMMIT, output=process.argv[2];
if (!pin || !/^[a-f0-9]{40}$/.test(expected || '') || !output) throw Error('Private QA PIN, full build SHA and output required');
const tokens={}, owned={code:'Q3-1'};
let stopping=false, cleaning=false;
process.on('SIGTERM',()=>{stopping=true;});
const report={run_id:'RUN-'+new Date().toISOString().replace(/\D/g,'')+'-QAKDS008',test_ref:'QA-KDS-008',checked_at:new Date().toISOString(),
  ci_run_id:process.env.GITHUB_RUN_ID || null,scope:'Owned QA3: five SENT items in one station, RUSH > VIP > ALLERGY > NORMAL and FIFO of two NORMAL items, API queue plus Kitchen UI order/reload; owned cleanup. No per-dish ETA claim.',
  case_coverage:'EXISTING_PRIORITY_ORDER_AND_FIFO_API_UI_NOT_ETA',secrets_recorded:false,checks:{},cleanup_pass:false};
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
    await must('POST','/api/v1/tables/'+owned.tableId+'/session/cancel','waiter',200,{reason:'QA KDS008 owned empty-session cleanup'});
  } else {
    let o=await order();if(o.table_session_id!==owned.sessionId)throw Error('CLEANUP REQUIRED: order ownership changed');
    const ownNotes=new Set(['NORMAL-1','NORMAL-2','ALLERGY','VIP','RUSH'].map(s=>'QA '+report.run_id+' '+s));
    if(o.items.some(x=>!ownNotes.has(x.note)))throw Error('CLEANUP REQUIRED: unrecognized item; no service/payment attempted');
    if(!o.items.length && o.status==='NEW') {
      await must('POST','/api/v1/tables/'+owned.tableId+'/session/cancel','waiter',200,{reason:'QA KDS008 owned empty-order cleanup'});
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

let before,failure,cleanupError,browser;
report.ui_writes=[];
try{
 before=await version();report.staging_commit=before;check(before===expected,'PENDING_BUILD: pinned SHA mismatch');
 for(const [role,username,wanted] of [['admin','qa3_admin','SUPERVISOR'],['waiter','qa3_waiter','WAITER'],['cashier','qa3_cashier','CASHIER'],['kitchen','qa3_kitchen','KITCHEN']]){
  const r=await req('POST','/api/v1/auth/login',null,{username,password:pin});
  check(r.http===200&&r.data?.staff?.role===wanted&&r.data?.access_token,'PENDING_FIXTURE: '+username+' login/role');tokens[role]=r.data.access_token;
 }
 const t=(await must('GET','/api/v1/tables','waiter',200)).find(x=>x.code===owned.code);
 check(t?.status==='AVAILABLE','PENDING_FIXTURE: Q3-1 must be AVAILABLE');owned.tableId=t.id;
 const menu=(await must('GET','/api/v1/menu?available_only=true','waiter',200)).find(x=>x.is_available&&x.station_id&&!x.has_modifiers);
 check(menu,'PENDING_FIXTURE: mapped item missing');
 owned.openPending=true;owned.openKey=randomUUID();owned.sessionId=(await must('POST','/api/v1/tables/'+t.id+'/open-session','waiter',201,{guest_count:1},owned.openKey)).id;
 owned.orderPending=true;owned.orderKey=randomUUID();owned.orderId=(await must('POST','/api/v1/orders','waiter',201,{table_session_id:owned.sessionId},owned.orderKey)).id;
 const definitions=[['NORMAL-1','NORMAL'],['NORMAL-2','NORMAL'],['ALLERGY','ALLERGY'],['VIP','VIP'],['RUSH','RUSH']];
 const path='/api/v1/orders/'+owned.orderId;
 const identities=[];
 for(const [label,priority] of definitions){
  const note='QA '+report.run_id+' '+label;
  await must('POST',path+'/items','waiter',201,{items:[{menu_item_id:menu.id,quantity:1,note,priority}]});
  const current=await order();const item=current.items.find(x=>x.note===note);check(item,'Owned item missing');
  identities.push({id:item.id,label,priority,note});
  await must('POST',path+'/send-to-kitchen','waiter',200);
 }
 const rows=(await must('GET','/api/v1/kitchen/queue?station_id='+menu.station_id+'&status=QUEUED','kitchen',200)).filter(x=>x.order_id===owned.orderId);
 const sorted=['RUSH','VIP','ALLERGY','NORMAL-1','NORMAL-2'];
 const rowLabels=rows.map(r=>identities.find(i=>i.id===r.order_item_id)?.label);
 report.queue=rows.map(r=>({id:r.id,item_id:r.order_item_id,priority:r.priority,queued_at:r.queued_at,label:identities.find(i=>i.id===r.order_item_id)?.label,station_id:r.station_id}));
 report.checks.five_owned_items=check(rows.length===5&&new Set(rows.map(r=>r.order_item_id)).size===5,'Owned ticket count mismatch');
 report.checks.priority_order_api=check(JSON.stringify(rowLabels)===JSON.stringify(sorted),'API priority/FIFO order mismatch');
 report.checks.station_and_priority_match=check(rows.every(r=>r.station_id===menu.station_id&&identities.find(i=>i.id===r.order_item_id)?.priority===r.priority),'Station/priority data mismatch');
 report.checks.normal_fifo=check(Date.parse(rows[3].queued_at)<Date.parse(rows[4].queued_at)&&rowLabels[3]==='NORMAL-1'&&rowLabels[4]==='NORMAL-2','NORMAL FIFO timestamps/order mismatch');
 report.checks.no_payment_before_cleanup=check((await must('GET',path+'/payments','cashier',200)).payments.length===0,'Payment existed before cleanup');
 browser=await chromium.launch({headless:true});const context=await browser.newContext({viewport:{width:1366,height:900}});const page=await context.newPage();
 page.on('request',r=>{if(!['GET','HEAD','OPTIONS'].includes(r.method())&&/\/api\/v1\/(orders|tables|kitchen)/.test(new URL(r.url()).pathname))report.ui_writes.push(r.method()+' '+new URL(r.url()).pathname);});
 await page.goto(base+'/login',{waitUntil:'domcontentloaded',timeout:20000});
 await page.locator('input[name="username"]').fill('qa3_kitchen');await page.locator('input[name="password"]').fill(pin);
 await page.getByRole('button',{name:/^Đăng nhập/}).click();await expect(page).toHaveURL(/\/kitchen/,{timeout:20000});
 await page.getByRole('tab',{name:'Món mới',exact:true}).click();
 await page.getByLabel('Trạm bếp',{exact:true}).selectOption(menu.station_id);
 for(const i of identities)await expect(page.locator('article.nova-kds-ticket').filter({hasText:i.note})).toHaveCount(1,{timeout:15000});
 async function labelsInUi(){return (await page.locator('article.nova-kds-ticket').allTextContents()).map(text=>identities.find(i=>text.includes(i.note))?.label).filter(Boolean);}
 report.ui_order=await labelsInUi();report.checks.priority_order_ui=check(JSON.stringify(report.ui_order)===JSON.stringify(sorted),'UI priority/FIFO order mismatch');
 mkdirSync(dirname(output),{recursive:true});report.screenshots=[];
 for(const [label,reload] of [['priority_order',false],['after_reload',true]]){
  if(reload){await page.reload({waitUntil:'domcontentloaded'});for(const i of identities)await expect(page.locator('article.nova-kds-ticket').filter({hasText:i.note})).toHaveCount(1,{timeout:15000});}
  check(JSON.stringify(await labelsInUi())===JSON.stringify(sorted),'UI reload changed order');
  const name=report.run_id+'_'+label+'.png';await page.screenshot({path:join(dirname(output),name),fullPage:true});report.screenshots.push(name);
 }
 report.checks.reload_keeps_order=true;report.checks.no_ui_business_write=check(report.ui_writes.length===0,'Unexpected UI write');
 report.table_code=owned.code;report.order_id=owned.orderId;report.station_id=menu.station_id;
}catch(e){failure=safe(e);}
try{await browser?.close();}catch(e){failure ||=safe(e);}
try{report.cleanup_pass=await cleanup();}catch(e){cleanupError=safe(e);}
try{report.build_after=await version();}catch{report.build_after=null;}
report.build_stable=before===expected&&report.build_after===expected;
report.result=!failure&&!cleanupError&&report.cleanup_pass&&report.build_stable?'PASSED':cleanupError?'INCONCLUSIVE':failure?.includes('PENDING_')?'PENDING':'FAILED';
if(failure)report.error=failure;if(cleanupError)report.cleanup_required=cleanupError;
checkpoint();mkdirSync(dirname(output),{recursive:true});writeFileSync(output,JSON.stringify(report,null,2)+'\n');
console.log('[QA-KDS-008] Result: '+JSON.stringify(report));if(report.result!=='PASSED')process.exitCode=1;
