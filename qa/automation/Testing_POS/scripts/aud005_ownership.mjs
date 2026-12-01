export function assertOwnedOrder(order,own){
 if(order?.id!==own.orderId||order.table_session_id!==own.sessionId||!Array.isArray(order.items)||order.items.length>1||order.items.some(x=>x.note!==own.note||x.menu_item_id!==own.menuId||(own.itemId&&x.id!==own.itemId)))throw Error('CLEANUP REQUIRED: order/item ownership mismatch; no mutation attempted');
}
export function assertActiveSession(table,own){
 if(table?.id!==own.tableId||table.current_session?.id!==own.sessionId||!Array.isArray(table.orders)||table.orders.some(o=>o.id!==own.orderId)||table.orders.length>1)throw Error('CLEANUP REQUIRED: current session/order ownership mismatch');
}
export function assertCleaningSession(table,own,latestSessionId,paidAudit){
 if(table?.id!==own.tableId||table.status!=='CLEANING'||table.current_session||table.orders?.length||latestSessionId!==own.sessionId||paidAudit?.payload?.table_session_id!==own.sessionId||paidAudit.payload.session_closed!==true)throw Error('CLEANUP REQUIRED: cannot attribute CLEANING table to this run');
}
