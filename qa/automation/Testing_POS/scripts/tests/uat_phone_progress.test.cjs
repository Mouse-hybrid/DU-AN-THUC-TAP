'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { inspectPhoneOrder } = require('../lib/uat_phone_progress.cjs');
const expected = { menuId: 'owned-menu', note: 'QA-phone-note' };
const item = { id: 'owned-item', source: 'QR', menu_item_id: expected.menuId, note: expected.note, quantity: 1 };

test('billing before a phone item is a sequence error, not an indefinite wait', () => {
  assert.equal(inspectPhoneOrder({ status: 'BILLING', items: [] }, expected).state, 'OUT_OF_ORDER');
});
test('a different phone note is reported immediately', () => {
  const result = inspectPhoneOrder({ status: 'SENT', items: [{ ...item, note: 'different' }] }, expected);
  assert.equal(result.state, 'WRONG_ITEM');
  assert.equal(JSON.stringify(result).includes('different'), false);
});
test('two quantities do not satisfy the exactly-one-item instruction', () => {
  assert.equal(inspectPhoneOrder({ status: 'SENT', items: [{ ...item, quantity: 2 }] }, expected).state, 'WRONG_ITEM');
});
test('two QR lines do not satisfy the one-line instruction', () => {
  assert.equal(inspectPhoneOrder({ status: 'SENT', items: [item, { ...item, id: 'second' }] }, expected).state, 'WRONG_ITEM');
});
test('one correct item in an open order is ready for human receipt review', () => {
  assert.equal(inspectPhoneOrder({ status: 'SENT', items: [item] }, expected).state, 'READY');
});
test('an open order with only POS items continues waiting for the phone', () => {
  assert.equal(inspectPhoneOrder({ status: 'SENT', items: [{ ...item, source: 'POS' }] }, expected).state, 'WAITING');
});
