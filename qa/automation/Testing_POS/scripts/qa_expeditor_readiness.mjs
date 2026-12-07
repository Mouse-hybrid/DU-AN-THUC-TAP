import {chromium,expect} from '@playwright/test';
import assert from 'node:assert/strict';
import {mkdirSync,writeFileSync,readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {join} from 'node:path';
import {BASE,APP,LABELS,apiAllowed,uiAllowed,readAllowed,fixture,validateTables,gateErrors,safeFailure} from './check_qa_expeditor.mjs';
const dir=process.argv[2]??'evidence/expeditor-readiness';mkdirSync(dir,{recursive:true});
const r={run_id:'QA_EXPO_RO_'+new Date().toISOString().replace(/\D/g,''),scope:'AUTO-EXPO-READINESS',app_sha:APP,qa_sha:process.env.GITHUB_SHA,ci_run_id:process.env.GITHUB_RUN_ID,ci_attempt:process.env.GITHUB_RUN_ATTEMPT,roles:[],ui_states:[],screenshots:[],blocked_writes:[],errors:[],business_write_count:0,cleanup:'NOT_REQUIRED_NO_FIXTURE',real_lifecycle:'NOT_EXECUTED',ui_fixture_scope:'BROWSER_ONLY_NO_SERVER_WRITES',case_status:'Blocked'};
const pin=process.env.S2_STAGING_PIN,secrets=pin?[pin]:[];let browser,admin,baseline,deadline=false;
const redact=s=>{for(const x of secrets)if(x)s=s.split(x).join('[REDACTED]');return s.replace(/eyJ[A-Za-z0-9_.-]+/g,'[REDACTED]');};
const save=()=>writeFileSync(join(dir,'READINESS.json'),redact(JSON.stringify(r,null,2)));
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const abort=new AbortController(),timer=setTimeout(()=>{deadline=true;abort.abort();void browser?.close().catch(()=>{});},240000);
process.on('SIGTERM',()=>{abort.abort();void browser?.close().catch(()=>{});});
const stage=s=>{r.phase=s;save();console.log('[EXPO-RO] '+s);};
async function request(path,token,{method='GET',body,loginUser,final=false}={}){
 assert.ok(path.startsWith('/')&&!path.startsWith('//'));
 if(method!=='GET')assert.ok(method==='POST'&&path==='/api/v1/auth/login'&&!token&&['qa3_admin','qa3_kitchen','qa3_waiter','qa3_cashier'].includes(loginUser)&&JSON.stringify(body)===JSON.stringify({username:loginUser,password:pin}),'API_WRITE_DENIED');
 const res=await fetch(BASE+path,{method,redirect:'error',signal:final?AbortSignal.timeout(12000):AbortSignal.any([abort.signal,AbortSignal.timeout(12000)]),headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:body?JSON.stringify(body):undefined});
 return {http:res.status,data:await res.json()};
}
async function get(path,token,final=false){const x=await request(path,token,{final});assert.equal(x.http,200,'GET_'+path+'_HTTP_'+x.http);return x.data;}
const sorted=rows=>[...rows].sort((a,b)=>a.id.localeCompare(b.id));
async function snapshot(final=false){
 const token=admin.access_token,ts=sorted(await get('/api/v1/tables',token,final));assert.ok(ts.length<=100,'FOREIGN_TOO_LARGE');
 const business=[];for(const t of ts){const d=await get('/api/v1/tables/'+t.id,token,final);business.push({id:d.id,status:d.status,session:d.current_session?.id??null,orders:sorted(d.orders??[]).map(o=>({id:o.id,status:o.status,items:sorted(o.items??[]).map(i=>({id:i.id,status:i.status,quantity:i.quantity}))}))});}
 const dashboard=await get('/api/v1/dashboard?view=cashier',token,final),fields=['collected_today','refunded_today','net_collected_today','cash_expected','outstanding_total'];assert.ok(dashboard.cashier&&fields.every(k=>Object.hasOwn(dashboard.cashier,k)),'FINANCIAL_FIELDS_MISSING');
 const queue=(await get('/api/v1/kitchen/queue',token,final)).map(q=>Object.fromEntries(['id','order_id','order_item_id','menu_item_id','table_code','station_id','quantity','status','item_status','priority','note','queued_at','started_at','done_at'].filter(k=>Object.hasOwn(q,k)).map(k=>[k,q[k]]))).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)));
 const expo=await get('/api/v1/kitchen/expeditor',token,final);validateTables(expo);
 return{layout:hash({tables:ts,areas:sorted(await get('/api/v1/areas',token,final))}),business:hash(business),financial:hash(Object.fromEntries(fields.map(k=>[k,dashboard.cashier[k]]))),queue:hash(queue),expeditor:hash(expo)};
}
async function contextFor(auth){
 const c=await browser.newContext({viewport:{width:1366,height:900},locale:'vi-VN',timezoneId:'Asia/Ho_Chi_Minh',serviceWorkers:'block'});
 await c.addInitScript(({base,auth})=>{if(location.origin===base)localStorage.setItem('pos_auth',JSON.stringify(auth));},{base:BASE,auth:{accessToken:auth.access_token,expiresAt:Date.now()+auth.expires_in_minutes*60000,staff:auth.staff}});
 await c.route('**/*',async route=>{const q=route.request();if(readAllowed(q.method(),q.url()))return route.continue();if(!['GET','HEAD','OPTIONS'].includes(q.method()))r.blocked_writes.push({method:q.method(),path:new URL(q.url()).pathname});save();return route.abort('blockedbyclient');});
 return c;
}
async function renderRows(page,rows){
 await expect(page.getByRole('heading',{name:'Điều phối món theo bàn',exact:true})).toBeVisible();
 await expect(page.getByTestId('expo-table')).toHaveCount(rows.length);
 if(!rows.length){await expect(page.getByText('Không có món đang làm',{exact:true})).toBeVisible();return;}
 for(const t of rows){const card=page.getByTestId('expo-table').filter({has:page.locator('header strong').filter({hasText:new RegExp('^Bàn '+t.table_code.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'$')})});await expect(card).toHaveCount(1);await expect(card.getByTestId('expo-state')).toHaveText(LABELS[t.state]);await expect(card.locator('.nova-expo-count')).toHaveText(t.ready_count+'/'+t.total+' món xong');await expect(card.locator('li')).toHaveCount(t.items.length);
  for(const [i,item]of t.items.entries()){const line=card.locator('li').nth(i);await expect(line).toContainText(item.quantity+' × '+item.menu_item_name);if(item.note)await expect(line.locator('small')).toHaveText('— '+item.note);await expect(line.locator('.nova-status-badge')).toHaveText({SENT:'Đã gửi bếp',ACCEPTED:'Bếp đã nhận',PREPARING:'Đang chế biến',READY:'Sẵn sàng',REFIRED:'Làm lại'}[item.status]);}
 }
}
async function shot(page,label){const file=label+'.png';await page.screenshot({path:join(dir,file),mask:[page.locator('.nova-user-chip')]});r.screenshots.push({file,sha256:createHash('sha256').update(readFileSync(join(dir,file))).digest('hex')});save();}
try{
 assert.ok(pin,'QA_SECRET_MISSING');stage('PUBLIC_PIN');const v=await get('/version');assert.equal(v.environment,'staging');assert.equal(v.commit,APP);r.build_before=v.commit;r.health=await get('/health');r.ready=await get('/ready');assert.equal(r.health.status,'ok');assert.equal(r.ready.status,'ready');assert.equal(r.ready.database,'connected');assert.equal(r.ready.environment,'staging');
 browser=await chromium.launch();
 for(const [username,role]of [['qa3_admin','SUPERVISOR'],['qa3_kitchen','KITCHEN'],['qa3_waiter','WAITER'],['qa3_cashier','CASHIER']]){
  stage('ROLE_'+role);const authResult=await request('/api/v1/auth/login',null,{method:'POST',body:{username,password:pin},loginUser:username});assert.equal(authResult.http,200,'LOGIN_PREREQUISITE_'+role+'_HTTP_'+authResult.http);const auth=authResult.data;assert.ok(auth.access_token);secrets.push(auth.access_token);assert.equal(auth.staff.username,username);assert.equal(auth.staff.role,role);assert.equal(auth.staff.outlet_id,'bf3373d1-afba-406a-8b5c-edbe5b076a67');
  const me=await get('/api/v1/auth/me',auth.access_token);assert.equal(me.id,auth.staff.id);assert.equal(me.role,role);assert.equal(me.outlet_id,auth.staff.outlet_id);assert.ok(Array.isArray(me.permissions)&&me.permissions.every(x=>typeof x==='string'));
  if(role==='SUPERVISOR'){admin=auth;baseline=await snapshot();r.baseline_before=baseline;}
  const check={role,permissions:me.permissions,verified:false};r.roles.push(check);save();
  const response=await request('/api/v1/kitchen/expeditor',auth.access_token);check.api_http=response.http;check.api_expected=apiAllowed(me.permissions)?200:403;assert.equal(response.http,check.api_expected,'API_PERMISSION_MISMATCH_'+role);if(response.http===200){validateTables(response.data);check.real_table_count=response.data.length;}
  const c=await contextFor(auth);try{const page=await c.newPage();
   let liveResponse;page.on('response',res=>{if(res.url()===BASE+'/api/v1/kitchen/expeditor'&&res.request().method()==='GET')liveResponse=res;});
   await page.goto(BASE+'/kitchen/expeditor',{waitUntil:'domcontentloaded',timeout:25000});
   check.ui_expected=uiAllowed(me.permissions)?'ALLOW':'DENY';
   if(uiAllowed(me.permissions)){
    await expect.poll(()=>!!liveResponse,{timeout:20000}).toBeTruthy();assert.equal(liveResponse.status(),200);const live=await liveResponse.json();validateTables(live);await renderRows(page,live);
    await expect(page.locator('.nova-nav a[aria-current="page"]')).toHaveAttribute('href','/kitchen/expeditor');
    await expect(page.locator('.nova-nav a[href="/kitchen"]')).not.toHaveAttribute('aria-current','page');
    const refreshed=page.waitForResponse(x=>x.url()===BASE+'/api/v1/kitchen/expeditor'&&x.request().method()==='GET');refreshed.catch(()=>{});await page.getByRole('button',{name:'Làm mới màn điều phối',exact:true}).click();const rr=await refreshed;assert.equal(rr.status(),200);await renderRows(page,await rr.json());check.refresh_rest=true;check.ui_observed='ALLOW';check.live_ui_table_count=live.length;
   }else{
    if(role==='KITCHEN'){await expect(page.getByText('Chưa được cấp quyền',{exact:true})).toBeVisible();check.ui_observed='PERMISSION_DENIED';}else{await expect(page).toHaveURL(BASE+'/tables',{timeout:20000});check.ui_observed='REDIRECT_TABLES';}await expect(page.getByRole('heading',{name:'Điều phối món theo bàn',exact:true})).toHaveCount(0);check.ui_api_access_difference=check.api_http===200;
   }
   check.verified=true;
  }finally{await c.close();}
  if(role==='KITCHEN'){
   assert.ok(uiAllowed(me.permissions),'KITCHEN_VIEW_KDS_PREREQUISITE');stage('UI_ONLY_STATES');const mock=await contextFor(auth);try{let state='IN_PROGRESS',served=0;
    await mock.route(BASE+'/api/v1/kitchen/expeditor',async route=>{if(route.request().method()!=='GET'){r.blocked_writes.push({method:route.request().method(),path:'/api/v1/kitchen/expeditor'});return route.abort();}served++;await route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(fixture(state))});});
    const page=await mock.newPage();await page.goto(BASE+'/kitchen/expeditor',{waitUntil:'domcontentloaded'});
    for(const s of Object.keys(LABELS)){state=s;if(s!=='IN_PROGRESS'){const n=served;await page.getByRole('button',{name:'Làm mới màn điều phối',exact:true}).click();await expect.poll(()=>served).toBeGreaterThan(n);}await renderRows(page,fixture(s));await shot(page,'ui_only_'+s.toLowerCase());r.ui_states.push(s);save();}
    r.mock_get_count=served;
   }finally{await mock.close();}
  }
 }
 r.live_read_completed=true;
}catch(e){r.errors.push(safeFailure(deadline?'DEADLINE':r.phase,e));}
finally{
 clearTimeout(timer);await browser?.close().catch(()=>{});stage('BASELINE_AND_BUILD_AFTER');
 if(admin&&baseline)try{r.baseline_after=await snapshot(true);r.baseline_unchanged=JSON.stringify(r.baseline_after)===JSON.stringify(baseline);}catch(e){r.errors.push(safeFailure('FINAL_BASELINE',e));}
 try{r.build_after=(await get('/version',null,true)).commit;r.build_stable=r.build_before===APP&&r.build_after===APP;}catch(e){r.errors.push(safeFailure('FINAL_BUILD',e));}
 const errors=gateErrors(r);r.case_status=errors.length?'Blocked':'PASSED_READINESS_ONLY';r.real_lifecycle='NOT_EXECUTED';r.fullcase_upgrades=0;save();
 const gate={result:r.case_status,evidence_valid:errors.length===0,errors,qa_sha:r.qa_sha,app_sha:APP,ci_run_id:r.ci_run_id,ci_attempt:r.ci_attempt,build_stable:r.build_stable,baseline_unchanged:r.baseline_unchanged,business_write_count:0,cleanup:r.cleanup,fullcase_upgrades:0};writeFileSync(join(dir,'GATE.json'),JSON.stringify(gate,null,2));console.log(JSON.stringify(gate));if(errors.length)process.exitCode=1;
}
