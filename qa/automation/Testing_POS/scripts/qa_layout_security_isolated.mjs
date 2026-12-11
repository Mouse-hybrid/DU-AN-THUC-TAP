import {chromium,expect} from '@playwright/test';
import {mkdirSync,writeFileSync,readFileSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {cleanupOwned} from './qa_layout_cleanup.mjs';
import {decodeBody,cleanDenial} from './qa_layout_security_safety.mjs';

const base='https://staging.novapos.io.vn',pin=process.env.S2_STAGING_PIN,expected=process.env.POS_EXPECTED_COMMIT;
if(!pin||!/^[a-f0-9]{40}$/.test(expected||''))throw Error('Private PIN and pinned SHA required; no request sent');
const output=process.argv[2]||'evidence/layout-security/SECURITY.json',dir=dirname(output),run='QA_SEC_'+new Date().toISOString().replace(/\D/g,'');mkdirSync(dir,{recursive:true});
const r={run_id:run,checked_at:new Date().toISOString(),test_refs:['QA-LAY-013','QA-LAY-014'],result:'FAILED',scope:'QA3 default Supervisor/Cashier/Waiter/Kitchen Layout read/edit UI+API matrix; two-way QA2/QA3 table/area isolation; own empty fixtures and cleanup. No session/order/payment mutations.',qa_sha:process.env.GITHUB_SHA,ci_run_id:process.env.GITHUB_RUN_ID,ci_run_attempt:process.env.GITHUB_RUN_ATTEMPT,secrets_recorded:false,roles:[],directions:[],cases:{},checks:{},fixtures:[],ui_writes:[],screenshots:[],cleanup_pass:false};
const tokens={},actors={},fixtures=[],pages={},secrets=[pin];let browser,before;
let cleaning=false;const executionAbort=new AbortController();
const safe=value=>{let s=String(value);for(const v of secrets)if(v)s=s.split(v).join('<REDACTED>');return s.replace(/Bearer\s+\S+/gi,'Bearer <REDACTED>').replace(/eyJ[A-Za-z0-9_.-]+/g,'<REDACTED>');};
function save(){r.fixtures=fixtures.map(f=>({outlet:f.outlet,area_id:f.area?.id,table_id:f.table?.id,area_name:f.areaBody.name,table_code:f.tableBody.code,area_attempted:f.areaAttempted,table_attempted:f.tableAttempted,cleanup:f.cleanup,recovery:{area_key:f.areaKey,table_key:f.tableKey,area_body:f.areaBody,table_body:f.tableBody}}));writeFileSync(output,safe(JSON.stringify(r,null,2)));}
function stage(s){r.stage=s;save();console.log('[QA-LAYOUT-SECURITY] '+s);}
async function request(actor,path,method='GET',body,key){
 if(r.interrupted&&!cleaning){const e=Error('Execution interrupted; no further request sent');e.notSent=true;throw e;}
 const signal=cleaning?AbortSignal.timeout(15000):AbortSignal.any([executionAbort.signal,AbortSignal.timeout(15000)]);
 const res=await fetch(base+path,{method,signal,headers:{'Content-Type':'application/json',...(tokens[actor]?{Authorization:'Bearer '+tokens[actor]}:{}),...(key?{'Idempotency-Key':key}:{})},body:body===undefined?undefined:JSON.stringify(body)});
 return{http:res.status,...decodeBody(await res.text())};
}
async function must(actor,path,method='GET',body,status=200,key){const x=await request(actor,path,method,body,key);if(x.http!==status){const e=Error(`${actor} ${method} ${path}: HTTP ${x.http}, expected ${status}`);e.http=x.http;throw e;}return x.data;}
const apiFor=actor=>(path,method,body,status,key)=>must(actor,path,method,body,status,key);
const allTables=actor=>must(actor,'/api/v1/tables');
const allAreas=actor=>must(actor,'/api/v1/areas');
const own=outlet=>fixtures.find(f=>f.outlet===outlet);
const tableShape=t=>({id:t.id,code:t.code,seats:t.seats,area_id:t.area_id,pos_x:t.pos_x,pos_y:t.pos_y});
function sameSnapshot(a,b){if(JSON.stringify(a)!==JSON.stringify(b))throw Error('Layout snapshot mismatch; unrelated records omitted');}
async function snapshot(actor){return{tables:(await allTables(actor)).map(tableShape).sort((a,b)=>a.id.localeCompare(b.id)),areas:(await allAreas(actor)).filter(a=>a.is_active).map(a=>({id:a.id,name:a.name,sort_order:a.sort_order})).sort((a,b)=>a.id.localeCompare(b.id))};}
const withoutOwned=s=>({tables:s.tables.filter(t=>!fixtures.some(f=>f.table?.id===t.id)),areas:s.areas.filter(a=>!fixtures.some(f=>f.area?.id===a.id))});
async function empty(f){const d=await must(f.actor,'/api/v1/tables/'+f.table.id);expect(d.id).toBe(f.table.id);expect(d.code).toBe(f.tableBody.code);expect(d.area_id).toBe(f.area.id);expect(d.status).toBe('AVAILABLE');expect(d.current_session).toBeNull();expect(d.orders).toEqual([]);return d;}
async function shot(page,stage,locator=page){const file=run+'_'+stage+'.png';await locator.screenshot({path:join(dir,file)});r.screenshots.push({stage,file,sha256:createHash('sha256').update(readFileSync(join(dir,file))).digest('hex')});save();}
function waitForResponse(page,predicate){const promise=page.waitForResponse(predicate);promise.catch(()=>{});return promise;}
async function loginUi(actor){
 const context=await browser.newContext({viewport:{width:1440,height:1000}}),page=await context.newPage();page.setDefaultTimeout(15000);
 await page.goto(base+'/login',{waitUntil:'domcontentloaded'});await page.locator('input[name="username"]').fill(actor);await page.locator('input[name="password"]').fill(pin);
 const response=waitForResponse(page,x=>new URL(x.url()).pathname==='/api/v1/auth/login'&&x.request().method()==='POST');await page.getByRole('button',{name:'Đăng nhập',exact:true}).click();expect((await response).status()).toBe(200);await expect(page).not.toHaveURL(/\/login(?:[/?#]|$)/);
 await page.route('**/api/**',async route=>{const q=route.request(),path=new URL(q.url()).pathname;if(['GET','HEAD','OPTIONS'].includes(q.method()))return route.continue();let body;try{body=q.postDataJSON();}catch{}
  if(!r.interrupted&&actor==='qa3_admin'&&q.method()==='PATCH'&&path==='/api/v1/tables/'+own('qa3').table.id&&Object.keys(body||{}).every(k=>['pos_x','pos_y'].includes(k))&&body?.pos_x===2&&body?.pos_y===1)return route.continue();
  r.ui_writes.push({method:q.method(),path,http:'BLOCKED'});await route.abort('blockedbyclient');});
 page.on('response',res=>{const q=res.request();if(!['GET','HEAD','OPTIONS'].includes(q.method()))r.ui_writes.push({method:q.method(),path:new URL(q.url()).pathname,http:res.status()});});pages[actor]=page;return page;
}
async function layoutUi(actor,outlet){
 const page=pages[actor]||await loginUi(actor);await page.goto(base+'/admin/layout',{waitUntil:'domcontentloaded'});await expect(page.getByRole('heading',{name:'Sơ đồ nhà hàng',exact:true})).toBeVisible();const f=own(outlet),tab=page.getByRole('tab',{name:f.areaBody.name,exact:true});await expect(tab).toBeVisible();if(await tab.getAttribute('aria-selected')!=='true')await tab.click();await expect(tab).toHaveAttribute('aria-selected','true');await expect(page.getByRole('button',{name:`Bàn ${f.tableBody.code}, 4 chỗ`,exact:true})).toBeVisible();return page;
}
async function createOwned(outlet){
 const f={outlet,actor:outlet+'_admin',areaBody:{name:'QA SEC '+outlet+' '+randomUUID().slice(0,8),sort_order:999},tableBody:{code:'QS'+randomUUID().replaceAll('-','').slice(0,6),seats:4,pos_x:1,pos_y:1},areaKey:randomUUID(),tableKey:randomUUID()};fixtures.push(f);save();f.areaAttempted=true;save();try{f.area=await must(f.actor,'/api/v1/areas','POST',f.areaBody,201,f.areaKey);}catch(e){f.areaRejected=e.notSent||!!e.http&&e.http<500;throw e;}save();f.tableBody.area_id=f.area.id;f.tableAttempted=true;save();try{f.table=await must(f.actor,'/api/v1/tables','POST',f.tableBody,201,f.tableKey);}catch(e){f.tableRejected=e.notSent||!!e.http&&e.http<500;throw e;}save();await empty(f);return f;
}
process.on('SIGTERM',()=>{r.interrupted=true;executionAbort.abort();save();process.exitCode=1;if(!cleaning)void browser?.close().catch(()=>{});});
try{
 stage('PIN_BUILD_AND_AUTH');const version=await must(null,'/version');r.build_before=version.commit;expect(version.environment).toBe('staging');expect(version.commit).toBe(expected);
 for(const [actor,role] of [['qa3_admin','SUPERVISOR'],['qa3_cashier','CASHIER'],['qa3_waiter','WAITER'],['qa3_kitchen','KITCHEN'],['qa2_admin','SUPERVISOR']]){
  const a=await must(null,'/api/v1/auth/login','POST',{username:actor,password:pin});expect(a.staff?.role).toBe(role);expect(a.access_token).toBeTruthy();tokens[actor]=a.access_token;secrets.push(a.access_token);actors[actor]=a.staff;
 }
 r.outlet_ids={qa3:actors.qa3_admin.outlet_id,qa2:actors.qa2_admin.outlet_id};expect(r.outlet_ids.qa3).toBe('bf3373d1-afba-406a-8b5c-edbe5b076a67');expect(r.outlet_ids.qa2).toBe('24dbd1db-2419-4d53-9826-8a386a363c93');expect(r.outlet_ids.qa2).not.toBe(r.outlet_ids.qa3);for(const a of ['qa3_cashier','qa3_waiter','qa3_kitchen'])expect(actors[a].outlet_id).toBe(r.outlet_ids.qa3);
 before={qa3:await snapshot('qa3_admin'),qa2:await snapshot('qa2_admin')};stage('CREATE_OWNED_EMPTY_LAYOUTS');await createOwned('qa3');await createOwned('qa2');browser=await chromium.launch({headless:true});
 stage('QA_LAY_013_SUPERVISOR_UI_WRITE');const f=own('qa3'),page=await layoutUi('qa3_admin','qa3');const button=page.getByRole('button',{name:`Bàn ${f.tableBody.code}, 4 chỗ`,exact:true});const wait=waitForResponse(page,x=>new URL(x.url()).pathname==='/api/v1/tables/'+f.table.id&&x.request().method()==='PATCH');await button.focus();await page.keyboard.press('ArrowRight');expect((await wait).status()).toBe(200);await expect(button).toHaveCSS('left','96px');const updated=(await allTables('qa3_admin')).find(t=>t.id===f.table.id);expect(tableShape(updated)).toEqual({...tableShape(f.table),pos_x:2});await empty(f);await shot(page,'SUPERVISOR',page.locator('[data-drop="canvas"]'));
 r.roles.push({role:'SUPERVISOR',list_tables:200,list_areas:200,table_patch:200,area_patch:null,ui:'ALLOWED',unchanged:true});
 for(const [actor,role,home] of [['qa3_cashier','CASHIER','/tables'],['qa3_waiter','WAITER','/tables'],['qa3_kitchen','KITCHEN','/kitchen']]){
  stage('QA_LAY_013_'+role);const baseline=await snapshot('qa3_admin');const tables=await must(actor,'/api/v1/tables'),areas=await must(actor,'/api/v1/areas');expect(tables.some(t=>t.id===f.table.id)).toBe(true);expect(areas.some(a=>a.id===f.area.id)).toBe(true);
  const tp=await request(actor,'/api/v1/tables/'+f.table.id,'PATCH',{pos_x:5,pos_y:5});expect(tp.http).toBe(403);const ap=await request(actor,'/api/v1/areas/'+f.area.id,'PATCH',{sort_order:998});expect(ap.http).toBe(403);sameSnapshot(await snapshot('qa3_admin'),baseline);await empty(f);
  const p=await loginUi(actor);await p.goto(base+'/admin/layout',{waitUntil:'domcontentloaded'});await expect(p).toHaveURL(new RegExp(home+'(?:[/?#]|$)'));await expect(p.locator('h1').first()).toContainText(/\S/);await expect(p.locator('a[href="/admin/layout"]')).toHaveCount(0);await expect(p.getByRole('heading',{name:'Sơ đồ nhà hàng',exact:true})).toHaveCount(0);await shot(p,role,p.locator('h1').first());
  r.roles.push({role,list_tables:200,list_areas:200,table_patch:tp.http,area_patch:ap.http,ui:'DENIED',unchanged:true});
 }
 r.cases['QA-LAY-013']={result:'PASSED',policy_source:'Merged PR139 spec008 User Story3; default role grants only, no permission/settings changes'};
 stage('QA_LAY_014_TWO_WAY_ISOLATION');
 for(const [source,target] of [['qa2','qa3'],['qa3','qa2']]){
  const actor=source+'_admin',foreign=own(target),local=own(source),snap={qa2:await snapshot('qa2_admin'),qa3:await snapshot('qa3_admin')};
  const get=await request(actor,'/api/v1/tables/'+foreign.table.id);expect(get.http).toBe(404);
  const tp=await request(actor,'/api/v1/tables/'+foreign.table.id,'PATCH',{pos_x:6,pos_y:6});expect(tp.http).toBe(404);
  const ap=await request(actor,'/api/v1/areas/'+foreign.area.id,'PATCH',{sort_order:997});expect(ap.http).toBe(404);
  const forbidden=[foreign.table.id,foreign.tableBody.code,foreign.area.id,foreign.areaBody.name];for(const response of [get,tp,ap])expect(cleanDenial(response,forbidden)).toBe(true);
  const tables=await allTables(actor),areas=await allAreas(actor);expect(tables.some(t=>t.id===local.table.id)).toBe(true);expect(areas.some(a=>a.id===local.area.id)).toBe(true);for(const v of forbidden){expect(!JSON.stringify(tables).includes(v)).toBe(true);expect(!JSON.stringify(areas).includes(v)).toBe(true);}
  const p=await layoutUi(actor,source);await expect(p.getByRole('tab',{name:foreign.areaBody.name,exact:true})).toHaveCount(0);await expect(p.getByRole('button',{name:`Bàn ${foreign.tableBody.code}, 4 chỗ`,exact:true})).toHaveCount(0);await shot(p,source.toUpperCase(),p.locator('[data-drop="canvas"]'));
  sameSnapshot(await snapshot('qa2_admin'),snap.qa2);sameSnapshot(await snapshot('qa3_admin'),snap.qa3);await empty(local);await empty(foreign);
  r.directions.push({direction:source+'_to_'+target,table_get:get.http,table_patch:tp.http,area_patch:ap.http,denial_no_leak:true,lists_own_only:true,ui_own_only:true,both_unchanged:true});
 }
 r.cases['QA-LAY-014']={result:'PASSED'};r.checks.no_session_order_payment=true;
 expect(r.ui_writes).toEqual([{method:'PATCH',path:'/api/v1/tables/'+f.table.id,http:200}]);r.checks.only_owned_ui_write=true;
 for(const outlet of ['qa2','qa3'])sameSnapshot(withoutOwned(await snapshot(outlet+'_admin')),withoutOwned(before[outlet]));r.checks.other_layouts_unchanged=true;
}catch(e){r.error=safe(e.message);}
finally{
 cleaning=true;stage('OWNED_CLEANUP_BOTH_OUTLETS');
 for(const f of [...fixtures].reverse())try{f.cleanup=await cleanupOwned({...f,api:apiFor(f.actor),list:()=>allTables(f.actor)});save();}catch(e){f.cleanup={error:safe(e.message)};save();}
 r.cleanup_pass=fixtures.length===2&&fixtures.every(f=>f.cleanup?.table_inactive===true&&f.cleanup?.area_inactive===true&&!f.cleanup?.errors?.length);
 try{if(before)for(const outlet of ['qa2','qa3'])sameSnapshot(withoutOwned(await snapshot(outlet+'_admin')),withoutOwned(before[outlet]));}catch(e){r.cleanup_error=safe(e.message);r.cleanup_pass=false;}
 try{r.build_after=(await must(null,'/version')).commit;r.build_stable=r.build_before===expected&&r.build_after===expected;}catch{r.build_stable=false;}
 await browser?.close().catch(()=>{});
 if(!r.error&&!r.cleanup_error&&!r.interrupted&&r.cleanup_pass&&r.build_stable&&Object.keys(r.cases).length===2)r.result='PASSED';save();console.log('[QA-LAYOUT-SECURITY] '+JSON.stringify({run_id:run,result:r.result,roles:r.roles,directions:r.directions,cleanup_pass:r.cleanup_pass,build_stable:r.build_stable,error:r.error}));if(r.result!=='PASSED')process.exitCode=1;
}
