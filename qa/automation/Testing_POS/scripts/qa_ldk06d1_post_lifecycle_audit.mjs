import {
  readFileSync,
  writeFileSync,
  existsSync,
} from 'node:fs';

import { resolve } from 'node:path';
import { createHash } from 'node:crypto';

const BASE = 'https://staging.novapos.io.vn';
const SHA = '9aedf44e5e74bae513e1ff87cd7f7715adfce75f';
const QA_SHA = '61285a1b1d2ed7fbf741e8d93335a3abdb50418e';
const OUTLET = 'bf3373d1-afba-406a-8b5c-edbe5b076a67';

const DIR = resolve('evidence/AFG_POS');

const INPUT =
  'LDK06_SIT001_LIFECYCLE_2026-12-09T12-19-05-066Z.json';

const stamp =
  new Date().toISOString().replace(/[:.]/g, '-');

const output = resolve(
  DIR,
  `LDK06D1_POST_LIFECYCLE_AUDIT_${stamp}.json`,
);

const report = {
  suite: 'LDK-06D.1 Post-Lifecycle Audit',
  environment: 'QA3_STAGING_READ_ONLY',
  qa_sha: QA_SHA,
  expected_sha: SHA,
  outlet_id: OUTLET,
  source_evidence: INPUT,

  build_before: null,
  build_after: null,
  build_stable: false,

  checks: {},
  observations: {},
  errors: [],

  login_attempts: 0,
  read_requests: 0,
  business_write_requests: 0,

  old_public_qr_token_tested: false,
  full_case_passed: false,
  accepted: false,
};

for (let i = 1; i <= 7; i++) {
  report.checks[
    `AUD-${String(i).padStart(3, '0')}`
  ] = 'BLOCKED';
}

const tokens = {};

let evidence;
let sourceHash;
let fixture;
let order;
let ledger;

function check(ok, reason) {
  if (!ok) throw new Error(reason);
}

function hash(bytes) {
  return createHash('sha256')
    .update(bytes)
    .digest('hex');
}

function money(value) {
  check(
    value != null &&
    /^\d+(\.\d{1,2})?$/.test(String(value)),
    'INVALID_MONEY',
  );

  const cents = Math.round(Number(value) * 100);

  check(Number.isSafeInteger(cents), 'MONEY_RANGE');

  return cents;
}

function save() {
  writeFileSync(
    output,
    JSON.stringify(report, null, 2),
  );
}

// ==========================================================
// 01. READ-ONLY TRANSPORT
// ==========================================================

async function request(
  path,
  role = null,
  loginBody = null,
  expected = [200],
) {
  check(
    path.startsWith('/') && !path.startsWith('//'),
    'INVALID_PATH',
  );

  if (loginBody) {
    check(
      path === '/api/v1/auth/login',
      'WRITE_NOT_ALLOWED',
    );

    report.login_attempts++;
  } else {
    report.read_requests++;
  }

  if (role) {
    check(tokens[role], 'TOKEN_MISSING');
  }

  let response;

  try {
    response = await fetch(`${BASE}${path}`, {
      method: loginBody ? 'POST' : 'GET',

      headers: {
        Accept: 'application/json',

        ...(role ? {
          Authorization: `Bearer ${tokens[role]}`,
        } : {}),

        ...(loginBody ? {
          'Content-Type': 'application/json',
        } : {}),
      },

      ...(loginBody ? {
        body: JSON.stringify(loginBody),
      } : {}),

      redirect: 'error',
      signal: AbortSignal.timeout(15000),
    });

  } catch {
    throw new Error('API_TRANSPORT_ERROR');
  }

  check(
    expected.includes(response.status),
    `UNEXPECTED_HTTP_${response.status}_${path}`,
  );

  return {
    status: response.status,
    total: response.headers.get('X-Total-Count'),
    body: await response.json().catch(() => null),
  };
}

async function get(path, role = null) {
  return (await request(path, role)).body;
}

async function version() {
  const v = await get('/version');

  check(
    v.environment === 'staging' &&
    v.commit === SHA,
    'BUILD_CHANGED',
  );

  return v.commit;
}

