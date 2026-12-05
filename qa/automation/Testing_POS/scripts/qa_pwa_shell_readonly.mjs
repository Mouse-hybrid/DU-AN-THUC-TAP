// Public, unauthenticated diagnostic. No fixture, login, API body storage or app changes.
import assert from'node:assert/strict';import{chromium}from'@playwright/test';import{mkdirSync,readFileSync}from'node:fs';import{join}from'node:path';import{createHash}from'node:crypto';import{controlled,readOnlyTraffic}from'./pwa_layout_browser.mjs';import{writeJsonAtomic}from'./pwa_layout_report.mjs';
const BASE='https://staging.novapos.io.vn',APP='b51b1af234e8e65f7180d8f61accc0d4034fa8e2',dir=process.argv[2]??'evidence/pwa-shell-readonly';mkdirSync(dir,{recursive:true});
const r={scope:'PUBLIC_UNAUTHENTICATED_PWA_SHELL_DIAGNOSTIC',qa_sha:process.env.GITHUB_SHA,ci_run_id:process.env.GITHUB_RUN_ID,ci_attempt:process.env.GITHUB_RUN_ATTEMPT,app_sha:APP,authenticated:false,fixture_writes:0,browser_write_attempts:[],browser_reads:[],api_probe:[],worker_error_codes:[],screenshots:[],fullcase_upgrades:0};let browser,context,page,phase='public',collected=false;
const get=async path=>{assert.ok(['/version','/sw.js'].includes(path));const res=await fetch(BASE+path,{method:'GET',redirect:'error',signal:AbortSignal.timeout(15000)});assert.equal(res.status,200);return path==='/version'?res.json():res.text();};
try{
 const before=await get('/version');assert.equal(before.commit,APP);assert.equal(before.environment,'staging');r.build_before=before.commit;
 const sw=await get('/sw.js');r.public_worker_sha256=createHash('sha256').update(sw).digest('hex');r.precache_paths=[...sw.matchAll(/\{url:"([^"]+)",revision:/g)].map(m=>m[1]);r.index_in_generated_precache=r.precache_paths.some(p=>p.replace(/^\//,'')==='index.html');r.js_css_in_generated_precache=r.precache_paths.filter(p=>/\.(js|css)$/.test(p)).length;
 browser=await chromium.launch();context=await browser.newContext({viewport:{width:1366,height:768},serviceWorkers:'allow',locale:'vi-VN'});
 const code=t=>{if(String(t).includes('non-precached-url')&&!r.worker_error_codes.includes('NON_PRECACHED_URL'))r.worker_error_codes.push('NON_PRECACHED_URL');};context.on('console',m=>code(m.text()));context.on('weberror',e=>code(e.error()?.message));
 await readOnlyTraffic(context,{base:BASE,table:null,report:r,phase:()=>phase});context.on('response',res=>{const q=res.request();if(q.url()===BASE+'/api/v1/menu')r.api_probe.push({http:res.status(),owner:q.serviceWorker()?'worker':'page',from_worker:res.fromServiceWorker()});});
 page=await context.newPage();page.on('pageerror',e=>code(e.message));await page.goto(BASE+'/login',{waitUntil:'networkidle',timeout:30000});await controlled(page);r.worker_controlled=await page.evaluate(()=>navigator.serviceWorker.controller?.state==='activated');r.controller_path=await page.evaluate(()=>new URL(navigator.serviceWorker.controller.scriptURL).pathname);
 await page.evaluate(()=>fetch('/api/v1/menu').then(r=>r.status));r.online_login_rendered=await page.locator('input').count()>0;
 r.cache_shell=await page.evaluate(async()=>{const result=[];for(const name of await caches.keys()){const c=await caches.open(name),keys=await c.keys();result.push({kind:name.startsWith('workbox-precache')?'workbox-precache':name==='nova-api'?'nova-api':'other',index_cached:keys.some(q=>new URL(q.url).pathname==='/index.html'),script_style_cached:keys.filter(q=>/\.(js|css)$/.test(new URL(q.url).pathname)).length});}return result;});
 const shot=async file=>{await page.screenshot({path:join(dir,file)});r.screenshots.push({file,sha256:createHash('sha256').update(readFileSync(join(dir,file))).digest('hex')});};await shot('pwa_shell_online.png');
 phase='offline';await context.setOffline(true);try{await page.reload({waitUntil:'domcontentloaded',timeout:15000});r.offline_navigation='completed';}catch(e){r.offline_navigation=String(e.message).includes('ERR_INTERNET_DISCONNECTED')?'ERR_INTERNET_DISCONNECTED':'FAILED_OTHER';}
 r.offline_login_rendered=await page.locator('input').count()>0;await shot('pwa_shell_offline.png');collected=true;
}catch(e){r.collection_error=['AssertionError','TimeoutError'].includes(e.name)?e.name:'Error';}
finally{
 await context?.close().catch(()=>{});await browser?.close().catch(()=>{});try{r.build_after=(await get('/version')).commit;r.build_stable=r.build_before===APP&&r.build_after===APP;}catch{r.build_stable=false;}
 r.diagnostic_collected=collected&&r.build_stable&&r.browser_write_attempts.length===0;
 r.pwa_shell_ready=collected&&r.offline_navigation==='completed'&&r.offline_login_rendered;
 r.result=r.diagnostic_collected?'DIAGNOSTIC_COLLECTED':'BLOCKED_DIAGNOSTIC';r.production_case_status_change=false;writeJsonAtomic(join(dir,'SHELL.json'),r);console.log(JSON.stringify(r));if(!r.diagnostic_collected)process.exitCode=1;
}
