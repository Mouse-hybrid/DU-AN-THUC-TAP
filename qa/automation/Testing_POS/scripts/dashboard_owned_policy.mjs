import assert from 'node:assert/strict';
export function validateOwnedOrder(d,s){
 assert.equal(s.orders.get(d.id),d.table_session_id,'ORDER_NOT_CONFIRMED_BY_OWN_CREATE');assert.ok(s.sessions.has(d.table_session_id),'SESSION_NOT_OWNED');const expected=s.expected.get(d.id)??new Map();assert.equal(d.items.length,expected.size,'UNEXPECTED_ITEM_COUNT');const seen=new Set();
 for(const i of d.items){const e=expected.get(i.menu_item_id);assert.ok(e&&!seen.has(i.menu_item_id),'ITEM_MENU_NOT_ATTEMPTED_OR_DUPLICATED');seen.add(i.menu_item_id);assert.equal(i.note,e.note,'ITEM_NOTE_NOT_OWNED');assert.equal(i.quantity,e.quantity,'ITEM_QUANTITY_NOT_OWNED');if(e.id)assert.equal(i.id,e.id,'ITEM_IDENTITY_NOT_CONFIRMED');}
}
export async function reconcileCleanup(cleanupOnce,onRetry){for(let attempt=1;attempt<=2;attempt++)try{await cleanupOnce();return attempt;}catch(e){if(attempt===2)throw e;onRetry(e);}}
