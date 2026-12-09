import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';

const BASE = 'https://staging.novapos.io.vn';
const BUILD = '9aedf44e5e74bae513e1ff87cd7f7715adfce75f';
const QA_SHA = 'a6babff17c4e7c88b390c296f38cf00dd26b0496';
const OUTLET = 'bf3373d1-afba-406a-8b5c-edbe5b076a67';

const HISTORICAL =
  'evidence/AFG_POS/' +
  'LDK_KDS_STAGING_FUNCTIONAL_V2_' +
  '2026-12-09T15-44-17-517Z.json';

const stamp = new Date()
  .toISOString().replace(/[:.]/g, '-');

const dir = resolve('evidence/AFG_POS');
const output = resolve(
  dir,
  `LDK09_DASHBOARD_LEDGER_READONLY_${stamp}.json`,
);

const ids = Array.from(
  { length: 10 },
  (_, i) => `DG-${String(i + 1).padStart(3, '0')}`,
);

const report = {
  suite: 'LDK-09 Dashboard Ledger Read-only',
  environment: 'QA3_STAGING_READ_ONLY',
  qa_sha: QA_SHA,
  expected_sha: BUILD,
  outlet_id: OUTLET,
  historical_evidence: HISTORICAL,
  checks: Object.fromEntries(
    ids.map(id => [id, 'BLOCKED']),
  ),
  observations: {},
  findings: [],
  errors: [],
  read_requests: 0,
  login_attempts: 0,
  business_write_attempts: 0,
  build_before: null,
  build_after: null,
  build_stable: false,
  full_case_passed: false,
  full_case_candidates: [],
  accepted: false,
};

const tokens = {};

mkdirSync(dir, { recursive: true });

function save() {
  writeFileSync(
    output,
    JSON.stringify(report, null, 2),
    'utf8',
  );
}

function check(ok, reason) {
  if (!ok) throw new Error(reason);
}

function safeError(error) {
  const s = String(error?.message || '');
  return /^[A-Z0-9_:-]+$/.test(s)
    ? s
    : 'REQUEST_OR_ASSERTION_ERROR';
}

function sha256(value) {
  return createHash('sha256')
    .update(value)
    .digest('hex');
}

function cents(value) {
  const s = String(value);

  check(
    /^-?\d+(?:\.\d{1,2})?$/.test(s),
    'INVALID_MONEY_VALUE',
  );

  const negative = s.startsWith('-');
  const [a, b = ''] =
    s.replace(/^-/, '').split('.');

  const amount =
    BigInt(a) * 100n +
    BigInt(b.padEnd(2, '0'));

  return negative ? -amount : amount;
}

function sum(values) {
  return values.reduce((a, b) => a + b, 0n);
}

function unique(values) {
  return new Set(values).size === values.length;
}

async function get(path, role = null) {
  const url = new URL(path, BASE);

  check(url.origin === BASE, 'FOREIGN_ORIGIN');

  report.read_requests++;

  const response = await fetch(url, {
    method: 'GET',
    redirect: 'error',
    signal: AbortSignal.timeout(20000),
    headers: {
      Accept: 'application/json',
      ...(role
        ? { Authorization: `Bearer ${tokens[role]}` }
        : {}),
    },
  });

  check(
    response.status === 200,
    `READ_HTTP_${response.status}`,
  );

  return response.json();
}

async function version() {
  const v = await get('/version');

  check(
    v.environment === 'staging' &&
    v.commit === BUILD,
    'BUILD_CHANGED',
  );

  return v.commit;
}

const required = {
  waiter: 'SERVE_FOOD',
  kitchen: 'VIEW_KDS',
  cashier: 'PROCESS_PAYMENT',
};

async function login(role) {
  report.login_attempts++;

  const r = await fetch(
    `${BASE}/api/v1/auth/login`,
    {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(20000),
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        username: `qa3_${role}`,
        password: process.env.DES05_SEED_PASSWORD,
      }),
    },
  );

  check(r.status === 200, `LOGIN_FAILED_${role}`);

  const auth = await r.json();

  check(
    typeof auth.access_token === 'string' &&
    auth.access_token.length > 0,
    'INVALID_TOKEN',
  );

  tokens[role] = auth.access_token;

  const me = await get('/api/v1/auth/me', role);

  check(
    me.username === `qa3_${role}` &&
    me.role === role.toUpperCase() &&
    me.outlet_id === OUTLET &&
    me.permissions.includes(required[role]),
    `ROLE_SCOPE_MISMATCH_${role}`,
  );
}

