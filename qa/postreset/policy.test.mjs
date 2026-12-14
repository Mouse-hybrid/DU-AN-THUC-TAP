import test from 'node:test';
import assert from 'node:assert/strict';
import {base,paths,permit,canRead,pinned,app,outlet,identity,emptyTable,size,zeroDash,cards} from './policy.mjs';
for(const method of ['PUT','DELETE','PATCH','POST','HEAD','GET','OPTIONS']){
 test('browser and API guard '+method,()=>{
 assert.equal(canRead(method,base+'/api/v1/tables'),['GET','HEAD','OPTIONS'].includes(method));
 assert.equal(canRead(method,'https://example.org/'),false);
 for(const k of Object.keys(paths))assert.equal(permit(k,method),k==='login'?method==='POST':method==='GET');
 assert.equal(permit('payment',method),false)
 })
}
test('SHA and environment',()=>{
 assert(pinned({environment:'staging',commit:app}));assert(!pinned({environment:'staging',commit:app.slice(0,7)}));assert(!pinned({environment:'production',commit:app}))
});
test('QA3 scope',()=>{
 const a={staff:{role:'SUPERVISOR',outlet_id:outlet},access_token:'fake',expires_in_minutes:2};
 assert(identity(a,'SUPERVISOR'));assert(!identity(a,'KITCHEN'));a.staff.outlet_id='other';assert(!identity(a,'SUPERVISOR'))
});
test('table cannot have a session, merge or order',()=>{
 const t={status:'AVAILABLE',ordered_items:0,ready_items:0,merged_into_table_id:null,current_session_id:null};
 assert(emptyTable(t));for(const k of Object.keys(t))assert(!emptyTable({...t,[k]:1}))
});
test('dynamic sizes',()=>{
 assert.deepEqual(size({shape:'ROUND',seats:10}),[4,4]);assert.deepEqual(size({shape:'RECT',seats:12,rotated:true}),[2,6]);assert.deepEqual(size({shape:'STOOL',seats:1}),[1,1])
});
test('empty view excludes new activity',()=>{
 const w={tables_serving:0,tables_seated:0,ready_items:0,billing_tables:0,qr_pending_items:0,cleaning_tables:0,ready_list:[],billing_list:[],qr_pending_list:[],cleaning_list:[]};
 assert(zeroDash('waiter',w));assert(!zeroDash('waiter',{...w,qr_pending_list:[{}]}));assert.equal(cards('waiter',w)[2][0],'Món QR chờ duyệt');
 const z={tickets:0,quantity:0};const k={queued:z,in_progress:z,workload:z,start_now:z,late_in_progress:z,done_today:z,late_done_today:z,start_now_list:[],late_list:[],top_queued_dishes:[]};
 assert(zeroDash('kitchen',k));assert(!zeroDash('kitchen',{...k,done_today:{tickets:1,quantity:2}}));
 const b={orders:0,amount:'0.00'},c={billing_waiting:b,unpaid:b,partially_paid:b,pending:b,serving:{tables:0},billing_queue:[],vnpay_pending:[],failed_recent:[],refunds_today:[],collected_today:0,net_collected_today:0,refunded_today:0,cash_expected:0,outstanding_total:0};
 assert(zeroDash('cashier',c));assert(!zeroDash('cashier',{...c,outstanding_total:100}))
});
