import assert from'node:assert/strict';
export const BASE='https://staging.novapos.io.vn',MODE='EXPO_THREE_GROUP_ORDER_ONLY',OUTLET='bf3373d1-afba-406a-8b5c-edbe5b076a67';
export const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(x);
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
export function decision(c,f={}){if(!f.execute||c?.enabled!==true)return{execute:false};assert.equal(c.mode,MODE);assert.equal(f.consent,MODE);assert.equal(f.attempt,'1','NO_FRESH_RERUN');assert.match(c.app_sha??'',/^[a-f0-9]{40}$/);assert.match(c.request_id??'',/^QA_EXPO_ORDER_[A-Za-z0-9_]{6,80}$/);return{execute:true};}
export function activation(c,p,attempt,used=[]){if(used.includes(c?.request_id)||!p||c?.request_id===p.request_id||attempt!=='1'||c?.enabled!==true)return false;return decision(c,{execute:true,consent:MODE,attempt}).execute;}
export function allowed(q,s){
 if(!s.authorized||!uuid(q.key))return false;const o=s.ops.find(o=>o.key===q.key&&o.method===q.method&&o.path===q.path&&same(o.body,q.body));if(!o)return false;
 if(['area','table','open','order','add'].includes(o.kind)&&s.cleaning&&(!o.attempted||o.confirmed||o.rejected&&!o.ambiguous))return false;
 const g=s.groups.find(g=>g.label===o.group),post=(path,body)=>o.method==='POST'&&o.path===path&&same(o.body,body),patch=(path,body)=>o.method==='PATCH'&&o.path===path&&same(o.body,body);
 if(o.kind==='area')return post('/api/v1/areas',s.areaBody);
 if(o.kind==='archive_area')return s.cleaning&&uuid(s.area?.id)&&patch('/api/v1/areas/'+s.area.id,{is_active:false});
 if(!g||!['A','B','C'].includes(g.label))return false;
 if(o.kind==='table')return uuid(s.area?.id)&&post('/api/v1/tables',{...g.tableBody,area_id:s.area.id});
 if(o.kind==='open')return uuid(g.table?.id)&&post('/api/v1/tables/'+g.table.id+'/open-session',{guest_count:1});
 if(o.kind==='order')return uuid(g.session_id)&&post('/api/v1/orders',{table_session_id:g.session_id});
 if(o.kind==='add'){
  const e=o.row;if(!e||e.menu_item_id!==s.menu?.id||e.quantity!==1||e.note!==s.run_id+' '+g.label+(e.pilot?' PILOT':' MAIN')||e.priority!==(e.pilot?'NORMAL':g.priority)||e.pilot&&g.label!=='A')return false;
  return uuid(g.order_id)&&post('/api/v1/orders/'+g.order_id+'/items',{items:[{menu_item_id:e.menu_item_id,quantity:1,note:e.note,priority:e.priority}]});
 }
 if(o.kind==='send')return !s.cleaning&&s.capability===true&&Number.isInteger(o.version)&&o.version>0&&g.expected.filter(e=>!e.pilot).length===1&&post('/api/v1/orders/'+g.order_id+'/send-to-kitchen?expected_version='+o.version,undefined);
 const e=g.expected.find(e=>e.id===o.item_id),ownItem=uuid(g.order_id)&&uuid(e?.id),path='/api/v1/orders/'+g.order_id+'/items/'+o.item_id;
 if(o.kind==='void')return ownItem&&(s.capability===true||o.pilot===true&&e.pilot&&g.label==='A')&&post(path+'/void',{reason:s.run_id+(o.pilot?' capability':' cleanup')});
 if(o.kind==='delete')return s.cleaning&&ownItem&&o.method==='DELETE'&&o.path===path&&o.body===undefined;
 if(o.kind==='recall')return s.cleaning&&s.capability===true&&ownItem&&post(path+'/recall',{reason:s.run_id+' cleanup'});
 if(o.kind==='cancel')return s.cleaning&&uuid(g.table?.id)&&uuid(g.session_id)&&post('/api/v1/tables/'+g.table.id+'/session/cancel',{reason:s.run_id+' cleanup'});
 if(o.kind==='archive_table')return s.cleaning&&uuid(g.table?.id)&&patch('/api/v1/tables/'+g.table.id,{is_active:false});
 return false;
}
export const paidZero=value=>typeof value==='number'?Number.isFinite(value)&&value===0:typeof value==='string'&&/^[+-]?(?:0+(?:\.0*)?|\.0+)(?:[eE][+-]?\d+)?$/.test(value);
export function validateOrder(d,g,{requirePayment=false}={}){
 assert.equal(d.id,g.order_id,'FOREIGN_ORDER');assert.equal(d.table_session_id,g.session_id,'FOREIGN_SESSION');if(requirePayment)assert.ok(Object.hasOwn(d,'amount_paid'),'PAYMENT_PROOF_MISSING');if(Object.hasOwn(d,'amount_paid'))assert.ok(paidZero(d.amount_paid),'OWNED_ORDER_PAID');assert.ok(Number.isInteger(d.current_version)&&d.current_version>0);
 assert.equal(d.items.length,g.expected.length,'UNEXPECTED_ITEM_COUNT');const seen=new Set();
 for(const i of d.items){assert.ok(uuid(i.id)&&!seen.has(i.id),'DUPLICATE_ITEM');seen.add(i.id);const e=g.expected.find(e=>e.note===i.note);assert.ok(e,'FOREIGN_NOTE');assert.equal(d.items.filter(x=>x.note===e.note).length,1);assert.equal(i.menu_item_id,e.menu_item_id);assert.equal(i.quantity,e.quantity);assert.equal(i.priority,e.priority);if(e.id)assert.equal(i.id,e.id,'FOREIGN_ITEM');}
 return d;
}
export function microtime(value){assert.equal(typeof value,'string');const m=/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.(\d{1,6}))?(?:Z|[+-]\d\d:\d\d)$/.exec(value);assert.ok(m,'INVALID_QUEUE_TIMESTAMP');const ms=Date.parse(value);assert.ok(Number.isFinite(ms));return BigInt(ms)*1000n+BigInt((m[1]??'').padEnd(6,'0').slice(3)||'0');}
export function verifyGroups(rows,queue,groups){
 assert.deepEqual(groups.map(g=>g.label),['A','B','C']);for(const key of ['session_id','order_id'])assert.equal(new Set(groups.map(g=>g[key])).size,3);
 const own=rows.filter(t=>groups.some(g=>g.session_id===t.table_session_id));assert.equal(own.length,3,'OWNED_GROUP_COUNT');const times={};
 for(const g of groups){const xs=own.filter(t=>t.table_session_id===g.session_id);assert.equal(xs.length,1);const t=xs[0],live=g.expected.filter(e=>!e.pilot);assert.equal(live.length,1);const e=live[0];
  assert.equal(t.table_code,g.table.code);assert.equal(t.total,1);assert.equal(t.ready_count,0);assert.equal(t.state,'IN_PROGRESS');assert.equal(t.top_priority,g.priority);assert.equal(t.items.length,1);const i=t.items[0];assert.equal(i.order_item_id,e.id);assert.equal(i.order_id,g.order_id);for(const k of ['quantity','note','priority'])assert.equal(i[k],e[k]);assert.equal(i.menu_item_name,e.name);assert.equal(i.status,'SENT');
  const qs=queue.filter(q=>q.order_item_id===e.id);assert.equal(qs.length,1,'OWNED_QUEUE_COUNT');const q=qs[0];assert.equal(q.order_id,g.order_id);assert.equal(q.station_id,e.station_id);assert.equal(q.menu_item_name,e.name);assert.equal(q.note,e.note);assert.equal(q.quantity,1);assert.equal(q.priority,g.priority);assert.equal(q.status,'QUEUED');assert.equal(q.item_status,'SENT');assert.equal(microtime(t.oldest_queued_at),microtime(q.queued_at));times[g.label]=q.queued_at;
 }
 assert.ok(microtime(times.A)<microtime(times.B)&&microtime(times.B)<microtime(times.C),'ACTUAL_QUEUE_FIFO_PREREQUISITE');
 const order=own.map(t=>groups.find(g=>g.session_id===t.table_session_id).label);return{order,timestamps:times,timestamps_valid:true,order_matches:same(order,['C','A','B']),groups:groups.map(g=>({label:g.label,table_id:g.table.id,table_code:g.table.code,session_id:g.session_id,order_id:g.order_id,item_id:g.expected.find(e=>!e.pilot).id,priority:g.priority}))};
}
export const receipt=(prior,res)=>prior.ambiguous?{ambiguous:true,rejected:false}:res?.appRejection&&[400,401,403,404,409,422].includes(res.http)?{ambiguous:false,rejected:true}:{ambiguous:true,rejected:false};
export const safeFailure=(phase,e)=>'CHECK_FAILED_'+String(phase).replace(/[^A-Z0-9_]/g,'_')+'_'+(['AssertionError','TimeoutError','AbortError'].includes(e?.name)?e.name:'Error');
export function gateErrors(r){
 const errors=[];for(const k of ['role_verified','outlet_verified','capability','api_observed','ui_observed','refresh_get','timestamps_valid','cleanup_pass','baseline_unchanged','build_stable'])if(r[k]!==true)errors.push(k.toUpperCase());
 if(!/^[a-f0-9]{40}$/.test(r.app_sha??'')||!/^[a-f0-9]{40}$/.test(r.qa_sha??'')||!/^\d+$/.test(r.ci_run_id??'')||r.ci_attempt!=='1'||r.build_before!==r.app_sha||r.build_after!==r.app_sha)errors.push('PROVENANCE');
 if(r.browser_write_attempts?.length||r.http_fixtures!==false||r.service_workers!=='block')errors.push('BROWSER_BOUNDARY');
 if(!r.proof?.timestamps_valid||r.proof?.groups?.length!==3)errors.push('THREE_GROUP_PROOF');
 const api=same(r.api_order,['C','A','B']),ui=same(r.ui_order,['C','A','B']);if((!api||!ui)&&!r.findings?.length)errors.push('ORDER_ORACLE_MISSING');
 for(const file of ['group_order.png','group_A.png','group_B.png','group_C.png'])if(!r.screenshots?.some(x=>x.file===file&&/^[a-f0-9]{64}$/.test(x.sha256??'')))errors.push('PNG_'+file);
 try{validateEvidence(r);}catch{errors.push('RAW_BROWSER_API_UI_EVIDENCE_INVALID');}return[...errors,...(r.errors??[])];
}