async function dashboard(role) {
  const data = await get(
    `/api/v1/dashboard?view=${role}`,
    role,
  );

  check(
    data.view === role &&
    data[role] &&
    Object.keys(required).every(
      other => other === role || data[other] === null,
    ),
    'DASHBOARD_SCOPE_MISMATCH',
  );

  return data;
}

async function checkpoint(id, fn) {
  try {
    report.observations[id] = await fn();
    report.checks[id] = 'PASS';
  } catch (error) {
    const reason = safeError(error);

    report.checks[id] =
      reason.startsWith('BLOCKED_')
        ? 'BLOCKED'
        : 'FAIL';

    report.errors.push({ id, reason });
  }

  console.log(`${id}: ${report.checks[id]}`);
  save();
}

function tableState(rows) {
  return rows.map(t => ({
    id: t.id,
    status: t.status,
    session: t.current_session_id,
    merged: t.merged_into_table_id,
    ready: t.ready_items,
    ordered: t.ordered_items,
  })).sort((a, b) => a.id.localeCompare(b.id));
}

function queueState(rows) {
  return rows.map(t => ({
    id: t.id,
    station_id: t.station_id,
    status: t.status,
    item_status: t.item_status,
    quantity: t.quantity,
  })).sort((a, b) => a.id.localeCompare(b.id));
}

