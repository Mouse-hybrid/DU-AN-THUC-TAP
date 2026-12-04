import assert from 'node:assert/strict';
import { mkdirSync,readFileSync,existsSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { writeJsonAtomic } from './pwa_layout_report.mjs';
import { BASE,executionDecision,gateErrors,safeFailure } from './pwa_layout_policy.mjs';
const cfg=JSON.parse(readFileSync(new URL('./pwa_layout_config.json',import.meta.url)));
const dir=process.argv.find(x=>x.startsWith('--output='))?.slice(9)??'evidence/pwa-layout';mkdirSync(dir,{recursive:true});
const consent={executeArg:process.argv.includes('--execute'),consent:process.env.QA_PWA_EXECUTION_CONSENT,attempt:process.env.GITHUB_RUN_ATTEMPT};
const r={run_id:cfg.request_id??'PREPARATION',test_ref:'AUTO-PWA-LAYOUT',qa_sha:process.env.GITHUB_SHA??null,ci_run_id:process.env.GITHUB_RUN_ID??null,ci_attempt:process.env.GITHUB_RUN_ATTEMPT??null,app_sha:cfg.app_sha,result:'PREPARED_NOT_EXECUTED',evidence_valid:false,fullcase_upgrades:0,errors:[],findings:[],screenshots:[]};
const save=()=>writeJsonAtomic(join(dir,'RESULT.json'),r);
const finish=()=>{save();writeJsonAtomic(join(dir,'GATE.json'),{result:r.result,evidence_valid:r.evidence_valid,run_id:r.run_id,qa_sha:r.qa_sha,app_sha:r.app_sha,ci_run_id:r.ci_run_id,ci_attempt:r.ci_attempt,cleanup_pass:r.cleanup_pass??false,baseline_unchanged:r.baseline_unchanged??false,build_stable:r.build_stable??false,fullcase_upgrades:0,errors:r.acceptance_errors??r.errors});};
let decision;try{decision=executionDecision(cfg,consent);}catch(e){r.result='BLOCKED_ACTIVATION';r.errors.push(safeFailure('ACTIVATION',e));finish();process.exitCode=1;}
if(decision?.execute&&existsSync(join(dir,'PRIVATE_RECOVERY.json'))){decision=null;console.error('BLOCKED_EXISTING_LEDGER: use cleanup-only recovery; original reports preserved.');process.exitCode=1;}
if(decision&&!decision.execute){finish();console.log('PREPARED_NOT_EXECUTED: no network, secret or browser access.');}
if(decision?.execute){
 let h,browser,context,page,phase='PREFLIGHT',cleaning=false,preserveOriginal=false;const stop=new AbortController();
 const interrupt=()=>{if(!cleaning){stop.abort();void context?.close().catch(()=>{});}};process.on('SIGTERM',interrupt);process.on('SIGINT',interrupt);const timer=setTimeout(interrupt,300000);
 const stage=p=>{stop.signal.throwIfAborted();phase=p;r.phase=p;save();};
 try{
  assert.match(r.qa_sha??'',/^[a-f0-9]{40}$/);assert.match(r.ci_run_id??'',/^\d+$/);
  const {ownedPwa}=await import('./pwa_layout_owned.mjs');const {chromium,expect}=await import('@playwright/test');
  const {readOnlyTraffic,controlled,cacheOwn,outboxEmpty,uiOwn,selectOwnedArea}=await import('./pwa_layout_browser.mjs');
  h=await ownedPwa(r,dir,cfg,stop.signal,{consent});await h.initialize();
  // Establish a real active worker without creating a fixture first.
  browser=await chromium.launch();context=await browser.newContext({serviceWorkers:'allow',viewport:{width:1366,height:768},locale:'vi-VN',timezoneId:'Asia/Ho_Chi_Minh'});
  await context.addInitScript(({base,a})=>{if(location.origin===base)localStorage.setItem('pos_auth',JSON.stringify(a));},{base:BASE,a:{accessToken:h.auth.access_token,expiresAt:Date.now()+h.auth.expires_in_minutes*60000,staff:h.auth.staff}});
  // One guard for the whole context, including pre-fixture and worker fetches.
  let trafficPhase='preflight';const traffic=await readOnlyTraffic(context,{base:BASE,table:()=>h.table,report:r,phase:()=>trafficPhase});
  page=await context.newPage();page.setDefaultTimeout(12000);await page.goto(BASE+'/admin/layout',{waitUntil:'domcontentloaded'});await controlled(page);r.worker_controlled=true;
  stage('FIXTURE');await h.fixture();trafficPhase='warm';
  stage('WARM_CACHE');await page.reload({waitUntil:'domcontentloaded'});await selectOwnedArea(page,h,expect);await uiOwn(page,h,2,2,expect);
  await expect.poll(()=>cacheOwn(page,h)).toBe(true);r.cache_warm=true;assert.equal(await outboxEmpty(page),true);
  const shot=async name=>{const file=name+'.png';await page.screenshot({path:join(dir,file),mask:[page.locator('.nova-layout-tabs [role="tab"]').filter({hasNotText:h.area.name}),page.locator('.nova-sidebar'),page.locator('.nova-topbar')]});r.screenshots.push({file,sha256:createHash('sha256').update(readFileSync(join(dir,file))).digest('hex')});save();};
  stage('OFFLINE_LOCK');trafficPhase='offline';await context.setOffline(true);await expect(page.locator('.nova-offline-banner')).toContainText('Đang mất mạng');
  const owned=await uiOwn(page,h,2,2,expect);await expect(owned).toBeDisabled();assert.equal(await owned.evaluate(e=>e.matches(':disabled')),true);r.native_own_button_disabled=true;
  await expect(page.locator('fieldset.nova-offline-lock')).toBeDisabled();await expect(page.locator('fieldset.nova-offline-lock legend')).toContainText('Cần có mạng');await shot('pwa_offline_owned');
  stage('OFFLINE_RELOAD');trafficPhase='offline_reload';await page.reload({waitUntil:'domcontentloaded'});await controlled(page);await expect(page.locator('.nova-offline-banner')).toContainText('Đang mất mạng');await expect(page.locator('fieldset.nova-offline-lock')).toBeDisabled();
  // Reload resets selected area to the first room. Do not force a disabled tab.
  await expect(page.getByRole('tab',{name:h.area.name,exact:true})).toBeDisabled();await expect.poll(()=>cacheOwn(page,h)).toBe(true);await traffic.drain();
  assert.ok(r.browser_reads.some(e=>e.phase==='offline_reload'&&e.owner==='page'&&e.from_worker&&e.http===200&&e.id===h.table.id&&e.pos_x===2&&e.pos_y===2),'OFFLINE_BROWSER_CACHE_RESPONSE');
  assert.equal(await outboxEmpty(page),true);r.offline_reload=true;r.admin_locked=true;r.outbox_empty=true;r.offline_reload_ui_scope='Native disabled fieldset/tab; owned 2,2 verified in actual cached GET, not a forced room selection';
  stage('ORIGIN_DISCRIMINATOR');await h.move();assert.equal(await cacheOwn(page,h),true,'BROWSER_CACHE_SHOULD_STILL_BE_OLD');
  stage('RECONNECT');trafficPhase='reconnect';await context.setOffline(false);await page.waitForFunction(()=>navigator.onLine);await page.reload({waitUntil:'domcontentloaded'});r.freshness_trigger='reconnect_then_reload';
  await selectOwnedArea(page,h,expect);await uiOwn(page,h,4,3,expect);await expect.poll(async()=>{await traffic.drain();return traffic.fresh();}).toBe(true);
  r.browser_fresh=true;r.final_ui_matches=true;assert.deepEqual(await h.position(),{id:h.table.id,pos_x:4,pos_y:3});assert.equal(await outboxEmpty(page),true);await shot('pwa_reconnected_fresh');
 }catch(e){if(!h&&e.code==='EEXIST')preserveOriginal=true;else r.errors.push(safeFailure(phase,e));}
 finally{
  cleaning=true;clearTimeout(timer);await context?.close().catch(()=>{});await browser?.close().catch(()=>{});
  if(h)try{await h.cleanup();}catch(e){r.cleanup_pass=false;r.errors.push(safeFailure('CLEANUP',e));}
  const errors=gateErrors(r);r.acceptance_errors=errors;r.evidence_valid=errors.length===0;r.result=r.evidence_valid?'PASSED_BRANCH_ONLY':'BLOCKED';if(!preserveOriginal)finish();console.log(JSON.stringify({result:r.result,evidence_valid:r.evidence_valid,cleanup_pass:r.cleanup_pass,errors}));if(!r.evidence_valid)process.exitCode=1;
 }
}
