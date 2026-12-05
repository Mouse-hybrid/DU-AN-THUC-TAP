import test from 'node:test';import assert from 'node:assert/strict';
import {canWrite,validateOrder,receiptState,cleanupAction,gateErrors,sendRequest,assertCancelable}from'./check_qa_expo_live.mjs';
test('send binds validated CREATED manifest to exact observed version',()=>{
 const es=[{id:'p',menu_item_id:'mp',quantity:1,note:'RUN pilot',pilot:true},...[0,1,2,3].map(i=>({id:'i'+i,menu_item_id:'m'+i,quantity:[1,2,1,3][i],note:'RUN L'+i}))];
 const d={id:'o',table_session_id:'s',status:'NEW',current_version:7,items:es.map(e=>({...e,status:e.pilot?'VOIDED':'CREATED'}))};
 assert.equal(sendRequest(d,'o','s',es),'/api/v1/orders/o/send-to-kitchen?expected_version=7');
 assert.throws(()=>sendRequest({...d,items:[...d.items,{id:'foreign',menu_item_id:'m',note:'foreign',quantity:1,status:'CREATED'}]},'o','s',es));
 assert.throws(()=>sendRequest({...d,current_version:undefined},'o','s',es));
 assert.throws(()=>sendRequest({...d,items:d.items.map(i=>({...i,status:'SENT'}))},'o','s',es));
});
test('cancel refuses merged foreign tables, foreign orders and collected money',()=>{
 const d={id:'t',merged_into_table_id:null,current_session:{id:'s'},orders:[{id:'o',amount_paid:'0',items:[{status:'VOIDED'}]}]};
 assert.equal(assertCancelable(d,[{id:'t',merged_into_table_id:null}],{table:'t',session:'s',order:'o'}),true);
 for(const bad of [{d,rows:[{id:'foreign',merged_into_table_id:'t'}]},{d:{...d,merged_into_table_id:'foreign'},rows:[]},{d:{...d,orders:[{id:'foreign',amount_paid:'0',items:[]}]},rows:[]},{d:{...d,orders:[{id:'o',amount_paid:'1',items:[]}]},rows:[]}])assert.throws(()=>assertCancelable(bad.d,bad.rows,{table:'t',session:'s',order:'o'}));
});
const op={method:'POST',path:'/api/v1/orders/own/items/ownitem/void',body:{reason:'QA_RUN cleanup'},key:'private-key'};
test('write registry accepts only exact reviewed request; rejects body/path/key drift',()=>{
 assert.equal(canWrite({...op},[op]),true);
 for(const altered of [{...op,path:'/api/v1/payments'},{...op,key:'other'},{...op,body:{reason:'other'}},{...op,method:'PATCH'}])assert.equal(canWrite(altered,[op]),false);
});
const expected=[{menu_item_id:'m',quantity:1,note:'RUN pilot',id:'i0'},{menu_item_id:'m',quantity:2,note:'RUN L1',id:'i1'}];
const order={id:'o',table_session_id:'s',items:[{id:'i0',menu_item_id:'m',quantity:1,note:'RUN pilot'},{id:'i1',menu_item_id:'m',quantity:2,note:'RUN L1'}]};
test('same menu/session never authorizes a foreign order or item',()=>{
 assert.equal(validateOrder(order,'o','s',expected),true);
 for(const d of [{...order,id:'foreign'},{...order,table_session_id:'foreign'},{...order,items:[order.items[0],{...order.items[1],id:'foreign'}]},{...order,items:[order.items[0],{...order.items[1],note:'foreign'}]},{...order,items:[order.items[0],{...order.items[1],quantity:3}]}])assert.throws(()=>validateOrder(d,'o','s',expected));
});
test('a later4xx does not erase an earlier ambiguous create',()=>{
 assert.deepEqual(receiptState({ambiguous:false,rejected:false},undefined),{ambiguous:true,rejected:false});
 assert.deepEqual(receiptState({ambiguous:true,rejected:false},403),{ambiguous:true,rejected:false});
 assert.deepEqual(receiptState({ambiguous:false,rejected:false},422,true),{ambiguous:false,rejected:true});
 for(const status of [408,499,503,404])assert.deepEqual(receiptState({ambiguous:false,rejected:false},status,false),{ambiguous:true,rejected:false});
});
test('cleanup never uses approval-dependent void for CREATED without capability',()=>{
 assert.equal(cleanupAction('CREATED',false),'delete');assert.equal(cleanupAction('SENT',false),'BLOCKED');
 assert.equal(cleanupAction('READY',true),'recall');assert.equal(cleanupAction('PREPARING',true),'void');assert.equal(cleanupAction('VOIDED',true),'done');
 for(const status of ['PICKED_UP','SERVED','REFIRED','unknown'])assert.equal(cleanupAction(status,true),'BLOCKED');
});
test('acceptance requires actual four-line two-station lifecycle plus cleanup and stable baseline',()=>{
 const r={capability:true,checkpoints:[{name:'SENT',ready:0},{name:'PREPARING',ready:0},{name:'PARTIAL_READY',ready:1},{name:'ALL_READY',ready:4}].map(c=>({...c,total:4,api_matched:true,ui_matched:true,queue_matched:true,refresh_get:true})),screenshots:['sent','preparing','partial_ready','all_ready'].map(n=>({file:'live_'+n+'.png',sha256:'a'.repeat(64)})),live_lines:4,stations:2,quantities:[1,2,1,3],cleanup_pass:true,baseline_unchanged:true,build_stable:true,blocked_writes:[],errors:[]};
 assert.deepEqual(gateErrors(r),[]);
 for(const key of ['capability','cleanup_pass','baseline_unchanged','build_stable'])assert.ok(gateErrors({...r,[key]:false}).length);
 assert.ok(gateErrors({...r,checkpoints:r.checkpoints.slice(1)}).length);assert.ok(gateErrors({...r,live_lines:7}).length);assert.ok(gateErrors({...r,stations:1}).length);
 for(const key of ['api_matched','ui_matched','queue_matched','refresh_get'])assert.ok(gateErrors({...r,checkpoints:r.checkpoints.map(c=>({...c,[key]:false}))}).length);
 assert.ok(gateErrors({...r,screenshots:[]}).length);
});
