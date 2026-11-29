// QA rehearsal readiness only. No UAT acceptance result is produced by this script.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
const base = 'http://160.191.47.17';
const expected = process.env.POS_EXPECTED_COMMIT;
const pin = process.env.S2_STAGING_PIN;
const output = process.argv[2];
const tokens = {};
const report = {
  test_ref: 'PF-UAT-READINESS-20261129', checked_at: new Date().toISOString(),
  run_id: `PF-UAT-${process.env.GITHUB_RUN_ID || Date.now()}`,
  qa_sha: process.env.GITHUB_SHA || null, expected_commit: expected,
  scope: 'Four QA3 roles, owned fixture inventory and public VNPay connectivity; read only except authentication. No UAT testcase is passed.',
  business_mutations: 0, token_recorded: false, secrets_recorded: false,
  phone_recorded: false, card_recorded: false, checks: {}, roles: [],
  human_actions: ['QAQC physical phone QR scan', 'Business acceptance review and sign-off'],
  uat_cases_passed: 0,
};
function must(value, message) { if (!value) throw Error(message); }
function redact(error) {
  let text = String(error?.message || error);
  for (const value of [pin, ...Object.values(tokens)]) if (value) text = text.replaceAll(value, '<REDACTED>');
  return text;
}
async function call(method, path, role, data) {
  const response = await fetch(base + path, {
    method, headers: { Accept: 'application/json',
      ...(data ? { 'Content-Type': 'application/json' } : {}),
      ...(role ? { Authorization: `Bearer ${tokens[role]}` } : {}) },
    ...(data ? { body: JSON.stringify(data) } : {}), signal: AbortSignal.timeout(20000),
  });
  if (response.status !== 200) throw Error(`${method} ${path}: HTTP ${response.status}`);
  return response.json();
}
async function record(name, action) {
  try { await action(); report.checks[name] = true; }
  catch (error) { report.checks[name] = false; (report.errors ||= []).push({ check: name, error: redact(error) }); }
}
try {
  must(pin && /^[a-f0-9]{40}$/.test(expected || '') && output, 'Private PIN, full SHA and output are required');
  const version = await call('GET', '/version');
  report.build_before = version.commit;
  must(version.environment === 'staging' && version.commit === expected, 'Staging SHA/environment mismatch; no login attempted');
  report.checks.pinned_build = true;
  const spec = await call('GET', '/openapi.json');
  const paths = spec.paths || {};
  await record('health_ready', async () => {
    await call('GET', '/health'); await call('GET', '/ready');
  });
  let outlet;
  for (const [role, username, wantRole] of [
    ['admin', 'qa3_admin', 'SUPERVISOR'], ['cashier', 'qa3_cashier', 'CASHIER'],
    ['waiter', 'qa3_waiter', 'WAITER'], ['kitchen', 'qa3_kitchen', 'KITCHEN'],
  ]) await record(`login_${role}`, async () => {
    const auth = await call('POST', '/api/v1/auth/login', undefined, { username, password: pin });
    must(auth.access_token && auth.staff?.role === wantRole, `${role} identity mismatch`);
    tokens[role] = auth.access_token;
    const me = await call('GET', '/api/v1/auth/me', role);
    must(me.username === username && me.role === wantRole && me.outlet_id, `${role} /me mismatch`);
    if (!outlet) outlet = me.outlet_id;
    must(outlet === me.outlet_id, 'Roles must share the QA3 outlet');
    report.roles.push({ username, role: me.role, login_http: 200, me_http: 200 });
  });
  report.outlet_id = outlet;
  await record('owned_tables_available', async () => {
    const rows = await call('GET', '/api/v1/tables', 'waiter');
    report.tables = ['Q3-1', 'Q3-2', 'Q3-3'].map(code => {
      const t = rows.find(x => x.code === code);
      return { code, id: t?.id, seats: Number(t?.seats), status: t?.status };
    });
    must(report.tables.every(t => t.id && t.status === 'AVAILABLE'), 'All three owned QA3 tables must be AVAILABLE; no cleanup/mutation attempted');
    const [source, target, secondary] = report.tables;
    report.main_flow_example = { source: source.code, target: target.code,
      secondary: secondary.code, main_guests: 3, secondary_guests: 1,
      capacity_warning_guests: source.seats + 1 };
    must(source.seats >= 3 && secondary.seats >= 1 && target.seats >= 4, 'No valid transfer/merge capacity for three + one guests');
  });
  await record('menu_modifiers_stations', async () => {
    const menu = await call('GET', '/api/v1/menu?available_only=true', 'cashier');
    const stations = await call('GET', '/api/v1/kitchen/stations', 'kitchen');
    const stationIds = new Set(stations.map(x => x.id));
    const mapped = menu.filter(x => x.is_available && stationIds.has(x.station_id));
    const modifier = mapped.find(x => x.has_modifiers);
    report.menu = { available_mapped: mapped.length, plain_mapped: mapped.filter(x => !x.has_modifiers).length,
      modifier_mapped: mapped.filter(x => x.has_modifiers).length, station_count: stations.length,
      items: mapped.map(x => ({ id: x.id, name: x.name, price: x.price, station_id: x.station_id, has_modifiers: x.has_modifiers })) };
    must(modifier && report.menu.plain_mapped >= 2, 'Mapped modifier item and two plain items required');
    const groups = await call('GET', `/api/v1/menu/${modifier.id}/modifiers?active_only=true`, 'cashier');
    report.modifier_groups = groups.map(g => ({ id: g.id, name: g.name, min_select: g.min_select,
      max_select: g.max_select, options: (g.options || []).filter(o => o.is_available).map(o => ({ id: o.id, name: o.name, price_delta: o.price_delta })) }));
    must(groups.length && groups.every(g => (g.options || []).filter(o => o.is_available).length >= Number(g.min_select || 0)), 'Required modifier choices unavailable');
  });
  await record('reward_and_loyalty_contract', async () => {
    const rewards = await call('GET', '/api/v1/rewards', 'admin');
    report.rewards = { count: Array.isArray(rewards) ? rewards.length : null,
      owned_fixture_creation_needed: true };
    const loyalty = Object.entries(paths).find(([path, ops]) => /loyalty.*rules/.test(path) && !path.includes('{') && ops.get);
    report.loyalty_rule_route = loyalty?.[0] || null;
    must(loyalty, 'Loyalty rule GET route missing');
    const rules = await call('GET', loyalty[0], 'admin');
    must(Array.isArray(rules) && rules.length, 'No loyalty rule available for points reconciliation');
    const current = [...rules].sort((a, b) => Number(b.version) - Number(a.version))[0];
    must(Number(current.version) > 0 && Number(current.earn_amount_per_point) > 0 &&
      Number(current.redeem_value_per_point) > 0, 'Invalid active loyalty conversion rule');
    report.loyalty_rules = Object.fromEntries(['id', 'version', 'earn_amount_per_point',
      'redeem_value_per_point', 'max_redeem_percent', 'points_expire_days'].map(key => [key, current[key]]));
    report.required_routes = Object.fromEntries([
      '/api/v1/customers', '/api/v1/rewards', '/api/v1/audit-logs', '/api/v1/audit-logs/export',
      '/api/v1/orders/{order_id}/payments', '/api/v1/payments/vnpay/return',
    ].map(path => [path, !!paths[path]]));
    must(Object.values(report.required_routes).every(Boolean), 'One or more UAT contracts missing');
  });
  await record('vnpay_public_connection', async () => {
    const response = await fetch('https://sandbox.vnpayment.vn/apis/vnpay-demo/', { signal: AbortSignal.timeout(20000) });
    report.vnpay_probe = { http: response.status, signed_url_used: false };
    must(response.ok, 'VNPay public sandbox probe failed');
  });
} catch (error) { (report.errors ||= []).push({ check: 'preflight_setup', error: redact(error) }); }
try {
  report.build_after = (await call('GET', '/version')).commit;
  report.build_stable = report.build_before === expected && report.build_after === expected;
} catch { report.build_stable = false; }
report.result = !report.errors?.length && report.build_stable ? 'READY_FOR_QA_REHEARSAL' : 'BLOCKED_READINESS';
if (!output) throw Error('Output path is required');
mkdirSync(dirname(output), { recursive: true });
writeFileSync(output, JSON.stringify(report, null, 2) + '\n');
console.log('[UAT-READINESS] ' + JSON.stringify(report));
if (report.result !== 'READY_FOR_QA_REHEARSAL') process.exitCode = 1;
