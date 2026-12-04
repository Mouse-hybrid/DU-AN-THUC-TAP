import{chromium,expect}from'@playwright/test';import assert from'node:assert/strict';import{mkdirSync,writeFileSync,readFileSync}from'node:fs';import{createHash}from'node:crypto';import{join}from'node:path';
import{BASE,APP,gateErrors,safeFailure}from'./check_qa_expo_live.mjs';import{ownedExpeditor}from'./qa_expo_live_owned.mjs';
const dir=process.argv[2]??'evidence/expeditor-live';mkdirSync(dir,{recursive:true});
const r={run_id:'QA_EXPO_LIVE_'+new Date().toISOString().replace(/\D/g,''),scope:'AUTO-EXPO-LIVE_US3_1_2',app_sha:APP,qa_sha:process.env.GITHUB_SHA,ci_run_id:process.env.GITHUB_RUN_ID,ci_attempt:process.env.GITHUB_RUN_ATTEMPT,case_status:'Blocked',checkpoints:[],errors:[],fullcase_upgrades:0};
let h,browser,context,page,cleaning=false,phase='INIT';const abort=new AbortController();
const stop=()=>{if(!cleaning){r.interrupted=true;abort.abort();void context?.close().catch(()=>{});}};process.on('SIGTERM',stop);process.on('SIGINT',stop);const timer=setTimeout(stop,300000);
const save=()=>h?h.save():writeFileSync(join(dir,'LIVE.json'),JSON.stringify(r,null,2));
const stage=s=>{phase=s;r.phase=s;save();if(!cleaning)abort.signal.throwIfAborted();console.log('[EXPO-LIVE] '+s);};
const labels={IN_PROGRESS:'Đang làm',PARTIAL_READY:'Có món đã xong',ALL_READY:'Đủ món, mang ra được'},statusLabels={SENT:'Đã gửi bếp',ACCEPTED:'Bếp đã nhận',PREPARING:'Đang chế biến',READY:'Sẵn sàng'};
const card=()=>page.getByTestId('expo-table').filter({has:page.locator('header strong').filter({hasText:h.table.code})});
function verifyExpo(rows,ready,states){
 const own=rows.filter(t=>t.table_session_id===h.sessionId);assert.equal(own.length,1,'EXPO_OWN_SESSION_COUNT');const t=own[0];assert.equal(t.table_code,h.table.code);assert.equal(t.total,4);assert.equal(t.ready_count,ready);assert.equal(t.state,ready===4?'ALL_READY':ready?'PARTIAL_READY':'IN_PROGRESS');assert.equal(t.items.length,4);
 const live=h.expected.filter(e=>!e.pilot);assert.deepEqual([...t.items.map(i=>i.order_item_id)].sort(),live.map(e=>e.id).sort());
 for(const e of live){const i=t.items.find(i=>i.order_item_id===e.id);assert.equal(i.order_id,h.orderId);assert.equal(i.menu_item_name,e.name);assert.equal(i.note,e.note);assert.equal(i.quantity,e.quantity);assert.equal(i.status,states.get(e.id));assert.equal(i.priority,'NORMAL');}
 return t;
}
async function shot(label){await card().scrollIntoViewIfNeeded();await expect(card()).toBeVisible();await page.getByTestId('expo-table').evaluateAll((els,code)=>{for(const el of els)el.dataset.qaOwned=String(el.querySelector('header strong')?.textContent==='Bàn '+code);},h.table.code);const style=await page.addStyleTag({content:'[data-testid="expo-table"]:not([data-qa-owned="true"]){visibility:hidden!important}'});const file=label+'.png';try{await card().screenshot({path:join(dir,file)});}finally{await style.evaluate(el=>el.remove());}r.screenshots.push({file,sha256:createHash('sha256').update(readFileSync(join(dir,file))).digest('hex')});save();}
async function checkpoint(name,ready){
 stage('CHECK_'+name);const order=await h.readOrder(),live=h.expected.filter(e=>!e.pilot),states=new Map(order.items.map(i=>[i.id,i.status]));
 const desired=name==='SENT'?'SENT':name==='PREPARING'?'PREPARING':null;
 for(const e of live)if(desired)assert.equal(states.get(e.id),desired);else assert.equal(states.get(e.id),name==='ALL_READY'||e.quantity===2?'READY':'PREPARING');
 const api=verifyExpo(await h.get('/api/v1/kitchen/expeditor'),ready,states);
 const q=(await h.queue()).filter(q=>live.some(e=>e.id===q.order_item_id));assert.equal(q.length,4);
 for(const e of live){const ticket=q.filter(q=>q.order_item_id===e.id);assert.equal(ticket.length,1);const t=ticket[0];assert.equal(t.order_id,h.orderId);assert.equal(t.menu_item_name,e.name);assert.equal(t.note,e.note);assert.equal(t.station_id,e.station_id);assert.equal(t.quantity,e.quantity);assert.equal(t.item_status,states.get(e.id));assert.equal(t.status,states.get(e.id)==='READY'?'DONE':states.get(e.id)==='PREPARING'?'IN_PROGRESS':'QUEUED');}
 await page.evaluate(()=>{window.__qaExpoClick=0;const b=[...document.querySelectorAll('button')].find(x=>x.getAttribute('aria-label')==='Làm mới màn điều phối');b?.addEventListener('click',()=>{window.__qaExpoClick=performance.timeOrigin+performance.now();},{once:true,capture:true});});
 const received=page.waitForResponse(async x=>{if(x.url()!==BASE+'/api/v1/kitchen/expeditor'||x.request().method()!=='GET')return false;const click=await page.evaluate(()=>window.__qaExpoClick);return click>0&&x.request().timing().startTime>=click;},{timeout:15000});received.catch(()=>{});await page.getByRole('button',{name:'Làm mới màn điều phối',exact:true}).click();const response=await received;assert.equal(response.status(),200);verifyExpo(await response.json(),ready,states);
 await expect(card()).toHaveCount(1);await expect(card().locator('header strong')).toHaveText('Bàn '+h.table.code);await expect(card().getByTestId('expo-state')).toHaveText(labels[api.state]);await expect(card().locator('.nova-expo-count')).toHaveText(ready+'/4 món xong');await expect(card().locator('li')).toHaveCount(4);
 for(const e of live){const line=card().locator('li').filter({hasText:e.note});await expect(line).toHaveCount(1);await expect(line).toContainText(e.quantity+' × '+e.name);await expect(line.locator('small')).toHaveText('— '+e.note);await expect(line.locator('.nova-status-badge')).toHaveText(statusLabels[states.get(e.id)]);}
 const proof={name,ready,total:4,api_matched:true,ui_matched:true,queue_matched:true,refresh_get:true,table_session_id:h.sessionId,order_id:h.orderId,items:live.map(e=>({id:e.id,menu_item_id:e.menu_item_id,station_id:e.station_id,quantity:e.quantity,note:e.note,status:states.get(e.id)}))};r.checkpoints.push(proof);await shot('live_'+name.toLowerCase());save();
}
try{
 h=await ownedExpeditor(r,dir,abort.signal);stage('READINESS');await h.initialize();
 const stations=await h.get('/api/v1/kitchen/stations'),menu=await h.get('/api/v1/menu');const grouped=new Map();for(const s of stations.filter(s=>s.is_active)){const xs=menu.filter(m=>m.station_id===s.id&&m.is_available&&m.has_modifiers===false&&Number(m.price)>0).sort((a,b)=>a.id.localeCompare(b.id));if(xs.length>=2)grouped.set(s.id,xs);}
 assert.ok(grouped.size>=2,'TWO_STATION_MENU_PREREQUISITE');const choices=[...grouped.values()].slice(0,2).flatMap(xs=>xs.slice(0,2));const rows=choices.map((m,i)=>({menu_item_id:m.id,name:m.name,station_id:m.station_id,quantity:[1,2,1,3][i],note:r.run_id+' L'+i}));r.menu=rows;r.quantities=rows.map(e=>e.quantity);r.stations=new Set(rows.map(e=>e.station_id)).size;r.live_lines=rows.length;save();
 stage('CREATE_OWN_FIXTURE');await h.createFixture();stage('CLEANUP_CAPABILITY_CREATED_ONLY');const pilot={...rows[0],quantity:1,note:r.run_id+' PILOT',pilot:true};await h.add('pilot',[pilot]);const capability=await h.action(pilot,'void',{pilot:true});r.capability_http=capability.http;r.capability=capability.http===200;r.pin_required=capability.data?.detail==='Cần quản lý duyệt bằng PIN';save();if(!r.capability){const e=Error('CAPABILITY_BLOCKED');throw e;}assert.equal((await h.readOrder()).items.find(i=>i.id===pilot.id).status,'VOIDED');
 stage('ADD_FOUR_ACTIVE_LINES');await h.add('live',rows);await h.send();
 stage('OPEN_REAL_KITCHEN_UI');browser=await chromium.launch();context=await browser.newContext({viewport:{width:1440,height:1000},locale:'vi-VN',timezoneId:'Asia/Ho_Chi_Minh',serviceWorkers:'block'});const a=h.auths.get('KITCHEN');
 await context.addInitScript(({base,auth})=>{if(location.origin===base)localStorage.setItem('pos_auth',JSON.stringify(auth));},{base:BASE,auth:{accessToken:a.access_token,expiresAt:Date.now()+a.expires_in_minutes*60000,staff:a.staff}});
 await context.route('**/*',async route=>{const q=route.request();if(['GET','HEAD','OPTIONS'].includes(q.method()))return new URL(q.url()).origin===BASE?route.continue():route.abort();r.blocked_writes.push({method:q.method(),path:new URL(q.url()).pathname});save();return route.abort('blockedbyclient');});
 page=await context.newPage();await page.goto(BASE+'/kitchen/expeditor',{waitUntil:'domcontentloaded',timeout:25000});await expect(page.getByRole('heading',{name:'Điều phối món theo bàn',exact:true})).toBeVisible();await expect(card()).toHaveCount(1);
 await checkpoint('SENT',0);for(const e of rows)await h.action(e,'start-cooking');await checkpoint('PREPARING',0);await h.action(rows[1],'mark-ready');await checkpoint('PARTIAL_READY',1);for(const e of rows.filter((_,i)=>i!==1))await h.action(e,'mark-ready');await checkpoint('ALL_READY',4);
}catch(e){r.errors.push(safeFailure(r.pin_required?'PIN_APPROVAL_CAPABILITY_REQUIRED':phase,e));}
finally{
 clearTimeout(timer);cleaning=true;await browser?.close().catch(()=>{});stage('OWNED_CLEANUP');
 if(h)try{await h.cleanup();}catch(e){r.cleanup_pass=false;r.errors.push(safeFailure('CLEANUP',e));}
 const errors=gateErrors(r);if(r.interrupted)errors.push('INTERRUPTED');r.case_status=errors.length?'Blocked':'PASSED_BRANCH_ONLY';r.verdict_scope='Real Expeditor US3 scenarios1/2 only; no priority/FIFO/pickup/refire/full workbook upgrade';save();
 const gate={result:r.case_status,evidence_valid:errors.length===0,errors,app_sha:APP,qa_sha:r.qa_sha,ci_run_id:r.ci_run_id,ci_attempt:r.ci_attempt,cleanup_pass:r.cleanup_pass,baseline_unchanged:r.baseline_unchanged,build_stable:r.build_stable,fullcase_upgrades:0};writeFileSync(join(dir,'GATE.json'),JSON.stringify(gate,null,2));console.log(JSON.stringify(gate));if(errors.length)process.exitCode=1;
}
