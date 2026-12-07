import assert from 'node:assert/strict';
export const BASE='https://staging.novapos.io.vn';
export const APP='fe70a35e494923f5b12e17aa5ba283f748d9f4d9';
export const apiAllowed=p=>p.includes('VIEW_KDS')||p.includes('SERVE_FOOD');
export const uiAllowed=p=>p.includes('VIEW_KDS');
export function safeFailure(phase,error){return 'CHECK_FAILED_'+String(phase??'UNKNOWN').replace(/[^A-Z0-9_]/g,'_')+'_'+(['AssertionError','TimeoutError','AbortError'].includes(error?.name)?error.name:'Error');}
export function readAllowed(method,url){try{return ['GET','HEAD','OPTIONS'].includes(method)&&new URL(url).origin===BASE;}catch{return false;}}
export const LABELS={IN_PROGRESS:'Đang làm',PARTIAL_READY:'Có món đã xong',ALL_READY:'Đủ món, mang ra được'};
export function fixture(state){
 assert.ok(Object.hasOwn(LABELS,state));
 const statuses=state==='ALL_READY'?['READY','READY','READY','READY']:state==='PARTIAL_READY'?['PREPARING','READY','SENT','PREPARING']:['PREPARING','SENT','SENT','PREPARING'];
 const items=statuses.map((status,i)=>({order_id:'10000000-0000-4000-8000-000000000001',order_item_id:'20000000-0000-4000-8000-00000000000'+i,menu_item_name:'QA browser món '+(i+1),quantity:[1,2,1,3][i],status,priority:'NORMAL',note:i===1?'QA browser ghi chú':null}));
 return[{table_session_id:'30000000-0000-4000-8000-000000000001',table_code:'QA-UI-EXPO',state,ready_count:items.filter(i=>i.status==='READY').length,total:items.length,top_priority:'NORMAL',oldest_queued_at:'2026-12-04T06:00:00Z',items}];
}
export function validateTables(rows){
 assert.ok(Array.isArray(rows));const sessions=new Set(),ids=new Set();
 for(const t of rows){assert.equal(typeof t.table_session_id,'string');assert.ok(!sessions.has(t.table_session_id));sessions.add(t.table_session_id);assert.equal(typeof t.table_code,'string');assert.ok(Array.isArray(t.items)&&t.items.length>0);assert.equal(t.total,t.items.length);
  for(const i of t.items){assert.equal(typeof i.order_id,'string');assert.equal(typeof i.order_item_id,'string');assert.ok(!ids.has(i.order_item_id));ids.add(i.order_item_id);assert.equal(typeof i.menu_item_name,'string');assert.ok(Number.isInteger(i.quantity)&&i.quantity>0);assert.ok(['SENT','ACCEPTED','PREPARING','READY','REFIRED'].includes(i.status));}
  const ready=t.items.filter(i=>i.status==='READY').length;assert.equal(t.ready_count,ready);assert.equal(t.state,ready===t.total?'ALL_READY':ready?'PARTIAL_READY':'IN_PROGRESS');
 }
}
export function gateErrors(r){const e=[];
 for(const role of ['SUPERVISOR','KITCHEN','WAITER','CASHIER'])if(!r.roles?.some(x=>x.role===role&&x.verified))e.push('ROLE_'+role+'_MISSING');
 for(const s of Object.keys(LABELS))if(!r.ui_states?.includes(s))e.push('UI_STATE_'+s+'_MISSING');
 for(const k of ['build_stable','baseline_unchanged','live_read_completed'])if(r[k]!==true)e.push(k.toUpperCase());
 if(r.blocked_writes?.length)e.push('UNEXPECTED_BROWSER_WRITES');
 return[...e,...(r.errors??[])];
}
