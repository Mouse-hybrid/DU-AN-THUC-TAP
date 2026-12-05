import test from 'node:test';
import assert from 'node:assert/strict';
import {apiAllowed,uiAllowed,readAllowed,fixture,validateTables,gateErrors,safeFailure} from './check_qa_expeditor.mjs';
test('failure diagnostics cannot expose foreign note or financial values',()=>{
 const sensitive='private foreign order note and 987654';let e;
 try{assert.equal('actual '+sensitive,'expected');}catch(x){e=x;}
 const saved=JSON.stringify({errors:[safeFailure('ROLE_KITCHEN',e)]});assert.ok(!saved.includes(sensitive));assert.equal(safeFailure('ROLE_KITCHEN',e),'CHECK_FAILED_ROLE_KITCHEN_AssertionError');
});
test('API and route permission contracts are distinct',()=>{
 for(const [permissions,api,ui] of [[[],false,false],[['SERVE_FOOD'],true,false],[['VIEW_KDS'],true,true],[['PROCESS_PAYMENT'],false,false],[['SERVE_FOOD','VIEW_KDS'],true,true]]){
  assert.equal(apiAllowed(permissions),api);assert.equal(uiAllowed(permissions),ui);
 }
});
test('read guard rejects all writes and external origins',()=>{
 for(const method of ['POST','PUT','PATCH','DELETE'])assert.equal(readAllowed(method,'https://staging.novapos.io.vn/api/v1/orders'),false);
 assert.equal(readAllowed('GET','https://evil.example/api/v1/menu'),false);
 assert.equal(readAllowed('GET','https://staging.novapos.io.vn/api/v1/kitchen/expeditor'),true);
});
test('fixture uses line counts despite unequal quantities',()=>{
 for(const [state,ready]of [['IN_PROGRESS',0],['PARTIAL_READY',1],['ALL_READY',4]]){
  const rows=fixture(state);validateTables(rows);assert.equal(rows[0].total,4);assert.equal(rows[0].ready_count,ready);assert.equal(rows[0].items.reduce((n,i)=>n+i.quantity,0),7);
 }
 assert.equal(fixture('PARTIAL_READY')[0].items.find(i=>i.status==='READY').quantity,2);
});
test('contract checker rejects contradictory state and quantity counts',()=>{
 const rows=fixture('PARTIAL_READY');rows[0].ready_count=2;assert.throws(()=>validateTables(rows));
 const x=fixture('PARTIAL_READY');x[0].state='ALL_READY';assert.throws(()=>validateTables(x));
 const y=fixture('PARTIAL_READY');y[0].items[1].order_item_id=y[0].items[0].order_item_id;assert.throws(()=>validateTables(y));
});
test('gate cannot pass on missing roles, mock-only checks, changed baseline or build',()=>{
 const r={roles:[{role:'SUPERVISOR',verified:true},{role:'KITCHEN',verified:true},{role:'WAITER',verified:true},{role:'CASHIER',verified:true}],ui_states:['IN_PROGRESS','PARTIAL_READY','ALL_READY'],build_stable:true,baseline_unchanged:true,blocked_writes:[],errors:[],live_read_completed:true};
 assert.deepEqual(gateErrors(r),[]);
 for(const key of ['build_stable','baseline_unchanged','live_read_completed'])assert.ok(gateErrors({...r,[key]:false}).length);
 assert.ok(gateErrors({...r,roles:r.roles.slice(1)}).length);
 assert.ok(gateErrors({...r,ui_states:r.ui_states.slice(1)}).length);
 assert.ok(gateErrors({...r,blocked_writes:[{method:'POST'}]}).length);
});
