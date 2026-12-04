import {chromium,expect} from '@playwright/test';
import {mkdirSync,writeFileSync,readFileSync} from 'node:fs';
import {dirname,join,basename} from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {cleanupOwned} from './qa_layout_cleanup.mjs';

const base='https://staging.novapos.io.vn';
const expected=process.env.POS_EXPECTED_COMMIT;
const pin=process.env.S2_STAGING_PIN;
if(!pin||! /^[a-f0-9]{40}$/.test(expected||''))throw Error('Private PIN and full expected application SHA required; no request sent');
const output=process.argv[2]||'evidence/layout-004-005/LAYOUT.json';
mkdirSync(dirname(output),{recursive:true});
const run='QA_LAYOUT_'+new Date().toISOString().replace(/\D/g,'');
const report={run_id:run,checked_at:new Date().toISOString(),result:'FAILED',test_refs:['QA-LAY-004','QA-LAY-005'],
 scope:'Owned QA3 empty table: real UI mouse drag, auto-save, reload and independently authenticated browser context; UI/API reconciliation and owned soft-delete cleanup. No session, order or payment writes.',
 qa_sha:process.env.GITHUB_SHA,ci_run_id:process.env.GITHUB_RUN_ID,ci_run_attempt:process.env.GITHUB_RUN_ATTEMPT,
 secrets_recorded:false,token_recorded:false,independent_logins:0,cases:{},checks:{},screenshots:[],ui_writes:[],cleanup_pass:false,cleanup:{}};
