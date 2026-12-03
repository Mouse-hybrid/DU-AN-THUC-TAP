import assert from 'node:assert/strict';
const keys=(b,allowed)=>b&&typeof b==='object'&&!Array.isArray(b)&&Object.keys(b).every(k=>allowed.includes(k));
const noBody=b=>b===undefined||b===null||keys(b,[]);
const reason=b=>keys(b,['reason'])&&typeof b.reason==='string'&&b.reason.length>=3&&b.reason.length<=500;
export function allowedWrite(path,method,b,s){
 let m;
 if(path==='/api/v1/orders'&&method==='POST')return keys(b,['table_session_id'])&&s.sessions.has(b.table_session_id);
 if((m=path.match(/^\/api\/v1\/tables\/([^/]+)(\/open-session|\/session\/cancel)?$/))&&s.tables.has(m[1])){
  if(m[2]==='/open-session'&&method==='POST')return keys(b,['guest_count'])&&Number.isInteger(b.guest_count)&&b.guest_count>=1&&b.guest_count<=4;
  if(m[2]==='/session/cancel'&&method==='POST')return reason(b);
  return !m[2]&&method==='PATCH'&&keys(b,['is_active'])&&b.is_active===false;
 }
 if(path==='/api/v1/areas/'+s.area&&method==='PATCH')return keys(b,['is_active'])&&b.is_active===false;
 if((m=path.match(/^\/api\/v1\/orders\/([^/]+)\/send-to-kitchen$/))&&method==='POST')return s.orders.has(m[1])&&noBody(b);
 if((m=path.match(/^\/api\/v1\/orders\/([^/]+)\/items$/))&&method==='POST')return s.orders.has(m[1])&&keys(b,['items'])&&Array.isArray(b.items)&&b.items.length>0&&b.items.every(i=>keys(i,['menu_item_id','quantity','note','modifier_option_ids'])&&s.menu.has(i.menu_item_id)&&Number.isInteger(i.quantity)&&i.quantity>=1&&i.quantity<=50&&(i.note==null||typeof i.note==='string'&&i.note.length<=500)&&(!i.modifier_option_ids||i.modifier_option_ids.length===0));
 if((m=path.match(/^\/api\/v1\/orders\/([^/]+)\/items\/([^/]+)(?:\/(start-cooking|mark-ready|recall|void))?$/))&&s.orders.has(m[1])&&s.items.get(m[2])===m[1]){
  if(m[3]&&method==='POST')return ['recall','void'].includes(m[3])?reason(b):noBody(b);
  if(!m[3]&&method==='PATCH')return keys(b,['quantity','note'])&&Object.keys(b).length>0&&(!('quantity'in b)||Number.isInteger(b.quantity)&&b.quantity>=1&&b.quantity<=50)&&(!('note'in b)||b.note===null||typeof b.note==='string'&&b.note.length<=500);
 }
 return false;
}
export function oneTicket(queue,order,item){const q=queue.filter(x=>x.order_id===order&&x.order_item_id===item);assert.equal(q.length,1,'QUEUE_IDENTITY_MISSING_OR_DUPLICATED');return q[0];}
export function assertDelay(slow,fast){
 assert.equal(slow.order_id,fast.order_id,'TIMING_ORDER_MISMATCH');assert.equal(slow.station_id,fast.station_id,'TIMING_STATION_MISMATCH');
 assert.equal(slow.batch_count,1,'TIMING_FOREIGN_BATCH');assert.equal(fast.batch_count,1,'TIMING_FOREIGN_BATCH');
 const delta=Date.parse(fast.suggested_start_at)-Date.parse(slow.suggested_start_at);assert.ok(Number.isFinite(delta)&&Math.abs(delta-1020000)<=1000,'TIMING_17_MINUTE_DELTA_MISMATCH');return delta;
}
export function assertBatch(entries,codes){
 assert.equal(entries.length,3,'BATCH_ENTRY_COUNT');assert.equal(new Set(entries.map(x=>x.order_id)).size,3,'BATCH_DISTINCT_ORDERS');
 assert.deepEqual(entries.map(x=>x.table_code).sort(),[...codes].sort(),'BATCH_OWNED_TABLES');
 const qty=entries.reduce((n,x)=>n+x.quantity,0);
 for(const e of entries){assert.equal(e.batch_count,3,'BATCH_COUNT');assert.equal(e.batch_quantity,qty,'BATCH_QUANTITY');assert.deepEqual([...e.batch_tables].sort(),[...codes].sort(),'BATCH_TABLE_MEMBERSHIP');}
}
