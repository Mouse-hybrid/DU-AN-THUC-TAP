import test from 'node:test';import assert from 'node:assert/strict';import {chooseRecipe,assertOwnedOrder,assertActiveSession,assertCleaningSession,resolveRequiredModifiers} from '../ldk_three_helpers.mjs';
const menu=[{id:'a',station_id:'bar',unit_cents:2500000},{id:'b',station_id:'kitchen',unit_cents:5500000}];
test('two stations total exactly 315000',()=>{const r=chooseRecipe(menu);assert.equal(r.reduce((s,x)=>s+x.unit_cents*x.quantity,0),31500000);assert.equal(new Set(r.map(x=>x.station_id)).size,2);});
test('same station recipe cannot satisfy fixture',()=>assert.throws(()=>chooseRecipe(menu.map(x=>({...x,station_id:'same'}))),/PENDING_FIXTURE/));
test('no exact money recipe fails before writes',()=>assert.throws(()=>chooseRecipe(menu.map(x=>({...x,unit_cents:10000000}))),/PENDING_FIXTURE/));
const own={tableId:'table',sessionId:'session',orderId:'order',definitions:[{id:'menu',note:'own',quantity:2,itemId:'item'}]};const o={id:'order',table_session_id:'session',items:[{id:'item',menu_item_id:'menu',note:'own',quantity:2}]};
test('exact owned item accepted',()=>assert.doesNotThrow(()=>assertOwnedOrder(o,own)));
test('foreign item blocks service',()=>assert.throws(()=>assertOwnedOrder({...o,items:[...o.items,{...o.items[0],id:'foreign',note:'not own'}]},own)));
test('changed quantity blocks payment',()=>assert.throws(()=>assertOwnedOrder({...o,items:[{...o.items[0],quantity:3}]},own)));
test('second order blocks table mutation',()=>assert.throws(()=>assertActiveSession({id:'table',current_session:{id:'session'},orders:[{id:'order'},{id:'other'}]},own)));
test('later closed session blocks clean',()=>assert.throws(()=>assertCleaningSession({id:'table',status:'CLEANING',orders:[]},own,'other',{payload:{table_session_id:'session',session_closed:true}})));

test('unavailable required option skips candidate',()=>assert.equal(resolveRequiredModifiers([{min_select:1,options:[{id:'bad',is_available:false,price_delta:'0'}]}]),null));
test('required modifier price is included',()=>assert.deepEqual(resolveRequiredModifiers([{min_select:1,options:[{id:'extra',is_available:true,price_delta:'2000.00'},{id:'base',is_available:true,price_delta:'0'}]}]),{ids:['base'],delta_cents:0}));
