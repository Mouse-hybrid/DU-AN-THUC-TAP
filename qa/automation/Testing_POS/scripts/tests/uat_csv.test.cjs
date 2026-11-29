'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { parseCsv } = require('../lib/uat_csv.cjs');
test('reads UTF-8 BOM and CRLF rows', () => {
  assert.deepEqual(parseCsv('\ufeffaction,entity_id\r\nPAID,owned\r\n'), [['action','entity_id'],['PAID','owned']]);
});
test('keeps a quoted comma inside the payload cell', () => {
  assert.deepEqual(parseCsv('action,payload\nPAID,"cash, vnpay"\n'), [['action','payload'],['PAID','cash, vnpay']]);
});
test('unescapes double quotes and preserves a multiline field', () => {
  assert.deepEqual(parseCsv('id,payload\n1,"line1\n""line2"""\n'), [['id','payload'],['1','line1\n"line2"']]);
});
test('preserves an empty final field without adding a phantom row', () => {
  assert.deepEqual(parseCsv('id,note\n1,\n'), [['id','note'],['1','']]);
});
test('rejects an unterminated quoted export', () => {
  assert.throws(() => parseCsv('id,note\n1,"cut'), /unterminated/i);
});