async function auth(role, permission) {
  const supervisor = role === 'supervisor';

  const password = supervisor
    ? process.env.DES05_SUPERVISOR_PASSWORD
    : process.env.DES05_SEED_PASSWORD;

  check(password, `PASSWORD_MISSING_${role}`);

  const result = await request(
    '/api/v1/auth/login',
    null,
    {
      username: supervisor
        ? 'qa3_admin'
        : `qa3_${role}`,
      password,
    },
  );

  check(
    result.body?.access_token,
    `AUTH_TOKEN_MISSING_${role}`,
  );

  tokens[role] = result.body.access_token;

  const me = await get('/api/v1/auth/me', role);

  check(
    me.role === role.toUpperCase() &&
    me.outlet_id === OUTLET &&
    Array.isArray(me.permissions) &&
    me.permissions.includes(permission),
    `PROFILE_MISMATCH_${role}`,
  );
}

async function audit(id, fn) {
  try {
    await version();

    const result = await fn();

    report.checks[id] = 'PASS';
    report.observations[id] = result;

    console.log(`${id}: PASS`);

  } catch (error) {
    report.checks[id] = 'FAIL';

    report.errors.push({
      id,
      reason: String(error.message).slice(0, 500),
    });

    console.log(`${id}: FAIL`);
  }

  save();
}

// ==========================================================
// 02. SOURCE EVIDENCE AND AUTH
// ==========================================================