let token,area,table,browser,pageA,pageB,baseline,createAreaAttempted=false,createTableAttempted=false;
let areaRejected=false,tableRejected=false;
const areaBody={name:'QA Layout '+run.slice(-17)+' '+randomUUID().slice(0,6),sort_order:999};
const tableBody={code:'QA-LAY-'+run.slice(-17)+'-'+randomUUID().slice(0,4),seats:4,pos_x:2,pos_y:2};
const areaKey=randomUUID(),tableKey=randomUUID();
const secretValues=[pin];
const safe=x=>{let s=String(x);for(const v of secretValues)if(v)s=s.split(v).join('<REDACTED>');return s.replace(/Bearer\s+\S+/gi,'Bearer <REDACTED>').replace(/eyJ[A-Za-z0-9_.-]+/g,'<REDACTED>');};
function save(){writeFileSync(output,safe(JSON.stringify(report,null,2)));}
function stage(s){report.stage=s;save();console.log('[QA-LAYOUT] '+s);}
async function api(path,method='GET',body,ok=200,key){
 const response=await fetch(base+path,{method,signal:AbortSignal.timeout(15000),headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{}),...(key?{'Idempotency-Key':key}:{})},body:body===undefined?undefined:JSON.stringify(body)});
 if(response.status!==ok){const e=Error(`${method} ${path}: HTTP ${response.status}; expected ${ok}`);e.http=response.status;throw e;}
 return response.status===204?null:response.json();
}
const list=()=>api('/api/v1/tables');
const detail=()=>api('/api/v1/tables/'+table.id);
const shape=t=>({id:t.id,code:t.code,seats:t.seats,area_id:t.area_id,pos_x:t.pos_x,pos_y:t.pos_y});
const layouts=ts=>ts.filter(t=>t.id!==table?.id).map(shape).sort((a,b)=>a.id.localeCompare(b.id));
function empty(d){expect(d.id).toBe(table.id);expect(d.code).toBe(tableBody.code);expect(d.area_id).toBe(area.id);expect(d.status).toBe('AVAILABLE');expect(d.current_session).toBeNull();expect(d.orders).toEqual([]);}
async function screenshot(page,label){
 const file=run+'_'+label+'.png';
 // Only the owned area's canvas is captured, without auth or unrelated table data.
 await page.locator('[data-drop="canvas"]').screenshot({path:join(dirname(output),file)});
 report.screenshots.push({stage:label,file,sha256:createHash('sha256').update(readFileSync(join(dirname(output),file))).digest('hex')});save();
}
async function selectArea(page){
 const tab=page.getByRole('tab',{name:areaBody.name,exact:true});await expect(tab).toBeVisible();
 if(await tab.getAttribute('aria-selected')!=='true')await tab.click();
 await expect(tab).toHaveAttribute('aria-selected','true');
 await expect(page.locator('[data-drop="canvas"]')).toHaveAttribute('aria-label','Mặt bằng '+areaBody.name);
}
async function login(){
 const ctx=await browser.newContext({viewport:{width:1440,height:1000}});const page=await ctx.newPage();page.setDefaultTimeout(15000);
 await page.goto(base+'/login',{waitUntil:'domcontentloaded'});
 await page.locator('input[name="username"]').fill('qa3_admin');await page.locator('input[name="password"]').fill(pin);
 const response=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/v1/auth/login'&&r.request().method()==='POST');
 await page.getByRole('button',{name:'Đăng nhập',exact:true}).click();expect((await response).status()).toBe(200);
 await expect(page).toHaveURL(/\/tables(?:[/?#]|$)/);report.independent_logins++;
 await page.route('**/api/**',async route=>{
  const r=route.request(),path=new URL(r.url()).pathname;
  if(['GET','HEAD','OPTIONS'].includes(r.method()))return route.continue();
  let body;try{body=r.postDataJSON();}catch{}
  if(r.method()==='PATCH'&&path==='/api/v1/tables/'+table.id&&body?.area_id===area.id&&Number.isInteger(body.pos_x)&&Number.isInteger(body.pos_y)&&Object.keys(body).every(k=>['area_id','pos_x','pos_y'].includes(k)))return route.continue();
  report.ui_writes.push({method:r.method(),path,http:'BLOCKED'});await route.abort('blockedbyclient');
 });
 page.on('response',r=>{const request=r.request();if(!['GET','HEAD','OPTIONS'].includes(request.method()))report.ui_writes.push({method:request.method(),path:new URL(r.url()).pathname,http:r.status()});});
 await page.goto(base+'/admin/layout',{waitUntil:'domcontentloaded'});await expect(page.getByRole('heading',{name:'Sơ đồ nhà hàng',exact:true})).toBeVisible();await selectArea(page);return page;
}
const ownedButton=p=>p.getByRole('button',{name:`Bàn ${tableBody.code}, 4 chỗ`,exact:true});
async function position(page,x,y){
 await expect(ownedButton(page)).toHaveCount(1);
 await expect(ownedButton(page)).toHaveCSS('left',`${x*48}px`);await expect(ownedButton(page)).toHaveCSS('top',`${y*48}px`);
 const t=(await list()).find(t=>t.id===table.id);expect(t).toBeTruthy();expect(t.pos_x).toBe(x);expect(t.pos_y).toBe(y);return t;
}
async function drag(page,x,y){
 const board=page.locator('[data-drop="canvas"]');await board.scrollIntoViewIfNeeded();
 const b=await ownedButton(page).boundingBox(),c=await board.boundingBox();expect(b).toBeTruthy();expect(c).toBeTruthy();
 const wait=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/v1/tables/'+table.id&&r.request().method()==='PATCH');
 await page.mouse.move(b.x+b.width/2,b.y+b.height/2);await page.mouse.down();
 await page.mouse.move(c.x+x*48+b.width/2,c.y+y*48+b.height/2,{steps:12});await page.mouse.up();
 expect((await wait).status()).toBe(200);await position(page,x,y);empty(await detail());
}
process.on('SIGTERM',()=>{report.interrupted=true;save();process.exitCode=1;});
try{
 stage('PIN_BUILD');const v=await api('/version');report.build_before=v.commit;expect(v.environment).toBe('staging');expect(v.commit).toBe(expected);
 const auth=await api('/api/v1/auth/login','POST',{username:'qa3_admin',password:pin});token=auth.access_token;secretValues.push(token);expect(auth.staff.role).toBe('SUPERVISOR');expect(auth.staff.outlet_id).toBe('bf3373d1-afba-406a-8b5c-edbe5b076a67');report.outlet_id=auth.staff.outlet_id;
 baseline=await list();
 stage('OWNED_FIXTURES');report.fixture={area_name:areaBody.name,table_code:tableBody.code};save();createAreaAttempted=true;
 try{area=await api('/api/v1/areas','POST',areaBody,201,areaKey);}catch(e){areaRejected=!!e.http&&e.http<500;throw e;}
 report.fixture.area_id=area.id;save();tableBody.area_id=area.id;createTableAttempted=true;
 try{table=await api('/api/v1/tables','POST',tableBody,201,tableKey);}catch(e){tableRejected=!!e.http&&e.http<500;throw e;}
 report.fixture.table_id=table.id;save();empty(await detail());
 browser=await chromium.launch({headless:true});pageA=await login();
 stage('QA_LAY_004_SAVE_RELOAD_SECOND_LOGIN');await drag(pageA,4,3);const saved=shape(await position(pageA,4,3));await screenshot(pageA,'saved');
 await pageA.reload({waitUntil:'domcontentloaded'});await selectArea(pageA);const reloaded=shape(await position(pageA,4,3));await screenshot(pageA,'reload');
 pageB=await login();const second=shape(await position(pageB,4,3));await screenshot(pageB,'second_context');
 expect((await list()).filter(t=>t.id===table.id||t.code===tableBody.code)).toHaveLength(1);
 report.cases['QA-LAY-004']={result:'PASSED',checks:{saved:true,reload:true,independent_context:true,no_duplicate:true},snapshots:{saved,reload:reloaded,second_context:second},contexts:'Two separate Chromium contexts, independent UI login; same QA machine, no second physical device claimed'};
 stage('QA_LAY_005_MOUSE_MOVE_SAME_AREA');const before=await position(pageA,4,3);await drag(pageA,7,4);const after=await position(pageA,7,4);
 expect({...shape(before),pos_x:7,pos_y:4}).toEqual(shape(after));await screenshot(pageA,'moved');empty(await detail());
 report.cases['QA-LAY-005']={result:'PASSED',checks:{mouse_drag:true,same_id:true,same_area:true,only_position_changed:true,no_session_order_payment:true},before:shape(before),after:shape(after)};
 expect(layouts(await list())).toEqual(layouts(baseline));report.checks.other_layouts_unchanged=true;
 expect(report.ui_writes).toHaveLength(2);expect(report.ui_writes.every(w=>w.method==='PATCH'&&w.path==='/api/v1/tables/'+table.id&&w.http===200)).toBe(true);report.checks.only_expected_ui_writes=true;
}catch(error){report.error=safe(error.message);}
finally{
 stage('OWNED_CLEANUP');
 try{
  report.cleanup=await cleanupOwned({area,table,areaAttempted:createAreaAttempted,tableAttempted:createTableAttempted,areaRejected,tableRejected,areaBody,tableBody,areaKey,tableKey,api,list});
  if(report.cleanup.errors.length)report.cleanup_error=safe(report.cleanup.errors.join('; '));
  if(pageA){await pageA.reload({waitUntil:'domcontentloaded'});await expect(pageA.getByRole('tab').first()).toBeVisible();await expect(pageA.getByRole('tab',{name:areaBody.name,exact:true})).toHaveCount(0);const file=run+'_cleanup.png';await pageA.getByRole('heading',{name:'Sơ đồ nhà hàng',exact:true}).screenshot({path:join(dirname(output),file)});report.screenshots.push({stage:'cleanup',file,sha256:createHash('sha256').update(readFileSync(join(dirname(output),file))).digest('hex')});}
  if(baseline)expect(layouts(await list())).toEqual(layouts(baseline));
  report.cleanup_pass=report.cleanup.table_inactive===true&&report.cleanup.area_inactive===true;
 }catch(error){report.cleanup_error=safe(error.message);}
 try{report.build_after=(await api('/version')).commit;report.build_stable=report.build_before===expected&&report.build_after===expected;}catch{report.build_stable=false;}
 await browser?.close().catch(()=>{});
 if(!report.error&&!report.cleanup_error&&!report.interrupted&&report.cleanup_pass&&report.build_stable&&Object.keys(report.cases).length===2)report.result='PASSED';
 save();console.log('[QA-LAYOUT] '+JSON.stringify({run_id:run,result:report.result,cases:report.cases,cleanup_pass:report.cleanup_pass,build_stable:report.build_stable,error:report.error,cleanup_error:report.cleanup_error}));
 if(report.result!=='PASSED')process.exitCode=1;
}
