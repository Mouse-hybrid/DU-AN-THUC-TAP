import {chromium,expect} from '@playwright/test';
import assert from 'node:assert/strict';
import {mkdirSync,writeFileSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {BASE,APP} from './qa_evening_owned.mjs';
import {zeroDashboard,sentinelDashboard,assertKpis,readOnlyBrowser,observeBrowserSockets} from './dashboard_qa_contract.mjs';
const dir=process.argv[2]??'evidence/dashboard017';mkdirSync(dir,{recursive:true});
const r={run_id:'QA_DASH017_'+new Date().toISOString().replace(/\D/g,''),qa_sha:process.env.GITHUB_SHA,ci_run_id:process.env.GITHUB_RUN_ID,ci_attempt:process.env.GITHUB_RUN_ATTEMPT,case_ref:'QA-DASH-017',case_status:'Blocked',result:'BLOCKED',roles:[],screenshots:[],blocked_writes:[],fixture_writes:0,business_writes:0,scope:'Browser-injected slow/empty/500; real offline socket disconnect and unmocked REST resynchronization; no server fault injection'};
const pin=process.env.S2_STAGING_PIN,secrets=[pin];if(!pin)throw Error('PRIVATE_CREDENTIAL_MISSING');let browser,context,baseline,adminToken;
const digest=x=>createHash('sha256').update(Buffer.isBuffer(x)||typeof x==='string'?x:JSON.stringify(x)).digest('hex');
const redact=s=>{for(const x of secrets)if(x)s=s.split(x).join('<REDACTED>');return s.replace(/eyJ[A-Za-z0-9_.-]+/g,'<REDACTED>');};
const save=()=>writeFileSync(join(dir,'FAULT017.json'),redact(JSON.stringify(r,null,2)));
async function raw(path,token,body){assert.ok(body===undefined||path==='/api/v1/auth/login','API_WRITE_DENIED');const q=await fetch(BASE+path,{method:body===undefined?'GET':'POST',redirect:'error',signal:AbortSignal.timeout(15000),headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:body===undefined?undefined:JSON.stringify(body)});assert.equal(q.status,200,'ACCESS_ENVIRONMENT_HTTP_'+q.status+'_'+path);return q.json();}
async function snapshot(){return digest((await raw('/api/v1/tables',adminToken)).map(t=>({id:t.id,status:t.status,code:t.code,area_id:t.area_id,pos_x:t.pos_x,pos_y:t.pos_y,ordered_items:t.ordered_items,ready_items:t.ready_items,current_session_id:t.current_session_id})).sort((a,b)=>a.id.localeCompare(b.id)));}
async function screenshot(p,name){const file=name+'.png';await p.screenshot({path:join(dir,file),fullPage:true});r.screenshots.push({file,sha256:digest(readFileSync(join(dir,file)))});save();}
try{
 const v=await raw('/version');assert.equal(v.commit,APP,'PIN_MISMATCH');assert.equal(v.environment,'staging');r.build_before=v.commit;r.health=await raw('/health');r.ready=await raw('/ready');
 const admin=await raw('/api/v1/auth/login',null,{username:'qa3_admin',password:pin});assert.equal(admin.staff.role,'SUPERVISOR');assert.equal(admin.staff.outlet_id,'bf3373d1-afba-406a-8b5c-edbe5b076a67');adminToken=admin.access_token;secrets.push(adminToken);baseline=await snapshot();
 browser=await chromium.launch({headless:true});
 for(const [role,username,view] of [['WAITER','qa3_waiter','waiter'],['KITCHEN','qa3_kitchen','kitchen'],['CASHIER','qa3_cashier','cashier']]){
  const auth=await raw('/api/v1/auth/login',null,{username,password:pin});assert.equal(auth.staff.role,role);assert.equal(auth.staff.outlet_id,'bf3373d1-afba-406a-8b5c-edbe5b076a67');secrets.push(auth.access_token);const dto=await raw('/api/v1/dashboard?view='+view,auth.access_token);assert.equal(dto.view,view);
  const entry={role,view,checks:[],requests:[],result:'Blocked'};r.roles.push(entry);let mode='hold',release,lastRealDto,actualCount=0,heldResolve;const held=new Promise(resolve=>heldResolve=resolve);let phase='slow';
  context=await browser.newContext({viewport:{width:1366,height:900},locale:'vi-VN',timezoneId:'Asia/Ho_Chi_Minh',serviceWorkers:'block'});
  await context.addInitScript(observeBrowserSockets,{base:BASE,stored:{accessToken:auth.access_token,expiresAt:Date.now()+auth.expires_in_minutes*60000,staff:auth.staff}});
  await context.route('**/*',async route=>{
   const req=route.request(),u=new URL(req.url());if(!readOnlyBrowser(req.method())){r.blocked_writes.push({role,method:req.method(),path:u.pathname});save();return route.abort('blockedbyclient');}
   if(u.origin!==BASE||u.pathname!=='/api/v1/dashboard')return route.continue();
   try{
    entry.requests.push({phase,mode,view:u.searchParams.get('view'),at:new Date().toISOString()});assert.equal(u.searchParams.get('view'),view,'UNEXPECTED_ROLE_VIEW');
    if(mode==='hold'){await new Promise(resolve=>{release=resolve;heldResolve();});}
    if(mode==='500')return route.fulfill({status:500,json:{detail:'QA_BROWSER_ONLY_500'}});
    if(mode==='empty')return route.fulfill({status:200,json:zeroDashboard(dto)});
    if(mode==='sentinel')return route.fulfill({status:200,json:sentinelDashboard(dto)});
    const response=await route.fetch({maxRetries:0,maxRedirects:0,timeout:15000});assert.equal(response.status(),200,'UNMOCKED_REST_HTTP');lastRealDto=await response.json();assert.equal(lastRealDto.view,view);actualCount++;return route.fulfill({response});
   }catch(e){entry.route_error=redact(e.message).slice(0,800);return route.abort('failed').catch(()=>{});}finally{save();}
  });
  const page=await context.newPage();page.setDefaultTimeout(12000);
  const refresh=async(name,status=200)=>{const response=page.waitForResponse(x=>new URL(x.url()).pathname==='/api/v1/dashboard'&&x.request().method()==='GET'&&x.status()===status);response.catch(()=>{});await page.getByRole('button',{name,exact:true}).click();await response;};
  try{
   console.log('[DASH017] '+role+' slow/loading');await page.goto(BASE+'/dashboard',{waitUntil:'domcontentloaded'});await held;await expect(page.getByRole('heading',{name:'Đang tải tổng quan',exact:true})).toBeVisible();await expect(page.locator('.nova-dash-kpis .nova-stat-card')).toHaveCount(0);await screenshot(page,view+'_slow');mode='pass';release();await expect.poll(()=>actualCount).toBeGreaterThan(0);await assertKpis(expect,page,view,lastRealDto);entry.checks.push({phase:'slow',passed:true,injected:true,loading_without_fake_zero:true});
   phase='empty';mode='empty';await refresh('Làm mới tổng quan');await assertKpis(expect,page,view,zeroDashboard(dto));await expect(page.getByText('Chưa có hoạt động',{exact:true})).toBeVisible();await screenshot(page,view+'_empty');entry.checks.push({phase,passed:true,injected:true});
   phase='initial_500';mode='500';await page.reload({waitUntil:'domcontentloaded'});await expect(page.getByRole('heading',{name:'Không thể tải tổng quan',exact:true})).toBeVisible();await expect(page.locator('.nova-dash-kpis .nova-stat-card')).toHaveCount(0);await screenshot(page,view+'_initial500');mode='pass';const retryCount=actualCount;await page.getByRole('button',{name:'Thử lại',exact:true}).click();await expect.poll(()=>actualCount).toBeGreaterThan(retryCount);await assertKpis(expect,page,view,lastRealDto);entry.checks.push({phase,passed:true,injected:true,retry_real_rest:true});
   phase='cached_500';mode='sentinel';await refresh('Làm mới tổng quan');await assertKpis(expect,page,view,sentinelDashboard(dto));mode='500';await refresh('Làm mới tổng quan',500);await expect(page.getByRole('alert').getByText('Dữ liệu có thể đã cũ',{exact:true})).toBeVisible();await assertKpis(expect,page,view,sentinelDashboard(dto));await screenshot(page,view+'_cached500');entry.checks.push({phase,passed:true,injected:true,nonzero_cached_values_preserved:true});
   phase='offline';mode='pass';await expect.poll(()=>page.evaluate(()=>window.__qaWsStats.opened)).toBeGreaterThan(0);const beforeWs=await page.evaluate(()=>window.__qaWsStats.opened),beforeGet=actualCount;
   await context.setOffline(true);await page.evaluate(()=>window.__qaSockets.forEach(s=>{if(s.readyState===WebSocket.OPEN)s.close(4000,'QA browser disconnect');}));await expect.poll(()=>page.evaluate(()=>navigator.onLine)).toBe(false);await expect(page.getByText('Mất kết nối realtime, tự tải lại mỗi 30 giây',{exact:true})).toBeVisible();await page.getByRole('button',{name:'Tải lại tổng quan',exact:true}).click();await expect(page.getByRole('alert').getByText('Dữ liệu có thể đã cũ',{exact:true})).toBeVisible();await assertKpis(expect,page,view,sentinelDashboard(dto));assert.equal(actualCount,beforeGet,'OFFLINE_SERVER_READ_UNEXPECTED');await screenshot(page,view+'_offline');entry.checks.push({phase,passed:true,network_offline:true,real_socket_closed:true,nonzero_cached_values_preserved:true});
   phase='reconnect';await context.setOffline(false);await expect.poll(()=>page.evaluate(()=>window.__qaWsStats.opened),{timeout:20000}).toBeGreaterThan(beforeWs);await expect.poll(()=>actualCount,{timeout:12000}).toBeGreaterThan(beforeGet);await assertKpis(expect,page,view,lastRealDto);await expect(page.getByRole('alert').getByText('Dữ liệu có thể đã cũ',{exact:true})).toHaveCount(0);await expect(page.getByText('Mất kết nối realtime, tự tải lại mỗi 30 giây',{exact:true})).toHaveCount(0);entry.checks.push({phase,passed:true,real_server_websocket:true,unmocked_rest_resync:true,kpi_not_duplicated:true,socket_stats:await page.evaluate(()=>window.__qaWsStats)});await screenshot(page,view+'_recovered');entry.result='Passed';
  }catch(e){entry.error=redact(e.message).slice(0,2500);entry.error_phase=phase;entry.result=entry.route_error?'Blocked':'Failed';console.log('[DASH017] '+role+' '+entry.result+' '+phase);}
  finally{release?.();await context.setOffline(false).catch(()=>{});await context.close().catch(()=>{});context=null;save();}
 }
 r.case_status=r.roles.some(x=>x.result==='Blocked')?'Blocked':r.roles.every(x=>x.result==='Passed')?'Passed':'Failed';r.execution_complete=r.roles.length===3&&r.case_status!=='Blocked';
}catch(e){r.error=redact(e.message).slice(0,2500);}
finally{
 await context?.close().catch(()=>{});await browser?.close().catch(()=>{});
 try{r.baseline_unchanged=!!baseline&&await snapshot()===baseline;r.build_after=(await raw('/version')).commit;r.build_stable=r.build_before===APP&&r.build_after===APP;}catch(e){r.final_error=redact(e.message).slice(0,900);}
 r.cleanup_pass=r.baseline_unchanged&&r.fixture_writes===0&&r.business_writes===0;r.evidence_valid=!!r.execution_complete&&r.cleanup_pass&&r.build_stable&&r.blocked_writes.length===0;
 if(!r.evidence_valid)r.case_status='Blocked';r.result=r.evidence_valid?'EXECUTED_CASE_'+r.case_status.toUpperCase():'BLOCKED';save();
 const gate={run_id:r.run_id,case_ref:r.case_ref,case_status:r.case_status,evidence_valid:r.evidence_valid,cleanup_pass:r.cleanup_pass,build_stable:r.build_stable,qa_sha:r.qa_sha,ci_run_id:r.ci_run_id,ci_attempt:r.ci_attempt,app_sha:APP,role_results:r.roles.map(x=>({role:x.role,result:x.result,checks:x.checks.length,error_phase:x.error_phase,error:x.error})),error:r.error};writeFileSync(join(dir,'GATE.json'),JSON.stringify(gate,null,2));console.log('[DASH017] '+JSON.stringify(gate));
}
if(r.case_status!=='Passed')process.exitCode=1;
