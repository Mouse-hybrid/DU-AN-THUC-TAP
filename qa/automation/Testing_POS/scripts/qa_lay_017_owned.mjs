import assert from 'node:assert/strict';import{randomUUID,createHash}from'node:crypto';import{writeFileSync}from'node:fs';import{join}from'node:path';
import{createFailureState,stableQueue}from'./check_qa_lay_017.mjs';
export const BASE='https://staging.novapos.io.vn',APP='fe70a35e494923f5b12e17aa5ba283f748d9f4d9';
export async function ownLayout(r,dir,signal){
 const pin=process.env.S2_STAGING_PIN;assert.ok(pin,'QA_SECRET_MISSING');let token,area,table,cleaning=false,cleanupDeadline;
 const keys={area:randomUUID(),table:randomUUID()},attempt={area:false,table:false},rejected={area:false,table:false};
 const ambiguous={area:false,table:false};
 const bodies={area:{name:'QA Touch '+randomUUID().slice(0,8),sort_order:998},table:{code:'L17'+randomUUID().replaceAll('-','').slice(0,4),seats:4,shape:'RECT',rotated:false,pos_x:2,pos_y:2}};
 const secrets=[pin,...Object.values(keys)];r.api_writes=[];r.cleanup_steps=[];
 const redact=s=>{for(const x of secrets)if(x)s=s.split(x).join('[REDACTED]');return s.replace(/eyJ[A-Za-z0-9_.-]+/g,'[REDACTED]');};
 const save=()=>writeFileSync(join(dir,'TOUCH.json'),redact(JSON.stringify(r,null,2)));
 const recovery=()=>writeFileSync(join(dir,'PRIVATE_RECOVERY.json'),JSON.stringify({keys,bodies,attempt,rejected,ambiguous,area_id:area?.id,table_id:table?.id}),{mode:0o600});
 async function raw(path,method='GET',body,key){
  assert.ok(path.startsWith('/')&&!path.startsWith('//'));
  if(method!=='GET'){
   const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
   const valid=(path==='/api/v1/auth/login'&&method==='POST'&&!token&&same(body,{username:'qa3_admin',password:pin}))||
    (method==='POST'&&path==='/api/v1/areas'&&same(body,bodies.area)&&key===keys.area)||
    (method==='POST'&&path==='/api/v1/tables'&&!!area&&same(body,bodies.table)&&body.area_id===area.id&&key===keys.table)||
    (method==='PATCH'&&cleaning&&same(body,{is_active:false})&&[table&&'/api/v1/tables/'+table.id,area&&'/api/v1/areas/'+area.id].includes(path))||
    (method==='PATCH'&&!cleaning&&table&&path==='/api/v1/tables/'+table.id&&[same(body,{pos_x:2,pos_y:2}),same(body,{pos_x:4,pos_y:3})].some(Boolean));
   assert.ok(valid,'API_WRITE_DENIED');
  }
  if(cleaning&&Date.now()>=cleanupDeadline)throw Error('CLEANUP_BUDGET_EXHAUSTED');
  const res=await fetch(BASE+path,{method,redirect:'error',signal:cleaning?AbortSignal.timeout(Math.max(1,Math.min(15000,cleanupDeadline-Date.now()))):AbortSignal.any([signal,AbortSignal.timeout(15000)]),headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{}),...(key?{'Idempotency-Key':key}:{})},body:body===undefined?undefined:JSON.stringify(body)});
  const data=await res.json();if(!res.ok){const e=Error('HTTP_'+res.status+'_'+method+'_'+path);e.http=res.status;throw e;}
  if(method!=='GET'&&path!=='/api/v1/auth/login'){r.api_writes.push({method,path,body,http:res.status,cleanup:cleaning});save();}
  return data;
 }
 async function create(kind){
  attempt[kind]=true;recovery();let d;
  for(let i=0;i<2;i++)try{d=await raw('/api/v1/'+(kind==='area'?'areas':'tables'),'POST',bodies[kind],keys[kind]);break;}catch(e){const s=createFailureState({ambiguous:ambiguous[kind],rejected:rejected[kind]},e.http);ambiguous[kind]=s.ambiguous;rejected[kind]=s.rejected;recovery();if(s.rejected||i===1)throw e;}
  try{assert.ok(/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(d?.id),'OWN_CREATE_ID_MISSING');
  if(kind==='area'){assert.equal(d.name,bodies.area.name);area=d;}else{for(const k of['code','seats','shape','rotated','area_id','pos_x','pos_y'])assert.equal(d[k],bodies.table[k],'OWN_CREATE_'+k);assert.equal(d.status,'AVAILABLE');table=d;}
  }catch(e){ambiguous[kind]=true;rejected[kind]=false;recovery();throw e;}
  ambiguous[kind]=false;recovery();return d;
 }
 const list=()=>raw('/api/v1/tables');
 async function empty(){assert.ok(table&&area);const d=await raw('/api/v1/tables/'+table.id);assert.equal(d.id,table.id);assert.equal(d.code,bodies.table.code);assert.equal(d.area_id,area.id);assert.equal(d.status,'AVAILABLE');assert.equal(d.current_session,null);assert.deepEqual(d.orders,[]);return d;}
 async function position(){await empty();const t=(await list()).find(t=>t.id===table.id);assert.ok(t);for(const k of['id','code','area_id','seats','shape','rotated'])assert.equal(t[k],table[k]);assert.ok(Number.isInteger(t.pos_x)&&Number.isInteger(t.pos_y));return{id:t.id,pos_x:t.pos_x,pos_y:t.pos_y};}
 async function foreign(){
  const ts=(await list()).filter(t=>t.id!==table?.id).sort((a,b)=>a.id.localeCompare(b.id));assert.ok(ts.length<=100,'FOREIGN_BASELINE_TOO_LARGE');const business=[];
  for(const t of ts){const d=await raw('/api/v1/tables/'+t.id);business.push({id:d.id,status:d.status,session:d.current_session?.id??null,orders:(d.orders??[]).map(o=>({id:o.id,status:o.status,items:(o.items??[]).map(i=>({id:i.id,status:i.status,quantity:i.quantity})).sort((a,b)=>a.id.localeCompare(b.id))})).sort((a,b)=>a.id.localeCompare(b.id))});}
  return{tables:ts,areas:(await raw('/api/v1/areas')).filter(a=>a.is_active&&a.id!==area?.id).sort((a,b)=>a.id.localeCompare(b.id)),business};
 }
 async function dashboard(){const d=await raw('/api/v1/dashboard?view=cashier');const c=d.cashier,fields=['collected_today','refunded_today','net_collected_today','cash_expected','outstanding_total'];assert.ok(c&&fields.every(k=>Object.hasOwn(c,k)),'FINANCIAL_BASELINE_FIELDS_MISSING');return Object.fromEntries(fields.map(k=>[k,c[k]]));}
 const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
 const v=await raw('/version');assert.equal(v.commit,APP);assert.equal(v.environment,'staging');r.build_before=v.commit;r.health=await raw('/health');r.ready=await raw('/ready');
 const auth=await raw('/api/v1/auth/login','POST',{username:'qa3_admin',password:pin});assert.equal(auth.staff.role,'SUPERVISOR');assert.equal(auth.staff.outlet_id,'bf3373d1-afba-406a-8b5c-edbe5b076a67');token=auth.access_token;assert.ok(token);secrets.push(token);r.role_verified=true;r.outlet_id=auth.staff.outlet_id;
 const baseline={foreign:await foreign(),dashboard:await dashboard(),queue:stableQueue(await raw('/api/v1/kitchen/queue'))};r.baseline_hashes=Object.fromEntries(Object.entries(baseline).map(([k,v])=>[k,hash(v)]));save();
 async function fixture(){await create('area');bodies.table.area_id=area.id;await create('table');await empty();r.fixture={...table,area_name:area.name,cols:area.cols,rows:area.rows};save();}
 async function cleanup(){
  cleaning=true;cleanupDeadline=Date.now()+120000;
  for(let pass=1;pass<=2;pass++)try{
   if(attempt.area&&!area&&!rejected.area)await create('area');
   if(attempt.table&&!table&&!rejected.table)await create('table');
   assert.ok((!attempt.area||area||rejected.area&&!ambiguous.area)&&(!attempt.table||table||rejected.table&&!ambiguous.table),'AMBIGUOUS_CREATE_UNRESOLVED');
   if(table&&(await list()).some(t=>t.id===table.id)){await empty();await raw('/api/v1/tables/'+table.id,'PATCH',{is_active:false},randomUUID());}
   assert.ok(!table||!(await list()).some(t=>t.id===table.id),'OWN_TABLE_REMAINS');
   if(area){const a=(await raw('/api/v1/areas')).find(a=>a.id===area.id);assert.equal(a.name,bodies.area.name);assert.equal(a.table_count,0);if(a.is_active)await raw('/api/v1/areas/'+area.id,'PATCH',{is_active:false},randomUUID());assert.equal((await raw('/api/v1/areas')).find(a=>a.id===area.id).is_active,false);}
   r.cleanup_steps.push({pass,owned_table_absent:true,owned_area_inactive:true});r.cleanup_pass=true;break;
  }catch(e){r.cleanup_steps.push({pass,error:redact(e.message)});r.cleanup_pass=false;save();}
  for(const [k,read]of[['foreign',foreign],['dashboard',dashboard],['queue',async()=>stableQueue(await raw('/api/v1/kitchen/queue'))]])try{assert.equal(hash(await read()),hash(baseline[k]));r[k+'_unchanged']=true;}catch{r[k+'_unchanged']=false;}
  try{r.build_after=(await raw('/version')).commit;}catch{}save();
 }
 return{fixture,get table(){return table;},get area(){return area;},raw,position,empty,restore:async(x=2,y=2)=>{await empty();await raw('/api/v1/tables/'+table.id,'PATCH',{pos_x:x,pos_y:y},randomUUID());},cleanup,save,redact,auth};
}