try {
  report.build_before = await version();

  const bytes = readFileSync(resolve(DIR, INPUT));

  sourceHash = hash(bytes);

  evidence = JSON.parse(bytes.toString('utf8'));

  check(
    evidence.accepted === true &&
    evidence.status === 'API_LIFECYCLE_COMPLETED' &&
    evidence.qa_sha === QA_SHA &&
    evidence.outlet_id === OUTLET &&
    evidence.build_before === SHA &&
    evidence.build_after === SHA &&
    evidence.build_stable === true &&
    evidence.passed === 16 &&
    evidence.failed === 0 &&
    evidence.blocked === 0 &&
    evidence.cleanup_verified === true &&
    evidence.business_write_attempts === 18,
    'SOURCE_EVIDENCE_NOT_ACCEPTED',
  );

  check(
    Object.keys(evidence.checkpoints).length === 16 &&
    Object.values(evidence.checkpoints)
      .every(v => v === 'PASS'),
    'CHECKPOINT_MANIFEST_MISMATCH',
  );

  fixture = evidence.fixture;

  check(
    fixture.table_code === 'Q3-1' &&
    fixture.table_id ===
      '57badca1-710d-4fd0-9abe-8dfe8a8e490b' &&
    fixture.session_id ===
      'd2f0bde1-76aa-43aa-8774-24588cd9c42f' &&
    fixture.order_id ===
      'c9cfc4c8-1dfe-4777-97a5-8cbdf0087b1b' &&
    fixture.payment_id ===
      '7eb858b9-79dc-4325-9c23-a068d6a89166' &&
    fixture.item_ids.length === 2 &&
    new Set(fixture.item_ids).size === 2,
    'FIXTURE_ID_MISMATCH',
  );

  report.fixture = fixture;

  await auth('waiter', 'QR_SESSION_MANAGE');
  await auth('kitchen', 'VIEW_KDS');
  await auth('cashier', 'PROCESS_PAYMENT');
  await auth('supervisor', 'AUDIT_READ');

  const orderPath =
    `/api/v1/orders/${fixture.order_id}`;

  // ========================================================
  // AUD-001: CLOSED ORDER
  // ========================================================

  await audit('AUD-001', async () => {
    order = await get(orderPath, 'waiter');

    check(
      order.id === fixture.order_id &&
      order.table_session_id === fixture.session_id &&
      order.table_id === fixture.table_id &&
      order.status === 'CLOSED' &&
      order.items.length === 2 &&
      money(order.amount_due) === 0 &&
      money(order.subtotal) === 64000000,
      'FINAL_ORDER_MISMATCH',
    );

    check(
      fixture.item_ids.every(id =>
        order.items.some(i =>
          i.id === id &&
          i.status === 'SERVED' &&
          i.quantity === 1,
        ),
      ),
      'FINAL_ITEM_MISMATCH',
    );

    check(
      order.items.filter(i => i.source === 'POS').length === 1 &&
      order.items.filter(i => i.source === 'QR').length === 1,
      'ITEM_SOURCE_MISMATCH',
    );

    return {
      order_status: order.status,
      subtotal: order.subtotal,
      total: order.total,
      amount_due: order.amount_due,
      items: order.items.map(i => ({
        id: i.id,
        source: i.source,
        status: i.status,
        quantity: i.quantity,
      })),
    };
  });

  // ========================================================
  // AUD-002: PAYMENT RECONCILIATION
  // ========================================================

  await audit('AUD-002', async () => {
    check(order, 'ORDER_REQUIRED');

    ledger = await get(
      `${orderPath}/payments`,
      'cashier',
    );

    check(
      ledger.order_id === fixture.order_id &&
      ledger.order_status === 'CLOSED' &&
      ledger.payments.length === 1,
      'LEDGER_ORDER_OR_COUNT_MISMATCH',
    );

    const p = ledger.payments[0];

    check(
      p.id === fixture.payment_id &&
      p.order_id === fixture.order_id &&
      p.method === 'CASH' &&
      p.status === 'SUCCEEDED' &&
      money(p.amount) === money(order.total) &&
      money(ledger.summary.total) === money(order.total) &&
      money(ledger.summary.paid) === money(order.total) &&
      money(ledger.summary.remaining) === 0 &&
      money(ledger.summary.refunded) === 0 &&
      money(ledger.summary.pending) === 0,
      'PAYMENT_RECONCILIATION_MISMATCH',
    );

    return {
      payment_id: p.id,
      method: p.method,
      status: p.status,
      amount: p.amount,
      remaining: ledger.summary.remaining,
      payment_count: 1,
    };
  });

  // ========================================================
  // AUD-003: KDS HISTORY
  // ========================================================

  await audit('AUD-003', async () => {
    const active = await get(
      '/api/v1/kitchen/queue',
      'kitchen',
    );

    const completed = await get(
      '/api/v1/kitchen/queue?status=DONE',
      'kitchen',
    );

    const cancelled = await get(
      '/api/v1/kitchen/queue?status=CANCELLED',
      'kitchen',
    );

    const done = completed.filter(
      q => q.order_id === fixture.order_id,
    );

    const originalTickets =
      evidence.observations['SIT-08'].ticket_ids;

    check(
      originalTickets.length === 2 &&
      done.length === 2 &&
      !active.some(q => q.order_id === fixture.order_id) &&
      !cancelled.some(q => q.order_id === fixture.order_id),
      'KDS_TICKET_COUNT_MISMATCH',
    );

    for (const itemId of fixture.item_ids) {
      const rows = done.filter(
        q => q.order_item_id === itemId,
      );

      check(
        rows.length === 1,
        'DUPLICATE_OR_MISSING_DONE_TICKET',
      );

      const q = rows[0];

      const queued = Date.parse(q.queued_at);
      const started = Date.parse(q.started_at);
      const finished = Date.parse(q.done_at);

      check(
        originalTickets.includes(q.id) &&
        q.status === 'DONE' &&
        q.item_status === 'SERVED' &&
        Number.isFinite(queued) &&
        Number.isFinite(started) &&
        Number.isFinite(finished) &&
        queued <= started &&
        started <= finished,
        'KDS_HISTORY_MISMATCH',
      );
    }

    return {
      active_owned_tickets: 0,
      cancelled_owned_tickets: 0,
      completed_tickets: done.map(q => ({
        id: q.id,
        item_id: q.order_item_id,
        status: q.status,
        item_status: q.item_status,
        queued_at: q.queued_at,
        started_at: q.started_at,
        done_at: q.done_at,
      })),
    };
  });

  // ========================================================
  // AUD-004: TABLE AND LAYOUT
  // ========================================================

  await audit('AUD-004', async () => {
    const rows = await get('/api/v1/tables', 'waiter');

    const t = rows.find(
      x => x.id === fixture.table_id,
    );

    const old = evidence.observations.baseline.table;

    check(
      t &&
      t.status === 'AVAILABLE' &&
      t.current_session_id === null &&
      t.merged_into_table_id === null &&
      t.ordered_items === 0 &&
      t.ready_items === 0,
      'TABLE_NOT_CLEAN',
    );

    for (const key of [
      'id', 'code', 'area_id', 'seats',
      'shape', 'rotated', 'pos_x', 'pos_y',
    ]) {
      check(t[key] === old[key], `LAYOUT_CHANGED_${key}`);
    }

    const detail = await get(
      `/api/v1/tables/${fixture.table_id}`,
      'waiter',
    );

    check(
      detail.id === fixture.table_id &&
      detail.status === 'AVAILABLE' &&
      detail.current_session === null &&
      detail.orders.length === 0,
      'TABLE_DETAIL_NOT_CLEAN',
    );

    return {
      table_code: t.code,
      status: t.status,
      active_session: null,
      layout_preserved: true,
      position: [t.pos_x, t.pos_y],
    };
  });

  // ========================================================
  // AUD-005: CLOSED QR SESSION
  // ========================================================

  await audit('AUD-005', async () => {
    check(
      report.checks['AUD-004'] === 'PASS',
      'TABLE_CLEANUP_REQUIRED',
    );

    const r = await request(
      `/api/v1/tables/${fixture.table_id}/qr-session`,
      'waiter',
      null,
      [404, 409],
    );

    return {
      http_status: r.status,
      current_qr_unavailable: true,
      old_public_token_tested: false,
      coverage: 'CURRENT_QR_SESSION_ONLY',
    };
  });

  // ========================================================
  // AUD-006: BUSINESS AUDIT TRAIL
  // ========================================================

  await audit('AUD-006', async () => {
    check(order, 'ORDER_REQUIRED');

    const query = new URLSearchParams({
      order_id: fixture.order_id,
      limit: '500',
      sort: 'asc',
    });

    query.append('entity_id', fixture.session_id);

    const response = await request(
      `/api/v1/audit-logs?${query}`,
      'supervisor',
    );

    const logs = response.body;

    check(
      Array.isArray(logs) &&
      response.total !== null &&
      Number(response.total) === logs.length,
      'AUDIT_LOG_INCOMPLETE',
    );

    function requireAction(action, entity, actor, count = 1) {
      const matches = logs.filter(l =>
        l.action === action &&
        l.entity_id === entity &&
        l.staff_username === actor,
      );

      check(
        matches.length === count,
        `AUDIT_MISMATCH_${action}_${entity}`,
      );

      check(
        matches.every(l =>
          Number.isFinite(Date.parse(l.created_at)),
        ),
        'AUDIT_TIMESTAMP_INVALID',
      );

      return matches;
    }

    requireAction(
      'TABLE_SESSION_OPENED',
      fixture.session_id,
      'qa3_waiter',
    );

    requireAction(
      'QR_SESSION_ISSUED',
      fixture.session_id,
      'qa3_waiter',
    );

    requireAction(
      'ORDER_CREATED',
      fixture.order_id,
      'qa3_waiter',
    );

    requireAction(
      'ORDER_ITEMS_ADDED',
      fixture.order_id,
      'qa3_waiter',
    );

    requireAction(
      'ORDER_ITEMS_ADDED',
      fixture.order_id,
      null,
    );

    requireAction(
      'ORDER_SENT_TO_KITCHEN',
      fixture.order_id,
      'qa3_waiter',
    );

    for (const id of fixture.item_ids) {
      for (const [action, actor] of [
        ['ORDER_ITEM_START_COOKING', 'qa3_kitchen'],
        ['ORDER_ITEM_MARKED_READY', 'qa3_kitchen'],
        ['ORDER_ITEM_PICKED_UP', 'qa3_waiter'],
        ['ORDER_ITEM_SERVED', 'qa3_waiter'],
      ]) {
        requireAction(action, id, actor);
      }
    }

    requireAction(
      'ORDER_BILLING_REQUESTED',
      fixture.order_id,
      'qa3_waiter',
    );

    const paymentLogs = requireAction(
      'PAYMENT_RECORDED',
      fixture.order_id,
      'qa3_cashier',
    );

    check(
      paymentLogs[0].payload?.payment_id ===
        fixture.payment_id,
      'AUDIT_PAYMENT_ID_MISMATCH',
    );

    requireAction(
      'ORDER_PAID',
      fixture.order_id,
      'qa3_cashier',
    );

    const closed = requireAction(
      'ORDER_CLOSED',
      fixture.order_id,
      'qa3_cashier',
    )[0];

    const cleanQuery = new URLSearchParams({
      entity_id: fixture.table_id,
      action: 'TABLE_CLEANED',
      created_from: new Date(
        Date.parse(closed.created_at),
      ).toISOString(),
      limit: '500',
    });

    const cleanResponse = await request(
      `/api/v1/audit-logs?${cleanQuery}`,
      'supervisor',
    );

    check(
      Array.isArray(cleanResponse.body) &&
      cleanResponse.body.some(
        l => l.entity_id === fixture.table_id &&
             l.staff_username === 'qa3_waiter' &&
             l.action === 'TABLE_CLEANED',
      ),
      'TABLE_CLEANED_AUDIT_MISSING',
    );

    // Do not persist raw audit payloads.
    return {
      matched_logs: logs.length,
      required_actions_verified: true,
      payment_id_verified: true,
      table_cleaned_verified: true,
      events: logs.map(l => ({
        action: l.action,
        entity_id: l.entity_id,
        actor: l.staff_username,
        created_at: l.created_at,
      })),
    };
  });

  // ========================================================
  // AUD-007: BUILD AND EVIDENCE INTEGRITY
  // ========================================================

  await audit('AUD-007', async () => {
    check(
      hash(readFileSync(resolve(DIR, INPUT))) === sourceHash,
      'SOURCE_EVIDENCE_CHANGED',
    );

    const runner = resolve(
      'qa/automation/Testing_POS/scripts/qa_ldk06_sit001_lifecycle.mjs',
    );

    check(existsSync(runner), 'SOURCE_RUNNER_MISSING');

    return {
      evidence_sha256: sourceHash,
      source_runner_sha256: hash(readFileSync(runner)),
      source_checkpoints: 16,
      evidence_unchanged: true,
      business_write_requests: 0,
    };
  });

} catch (error) {
  report.errors.push({
    id: 'PREFLIGHT',
    reason: String(error.message).slice(0, 500),
  });

} finally {
  try {
    report.build_after = await version();

    report.build_stable =
      report.build_before === SHA &&
      report.build_after === SHA;

  } catch {
    report.errors.push({
      id: 'FINAL_BUILD',
      reason: 'BUILD_VERIFICATION_FAILED',
    });
  }

  report.passed = Object.values(report.checks)
    .filter(v => v === 'PASS').length;

  report.failed = Object.values(report.checks)
    .filter(v => v === 'FAIL').length;

  report.blocked = Object.values(report.checks)
    .filter(v => v === 'BLOCKED').length;

  report.accepted =
    report.passed === 7 &&
    report.failed === 0 &&
    report.blocked === 0 &&
    report.errors.length === 0 &&
    report.build_stable &&
    report.business_write_requests === 0;

  report.coverage = report.accepted
    ? 'POST_LIFECYCLE_READ_ONLY_AUDIT'
    : 'NOT_ACCEPTED';

  for (const key of Object.keys(tokens)) {
    delete tokens[key];
  }

  save();

  console.log('\n===== LDK-06D.1 POST-LIFECYCLE AUDIT RESULT =====');

  console.log('Build stable:', report.build_stable);

  for (const [id, status] of Object.entries(report.checks)) {
    console.log(`${id}: ${status}`);
  }

  console.log('Passed:', report.passed);
  console.log('Failed:', report.failed);
  console.log('Blocked:', report.blocked);

  console.log('Login attempts:', report.login_attempts);
  console.log('Read requests:', report.read_requests);
  console.log('Business write requests: 0');
  console.log('Old public QR token tested: false');
  console.log('Full-case passed: false');

  console.log('Coverage:', report.coverage);
  console.log('Evidence:', output);
  console.log('Accepted:', report.accepted);

  if (report.errors.length) {
    console.log('===== ERROR DETAILS =====');
    console.log(JSON.stringify(report.errors, null, 2));
  }

  process.exitCode = report.accepted ? 0 : 1;
}