export const canonical=x=>Array.isArray(x)?x.map(canonical):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])])):x;
export function projection(r){const keys=['run_id','app_sha','qa_sha','ci_run_id','ci_attempt','groups','role_verified','outlet_verified','capability','capability_http','api_observed','ui_observed','refresh_get','timestamps_valid','initial_ready','api_order','ui_order','ui_cards','api_rows','api_queue','initial_browser_rows','initial_browser_queue','browser_rows','browser_queue','proof','initial_browser_proof','browser_proof','refresh_observation','screenshots','findings','browser_write_attempts','http_fixtures','service_workers'];return canonical(Object.fromEntries(keys.map(k=>[k,r[k]])));}
export function reportGroups(r){assert.match(r.run_id??'',/^QA_EXPO_ORDER_[A-Za-z0-9_]{6,80}$/);assert.deepEqual(r.groups?.map(g=>g.label),['A','B','C']);return r.groups.map((g,index)=>{assert.equal(g.priority,index===2?'RUSH':'NORMAL');for(const id of [g.table_id,g.session_id,g.order_id])assert.ok(uuid(id));assert.match(g.table_code,new RegExp('^EO[a-f0-9]{6}'+g.label+'$'));assert.equal(g.items.filter(e=>!e.pilot).length,1);assert.ok(g.items.filter(e=>e.pilot).length<=(index===0?1:0));for(const e of g.items){assert.ok(uuid(e.id)&&uuid(e.menu_item_id)&&uuid(e.station_id));assert.equal(e.quantity,1);assert.equal(e.note,r.run_id+' '+g.label+(e.pilot?' PILOT':' MAIN'));assert.equal(e.priority,e.pilot?'NORMAL':g.priority);assert.equal(typeof e.name,'string');assert.ok(e.name.length);}return{label:g.label,priority:g.priority,table:{id:g.table_id,code:g.table_code},session_id:g.session_id,order_id:g.order_id,expected:g.items};});}
export function validateEvidence(r){
 const gs=reportGroups(r),sameData=(a,b)=>assert.deepEqual(canonical(a),canonical(b));
 for(const field of ['table_id','session_id','order_id'])assert.equal(new Set(r.groups.map(g=>g[field])).size,3);
 for(const key of ['api_rows','api_queue','initial_browser_rows','initial_browser_queue','browser_rows','browser_queue'])assert.equal(r[key]?.length,3,'RAW_OBSERVATION_MISSING');
 const p=verifyGroups(r.api_rows,r.api_queue,gs),initial=verifyGroups(r.initial_browser_rows,r.initial_browser_queue,gs),b=verifyGroups(r.browser_rows,r.browser_queue,gs);sameData(p,r.proof);sameData(initial,r.initial_browser_proof);sameData(b,r.browser_proof);sameData(p.timestamps,initial.timestamps);sameData(p.timestamps,b.timestamps);sameData(p.order,r.api_order);
 assert.equal(r.ui_cards?.length,3);assert.deepEqual(r.ui_cards.map(c=>c.label),r.ui_order);assert.equal(new Set(r.ui_order).size,3);for(const g of gs){const c=r.ui_cards.find(c=>c.label===g.label),e=g.expected.find(e=>!e.pilot);assert.ok(c);assert.equal(c.visible,true);assert.equal(c.stale,false);assert.equal(c.code,'Bàn '+g.table.code);assert.equal(c.count,'0/1 món xong');assert.equal(c.state,'Đang làm');assert.equal(c.menu_text,'1 × '+e.name);assert.equal(c.note,'— '+e.note);assert.equal(c.item_status,'Đã gửi bếp');assert.equal(c.priority,g.priority==='RUSH'?'Gấp':null);}
 const q=r.refresh_observation;assert.equal(r.initial_ready,true);assert.equal(q?.trusted,true);assert.equal(q.same_task,true);assert.ok([2,3].includes(q.event_phase),'NATIVE_CLICK_DISPATCH_REQUIRED');assert.equal(q.http,200);assert.equal(q.from_worker,false);assert.ok(Number.isInteger(q.click_id)&&q.click_id>0);for(const k of ['click_at','start','end'])assert.ok(Number.isFinite(q[k]));assert.ok(q.start>=q.click_at&&q.end>=q.start);
 const expected=['C','A','B'],mismatch=JSON.stringify(p.order)!==JSON.stringify(expected)||JSON.stringify(b.order)!==JSON.stringify(expected)||JSON.stringify(initial.order)!==JSON.stringify(expected)||JSON.stringify(r.ui_order)!==JSON.stringify(expected);assert.equal((r.findings?.length??0)>0,mismatch,'ORDER_FINDING_INCONSISTENT');return true;
}
export const projectExpo=rows=>rows.map(t=>Object.fromEntries(['table_session_id','table_code','total','ready_count','state','top_priority','oldest_queued_at'].map(k=>[k,t[k]]).concat([['items',t.items.map(i=>Object.fromEntries(['order_item_id','order_id','menu_item_name','quantity','note','priority','status'].map(k=>[k,i[k]])))]])));
export const projectQueue=rows=>rows.map(q=>Object.fromEntries(['id','order_id','order_item_id','menu_item_name','station_id','quantity','note','priority','status','item_status','queued_at'].map(k=>[k,q[k]])));
