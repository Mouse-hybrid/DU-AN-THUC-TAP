import {chromium,expect} from '@playwright/test';
import assert from 'node:assert/strict';
import {mkdirSync,writeFileSync,readFileSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {isDeepStrictEqual as eq} from 'node:util';
import {allowed010Write} from './check_qa_lay_010.mjs';
const base='https://staging.novapos.io.vn',pin=process.env.S2_STAGING_PIN,sha='96ae374d2e4bf3696e320ccd0d3a5396d124ce04';
if(!pin||process.env.POS_EXPECTED_COMMIT!==sha)throw Error('PRIVATE_QA_CREDENTIAL_AND_REVIEWED_PIN_REQUIRED');
const file=process.argv[2]??'evidence/layout-010/OVERLAP.json',dir=dirname(file),run='QA_OVER_'+new Date().toISOString().replace(/\D/g,'');mkdirSync(dir,{recursive:true});
const r={run_id:run,result:'BLOCKED',case_status:'Pending',test_refs:['QA-LAY-010'],qa_sha:process.env.GITHUB_SHA,ci_run_id:process.env.GITHUB_RUN_ID,ci_run_attempt:process.env.GITHUB_RUN_ATTEMPT,api:[],ui:[],writes:[],blocked_writes:[],screenshots:[],cleanup_pass:false,build_stable:false,secrets_recorded:false,token_recorded:false};
const own={area:null,A:null,B:null,C:null},attempts=[],tables=[];let token,area,browser,context,page,baseline,phase='READINESS',expectedUi=null,uiUsed=false,hold=false,frozen;
const areaBody={name:'QA Overlap '+randomUUID().slice(0,8),sort_order:997},areaKey=randomUUID();let areaAttempted=false,areaRejected=false;
const secrets=[pin],redact=s=>{for(const x of secrets)if(x)s=s.split(x).join('<REDACTED>');return s.replace(/eyJ[A-Za-z0-9_.-]+/g,'<REDACTED>');};
const save=()=>writeFileSync(file,redact(JSON.stringify(r,null,2)));
const stage=s=>{phase=s;r.stage=s;save();console.log('[QA-LAY-010] '+s);};
function privateRecovery(){writeFileSync(join(dir,'PRIVATE_RECOVERY.json'),JSON.stringify({areaBody,areaKey,attempts}),{mode:0o600});}
const shape=t=>({id:t.id,code:t.code,area_id:t.area_id,seats:t.seats,shape:t.shape,rotated:t.rotated,pos_x:t.pos_x,pos_y:t.pos_y});
async function raw(path,method='GET',body,key){
 const res=await fetch(base+path,{method,redirect:'error',signal:AbortSignal.timeout(15000),headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{}),...(key?{'Idempotency-Key':key}:{})},body:body===undefined?undefined:JSON.stringify(body)});
 return {http:res.status,data:await res.json()};
}
async function read(path){const x=await raw(path);assert.equal(x.http,200,'READINESS_OR_READ_HTTP_'+x.http);return x.data;}
async function emptyAll(){for(const t of tables){const d=await read('/api/v1/tables/'+t.id);assert.equal(d.id,t.id);assert.equal(d.code,t.code);assert.equal(d.area_id,area.id);assert.equal(d.status,'AVAILABLE');assert.equal(d.current_session,null);assert.deepEqual(d.orders,[]);}}
async function write(path,body,status=200){
 assert.ok(allowed010Write(path,'PATCH',body,own),'API_WRITE_DENIED');await emptyAll();
 const w={seq:r.writes.length+1,path,method:'PATCH',body,phase,source:'API'};r.writes.push(w);save();const x=await raw(path,'PATCH',body,randomUUID());w.http=x.http;save();assert.equal(x.http,status,'WRITE_HTTP_MISMATCH');return x;
}
async function createArea(){areaAttempted=true;privateRecovery();const x=await raw('/api/v1/areas','POST',areaBody,areaKey);if([400,401,403,409,422].includes(x.http))areaRejected=true;assert.ok([200,201].includes(x.http),'AREA_CREATE_HTTP');assert.equal(x.data.name,areaBody.name);area=x.data;own.area=area.id;r.area={id:area.id,name:area.name};save();}
async function createTable(which,body,key=randomUUID(),expected=201){
 assert.equal(body.area_id,area.id);assert.ok(['A','B','C'].includes(which));
 let a=attempts.find(x=>x.key===key);if(!a){a={which,body,key};attempts.push(a);}privateRecovery();
 await emptyAll();const x=await raw('/api/v1/tables','POST',body,key);a.http=x.http;
 if([200,201].includes(x.http)){assert.equal(x.data.code,body.code);assert.equal(x.data.area_id,area.id);for(const k of ['seats','shape','rotated','pos_x','pos_y'])assert.equal(x.data[k],body[k]);own[which]=x.data.id;a.id=x.data.id;if(!tables.some(t=>t.id===x.data.id))tables.push(x.data);r.tables=tables.map(shape);}
 privateRecovery();r.writes.push({seq:r.writes.length+1,method:'POST',path:'/api/v1/tables',body,phase,http:x.http,identity_verified:!!a.id});save();return x;
}
async function states(){await emptyAll();return (await read('/api/v1/tables')).filter(t=>tables.some(o=>o.id===t.id)).map(shape).sort((a,b)=>a.id.localeCompare(b.id));}
async function foreign(){return{tables:(await read('/api/v1/tables')).filter(t=>!tables.some(o=>o.id===t.id)).map(shape).sort((a,b)=>a.id.localeCompare(b.id)),areas:(await read('/api/v1/areas')).filter(a=>a.id!==area?.id).map(a=>({id:a.id,name:a.name,is_active:a.is_active,cols:a.cols,rows:a.rows,decor:a.decor??[]})).sort((a,b)=>a.id.localeCompare(b.id))};}
const button=which=>page.getByRole('button',{name:new RegExp('^Bàn vuông / chữ nhật '+tables.find(t=>t.id===own[which]).code+', '+(which==='A'?6:4)+' chỗ(?:, xoay dọc)?$')});
async function reload(){await page.reload({waitUntil:'domcontentloaded'});const tab=page.getByRole('tab',{name:areaBody.name,exact:true});await expect(tab).toBeVisible();await tab.click();await expect(tab).toHaveAttribute('aria-selected','true');await expect(button('A')).toBeVisible();await expect(button('B')).toBeVisible();}
async function css(which,x,y,rotated=false){const b=button(which);await expect(b).toHaveCSS('left',x*48+'px');await expect(b).toHaveCSS('top',y*48+'px');await expect(b).toHaveCSS('width',(which==='A'?(rotated?2:4):2)*48+'px');await expect(b).toHaveCSS('height',(which==='A'&&rotated?4:2)*48+'px');}
async function shot(name){const p=join(dir,name+'.png');await page.locator('[data-drop="canvas"]').screenshot({path:p});r.screenshots.push({file:name+'.png',sha256:createHash('sha256').update(readFileSync(p)).digest('hex')});save();}
async function dragB(x,y,blocked=false){
 const canvas=page.locator('[data-drop="canvas"]');await canvas.scrollIntoViewIfNeeded();const c=await canvas.boundingBox(),b=await button('B').boundingBox();assert.ok(c&&b);const unit=c.width/20;
 const start={x:b.x+b.width/2,y:b.y+b.height/2},target={x:c.x+(x+1)*unit,y:c.y+(y+1)*unit};
 assert.ok(await button('B').evaluate((e,p)=>{const t=document.elementFromPoint(p.x,p.y);return t===e||e.contains(t);},start),'DRAG_START_OCCLUDED');
 await page.mouse.move(start.x,start.y);await page.mouse.down();
 try{await page.mouse.move(target.x,target.y,{steps:12});const snap=page.locator('.nova-layout-snap');await expect(snap).toBeVisible();await expect(snap).toHaveCSS('left',x*48+'px');await expect(snap).toHaveCSS('top',y*48+'px');if(blocked)await expect(snap).toHaveClass(/nova-layout-snap--blocked/);else await expect(snap).not.toHaveClass(/nova-layout-snap--blocked/);if(blocked)await shot('blocked_drag_preview');await page.mouse.up();}finally{await page.mouse.up().catch(()=>{});}
}
async function uiWrite(which,body,action,status){
 const path='/api/v1/tables/'+own[which];expectedUi={path,body};uiUsed=false;
 const response=page.waitForResponse(x=>x.url()===base+path&&x.request().method()==='PATCH');response.catch(()=>{});
 try{await action();const x=await response;assert.equal(x.status(),status);assert.equal(uiUsed,true);return x.status();}finally{expectedUi=null;}
}
async function rejected(id,path,body){const before=await states();const w=await write(path,body,409);const after=await states();r.api.push({id,http:w.http,before,after,unchanged:eq(before,after)});save();assert.deepEqual(after,before);}
try{
 const v=await read('/version');assert.equal(v.environment,'staging');assert.equal(v.commit,sha,'PIN_MISMATCH');r.build_before=v.commit;r.health=await read('/health');r.ready=await read('/ready');
 const login=await raw('/api/v1/auth/login','POST',{username:'qa3_admin',password:pin});assert.equal(login.http,200);assert.equal(login.data.staff?.role,'SUPERVISOR');assert.equal(login.data.staff?.outlet_id,'bf3373d1-afba-406a-8b5c-edbe5b076a67');token=login.data.access_token;assert.ok(token);secrets.push(token);baseline=await foreign();
 stage('OWNED_FIXTURE');await createArea();const suffix=randomUUID().replaceAll('-','').slice(0,5),A={code:'Q10'+suffix+'A',area_id:area.id,seats:6,shape:'RECT',rotated:false,pos_x:2,pos_y:2},B={code:'Q10'+suffix+'B',area_id:area.id,seats:4,shape:'RECT',rotated:false,pos_x:8,pos_y:2};
 assert.equal((await createTable('A',A)).http,201);assert.equal((await createTable('B',B)).http,201);
 stage('API_OVERLAP');const before=await states();const trial=await createTable('C',{...B,code:'Q10'+suffix+'C',pos_x:5},randomUUID(),409);const after=await states();r.api.push({id:'create_overlap',http:trial.http,before,after,unchanged:eq(before,after)});save();assert.equal(trial.http,409);assert.deepEqual(after,before);
 await rejected('move_overlap','/api/v1/tables/'+own.B,{pos_x:5,pos_y:2});
 await write('/api/v1/tables/'+own.B,{pos_x:6,pos_y:2});let s=await states();assert.equal(s.find(t=>t.id===own.B).pos_x,6);r.api.push({id:'edge_touch',http:200,verified:true,snapshot:s});
 await rejected('grow_overlap','/api/v1/tables/'+own.A,{seats:10});
 await write('/api/v1/tables/'+own.B,{pos_x:2,pos_y:4});await rejected('rotate_overlap','/api/v1/tables/'+own.A,{rotated:true});await write('/api/v1/tables/'+own.B,{pos_x:8,pos_y:2});save();
 browser=await chromium.launch({headless:true});context=await browser.newContext({viewport:{width:1920,height:1400},serviceWorkers:'block'});
 const stored={accessToken:token,expiresAt:Date.now()+login.data.expires_in_minutes*60000,staff:login.data.staff};await context.addInitScript(({base,stored})=>{if(location.origin===base)localStorage.setItem('pos_auth',JSON.stringify(stored));},{base,stored});
 await context.route('**/*',async route=>{
  const q=route.request(),url=new URL(q.url());
  if(['GET','HEAD','OPTIONS'].includes(q.method())){if(hold&&q.method()==='GET'&&url.origin===base&&url.pathname==='/api/v1/tables')return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(frozen)});return route.continue();}
  let body;try{body=q.postDataJSON();}catch{}
  if(!expectedUi||uiUsed||url.origin!==base||q.method()!=='PATCH'||url.pathname!==expectedUi.path||url.search||!eq(body,expectedUi.body)||!allowed010Write(url.pathname,'PATCH',body,own)){r.blocked_writes.push({path:url.pathname,method:q.method(),phase});save();return route.abort('blockedbyclient');}
  uiUsed=true;const w={seq:r.writes.length+1,path:url.pathname,method:'PATCH',body,phase,source:'UI'};r.writes.push(w);save();
  try{await emptyAll();const res=await route.fetch({maxRetries:0,maxRedirects:0,timeout:15000});w.http=res.status();if(phase==='UI_SERVER_409'){if(w.http===409)w.server_detail=(await res.json()).detail;hold=false;}save();return route.fulfill({response:res});}catch{r.route_error='UI_ROUTE_FAILED';hold=false;save();return route.abort('failed').catch(()=>{});}
 });
 page=await context.newPage();page.setDefaultTimeout(15000);await page.goto(base+'/admin/layout',{waitUntil:'domcontentloaded'});await expect(page.getByRole('heading',{name:'Sơ đồ nhà hàng',exact:true})).toBeVisible();await reload();
 stage('UI_DRAG_OVERLAP');let pre=await states(),count=r.writes.length;await dragB(5,2,true);await expect(page.getByText('Không thả được: đè lên bàn '+A.code.toLowerCase(),{exact:true})).toBeVisible();await css('B',8,2);s=await states();r.ui.push({id:'drag_overlap',blocked:true,unchanged:eq(pre,s),writes:r.writes.length-count});assert.deepEqual(s,pre);assert.equal(r.writes.length,count);save();
 stage('UI_EDGE_TOUCH');let http=await uiWrite('B',{area_id:area.id,pos_x:6,pos_y:2},()=>dragB(6,2),200);await css('B',6,2);s=await states();assert.equal(s.find(t=>t.id===own.B).pos_x,6);r.ui.push({id:'touch_drag',http,verified:true,snapshot:s});await shot('edge_touch');
 await write('/api/v1/tables/'+own.B,{pos_x:2,pos_y:4});await reload();stage('UI_ROTATE_OVERLAP');pre=await states();count=r.writes.length;await button('A').click();await page.keyboard.press('r');await expect(page.getByText('Vị trí này đè lên bàn '+B.code,{exact:true})).toBeVisible();await css('A',2,2);s=await states();assert.deepEqual(s,pre);assert.equal(r.writes.length,count);r.ui.push({id:'rotate_overlap',blocked:true,unchanged:true,writes:0});save();
 await write('/api/v1/tables/'+own.B,{pos_x:8,pos_y:2});await reload();stage('UI_ROTATE_FREE');await button('A').click();http=await uiWrite('A',{pos_x:2,pos_y:2,rotated:true},()=>page.keyboard.press('r'),200);await css('A',2,2,true);s=await states();assert.equal(s.find(t=>t.id===own.A).rotated,true);r.ui.push({id:'rotate_free',http,verified:true,snapshot:s});await shot('rotation_clear');
 await write('/api/v1/tables/'+own.A,{rotated:false});await reload();stage('UI_SERVER_409');frozen=await read('/api/v1/tables');hold=true;
 try{await write('/api/v1/tables/'+own.A,{pos_x:4,pos_y:2});const prior=(await states()).find(t=>t.id===own.B);http=await uiWrite('B',{area_id:area.id,pos_x:6,pos_y:2},()=>dragB(6,2),409);const detail=r.writes.findLast(w=>w.source==='UI'&&w.phase==='UI_SERVER_409')?.server_detail;assert.equal(detail,'Vị trí này đè lên bàn '+A.code);await expect(page.getByText('Dữ liệu đã thay đổi hoặc thao tác bị trùng. Vui lòng tải lại.',{exact:true})).toBeVisible();await css('B',8,2);const after=(await states()).find(t=>t.id===own.B);assert.deepEqual(after,prior);await css('A',4,2);await css('B',8,2);r.ui.push({id:'server_409',http,server_detail:detail,unchanged:true,rollback:true,reconciled:true,reconciled_without_reload:true,before:prior,after});await shot('server_409_reconciled');}finally{hold=false;await write('/api/v1/tables/'+own.A,{pos_x:2,pos_y:2});}
 r.no_session_order_payment=true;save();
}catch(e){r.error=redact(e.message).slice(0,2500);r.error_stage=phase;save();}
finally{
 hold=false;await context?.close().catch(()=>{});await browser?.close().catch(()=>{});stage('OWNED_CLEANUP');r.cleanup=[];
 if(token){
  if(areaAttempted&&!area&&!areaRejected){try{await createArea();}catch{r.cleanup.push({resource:'area recovery',ok:false});}}
  for(const a of attempts)if(!a.id&&![400,401,403,409,422].includes(a.http)){try{await createTable(a.which,a.body,a.key);}catch{r.cleanup.push({resource:'table recovery',ok:false});}}
  for(const t of tables){try{await emptyAll();await write('/api/v1/tables/'+t.id,{is_active:false});assert.equal((await read('/api/v1/tables')).some(x=>x.id===t.id),false);r.cleanup.push({id:t.id,ok:true});}catch(e){r.cleanup.push({id:t.id,ok:false,error:redact(e.message).slice(0,500)});}}
  if(area){try{const a=(await read('/api/v1/areas')).find(a=>a.id===area.id);assert.equal(a.name,areaBody.name);assert.equal(a.table_count,0);await write('/api/v1/areas/'+area.id,{is_active:false});assert.equal((await read('/api/v1/areas')).find(a=>a.id===area.id).is_active,false);r.cleanup.push({resource:'area',ok:true});}catch(e){r.cleanup.push({resource:'area',ok:false,error:redact(e.message).slice(0,500)});}}
  try{if(baseline){assert.deepEqual(await foreign(),baseline);r.other_layouts_unchanged=true;}r.build_after=(await read('/version')).commit;r.build_stable=r.build_before===sha&&r.build_after===sha;}catch(e){r.final_error=redact(e.message).slice(0,500);}
 }
 r.cleanup_pass=!!area&&tables.length>=2&&r.cleanup.every(x=>x.ok)&&r.other_layouts_unchanged===true;
 if(!r.error&&r.api.length===5&&r.ui.length===5&&r.cleanup_pass&&r.build_stable&&r.blocked_writes.length===0)r.result='PARTIAL';
 r.policy_gap='Table footprint branch verified only; independent chair entity, rendered-chair collision policy and sub-cell pixel policy remain unconfirmed (RFI-LDK-03). STOOL is a table.';save();console.log('[QA-LAY-010] '+JSON.stringify({run_id:run,result:r.result,case_status:r.case_status,error_stage:r.error_stage,error:r.error,cleanup_pass:r.cleanup_pass,build_stable:r.build_stable}));if(r.result!=='PARTIAL')process.exitCode=1;
}
