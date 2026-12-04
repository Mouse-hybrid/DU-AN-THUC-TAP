import assert from 'node:assert/strict';
export const BASE='https://staging.novapos.io.vn',APP='ddc59de52828e8ca1c31b5c7a176bdfe8440fe48';
export function sendRequest(d,order,session,expected){validateOrder(d,order,session,expected);assert.ok(Number.isInteger(d.current_version)&&d.current_version>0);assert.equal(expected.filter(e=>!e.pilot).length,4);for(const e of expected)assert.equal(d.items.find(i=>i.id===e.id)?.status,e.pilot?'VOIDED':'CREATED');return'/api/v1/orders/'+order+'/send-to-kitchen?expected_version='+d.current_version;}
export function assertCancelable(d,tables,own){assert.equal(d.id,own.table);assert.equal(d.merged_into_table_id,null);assert.ok(!tables.some(t=>t.merged_into_table_id===own.table));if(d.current_session)assert.equal(d.current_session.id,own.session);for(const o of d.orders){assert.equal(o.id,own.order);assert.ok(Object.hasOwn(o,'amount_paid')&&Number(o.amount_paid)===0);assert.ok(o.items.every(i=>i.status==='VOIDED'));}return true;}
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
export const canWrite=(q,registry)=>!!q.key&&registry.some(o=>o.key===q.key&&o.method===q.method&&o.path===q.path&&same(o.body,q.body));
export function validateOrder(d,orderId,sessionId,expected){
 assert.equal(d.id,orderId,'FOREIGN_ORDER');assert.equal(d.table_session_id,sessionId,'FOREIGN_SESSION');assert.equal(d.items.length,expected.length,'UNEXPECTED_ITEM_COUNT');const seen=new Set();
 for(const i of d.items){const e=expected.find(e=>e.note===i.note);assert.ok(e&&!seen.has(i.note),'FOREIGN_OR_DUPLICATE_NOTE');seen.add(i.note);assert.equal(i.menu_item_id,e.menu_item_id,'FOREIGN_MENU');assert.equal(i.quantity,e.quantity,'FOREIGN_QUANTITY');if(e.id)assert.equal(i.id,e.id,'FOREIGN_ITEM');}
 return true;
}
export const receiptState=(prior,http,definitive=false)=>prior.ambiguous?{ambiguous:true,rejected:false}:definitive&&[400,401,403,404,409,422].includes(http)?{ambiguous:false,rejected:true}:{ambiguous:true,rejected:false};
export const cleanupAction=(status,capability)=>status==='VOIDED'?'done':status==='CREATED'?'delete':status==='READY'&&capability?'recall':['SENT','ACCEPTED','PREPARING'].includes(status)&&capability?'void':'BLOCKED';
export const safeFailure=(phase,e)=>'CHECK_FAILED_'+String(phase??'UNKNOWN').replace(/[^A-Z0-9_]/g,'_')+'_'+(['AssertionError','TimeoutError','AbortError'].includes(e?.name)?e.name:'Error');
export function gateErrors(r){const e=[];
 for(const k of ['capability','cleanup_pass','baseline_unchanged','build_stable'])if(r[k]!==true)e.push(k.toUpperCase());
 for(const[name,ready]of[['SENT',0],['PREPARING',0],['PARTIAL_READY',1],['ALL_READY',4]])if(!r.checkpoints?.some(c=>c.name===name&&c.ready===ready&&c.total===4&&['api_matched','ui_matched','queue_matched','refresh_get'].every(k=>c[k]===true)))e.push('CHECKPOINT_'+name);
 if(r.live_lines!==4||r.stations!==2||!same(r.quantities,[1,2,1,3]))e.push('MANIFEST');
 if(r.blocked_writes?.length)e.push('BROWSER_WRITE_ATTEMPT');
 for(const n of ['sent','preparing','partial_ready','all_ready'])if(!r.screenshots?.some(s=>s.file==='live_'+n+'.png'&&/^[a-f0-9]{64}$/.test(s.sha256)))e.push('PNG_'+n);
 return[...e,...(r.errors??[])];
}
