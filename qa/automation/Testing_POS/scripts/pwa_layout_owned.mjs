import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import { writeFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { BASE, uuid, allowWrite, executionDecision, ownedPosition, receiptState, safeFailure } from './pwa_layout_policy.mjs';

const OUTLET = 'bf3373d1-afba-406a-8b5c-edbe5b076a67';
const kinds = ['area', 'table', 'move', 'archive_table', 'archive_area'];
const hash = x => createHash('sha256').update(JSON.stringify(x)).digest('hex');
const sort = rows => [...rows].sort((a,b) => a.id.localeCompare(b.id));
const stable = x => Array.isArray(x) ? x.map(stable) : x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).filter(([k]) => !['generated_at','waited_minutes','late_minutes','overdue_minutes','minutes_left','elapsed_minutes','suggested_start_at'].includes(k)).map(([k,v]) => [k,stable(v)])) : x;

export async function ownedPwa(r, dir, cfg, signal, {fetcher=fetch, pin=process.env.S2_STAGING_PIN, consent, resume}={}) {
 assert.equal(executionDecision(cfg,consent).execute,true,'EXECUTION_NOT_AUTHORIZED');
 assert.ok(pin,'SECRET_REQUIRED');
 const s = resume ? structuredClone(resume) : {
  run_id:r.run_id,qa_sha:r.qa_sha,ci_run_id:r.ci_run_id,ci_attempt:r.ci_attempt,app_sha:cfg.app_sha,request_id:cfg.request_id,
  areaBody:{name:'QA PWA '+randomUUID().slice(0,8),sort_order:994},
  tableBody:{code:'PW'+randomUUID().replaceAll('-','').slice(0,6),seats:4,shape:'RECT',rotated:false,pos_x:2,pos_y:2},
  intents:Object.fromEntries(kinds.map(k=>[k,{key:randomUUID(),attempted:false,confirmed:false,rejected:false,ambiguous:false}]))
 };
 for(const k of ['run_id','qa_sha','ci_run_id','ci_attempt']) assert.equal(s[k],r[k],'RECOVERY_PROVENANCE');
 assert.equal(s.app_sha,cfg.app_sha);assert.equal(s.request_id,cfg.request_id);
 assert.match(s.areaBody.name,/^QA PWA [a-f0-9]{8}$/);assert.deepEqual({...s.areaBody,name:''},{name:'',sort_order:994});
 assert.match(s.tableBody.code,/^PW[a-f0-9]{6}$/);assert.deepEqual({...s.tableBody,code:''},{code:'',seats:4,shape:'RECT',rotated:false,pos_x:2,pos_y:2});
 assert.deepEqual(Object.keys(s.intents).sort(),[...kinds].sort());
 for(const i of Object.values(s.intents)){assert.ok(uuid(i.key));for(const k of ['attempted','confirmed','rejected','ambiguous'])assert.equal(typeof i[k],'boolean');if(resume&&i.attempted&&!i.confirmed&&!i.rejected)i.ambiguous=true;}
 assert.equal(new Set(Object.values(s.intents).map(i=>i.key)).size,5);
 for(const x of [s.area,s.table])if(x)assert.ok(uuid(x.id));
 if(s.area)assert.equal(s.area.name,s.areaBody.name);
 if(s.table){assert.ok(s.area);assert.equal(s.table.area_id,s.area.id);for(const k of Object.keys(s.tableBody))assert.equal(s.table[k],s.tableBody[k]);}
 if(resume)assert.ok(s.baseline,'RECOVERY_BASELINE_REQUIRED');
 s.authorized=true;s.cleaning=!!resume;s.offlineProven=false;
 let auth,cleanupDeadline;
 r.execution_authorized=true;r.writes??=[];r.cleanup_steps??=[];
 const atomic=(p,data)=>{writeFileSync(p+'.part',data,{mode:0o600});renameSync(p+'.part',p);};
 const save=()=>atomic(join(dir,'RESULT.json'),JSON.stringify(r,null,2));
 const recovery=()=>atomic(join(dir,'PRIVATE_RECOVERY.json'),JSON.stringify(s));
 async function wire(path,{method='GET',body,kind,token=auth?.access_token,final=false}={}) {
  assert.ok(path.startsWith('/')&&!path.startsWith('//')&&!path.includes('#'));
  const key=kind?s.intents[kind].key:undefined;
  if(method!=='GET')assert.ok(path==='/api/v1/auth/login'&&method==='POST'&&token==null&&JSON.stringify(body)===JSON.stringify({username:'qa3_admin',password:pin}) || kind&&allowWrite({method,path,body,key,kind},s),'UNREVIEWED_WRITE');
  const remaining=s.cleaning?cleanupDeadline-Date.now():12000;assert.ok(remaining>0,'CLEANUP_BUDGET');
  const timeout=AbortSignal.timeout(Math.max(1,Math.min(12000,remaining)));
  const sig=s.cleaning||final?timeout:AbortSignal.any([signal,timeout]);
  const res=await fetcher(BASE+path,{method,redirect:'error',signal:sig,headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{}),...(key?{'Idempotency-Key':key}:{})},body:body===undefined?undefined:JSON.stringify(body)});
  let data;try{data=await res.json();}catch{return{http:res.status,appRejection:false};}
  const appRejection=(res.headers.get('content-type')??'').includes('application/json')&&data&&Object.hasOwn(data,'detail')&&(typeof data.detail==='string'||Array.isArray(data.detail)||typeof data.detail?.message==='string');
  return{http:res.status,data,appRejection:!!appRejection};
 }
 const get=async(path,final=false)=>{const x=await wire(path,{final});assert.equal(x.http,200,'READ_HTTP');assert.ok(x.data!==undefined);return x.data;};
 function spec(kind){
  if(kind==='area')return['POST','/api/v1/areas',s.areaBody];
  if(kind==='table')return['POST','/api/v1/tables',{...s.tableBody,area_id:s.area.id}];
  if(kind==='move')return['PATCH','/api/v1/tables/'+s.table.id,{pos_x:4,pos_y:3}];
  return['PATCH','/api/v1/'+(kind==='archive_table'?'tables/'+s.table.id:'areas/'+s.area.id),{is_active:false}];
 }
 function accept(kind,d){
  assert.ok(d&&uuid(d.id),'RECEIPT_IDENTITY');
  if(kind==='area'){assert.equal(d.name,s.areaBody.name);if(s.area)assert.equal(d.id,s.area.id);s.area=d;}
  if(kind==='table'){for(const k of Object.keys(s.tableBody))assert.equal(d[k],s.tableBody[k]);assert.equal(d.area_id,s.area.id);if(s.table)assert.equal(d.id,s.table.id);s.table=d;}
  if(kind==='move'){assert.equal(d.id,s.table.id);assert.equal(d.pos_x,4);assert.equal(d.pos_y,3);}
  if(kind.startsWith('archive_')){assert.equal(d.id,kind==='archive_table'?s.table.id:s.area.id);if(kind==='archive_area')assert.equal(d.is_active,false);}
 }
 async function execute(kind){
  const i=s.intents[kind];assert.ok(!i.confirmed&&!i.rejected,'INTENT_ALREADY_FINISHED');
  const [method,path,body]=spec(kind);
  const maxAttempts=kind.startsWith('archive_')?1:2;
  for(let attempt=1;attempt<=maxAttempts;attempt++){
   assert.ok(allowWrite({method,path,body,key:i.key,kind},s),'WRITE_GUARD');const prior={ambiguous:i.ambiguous};i.attempted=true;i.ambiguous=true;recovery();let response;
   try{response=await wire(path,{method,body,kind});r.writes.push({operation:kind,method,path,http:response.http,attempt,cleanup:s.cleaning});save();
    if(response.http>=200&&response.http<300){accept(kind,response.data);i.confirmed=true;i.ambiguous=false;recovery();return;}
    throw Error('WRITE_RECEIPT');
   }catch(e){Object.assign(i,receiptState(prior,response));recovery();if(i.rejected||attempt===maxAttempts)throw e;}
  }
 }
 async function login(){
  const a=await wire('/api/v1/auth/login',{method:'POST',token:null,body:{username:'qa3_admin',password:pin}});assert.equal(a.http,200,'LOGIN_PREREQUISITE');
  assert.equal(a.data.staff.username,'qa3_admin');assert.equal(a.data.staff.role,'SUPERVISOR');assert.equal(a.data.staff.outlet_id,OUTLET);assert.ok(a.data.access_token);auth=a.data;
  const me=await get('/api/v1/auth/me');assert.equal(me.id,auth.staff.id);assert.equal(me.role,'SUPERVISOR');assert.equal(me.outlet_id,OUTLET);assert.ok(me.permissions?.includes('TABLE_LAYOUT_MANAGE'));
  r.role_verified=true;r.outlet_verified=true;
 }
 async function snapshot(){
  const ts=sort((await get('/api/v1/tables')).filter(t=>t.id!==s.table?.id));assert.ok(ts.length<=100,'FOREIGN_BASELINE_LIMIT');
  const business=[];for(const t of ts){const d=await get('/api/v1/tables/'+t.id);assert.equal(d.id,t.id);business.push(stable(d));}
  const dashboards={};for(const view of ['waiter','kitchen','cashier']){const d=await get('/api/v1/dashboard?view='+view);assert.equal(d.view,view);assert.ok(d[view]);if(view==='cashier')for(const k of ['collected_today','refunded_today','net_collected_today','cash_expected','outstanding_total'])assert.ok(Object.hasOwn(d.cashier,k),'FINANCIAL_FIELD_MISSING');dashboards[view]=hash(stable(d[view]));}
  const q=[...await get('/api/v1/kitchen/queue'),...await get('/api/v1/kitchen/queue?status=DONE')];
  return{layout:hash({tables:ts,areas:sort((await get('/api/v1/areas?active_only=false')).filter(a=>a.id!==s.area?.id&&a.is_active))}),business:hash(business),dashboards,queue:hash(stable(sort(q))),expeditor:hash(stable(await get('/api/v1/kitchen/expeditor'))),menu:hash(await get('/api/v1/menu')),stations:hash(await get('/api/v1/kitchen/stations'))};
 }
 async function position(){
  assert.ok(s.table&&s.area);const list=await get('/api/v1/tables');assert.ok(!list.some(t=>t.merged_into_table_id===s.table.id),'FOREIGN_MERGED_CHILD');
  return ownedPosition(await get('/api/v1/tables/'+s.table.id),list,s.table);
 }
 async function initialize(){assert.ok(!resume&&!s.cleaning);const v=await get('/version');assert.equal(v.environment,'staging');assert.equal(v.commit,cfg.app_sha);r.build_before=v.commit;
  assert.equal((await get('/health')).status,'ok');const ready=await get('/ready');assert.equal(ready.status,'ready');assert.equal(ready.database,'connected');assert.equal(ready.environment,'staging');
  await login();s.baseline=await snapshot();r.baseline_before=s.baseline;recovery();save();
 }
 async function fixture(){assert.ok(!resume&&!s.cleaning&&s.baseline,'NO_NEW_FIXTURE_IN_RECOVERY');await execute('area');await execute('table');assert.deepEqual(await position(),{id:s.table.id,pos_x:2,pos_y:2});r.fixture={area_id:s.area.id,table_id:s.table.id,table_code:s.table.code};save();}
 async function move(){assert.ok(!resume&&!s.cleaning);assert.ok(['worker_controlled','cache_warm','offline_reload','admin_locked','outbox_empty'].every(k=>r[k]===true),'OFFLINE_PROOF_REQUIRED');assert.equal(r.browser_write_attempts?.length??0,0,'BROWSER_WRITE_BEFORE_MOVE');assert.deepEqual(await position(),{id:s.table.id,pos_x:2,pos_y:2},'DISCRIMINATOR_ORIGIN_CHANGED');s.offlineProven=true;await execute('move');assert.deepEqual(await position(),{id:s.table.id,pos_x:4,pos_y:3});r.origin_move=true;save();}
 async function cleanup(){
  s.cleaning=true;cleanupDeadline=Date.now()+120000;let complete=false;
  for(let pass=1;pass<=2&&!complete;pass++)try{
   for(const k of ['area','table']){const i=s.intents[k];if(i.attempted&&!i.confirmed&&!i.rejected)await execute(k);assert.ok(!i.attempted||i.confirmed||i.rejected&&!i.ambiguous,'UNRESOLVED_CREATE');}
   if(s.table){const list=await get('/api/v1/tables');assert.ok(!list.some(t=>t.merged_into_table_id===s.table.id));
    const detail=await get('/api/v1/tables/'+s.table.id);for(const k of ['id','code','area_id','seats'])assert.equal(detail[k],s.table[k]);assert.equal(detail.status,'AVAILABLE');assert.equal(detail.current_session,null);assert.deepEqual(detail.orders,[]);assert.equal(detail.merged_into_table_id,null);
    if(list.some(t=>t.id===s.table.id)){await position();await execute('archive_table');}
    assert.equal((await get('/api/v1/tables')).some(t=>t.id===s.table.id),false);s.intents.archive_table.confirmed=true;s.intents.archive_table.ambiguous=false;recovery();
   }
   if(s.area){let a=(await get('/api/v1/areas?active_only=false')).find(a=>a.id===s.area.id);assert.ok(a);assert.equal(a.name,s.areaBody.name);assert.equal(a.table_count,0);
    if(a.is_active)await execute('archive_area');a=(await get('/api/v1/areas?active_only=false')).find(a=>a.id===s.area.id);assert.equal(a.is_active,false);s.intents.archive_area.confirmed=true;s.intents.archive_area.ambiguous=false;recovery();
   }
   complete=true;r.cleanup_steps.push({pass,ok:true});
  }catch(e){r.cleanup_steps.push({pass,ok:false,error:safeFailure('CLEANUP',e)});}
  r.cleanup_pass=complete;
  if(s.baseline)try{const after=await snapshot();r.baseline_checks??=[];r.baseline_checks.push(after);r.baseline_after??=after;if(JSON.stringify(after)!==JSON.stringify(s.baseline)){r.baseline_drift_observed=true;r.errors??=[];if(!r.errors.includes('BASELINE_DRIFT_OBSERVED'))r.errors.push('BASELINE_DRIFT_OBSERVED');}r.baseline_unchanged=!r.baseline_drift_observed;}catch{r.baseline_unchanged=false;}
  try{const after=(await get('/version',true)).commit;assert.match(after,/^[a-f0-9]{40}$/);r.build_checks??=[];r.build_checks.push(after);r.build_after??=after;if(after!==cfg.app_sha){r.build_drift_observed=true;r.errors??=[];if(!r.errors.includes('BUILD_DRIFT_OBSERVED'))r.errors.push('BUILD_DRIFT_OBSERVED');}r.build_stable=r.build_before===cfg.app_sha&&!r.build_drift_observed;}catch{r.build_stable=false;}save();
 }
 async function resumeInitialize(){assert.ok(resume);cleanupDeadline=Date.now()+120000;await login();r.baseline_before=s.baseline;r.build_before=cfg.app_sha;r.cleanup_resumed=true;save();}
 if(!resume)writeFileSync(join(dir,'PRIVATE_RECOVERY.json'),JSON.stringify(s),{flag:'wx',mode:0o600});else recovery();
 return{initialize,resumeInitialize,fixture,move,position,cleanup,get,save,get auth(){return auth;},get table(){return s.table;},get area(){return s.area;}};
}
