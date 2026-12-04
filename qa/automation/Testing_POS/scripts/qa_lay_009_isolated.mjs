import {chromium,expect} from '@playwright/test';
import {mkdirSync,writeFileSync,readFileSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {cleanupOwned} from './qa_layout_cleanup.mjs';
import {allowedUiWrite,ownedCreate,expectedApiStatus,ownedRectButtonName} from './check_qa_lay_009.mjs';
const base='https://staging.novapos.io.vn',expected='96ae374d2e4bf3696e320ccd0d3a5396d124ce04',pin=process.env.S2_STAGING_PIN;
if(!pin||process.env.POS_EXPECTED_COMMIT!==expected)throw Error('Private QA PIN and reviewed pinned SHA required; no request sent');
const output=process.argv[2]||'evidence/layout-009/BOUNDARY.json',dir=dirname(output),run='QA_BOUND_'+new Date().toISOString().replace(/\D/g,'');mkdirSync(dir,{recursive:true});
const r={run_id:run,checked_at:new Date().toISOString(),test_refs:['QA-LAY-009'],result:'BLOCKED',case_status:'Pending',scope:'Owned empty QA3 layout boundary branches; dynamic room dimensions, real mouse drops and keyboard edges; schema validation and observed out-of-canvas API acceptance. Full testcase Pending policy.',qa_sha:process.env.GITHUB_SHA,ci_run_id:process.env.GITHUB_RUN_ID,ci_run_attempt:process.env.GITHUB_RUN_ATTEMPT,secrets_recorded:false,token_recorded:false,grids:[],invalid:[],footprints:[],screenshots:[],ui_writes:[],api_writes:[],blocked_writes:[],issues:[],checks:{},cleanup_pass:false};
let token,area,table,browser,page,baseline,phase='PIN_AND_AUTH',cleaning=false,loginUsed=false,areaAttempted=false,tableAttempted=false,areaRejected=false,tableRejected=false;
const abort=new AbortController(),secretValues=[pin],areaKey=randomUUID(),tableKey=randomUUID();
const areaBody={name:'QA Boundary '+randomUUID().slice(0,8),sort_order:999};
const tableBody={code:'QL009'+randomUUID().replaceAll('-','').slice(0,6),seats:4,shape:'RECT',rotated:false,pos_x:2,pos_y:2};
const redact=s=>{for(const x of secretValues)if(x)s=s.split(x).join('<REDACTED>');return s.replace(/Bearer\s+\S+/gi,'Bearer <REDACTED>').replace(/eyJ[A-Za-z0-9_.-]+/g,'<REDACTED>');};
function save(){writeFileSync(output,redact(JSON.stringify(r,null,2)));}
function stage(s){phase=s;r.stage=s;save();console.log('[QA-LAY-009] '+s);}
function issue(code,observed={}){r.issues.push({code,phase,...observed});save();const e=Error(code);e.product=true;throw e;}
const identity=()=>({area_id:area?.id,table_id:table?.id,area_name:areaBody.name,table_code:tableBody.code});
const shape=t=>({id:t.id,code:t.code,seats:t.seats,area_id:t.area_id,pos_x:t.pos_x,pos_y:t.pos_y,rotated:t.rotated??false,shape:t.shape??'RECT'});
function same(a,b){if(JSON.stringify(a)!==JSON.stringify(b))throw Error('OWNED_SNAPSHOT_MISMATCH');}
function apiAllowed(path,method,body){
 if(['GET','HEAD','OPTIONS'].includes(method))return true;
 if(method==='POST'&&path==='/api/v1/auth/login')return phase==='PIN_AND_AUTH'&&body?.username==='qa3_admin'&&body?.password===pin;
 return expectedApiStatus({path,method,body,phase},identity())!==null;
}
async function request(path,method='GET',body,key){
 if(r.interrupted&&!cleaning){const e=Error('INTERRUPTED_NOT_SENT');e.notSent=true;throw e;}
 if(!apiAllowed(path,method,body))throw Error('API_WRITE_GUARD_DENIED');
 if(!cleaning&&method==='PATCH')await empty();
 const write=!['GET','HEAD','OPTIONS'].includes(method)&&path!=='/api/v1/auth/login'?{seq:r.api_writes.length+1,method,path,body,phase}:null;
 if(write){r.api_writes.push(write);save();}
 const res=await fetch(base+path,{method,redirect:'error',signal:cleaning?AbortSignal.timeout(15000):AbortSignal.any([abort.signal,AbortSignal.timeout(15000)]),headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{}),...(key?{'Idempotency-Key':key}:{})},body:body===undefined?undefined:JSON.stringify(body)});
 if(write){write.http=res.status;save();}
 const data=await res.json();
 if(method==='POST'&&[200,201].includes(res.status)){
  if(path==='/api/v1/areas')area=ownedCreate('area',data,identity());
  if(path==='/api/v1/tables')table=ownedCreate('table',data,identity());
  if(write&&['/api/v1/areas','/api/v1/tables'].includes(path)){write.identity_verified=true;write.resource_id=data.id;save();}
 }
 return {http:res.status,data,trace_seq:write?.seq};
}
async function api(path,method='GET',body,status=200,key){const x=await request(path,method,body,key);if(x.http!==status&&!(cleaning&&method==='POST'&&status===201&&x.http===200)){const e=Error('HTTP_STATUS_MISMATCH');e.http=x.http;throw e;}return x.data;}
const list=()=>api('/api/v1/tables');
async function empty(){const d=await api('/api/v1/tables/'+table.id);if(d.id!==table.id||d.code!==tableBody.code||d.area_id!==area.id||d.status!=='AVAILABLE'||d.current_session!==null||!Array.isArray(d.orders)||d.orders.length)throw Error('OWNED_IDENTITY_OR_OCCUPANCY_CHANGED');return d;}
async function layout(){await empty();const t=(await list()).find(t=>t.id===table.id);if(!t||t.code!==tableBody.code||t.area_id!==area.id||!Number.isInteger(t.pos_x)||!Number.isInteger(t.pos_y))throw Error('OWNED_LAYOUT_MISSING');return shape(t);}
async function snapshot(){return{tables:(await list()).filter(t=>t.id!==table?.id).map(shape).sort((a,b)=>a.id.localeCompare(b.id)),areas:(await api('/api/v1/areas')).filter(a=>a.is_active&&a.id!==area?.id).map(a=>({id:a.id,name:a.name,sort_order:a.sort_order,cols:a.cols,rows:a.rows,decor:a.decor??[]})).sort((a,b)=>a.id.localeCompare(b.id))};}
const button=()=>page.getByRole('button',{name:ownedRectButtonName(tableBody.code)});
async function selectArea(){const tab=page.getByRole('tab',{name:areaBody.name,exact:true});await expect(tab).toBeVisible();if(await tab.getAttribute('aria-selected')!=='true')await tab.click();await expect(tab).toHaveAttribute('aria-selected','true');}
async function reload(visible=true){await page.reload({waitUntil:'domcontentloaded'});await selectArea();if(visible)await expect(button()).toBeVisible();}
async function position(x,y){r.checkpoint='OWNED_RECT_BUTTON';save();await expect(button()).toHaveCount(1);r.checkpoint='OWNED_CSS_LEFT';save();await expect(button()).toHaveCSS('left',x*48+'px');r.checkpoint='OWNED_CSS_TOP';save();await expect(button()).toHaveCSS('top',y*48+'px');const s=await layout();if(s.pos_x!==x||s.pos_y!==y)issue('UI_API_POSITION_MISMATCH');return s;}
async function shot(stage,heading=false){const file=run+'_'+stage+'.png';await (heading?page.getByRole('heading',{name:'Sơ đồ nhà hàng',exact:true}):page.locator('[data-drop="canvas"]')).screenshot({path:join(dir,file)});r.screenshots.push({stage,file,sha256:createHash('sha256').update(readFileSync(join(dir,file))).digest('hex')});save();}
async function place(x,y){await empty();await api('/api/v1/tables/'+table.id,'PATCH',{pos_x:x,pos_y:y});await reload();return position(x,y);}
async function restorePosition(){const x=await request('/api/v1/tables/'+table.id,'PATCH',{pos_x:2,pos_y:2});if(x.http!==200)throw Error('OWNED_RESTORE_HTTP_FAILED');const s=await layout();if(s.pos_x!==2||s.pos_y!==2)throw Error('OWNED_RESTORE_POSITION_FAILED');return{restore_seq:x.trace_seq,restored_snapshot:s,restored:true};}
async function dragOutside(edge){
 const canvas=page.locator('[data-drop="canvas"]');await canvas.scrollIntoViewIfNeeded();const c=await canvas.boundingBox(),b=await button().boundingBox();if(!c||!b)throw Error('CANVAS_GEOMETRY_MISSING');
 const target={left:[c.x-12,c.y+c.height/2],right:[c.x+c.width+12,c.y+c.height/2],top:[c.x+c.width/2,c.y-12],bottom:[c.x+c.width/2,c.y+c.height+12]}[edge];
 const start=[b.x+b.width/2,b.y+b.height/2];
 const hit=await page.evaluate(({start,target,code})=>{const a=document.elementFromPoint(...start)?.closest('button'),t=document.elementFromPoint(...target);return{start_hit:!!a?.getAttribute('aria-label')?.includes(code),target_hit:!!t,in_viewport:target[0]>=0&&target[1]>=0&&target[0]<innerWidth&&target[1]<innerHeight};},{start,target,code:tableBody.code});if(!hit.start_hit||!hit.target_hit||!hit.in_viewport)throw Error('DRAG_HIT_TARGET_NOT_ESTABLISHED');
 const before=await layout(),n=r.ui_writes.length+r.blocked_writes.length;await page.mouse.move(...start);await page.mouse.down();
 try{await page.mouse.move(target[0],target[1],{steps:12});await expect(page.locator('.nova-layout-ghost')).toBeVisible();const zone=await page.evaluate(([x,y])=>document.elementFromPoint(x,y)?.closest('[data-drop]')?.getAttribute('data-drop')??null,target);if(zone!==null)throw Error('OUTSIDE_DROP_TARGET_NOT_NEUTRAL');await page.mouse.up();await expect(page.locator('.nova-layout-ghost')).toHaveCount(0);await page.waitForTimeout(150);const after=await position(before.pos_x,before.pos_y);if(JSON.stringify(after)!==JSON.stringify(before))issue('OUTSIDE_DROP_CHANGED_POSITION',{edge});if(r.ui_writes.length+r.blocked_writes.length!==n)issue('OUTSIDE_DROP_SENT_WRITE',{edge});return{edge,before,after,ui_write_count:0,zone,...hit,drag_active:true,drop_delivered:true};}finally{await page.mouse.up().catch(()=>{});}
}
process.on('SIGTERM',()=>{r.interrupted=true;abort.abort();save();process.exitCode=1;if(!cleaning)void browser?.close().catch(()=>{});});
try{
 const v=await api('/version');r.build_before=v.commit;if(v.environment!=='staging'||v.commit!==expected)throw Error('PIN_MISMATCH');
 const auth=await api('/api/v1/auth/login','POST',{username:'qa3_admin',password:pin});if(auth.staff?.role!=='SUPERVISOR'||auth.staff?.outlet_id!=='bf3373d1-afba-406a-8b5c-edbe5b076a67'||!auth.access_token)throw Error('QA_AUTH_IDENTITY_MISMATCH');token=auth.access_token;secretValues.push(token);baseline=await snapshot();
 stage('OWNED_FIXTURE');writeFileSync(join(dir,'PRIVATE_RECOVERY.json'),JSON.stringify({areaKey,tableKey,areaBody,tableBody}),{mode:0o600});areaAttempted=true;
 try{area=await api('/api/v1/areas','POST',areaBody,201,areaKey);}catch(e){areaRejected=e.notSent||[400,401,403,422].includes(e.http);throw e;}
 tableBody.area_id=area.id;writeFileSync(join(dir,'PRIVATE_RECOVERY.json'),JSON.stringify({areaKey,tableKey,areaBody,tableBody}),{mode:0o600});tableAttempted=true;
 try{table=await api('/api/v1/tables','POST',tableBody,201,tableKey);}catch(e){tableRejected=e.notSent||[400,401,403,422].includes(e.http);throw e;}
 r.fixture={area_id:area.id,area_name:areaBody.name,table_id:table.id,table_code:tableBody.code};save();await empty();
 browser=await chromium.launch({headless:true});const context=await browser.newContext({viewport:{width:1920,height:1400},serviceWorkers:'block'});page=await context.newPage();page.setDefaultTimeout(15000);
 await context.route('**/*',async route=>{try{const q=route.request();if(['GET','HEAD','OPTIONS'].includes(q.method()))return route.continue();let body;try{body=q.postDataJSON();}catch{}const ownPage=q.frame().page()===page;
  if(ownPage&&phase==='UI_LOGIN'&&!loginUsed&&q.method()==='POST'&&q.url()===base+'/api/v1/auth/login'&&body?.username==='qa3_admin'&&body?.password===pin&&Object.keys(body).every(k=>['username','password'].includes(k))){loginUsed=true;const response=await route.fetch({maxRetries:0,maxRedirects:0,timeout:15000});if(response.status()!==200)throw Error('UI_LOGIN_FAILED');return route.fulfill({response});}
  const write={method:q.method(),url:q.url(),body};if(!r.interrupted&&ownPage&&phase==='POSITIVE_CONTROL'&&r.ui_writes.length===0&&allowedUiWrite(write,table)){r.ui_writes.push(write);save();await empty();const response=await route.fetch({maxRetries:0,maxRedirects:0,timeout:15000});write.http=response.status();save();return route.fulfill({response});}
  r.blocked_writes.push({method:q.method(),path:new URL(q.url()).pathname,phase});save();return route.abort('blockedbyclient');
 }catch{r.error='BROWSER_ROUTE_CHECK_FAILED';save();await route.abort('failed').catch(()=>{});}});
 stage('UI_LOGIN');await page.goto(base+'/login',{waitUntil:'domcontentloaded'});await page.locator('input[name="username"]').fill('qa3_admin');await page.locator('input[name="password"]').fill(pin);const login=page.waitForResponse(x=>x.url()===base+'/api/v1/auth/login'&&x.request().method()==='POST');login.catch(()=>{});await page.getByRole('button',{name:'Đăng nhập',exact:true}).click();expect((await login).status()).toBe(200);await expect(page).not.toHaveURL(/\/login(?:[/?#]|$)/);
 stage('READ_ONLY_UI');await page.goto(base+'/admin/layout',{waitUntil:'domcontentloaded'});await expect(page.getByRole('heading',{name:'Sơ đồ nhà hàng',exact:true})).toBeVisible();await selectArea();await position(2,2);
 stage('POSITIVE_CONTROL');r.positive_control={before:await layout()};const canvas=await page.locator('[data-drop="canvas"]').boundingBox(),box=await button().boundingBox();if(!canvas||!box)throw Error('CANVAS_MISSING');const unit=canvas.width/20;const response=page.waitForResponse(x=>x.url()===base+'/api/v1/tables/'+table.id&&x.request().method()==='PATCH');response.catch(()=>{});await page.mouse.move(box.x+box.width/2,box.y+box.height/2);await page.mouse.down();await page.mouse.move(canvas.x+4*unit+box.width/2,canvas.y+3*unit+box.height/2,{steps:12});await page.mouse.up();r.positive_control.http=(await response).status();expect(r.positive_control.http).toBe(200);r.positive_control.after=await position(4,3);save();
 for(const [cols,rows] of [[20,12],[23,15]]){
  stage('GRID_'+cols+'_'+rows);if(cols===23){await empty();await api('/api/v1/areas/'+area.id,'PATCH',{cols:23,rows:15});}
  const current=(await api('/api/v1/areas')).find(a=>a.id===area.id);if(current?.cols!==cols||current?.rows!==rows)throw Error('AREA_DIMENSIONS_MISMATCH');
  const g={cols,rows,max_x:cols-2,max_y:rows-2,outside:[],arrows:[],completed:false};r.grids.push(g);await place(2,2);
  for(const edge of ['left','right','top','bottom']){g.outside.push(await dragOutside(edge));save();}
  for(const [x,y,entries] of [[0,0,[['left','ArrowLeft'],['top','ArrowUp']]],[cols-2,rows-2,[['right','ArrowRight'],['bottom','ArrowDown']]]]){
   await place(x,y);for(const [edge,key] of entries){const before=await layout(),n=r.ui_writes.length;await button().click();await expect(button()).toHaveAttribute('aria-pressed','true');await page.keyboard.press(key);await page.waitForTimeout(150);const after=await position(x,y);same(before,after);if(r.ui_writes.length!==n||r.blocked_writes.length)issue('BOUNDARY_KEY_SENT_WRITE',{edge});g.arrows.push({edge,before,after,ui_write_count:0});save();}
  }
  g.completed=true;await shot('grid'+cols);save();
 }
 stage('API_SCHEMA_REJECTIONS');await place(2,2);
 for(const axis of ['pos_x','pos_y'])for(const value of [-1,1001]){const before=await layout(),x=await request('/api/v1/tables/'+table.id,'PATCH',{[axis]:value});const item={axis,value,http:x.http,trace_seq:x.trace_seq,unchanged:false};r.invalid.push(item);save();if(x.http!==422)issue('INVALID_COORDINATE_NOT_REJECTED',{axis,value,http:x.http});same(await layout(),before);item.unchanged=true;save();}
 stage('API_SCHEMA_EXTREME_OBSERVATION');r.schema_extreme={restored:false};
 try{const ext=await request('/api/v1/tables/'+table.id,'PATCH',{pos_x:1000,pos_y:1000});Object.assign(r.schema_extreme,{http:ext.http,trace_seq:ext.trace_seq});save();if(ext.http!==200)issue('PINNED_SCHEMA_EXTREME_CHANGED',{http:ext.http});r.schema_extreme.snapshot=await layout();await reload(false);const count=await button().count();if(count!==1)issue('OWNED_TABLE_DOM_COUNT_MISMATCH',{count});
  const cb=await page.locator('[data-drop="canvas"]').boundingBox(),tb=await button().boundingBox();if(!cb||!tb)throw Error('OWNED_DOM_GEOMETRY_MISSING');const left=tb.x-cb.x,top=tb.y-cb.y;r.schema_extreme.dom={count,identity:(await button().getAttribute('aria-label'))?.includes(tableBody.code)===true,relative_left:left,relative_top:top,width:tb.width,height:tb.height,canvas_width:cb.width,canvas_height:cb.height,outside_canvas:left>=cb.width||top>=cb.height||left+tb.width<=0||top+tb.height<=0};save();await shot('outside_canvas_probe');
 }finally{Object.assign(r.schema_extreme,await restorePosition());save();await reload();}
 stage('API_FOOTPRINT_OBSERVATIONS');
 for(const [shapeName,seats,rotated,w,h] of [['RECT',4,false,2,2],['RECT',10,false,6,2],['RECT',10,true,2,6],['ROUND',12,false,4,4],['STOOL',1,false,1,1]]){
  const p={shape:shapeName,seats,rotated,w,h,restored:false};r.footprints.push(p);
  for(const [kind,x,y] of [['edge',23-w,15-h],['out_x',24-w,15-h],['out_y',23-w,16-h]]){p[kind]={restored:false};try{const response=await request('/api/v1/tables/'+table.id,'PATCH',{shape:shapeName,seats,rotated,pos_x:x,pos_y:y});Object.assign(p[kind],{http:response.http,trace_seq:response.trace_seq});save();if(response.http!==200)issue('PINNED_FOOTPRINT_OBSERVATION_CHANGED',{http:response.http});const s=await layout();if(s.shape!==shapeName||s.seats!==seats||s.rotated!==rotated||s.pos_x!==x||s.pos_y!==y)issue('FOOTPRINT_API_MISMATCH');p[kind].snapshot=s;save();}finally{Object.assign(p[kind],await restorePosition());save();}}
  p.restored=['edge','out_x','out_y'].every(k=>p[k].restored===true);save();
 }
 await api('/api/v1/tables/'+table.id,'PATCH',{shape:'RECT',seats:4,rotated:false,pos_x:2,pos_y:2});await empty();same(await snapshot(),baseline);r.checks={other_layouts_unchanged:true,no_session_order_payment:true,only_owned_writes:r.blocked_writes.length===0};r.policy_gap='RFI-LDK-03: API accepts schema-valid positions outside area.cols/rows; UI blocks/clamps by actual area footprint. Expected no-unreachable-position policy requires decision; do not upgrade full testcase.';save();
}catch(e){r.error='EXECUTION_CHECK_FAILED_AT_'+phase;if(Number.isInteger(e.http))r.error_http=e.http;if(e.product||r.issues.length)r.result='FAILED';}
finally{
 cleaning=true;stage('OWNED_CLEANUP');
 try{const c=await cleanupOwned({area,table,areaAttempted,tableAttempted,areaRejected,tableRejected,areaBody,tableBody,areaKey,tableKey,api,list});r.cleanup={...c,errors:c.errors.map(()=> 'OWNED_CLEANUP_CHECK_FAILED')};r.cleanup_pass=c.table_inactive===true&&c.area_inactive===true&&c.errors.length===0;if(baseline)same(await snapshot(),baseline);if(page&&!page.isClosed()){await page.reload({waitUntil:'domcontentloaded'});await expect(page.getByRole('heading',{name:'Sơ đồ nhà hàng',exact:true})).toBeVisible();await expect(page.getByRole('tab',{name:areaBody.name,exact:true})).toHaveCount(0);await shot('cleanup',true);}}catch{r.cleanup_error='OWNED_CLEANUP_OR_FOREIGN_SNAPSHOT_FAILED';r.cleanup_pass=false;}
 try{r.build_after=(await api('/version')).commit;r.build_stable=r.build_before===expected&&r.build_after===expected;}catch{r.build_stable=false;}
 await browser?.close().catch(()=>{});
 if(!r.error&&!r.cleanup_error&&!r.interrupted&&r.cleanup_pass&&r.build_stable&&r.grids.length===2&&r.invalid.length===4&&r.footprints.length===5&&r.blocked_writes.length===0)r.result='PARTIAL';
 save();console.log('[QA-LAY-009] '+JSON.stringify({run_id:run,result:r.result,case_status:r.case_status,grids:r.grids.map(g=>({cols:g.cols,rows:g.rows,outside:g.outside.length,arrows:g.arrows.length,completed:g.completed})),invalid:r.invalid.length,footprints:r.footprints.length,cleanup_pass:r.cleanup_pass,build_stable:r.build_stable,error:r.error}));if(r.result!=='PARTIAL')process.exitCode=1;
}
