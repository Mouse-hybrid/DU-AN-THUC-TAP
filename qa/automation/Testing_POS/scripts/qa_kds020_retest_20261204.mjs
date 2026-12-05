import {chromium,expect} from '@playwright/test';
import assert from 'node:assert/strict';
import {mkdirSync,writeFileSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {ownedHarness,BASE,APP} from './qa_kds020_retest_owned.mjs';
import {readableTicketFields} from './check_kds020_retest.mjs';
import {extractTicketGeometry} from './extract_evening_geometry.mjs';
import {allowUi020,geometryFindings} from './check_evening_ui.mjs';
const dir=process.argv[2]??'evidence/evening-ui';mkdirSync(dir,{recursive:true});
const r={run_id:'QA_KDS_RETEST020_'+new Date().toISOString().replace(/\D/g,''),qa_sha:process.env.GITHUB_SHA,ci_run_id:process.env.GITHUB_RUN_ID,ci_attempt:process.env.GITHUB_RUN_ATTEMPT,result:'BLOCKED',case_ref:'QA-KDS-020',case_status:'Blocked',ordered_phases:[2],viewports:[],findings:[],dashboard_final:[],actions:[],no_clock_mock:true,reran_morning_five:false};
const cancel=new AbortController();let cleaning=false;const stop=reason=>{if(cleaning)return;r.cancel_reason=reason;cancel.abort(Error(reason));void context?.close().catch(()=>{});};process.on('SIGTERM',()=>stop('SIGTERM'));process.on('SIGINT',()=>stop('SIGINT'));const deadline=setTimeout(()=>stop('COOPERATIVE_DEADLINE_480S'),480000);
let h,browser,context,page,baselineDash,fixtures=[],phase='INIT',expectedUi,uiFired=false,scanComplete=false,finalComplete=false;
const labels={waiter:'Phục vụ',kitchen:'Bếp',cashier:'Thu ngân'},priorityLabels={RUSH:'Gấp',VIP:'VIP',ALLERGY:'Dị ứng'};
const stage=s=>{if(!cleaning)cancel.signal.throwIfAborted();phase=s;r.stage=s;h?.save();console.log('[EVENING-QA] '+s);};
const save=()=>h?h.save():writeFileSync(join(dir,'EVENING.json'),JSON.stringify(r,null,2));
const contextOptions={viewport:{width:1440,height:900},serviceWorkers:'block',timezoneId:'Asia/Ho_Chi_Minh',locale:'vi-VN'};
function stored(auth){return {accessToken:auth.access_token,expiresAt:Date.now()+auth.expires_in_minutes*60000,staff:auth.staff};}
async function shot(name,viewport=false){
 const path=join(dir,name+'.png');
 // Mask only foreign-ticket cards, without changing layout or network responses.
 const excluded=fixtures.map(f=>`:not(:has(a[href="/kitchen/orders/${f.order_id}/items/${f.item_id}"]))`).join('');
 const masks=fixtures.length?[page.locator('article.nova-kds-ticket'+excluded)]:[];
 if(viewport)await page.screenshot({path,fullPage:false,mask:masks});else await page.locator('main.nova-content').screenshot({path,mask:masks});
 r.screenshots.push({file:name+'.png',sha256:createHash('sha256').update(readFileSync(path)).digest('hex')});save();
}
const card=f=>page.locator('article.nova-kds-ticket').filter({has:page.locator(`a[href="/kitchen/orders/${f.order_id}/items/${f.item_id}"]`)});
const action=f=>card(f).getByRole('button',{name:'Bắt đầu nấu '+f.menu.name+' bàn '+f.table.code,exact:true});
async function dataForOwn(){const q=await h.queue();for(const f of fixtures){const list=q.filter(x=>x.order_id===f.order_id&&x.order_item_id===f.item_id);assert.equal(list.length,1,'OWNED_QUEUE_IDENTITY');assert.equal(list[0].table_code,f.table.code);assert.equal(list[0].priority,f.priority);assert.equal(list[0].note,f.note);assert.equal(list[0].prep_minutes,f.menu.prep_minutes);assert.ok(Number.isFinite(Date.parse(list[0].eta_at)),'ETA_NOT_PRESENT');}return q;}
async function geometry(f){
 return card(f).evaluate(extractTicketGeometry);
}
async function dashboardSnapshot(){const out={};for(const view of ['waiter','kitchen','cashier'])out[view]=(await h.api('/api/v1/dashboard?view='+view))[view];return out;}
async function finalDashboard(tag,afterCleanup=false){const d=await dashboardSnapshot(),q=await h.queue();assert.equal(q.some(x=>fixtures.some(f=>f.item_id===x.order_item_id)),false);assert.equal(d.waiter.tables_serving,baselineDash.waiter.tables_serving);for(const field of ['collected_today','refunded_today','net_collected_today','cash_expected'])assert.equal(d.cashier[field],baselineDash.cashier[field]);r.dashboard_final.push({tag,owned_queue_empty:true,serving_restored:true,financial_counters_unchanged:true});}
async function activate(f,kind){
 await action(f).scrollIntoViewIfNeeded();let trial=true;try{await action(f).click({trial:true,timeout:4000});}catch{trial=false;}
 if(kind==='mouse'&&!trial){r.actions.push({kind,item_id:f.item_id,result:'BLOCKED_BY_LAYOUT'});return;}
 expectedUi='/api/v1/orders/'+f.order_id+'/items/'+f.item_id+'/start-cooking';uiFired=false;
 const before=await h.api('/api/v1/orders/'+f.order_id);const response=page.waitForResponse(x=>x.url()===BASE+expectedUi&&x.request().method()==='POST');response.catch(()=>{});
 try{
  if(kind==='mouse')await action(f).click();
  else{await action(f).focus();await page.keyboard.press('Tab');await page.keyboard.press('Shift+Tab');await expect(action(f)).toBeFocused();r.keyboard_focus_visible=await action(f).evaluate(el=>el.matches(':focus-visible'));if(!r.keyboard_focus_visible)r.findings.push({field:'action',kind:'KEYBOARD_FOCUS_NOT_VISIBLE',critical:true,item_id:f.item_id});await page.keyboard.press('Enter');}
  assert.equal((await response).status(),200);await expect.poll(async()=>{const o=await h.api('/api/v1/orders/'+f.order_id);return o.items.find(i=>i.id===f.item_id).status;}).toBe('PREPARING');
  const after=await h.api('/api/v1/orders/'+f.order_id);for(const i of before.items.filter(i=>i.id!==f.item_id))assert.equal(after.items.find(j=>j.id===i.id).status,i.status,'WRONG_ITEM_CHANGED');r.actions.push({kind,item_id:f.item_id,http:200,result:'PASSED',other_items_unchanged:true});
 }finally{expectedUi=null;save();}
}
try{
 h=await ownedHarness(r,dir,{signal:cancel.signal});stage('OWNED_KDS_FIXTURE');baselineDash=await dashboardSnapshot();assert.equal((await h.queue()).length,0,'QA3_ACTIVE_QUEUE_PREREQUISITE');
 const menu=await h.api('/api/v1/menu'),categories=await h.api('/api/v1/menu/categories?active_only=true'),stations=await h.api('/api/v1/kitchen/stations');const active=new Set(categories.map(x=>x.id)),activeStations=new Set(stations.filter(x=>x.is_active).map(x=>x.id));
 const chosen=menu.filter(m=>m.is_available&&!m.has_modifiers&&active.has(m.category_id)&&activeStations.has(m.station_id)).sort((a,b)=>b.name.length-a.name.length).slice(0,3);assert.equal(chosen.length,3,'MENU_FIXTURE_MISSING');for(const m of chosen)h.ids.menu.add(m.id);
 await h.createArea();const suffix=randomUUID().replaceAll('-','').slice(0,5);
 const first=await h.createTable({code:'QA-UI-'+suffix+'-A',area_id:h.ids.area,seats:4,shape:'RECT',rotated:false,pos_x:2,pos_y:2});const second=await h.createTable({code:'QV'+suffix+'B',area_id:h.ids.area,seats:4,shape:'RECT',rotated:false,pos_x:6,pos_y:2});
 const notes=[('QA ưu tiên gấp, kiểm tra tên món dài và vùng nút thao tác. ').repeat(3),('QA khách VIP, kiểm tra ETA và mã bàn hiển thị đầy đủ. ').repeat(3),('Dị ứng đậu phộng và hải sản. KHÔNG dùng chung dụng cụ; báo nhân viên trước khi phục vụ. ').repeat(4)];assert.ok(notes.every(n=>n.length<=500));
 for(const [t,indices] of [[first,[0,1]],[second,[2]]]){
  const s=await h.open(t),order=await h.api('/api/v1/orders','POST',{table_session_id:s.id});const added=await h.api('/api/v1/orders/'+order.id+'/items','POST',{items:indices.map(i=>({menu_item_id:chosen[i].id,quantity:1,note:notes[i],priority:['RUSH','VIP','ALLERGY'][i]}))});
  for(const index of indices){const item=added.items.find(x=>x.menu_item_id===chosen[index].id);assert.ok(item);fixtures.push({table:t,order_id:order.id,item_id:item.id,menu:chosen[index],priority:['RUSH','VIP','ALLERGY'][index],note:notes[index]});}
  await h.api('/api/v1/orders/'+order.id+'/send-to-kitchen','POST');
 }
 r.fixtures=fixtures.map(f=>({table_id:f.table.id,table_code:f.table.code,order_id:f.order_id,item_id:f.item_id,menu_id:f.menu.id,menu_name:f.menu.name,priority:f.priority,note:f.note}));r.initial_own_queue=(await dataForOwn()).filter(x=>fixtures.some(f=>f.item_id===x.order_item_id));save();
 browser=await chromium.launch({headless:true});const kitchen=await h.login('KITCHEN');context=await browser.newContext(contextOptions);await context.addInitScript(({base,auth})=>{if(location.origin===base)localStorage.setItem('pos_auth',JSON.stringify(auth));},{base:BASE,auth:stored(kitchen)});
 await context.route('**/*',async route=>{const req=route.request();if(['GET','HEAD','OPTIONS'].includes(req.method()))return route.continue();let b;try{b=req.postDataJSON();}catch{}const url=new URL(req.url());if(!expectedUi||uiFired||url.origin!==BASE||url.pathname!==expectedUi||url.search||req.method()!=='POST'||!allowUi020(url.pathname,req.method(),b,h.ids)){r.blocked_writes.push({phase,path:url.pathname,method:req.method()});save();return route.abort('blockedbyclient');}uiFired=true;r.writes.push({source:'UI',method:req.method(),path:url.pathname,phase});save();try{const response=await route.fetch({maxRetries:0,maxRedirects:0,timeout:15000});return route.fulfill({response});}catch{r.route_error='OWNED_UI_RESPONSE_FAILED';save();return route.abort('failed').catch(()=>{});}});
 page=await context.newPage();page.setDefaultTimeout(15000);
 for(const [width,height] of [[375,812],[768,1024],[1366,768],[1280,720],[1440,900],[1920,1080]]){
  stage('KDS_VIEWPORT_'+width+'x'+height);await page.setViewportSize({width,height});await page.goto(BASE+'/kitchen',{waitUntil:'domcontentloaded'});await expect(page.getByRole('tab',{name:'Món mới',exact:true})).toBeVisible();await page.getByLabel('Trạm bếp',{exact:true}).selectOption('');
  const viewport={width,height,required_by_case:[375,768,1366].includes(width),tickets:[]};r.viewports.push(viewport);
  for(const f of fixtures){
   const c=card(f);await expect(c).toHaveCount(1);for(const selector of ['.nova-kds-table','.nova-kds-order-code','h2','[data-testid=\"kds-priority\"]','[data-testid=\"kds-eta\"]','.nova-kds-note'])await expect(c.locator(selector)).toBeVisible();await expect(c.locator('.nova-kds-table')).toHaveText('Bàn '+f.table.code);await expect(c.locator('.nova-kds-order-code')).toContainText(f.order_id.replaceAll('-','').slice(-4).toUpperCase());assert.ok((await c.evaluate(readableTicketFields)).every(x=>x.readable),'REQUIRED_FIELD_NOT_READABLE');await expect(c.getByRole('heading',{name:'1× '+f.menu.name,exact:true})).toBeVisible();await expect(c.getByTestId('kds-priority')).toHaveText(priorityLabels[f.priority]);await expect(c.getByTestId('kds-eta')).toHaveText(/^Xong ~\d{2}:\d{2}$/);await expect(c.locator('.nova-kds-note')).toContainText(f.note);
   await c.scrollIntoViewIfNeeded();await action(f).scrollIntoViewIfNeeded();const m=await geometry(f);try{await action(f).click({trial:true,timeout:4000});m.button.trial=true;}catch(e){m.button.trial=false;m.button.trial_error=h.redact(e.message).slice(0,700);}
   const ownFile='kds_'+width+'_'+f.priority+'.png';await c.screenshot({path:join(dir,ownFile)});r.screenshots.push({file:ownFile,sha256:createHash('sha256').update(readFileSync(join(dir,ownFile))).digest('hex')});
   const findings=geometryFindings(m);const observation={item_id:f.item_id,table_code:f.table.code,priority:f.priority,metrics:m,findings};viewport.tickets.push(observation);for(const finding of findings)r.findings.push({viewport:width,item_id:f.item_id,...finding});save();
  }
  await page.evaluate(()=>window.scrollTo(0,0));await shot('kds_'+width+'x'+height,true);
 }
 scanComplete=true;stage('OWNED_MOUSE_AND_KEYBOARD_ACTIONS');await page.setViewportSize({width:1920,height:1080});await page.goto(BASE+'/kitchen',{waitUntil:'domcontentloaded'});await expect(action(fixtures[0])).toBeVisible();await activate(fixtures[0],'mouse');await expect(action(fixtures[1])).toBeVisible();await activate(fixtures[1],'keyboard');
 r.case_status=r.findings.some(x=>x.critical)||r.actions.some(a=>a.result!=='PASSED')?'Failed':'Passed';r.kds_scan_complete=true;save();
 r.dashboard_ui_not_rerun=true;finalComplete=true;
}catch(e){r.execution_error=h?h.redact(e.message).slice(0,2800):String(e.message).slice(0,1200);r.execution_error_stage=phase;}
finally{
 cleaning=true;clearTimeout(deadline);await context?.close().catch(()=>{});
 if(h){stage('OWNED_CLEANUP');await h.cleanup();
  if(r.cleanup_pass&&baselineDash)try{await finalDashboard('after_owned_cleanup',true);r.dashboard_restored=true;}catch(e){r.dashboard_final_error=h.redact(e.message).slice(0,1000);}
  try{r.build_after=(await h.api('/version')).commit;r.build_stable=r.build_before===APP&&r.build_after===APP;}catch{}
 }
 await browser?.close().catch(()=>{});
 r.execution_complete=scanComplete&&finalComplete&&!r.execution_error&&r.cleanup_pass&&r.dashboard_restored&&r.build_stable&&r.blocked_writes.length===0;
 if(!r.execution_complete)r.case_status='Blocked';r.result=r.execution_complete?(r.case_status==='Failed'?'EXECUTED_CASE_FAILED':'EXECUTED_CASE_PASSED'):'BLOCKED';save();
 const gate={evidence_valid:r.execution_complete,case_status:r.case_status,result:r.result,run_id:r.run_id,qa_sha:r.qa_sha,ci_run_id:r.ci_run_id,app_sha:APP,cleanup_pass:r.cleanup_pass,build_stable:r.build_stable,critical_findings:r.findings.filter(x=>x.critical).length,observations:r.findings.filter(x=>!x.critical).length};writeFileSync(join(dir,'GATE.json'),JSON.stringify(gate,null,2));console.log('[EVENING-QA] '+JSON.stringify({...gate,error:r.execution_error,dashboard_error:r.dashboard_final_error}));
}
if(r.result!=='EXECUTED_CASE_PASSED')process.exitCode=1;

