import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {assertConfirmedSession} from './check_kds020_retest.mjs';
import {allowUi020} from './check_evening_ui.mjs';
import {validateOwnedOrder,reconcileCleanup} from './dashboard_owned_policy.mjs';
export const BASE='https://staging.novapos.io.vn';
export const APP='ab73dddae5285fa9149791bdf7cbb171f49ba736';
export async function ownedHarness(report,dir,{signal}={}){
 const pin=process.env.S2_STAGING_PIN;if(!pin)throw Error('PRIVATE_QA_CREDENTIAL_REQUIRED_NO_REQUEST');
 const ids={area:null,tables:new Set(),sessions:new Set(),orders:new Set(),items:new Map(),menu:new Set()};
 const auths=new Map(),tables=[],creates=[],orders=new Map(),secretValues=[pin];const openAttempts=new Map();const expected=new Map(),orderCreates=new Map(),itemCreates=new Map();let area,baseline,cleaning=false;
 const areaBody={name:'QA KDS UI '+randomUUID().slice(0,8),sort_order:996},areaKey=randomUUID();let areaAttempted=false,areaRejected=false;
 report.writes=[];report.cleanup=[];report.blocked_writes=[];report.screenshots=[];
 const redact=s=>{for(const x of secretValues)if(x)s=s.split(x).join('<REDACTED>');return s.replace(/eyJ[A-Za-z0-9_.-]+/g,'<REDACTED>');};
 const save=()=>writeFileSync(join(dir,'EVENING.json'),redact(JSON.stringify(report,null,2)));
 const recovery=()=>writeFileSync(join(dir,'PRIVATE_RECOVERY.json'),JSON.stringify({areaBody,areaKey,areaAttempted,creates,tables:tables.map(t=>({id:t.id,code:t.code,session:t.session})),orders:[...orders],openAttempts:[...openAttempts],orderCreates:[...orderCreates],itemCreates:[...itemCreates]}),{mode:0o600});
 async function raw(path,method='GET',body,key,token){
  assert.ok(path.startsWith('/')&&!path.startsWith('//'),'INVALID_API_PATH');
  const res=await fetch(BASE+path,{method,redirect:'error',signal:!cleaning&&signal?AbortSignal.any([signal,AbortSignal.timeout(15000)]):AbortSignal.timeout(15000),headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{}),...(key?{'Idempotency-Key':key}:{})},body:body===undefined?undefined:JSON.stringify(body)});
  let data;try{data=await res.json();}catch{throw Error('NON_JSON_RESPONSE_'+res.status);}
  if(!res.ok)throw Error('HTTP_'+res.status+'_'+method+'_'+path);return data;
 }
 async function login(role){
  if(auths.has(role))return auths.get(role);
  const names={SUPERVISOR:'qa3_admin',WAITER:'qa3_waiter',KITCHEN:'qa3_kitchen',CASHIER:'qa3_cashier'};assert.ok(names[role]);
  const a=await raw('/api/v1/auth/login','POST',{username:names[role],password:pin});assert.equal(a.staff?.role,role);assert.equal(a.staff?.outlet_id,'bf3373d1-afba-406a-8b5c-edbe5b076a67');assert.ok(a.access_token);secretValues.push(a.access_token);auths.set(role,a);return a;
 }
 const adminToken=()=>auths.get('SUPERVISOR')?.access_token;
 function registerOrder(d){validateOwnedOrder(d,{sessions:ids.sessions,orders,expected});ids.orders.add(d.id);for(const i of d.items){const e=expected.get(d.id).get(i.menu_item_id);if(!e.id)e.id=i.id;ids.items.set(i.id,d.id);}recovery();}
 function acceptCreatedOrder(d,session){assert.equal(d.table_session_id,session);const other=[...orders].find(([id,s])=>s===session&&id!==d.id);assert.equal(other,undefined,'AMBIGUOUS_ORDER_ID');orders.set(d.id,session);ids.orders.add(d.id);registerOrder(d);}
 async function api(path,method='GET',body){
  let key=method==='GET'?undefined:randomUUID(),createdSession,addedOrder;
  if(method!=='GET'){
   assert.ok(allowUi020(path,method,body,ids),'OWNED_API_WRITE_DENIED');
   if(path==='/api/v1/orders'&&method==='POST'){createdSession=body.table_session_id;assert.equal(orderCreates.has(createdSession),false,'DUPLICATE_ORDER_CREATE_ATTEMPT');orderCreates.set(createdSession,{key,body,received:false});}
   const match=path.match(/^\/api\/v1\/orders\/([^/]+)\/items$/);
   if(match&&method==='POST'){addedOrder=match[1];assert.equal(itemCreates.has(addedOrder),false);const es=new Map();for(const i of body.items){assert.ok(typeof i.note==='string'&&i.note.length<=500);assert.ok([1,3].includes(i.quantity));assert.equal(es.has(i.menu_item_id),false);es.set(i.menu_item_id,{quantity:i.quantity,note:i.note});}expected.set(addedOrder,es);itemCreates.set(addedOrder,{key,body,received:false});}
   recovery();report.writes.push({source:'API',path,method,body,at:new Date().toISOString()});save();
  }
  let d;try{d=await raw(path,method,body,key,adminToken());}catch(e){if(/HTTP_(400|401|403|409|422)_/.test(e.message)){if(createdSession)Object.assign(orderCreates.get(createdSession),{received:true,rejected:true});if(addedOrder){Object.assign(itemCreates.get(addedOrder),{received:true,rejected:true});expected.delete(addedOrder);}recovery();}throw e;}
  if(createdSession){acceptCreatedOrder(d,createdSession);orderCreates.get(createdSession).received=true;}
  else if(d?.table_session_id&&d?.items){registerOrder(d);if(addedOrder)itemCreates.get(addedOrder).received=true;}
  recovery();return d;
 }
 async function recoverCreates(session){
  const attempt=orderCreates.get(session);
  if(attempt&&!attempt.received){const d=await raw('/api/v1/orders','POST',attempt.body,attempt.key,adminToken());acceptCreatedOrder(d,session);attempt.received=true;report.writes.push({source:'OWNED_SAME_KEY_RECOVERY',path:'/api/v1/orders',method:'POST'});}
  for(const [id,a]of itemCreates)if(orders.get(id)===session&&!a.received){const d=await raw('/api/v1/orders/'+id+'/items','POST',a.body,a.key,adminToken());registerOrder(d);a.received=true;report.writes.push({source:'OWNED_SAME_KEY_RECOVERY',path:'/api/v1/orders/'+id+'/items',method:'POST'});}
  recovery();save();
 }
 async function createArea(){areaAttempted=true;recovery();try{const a=await raw('/api/v1/areas','POST',areaBody,areaKey,adminToken());assert.equal(a.name,areaBody.name);area=a;ids.area=a.id;report.area={id:a.id,name:a.name};report.writes.push({source:'API',path:'/api/v1/areas',method:'POST',body:areaBody,resource_id:a.id});save();return a;}catch(e){areaRejected=/HTTP_(400|401|403|409|422)_/.test(e.message);throw e;}}
 async function createTable(body,key=randomUUID()){
  assert.equal(body.area_id,area.id);assert.ok(body.code.startsWith('Q'));let attempt=creates.find(x=>x.key===key);if(!attempt){attempt={body,key};creates.push(attempt);}recovery();
  try{const t=await raw('/api/v1/tables','POST',body,key,adminToken());assert.equal(t.code,body.code);assert.equal(t.area_id,area.id);assert.equal(t.status,'AVAILABLE');for(const k of ['shape','seats','pos_x','pos_y'])assert.equal(t[k],body[k]);attempt.id=t.id;if(!ids.tables.has(t.id)){ids.tables.add(t.id);tables.push(t);report.writes.push({source:'API',path:'/api/v1/tables',method:'POST',body,resource_id:t.id});}recovery();save();return t;}catch(e){attempt.rejected=/HTTP_(400|401|403|409|422)_/.test(e.message);recovery();throw e;}
 }
 async function recoverOpen(t){const a=openAttempts.get(t.id);if(a&&!a.received&&!a.rejected){const d=await raw('/api/v1/tables/'+t.id+'/open-session','POST',a.body,a.key,adminToken());assert.equal(d.table_id,t.id);a.id=d.id;a.received=true;t.session=d.id;ids.sessions.add(d.id);recovery();}return a;}
 async function detail(t){const a=await recoverOpen(t),d=await raw('/api/v1/tables/'+t.id,'GET',undefined,undefined,adminToken());assert.equal(d.id,t.id);assert.equal(d.code,t.code);assert.equal(d.area_id,area.id);if(d.current_session){assertConfirmedSession(d.current_session.id,a);assert.equal(d.current_session.id,t.session);await recoverCreates(t.session);}for(const o of d.orders??[])registerOrder(o);return d;}
 async function open(t){const d=await detail(t);assert.equal(d.current_session,null);assert.equal(d.status,'AVAILABLE');assert.deepEqual(d.orders,[]);assert.equal(openAttempts.has(t.id),false);const a={key:randomUUID(),body:{guest_count:1},received:false,rejected:false};openAttempts.set(t.id,a);recovery();report.writes.push({source:'API',path:'/api/v1/tables/'+t.id+'/open-session',method:'POST',body:a.body});try{const v=await raw('/api/v1/tables/'+t.id+'/open-session','POST',a.body,a.key,adminToken());assert.equal(v.table_id,t.id);a.id=v.id;a.received=true;t.session=v.id;ids.sessions.add(v.id);recovery();return v;}catch(e){a.rejected=/HTTP_(400|401|403|409|422)_/.test(e.message);recovery();throw e;}}
 const shape=t=>({id:t.id,code:t.code,area_id:t.area_id,seats:t.seats,shape:t.shape,rotated:t.rotated,pos_x:t.pos_x,pos_y:t.pos_y});
 let foreignBusiness;
 async function businessSnapshot(){
  const list=(await raw('/api/v1/tables','GET',undefined,undefined,adminToken())).filter(t=>!ids.tables.has(t.id)).sort((a,b)=>a.id.localeCompare(b.id));assert.ok(list.length<=100,'FOREIGN_BASELINE_TOO_LARGE');
  const out=[];for(const t of list){const d=await raw('/api/v1/tables/'+t.id,'GET',undefined,undefined,adminToken());out.push({id:d.id,status:d.status,session_id:d.current_session?.id??null,orders:(d.orders??[]).map(o=>({id:o.id,status:o.status,items:(o.items??[]).map(i=>({id:i.id,status:i.status,quantity:i.quantity})).sort((a,b)=>a.id.localeCompare(b.id))})).sort((a,b)=>a.id.localeCompare(b.id))});}return out;
 }
 async function snapshot(){return{tables:(await api('/api/v1/tables')).filter(t=>!ids.tables.has(t.id)).map(shape).sort((a,b)=>a.id.localeCompare(b.id)),areas:(await api('/api/v1/areas')).filter(a=>a.id!==ids.area).map(a=>({id:a.id,name:a.name,is_active:a.is_active,cols:a.cols,rows:a.rows,decor:a.decor??[]})).sort((a,b)=>a.id.localeCompare(b.id))};}
 async function queue(){return api('/api/v1/kitchen/queue');}
 async function cleanupTable(t){
  const d=await detail(t);
  if(d.current_session){
   for(const o of d.orders)for(const old of o.items){let i=(await api('/api/v1/orders/'+o.id)).items.find(i=>i.id===old.id);assert.ok(i);const path='/api/v1/orders/'+o.id+'/items/'+i.id;
    if(i.status==='READY'){await api(path+'/recall','POST',{reason:report.run_id+' cleanup recall'});i=(await api('/api/v1/orders/'+o.id)).items.find(i=>i.id===old.id);}
    if(['CREATED','SENT','ACCEPTED','PREPARING'].includes(i.status))await api(path+'/void','POST',{reason:report.run_id+' cleanup'});else assert.equal(i.status,'VOIDED','UNSAFE_ITEM_CLEANUP_STATE');
   }
   for(const o of d.orders)assert.ok((await api('/api/v1/orders/'+o.id)).items.every(i=>i.status==='VOIDED'));
   await api('/api/v1/tables/'+t.id+'/session/cancel','POST',{reason:report.run_id+' cleanup'});
  }
  const after=await detail(t);assert.equal(after.status,'AVAILABLE');assert.equal(after.current_session,null);assert.deepEqual(after.orders,[]);
  for(const [id,session] of orders)if(session===t.session)assert.equal((await api('/api/v1/orders/'+id)).status,'CLOSED');
  assert.equal((await queue()).some(q=>q.table_code===t.code),false,'OWNED_QUEUE_REMAINS');
 }
 async function cleanup(){
  cleaning=true;
  if(!adminToken())return;
  if(areaAttempted&&!area&&!areaRejected)try{await createArea();}catch(e){report.cleanup.push({resource:'area recovery',ok:false,error:redact(e.message)});}
  for(const a of creates)if(!a.id&&!a.rejected)try{await createTable(a.body,a.key);}catch(e){report.cleanup.push({resource:'table recovery',ok:false,error:redact(e.message)});}
  report.cleanup_reconciliations=[];
  for(const t of tables)try{
   const attempts=await reconcileCleanup(async()=>{await cleanupTable(t);if((await api('/api/v1/tables')).some(x=>x.id===t.id))await api('/api/v1/tables/'+t.id,'PATCH',{is_active:false});assert.equal((await api('/api/v1/tables')).some(x=>x.id===t.id),false);},e=>report.cleanup_reconciliations.push({table_code:t.code,error:redact(e.message).slice(0,500)}));
   report.cleanup.push({table_code:t.code,ok:true,attempts});
  }catch(e){report.cleanup.push({table_code:t.code,ok:false,error:redact(e.message).slice(0,800)});}
  if(area)try{const attempts=await reconcileCleanup(async()=>{const a=(await api('/api/v1/areas')).find(a=>a.id===area.id);assert.equal(a.name,areaBody.name);assert.equal(a.table_count,0);if(a.is_active)await api('/api/v1/areas/'+area.id,'PATCH',{is_active:false});assert.equal((await api('/api/v1/areas')).find(a=>a.id===area.id).is_active,false);},e=>report.cleanup_reconciliations.push({resource:'area',error:redact(e.message).slice(0,500)}));report.cleanup.push({resource:'area',ok:true,attempts});}catch(e){report.cleanup.push({resource:'area',ok:false,error:redact(e.message).slice(0,800)});}
  if(baseline)try{assert.deepEqual(await snapshot(),baseline);report.foreign_layout_unchanged=true;}catch(e){report.cleanup.push({resource:'foreign snapshot',ok:false,error:redact(e.message)});}
  if(foreignBusiness)try{assert.deepEqual(await businessSnapshot(),foreignBusiness);report.foreign_business_unchanged=true;}catch(e){report.cleanup.push({resource:'foreign business snapshot',ok:false,error:redact(e.message).slice(0,800)});}
  report.cleanup_pass=!!area&&tables.length===2&&report.cleanup.every(x=>x.ok)&&report.foreign_layout_unchanged===true&&report.foreign_business_unchanged===true;save();
 }
 const before=await raw('/version');assert.equal(before.environment,'staging');assert.equal(before.commit,APP,'PIN_MISMATCH');report.build_before=before.commit;report.health=await raw('/health');report.ready=await raw('/ready');await login('SUPERVISOR');await login('KITCHEN');report.role_outlet_verified={roles:['SUPERVISOR','KITCHEN'],outlet_id:'bf3373d1-afba-406a-8b5c-edbe5b076a67'};baseline=await snapshot();foreignBusiness=await businessSnapshot();report.foreign_business_baseline_tables=foreignBusiness.length;save();
 return{ids,tables,orders,auths,login,api,raw,queue,detail,open,createArea,createTable,registerOrder,cleanup,redact,save,baseline,hash:x=>createHash('sha256').update(JSON.stringify(x)).digest('hex')};
}

