'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { isRecordableUiUrl, PRIVACY_MASKS } = require('../lib/uat_ui_video.cjs');
const base = 'http://160.191.47.17';
test('records only the exact POS UI origin', () => {
  assert.equal(isRecordableUiUrl(base + '/tables', base), true);
  assert.equal(isRecordableUiUrl(base + '/qr/private-token', base), true);
  for (const url of ['https://sandbox.vnpayment.vn/pay', 'http://160.191.47.17.evil.invalid/tables', 'about:blank', 'data:text/html,test', 'not a url'])
    assert.equal(isRecordableUiUrl(url, base), false);
});
test('never records Return/API response pages with signed query data', () => {
  assert.equal(isRecordableUiUrl(base + '/api/v1/payments/vnpay/return?vnp_SecureHash=private', base), false);
});
test('masks login, customer phone, QR, clipboard and provider-link widgets', () => {
  const policy = PRIVACY_MASKS.join(' ');
  for (const key of ['password', 'inputmode', 'qr-box', 'qr-link', 'uat-clipboard-check', 'nova-member-phone', 'vnpay-waiting'])
    assert.ok(policy.includes(key), key + ' must be covered');
});
test('report labels remove QR bearer tokens and lookup phones', () => {
  const { redactUiPath } = require('../lib/uat_ui_video.cjs');
  assert.equal(redactUiPath('/api/v1/public/qr/private-token/orders'), '/api/v1/public/qr/<TOKEN>/orders');
  assert.equal(redactUiPath('/api/v1/customers?phone=private-phone&limit=1'), '/api/v1/customers?phone=<PHONE>&limit=1');
});
