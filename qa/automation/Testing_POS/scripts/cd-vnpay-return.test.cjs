const {test} = require('node:test');
const assert = require('node:assert/strict');
const {returnMatcher} = require('./cd-vnpay-return.cjs');
const path = '/api/v1/payments/vnpay/return';
const link = origin => 'https://sandbox.vnpayment.vn/?' + new URLSearchParams({vnp_TxnRef:'demo',vnp_ReturnUrl:origin+path});
for (const origin of ['https://staging.novapos.io.vn','http://160.191.47.17']) test(origin, () => {
  const match = returnMatcher(link(origin));
  const u = new URL(origin+path+'?vnp_TxnRef=demo&vnp_SecureHash=test');
  assert.ok(match(u));
  assert.ok(!match(new URL(u.pathname+u.search,'https://example.org')));
  u.searchParams.delete('vnp_SecureHash'); assert.ok(!match(u));
  u.searchParams.set('vnp_SecureHash','test'); u.searchParams.set('vnp_TxnRef','other'); assert.ok(!match(u));
});
test('reject unrelated return origin', () => assert.throws(() => returnMatcher(link('https://example.org'))));
