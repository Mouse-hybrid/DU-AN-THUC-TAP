import assert from 'node:assert/strict';
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(x);
export async function nativeSwipe(cdp,start,end){await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{...start,id:7}]});try{for(let i=1;i<=12;i++){await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:start.x+(end.x-start.x)*i/12,y:start.y+(end.y-start.y)*i/12,id:7}]});await new Promise(resolve=>setTimeout(resolve,25));}}finally{await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});}}
export function allowMove(q,f,t){
 const b=q.body;
 return uuid(f?.id)&&uuid(f?.area_id)&&q.method==='PATCH'&&q.url==='https://staging.novapos.io.vn/api/v1/tables/'+f.id&&b&&Object.keys(b).every(k=>['area_id','pos_x','pos_y'].includes(k))&&Number.isInteger(t?.x)&&Number.isInteger(t?.y)&&b.pos_x===t.x&&b.pos_y===t.y&&(!('area_id'in b)||b.area_id===f.area_id);
}
export function dragPoints(c,b,t,v){
 assert.ok([c.x,c.y,c.width,c.cols,b.x,b.y,b.width,b.height,v.width,v.height].every(Number.isFinite));
 assert.ok(c.width>0&&c.cols>0&&b.width>0&&b.height>0&&Number.isInteger(t.x)&&Number.isInteger(t.y));
 const unit=c.width/c.cols,start={x:b.x+b.width/2,y:b.y+b.height/2},end={x:c.x+t.x*unit+b.width/2,y:c.y+t.y*unit+b.height/2};
 for(const p of[start,end])assert.ok(p.x>2&&p.y>2&&p.x<v.width-2&&p.y<v.height-2,'TOUCH_POINT_OUTSIDE_VIEWPORT');
 return{start,end,unit};
}
export function createFailureState(state,http){return state.ambiguous?{ambiguous:true,rejected:false}:Number.isInteger(http)&&http>=400&&http<500?{ambiguous:false,rejected:true}:{ambiguous:true,rejected:false};}
export function horizontalDelta(a,b){return Math.max(Math.abs(a.x-b.x),Math.abs(a.pageX-b.pageX),Math.abs(a.visualX-b.visualX),...a.ancestors.map((s,i)=>Math.abs(s.x-(b.ancestors[i]?.x??s.x))));}
export function hitPoints(c,b,t){const unit=c.width/c.cols;return{start:{x:b.x+b.width/2,y:b.y+b.height/2},end:{x:c.x+t.x*unit+b.width/2,y:c.y+t.y*unit+b.height/2}};}
export function prior375Valid(p,app){const v=p?.viewports?.[0],m=v?.moves?.[0];return !!p&&p.app_sha===app&&p.build_before===app&&p.build_after===app&&p.qa_sha==='9bcbeb8cc71d42769d52ba5e2e0c5dd60edfde57'&&p.ci_run_id==='47257225357'&&p.cleanup_pass&&p.foreign_unchanged&&p.dashboard_unchanged&&p.queue_unchanged&&p.blocked_writes?.length===0&&p.issues?.length===0&&v?.width===375&&v.tap_selected&&v.readable&&m?.http===200&&m.preview&&m.matched&&m.write_count===1&&m.before?.id===p.fixture?.id&&m.after?.id===p.fixture?.id&&m.before.pos_x===2&&m.before.pos_y===2&&m.after.pos_x===4&&m.after.pos_y===3&&gestureValid(m.events,m.points.end,m.points.start)&&p.ui_writes?.length===1&&allowMove(p.ui_writes[0],p.fixture,{x:4,y:3})&&p.ui_writes[0].http===200&&p.screenshots?.some(s=>s.file==='touch_375_selected.png'&&s.sha256==='cdfd105ea0955fdf8afa0c100f80685398aa7f5422915388924151255547a8a7');}
export function stableQueue(rows){return rows.map(q=>Object.fromEntries(['id','order_id','order_item_id','menu_item_id','table_code','station_id','quantity','status','item_status','priority','note','queued_at','started_at','done_at'].filter(k=>Object.hasOwn(q,k)).map(k=>[k,q[k]]))).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)));}
export function gestureValid(events,end,start){return Array.isArray(events)&&events.length>=3&&events[0].type==='pointerdown'&&events.at(-1).type==='pointerup'&&events.filter(e=>e.type==='pointerdown').length===1&&events.filter(e=>e.type==='pointerup').length===1&&events.some(e=>e.type==='pointermove')&&events.every(e=>['pointerdown','pointermove','pointerup'].includes(e.type)&&e.pointerType==='touch'&&e.trusted===true&&e.own===true&&e.pointerId===events[0].pointerId)&&(!end||Math.hypot(events.at(-1).x-(start?events[0].x:0)-(end.x-(start?.x??0)),events.at(-1).y-(start?events[0].y:0)-(end.y-(start?.y??0)))<=2);}
export function tableReadability(el,code){
 const e=el.querySelector('.nova-floor-top strong');if(!e)return{readable:false,reason:'MISSING_CODE'};const b=e.getBoundingClientRect(),range=document.createRange();range.selectNodeContents(e);const rects=[...range.getClientRects()];let clipped=false;
 for(let a=e;a;a=a.parentElement){const s=getComputedStyle(a),z=a.getBoundingClientRect();for(const t of rects){if(['hidden','clip','auto','scroll'].includes(s.overflowX)&&(t.left<z.left-1||t.right>z.right+1))clipped=true;if(['hidden','clip','auto','scroll'].includes(s.overflowY)&&(t.top<z.top-1||t.bottom>z.bottom+1))clipped=true;}}
 const inside=rects.length>0&&rects.every(z=>z.left>=0&&z.top>=0&&z.right<=innerWidth&&z.bottom<=innerHeight);const center=document.elementFromPoint(b.x+b.width/2,b.y+b.height/2);const painted=!!center&&el.contains(center);
 return{readable:e.textContent.trim()===code&&b.width>0&&b.height>0&&!clipped&&inside&&painted,clipped,inside,painted,text:e.textContent.trim(),width:b.width,height:b.height};
}
export function gateErrors(r){
 const e=[],need=(x,s)=>{if(!x)e.push(s);};
 need(r.build_before===r.app_sha&&r.build_after===r.app_sha&&/^[a-f0-9]{40}$/.test(r.app_sha??''),'build');
 need(/^[a-f0-9]{40}$/.test(r.qa_sha??'')&&!!r.ci_run_id&&!!r.ci_attempt,'provenance');
 need(r.role_verified===true&&r.cleanup_pass===true&&r.foreign_unchanged===true&&r.dashboard_unchanged===true&&r.queue_unchanged===true,'baseline/cleanup');
 need(r.blocked_writes?.every((w,i)=>w.kind==='owned_move'&&r.case_status==='Failed'&&r.issues?.some(x=>x.code==='OWNED_UI_MOVE_REJECTED'&&x.denied_index===i&&x.product&&x.established_input))&&!r.runner_error&&!r.interrupted,'execution');
 if(r.case_status==='Passed'){
  const prior=prior375Valid(r.prior375,r.app_sha);
  need(r.viewports?.length===3&&r.issues?.length===0,'full scope');
  for(const [width,height]of[[375,812],[768,1024],[1366,768]]){
   const v=r.viewports?.find(v=>v.width===width&&v.height===height);
   need(v?.completed&&v.tap_selected&&v.no_accidental_business&&v.reload_matches&&v.readable&&v.native_scroll_observed,'viewport '+width);
   const inherited=width===375&&prior;
   need(v?.moves?.length===(inherited?1:2)&&v.moves.every((x,k)=>{const i=inherited?1:k;return x.http===200&&x.matched&&x.trusted_touch&&x.preview&&x.write_count===1&&gestureValid(x.events)&&x.before?.id===r.fixture?.id&&x.after?.id===r.fixture?.id&&x.before.pos_x===(i?4:2)&&x.before.pos_y===(i?3:2)&&x.after.pos_x===(i?6:4)&&x.after.pos_y===(i?4:3);}),'moves '+width);
   if(width===375)need(v?.horizontal_scroll_delta>10,'mobile horizontal scroll');
  }
  need(r.ui_writes?.length===(prior?5:6),'exact new write count');
  need(r.ui_writes?.every(w=>w.http===200&&allowMove(w,r.fixture,w.body?.pos_x===4?{x:4,y:3}:{x:6,y:4})),'owned write trace');
  need([375,768,1366].every(width=>r.ui_writes?.filter(w=>w.viewport===width).length===(width===375&&prior?1:2)),'disjoint viewport trace');
  need([375,768,1366].every(width=>['selected','after_scroll'].every(s=>width===375&&s==='selected'&&prior||r.screenshots?.some(x=>x.file==='touch_'+width+'_'+s+'.png'&&/^[a-f0-9]{64}$/.test(x.sha256)))),'visual evidence');
 }else need(r.case_status==='Failed'&&r.issues?.some(x=>x.product&&x.established_input),'valid failure');
 return e;
}
