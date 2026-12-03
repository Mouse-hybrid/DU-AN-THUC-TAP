import {test} from 'node:test';
import assert from 'node:assert/strict';
import {allowedWrite,oneTicket,assertDelay,assertBatch} from './check_kds_suggested.mjs';
const ids={area:'a',tables:new Set(['t']),sessions:new Set(['s']),orders:new Set(['o']),items:new Map([['i','o']]),menu:new Set(['m'])};
test('only owned session may create an order',()=>{
 assert.equal(allowedWrite('/api/v1/orders','POST',{table_session_id:'s'},ids),true);
 assert.equal(allowedWrite('/api/v1/orders','POST',{table_session_id:'foreign'},ids),false);
});
test('order edits reject foreign order and foreign menu',()=>{
 assert.equal(allowedWrite('/api/v1/orders/o/items','POST',{items:[{menu_item_id:'m',quantity:1,note:null}]},ids),true);
 assert.equal(allowedWrite('/api/v1/orders/foreign/items','POST',{items:[{menu_item_id:'m',quantity:1}]},ids),false);
 assert.equal(allowedWrite('/api/v1/orders/o/items','POST',{items:[{menu_item_id:'foreign',quantity:1}]},ids),false);
});
test('item action requires exact order-item ownership',()=>{
 assert.equal(allowedWrite('/api/v1/orders/o/items/i/void','POST',{reason:'QA cleanup'},ids),true);
 assert.equal(allowedWrite('/api/v1/orders/o/items/foreign/void','POST',{reason:'QA cleanup'},ids),false);
 assert.equal(allowedWrite('/api/v1/orders/foreign/items/i/void','POST',{reason:'QA cleanup'},ids),false);
});
test('payment/menu edits, unrelated paths and unsafe table edits always denied',()=>{
 for(const [p,m,b] of [['/api/v1/orders/o/pay','POST',{}],['/api/v1/menu/m','PATCH',{prep_minutes:1}],['/api/v1/tables/foreign/session/cancel','POST',{reason:'QA cleanup'}],['/api/v1/tables/t','PATCH',{code:'changed'}],['/api/v1/areas/a','PATCH',{cols:40}]])assert.equal(allowedWrite(p,m,b,ids),false);
 assert.equal(allowedWrite('/api/v1/tables/t','PATCH',{is_active:false},ids),true);
 assert.equal(allowedWrite('/api/v1/areas/a','PATCH',{is_active:false},ids),true);
});
test('no extra mutation keys accepted',()=>{
 assert.equal(allowedWrite('/api/v1/orders','POST',{table_session_id:'s',customer_id:'x'},ids),false);
 assert.equal(allowedWrite('/api/v1/orders/o/items/i','PATCH',{quantity:2,note:'draft'},ids),true);
 assert.equal(allowedWrite('/api/v1/orders/o/items/i','PATCH',{quantity:51},ids),false);
});
test('queue identity requires exactly one matching order-item pair',()=>{
 const q=[{order_id:'o',order_item_id:'i'}];assert.equal(oneTicket(q,'o','i'),q[0]);
 assert.throws(()=>oneTicket(q,'o','wrong'));
 assert.throws(()=>oneTicket([...q,...q],'o','i'));
});
test('17-minute delta comes from server timestamps, rejects wrong station/order and batching',()=>{
 const slow={order_id:'o',station_id:'b',suggested_start_at:'2026-12-03T00:00:00Z',batch_count:1};
 const fast={...slow,suggested_start_at:'2026-12-03T00:17:00Z'};
 assert.equal(assertDelay(slow,fast),1020000);
 for(const bad of [{...fast,station_id:'x'},{...fast,order_id:'x'},{...fast,suggested_start_at:'2026-12-03T00:08:00Z'},{...fast,batch_count:2}])assert.throws(()=>assertDelay(slow,bad));
});
test('batch requires three owned tickets, exact tables and total quantity',()=>{
 const q=['A','B','C'].map((table_code,n)=>({order_id:'o'+n,order_item_id:'i'+n,table_code,quantity:1,batch_count:3,batch_quantity:3,batch_tables:['A','B','C']}));
 assertBatch(q,['A','B','C']);
 assert.throws(()=>assertBatch(q.map(x=>({...x,batch_tables:['A','B','foreign']})),['A','B','C']));
 assert.throws(()=>assertBatch(q.map(x=>({...x,batch_quantity:4})),['A','B','C']));
});
