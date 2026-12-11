function returnMatcher(paymentUrl) {
  const issued = new URL(paymentUrl);
  const refs = issued.searchParams.getAll('vnp_TxnRef');
  const targets = issued.searchParams.getAll('vnp_ReturnUrl');
  if (issued.origin !== 'https://sandbox.vnpayment.vn' || refs.length !== 1 || !refs[0] || targets.length !== 1)
    throw new Error('Invalid sandbox payment link');
  const target = new URL(targets[0]);
  const origins = ['https://staging.novapos.io.vn', 'http://160.191.47.17'];
  if (!origins.includes(target.origin) || target.pathname !== '/api/v1/payments/vnpay/return' || target.username || target.password)
    throw new Error('Unexpected staging callback');
  return url => url.origin === target.origin && url.pathname === target.pathname &&
    url.searchParams.getAll('vnp_TxnRef').length === 1 &&
    url.searchParams.get('vnp_TxnRef') === refs[0] && !!url.searchParams.get('vnp_SecureHash');
}
module.exports = { returnMatcher };
