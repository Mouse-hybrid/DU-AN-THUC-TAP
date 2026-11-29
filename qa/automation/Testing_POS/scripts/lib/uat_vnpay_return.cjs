'use strict';
function classifyVnpayReturn(expected, text) {
  if (!['CANCEL', 'SUCCESS'].includes(expected)) throw new Error('Unknown VNPay test branch');
  const observed = /Thanh to\u00e1n th\u00e0nh c\u00f4ng/i.test(text) ? 'SUCCESS'
    : /Thanh to\u00e1n ch\u01b0a ho\u00e0n t\u1ea5t/i.test(text) ? 'UNPAID' : 'UNKNOWN';
  if (observed === 'UNKNOWN') return { observed, outcome: 'INVALID_RETURN' };
  const wanted = expected === 'CANCEL' ? 'UNPAID' : 'SUCCESS';
  return { observed, outcome: observed === wanted ? 'MATCH' : 'ASSISTED_SEQUENCE' };
}
module.exports = { classifyVnpayReturn };
