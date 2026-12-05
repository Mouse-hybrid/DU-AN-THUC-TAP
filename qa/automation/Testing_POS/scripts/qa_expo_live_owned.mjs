import assert from 'node:assert/strict';import{randomUUID,createHash}from'node:crypto';import{writeFileSync,renameSync}from'node:fs';import{join}from'node:path';
import{BASE,APP,canWrite,validateOrder,receiptState,cleanupAction,safeFailure,sendRequest,assertCancelable}from'./check_qa_expo_live.mjs';
export async function ownedExpeditor(r,dir,signal,{resume}={}){
 const pin=process.env.S2_STAGING_PIN;assert.ok(pin,'SECRET_REQUIRED');
 const auths=new Map(),ops=[],secrets=[pin],expected=[];let area,table,sessionId,orderId,baseline,cleaning=false,cleanupDeadline,restoring=!!resume;
 const areaBody=resume?.areaBody??{name:'QA Expo '+randomUUID().slice(0,8),sort_order:995},tableBody=resume?.tableBody??{code:'EX'+randomUUID().replaceAll('-','').slice(0,6),seats:4,shape:'RECT',rotated:false,pos_x:2,pos_y:2};
 r.writes??=[];r.cleanup_steps??=[];r.blocked_writes??=[];r.screenshots??=[];
 const redact=s=>{for(const x of secrets)if(x)s=s.split(x).join('[REDACTED]');return s.replace(/eyJ[A-Za-z0-9_.-]+/g,'[REDACTED]');};
 const atomic=(file,data,mode=0o600)=>{writeFileSync(file+'.part',data,{mode});renameSync(file+'.part',file);};
 const save=()=>atomic(join(dir,'LIVE.json'),redact(JSON.stringify(r,null,2)));
 const recovery=()=>{if(!restoring)atomic(join(dir,'PRIVATE_RECOVERY.json'),JSON.stringify({run_id:r.run_id,qa_sha:r.qa_sha,ci_run_id:r.ci_run_id,ci_attempt:r.ci_attempt,areaBody,tableBody,area,table,sessionId,orderId,expected,ops:ops.map(({after,...o})=>o)}));};
 const admin=()=>auths.get('SUPERVISOR')?.access_token,kitchen=()=>auths.get('KITCHEN')?.access_token;
 const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(x);
 const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
 async function wire(path,{method='GET',body,key,token=admin(),op,final=false,loginUser}={}){
  assert.ok(path.startsWith('/')&&!path.startsWith('//'));
  if(method!=='GET'){
   const auth=path==='/api/v1/auth/login'&&method==='POST'&&!token&&['qa3_admin','qa3_kitchen'].includes(loginUser)&&JSON.stringify(body)===JSON.stringify({username:loginUser,password:pin});
   assert.ok(auth||!!op&&canWrite({method,path,body,key},ops),'UNREGISTERED_API_WRITE');
  }
  const remaining=cleaning?cleanupDeadline-Date.now():15000;if(cleaning)assert.ok(remaining>0,'CLEANUP_BUDGET');
  const sig=cleaning||final?AbortSignal.timeout(Math.max(1,Math.min(12000,remaining))):AbortSignal.any([signal,AbortSignal.timeout(12000)]);
  const res=await fetch(BASE+path,{method,redirect:'error',signal:sig,headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{}),...(key?{'Idempotency-Key':key}:{})},body:body===undefined?undefined:JSON.stringify(body)});
  let data;try{data=await res.json();}catch{throw Error('NON_JSON_AMBIGUOUS');}const appRejection=(res.headers.get('content-type')??'').includes('application/json')&&!!data&&Object.hasOwn(data,'detail')&&(typeof data.detail==='string'||Array.isArray(data.detail)||typeof data.detail?.message==='string');return{http:res.status,data,appRejection};
 }
 async function get(path,final=false){const x=await wire(path,{final});assert.equal(x.http,200,'READ_HTTP');return x.data;}
 function register(name,method,path,body,{after,create=false,addExpected,allow403=false,version,restoreOp}={}){
  const old=ops.find(o=>o.name===name);if(old){assert.equal(old.method,method);assert.equal(old.path,path);assert.deepEqual(old.body,body);return old;}
  assert.ok(method==='POST'||method==='PATCH'||method==='DELETE');
  assert.equal(create,['area','table','open','order'].includes(name)||name.startsWith('add_'));assert.equal(allow403,name==='pilot_void');
  const ownTable=table&&path.startsWith('/api/v1/tables/'+table.id),ownOrder=orderId&&path.startsWith('/api/v1/orders/'+orderId);
  assert.ok((name==='area'&&path==='/api/v1/areas'&&method==='POST'&&JSON.stringify(body)===JSON.stringify(areaBody))||
   (name==='table'&&area&&path==='/api/v1/tables'&&method==='POST'&&JSON.stringify(body)===JSON.stringify({...tableBody,area_id:area.id}))||
   (name==='open'&&ownTable&&path==='/api/v1/tables/'+table.id+'/open-session'&&method==='POST'&&JSON.stringify(body)==='{"guest_count":1}')||
   (name==='order'&&sessionId&&path==='/api/v1/orders'&&method==='POST'&&JSON.stringify(body)===JSON.stringify({table_session_id:sessionId}))||
   (name.startsWith('add_')&&ownOrder&&path==='/api/v1/orders/'+orderId+'/items'&&method==='POST'&&addExpected&&JSON.stringify(body)===JSON.stringify({items:addExpected.map(e=>({menu_item_id:e.menu_item_id,quantity:e.quantity,note:e.note,priority:'NORMAL'}))}))||
   (ownOrder&&method==='POST'&&Number.isInteger(version)&&version>0&&path==='/api/v1/orders/'+orderId+'/send-to-kitchen?expected_version='+version&&r.capability&&body===undefined)||
   (ownOrder&&expected.some(e=>e.id&&['start-cooking','mark-ready','recall','void'].some(a=>path==='/api/v1/orders/'+orderId+'/items/'+e.id+'/'+a))&&method==='POST'&&((body===undefined&&(path.endsWith('/start-cooking')||path.endsWith('/mark-ready')))||JSON.stringify(body)===JSON.stringify({reason:r.run_id+(name==='pilot_void'?' capability':' cleanup')})))||
   (ownOrder&&method==='DELETE'&&(cleaning||restoring)&&body===undefined&&expected.some(e=>e.id&&path==='/api/v1/orders/'+orderId+'/items/'+e.id))||
   ((cleaning||restoring)&&ownTable&&method==='POST'&&path==='/api/v1/tables/'+table.id+'/session/cancel'&&JSON.stringify(body)===JSON.stringify({reason:r.run_id+' cleanup'}))||
   ((cleaning||restoring)&&method==='PATCH'&&body?.is_active===false&&Object.keys(body).length===1&&((table&&path==='/api/v1/tables/'+table.id)||(area&&path==='/api/v1/areas/'+area.id))),'OPERATION_NOT_OWNED_OR_PAYLOAD_NOT_REVIEWED');
  assert.ok(!restoreOp||restoring&&uuid(restoreOp.key));const op={name,method,path,body,key:restoreOp?.key??randomUUID(),after,create,addExpected,allow403,attempted:restoreOp?.attempted??false,confirmed:restoreOp?.confirmed??false,rejected:restoreOp?.rejected??false,ambiguous:restoreOp?.ambiguous??false};ops.push(op);secrets.push(op.key);recovery();return op;
 }
 async function execute(op,token=admin()){
  for(let attempt=1;attempt<=2;attempt++){
   op.attempted=true;recovery();let response;
   try{response=await wire(op.path,{method:op.method,body:op.body,key:op.key,op,token});
    r.writes.push({operation:op.name,method:op.method,path:op.path,http:response.http,attempt,cleanup:cleaning});save();
    if(response.http>=200&&response.http<300){await op.after?.(response.data);op.confirmed=true;op.ambiguous=false;recovery();return response;}
    if(op.allow403&&response.http===403&&response.appRejection&&!op.ambiguous){op.rejected=true;op.confirmed=true;recovery();return response;}
    const e=Error('WRITE_HTTP');e.http=response.http;e.definitive=response.appRejection;throw e;
   }catch(e){Object.assign(op,receiptState(op,e.http,e.definitive));if(op.rejected&&op.addExpected)for(const row of op.addExpected){const i=expected.findIndex(x=>x.note===row.note);if(i>=0)expected.splice(i,1);}recovery();
    if(op.rejected||attempt===2)throw e;
   }
  }
 }
 function acceptOrder(d){validateOrder(d,orderId,sessionId,expected);for(const e of expected){const i=d.items.find(i=>i.note===e.note);if(!e.id)e.id=i.id;assert.ok(uuid(e.id));}recovery();return d;}
 async function readOrder(){assert.ok(orderId&&sessionId);const d=await get('/api/v1/orders/'+orderId);assert.ok(Object.hasOwn(d,'amount_paid')&&Number(d.amount_paid)===0,'OWN_ORDER_PAID');return acceptOrder(d);}
 async function tableDetail(){const d=await get('/api/v1/tables/'+table.id);assert.equal(d.id,table.id);assert.equal(d.code,tableBody.code);assert.equal(d.area_id,area.id);assert.equal(d.merged_into_table_id,null);if(d.current_session)assert.equal(d.current_session.id,sessionId);assert.ok((d.orders??[]).every(o=>o.id===orderId),'UNOWNED_ORDER_ON_OWN_TABLE');return d;}
 async function login(role){const username={SUPERVISOR:'qa3_admin',KITCHEN:'qa3_kitchen'}[role];const a=await wire('/api/v1/auth/login',{method:'POST',body:{username,password:pin},loginUser:username,token:null});assert.equal(a.http,200,'LOGIN_PREREQUISITE');const d=a.data;assert.equal(d.staff.role,role);assert.equal(d.staff.outlet_id,'bf3373d1-afba-406a-8b5c-edbe5b076a67');assert.equal(d.staff.username,username);assert.ok(d.access_token);secrets.push(d.access_token);auths.set(role,d);const me=await wire('/api/v1/auth/me',{token:d.access_token});assert.equal(me.http,200);assert.equal(me.data.id,d.staff.id);assert.equal(me.data.outlet_id,d.staff.outlet_id);const required=role==='SUPERVISOR'?['ORDER_WRITE','TABLE_OPEN','TABLE_LAYOUT_MANAGE','OVERRIDE','SEND_TO_KITCHEN']:['VIEW_KDS','KITCHEN_ACTION'];assert.ok(required.every(p=>me.data.permissions?.includes(p)),'ROLE_PERMISSIONS');r.roles=(r.roles??[]).filter(x=>x.role!==role);r.roles.push({role,verified:true,permissions_checked:required});save();}
 const sort=rows=>[...rows].sort((a,b)=>a.id.localeCompare(b.id));
 async function queue(){return[...await get('/api/v1/kitchen/queue'),...await get('/api/v1/kitchen/queue?status=DONE')];}
 const stable=x=>Array.isArray(x)?x.map(stable):x&&typeof x==='object'?Object.fromEntries(Object.entries(x).filter(([k])=>!['generated_at','waited_minutes','late_minutes','overdue_minutes','minutes_left','elapsed_minutes','suggested_start_at'].includes(k)).map(([k,v])=>[k,stable(v)])):x;
 async function snapshot(){
  const ts=sort((await get('/api/v1/tables')).filter(t=>t.id!==table?.id));assert.ok(ts.length<=100,'FOREIGN_TOO_LARGE');const business=[];
  for(const t of ts){const d=await get('/api/v1/tables/'+t.id);business.push({id:d.id,status:d.status,session:d.current_session?.id??null,orders:sort(d.orders??[]).map(o=>({id:o.id,status:o.status,items:sort(o.items??[]).map(i=>({id:i.id,status:i.status,quantity:i.quantity}))}))});}
  const dashboards={};for(const view of ['waiter','kitchen','cashier']){const d=await get('/api/v1/dashboard?view='+view);assert.equal(d.view,view);assert.ok(d[view]);if(view==='cashier')for(const k of ['collected_today','refunded_today','net_collected_today','cash_expected','outstanding_total'])assert.ok(Object.hasOwn(d.cashier,k),'FINANCIAL_FIELD_MISSING');dashboards[view]=hash(stable(d[view]));}
  const q=(await queue()).filter(q=>!expected.some(e=>e.id===q.order_item_id)).map(q=>Object.fromEntries(['id','order_id','order_item_id','table_code','station_id','quantity','status','item_status','priority','note','queued_at','started_at','done_at'].filter(k=>Object.hasOwn(q,k)).map(k=>[k,q[k]]))).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)));
  return{layout:hash({tables:ts,areas:sort((await get('/api/v1/areas')).filter(a=>a.id!==area?.id&&a.is_active))}),business:hash(business),dashboards,queue:hash(q),expeditor:hash((await get('/api/v1/kitchen/expeditor')).filter(t=>t.table_session_id!==sessionId)),menu:hash(await get('/api/v1/menu')),stations:hash(await get('/api/v1/kitchen/stations'))};
 }
 async function createFixture(){
  await execute(register('area','POST','/api/v1/areas',areaBody,{create:true,after:d=>{assert.ok(uuid(d.id));assert.equal(d.name,areaBody.name);area=d;}}));
  await execute(register('table','POST','/api/v1/tables',{...tableBody,area_id:area.id},{create:true,after:d=>{assert.ok(uuid(d.id));for(const k of Object.keys(tableBody))assert.equal(d[k],tableBody[k]);assert.equal(d.area_id,area.id);assert.equal(d.status,'AVAILABLE');table=d;}}));
  const before=await tableDetail();assert.equal(before.current_session,null);assert.deepEqual(before.orders,[]);
  assert.ok(!(await get('/api/v1/tables')).some(t=>t.merged_into_table_id===table.id),'FOREIGN_MERGED_TABLE');
  await execute(register('open','POST','/api/v1/tables/'+table.id+'/open-session',{guest_count:1},{create:true,after:d=>{assert.ok(uuid(d.id));assert.equal(d.table_id,table.id);sessionId=d.id;}}));
  await execute(register('order','POST','/api/v1/orders',{table_session_id:sessionId},{create:true,after:d=>{assert.ok(uuid(d.id));assert.equal(d.table_session_id,sessionId);assert.deepEqual(d.items,[]);if(orderId)assert.equal(orderId,d.id);orderId=d.id;}}));
  r.fixture={area_id:area.id,table_id:table.id,table_code:table.code,session_id:sessionId,order_id:orderId};save();
 }
 async function add(name,rows){for(const e of rows){assert.equal(expected.some(x=>x.note===e.note),false);assert.ok(e.note.startsWith(r.run_id));expected.push(e);}const op=register('add_'+name,'POST','/api/v1/orders/'+orderId+'/items',{items:rows.map(e=>({menu_item_id:e.menu_item_id,quantity:e.quantity,note:e.note,priority:'NORMAL'}))},{create:true,addExpected:rows,after:acceptOrder});await execute(op);save();}
 async function action(e,kind,{pilot=false}={}){
  const order=await readOrder(),i=order.items.find(i=>i.id===e.id);assert.ok(i);const states={'start-cooking':['SENT','ACCEPTED'],'mark-ready':['PREPARING'],'recall':['READY'],'void':['CREATED','SENT','ACCEPTED','PREPARING']};assert.ok(states[kind]?.includes(i.status),'ACTION_STATE');if(!pilot&&kind!=='recall')assert.equal(r.capability,true,'CLEANUP_CAPABILITY_NOT_PROVEN');
  const body=['recall','void'].includes(kind)?{reason:r.run_id+(pilot?' capability':' cleanup')}:undefined;
  return execute(register(pilot?'pilot_void':kind+'_'+e.id,'POST','/api/v1/orders/'+orderId+'/items/'+e.id+'/'+kind,body,{allow403:pilot,after:acceptOrder}),['start-cooking','mark-ready','recall'].includes(kind)?kitchen():admin());
 }
 async function send(){const d=await readOrder(),path=sendRequest(d,orderId,sessionId,expected);return execute(register('send','POST',path,undefined,{version:d.current_version,after:x=>{assert.equal(x.kitchen_queue_entries_created,4);acceptOrder(x.order);for(const e of expected)assert.equal(x.order.items.find(i=>i.id===e.id)?.status,e.pilot?'VOIDED':'SENT');}}));}
 async function cleanup(){
  cleaning=true;cleanupDeadline=Date.now()+150000;
  let completed=false;
  for(let pass=1;pass<=2&&!completed;pass++)try{
   for(const op of ops)if(op.create&&op.attempted&&!op.confirmed&&!op.rejected)await execute(op);
   assert.ok(ops.filter(o=>o.create&&o.attempted).every(o=>o.confirmed||o.rejected&&!o.ambiguous),'AMBIGUOUS_CREATE');
   if(orderId){let order=await readOrder();for(const e of expected){let i=order.items.find(i=>i.id===e.id);assert.ok(i);let next=cleanupAction(i.status,!!r.capability);
     if(next==='recall'){await action(e,'recall');order=await readOrder();i=order.items.find(i=>i.id===e.id);next=cleanupAction(i.status,!!r.capability);}
     if(next==='delete'){await execute(register('delete_'+e.id,'DELETE','/api/v1/orders/'+orderId+'/items/'+e.id,undefined,{after:acceptOrder}));}
     else if(next==='void')await action(e,'void');else assert.equal(next,'done','UNSAFE_CLEANUP_STATE');order=await readOrder();
    }
    assert.ok((await readOrder()).items.every(i=>i.status==='VOIDED'));
   }
   if(table){let d=await tableDetail();if(d.current_session){assertCancelable(d,await get('/api/v1/tables'),{table:table.id,session:sessionId,order:orderId});await execute(register('cancel','POST','/api/v1/tables/'+table.id+'/session/cancel',{reason:r.run_id+' cleanup'}));}d=await tableDetail();assert.equal(d.status,'AVAILABLE');assert.equal(d.current_session,null);assert.deepEqual(d.orders,[]);
    if(orderId)assert.equal((await readOrder()).status,'CLOSED');
    assert.equal((await queue()).some(q=>q.order_id===orderId||expected.some(e=>e.id===q.order_item_id)),false,'OWNED_QUEUE_REMAINS');
    assert.equal((await get('/api/v1/kitchen/expeditor')).some(t=>t.table_session_id===sessionId),false,'OWNED_EXPO_REMAINS');
    if((await get('/api/v1/tables')).some(t=>t.id===table.id))await execute(register('archive_table','PATCH','/api/v1/tables/'+table.id,{is_active:false}));assert.equal((await get('/api/v1/tables')).some(t=>t.id===table.id),false);
   }
   if(area){const a=(await get('/api/v1/areas')).find(a=>a.id===area.id);assert.equal(a.name,areaBody.name);assert.equal(a.table_count,0);if(a.is_active)await execute(register('archive_area','PATCH','/api/v1/areas/'+area.id,{is_active:false}));assert.equal((await get('/api/v1/areas')).find(a=>a.id===area.id).is_active,false);}
   completed=true;r.cleanup_steps.push({step:'OWNED_CLEANUP',pass,ok:true,closed_order:!!orderId,table_absent:!!table,area_inactive:!!area});
  }catch(e){r.cleanup_steps.push({step:'OWNED_CLEANUP',pass,ok:false,error:safeFailure('CLEANUP',e)});if(pass<2&&Date.now()+500<cleanupDeadline)await new Promise(resolve=>setTimeout(resolve,500));}
  r.cleanup_pass=completed;save();
  if(baseline)try{r.baseline_after=await snapshot();r.baseline_unchanged=JSON.stringify(r.baseline_after)===JSON.stringify(baseline);}catch(e){r.baseline_unchanged=false;r.cleanup_steps.push({step:'BASELINE',ok:false,error:safeFailure('BASELINE',e)});}
  try{r.build_after=(await get('/version')).commit;r.build_stable=r.build_before===APP&&r.build_after===APP;}catch{}save();
 }
 async function initialize(){const v=await get('/version');assert.equal(v.environment,'staging');assert.equal(v.commit,APP);r.build_before=v.commit;r.health=await get('/health');r.ready=await get('/ready');assert.equal(r.health.status,'ok');assert.equal(r.ready.status,'ready');assert.equal(r.ready.database,'connected');await login('SUPERVISOR');await login('KITCHEN');baseline=await snapshot();r.baseline_before=baseline;save();}
 if(resume){
  assert.equal(resume.run_id,r.run_id);assert.equal(resume.qa_sha,r.qa_sha);assert.equal(resume.ci_run_id,r.ci_run_id);assert.equal(resume.ci_attempt,r.ci_attempt);assert.ok(/^QA Expo [a-f0-9]{8}$/.test(areaBody.name)&&areaBody.sort_order===995);assert.ok(/^EX[a-f0-9]{6}$/.test(tableBody.code));assert.deepEqual({...tableBody,code:''},{code:'',seats:4,shape:'RECT',rotated:false,pos_x:2,pos_y:2});
  ({area,table,sessionId,orderId}=resume);for(const x of [area?.id,table?.id,sessionId,orderId])assert.ok(!x||uuid(x));
  if(r.fixture){assert.equal(r.fixture.area_id,area?.id);assert.equal(r.fixture.table_id,table?.id);assert.equal(r.fixture.session_id,sessionId);assert.equal(r.fixture.order_id,orderId);assert.equal(r.fixture.table_code,table?.code);}
  for(const e of resume.expected){assert.ok(e.note.startsWith(r.run_id)&&uuid(e.menu_item_id)&&(!e.id||uuid(e.id))&&[1,2,3].includes(e.quantity));expected.push(e);}baseline=r.baseline_before;assert.ok(baseline);
  const afterFor=o=>o.name==='area'?d=>{assert.ok(uuid(d.id));assert.equal(d.name,areaBody.name);area=d;}:o.name==='table'?d=>{assert.ok(uuid(d.id));for(const k of Object.keys(tableBody))assert.equal(d[k],tableBody[k]);assert.equal(d.area_id,area.id);table=d;}:o.name==='open'?d=>{assert.ok(uuid(d.id));assert.equal(d.table_id,table.id);sessionId=d.id;}:o.name==='order'?d=>{assert.ok(uuid(d.id));assert.equal(d.table_session_id,sessionId);assert.deepEqual(d.items,[]);if(orderId)assert.equal(orderId,d.id);orderId=d.id;}:o.name.startsWith('add_')||o.path.includes('/items/')?acceptOrder:undefined;
  for(const o of resume.ops)register(o.name,o.method,o.path,o.body,{create:o.create,addExpected:o.addExpected,allow403:o.allow403,after:afterFor(o),version:o.name==='send'?Number(new URL(BASE+o.path).searchParams.get('expected_version')):undefined,restoreOp:o});
  restoring=false;recovery();
 }
 async function resumeInitialize(){assert.ok(resume&&baseline);await login('SUPERVISOR');await login('KITCHEN');r.cleanup_resumed=true;save();}
 return{initialize,resumeInitialize,createFixture,add,action,send,readOrder,tableDetail,get,queue,cleanup,save,recovery,register,execute,auths,get table(){return table;},get sessionId(){return sessionId;},get orderId(){return orderId;},get expected(){return expected;}};
}
