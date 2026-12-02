import {chromium,expect} from '@playwright/test';
import {mkdirSync,writeFileSync,readFileSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {cleanupOwned} from './qa_layout_cleanup.mjs';
import {allowedPositionWrite,reconciledBeforeRetry,definitiveCreateRejection,ownedLayoutSnapshot} from './check_qa_lay_016.mjs';

const base='https://staging.novapos.io.vn',pin=process.env.S2_STAGING_PIN,expected=process.env.POS_EXPECTED_COMMIT;
const allowedBuilds=['81a2849f822c887fc0863de17b37ffb5bdcecc64'];
if(!pin||!allowedBuilds.includes(expected))throw Error('Private QA PIN and reviewed pinned SHA required; no request sent');
const output=process.argv[2]||'evidence/layout-recovery-016/RECOVERY.json',dir=dirname(output),run='QA_REC_'+new Date().toISOString().replace(/\D/g,'');
mkdirSync(dir,{recursive:true});
const r={run_id:run,checked_at:new Date().toISOString(),test_refs:['QA-LAY-016'],result:'BLOCKED',scope:'Owned empty QA3 table: before-send browser failure, post-commit response loss, real automatic retry observation and user reload/retry. Browser reads distinguished from runner reads. No session/order/payment writes.',qa_sha:process.env.GITHUB_SHA,ci_run_id:process.env.GITHUB_RUN_ID,ci_run_attempt:process.env.GITHUB_RUN_ATTEMPT,secrets_recorded:false,token_recorded:false,branches:{before_send:{result:'BLOCKED',blocked_reason:'NOT_STARTED'},after_commit:{result:'BLOCKED',blocked_reason:'PREREQUISITE_NOT_ESTABLISHED'}},checks:{},screenshots:[],ui_writes:[],blocked_writes:[],cleanup_pass:false};
let token,area,table,browser,page,baseline,phase='read_only',readBranch,loginAttempts=0,seq=0,cleaning=false,areaAttempted=false,tableAttempted=false,areaRejected=false,tableRejected=false;
const pendingReads=new Set(),readStarts=new WeakMap(),abort=new AbortController(),secretValues=[pin];
const areaBody={name:'QA Recovery '+randomUUID().slice(0,8),sort_order:999};
const tableBody={code:'QR016'+randomUUID().replaceAll('-','').slice(0,6),seats:4,pos_x:2,pos_y:2};
const areaKey=randomUUID(),tableKey=randomUUID();
const safe=value=>{let s=String(value);for(const v of secretValues)if(v)s=s.split(v).join('<REDACTED>');return s.replace(/Bearer\s+\S+/gi,'Bearer <REDACTED>').replace(/eyJ[A-Za-z0-9_.-]+/g,'<REDACTED>');};
const shape=t=>({id:t.id,code:t.code,seats:t.seats,area_id:t.area_id,pos_x:t.pos_x,pos_y:t.pos_y,rotated:t.rotated??false});
const save=()=>writeFileSync(output,safe(JSON.stringify(r,null,2)));
function stage(s){r.stage=s;save();console.log('[QA-LAY-016] '+s);}
function event(b,kind,extra={}){const e={seq:++seq,kind,...extra};b.timeline.push(e);save();return e;}
async function api(path,method='GET',body,status=200,key){
 if(r.interrupted&&!cleaning){const e=Error('Interrupted; no request sent');e.notSent=true;throw e;}
 const signal=cleaning?AbortSignal.timeout(15000):AbortSignal.any([abort.signal,AbortSignal.timeout(15000)]);
 const res=await fetch(base+path,{method,signal,redirect:'error',headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{}),...(key?{'Idempotency-Key':key}:{})},body:body===undefined?undefined:JSON.stringify(body)});
 const recoveredCreate=cleaning&&method==='POST'&&status===201&&['/api/v1/areas','/api/v1/tables'].includes(path)&&res.status===200;
 if(res.status!==status&&!recoveredCreate){const e=Error(method+' '+path+': HTTP '+res.status+' expected '+status);e.http=res.status;throw e;}
 return res.status===204?null:res.json();
}
const list=()=>api('/api/v1/tables');
const detail=()=>api('/api/v1/tables/'+table.id);
async function empty(){const d=await detail();if(d.id!==table.id||d.code!==tableBody.code||d.area_id!==area.id||d.status!=='AVAILABLE'||d.current_session!==null||!Array.isArray(d.orders)||d.orders.length!==0)throw Error('OWNED_FIXTURE_IDENTITY_OR_OCCUPANCY_CHANGED');return d;}
async function layout(){return ownedLayoutSnapshot(await list(),await empty(),table);}
async function snapshot(){return{tables:(await list()).filter(t=>t.id!==table?.id).map(shape).sort((a,b)=>a.id.localeCompare(b.id)),areas:(await api('/api/v1/areas')).filter(a=>a.is_active&&a.id!==area?.id).map(a=>({id:a.id,name:a.name,sort_order:a.sort_order,decor:a.decor??[]})).sort((a,b)=>a.id.localeCompare(b.id))};}
function compare(a,b){if(JSON.stringify(a)!==JSON.stringify(b))throw Error('Unrelated layout snapshot changed; foreign records omitted');}
const button=()=>page.getByRole('button',{name:'Bàn '+tableBody.code+', 4 chỗ',exact:true});
async function uiPosition(x,y){await expect(button()).toHaveCount(1);await expect(button()).toHaveCSS('left',x*48+'px');await expect(button()).toHaveCSS('top',y*48+'px');}
async function reload(){await page.reload({waitUntil:'domcontentloaded'});const tab=page.getByRole('tab',{name:areaBody.name,exact:true});await expect(tab).toBeVisible();if(await tab.getAttribute('aria-selected')!=='true')await tab.click();await expect(tab).toHaveAttribute('aria-selected','true');await expect(button()).toBeVisible();}
async function screenshot(stage,withError=false){
 const file=run+'_'+stage+'.png';
 if(withError){await page.screenshot({path:join(dir,file),mask:[page.locator('.nova-layout-tabs'),page.locator('.nova-layout-side'),page.locator('.nova-sidebar'),page.locator('.nova-topbar')],maskColor:'#dedede'});}
 else await page.locator('[data-drop="canvas"]').screenshot({path:join(dir,file)});
 r.screenshots.push({stage,file,sha256:createHash('sha256').update(readFileSync(join(dir,file))).digest('hex')});save();
}
async function noDuplicate(){const ts=await list();expect(ts.filter(t=>t.id===table.id||t.code===tableBody.code)).toHaveLength(1);}
async function key(key){await button().click();await expect(button()).toHaveAttribute('aria-pressed','true');await button().focus();await page.keyboard.press(key);}
async function waitError(b){await expect(page.locator('.nova-toast--error')).toContainText(/Không thể kết nối|phản hồi quá chậm|ngoại tuyến/);b.error_text=await page.locator('.nova-toast--error').innerText();await expect(page.locator('.nova-toast--success')).toHaveCount(0);b.checks.error_visible=true;}
async function recordRead(res,start){
 try{if(res.status()!==200)return;const data=await res.json(),t=Array.isArray(data)?data.find(t=>t.id===table.id):data;if(t?.id===table.id)event(start.branch,'browser_read',{start_seq:start.seq,http:200,table:shape(t)});}catch{/* response may have been aborted by the fault */}
}
process.on('SIGTERM',()=>{r.interrupted=true;abort.abort();save();process.exitCode=1;if(!cleaning)void browser?.close().catch(()=>{});});
try{
 stage('VERIFY_PIN_AND_AUTH');const v=await api('/version');r.build_before=v.commit;expect(v.environment).toBe('staging');expect(v.commit).toBe(expected);
 const auth=await api('/api/v1/auth/login','POST',{username:'qa3_admin',password:pin});token=auth.access_token;expect(token).toBeTruthy();secretValues.push(token);expect(auth.staff.role).toBe('SUPERVISOR');expect(auth.staff.outlet_id).toBe('bf3373d1-afba-406a-8b5c-edbe5b076a67');r.outlet_id=auth.staff.outlet_id;
 baseline=await snapshot();stage('CREATE_OWNED_EMPTY_FIXTURE');
 writeFileSync(join(dir,'PRIVATE_RECOVERY.json'),JSON.stringify({areaKey,tableKey,areaBody,tableBody}),{mode:0o600});
 areaAttempted=true;try{area=await api('/api/v1/areas','POST',areaBody,201,areaKey);}catch(e){areaRejected=e.notSent||definitiveCreateRejection(e.http);throw e;}
 tableBody.area_id=area.id;
 writeFileSync(join(dir,'PRIVATE_RECOVERY.json'),JSON.stringify({areaKey,tableKey,areaBody,tableBody}),{mode:0o600});
 tableAttempted=true;try{table=await api('/api/v1/tables','POST',tableBody,201,tableKey);}catch(e){tableRejected=e.notSent||definitiveCreateRejection(e.http);throw e;}
 r.fixture={area_id:area.id,area_name:areaBody.name,table_id:table.id,table_code:tableBody.code};save();await empty();
 browser=await chromium.launch({headless:true});const context=await browser.newContext({viewport:{width:1440,height:1000},serviceWorkers:'block'});page=await context.newPage();page.setDefaultTimeout(15000);
 await context.route('**/*',async route=>{
  try{
  const q=route.request(),url=new URL(q.url()),path=url.pathname;
  if(['GET','HEAD','OPTIONS'].includes(q.method()))return route.continue();
  let body;try{body=q.postDataJSON();}catch{}
  const ownPage=q.frame().page()===page;
  if(ownPage&&phase==='login'&&loginAttempts===0&&url.origin===base&&!url.search&&path==='/api/v1/auth/login'&&q.method()==='POST'&&body?.username==='qa3_admin'&&body?.password===pin&&Object.keys(body).every(k=>['username','password'].includes(k))){loginAttempts++;const response=await route.fetch({maxRetries:0,maxRedirects:0,timeout:15000});expect(response.status()).toBe(200);return route.fulfill({response});}
  const x=3,y=phase==='after_commit'?3:2;
  if(r.interrupted||!ownPage||!['before_send','user_retry','after_commit'].includes(phase)||!allowedPositionWrite({method:q.method(),url:q.url(),path,body},table,x,y)){
   r.blocked_writes.push({method:q.method(),path});save();return route.abort('blockedbyclient');
  }
  const b=r.branches[phase==='user_retry'?'before_send':phase],ev=event(b,'patch_attempt');
  const write={method:q.method(),url:q.url(),path,phase,seq:ev.seq,pos_x:body.pos_x,pos_y:body.pos_y};r.ui_writes.push(write);save();
  if(phase==='user_retry'){
   await empty();write.forwarded=true;save();const response=await route.fetch({maxRetries:0,maxRedirects:0,timeout:15000});write.http=response.status();save();return route.fulfill({response});
  }
  const a={seq:ev.seq,forwarded:false};b.attempts.push(a);save();
  if(b.attempts.length>2){r.blocked_writes.push({method:q.method(),path,reason:'retry limit'});save();return route.abort('blockedbyclient');}
  if(phase==='after_commit'&&b.attempts.length===1){
   await empty();a.forwarded=true;save();
   const res=await route.fetch({maxRetries:0,maxRedirects:0,timeout:15000});a.http=res.status();expect(res.status()).toBe(200);
   const committed=await layout();expect(committed).toEqual({...b.before,pos_x:3,pos_y:3});
   b.server_after_fault=committed;event(b,'commit_confirmed',{attempt_seq:a.seq,table:committed});write.http=res.status();save();
  }
  const fault=event(b,a.forwarded?'response_aborted':'request_aborted',{attempt_seq:a.seq,delivered:false});a.abort_seq=fault.seq;save();await route.abort('failed');fault.delivered=true;a.aborted=true;save();
  }catch{r.route_error='BROWSER_ROUTE_CHECK_FAILED';r.error=r.route_error;save();await route.abort('failed').catch(()=>{});}
 });
 context.on('request',q=>{const u=new URL(q.url());if(readBranch&&q.method()==='GET'&&u.origin===base&&(u.pathname==='/api/v1/tables'||u.pathname==='/api/v1/tables/'+table.id)){const e=event(readBranch,'browser_read_started');readStarts.set(q,{branch:readBranch,seq:e.seq});}});
 context.on('response',res=>{const start=readStarts.get(res.request());if(start){const promise=recordRead(res,start);pendingReads.add(promise);promise.finally(()=>pendingReads.delete(promise)).catch(()=>{});}});
 phase='login';await page.goto(base+'/login',{waitUntil:'domcontentloaded'});await page.locator('input[name="username"]').fill('qa3_admin');await page.locator('input[name="password"]').fill(pin);
 const login=page.waitForResponse(x=>new URL(x.url()).pathname==='/api/v1/auth/login'&&x.request().method()==='POST');login.catch(()=>{});await page.getByRole('button',{name:'Đăng nhập',exact:true}).click();expect((await login).status()).toBe(200);await expect(page).not.toHaveURL(/\/login(?:[/?#]|$)/);phase='read_only';
 await page.goto(base+'/admin/layout',{waitUntil:'domcontentloaded'});await expect(page.getByRole('heading',{name:'Sơ đồ nhà hàng',exact:true})).toBeVisible();await reload();await uiPosition(2,2);
 stage('BEFORE_SEND_FAILURE');const pre=r.branches.before_send={result:'FAILED',checks:{},before:await layout(),attempts:[],timeline:[]};phase='before_send';readBranch=pre;
 await key('ArrowRight');await waitError(pre);expect(pre.attempts).toHaveLength(2);pre.server_after_fault=await layout();expect(pre.server_after_fault).toEqual(pre.before);pre.checks.server_verified=true;await uiPosition(2,2);await screenshot('before_send_error',true);
 phase='read_only';await reload();await uiPosition(2,2);await noDuplicate();pre.checks.no_duplicate=true;
 stage('BEFORE_SEND_USER_RETRY_AFTER_RECONCILIATION');phase='user_retry';const retry=page.waitForResponse(x=>new URL(x.url()).pathname==='/api/v1/tables/'+table.id&&x.request().method()==='PATCH');retry.catch(()=>{});await key('ArrowRight');expect((await retry).status()).toBe(200);const retryWrite=r.ui_writes.find(w=>w.phase==='user_retry');retryWrite.http=200;event(pre,'user_retry_confirmed',{attempt_seq:retryWrite.seq,http:200});phase='read_only';await uiPosition(3,2);await reload();await uiPosition(3,2);pre.after_recovery=await layout();expect(pre.after_recovery).toEqual({...pre.before,pos_x:3});pre.checks.user_retry_succeeded=true;pre.checks.reloaded_matches_server=true;pre.checks.empty_fixture=true;pre.result='PASSED';await screenshot('before_send_recovered');save();
 stage('AFTER_COMMIT_RESPONSE_LOSS');const post=r.branches.after_commit={result:'FAILED',checks:{},before:await layout(),attempts:[],timeline:[]};phase='after_commit';readBranch=post;
 await key('ArrowDown');await waitError(post);expect(post.attempts).toHaveLength(2);expect(post.attempts[0].http).toBe(200);post.server_after_fault=await layout();expect(post.server_after_fault).toEqual({...post.before,pos_y:3});post.checks.server_verified=true;
 await Promise.allSettled([...pendingReads]);post.checks.reconciled_before_retry=reconciledBeforeRetry(post.timeline,post.server_after_fault);
 post.ui_after_error={left:await button().evaluate(e=>e.style.left),top:await button().evaluate(e=>e.style.top)};await screenshot('after_commit_error',true);
 phase='read_only';await reload();await uiPosition(3,3);post.after_recovery=await layout();expect(post.after_recovery).toEqual(post.server_after_fault);post.checks.reloaded_matches_server=true;await noDuplicate();post.checks.no_duplicate=true;post.checks.empty_fixture=true;await screenshot('after_commit_recovered');
 post.result=Object.values(post.checks).every(x=>x===true)?'PASSED':'FAILED';
 if(!post.checks.reconciled_before_retry)post.finding='Browser automatically retried the committed position PATCH before completing a table/list GET; runner verification reads are excluded.';
 compare(await snapshot(),baseline);r.checks.other_layouts_unchanged=true;r.checks.no_session_order_payment=true;r.checks.only_owned_ui_writes=r.blocked_writes.length===0;save();
}catch(e){
 r.error='EXECUTION_CHECK_FAILED_AT_'+r.stage;if(Number.isInteger(e.http))r.error_http=e.http;
 const b=r.branches[phase==='user_retry'?'before_send':phase];
 if(b){const injected=b.attempts?.length===2&&b.attempts.every(a=>a.aborted===true);b.result=injected?'FAILED':'BLOCKED';b.blocked_reason=injected?undefined:'PINNED_RETRY_PATTERN_OR_FIXTURE_NOT_ESTABLISHED';}
}
finally{
 phase='read_only';cleaning=true;stage('OWNED_CLEANUP');
 await browser?.close().catch(()=>{});await Promise.allSettled([...pendingReads]);
 try{const cleaned=await cleanupOwned({area,table,areaAttempted,tableAttempted,areaRejected,tableRejected,areaBody,tableBody,areaKey,tableKey,api,list});r.cleanup={...cleaned,errors:cleaned.errors.map(()=> 'OWNED_CLEANUP_CHECK_FAILED')};r.cleanup_pass=r.cleanup.table_inactive===true&&r.cleanup.area_inactive===true&&r.cleanup.errors.length===0;if(baseline)compare(await snapshot(),baseline);}catch{r.cleanup_error='OWNED_CLEANUP_OR_FOREIGN_SNAPSHOT_CHECK_FAILED';r.cleanup_pass=false;}
 try{r.build_after=(await api('/version')).commit;r.build_stable=r.build_before===expected&&r.build_after===expected;}catch{r.build_stable=false;}
 if(Object.values(r.branches).some(b=>b.result==='FAILED'))r.result='FAILED';
 if(!r.error&&!r.cleanup_error&&!r.interrupted&&r.cleanup_pass&&r.build_stable&&r.branches.before_send?.result==='PASSED'&&r.branches.after_commit?.result==='PASSED'&&r.blocked_writes.length===0)r.result='PASSED';
 save();console.log('[QA-LAY-016] '+JSON.stringify({run_id:run,result:r.result,build:r.build_before,branches:Object.fromEntries(Object.entries(r.branches).map(([k,b])=>[k,{result:b.result,checks:b.checks,finding:b.finding}])),cleanup_pass:r.cleanup_pass,build_stable:r.build_stable,error:r.error}));if(r.result!=='PASSED')process.exitCode=1;
}
