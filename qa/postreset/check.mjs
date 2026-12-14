import {base,app,paths,views,canRead,permit,pinned,identity,emptyTable,normalized,same,sameSet,zeroDash,size,cards} from './policy.mjs';
import {mkdirSync,writeFileSync,readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {chromium} from 'playwright';
const {GITHUB_RUN_ID:ci,GITHUB_RUN_ATTEMPT:attempt,GITHUB_SHA:qa,S2_STAGING_PIN:pin}=process.env;
const now=()=>new Date().toISOString(),dir='evidence/',hash=x=>createHash('sha256').update(x).digest('hex');
const report={run:'QA_POSTRESET_20261214_'+ci,ci,attempt,qa,started:now(),expected_build:app,reset_reference:'49190458688',scope:'QA3 post-reset read-only snapshot. No workbook upgrades.',status:'BLOCKED',http:{},roles:[],business_writes:0,fixtures:0,blocked_writes:0,checks:{},images:[]};
mkdirSync(dir,{recursive:true});
const save=()=>writeFileSync(dir+'CHECKS.json',JSON.stringify(report,null,2));
const labels={waiter:'Phục vụ',kitchen:'Bếp',cashier:'Thu ngân'},perm={waiter:'SERVE_FOOD',kitchen:'VIEW_KDS',cashier:'PROCESS_PAYMENT'};
let stage='preflight',admin,browser,before,deadline=Date.now()+250000;
function check(test,code){if(!test)throw Object.assign(new Error('Controlled stop'),{codeSafe:code})}
function reason(e){return e.codeSafe??(e.name==='TimeoutError'?'TIMEOUT':'RUNNER_OR_TRANSPORT')}
async function api(k,auth,user,expected=200){
 const method=user?'POST':'GET';check(permit(k,method),'POLICY');
 const res=await fetch(base+paths[k],{method,redirect:'error',signal:AbortSignal.timeout(12000),headers:{'Cache-Control':'no-cache',...(auth?{Authorization:'Bearer '+auth.access_token}:{}),...(user?{'Content-Type':'application/json'}:{})},body:user?JSON.stringify({username:'qa3_'+user,password:pin}):undefined});
 (report.http[k]??=[]).push(res.status);
 check(res.status===expected,k+'_HTTP_'+res.status);return expected===200?res.json():null
}
async function publicChecks(side){
 const v=await api('version');report['build_'+side]=/^[0-9a-f]{40}$/.test(v.commit)?v.commit:null;check(pinned(v),'WRONG_BUILD');
 const h=await api('health'),r=await api('ready');
 check(h.status==='ok'&&r.environment==='staging'&&r.status==='ready'&&r.database==='connected','NOT_READY');
 report[side+'_service']={health:'ok',ready:true,database:'connected'}
}
async function login(user,role,permission){
 const a=await api('login',null,user);check(identity(a,role),'WRONG_ROLE_OR_OUTLET');
 const me=await api('me',a);check(me.id===a.staff.id&&me.role===role&&me.outlet_id===a.staff.outlet_id,'ME_IDENTITY');
 check(Array.isArray(me.permissions)&&(!permission||me.permissions.includes(permission)),'MISSING_PERMISSION');
 report.roles.push({role,qa3:true,me_confirmed:true});return a
}
async function snapshot(){
 const data={};for(const key of ['tables','areas','menu','sale','groups','stations','queue','readyItems','late',...views]){
 const x=await api(key,admin);
 if(views.includes(key)){check(x.view===key&&x[key]&&views.filter(z=>z!==key).every(z=>x[z]===null),'VIEW_SCHEMA');data[key]=x[key]}
 else {check(Array.isArray(x),'LIST_SCHEMA');data[key]=x}
 }return data
}
const stable=x=>Array.isArray(x)?[...x].sort((a,b)=>String(a.id).localeCompare(String(b.id))):x;
const compare=(a,b)=>Object.fromEntries(Object.keys(a).map(k=>[k,same(stable(a[k]),stable(b[k]))]));
async function step(name,fn){
 stage=name;const out=report.checks[name]={status:'BLOCKED',at:now()};
 try{check(Date.now()<deadline,'BUDGET');await fn(out);out.status='PASSED_BRANCH_ONLY'}
 catch(e){out.reason=reason(e);out.at=stage;out.status=out.reason.startsWith('OBS_')?'REVIEW_REQUIRED':'BLOCKED'}
 save()
}
async function screen(auth,route,key,fn){
 const ctx=await browser.newContext({viewport:{width:1440,height:900},locale:'vi-VN',timezoneId:'Asia/Ho_Chi_Minh',serviceWorkers:'block'});
 try{
 await ctx.addInitScript(({origin,auth})=>{if(location.origin===origin)localStorage.setItem('pos_auth',JSON.stringify(auth))},{origin:base,auth:{accessToken:auth.access_token,expiresAt:Date.now()+auth.expires_in_minutes*60000,staff:auth.staff}});
 await ctx.route('**/*',r=>{const q=r.request();if(canRead(q.method(),q.url()))return r.continue();if(!['GET','HEAD','OPTIONS'].includes(q.method()))report.blocked_writes++;return r.abort('blockedbyclient')});
 const p=await ctx.newPage();p.setDefaultTimeout(9000);
 const trigger=async (k,action)=>{
 stage=k+'_live_GET';
 const [res]=await Promise.all([p.waitForResponse(r=>r.url()===base+paths[k]&&r.request().method()==='GET',{timeout:16000}),action()]);
 check(res.status()===200&&!res.fromServiceWorker(),'LIVE_RESPONSE');
 const x=await res.json();check(same(stable(views.includes(k)?x[k]:x),stable(before[k])),'API_CHANGED_OR_ROLE_DIFFERENCE');
 };
 await trigger(key,()=>p.goto(base+route,{waitUntil:'domcontentloaded',timeout:22000}));
 await fn(p,trigger);
 }finally{await ctx.close()}
}
async function shot(p,name,target,mask=[]){
 stage=name+'_capture';
 await p.evaluate(()=>document.fonts.ready);
 const file=name+'.png';const data=await target.screenshot({animations:'disabled',mask,maskColor:'#475569',timeout:10000});
 writeFileSync(dir+file,data);report.images.push({file,sha256:hash(data),masked:mask.length>0});
}
const visible=loc=>loc.waitFor({state:'visible'});
const text=(p,str)=>p.getByText(str,{exact:true}).first();
async function dashboard(view,out){
 const a=await login(view,view.toUpperCase(),perm[view]);roleAuth[view]=a;
 check(zeroDash(view,before[view]),'EMPTY_PRECONDITION_UNAVAILABLE');
 await screen(a,'/dashboard',view,async p=>{
 stage=view+'_empty_labels';
 await visible(p.getByRole('heading',{name:labels[view],exact:true,level:1}));
 await visible(text(p,'Chưa có hoạt động'));
 const detail={waiter:['Chưa có món chờ mang ra','Chưa có bàn yêu cầu thanh toán','Không có bàn nào chờ dọn'],kitchen:['Chưa có phiếu nào quá giờ bắt đầu','Không có món nào đang trễ','Chưa có món nào trùng ở nhiều phiếu'],cashier:['Chưa có bàn nào yêu cầu thanh toán','Không có giao dịch nào cần xử lý']}[view];
 for(const s of detail)await visible(text(p,s));out.empty_labels=detail.length+1;
 stage=view+'_kpis';const list=p.locator('.nova-dash-kpis .nova-stat-card'),exp=cards(view,before[view]);
 check(await list.count()===exp.length,'OBS_CARD_COUNT');out.kpis_matched=0;
 for(const [i,row]of exp.entries()){
 const c=list.nth(i);await visible(c);
 for(const [j,sel]of ['p','strong','span'].entries())if(row[j]!=null){
 stage=view+'_kpi_'+i+'_'+sel;
 check(normalized(await c.locator(sel).first().innerText())===normalized(row[j]),'OBS_CARD_MISMATCH')
 }out.kpis_matched++}
 await shot(p,'dash_'+view,p.locator('main.nova-content'),[p.locator('.nova-dash-grid'),...(view==='cashier'?[p.locator('.nova-dash-kpis strong,.nova-dash-kpis span')]:[])]);
 })
}
async function kds(out){
 check(['queue','late','readyItems'].every(k=>before[k].length===0),'QUEUE_NOT_EMPTY');
 const a=roleAuth.kitchen;check(a,'KITCHEN_AUTH_REQUIRED');
 out.tabs=[];
 await screen(a,'/kitchen','queue',async(p,trigger)=>{
 for(const [key,label] of [['queue','Cần làm'],['late','Món trễ'],['readyItems','Sẵn sàng']]){
 const tab=p.getByRole('tab',{name:label,exact:true});
 if(key!=='queue')await trigger(key,()=>tab.click());
 stage='kds_'+key;
 await visible(p.getByRole('heading',{level:1,name:label,exact:true}));
 await visible(p.getByRole('heading',{level:2,name:'Chưa có món',exact:true}));
 check(await tab.getAttribute('aria-selected')==='true'&&await p.locator('.nova-kds-board').count()===0,'OBS_KDS_BOARD');
 out.tabs.push(key);
 if(key==='queue'){
 const opts=p.locator('#nova-station-filter option');await opts.nth(1).waitFor({state:'attached'});
 const stationIds=await opts.evaluateAll(ns=>ns.map(n=>n.value).filter(Boolean));
 check(sameSet(stationIds,before.stations.filter(s=>s.is_active).map(s=>s.id)),'OBS_KDS_STATIONS');out.active_stations=stationIds.length;
 }
 await shot(p,'kds_'+key,p.locator('main.nova-content'),[p.locator('.nova-kds-board,#nova-station-filter')])
 }
 })
}
async function tables(out){
 const a=roleAuth.waiter;check(a,'WAITER_AUTH_REQUIRED');
 const ts=before.tables;check(ts.length&&ts.every(emptyTable),'TABLE_NOT_EMPTY');
 await screen(a,'/tables','tables',async p=>{
 stage='list';const count=p.locator('.nova-table-stat--available strong');await visible(count);
 check(Number(await count.textContent())===ts.length,'OBS_AVAILABLE_COUNT');
 const toggle=p.locator('.nova-view-toggle').getByText('Danh sách',{exact:true});
 if(await toggle.count())await toggle.click();
 const list=p.locator('.nova-table-card-select');await visible(list.first());
 const labels=await list.evaluateAll(ns=>ns.map(n=>n.getAttribute('aria-label')));
 check(sameSet(labels,ts.map(t=>'Bàn '+t.code+', Trống')),'OBS_LIST_STATUS');
 out.tables=labels.length;await shot(p,'tables',p.locator('.nova-table-stats'))
 })
}
async function layout(out){
 const ts=before.tables,areas=before.areas;check(ts.length&&areas.length&&ts.every(emptyTable),'EMPTY_LAYOUT_PREREQUISITE');
 const placed=ts.filter(t=>t.area_id&&t.pos_x!=null&&t.pos_y!=null);
 check(new Set(ts.map(t=>t.code)).size===ts.length,'AMBIGUOUS_TABLE_CODES');
 out.placed=0;out.areas=0;out.unplaced=ts.length-placed.length;out.outside=0;out.overlap_warnings=0;
 await screen(admin,'/admin/layout','tables',async p=>{
 stage='layout_tabs';const tabs=p.locator('.nova-layout-tabs [role="tab"]');await visible(tabs.first());
 check(await tabs.count()===areas.length,'OBS_AREA_COUNT');
 const tray=p.locator('.nova-layout-tray .nova-layout-table');
 if(out.unplaced){await tray.first().waitFor({state:'attached'});const names=await tray.evaluateAll(ns=>ns.map(n=>n.getAttribute('aria-label')));check(names.length===out.unplaced&&ts.filter(t=>!placed.includes(t)).every(t=>names.some(x=>x.includes(' '+t.code+', '+t.seats+' chỗ'))),'OBS_TRAY')}
 for(const [i,area] of areas.entries()){
 stage='room_'+i;
 const tab=p.locator('[role="tab"][data-drop="area:'+area.id+'"]');
 if(await tab.getAttribute('aria-selected')!=='true')await tab.click();
 const canvas=p.locator('.nova-layout-canvas');await visible(canvas);
 check(await canvas.getAttribute('aria-label')==='Mặt bằng '+area.name,'OBS_AREA_ID');
 const boxes=await canvas.evaluate(el=>{const n=x=>parseFloat(x)/48;
 return {cols:n(el.style.width),rows:n(el.style.height),list:[...el.querySelectorAll('.nova-layout-table--placed')].map(t=>({label:t.getAttribute('aria-label'),free:t.classList.contains('nova-layout-table--free'),overlap:t.classList.contains('nova-layout-table--overlap'),rect:[t.style.left,t.style.top,t.style.width,t.style.height].map(n)}))}});
 const group=placed.filter(t=>t.area_id===area.id);
 check(area.cols===boxes.cols&&area.rows===boxes.rows&&boxes.list.length===group.length,'OBS_ROOM_GEOMETRY');
 for(const t of group){
 const matches=boxes.list.filter(b=>b.label.includes(' '+t.code+', '+t.seats+' chỗ'));
 const [w,h]=size(t);
 check(matches.length===1&&matches[0].free&&same(matches[0].rect,[t.pos_x,t.pos_y,w,h]),'OBS_TABLE_GEOMETRY');
 if(matches[0].overlap)out.overlap_warnings++;
 if(t.pos_x<0||t.pos_y<0||t.pos_x+w>area.cols||t.pos_y+h>area.rows)out.outside++;
 out.placed++
 }
 out.areas++;
 if(i===0||(!out.room_image&&group.length)){
 await shot(p,'layout_'+i,canvas,[canvas.locator('.nova-layout-table strong,.nova-floor-zone,[class*="label"],[class*="decor"]')]);out.room_image=group.length>0
 }
 }
 check(out.placed===placed.length,'OBS_AREA_REFERENCE');
 check(!out.outside&&!out.overlap_warnings,'OBS_PLACEMENT_WARNING')
 })
}
async function menu(out){
 const {menu,groups,sale,stations}=before;
 check(menu.length&&groups.length,'NO_MENU');
 out.available=menu.filter(m=>m.is_available).length;out.unavailable=menu.length-out.available;
 out.category_count=groups.length;out.active_groups=groups.filter(c=>c.is_active).length;
 out.unknown_stations=menu.filter(m=>m.station_id&&!stations.some(s=>s.id===m.station_id)).length;
 out.unknown_groups=menu.filter(m=>m.category_id&&!groups.some(c=>c.id===m.category_id)).length;
 check(sameSet(menu.filter(m=>m.is_available).map(m=>m.id),sale.map(m=>m.id)),'OBS_SALE_FILTER');
 await screen(admin,'/admin/menu/categories','menu',async p=>{
 stage='menu_groups';
 const cats=p.locator('.nova-admin-cat');await visible(cats.first());
 const counts=await cats.evaluateAll(ns=>ns.map(e=>[e.querySelector('span').textContent,Number(e.querySelector('strong').textContent)]));
 check(counts[0][1]===menu.length&&counts.length===groups.length+1&&groups.every(g=>counts.some(([n,c])=>n===g.name&&c===menu.filter(m=>m.category_id===g.id).length)),'OBS_MENU_CATEGORY_COUNTS');
 const seen=new Set();out.pages=0;out.matched=0;
 for(let page=1;page<=Math.ceil(menu.length/15);page++){
 stage='menu_page_'+page;
 if(page>1){await p.getByRole('button',{name:'Trang sau',exact:true}).click();await visible(p.locator('.nova-pagination [aria-current="page"][aria-label="Trang '+page+'"]'))}
 const rows=p.locator('.nova-menu-admin-card');await visible(rows.first());
 const data=await rows.evaluateAll(ns=>ns.map(n=>[n.querySelector('a').getAttribute('href'),n.querySelector('.nova-menu-admin-copy strong').textContent,n.querySelector('[role="switch"]').getAttribute('aria-checked')]));
 check(data.length===Math.min(15,menu.length-seen.size),'OBS_PAGE_SIZE');
 for(const [href,name,on]of data){
 const item=menu.find(m=>href==='/admin/menu/'+m.id+'/edit');
 check(item&&!seen.has(item.id)&&item.name===name&&String(item.is_available)===on,'OBS_MENU_ITEM');
 seen.add(item.id);out.matched++
 }
 out.pages++;
 }
 check(seen.size===menu.length&&!out.unknown_groups&&!out.unknown_stations,'OBS_MENU_REFERENCES');
 await shot(p,'menu',p.locator('.nova-admin-items'),[p.locator('.nova-menu-admin-copy,.nova-thumb,.nova-admin-items input')])
 })
}
const roleAuth={};
try{
 check(ci&&attempt==='1'&&/^[0-9a-f]{40}$/.test(qa)&&pin,'CI_PREREQUISITES');
 await publicChecks('before');await api('waiter',null,null,401);report.anonymous_guard=401;
 stage='supervisor';admin=await login('admin','SUPERVISOR');
 stage='baseline';before=await snapshot();
 report.inventory={tables:before.tables.length,available:before.tables.filter(t=>t.status==='AVAILABLE').length,no_session_or_items:before.tables.filter(emptyTable).length,areas:before.areas.length,stations:before.stations.length,menu:before.menu.length,queue:before.queue.length,ready_items:before.readyItems.length,late:before.late.length,empty:Object.fromEntries(views.map(v=>[v,zeroDash(v,before[v])]))};
 report.p0='PASSED_READONLY';save();
 stage='chromium';browser=await chromium.launch({headless:true});
 for(const v of views)await step('dashboard_'+v,out=>dashboard(v,out));
 for(const [name,fn]of Object.entries({kds,tables,layout,menu}))await step(name,fn)
}catch(e){report.stop={stage,reason:reason(e)}}
finally{
 await browser?.close().catch(()=>{});
 if(before)try{report.unchanged=compare(before,await snapshot())}catch(e){report.after_error=reason(e)}
 try{await publicChecks('after')}catch(e){report.end_error=reason(e)}
 report.stable_sha=report.build_before===app&&report.build_after===app;
 const baseline=!!report.unchanged&&Object.values(report.unchanged).every(Boolean);
 const valid=baseline&&report.stable_sha&&report.after_service&&report.blocked_writes===0&&!report.stop;
 if(!valid)report.p0='BLOCKED';
 const all=Object.values(report.checks);
 report.status=!valid?'BLOCKED':all.some(x=>x.status==='REVIEW_REQUIRED')?'REVIEW_REQUIRED':all.length===7&&all.every(x=>x.status==='PASSED_BRANCH_ONLY')?'PASSED_BRANCH_ONLY':'PARTIAL_BLOCKED';
 report.finished=now();save();
 const gate={run:report.run,status:report.status,p0:report.p0,stable_sha:report.stable_sha,baseline_unchanged:baseline,cleanup:'No fixture created',business_writes:0,browser_writes_blocked:report.blocked_writes,full_case_upgrades:0,checks_sha256:hash(readFileSync(dir+'CHECKS.json'))};
 writeFileSync(dir+'GATE.json',JSON.stringify(gate,null,2));console.log(JSON.stringify({gate,stage:report.stop,checks:report.checks,inventory:report.inventory}));
 if(report.status!=='PASSED_BRANCH_ONLY')process.exitCode=1
}
