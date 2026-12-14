import {base,app,paths,views,canRead,permit,pinned,identity,emptyTable,normalized,same,sameSet,room,allowMock,mockPath,heading} from "./policy.mjs";
import {mkdirSync,writeFileSync,readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {chromium} from 'playwright';
const {GITHUB_RUN_ID:ci,GITHUB_RUN_ATTEMPT:attempt,GITHUB_SHA:qa,S2_STAGING_PIN:pin}=process.env;
const now=()=>new Date().toISOString(),dir='evidence/',hash=x=>createHash('sha256').update(x).digest('hex');
const report={run:'P3_188_20261214_'+ci,ci,attempt,qa,started:now(),expected_build:app,pr:188,scope:'A3 only. Complete rotation D1 with AreaOut status counts. No business writes.',status:'BLOCKED',http:{},roles:[],business_writes:0,fixtures:0,blocked_writes:0,checks:{},images:[]};
mkdirSync(dir,{recursive:true});
const save=()=>writeFileSync(dir+'CHECKS.json',JSON.stringify(report,null,2));
const labels={waiter:'Phục vụ',kitchen:'Bếp',cashier:'Thu ngân'},perm={waiter:'SERVE_FOOD',kitchen:'VIEW_KDS',cashier:'PROCESS_PAYMENT'};
let stage='preflight',admin,browser,before,deadline=Date.now()+300000;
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
 check(['MENU_WRITE','TABLE_LAYOUT_MANAGE'].every(k=>me.permissions.includes(k)),'PERMISSIONS');report.roles.push({role,qa3:true,me_confirmed:true});return a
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
report.mockPatches=0;
const allIds=['INT-MENU-001','INT-STN-001','INT-LAY-013','INT-LAY-014'];
const selected=process.env.CASES.split(',');
async function step(id,fn){
 if(!selected.includes(id))return;
 stage=id;
 const o=report.checks[id]={at:now(),checks:[],issues:[],status:'BLOCKED'};
 try{check(Date.now()<deadline,'BUDGET');await fn(o);o.status=o.issues.length?'REVIEW_REQUIRED':'ASSERTIONS_OK'}
 catch(e){o.at=stage;o.reason=reason(e);o.error_type=e.name;o.line=String(e.stack).match(/check\.mjs:(\d+)/)?.[1]}
 save()
}
function assertUI(o,ok,why){if(!ok)o.issues.push(why)}
const quiet=async p=>p.evaluate(async()=>{await document.fonts.ready;await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))});
async function shot(p,name,loc,mask=[]){
 await quiet(p);
 const file=name+'.png';
 const bytes=await loc.screenshot({animations:'disabled',mask,maskColor:'#475569',timeout:9500});
 writeFileSync(dir+file,bytes);
 report.images.push({file,sha256:hash(bytes),masked:mask.length>0});
}
const synthetic=[{id:'d2b96cf2-9fd3-498c-bb04-ae6669034188',name:'Trạm thử nghiệm chuẩn bị các loại đồ uống nóng và lạnh theo yêu cầu',is_active:true},{id:'d2b96cf2-9fd3-498c-bb04-ae6669034189',name:'Bếp phụ',is_active:false}];
async function session(mode,work){
 const ctx=await browser.newContext({viewport:{width:1600,height:1000},locale:'vi-VN',timezoneId:'Asia/Ho_Chi_Minh',serviceWorkers:'block'});
 const s={room:{...room(mode==='kit'),status_counts:{AVAILABLE:1},table_count:1},count:0,reads:0,armed:false},layout=['turn','old','kit'].includes(mode);
 try{
 await ctx.addInitScript(({origin,auth})=>{if(location.origin===origin)localStorage.setItem('pos_auth',JSON.stringify(auth))},{origin:base,auth:{accessToken:admin.access_token,expiresAt:Date.now()+admin.expires_in_minutes*60000,staff:admin.staff}});
 await ctx.routeWebSocket('**/*',()=>{});
 await ctx.route('**/*',async r=>{
 const q=r.request(),m=q.method(),url=q.url();
 if(!canRead(m,url)){
 if(m==='PATCH'&&layout&&s.armed&&url===base+mockPath){
 let b;try{b=q.postDataJSON()}catch{}
 if(allowMock(m,url,b,mode)){
 s.armed=false;s.room.decor=b.decor;s.count++;report.mockPatches++;return r.fulfill({json:s.room})
 }}
 if(!['GET','HEAD','OPTIONS'].includes(m))report.blocked_writes++;
 return r.abort('blockedbyclient')
 }
 if(layout&&url===base+paths.areas){s.reads++;return r.fulfill({json:[s.room]})}
 if(layout&&url===base+paths.tables)return r.fulfill({json:[{id:'f412cb9e-3ff1-4fe8-b66f-e771a1f06888',code:'QA188',seats:2,status:'AVAILABLE',shape:'RECT',area_id:s.room.id,area_name:s.room.name,pos_x:2,pos_y:9,rotated:false,opened_at:null,guest_count:null,ready_items:0,ordered_items:0,current_session_id:null,merged_into_table_id:null}]});
 if(mode==='long'&&url===base+paths.stations)return r.fulfill({json:synthetic});
 return r.continue()
 });
 const p=await ctx.newPage();p.setDefaultTimeout(7500);
 p.on('pageerror',e=>{(report.page_errors??=[]).push({name:['TypeError','ReferenceError','RangeError'].includes(e.name)?e.name:'other',stage})});
 try{await work(p,s)}catch(e){
 report.diagnostic={stage,reads:s.reads,patches:s.count,route:['/admin/layout','/tables','/dashboard','/admin/stations','/login'].includes(new URL(p.url()).pathname)?new URL(p.url()).pathname:'other',toggle:await p.locator('.nova-view-toggle').count(),canvas:await canvas(p).count(),h1:await p.locator('h1').count(),errors:await p.locator('[role="alert"]').count()};
 throw e
 }
 }finally{await ctx.close()}
}
async function open(p,path,k,expected){
 const [res]=await Promise.all([p.waitForResponse(r=>r.url()===base+paths[k]&&r.request().method()==='GET',{timeout:15000}),p.goto(base+path,{waitUntil:'domcontentloaded',timeout:23000})]);
 check(res.status()===200&&!res.fromServiceWorker(),'RESPONSE');
 check(same(await res.json(),expected),'API_CHANGED');await quiet(p)
}
const widths=[[1536,730],[1920,885],[1101,900],[1100,900],[900,900],[899,900],[761,900],[760,900],[375,812]];
async function measure(rows,isMenu){
 return rows.evaluateAll((ls,menu)=>{
 const rect=e=>{const b=e.getBoundingClientRect();return [b.x,b.y,b.width,b.height].map(x=>Math.round(x*10)/10)};
 return ls.map(l=>{
 const box=l.getBoundingClientRect(),cols=Array.from(l.children).map(rect);
 const controls=[...l.querySelectorAll('input,button')];
 const bad=controls.some(e=>{
 const r=e.getBoundingClientRect();
 if(r.width<4||r.height<4||r.left<-1||r.right>innerWidth+1||r.left<box.left-1||r.right>box.right+1||r.top<box.top-1||r.bottom>box.bottom+1||e.scrollHeight>e.clientHeight+2||e.scrollWidth>e.clientWidth+2&&e.tagName==='BUTTON')return true;
 for(let a=e.parentElement;a&&a!==document.body;a=a.parentElement){let b=a.getBoundingClientRect();if(['clip','hidden'].includes(getComputedStyle(a).overflowX)&&(r.left<b.left-1||r.right>b.right+1))return true}
 return false
 });
 const name=l.querySelector('strong'),badge=l.querySelector('.nova-cfg-title > :last-child');
 return {cols,controls:controls.map(rect),bad,row:rect(l),pill:!menu&&parseFloat(getComputedStyle(badge).borderTopLeftRadius)>0,oneLine:!menu&&Math.abs(cols[0][1]+cols[0][3]/2-cols[1][1]-cols[1][3]/2)<3,nameFits:!menu&&name.scrollWidth<=name.clientWidth+2}
 })
 },isMenu)
}
async function menu(o){
 const data=before.groups;
 check(data.length>=2&&new Set(data.map(x=>x.id)).size===data.length,'GROUP_DATA');
 await session('live',async p=>{
 stage='menu.get';await open(p,'/admin/menu/categories','groups',data);
 await p.getByRole('tab',{name:/^Nhóm món/}).click();
 const list=p.locator('section[aria-labelledby="nova-category-list-title"]'),rows=list.locator('li.nova-admin-row'),head=list.locator('.nova-admin-row--head');
 await rows.first().waitFor();check(await rows.count()===data.length,'GROUP_COUNT');
 for(const [i,g]of data.entries()){
 stage='menu.identity.'+i;
 const row=rows.nth(i),name=row.getByRole('textbox',{name:'Tên nhóm',exact:true}),order=row.getByRole('textbox',{name:'Thứ tự',exact:true});
 check(await name.count()===1&&await order.count()===1,'ACCESSIBLE_NAME');
 assertUI(o,await name.getAttribute('id')==='category-name-'+g.id&&await order.getAttribute('id')==='category-order-'+g.id&&await name.inputValue()===g.name&&await order.inputValue()===String(g.sort_order)&&await row.getByText(g.is_active?'Đang bật':'Đã tắt',{exact:true}).count()===1&&await row.getByRole('button',{name:(g.is_active?'Tắt':'Bật')+' nhóm món '+g.name,exact:true}).isEnabled(),'GROUP_'+i)
 }
 o.liveGroups=data.length;
 for(const [w,h] of widths){
 stage='menu.width.'+w;await p.setViewportSize({width:w,height:h});await quiet(p);
 const shown=await head.isVisible(),ms=await measure(rows,true);
 const hw=await head.locator(':scope > span').evaluateAll(ns=>ns.map(n=>n.getBoundingClientRect().x));
 const separated=ms.every(m=>m.controls[0][0]+m.controls[0][2]<=m.controls[1][0]);
 const aligned=ms.every(r=>r.cols.every((c,j)=>Math.abs(c[0]-ms[0].cols[j][0])<=1&&Math.abs(c[0]-hw[j])<=2));
 let tabs=0;
 await rows.first().locator('input').first().focus();
 for(const [i,g]of data.entries()){
 for(const css of ['input[id^=category-name]','input[id^=category-order]','button:last-child']){
 const target=rows.nth(i).locator(css);
 if(await target.evaluate(e=>e===document.activeElement))tabs++;
 await p.keyboard.press('Tab')
 }}
 const overflow=await p.evaluate(()=>document.documentElement.scrollWidth-innerWidth);
 o.checks.push({w,h,shown,aligned,tabs,overflow,geometry:ms});
 assertUI(o,shown===(w>760)&&(!shown||(aligned&&separated))&&tabs===3*data.length&&ms.every(m=>!m.bad)&&overflow<=1,'WIDTH_'+w);
 await shot(p,'menu_'+w,list,[list.locator('input')])
 }
 })
}
async function stations(o){
 for(const mode of ['live'])await session(mode,async p=>{
 const data=mode==='live'?before.stations:synthetic;
 check(data.length&&new Set(data.map(x=>x.id)).size===data.length&&new Set(data.map(x=>x.name)).size===data.length,'AMBIGUOUS_STATION');
 stage=mode+'.get';await open(p,'/admin/stations','stations',data);
 const list=p.locator('ul.nova-station-list'),rows=list.locator('li.nova-cfg-row');
 await rows.first().waitFor();check(await rows.count()===data.length,'STATION_COUNT');
 for(const [i,x] of data.entries()){
 const r=rows.nth(i);stage=mode+'.station.'+i;
 assertUI(o,await r.locator('strong').innerText()===x.name&&await r.getByText(x.is_active?'Đang dùng':'Đã tắt',{exact:true}).count()===1&&await r.getByRole('button',{name:'Đổi tên trạm '+x.name,exact:true}).isEnabled()&&await r.getByRole('button',{name:(x.is_active?'Tắt':'Bật')+' trạm '+x.name,exact:true}).isEnabled(),mode+'_ROW_'+i)
 }
 o[mode+'Count']=data.length;
 for(const [w,h] of [[1920,885],[1924,885]]){
 stage=mode+'.stationWidth.'+w;await p.setViewportSize({width:w,height:h});await quiet(p);
 const ms=await measure(rows,false),overflow=await p.evaluate(()=>document.documentElement.scrollWidth-innerWidth);
 let focus=0;await rows.first().locator('button').first().focus();
 for(const b of await rows.locator('button').all()){
 if(await b.evaluate(e=>document.activeElement===e))focus++;
 await p.keyboard.press('Tab')
 }
 const gaps=await rows.evaluateAll(ls=>ls.map(r=>{
 const px=v=>parseFloat(v),style=getComputedStyle(r);
 const space=r.getBoundingClientRect().width-['paddingLeft','paddingRight','borderLeftWidth','borderRightWidth'].reduce((sum,k)=>sum+px(style[k]),0);
 const widths=Array.from(r.children,e=>e.getBoundingClientRect().width);
 const required=widths[0]+widths[1]+px(style.columnGap);
 return {space,required,wrap:style.flexWrap,gap:px(style.columnGap),fits:space>=required};
 }));
 o.checks.push({mode,w,h,focus,overflow,geometry:ms,gaps});
 for(const [i,r]of ms.entries())assertUI(o,r.oneLine||!gaps[i].fits&&gaps[i].wrap==='wrap','FITS_BUT_WRAPPED_'+w+'_'+i);
 assertUI(o,ms.every(m=>m.pill&&m.nameFits&&!m.bad)&&overflow<=1&&focus===2*data.length,mode+'_WIDTH_'+w);
 await shot(p,'station_'+mode+'_'+w,list,mode==='live'?[list.locator('strong')]:[])
 }
 })
}
const canvas=p=>p.locator('.nova-layout-canvas[aria-label="Mặt bằng QA 188"]');
const door=p=>canvas(p).locator('.nova-layout-decor:has(.nova-decor--door)');
const cw=['up','right','down','left','up'];
async function orientation(p,root){
 const svg=root.locator('.nova-decor--door svg');
 await svg.waitFor();await quiet(p);
 return svg.evaluate(el=>{
 const b=el.getBoundingClientRect(),v=b.height>b.width;
 const m=new DOMMatrix(getComputedStyle(el).transform==='none'?undefined:getComputedStyle(el).transform);
 if(!el.querySelector('path')||Math.abs(b.width/b.height-(v?.5:2))>.25||!b.width)return 'unknown';
 return v?(m.a<0?'right':'left'):(m.d<0?'down':'up')
 })
}
async function loadRoom(p,s,path){
 const n=s.reads;
 if(path)await p.goto(base+path,{waitUntil:'domcontentloaded',timeout:17000});
 else await p.reload({waitUntil:'domcontentloaded',timeout:17000});
 if(path==='/tables'){
 const toggle=p.locator('.nova-view-toggle button').first();
 await toggle.waitFor();if(await toggle.isVisible()&&await toggle.getAttribute('aria-pressed')==='false')await toggle.click();
 }
 await canvas(p).waitFor();await quiet(p);check(s.reads>n,'MOCK_LIST_MISSING')
}
async function action(p,s,op){
 const n=s.count;s.armed=true;
 try{
 const [r]=await Promise.all([p.waitForResponse(r=>r.url()===base+mockPath&&r.request().method()==='PATCH'),op()]);
 await r.finished();await quiet(p);check(r.status()===200&&n+1===s.count,'MOCK_COUNT')
 }finally{s.armed=false}
}
async function turn(o){
 for(const key of ['button','key'])await session('turn',async(p,s)=>{
 stage='turn.'+key+'.initial';await loadRoom(p,s,'/admin/layout');
 check(!('flip' in s.room.decor[0])&&await orientation(p,door(p))==='up','LEGACY_INPUT');
 const maps={tables:p,dashboard:p};
 for(let i=1;i<=4;i++){
 const id=key+'_'+i;
 stage=id+'.select';await door(p).click();
 const tool=p.locator('button[title="Xoay (R)"]');await tool.waitFor();
 stage=id+'.rotate';await action(p,s,()=>key==='key'?p.keyboard.press('r'):tool.click());
 const d=s.room.decor[0],a={id,decor:d,expected:cw[i],patch:heading(d),visible:await orientation(p,door(p))};
 o.checks.push(a);stage=id+'.reload';await loadRoom(p,s);a.reloaded=await orientation(p,door(p));
 if(key==='button')await shot(p,'rotate_'+id,canvas(p));
 for(const [name,q]of Object.entries(maps)){
 stage=id+'.'+name;await loadRoom(q,s,'/'+name);
 a[name]=await orientation(q,canvas(q));if(key==='button')await shot(q,'rotate_'+id+'_'+name,canvas(q))
 }
 await loadRoom(p,s,'/admin/layout');
 assertUI(o,['patch','visible','reloaded','tables','dashboard'].every(k=>a[k]===cw[i])&&typeof d.flip==='boolean'&&same(s.room.decor[1],room().decor[1]),id)
 }
 stage='bar.'+key;
 const bar=canvas(p).locator('.nova-layout-decor:has(.nova-decor--bar)');await bar.click();
 await action(p,s,()=>key==='key'?p.keyboard.press('r'):p.locator('button[title="Xoay (R)"]').click());
 await loadRoom(p,s);
 const b=s.room.decor[1],bb=await bar.boundingBox();assertUI(o,b.w===1&&b.h===6&&!b.flip&&bb.height>bb.width*5&&heading(s.room.decor[0])==='up','BAR_'+key);
 o[key+'Bar']=b;o[key+'MockReads']=s.reads;check(s.count===5,'PATCH_COUNT')
 })
}
async function drag(o){
 for(const mode of ['old','kit'])await session(mode,async(p,s)=>{
 for(let n=1;n<=4;n++){
 s.room=room(mode==='kit');const id=mode+'_'+n;
 stage=id+'.open';await loadRoom(p,s,'/admin/layout');
 const src=mode==='kit'?p.locator('button[aria-label="Thêm cửa ra vào"]'):door(p);
 await src.scrollIntoViewIfNeeded();await quiet(p);
 const box=await src.boundingBox(),c=await canvas(p).boundingBox(),unit=c.width/s.room.cols;
 check(box&&unit>10,'DRAG_BOX');
 const x=c.x+unit*7.22,y=c.y+unit*5.22;
 stage=id+'.pointer';await p.mouse.move(box.x+box.width/2,box.y+box.height/2);await p.mouse.down();await p.mouse.move(x,y,{steps:16});
 const snap=canvas(p).locator('.nova-layout-snap');
 await snap.waitFor();
 const a={id,presses:n,expected:cw[n],initial:await orientation(p,snap),previews:[]};o.checks.push(a);
 for(let i=1;i<=n;i++){
 stage=id+'.press.'+i;await p.keyboard.press('r');await quiet(p);await p.waitForTimeout(200);
 a.previews.push(await orientation(p,snap));
 if(n===4||n===1&&i===1)await shot(p,'drag_'+id+'_r'+i,canvas(p))
 }
 a.snap=await snap.evaluate(e=>[parseFloat(e.style.left)/48,parseFloat(e.style.top)/48]);
 stage=id+'.drop';await action(p,s,()=>p.mouse.up());
 const d=s.room.decor[0];a.decor=d;a.patch=heading(d);a.visible=await orientation(p,door(p));
 await shot(p,'drag_'+id+'_drop',canvas(p));stage=id+'.reload';await loadRoom(p,s);a.reloaded=await orientation(p,door(p));await shot(p,'drag_'+id+'_reload',canvas(p));
 assertUI(o,a.snap[0]===d.x&&a.snap[1]===d.y&&d.x===Math.round(7.22-d.w/2)&&d.y===Math.round(5.22-d.h/2),id+'_CELL');
 assertUI(o,a.previews.at(-1)===a.visible,id+'_PREVIEW_DROP');
 assertUI(o,a.visible===a.patch&&a.patch===a.reloaded,id+'_RELOAD');
 assertUI(o,a.patch===cw[n],id+'_CLOCKWISE')
 }
 check(s.count===4,'PATCH_COUNT')
 })
}
try{
 check(ci&&attempt==='1'&&/^[0-9a-f]{40}$/.test(qa)&&pin&&selected.length&&selected.every(x=>allIds.includes(x)),'CI_INPUT');
 await publicChecks('before');stage='supervisor';admin=await login('admin','SUPERVISOR');
 stage='baseline';before=await snapshot();check(!before.areas.some(a=>a.id===room().id),'COLLISION');
 stage='chromium';browser=await chromium.launch({headless:true});report.chromium=browser.version();
 for(const [i,fn] of [menu,stations,turn,drag].entries())await step(allIds[i],fn)
}catch(e){report.stop={stage,reason:reason(e)}}
finally{
 await browser?.close().catch(()=>{});
 if(before)try{report.unchanged=compare(before,await snapshot())}catch(e){report.after_error=reason(e)}
 try{await publicChecks('after')}catch(e){report.end_error=reason(e)}
 report.stable_sha=report.build_before===app&&report.build_after===app;
 const baseline=!!report.unchanged&&Object.values(report.unchanged).every(Boolean);
 const valid=!!(baseline&&report.stable_sha&&report.after_service&&report.blocked_writes===0&&!report.stop);
 const results=Object.fromEntries(Object.entries(report.checks).map(([k,v])=>[k,valid?v.status:'BLOCKED']));
 report.status=!valid||Object.values(results).includes('BLOCKED')?'BLOCKED':Object.values(results).includes('REVIEW_REQUIRED')?'REVIEW_REQUIRED':'ASSERTIONS_OK';
 report.finished=now();save();
 const gate={run:report.run,status:report.status,valid,results,stable_sha:report.stable_sha,baseline_unchanged:baseline,cleanup:'Mock state discarded by closing browser contexts. No staging fixture.',business_writes:0,browser_writes_blocked:report.blocked_writes,checks_sha256:hash(readFileSync(dir+'CHECKS.json'))};
 writeFileSync(dir+'GATE.json',JSON.stringify(gate,null,2));console.log(JSON.stringify({gate,stage:report.stop}));
 if(report.status!=='ASSERTIONS_OK')process.exitCode=1
}
