import {chromium,expect} from '@playwright/test';
import assert from 'node:assert/strict';
import {mkdirSync,writeFileSync,readFileSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {createHash} from 'node:crypto';
const base='https://staging.novapos.io.vn',app='b290f803f63a6251cbf7904e74adfff04b9c08f8',pin=process.env.S2_STAGING_PIN;
if(!pin)throw Error('PRIVATE_QA_CREDENTIAL_MISSING_NO_REQUEST');
const file=process.argv[2]??'evidence/evening/DASHBOARD_READINESS.json',dir=dirname(file);mkdirSync(dir,{recursive:true});
const r={phase:4,pass:'first',run_id:'QA_DASH_READY_'+new Date().toISOString().replace(/\D/g,''),qa_sha:process.env.GITHUB_SHA,ci_run_id:process.env.GITHUB_RUN_ID,ci_attempt:process.env.GITHUB_RUN_ATTEMPT,result:'BLOCKED',scope:'Authenticated read-only API/UI readiness; not full dashboard business acceptance',roles:[],matrix:[],ui:[],blocked_writes:[],screenshots:[],fixture_writes:0,business_writes:0};
const VIEWS=['waiter','kitchen','cashier'],LABEL={waiter:'Phục vụ',kitchen:'Bếp',cashier:'Thu ngân'},PERM={waiter:'SERVE_FOOD',kitchen:'VIEW_KDS',cashier:'PROCESS_PAYMENT'};
const actors=[['qa3_admin','SUPERVISOR'],['qa3_waiter','WAITER'],['qa3_kitchen','KITCHEN'],['qa3_cashier','CASHIER']];
const secrets=[pin];let browser,baseline,adminToken;
function redact(s){for(const v of secrets)if(v)s=s.split(v).join('<REDACTED>');return s.replace(/eyJ[A-Za-z0-9_.-]+/g,'<REDACTED>');}
const save=()=>writeFileSync(file,redact(JSON.stringify(r,null,2)));
async function request(path,token,body){
 assert.ok(body===undefined||path==='/api/v1/auth/login','WRITE_DENIED');
 const res=await fetch(base+path,{method:body===undefined?'GET':'POST',redirect:'error',signal:AbortSignal.timeout(15000),headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:body===undefined?undefined:JSON.stringify(body)});
 return {http:res.status,data:await res.json()};
}
async function get(path,token){const x=await request(path,token);assert.equal(x.http,200,'GET_HTTP_'+x.http+'_'+path);return x.data;}
const digest=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
async function snapshot(token){return digest((await get('/api/v1/tables',token)).map(t=>({id:t.id,code:t.code,status:t.status,area_id:t.area_id,pos_x:t.pos_x,pos_y:t.pos_y,current_session_id:t.current_session_id,ordered_items:t.ordered_items})).sort((a,b)=>a.id.localeCompare(b.id)));}
function noPII(value){
 if(!value||typeof value!=='object')return;
 for(const [k,v] of Object.entries(value)){assert.ok(!['customer_name','customer_phone','member_phone','phone','refund_reason','password','access_token'].includes(k),'DASHBOARD_PII_FIELD_'+k);noPII(v);}
}
try{
 const v=await get('/version');assert.equal(v.environment,'staging');assert.equal(v.commit,app,'PIN_MISMATCH');r.build_before=v.commit;r.health=await get('/health');r.ready=await get('/ready');
 const anonymous=await request('/api/v1/dashboard?view=waiter');assert.equal(anonymous.http,401);r.anonymous_http=anonymous.http;
 browser=await chromium.launch({headless:true});
 for(const [username,role] of actors){
  const login=await request('/api/v1/auth/login',null,{username,password:pin});assert.equal(login.http,200,'AUTH_PREREQUISITE_'+role);const auth=login.data;assert.equal(auth.staff?.role,role);assert.equal(auth.staff?.outlet_id,'bf3373d1-afba-406a-8b5c-edbe5b076a67');assert.ok(auth.access_token);secrets.push(auth.access_token);
  if(role==='SUPERVISOR'){adminToken=auth.access_token;baseline=await snapshot(adminToken);}
  const me=await get('/api/v1/auth/me',auth.access_token);assert.ok(Array.isArray(me.permissions),'PERMISSIONS_MISSING');const allowed=VIEWS.filter(view=>me.permissions.includes(PERM[view]));assert.ok(allowed.length>0,'DASHBOARD_ROLE_NOT_CONFIGURED');r.roles.push({role,allowed_views:allowed,outlet_verified:true});
  for(const view of VIEWS){const x=await request('/api/v1/dashboard?view='+view,auth.access_token),expected=allowed.includes(view)?200:403;assert.equal(x.http,expected,'DASHBOARD_PERMISSION_MISMATCH_'+role+'_'+view);if(x.http===200){assert.equal(x.data.view,view);assert.ok(x.data[view]);for(const other of VIEWS.filter(v=>v!==view))assert.equal(x.data[other],null);assert.ok(Number.isFinite(Date.parse(x.data.generated_at)));assert.ok(Number.isFinite(Date.parse(x.data.day_start)));noPII(x.data);}r.matrix.push({role,view,http:x.http,expected});}
  const context=await browser.newContext({viewport:{width:1440,height:900},serviceWorkers:'block'});
  try{
   const stored={accessToken:auth.access_token,expiresAt:Date.now()+auth.expires_in_minutes*60000,staff:auth.staff};await context.addInitScript(({base,stored})=>{if(location.origin===base)localStorage.setItem('pos_auth',JSON.stringify(stored));},{base,stored});
   await context.route('**/*',route=>{const q=route.request();if(['GET','HEAD','OPTIONS'].includes(q.method()))return route.continue();r.blocked_writes.push({role,path:new URL(q.url()).pathname,method:q.method()});save();return route.abort('blockedbyclient');});
   const page=await context.newPage();page.setDefaultTimeout(15000);await page.goto(base+'/dashboard',{waitUntil:'domcontentloaded'});await expect(page.getByRole('heading',{name:LABEL[allowed[0]],exact:true,level:1})).toBeVisible();
   const tabs=page.getByRole('tablist',{name:'Chọn view',exact:true});
   if(allowed.length===1)await expect(tabs).toHaveCount(0);else await expect(tabs.getByRole('tab')).toHaveCount(allowed.length);
   for(const view of allowed){
    if(allowed.length>1)await tabs.getByRole('tab',{name:LABEL[view],exact:true}).click();
    await expect(page.getByRole('heading',{name:LABEL[view],exact:true,level:1})).toBeVisible();const kpis=page.getByRole('region',{name:'Tổng quan '+LABEL[view],exact:true});await expect(kpis.locator('.nova-stat-card')).toHaveCount(view==='cashier'?4:5);
    const values=await kpis.locator('.nova-stat-card strong').allTextContents();assert.ok(values.every(x=>x.trim().length>0),'EMPTY_KPI_DISPLAY');
    const data=await get('/api/v1/dashboard?view='+view,auth.access_token);noPII(data);
    if(view==='kitchen'){const q=await get('/api/v1/kitchen/queue',auth.access_token);const queued=q.filter(t=>t.status==='QUEUED').length,inProgress=q.filter(t=>t.status==='IN_PROGRESS').length;assert.equal(data.kitchen.queued.tickets,queued,'KITCHEN_QUEUE_COUNT_DRIFT');assert.equal(data.kitchen.in_progress.tickets,inProgress,'KITCHEN_PROGRESS_COUNT_DRIFT');}
    const screenshot=role+'_'+view+'.png';await page.locator('main.nova-content').screenshot({path:join(dir,screenshot)});r.screenshots.push({file:screenshot,sha256:createHash('sha256').update(readFileSync(join(dir,screenshot))).digest('hex')});r.ui.push({role,view,heading:true,kpi_count:values.length,kpi_values:values,forbidden_view_tabs_absent:true});save();
   }
  }finally{await context.close();}
 }
 assert.equal(r.matrix.length,12);assert.equal(r.ui.length,6);assert.equal(r.blocked_writes.length,0);assert.equal(await snapshot(adminToken),baseline,'READ_ONLY_BASELINE_CHANGED');r.baseline_unchanged=true;r.result='READ_ONLY_READINESS_PASSED';
}catch(e){r.error=redact(e.message).slice(0,2500);}
finally{await browser?.close().catch(()=>{});try{r.build_after=(await get('/version')).commit;r.build_stable=r.build_before===app&&r.build_after===app;}catch{}if(!r.build_stable)r.result='BLOCKED';save();console.log('[DASH-READINESS] '+JSON.stringify({run_id:r.run_id,result:r.result,roles:r.roles,matrix:r.matrix,ui_count:r.ui.length,blocked_writes:r.blocked_writes,baseline_unchanged:r.baseline_unchanged,build_stable:r.build_stable,error:r.error}));}
if(r.result!=='READ_ONLY_READINESS_PASSED')process.exitCode=1;
