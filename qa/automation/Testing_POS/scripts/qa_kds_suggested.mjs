import {expect} from '@playwright/test';
import assert from 'node:assert/strict';
import {mkdirSync,writeFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {join,resolve} from 'node:path';
import {allowedWrite,oneTicket,assertDelay,assertBatch} from './check_kds_suggested.mjs';

const BASE='https://staging.novapos.io.vn';
const PINNED='96ae374d2e4bf3696e320ccd0d3a5396d124ce04';
const OUTLET='bf3373d1-afba-406a-8b5c-edbe5b076a67';
const escape=s=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const voidable=new Set(['CREATED','SENT','ACCEPTED','PREPARING']);

export async function runSuggested({browser,testInfo,step}){
 const pin=process.env.S2_STAGING_PIN;
 if(!pin)throw Error('S2_STAGING_PIN_REQUIRED_NO_REQUEST_SENT');
 const allCases=['AUTO-NOTE','AUTO-LONG-ORDER','AUTO-STARTER-BATCH','AUTO-DESSERT','AUTO-MAIN-17M'];
 const requested=(process.env.QA_KDS_CASES??allCases.join(',')).split(',');
 assert.ok(requested.length>0&&new Set(requested).size===requested.length&&requested.every(x=>allCases.includes(x)),'UNKNOWN_OR_DUPLICATE_CASE_SELECTION');
 const run='QA_KDS_'+new Date().toISOString().replace(/\D/g,'')+'_'+randomUUID().slice(0,6);
 const dir=resolve('evidence/kds-suggested',run);mkdirSync(dir,{recursive:true});
 const report={run_id:run,application_sha:PINNED,qa_sha:process.env.GITHUB_SHA??null,
  ci_run_id:process.env.GITHUB_RUN_ID??null,cases:[],writes:[],blocked_writes:[],
  screenshots:[],pointer_issues:[],selected_cases:requested,cleanup:[],cleanup_pass:false,build_stable:false,real_clock:true,
  trace_recorded:false,token_recorded:false,scope:'Five suggested scenarios; dedicated QA3 fixtures; API setup plus real browser actions'};
 const ids={area:null,tables:new Set(),sessions:new Set(),orders:new Set(),items:new Map(),menu:new Set()};
 const tables=[],creates=[],secrets=[pin];let auth,token,context,page,kds,area,baseline,lastServerMs;
 const areaBody={name:'QA KDS '+run.slice(-12),sort_order:998},areaKey=randomUUID();let areaAttempted=false;
 const redact=s=>{for(const v of secrets)if(v)s=s.split(v).join('<REDACTED>');return s.replace(/Bearer\s+\S+/gi,'Bearer <REDACTED>').replace(/eyJ[A-Za-z0-9_.-]+/g,'<REDACTED>');};
 const save=()=>writeFileSync(join(dir,'RESULT.json'),redact(JSON.stringify(report,null,2)));
 const log=s=>console.log('[KDS-AUTO] '+s);
 const fail=s=>{throw Error(s);};
 function registerOrder(d){
  assert.ok(d&&ids.sessions.has(d.table_session_id),'ORDER_SESSION_NOT_OWNED');
  assert.equal(typeof d.id,'string');ids.orders.add(d.id);
  for(const i of d.items??[]){assert.ok(ids.menu.has(i.menu_item_id),'ORDER_MENU_NOT_ALLOWED');ids.items.set(i.id,d.id);}
 }
 async function raw(path,method='GET',body,key){
  const r=await fetch(BASE+path,{method,redirect:'error',signal:AbortSignal.timeout(20000),
   headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{}),...(key?{'Idempotency-Key':key}:{})},
   body:body===undefined?undefined:JSON.stringify(body)});
  const date=Date.parse(r.headers.get('date')??'');if(Number.isFinite(date))lastServerMs=date;
  let data;try{data=await r.json();}catch{fail('API_RESPONSE_NOT_JSON_'+r.status);}
  if(!r.ok)fail('API_HTTP_'+r.status+'_'+method+'_'+path);
  return data;
 }
 async function api(path,method='GET',body,key){
  if(method!=='GET'){
   assert.ok(allowedWrite(path,method,body,ids),'API_WRITE_NOT_OWNED');
   report.writes.push({source:'API',path,method,at:new Date().toISOString()});save();
  }
  const d=await raw(path,method,body,key??(method==='GET'?undefined:randomUUID()));
  if(path==='/api/v1/orders'&&method==='POST')registerOrder(d);
  if(/^\/api\/v1\/orders\/[^/]+(?:\/items.*|\/send-to-kitchen)?$/.test(path)&&d?.table_session_id)registerOrder(d);
  return d;
 }
 async function createArea(){
  areaAttempted=true;
  const a=await raw('/api/v1/areas','POST',areaBody,areaKey);
  assert.equal(a.name,areaBody.name,'AREA_CREATE_IDENTITY');area=a;ids.area=a.id;report.area={id:a.id,name:a.name};save();return a;
 }
 async function createTable(label,index){
  const body={code:'QK'+run.slice(-6)+label,seats:4,shape:'RECT',rotated:false,area_id:area.id,pos_x:2+(index%4)*4,pos_y:2+Math.floor(index/4)*4};
  const attempt={body,key:randomUUID(),table:null};creates.push(attempt);
  const t=await raw('/api/v1/tables','POST',body,attempt.key);registerTable(attempt,t);return t;
 }
 function registerTable(a,t){
  assert.equal(t.area_id,area.id);assert.equal(t.code,a.body.code);assert.equal(t.status,'AVAILABLE');
  if(!a.table){a.table=t;tables.push(t);ids.tables.add(t.id);report.tables=tables.map(x=>({id:x.id,code:x.code}));save();}
 }
 async function open(t){
  const before=await api('/api/v1/tables/'+t.id);assert.equal(before.current_session,null);assert.equal(before.status,'AVAILABLE');assert.deepEqual(before.orders,[]);
  t.openAttempted=true;
  const s=await api('/api/v1/tables/'+t.id+'/open-session','POST',{guest_count:1});
  assert.equal(s.table_id,t.id);ids.sessions.add(s.id);t.session=s.id;return s;
 }
 async function detail(t){
  const d=await api('/api/v1/tables/'+t.id);assert.equal(d.id,t.id);assert.equal(d.code,t.code);assert.equal(d.area_id,area.id);
  if(d.current_session){assert.ok(t.openAttempted,'UNEXPECTED_SESSION');if(t.session)assert.equal(d.current_session.id,t.session);ids.sessions.add(d.current_session.id);t.session=d.current_session.id;}
  for(const o of d.orders??[])registerOrder(o);return d;
 }
 async function onlyOrder(t){const d=await detail(t);assert.equal(d.orders.length,1,'EXPECTED_ONE_OWNED_ORDER');return d.orders[0];}
 const queue=()=>api('/api/v1/kitchen/queue');
 async function snapshot(){
  return {tables:(await api('/api/v1/tables')).filter(t=>!ids.tables.has(t.id)).map(t=>({id:t.id,code:t.code,seats:t.seats,area_id:t.area_id,pos_x:t.pos_x,pos_y:t.pos_y,rotated:t.rotated,shape:t.shape})).sort((a,b)=>a.id.localeCompare(b.id)),
   areas:(await api('/api/v1/areas')).filter(a=>a.id!==ids.area).map(a=>({id:a.id,name:a.name,is_active:a.is_active,cols:a.cols,rows:a.rows,decor:a.decor})).sort((a,b)=>a.id.localeCompare(b.id))};
 }
 async function shot(locator,name){const file=name+'.png';await locator.screenshot({path:join(dir,file),timeout:15000});report.screenshots.push(file);save();}
 async function editPage(t){await page.goto(BASE+'/tables/'+t.id+'/order',{waitUntil:'domcontentloaded'});await expect(page.getByRole('searchbox',{name:'Tìm món trong thực đơn'})).toBeVisible();}
 const line=item=>page.locator('.nova-order-line').filter({has:page.getByRole('heading',{name:item.name,exact:true})});
 async function add(t,item){
  const search=page.getByRole('searchbox',{name:'Tìm món trong thực đơn'});await search.fill(item.name);
  const button=page.getByRole('button',{name:new RegExp('^Thêm '+escape(item.name)+', ')});await expect(button).toBeEnabled();
  const before=await detail(t);const n=before.orders.flatMap(o=>o.items).filter(i=>i.menu_item_id===item.id).reduce((n,i)=>n+i.quantity,0);
  await button.click();
  await expect.poll(async()=>{const d=await detail(t);return d.orders.flatMap(o=>o.items).filter(i=>i.menu_item_id===item.id).reduce((n,i)=>n+i.quantity,0);}).toBe(n+1);
  await expect(line(item)).toHaveCount(1);return onlyOrder(t);
 }
 async function send(t){
  const o=await onlyOrder(t);assert.ok(o.items.length>0);assert.ok(o.items.every(i=>i.status==='CREATED'));
  const response=page.waitForResponse(r=>r.url()===BASE+'/api/v1/orders/'+o.id+'/send-to-kitchen'&&r.request().method()==='POST');response.catch(()=>{});
  await page.getByRole('button',{name:'Gửi các món mới xuống bếp',exact:true}).click();assert.equal((await response).status(),200,'SEND_HTTP');
  await expect.poll(async()=>{const d=await onlyOrder(t);return d.items.every(i=>i.status==='SENT');}).toBe(true);return onlyOrder(t);
 }
 async function kitchen(){await kds.goto(BASE+'/kitchen',{waitUntil:'domcontentloaded'});await expect(kds.getByRole('tab',{name:'Món mới',exact:true})).toBeVisible();await kds.getByLabel('Trạm bếp',{exact:true}).selectOption('');await kds.bringToFront();}
 const ticket=(t,item)=>kds.locator('.nova-kds-ticket').filter({has:kds.locator('.nova-kds-table').filter({hasText:new RegExp('^Bàn '+escape(t.code)+'$')})}).filter({has:kds.getByRole('heading',{name:'1× '+item.name,exact:true})});
 async function hint(t,item,pattern){const el=ticket(t,item);await expect(el).toHaveCount(1);await expect(el.locator('.nova-kds-cook')).toHaveText(pattern);return el;}
 async function activateKitchen(t,item,label,c){
  const button=ticket(t,item).getByRole('button',{name:label+' '+item.name+' bàn '+t.code,exact:true});
  await expect(button).toBeEnabled();await button.scrollIntoViewIfNeeded();
  const hit=await button.evaluate(el=>{const b=el.getBoundingClientRect(),card=el.closest('article').getBoundingClientRect();const x=b.left+b.width/2,y=b.top+b.height/2,top=document.elementFromPoint(x,y);return {center_hits_button:!!top&&(top===el||el.contains(top)),button:{x:b.x,y:b.y,width:b.width,height:b.height},card:{x:card.x,y:card.y,width:card.width,height:card.height},interceptor:top?.closest('article')?.className??top?.tagName??null};});
  if(!hit.center_hits_button){
   report.pointer_issues.push({case:c.id,table_code:t.code,item:item.name,action:label,...hit});c.keyboard_fallback=true;save();
   await shot(kds.locator('.nova-kds-board'),c.id+'_'+label.replaceAll(' ','_')+'_pointer_obstruction');
   await button.focus();await button.press('Enter');
  }else await button.click();
 }
 async function cleanupTable(t){
  const d=await detail(t);
  if(d.current_session){
   for(const o of d.orders){for(const old of o.items){
    let current=(await api('/api/v1/orders/'+o.id)).items.find(i=>i.id===old.id);assert.ok(current);
    const p='/api/v1/orders/'+o.id+'/items/'+current.id;
    if(current.status==='READY'){await api(p+'/recall','POST',{reason:run+' cleanup recall'});current=(await api('/api/v1/orders/'+o.id)).items.find(i=>i.id===old.id);}
    if(voidable.has(current.status))await api(p+'/void','POST',{reason:run+' cleanup void'});
    else assert.equal(current.status,'VOIDED','UNSAFE_CLEANUP_STATE');
   }}
   for(const o of d.orders){const x=await api('/api/v1/orders/'+o.id);assert.ok(x.items.every(i=>i.status==='VOIDED'));}
   await api('/api/v1/tables/'+t.id+'/session/cancel','POST',{reason:run+' fixture cleanup'});
   for(const o of d.orders)assert.equal((await api('/api/v1/orders/'+o.id)).status,'CLOSED');
  }
  const done=await detail(t);assert.equal(done.status,'AVAILABLE');assert.equal(done.current_session,null);assert.deepEqual(done.orders,[]);
  assert.equal((await queue()).some(q=>q.table_code===t.code),false,'OWNED_QUEUE_NOT_EMPTY');
 }
 async function scenario(id,name,fn){
  if(!requested.includes(id))return;
  const c={id,name,result:'RUNNING',started_at:new Date().toISOString()};const from=tables.length;report.cases.push(c);save();log(id+' START');
  try{await step(name,()=>fn(c));c.result='PASSED';}
  catch(e){c.result=/FIXTURE_|BATCH_.*FOREIGN|API_HTTP_40[13]|PIN_MISMATCH/.test(e.message)?'BLOCKED':'FAILED';c.error=redact(e.message).slice(0,3000);log(id+' '+c.result);}
  c.cleanup_pass=true;
  for(const t of tables.slice(from)){try{await cleanupTable(t);}catch(e){c.cleanup_pass=false;c.cleanup_error=redact(e.message).slice(0,600);if(c.result==='PASSED')c.result='FAILED';}}
  c.finished_at=new Date().toISOString();save();
 }
 try{
  const v=await raw('/version');assert.equal(v.environment,'staging');assert.equal(v.commit,PINNED,'PIN_MISMATCH');report.build_before=v.commit;
  auth=await raw('/api/v1/auth/login','POST',{username:'qa3_admin',password:pin});
  assert.equal(auth.staff?.role,'SUPERVISOR');assert.equal(auth.staff?.outlet_id,OUTLET);assert.ok(auth.access_token);token=auth.access_token;secrets.push(token);
  const menu=await api('/api/v1/menu'),categories=await api('/api/v1/menu/categories?active_only=true');const active=new Set(categories.map(c=>c.id));
  const usable=menu.filter(m=>m.is_available&&active.has(m.category_id)&&!m.has_modifiers);for(const m of usable)ids.menu.add(m.id);
  const find=name=>{const x=usable.filter(m=>m.name===name);assert.equal(x.length,1,'FIXTURE_MENU_'+name);return x[0];};
  const fish=find('Cá kho tộ'),rice=find('Cơm chiên Dương Châu'),salad=find('Gỏi ngó sen tôm thịt');
  assert.equal(fish.prep_minutes,25,'FIXTURE_FISH_PREP');assert.equal(rice.prep_minutes,8,'FIXTURE_RICE_PREP');assert.equal(fish.course,'MAIN');assert.equal(rice.course,'MAIN');assert.equal(salad.course,'STARTER');assert.equal(fish.station_id,rice.station_id,'FIXTURE_STATION');
  const dessert=usable.find(m=>m.course==='DESSERT');assert.ok(dessert,'FIXTURE_DESSERT_MISSING');assert.ok(usable.length>=12,'FIXTURE_LONG_MENU_MISSING');
  assert.equal((await queue()).some(q=>[fish.name,rice.name,salad.name,dessert.name].includes(q.menu_item_name)),false,'FIXTURE_EXISTING_RELEVANT_KITCHEN_TICKETS');
  report.menu={total:menu.length,active_categories:categories.length,fixtures:[fish,rice,salad,dessert].map(m=>({id:m.id,name:m.name,prep_minutes:m.prep_minutes,course:m.course,station_id:m.station_id}))};
  baseline=await snapshot();await createArea();
  context=await browser.newContext({viewport:{width:1440,height:900},serviceWorkers:'block'});
  const stored={accessToken:token,expiresAt:Date.now()+auth.expires_in_minutes*60000,staff:auth.staff};
  await context.addInitScript(({base,stored})=>{if(location.origin===base)localStorage.setItem('pos_auth',JSON.stringify(stored));},{base:BASE,stored});
  await context.route('**/*',async route=>{
   const req=route.request();if(['GET','HEAD','OPTIONS'].includes(req.method()))return route.continue();
   let b;try{b=req.postDataJSON();}catch{}
   const url=new URL(req.url());
   if(url.origin!==BASE||!allowedWrite(url.pathname,req.method(),b,ids)){
    report.blocked_writes.push({path:url.pathname,method:req.method()});save();return route.abort('blockedbyclient');
   }
   report.writes.push({source:'UI',path:url.pathname,method:req.method(),at:new Date().toISOString()});save();
   try{
    const response=await route.fetch({maxRetries:0,maxRedirects:0,timeout:20000});
    if(response.ok()&&url.pathname==='/api/v1/orders')registerOrder(await response.json());
    else if(response.ok()&&/^\/api\/v1\/orders\//.test(url.pathname)){
     const d=await response.json();if(d?.table_session_id)registerOrder(d);
    }
    return route.fulfill({response});
   }catch{report.route_error='UI_WRITE_RESPONSE_OR_IDENTITY_FAILED';save();return route.abort('failed').catch(()=>{});}
  });
  page=await context.newPage();kds=await context.newPage();page.setDefaultTimeout(15000);kds.setDefaultTimeout(15000);

  await scenario('AUTO-NOTE','Unsaved note survives immediate quantity save',async c=>{
   const t=await createTable('N',0);await open(t);await editPage(t);await add(t,fish);
   const draft=run+' note draft';const row=line(fish),input=row.getByRole('textbox');await input.fill(draft);
   await row.getByRole('button',{name:'Tăng số lượng '+fish.name,exact:true}).click();
   await expect.poll(async()=>{const o=await onlyOrder(t);return o.items[0].quantity;}).toBe(2);
   await expect(input).toHaveValue(draft);const after=await onlyOrder(t);assert.equal(after.items[0].note,null,'QUANTITY_SHOULD_NOT_IMPLICITLY_SAVE_DRAFT');
   await shot(row,'note_draft_preserved');await row.getByRole('button',{name:'Cập nhật '+fish.name,exact:true}).click();
   await expect.poll(async()=>{const o=await onlyOrder(t);return o.items[0].note;}).toBe(draft);
   await page.reload({waitUntil:'domcontentloaded'});await expect(line(fish).getByRole('textbox')).toHaveValue(draft);await expect(line(fish).getByRole('group')).toContainText('2');
   c.table_code=t.code;c.quantity=2;c.draft_preserved=true;c.persisted_after_explicit_save=true;await cleanupTable(t);
  });

  await scenario('AUTO-LONG-ORDER','Long order panel scrolls to the final item',async c=>{
   const t=await createTable('L',1);await open(t);await editPage(t);const selected=usable.slice(0,12);
   for(const item of selected)await add(t,item);
   const panel=page.locator('.nova-order-panel');await expect(panel.locator('.nova-order-line')).toHaveCount(12);
   await panel.scrollIntoViewIfNeeded();await panel.evaluate(e=>{e.scrollTop=0;});
   const before=await panel.evaluate(e=>({height:e.clientHeight,scrollHeight:e.scrollHeight,scrollTop:e.scrollTop,overflow:getComputedStyle(e).overflowY}));
   assert.ok(before.scrollHeight>before.height&&['auto','scroll'].includes(before.overflow),'ORDER_PANEL_NOT_SCROLLABLE');
   const box=await panel.boundingBox();assert.ok(box);await page.mouse.move(box.x+box.width/2,box.y+Math.min(100,box.height/2));await page.mouse.wheel(0,10000);
   await expect.poll(()=>panel.evaluate(e=>e.scrollTop)).toBeGreaterThan(0);
   const last=panel.locator('.nova-order-line').last();const inPanel=await last.evaluate(e=>{const p=e.closest('.nova-order-panel').getBoundingClientRect(),r=e.getBoundingClientRect();return r.top>=p.top-2&&r.bottom<=p.bottom+2;});
   assert.equal(inPanel,true,'LAST_ORDER_LINE_NOT_REACHABLE_BY_WHEEL');await expect(last.getByRole('heading',{name:selected.at(-1).name,exact:true})).toBeVisible();
   await shot(panel,'long_order_final_item');c.table_code=t.code;c.lines=12;c.scroll_before=before;c.scroll_after=await panel.evaluate(e=>e.scrollTop);await cleanupTable(t);
  });

  await scenario('AUTO-STARTER-BATCH','Three tables batch starter immediately with stew',async c=>{
   const group=[];
   for(let i=0;i<3;i++){const t=await createTable('B'+i,2+i);group.push(t);await open(t);await editPage(t);await add(t,salad);await add(t,fish);await send(t);}
   const q=await queue(),starters=[];await kitchen();
   for(const t of group){const o=await onlyOrder(t),s=o.items.find(x=>x.menu_item_id===salad.id),f=o.items.find(x=>x.menu_item_id===fish.id);const sq=oneTicket(q,o.id,s.id),fq=oneTicket(q,o.id,f.id);assert.ok(Date.parse(sq.suggested_start_at)<=lastServerMs+1000,'STARTER_NOT_IMMEDIATE');assert.ok(Date.parse(fq.suggested_start_at)<=lastServerMs+1000,'STEW_NOT_IMMEDIATE');starters.push(sq);await hint(t,salad,'Nấu ngay');await hint(t,fish,'Nấu ngay');}
   assertBatch(starters,group.map(t=>t.code));
   for(const t of group){const card=ticket(t,salad);await expect(card).toHaveClass(/nova-kds-ticket--batch/);await expect(card.locator('.nova-kds-batch')).toContainText('Gom 3 phần');for(const own of group)await expect(card.locator('.nova-kds-batch')).toContainText(own.code);}
   await shot(ticket(group[0],salad),'starter_three_table_batch');c.queue=starters;c.tables=group.map(t=>t.code);for(const t of group)await cleanupTable(t);
  });

  await scenario('AUTO-DESSERT','Dessert waits for the main and becomes immediate after completion',async c=>{
   const t=await createTable('D',5);await open(t);await editPage(t);await add(t,fish);await add(t,dessert);const o=await send(t);
   const f=o.items.find(x=>x.menu_item_id===fish.id),d=o.items.find(x=>x.menu_item_id===dessert.id);const q=await queue();c.before=oneTicket(q,o.id,d.id);assert.ok(Date.parse(c.before.suggested_start_at)>lastServerMs+60000,'DESSERT_NOT_DELAYED');
   await kitchen();await hint(t,dessert,/^Nấu sau /);await shot(ticket(t,dessert),'dessert_waiting');
   await activateKitchen(t,fish,'Bắt đầu nấu',c);
   await expect.poll(async()=>{const x=await api('/api/v1/orders/'+o.id);return x.items.find(i=>i.id===f.id).status;}).toBe('PREPARING');
   await kds.getByRole('tab',{name:'Đang chế biến',exact:true}).click();
   await activateKitchen(t,fish,'Món xong',c);
   await expect.poll(async()=>{const x=await api('/api/v1/orders/'+o.id);return x.items.find(i=>i.id===f.id).status;}).toBe('READY');
   c.after=oneTicket(await queue(),o.id,d.id);await kds.getByRole('tab',{name:'Món mới',exact:true}).click();await hint(t,dessert,'Nấu ngay');
   assert.ok(Date.parse(c.after.suggested_start_at)<=lastServerMs+1000,'DESSERT_NOT_RELEASED_AFTER_MAIN_READY');await shot(ticket(t,dessert),'dessert_after_main_ready');c.table_code=t.code;await cleanupTable(t);
  });

  await scenario('AUTO-MAIN-17M','25/8-minute mains synchronize after a real 17-minute wait',async c=>{
   assert.equal((await queue()).some(q=>[fish.name,rice.name].includes(q.menu_item_name)),false,'FIXTURE_TIMING_QUEUE_NOT_ISOLATED');
   const t=await createTable('T',6);await open(t);await editPage(t);await add(t,fish);await add(t,rice);const o=await send(t);
   const f=o.items.find(x=>x.menu_item_id===fish.id),r=o.items.find(x=>x.menu_item_id===rice.id);let q=await queue();const fq=oneTicket(q,o.id,f.id),rq=oneTicket(q,o.id,r.id);c.initial_delta_ms=assertDelay(fq,rq);c.initial={slow:fq,fast:rq};
   await kitchen();await hint(t,fish,'Nấu ngay');await hint(t,rice,'Nấu sau 17p');await shot(ticket(t,rice),'rice_initial_17_minutes');
   await activateKitchen(t,fish,'Bắt đầu nấu',c);
   await expect.poll(async()=>{const x=await api('/api/v1/orders/'+o.id);return x.items.find(i=>i.id===f.id).status;}).toBe('PREPARING');
   q=await queue();const scheduled=oneTicket(q,o.id,r.id);c.deadline=scheduled.suggested_start_at;c.wait_started_at=new Date().toISOString();const clock=performance.now();let minute=-1;save();
   while(performance.now()-clock<17*60000){
    const remaining=17*60000-(performance.now()-clock);await sleep(Math.min(20000,remaining));
    q=await queue();const current=oneTicket(q,o.id,r.id);assert.equal(current.status,'QUEUED','RICE_STATUS_CHANGED_WITHOUT_ACTION');assert.equal(current.suggested_start_at,c.deadline,'RICE_DEADLINE_CHANGED');assert.equal(current.batch_count,1,'TIMING_FOREIGN_BATCH');
    const elapsed=Math.floor((performance.now()-clock)/60000);if(elapsed!==minute){minute=elapsed;const v=await api('/version');assert.equal(v.commit,PINNED,'PIN_MISMATCH_DURING_WAIT');c.elapsed_minutes=elapsed;save();log('REAL_WAIT '+elapsed+'/17 minutes; '+t.code);}
   }
   c.real_elapsed_ms=performance.now()-clock;assert.ok(c.real_elapsed_ms>=17*60000);c.wait_finished_at=new Date().toISOString();
   await expect(ticket(t,rice).locator('.nova-kds-cook'),'Natural KDS refresh after real deadline').toHaveText('Nấu ngay',{timeout:45000});c.natural_refresh=true;
   c.after=oneTicket(await queue(),o.id,r.id);assert.ok(Date.parse(c.after.suggested_start_at)<=lastServerMs+1000);assert.equal(c.after.status,'QUEUED');
   await shot(ticket(t,rice),'rice_after_real_17_minutes');c.table_code=t.code;await cleanupTable(t);
  });
 }catch(e){report.setup_error=redact(e.message).slice(0,2000);log('SETUP_OR_EXECUTION_BLOCKED');}
 finally{
  await context?.close().catch(()=>{});
  if(token){
   try{if(areaAttempted&&!area)await createArea();}catch{report.cleanup.push({resource:'area recovery',result:'FAILED'});}
   for(const a of creates)if(!a.table){try{registerTable(a,await raw('/api/v1/tables','POST',a.body,a.key));}catch{report.cleanup.push({resource:'table recovery',result:'FAILED'});}}
   for(const t of tables){try{await cleanupTable(t);await api('/api/v1/tables/'+t.id,'PATCH',{is_active:false});assert.equal((await api('/api/v1/tables')).some(x=>x.id===t.id),false);report.cleanup.push({table_code:t.code,result:'PASSED'});}catch(e){report.cleanup.push({table_code:t.code,result:'FAILED',error:redact(e.message).slice(0,600)});}save();}
   if(area){try{const a=(await api('/api/v1/areas')).find(x=>x.id===area.id);assert.equal(a.name,areaBody.name);assert.equal(a.table_count,0);await api('/api/v1/areas/'+area.id,'PATCH',{is_active:false});assert.equal((await api('/api/v1/areas')).find(x=>x.id===area.id).is_active,false);report.cleanup.push({resource:'area',result:'PASSED'});}catch(e){report.cleanup.push({resource:'area',result:'FAILED',error:redact(e.message).slice(0,600)});}}
   try{if(baseline){assert.deepEqual(await snapshot(),baseline);report.foreign_layout_unchanged=true;}report.build_after=(await api('/version')).commit;report.build_stable=report.build_before===PINNED&&report.build_after===PINNED;}catch(e){report.final_verification_error=redact(e.message).slice(0,600);}
  }
  report.cleanup_pass=report.cleanup.length>0&&report.cleanup.every(x=>x.result==='PASSED')&&report.foreign_layout_unchanged===true;
  report.result=!report.setup_error&&report.cases.length===requested.length&&report.cases.every(x=>x.result==='PASSED')&&report.cleanup_pass&&report.build_stable&&report.blocked_writes.length===0?(report.pointer_issues.length?'FUNCTIONAL_PASSED_UI_ISSUE':'PASSED'):'NOT_PASSED';save();
  await testInfo.attach('Five business scenarios and cleanup',{path:join(dir,'RESULT.json'),contentType:'application/json'});
  log(JSON.stringify({run_id:run,result:report.result,cases:report.cases.map(x=>({id:x.id,result:x.result})),cleanup_pass:report.cleanup_pass,build_stable:report.build_stable}));
 }
 return report;
}
