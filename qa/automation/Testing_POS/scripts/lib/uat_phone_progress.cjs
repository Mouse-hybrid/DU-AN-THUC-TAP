'use strict';

function inspectPhoneOrder(order, expected) {
  const rows = order.items.filter(item => item.source === 'QR');
  const diagnostics = { order_status: order.status, qr_line_count: rows.length,
    observed: rows.map(item => ({ item_id: item.id, menu_matches: item.menu_item_id === expected.menuId,
      note_matches: item.note === expected.note, quantity: item.quantity })) };
  if (['BILLING', 'PAID', 'CLOSED'].includes(order.status)) return { state: 'OUT_OF_ORDER', ...diagnostics };
  if (!rows.length) return { state: 'WAITING', ...diagnostics };
  const item = rows[0];
  if (rows.length !== 1 || item.menu_item_id !== expected.menuId || item.note !== expected.note || item.quantity !== 1)
    return { state: 'WRONG_ITEM', ...diagnostics };
  return { state: 'READY', ...diagnostics };
}

module.exports = { inspectPhoneOrder };
