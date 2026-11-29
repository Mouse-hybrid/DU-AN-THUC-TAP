'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { classifyVnpayReturn } = require('../lib/uat_vnpay_return.cjs');
test('a successful payment cannot satisfy the cancellation branch', () => {
  assert.deepEqual(classifyVnpayReturn('CANCEL', 'Thanh to\u00e1n th\u00e0nh c\u00f4ng\nDa nhan 90.000d'),
    { observed: 'SUCCESS', outcome: 'ASSISTED_SEQUENCE' });
});
test('a failed Return satisfies cancellation but not successful payment', () => {
  const text = 'Thanh to\u00e1n ch\u01b0a ho\u00e0n t\u1ea5t';
  assert.deepEqual(classifyVnpayReturn('CANCEL', text), { observed: 'UNPAID', outcome: 'MATCH' });
  assert.deepEqual(classifyVnpayReturn('SUCCESS', text), { observed: 'UNPAID', outcome: 'ASSISTED_SEQUENCE' });
});
test('successful Return satisfies only the success branch', () => {
  assert.deepEqual(classifyVnpayReturn('SUCCESS', 'Thanh to\u00e1n th\u00e0nh c\u00f4ng'), { observed: 'SUCCESS', outcome: 'MATCH' });
});
test('an invalid or unknown Return never becomes a pass or sequence mistake', () => {
  for (const text of ['Lien ket khong hop le', '', 'Waiting for confirmation'])
    assert.deepEqual(classifyVnpayReturn('CANCEL', text), { observed: 'UNKNOWN', outcome: 'INVALID_RETURN' });
});
