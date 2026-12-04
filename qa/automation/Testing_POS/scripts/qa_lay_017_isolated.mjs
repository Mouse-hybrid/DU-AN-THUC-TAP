import{chromium,expect}from'@playwright/test';import assert from'node:assert/strict';import{mkdirSync,writeFileSync,readFileSync}from'node:fs';import{createHash}from'node:crypto';import{join}from'node:path';
import{BASE,APP,ownLayout}from'./qa_lay_017_owned.mjs';import{allowMove,dragPoints,gateErrors,tableReadability,gestureValid,nativeSwipe,horizontalDelta,hitPoints,prior375Valid}from'./check_qa_lay_017.mjs';
const dir=process.argv[2]??'evidence/layout-017';mkdirSync(dir,{recursive:true});
const r={run_id:'QA_TOUCH017_'+new Date().toISOString().replace(/\D/g,''),test_ref:'QA-LAY-017',app_sha:APP,qa_sha:process.env.GITHUB_SHA,ci_run_id:process.env.GITHUB_RUN_ID,ci_attempt:process.env.GITHUB_RUN_ATTEMPT,case_status:'Blocked',result:'BLOCKED',input:'Chromium CDP trusted touch emulation; no physical device',viewports:[],issues:[],ui_writes:[],blocked_writes:[],screenshots:[]};
let h,browser,context,page,cdp,expectedTarget=null,uiUsed=false,cleaning=false,eventStart=0,eventEnd=null,eventOrigin=null,phase='INIT';const abort=new AbortController();
const save=()=>h?h.save():writeFileSync(join(dir,'TOUCH.json'),JSON.stringify(r,null,2));
const stop=reason=>{r.interrupted=reason;save();if(cleaning)return;abort.abort();void context?.close().catch(()=>{});};process.on('SIGTERM',()=>stop('SIGTERM'));process.on('SIGINT',()=>stop('SIGINT'));const timer=setTimeout(()=>stop('COOPERATIVE_DEADLINE_360S'),360000);
const stage=s=>{abort.signal.throwIfAborted();phase=s;r.phase=s;save();console.log('[QA-LAY-017] '+s);};
function product(code,data){r.issues.push({product:true,established_input:true,code,phase,...data});const e=Error(code);e.product=true;throw e;}
const btn=()=>page.getByRole('button',{name:'Bàn vuông / chữ nhật '+h.table.code+', 4 chỗ',exact:true});
const canvas=()=>page.locator('[data-drop="canvas"]');
async function selectArea(){const tab=page.getByRole('tab',{name:h.area.name,exact:true});await expect(tab).toBeVisible();if(await tab.getAttribute('aria-selected')!=='true')await tab.click();await expect(tab).toHaveAttribute('aria-selected','true');}
async function uiPosition(x,y){await expect(btn()).toHaveCount(1);await expect(btn()).toHaveCSS('left',x*48+'px');await expect(btn()).toHaveCSS('top',y*48+'px');const p=await h.position();assert.equal(p.pos_x,x);assert.equal(p.pos_y,y);return p;}
async function shot(label){const file=label+'.png';await page.screenshot({path:join(dir,file),fullPage:false,mask:[page.locator('.nova-layout-tabs [role="tab"]').filter({hasNotText:h.area.name})]});r.screenshots.push({file,sha256:createHash('sha256').update(readFileSync(join(dir,file))).digest('hex')});save();}
async function telemetry(){return page.evaluate(()=>window.__qa017??[]);}
async function touchMove(v,target){
 await h.empty();const b=await btn().boundingBox(),c=await canvas().boundingBox();assert.ok(b&&c);const points=dragPoints({...c,cols:h.area.cols},b,target,{width:v.width,height:v.height});
 const clientRects=await btn().evaluate(el=>{const b=el.getBoundingClientRect(),c=el.closest('[data-drop="canvas"]').getBoundingClientRect();return{button:{x:b.x,y:b.y,width:b.width,height:b.height},canvas:{x:c.x,y:c.y,width:c.width,height:c.height}};});
 const clientPoints=hitPoints({...clientRects.canvas,cols:h.area.cols},clientRects.button,target);
 const hit=await page.evaluate(({s,e,code})=>({start:document.elementFromPoint(s.x,s.y)?.closest('button')?.getAttribute('aria-label')?.includes(code)===true,end:document.elementFromPoint(e.x,e.y)?.closest('[data-drop]')?.getAttribute('data-drop')==='canvas'}),{s:clientPoints.start,e:clientPoints.end,code:h.table.code});v.latest_hit={hit,clientRects,clientPoints,protocolPoints:points};save();assert.ok(hit.start&&hit.end,'TOUCH_HIT_PREREQUISITE');
 const before=await h.position(),n=r.ui_writes.length,deniedBefore=r.blocked_writes.length,eventsBefore=(await telemetry()).length;eventStart=eventsBefore;eventEnd=points.end;eventOrigin=points.start;expectedTarget=target;uiUsed=false;let preview=false;
 const response=page.waitForResponse(x=>x.request().method()==='PATCH'&&x.url()===BASE+'/api/v1/tables/'+h.table.id,{timeout:7000});response.catch(()=>{});
 try{
  await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{...points.start,id:1,radiusX:1,radiusY:1,force:1}]});
  for(let i=1;i<=12;i++){await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:points.start.x+(points.end.x-points.start.x)*i/12,y:points.start.y+(points.end.y-points.start.y)*i/12,id:1,radiusX:1,radiusY:1,force:1}]});if(i===8)preview=(await page.locator('.nova-layout-snap').isVisible())||(await page.locator('.nova-layout-ghost').isVisible());await page.waitForTimeout(20);}
  await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  const events=(await telemetry()).slice(eventsBefore),trusted=gestureValid(events,points.end,points.start);v.latest_gesture={target,events,points,preview,input_offset:{x:events[0]?.x-points.start.x,y:events[0]?.y-points.start.y},viewport:await page.evaluate(()=>({scrollX,scrollY,visual:{x:visualViewport.offsetLeft,y:visualViewport.offsetTop,scale:visualViewport.scale}}))};save();
  assert.ok(trusted&&preview,'TRUSTED_TOUCH_PREVIEW_NOT_ESTABLISHED');
  const denied=r.blocked_writes.findIndex((w,i)=>i>=deniedBefore&&w.kind==='owned_move');if(denied>=0)product('OWNED_UI_MOVE_REJECTED',{denied_index:denied,target,events,points,preview});
  let http;try{http=(await response).status();}catch{product('TOUCH_DROP_NO_PATCH',{target,before,hit,preview,trusted_touch:trusted});}
  if(http!==200)throw Error('TOUCH_PATCH_HTTP_'+http+'_NOT_CLASSIFIED_AS_PRODUCT');
  const after=await h.position();if(after.pos_x!==target.x||after.pos_y!==target.y)product('TOUCH_API_POSITION_MISMATCH',{target,after,hit,preview,trusted_touch:trusted});
  try{await expect(btn()).toHaveCSS('left',target.x*48+'px');await expect(btn()).toHaveCSS('top',target.y*48+'px');}catch{product('TOUCH_UI_POSITION_MISMATCH',{target,after,hit,preview,trusted_touch:trusted});}
  v.moves.push({target,before,after:await h.position(),http,matched:true,trusted_touch:trusted,preview,write_count:r.ui_writes.length-n,points,hit,events});assert.equal(r.ui_writes.length-n,1,'EXTRA_PATCH');
 }finally{expectedTarget=null;await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]}).catch(()=>{});save();}
}
async function nativeScroll(v){
 const s=page.locator('.nova-layout-scroll');const offsets=e=>{const ancestors=[];for(let a=e;a;a=a.parentElement)ancestors.push({x:a.scrollLeft,y:a.scrollTop});return{x:e.scrollLeft,y:scrollY,pageX:scrollX,visualX:visualViewport.offsetLeft,innerY:e.scrollTop,max:e.scrollWidth-e.clientWidth,ancestors};};const before=await s.evaluate(offsets);const c=await canvas().boundingBox(),sc=await s.boundingBox();assert.ok(c&&sc);
 const x=Math.min(sc.x+sc.width-24,v.width-24),y=Math.min(c.y+c.height-45,v.height-60);assert.ok(x>0&&y>80);
 const hit=await page.evaluate(({x,y})=>{const e=document.elementFromPoint(x,y);return!!e?.closest('.nova-layout-scroll')&&!e.closest('button,[aria-label="Kéo để đổi cỡ phòng"]');},{x,y});assert.ok(hit,'NATIVE_SCROLL_HIT_PREREQUISITE');
 const moved=(a,b)=>a.ancestors.some((s,i)=>Math.abs(s.y-(b.ancestors[i]?.y??s.y))>10)||Math.abs(a.y-b.y)>10;
 const axis=v.width===375?'x':'y';let after;
 for(const distance of[-65,65]){
  await nativeSwipe(cdp,{x,y},{x:x+(axis==='x'?distance:0),y:y+(axis==='y'?distance:0)});
  await page.waitForTimeout(350);after=await s.evaluate(offsets);
  if(axis==='x'?horizontalDelta(after,before)>10:moved(after,before))break;
 }
 v.scroll={axis,before,after,canvas_before:c,canvas_after:await canvas().boundingBox(),hit};v.horizontal_scroll_delta=horizontalDelta(after,before);v.native_scroll_observed=axis==='x'?v.horizontal_scroll_delta>10:moved(after,before);
 assert.ok(v.native_scroll_observed,'NATIVE_SCROLL_PREREQUISITE');save();
}
try{
 const priorBytes=readFileSync(new URL('./qa_lay_017_prior375.json',import.meta.url));assert.equal(createHash('sha256').update(priorBytes).digest('hex'),'6836aec076762f191c6a6561dcc94903497de906d38d85502b89ec4ca08ed105');r.prior375=JSON.parse(priorBytes);assert.ok(prior375Valid(r.prior375,r.prior375.app_sha),'PRIOR375_NOT_VERIFIED');r.reuse_prior375=prior375Valid(r.prior375,APP);r.prior_inheritance_note=r.reuse_prior375?'Same app; accepted375 first leg inherited':'Build changed with AppShell/CSS/API client; historical375 evidence preserved, not inherited into current acceptance';r.prior375_source={ci:'47257225357',artifact_sha256:'33b5236286b34a3fde5f56099735d411bbec6dbedb0f18230bf69de9a6a45072',raw_sha256:'6836aec076762f191c6a6561dcc94903497de906d38d85502b89ec4ca08ed105'};
 h=await ownLayout(r,dir,abort.signal);stage('CREATE_OWN_EMPTY_LAYOUT');await h.fixture();browser=await chromium.launch();
 for(const[width,height]of[[375,812],[768,1024],[1366,768]]){
  stage('TOUCH_'+width);await h.restore(width===375&&r.reuse_prior375?4:2,width===375&&r.reuse_prior375?3:2);const v={width,height,moves:[],completed:false,inherited_first_move:width===375&&r.reuse_prior375};r.viewports.push(v);
  context=await browser.newContext({viewport:{width,height},hasTouch:true,isMobile:width<1000,deviceScaleFactor:1,serviceWorkers:'block',locale:'vi-VN',timezoneId:'Asia/Ho_Chi_Minh'});
  await context.addInitScript(({base,auth,code})=>{if(location.origin!==base)return;localStorage.setItem('pos_auth',JSON.stringify(auth));window.__qa017=[];for(const type of['pointerdown','pointermove','pointerup','pointercancel'])document.addEventListener(type,e=>{if(window.__qa017.length<500)window.__qa017.push({type,pointerType:e.pointerType,pointerId:e.pointerId,at:e.timeStamp,x:e.clientX,y:e.clientY,trusted:e.isTrusted,own:e.target.closest?.('button')?.getAttribute('aria-label')?.includes(code)===true});},{capture:true,passive:true});},{base:BASE,auth:{accessToken:h.auth.access_token,expiresAt:Date.now()+h.auth.expires_in_minutes*60000,staff:h.auth.staff},code:h.table.code});
  await context.route('**/*',async route=>{const q=route.request();if(['GET','HEAD','OPTIONS'].includes(q.method()))return route.continue();let body;try{body=q.postDataJSON();}catch{}
   const proof=expectedTarget?gestureValid((await telemetry()).slice(eventStart),eventEnd,eventOrigin):false;
   if(!cleaning&&!abort.signal.aborted&&expectedTarget&&!uiUsed&&proof&&allowMove({method:q.method(),url:q.url(),body},h.table,expectedTarget)){uiUsed=true;const w={method:q.method(),url:q.url(),body,viewport:width,after_release:proof};r.ui_writes.push(w);save();try{await h.empty();const res=await route.fetch({maxRetries:0,maxRedirects:0,timeout:15000});w.http=res.status();save();return route.fulfill({response:res});}catch(e){r.runner_error='OWNED_UI_ROUTE_RESPONSE_LOST';save();return route.abort('failed').catch(()=>{});}}
   if(expectedTarget&&q.method()==='PATCH'&&q.url()===BASE+'/api/v1/tables/'+h.table.id&&body&&Object.keys(body).every(k=>['area_id','pos_x','pos_y'].includes(k))&&(!('area_id'in body)||body.area_id===h.area.id)&&[body.pos_x,body.pos_y].every(x=>Number.isInteger(x)&&x>=0&&x<=1000)){r.blocked_writes.push({kind:'owned_move',method:'PATCH',path:'/api/v1/tables/'+h.table.id,expected:expectedTarget,observed:body,reason:uiUsed?'duplicate':proof?'wrong_coordinates':'premature',viewport:width,phase});save();return route.abort('blockedbyclient');}
   r.blocked_writes.push({method:q.method(),path:new URL(q.url()).pathname,phase});save();return route.abort('blockedbyclient');});
  page=await context.newPage();page.setDefaultTimeout(10000);cdp=await context.newCDPSession(page);await page.goto(BASE+'/admin/layout',{waitUntil:'domcontentloaded'});await expect(page.getByRole('heading',{name:'Sơ đồ nhà hàng',exact:true})).toBeVisible();await selectArea();await uiPosition(width===375&&r.reuse_prior375?4:2,width===375&&r.reuse_prior375?3:2);await btn().scrollIntoViewIfNeeded();
  if(width===375&&r.reuse_prior375){v.tap_selected=r.prior375.viewports[0].tap_selected;v.readable=r.prior375.viewports[0].readable;await nativeScroll(v);await touchMove(v,{x:6,y:4});await shot('touch_'+width+'_after_scroll');await h.empty();v.no_accidental_business=true;await page.reload({waitUntil:'domcontentloaded'});await selectArea();await uiPosition(6,4);v.reload_matches=true;v.completed=true;save();await context.close();context=null;continue;}
  const b=await btn().boundingBox();assert.ok(b);const n=r.ui_writes.length,evt=(await telemetry()).length;await page.touchscreen.tap(b.x+b.width/2,b.y+b.height/2);await expect(btn()).toHaveAttribute('aria-pressed','true');assert.equal(r.ui_writes.length,n);v.tap_selected=(await telemetry()).slice(evt).some(e=>e.type==='pointerdown'&&e.pointerType==='touch'&&e.trusted&&e.own);assert.ok(v.tap_selected);
  v.readability=await btn().evaluate(tableReadability,h.table.code);v.readable=v.readability.readable;if(!v.readable)product('TABLE_CODE_NOT_READABLE',{width,readability:v.readability});await expect(page.getByRole('button',{name:'Sửa',exact:true})).toBeVisible();await page.getByRole('button',{name:'Sửa',exact:true}).click({trial:true});await shot('touch_'+width+'_selected');
  await touchMove(v,{x:4,y:3});await nativeScroll(v);await touchMove(v,{x:6,y:4});await shot('touch_'+width+'_after_scroll');await h.empty();v.no_accidental_business=true;
  await page.reload({waitUntil:'domcontentloaded'});await selectArea();await uiPosition(6,4);v.reload_matches=true;v.completed=true;save();await context.close();context=null;
 }
 r.case_status='Passed';
}catch(e){if(e.product)r.case_status='Failed';else r.runner_error=h?h.redact(e.message).slice(0,1800):String(e.message).slice(0,1000);r.error_phase=phase;save();if(page&&!page.isClosed())try{await shot('error_'+phase);}catch{}}
finally{
 cleaning=true;clearTimeout(timer);expectedTarget=null;await context?.close().catch(()=>{});if(h)await h.cleanup().catch(e=>{r.cleanup_pass=false;r.cleanup_error=h.redact(e.message).slice(0,500);});await browser?.close().catch(()=>{});
 const errors=gateErrors(r);if(errors.length)r.case_status='Blocked';r.result=errors.length?'BLOCKED':r.case_status==='Passed'?'EXECUTED_CASE_PASSED':'EXECUTED_CASE_FAILED';save();const gate={result:r.result,case_status:r.case_status,evidence_valid:errors.length===0,errors,run_id:r.run_id,app_sha:APP,qa_sha:r.qa_sha,ci_run_id:r.ci_run_id,ci_attempt:r.ci_attempt,cleanup_pass:r.cleanup_pass,build_stable:r.build_before===APP&&r.build_after===APP};writeFileSync(join(dir,'GATE.json'),JSON.stringify(gate,null,2));console.log('[QA-LAY-017] '+JSON.stringify(gate));if(r.case_status!=='Passed')process.exitCode=1;
}
