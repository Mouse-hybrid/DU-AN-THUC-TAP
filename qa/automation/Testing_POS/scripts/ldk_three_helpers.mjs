export function chooseRecipe(menu,target=31500000){
 let best;
 for(let i=0;i<menu.length;i++)for(let j=i+1;j<menu.length;j++){
  const a=menu[i],b=menu[j];if(a.station_id===b.station_id)continue;
  for(let qa=1;qa<=12;qa++)for(let qb=1;qb<=12;qb++)if(a.unit_cents*qa+b.unit_cents*qb===target&&(!best||qa+qb<best[0].quantity+best[1].quantity))best=[{...a,quantity:qa},{...b,quantity:qb}];
 }
 if(!best)throw Error('PENDING_FIXTURE: no exact 315000 two-station recipe without editing menu');return best;
}
export function assertOwnedOrder(o,own){
 if(o?.id!==own.orderId||o.table_session_id!==own.sessionId||!Array.isArray(o.items)||o.items.length>own.definitions.length||o.items.some(x=>!own.definitions.some(d=>x.menu_item_id===d.id&&x.note===d.note&&x.quantity===d.quantity&&(!d.itemId||x.id===d.itemId))))throw Error('CLEANUP REQUIRED: order/item ownership changed');
}
export function assertActiveSession(t,own){if(t?.id!==own.tableId||t.current_session?.id!==own.sessionId||!Array.isArray(t.orders)||t.orders.length>1||t.orders.some(o=>o.id!==own.orderId))throw Error('CLEANUP REQUIRED: live table/session/order ownership changed');}
export function assertCleaningSession(t,own,latestId,paid){if(t?.id!==own.tableId||t.status!=='CLEANING'||t.current_session||t.orders?.length||latestId!==own.sessionId||paid?.payload?.table_session_id!==own.sessionId||paid.payload.session_closed!==true)throw Error('CLEANUP REQUIRED: cleaning table not attributable to this run');}
export function resolveRequiredModifiers(groups){const ids=[];let delta_cents=0;for(const g of groups){const options=g.options.filter(x=>x.is_available).sort((a,b)=>Number(a.price_delta)-Number(b.price_delta));if(options.length<g.min_select)return null;for(const x of options.slice(0,g.min_select)){ids.push(x.id);delta_cents+=Math.round(Number(x.price_delta)*100);}}return {ids,delta_cents};}