function same(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

async function stableWaiter() {
  const a = await get('/api/v1/tables', 'waiter');
  const d = await dashboard('waiter');
  const b = await get('/api/v1/tables', 'waiter');

  check(
    same(tableState(a), tableState(b)),
    'BLOCKED_TABLE_SNAPSHOT_CHANGED',
  );

  return { tables: b, d: d.waiter };
}

async function stableKitchen() {
  const a = await get('/api/v1/kitchen/queue', 'kitchen');
  const d = await dashboard('kitchen');
  const b = await get('/api/v1/kitchen/queue', 'kitchen');

  check(
    same(queueState(a), queueState(b)),
    'BLOCKED_QUEUE_SNAPSHOT_CHANGED',
  );

  return { rows: b, d: d.kitchen };
}

function verifyCount(bucket, rows) {
  check(
    bucket.tickets === rows.length &&
    bucket.quantity === rows.reduce(
      (n, row) => n + row.quantity, 0,
    ),
    'KITCHEN_COUNT_MISMATCH',
  );
}

async function historicalPayment(fixture) {
  const ledger = await get(
    `/api/v1/orders/${fixture.orderId}/payments`,
    'cashier',
  );

  check(
    ledger.order_id === fixture.orderId &&
    ledger.order_status === 'CLOSED',
    'HISTORICAL_ORDER_STATE_CHANGED',
  );

  const payments = ledger.payments;

  check(
    Array.isArray(payments) &&
    payments.length === 1 &&
    payments[0].id === fixture.paymentId &&
    payments[0].method === 'CASH' &&
    payments[0].status === 'SUCCEEDED' &&
    cents(payments[0].amount) === cents(fixture.amount),
    'HISTORICAL_PAYMENT_MISMATCH',
  );

  check(
    cents(ledger.summary.paid) === cents(fixture.amount) &&
    cents(ledger.summary.remaining) === 0n,
    'HISTORICAL_LEDGER_MISMATCH',
  );

  return {
    order_id: fixture.orderId,
    payment_id: fixture.paymentId,
    order_status: ledger.order_status,
    payment_count: payments.length,
    method: 'CASH',
    amount: fixture.amount,
    remaining: String(ledger.summary.remaining),
    replay_performed: false,
  };
}

try {
  check(
    execFileSync(
      'git', ['rev-parse', 'HEAD'],
      { encoding: 'utf8' },
    ).trim() === QA_SHA,
    'QA_HEAD_CHANGED',
  );

  check(
    execFileSync(
      'git', ['branch', '--show-current'],
      { encoding: 'utf8' },
    ).trim() === 'ONLY_TESTING',
    'WRONG_BRANCH',
  );

  check(
    Boolean(process.env.DES05_SEED_PASSWORD),
    'SEED_PASSWORD_MISSING',
  );

  const historicalRaw = execFileSync(
    'git',
    ['show', `${QA_SHA}:${HISTORICAL}`],
    { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 },
  );

  const historical = JSON.parse(historicalRaw);

  check(
    historical.accepted === true &&
    historical.cleanup === 'PASS' &&
    historical.build_after === BUILD &&
    historical.fixtures.length === 2 &&
    historical.fixtures.every(f =>
      f.paid && f.closed && f.paymentId && f.orderId
    ),
    'HISTORICAL_EVIDENCE_INVALID',
  );

  report.historical_evidence_sha256 =
    sha256(historicalRaw);

  report.runner_sha256 = sha256(
    readFileSync(new URL(import.meta.url)),
  );

  report.build_before = await version();

  // DG-001: Real account and scope.

  await checkpoint('DG-001', async () => {
    for (const role of Object.keys(required)) {
      await login(role);
      await dashboard(role);
    }

    return {
      roles_verified: 3,
      own_view_verified: true,
      foreign_blocks_null: true,
      cross_outlet_retest_performed: false,
    };
  });

  check(
    report.checks['DG-001'] === 'PASS',
    'ROLE_PREFLIGHT_FAILED',
  );

  // DG-002: Table counters.

  await checkpoint('DG-002', async () => {
    const { tables, d } = await stableWaiter();

    const serving = tables.filter(
      t => t.current_session_id !== null,
    );

    const billing = tables.filter(
      t => t.status === 'BILLING',
    );

    const cleaning = tables.filter(
      t => t.status === 'CLEANING',
    );

    check(
      d.tables_serving === serving.length &&
      d.billing_tables === billing.length &&
      d.cleaning_tables === cleaning.length,
      'WAITER_COUNTER_MISMATCH',
    );

    return {
      tables: tables.length,
      serving: d.tables_serving,
      billing: d.billing_tables,
      cleaning: d.cleaning_tables,
      nonempty_serving_branch: serving.length > 0,
    };
  });

  // DG-003: List consistency.

  await checkpoint('DG-003', async () => {
    const { tables, d } = await stableWaiter();
    const known = new Set(tables.map(t => t.id));

    check(
      unique(d.ready_list.map(r => r.order_item_id)) &&
      unique(d.billing_list.map(r => r.table_id)) &&
      d.ready_list.every(r => known.has(r.table_id)) &&
      d.billing_list.every(r => known.has(r.table_id)) &&
      d.billing_list.length === d.billing_tables &&
      d.ready_list.length === Math.min(d.ready_items, 30),
      'WAITER_LIST_MISMATCH',
    );

    return {
      ready_lines: d.ready_items,
      billing_tables: d.billing_tables,
      list_ids_unique: true,
      active_ready_branch: d.ready_items > 0,
      pickup_served_performed: false,
    };
  });

  // DG-004: Queue workload.

  await checkpoint('DG-004', async () => {
    const { rows, d } = await stableKitchen();

    check(
      unique(rows.map(r => r.id)),
      'DUPLICATE_QUEUE_TICKET',
    );

    verifyCount(
      d.queued,
      rows.filter(r => r.status === 'QUEUED'),
    );

    verifyCount(
      d.in_progress,
      rows.filter(r => r.status === 'IN_PROGRESS'),
    );

    verifyCount(d.workload, rows);

    return {
      queue_tickets: rows.length,
      workload: d.workload,
      active_lifecycle_tested: false,
      nonempty_queue_branch: rows.length > 0,
    };
  });

  // DG-005: Station filter.

  await checkpoint('DG-005', async () => {
    const stations = (
      await get('/api/v1/kitchen/stations', 'kitchen')
    ).filter(s => s.is_active);

    check(
      stations.length >= 2,
      'BLOCKED_INSUFFICIENT_STATIONS',
    );

    const before = await get(
      '/api/v1/kitchen/queue', 'kitchen',
    );

    const chosen = stations
      .sort((a, b) =>
        Number(before.some(r => r.station_id === b.id)) -
        Number(before.some(r => r.station_id === a.id))
      ).slice(0, 2);

    const samples = [];

    for (const station of chosen) {
      const rows = await get(
        `/api/v1/kitchen/queue?station_id=${encodeURIComponent(station.id)}`,
        'kitchen',
      );

      samples.push({ station, rows });
    }

    const after = await get(
      '/api/v1/kitchen/queue', 'kitchen',
    );

    check(
      same(queueState(before), queueState(after)),
      'BLOCKED_QUEUE_SNAPSHOT_CHANGED',
    );

    for (const { station, rows } of samples) {
      check(
        rows.every(r => r.station_id === station.id) &&
        same(
          queueState(rows),
          queueState(
            before.filter(r => r.station_id === station.id),
          ),
        ),
        'STATION_FILTER_MISMATCH',
      );
    }

    return {
      stations_tested: samples.length,
      station_counts: samples.map(s => s.rows.length),
      nonempty_station_branch:
        samples.some(s => s.rows.length > 0),
      ui_station_filter_tested: false,
    };
  });

  // DG-006: Revenue arithmetic.

  await checkpoint('DG-006', async () => {
    const d = (await dashboard('cashier')).cashier;

    const collected = cents(d.collected_today);
    const refunded = cents(d.refunded_today);

    check(
      sum(d.collected_by_method.map(
        p => cents(p.amount),
      )) === collected &&
      sum(d.refunds_today.map(
        p => cents(p.amount),
      )) === refunded &&
      cents(d.net_collected_today) === collected - refunded,
      'CASHIER_RECONCILIATION_MISMATCH',
    );

    return {
      collected: d.collected_today,
      refunded: d.refunded_today,
      net: d.net_collected_today,
      ledger_aggregation_verified: true,
      actual_refund_created: false,
    };
  });

  // DG-007: Cash expected.

  await checkpoint('DG-007', async () => {
    const d = (await dashboard('cashier')).cashier;

    const cashIn = sum(d.collected_by_method
      .filter(p => p.method === 'CASH')
      .map(p => cents(p.amount)));

    const cashOut = sum(d.refunds_today
      .filter(p => p.method === 'CASH')
      .map(p => cents(p.amount)));

    check(
      cents(d.cash_expected) === cashIn - cashOut,
      'CASH_EXPECTED_MISMATCH',
    );

    return {
      cash_expected: d.cash_expected,
      cash_formula_verified: true,
      shift_accounting_tested: false,
    };
  });

  // DG-008/009: Existing KDS V2 ledgers.

  await checkpoint('DG-008', async () =>
    historicalPayment(historical.fixtures[0]),
  );

  await checkpoint('DG-009', async () =>
    historicalPayment(historical.fixtures[1]),
  );

  // DG-010: Day boundary definition and build.

  await checkpoint('DG-010', async () => {
    const samples = [];

    for (const role of Object.keys(required)) {
      const d = await dashboard(role);
      const t = Date.parse(d.generated_at);
      const offset = 7 * 3600000;

      check(Number.isFinite(t), 'INVALID_GENERATED_AT');

      const start =
        Math.floor((t + offset) / 86400000) *
        86400000 - offset;

      check(
        Date.parse(d.day_start) === start,
        'VN_DAY_START_MISMATCH',
      );

      samples.push({
        role,
        day_start: d.day_start,
      });
    }

    report.build_after = await version();

    report.build_stable =
      report.build_before === BUILD &&
      report.build_after === BUILD;

    check(report.build_stable, 'BUILD_CHANGED');

    return {
      timezone: 'UTC+7',
      roles_verified: 3,
      samples,
      midnight_transition_tested: false,
    };
  });

} catch (error) {
  report.errors.push({
    reason: safeError(error),
  });

} finally {
  for (const role of Object.keys(tokens)) {
    delete tokens[role];
  }

  const values = Object.values(report.checks);

  report.passed = values.filter(v => v === 'PASS').length;
  report.failed = values.filter(v => v === 'FAIL').length;
  report.blocked = values.filter(v => v === 'BLOCKED').length;

  report.coverage =
    'LIVE_READONLY_SNAPSHOT_AND_HISTORICAL_LEDGER';

  report.partial_cases = [
    'QA-DASH-001',
    'QA-DASH-002',
    'QA-DASH-003',
    'QA-DASH-006',
    'QA-DASH-007',
    'QA-DASH-013',
    'QA-DASH-014',
    'QA-DASH-018',
  ];

  report.accepted =
    report.passed === 10 &&
    report.failed === 0 &&
    report.blocked === 0 &&
    report.errors.length === 0 &&
    report.build_stable &&
    report.business_write_attempts === 0;

  save();

  console.log('\n===== LDK-09 DASHBOARD LEDGER RESULT =====');

  for (const [id, verdict] of Object.entries(report.checks)) {
    console.log(`${id}: ${verdict}`);
  }

  console.log('Passed:', report.passed);
  console.log('Failed:', report.failed);
  console.log('Blocked:', report.blocked);
  console.log('Login attempts:', report.login_attempts);
  console.log('Read requests:', report.read_requests);
  console.log('Business writes:', report.business_write_attempts);
  console.log('Build stable:', report.build_stable);
  console.log('Accepted:', report.accepted);
  console.log('Coverage:', report.coverage);
  console.log('Full-case KPI increment: 0');
  console.log('Evidence:', output);

  console.log(
    'Observations:',
    JSON.stringify(report.observations, null, 2),
  );

  console.log(
    'Errors:',
    JSON.stringify(report.errors, null, 2),
  );

  process.exitCode = report.accepted ? 0 : 1;
}