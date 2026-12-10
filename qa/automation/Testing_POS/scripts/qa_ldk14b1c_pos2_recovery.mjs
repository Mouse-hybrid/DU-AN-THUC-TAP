const PROFILE = 'POS2';
const QUANTITIES = [2, 1];
const BILLING_SOURCE = 'POS';
const WRITE_BUDGET = 14;
const TOTAL_QUANTITY = QUANTITIES[0] + QUANTITIES[1];

const RUN_MODE = process.env.LDK14B1C_POS2_RECOVERY_MODE;

if (!['PLAN', 'EXECUTE'].includes(RUN_MODE)) {
  throw new Error('LDK14B1C_POS2_RECOVERY_EXECUTION_LOCKED');
}

import {
  readFileSync,
  writeFileSync,
  mkdirSync,
} from 'node:fs';

import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline/promises';

// ============================================================
// 01. CONFIGURATION
// ============================================================

const BASE = 'https://staging.novapos.io.vn';
const SHA = '9aedf44e5e74bae513e1ff87cd7f7715adfce75f';
const QA_SHA = '12ec74079dff9c04480a5ccd5482aec5deae025c';
const EVIDENCE_SHA = 'f5431aaa6b31c252dbb820f62d1ca498d3a404e6';
const OUTLET = 'bf3373d1-afba-406a-8b5c-edbe5b076a67';

const PREFLIGHT =
  'LDK06A_QA3_FINAL_PREFLIGHT_2026-12-09T11-50-12-767Z.json';

const UI_EVIDENCE =
  'LDK06B0_STAGING_UI_V2_2026-12-09T12-00-50-222Z.json';

const DIR = resolve('evidence/AFG_POS');

mkdirSync(DIR, { recursive: true });

const runId = randomUUID();
const tag = `QA-SIT-001-${runId}`;
const stamp = new Date().toISOString().replace(/[:.]/g, '-');

const output = resolve(
  DIR,
  `LDK14B1C_POS2_RECOVERY_DASH_SIT_LIFECYCLE_${stamp}.json`,
);

const accounts = {
  waiter: 'qa3_waiter',
  kitchen: 'qa3_kitchen',
  cashier: 'qa3_cashier',
  supervisor: 'qa3_admin',
};

const required = {
  waiter: [
    'TABLE_OPEN',
    'ORDER_WRITE',
    'SEND_TO_KITCHEN',
    'QR_SESSION_MANAGE',
    'SERVE_FOOD',
    'REQUEST_BILLING',
    'TABLE_MARK_CLEAN',
  ],
  kitchen: ['VIEW_KDS', 'KITCHEN_ACTION'],
  cashier: ['PROCESS_PAYMENT'],
  supervisor: ['AUDIT_READ'],
};

const report = {
  suite: 'LDK-14B.1C POS2 RECOVERY Dashboard SIT Integrated',
  run_id: runId,
  environment: 'QA3_STAGING',
  qa_sha: QA_SHA,
  expected_sha: SHA,
  outlet_id: OUTLET,

  build_before: null,
  build_after: null,
  build_stable: false,

  preflight_evidence: PREFLIGHT,
  ui_evidence: UI_EVIDENCE,

  status: 'PREPARING',
  checkpoints: {},
  observations: {},
  mutations: [],
  errors: [],

  login_attempts: 0,
  business_write_attempts: 0,

  approval_reference: null,
  operator_attested_approval: false,
  approval_independently_verified: false,

  fixture: null,
  cleanup_verified: false,
  ui_lifecycle_verified: false,
  websocket_verified: false,
  full_case_passed: false,
  accepted: false,
};

for (let i = 1; i <= 16; i++) {
  report.checkpoints[
    `SIT-${String(i).padStart(2, '0')}`
  ] = 'BLOCKED';
}

const tokens = {};

let activeGate = 'SIT-01';
let fixture = null;
let qrToken = null;
let baselineTables = null;
let baselineDash = null;
let menuPair = null;

function check(ok, reason) {
  if (!ok) throw new Error(reason);
}

function save() {
  writeFileSync(output, JSON.stringify(report, null, 2));
}

function gate(number) {
  activeGate = `SIT-${String(number).padStart(2, '0')}`;
}

function apiPass(details = {}) {
  report.checkpoints[activeGate] = 'PASS';
  report.observations[activeGate] = details;

  console.log(`${activeGate}: PASS`);
  save();
}

function money(value) {
  check(
    value != null &&
    /^\d+(\.\d{1,2})?$/.test(String(value)),
    'INVALID_MONEY_VALUE',
  );

  const cents = Math.round(Number(value) * 100);

  check(Number.isSafeInteger(cents), 'INVALID_MONEY_RANGE');

  return cents;
}

function equalMoney(a, b) {
  return money(a) === money(b);
}

function cleanTable(t) {
  return (
    t?.status === 'AVAILABLE' &&
    t.current_session_id === null &&
    t.merged_into_table_id === null &&
    t.ordered_items === 0 &&
    t.ready_items === 0 &&
    Number(t.seats) >= 2 &&
    Number.isInteger(t.pos_x) &&
    Number.isInteger(t.pos_y) &&
    t.area_id != null
  );
}

function tableIdentity(t) {
  return {
    id: t.id,
    code: t.code,
    area_id: t.area_id,
    seats: t.seats,
    shape: t.shape,
    rotated: t.rotated,
    pos_x: t.pos_x,
    pos_y: t.pos_y,
  };
}

function sameIdentity(a, b) {
  return JSON.stringify(tableIdentity(a)) ===
    JSON.stringify(tableIdentity(b));
}

// ============================================================
// 02. SAFE HTTP TRANSPORT
// ============================================================

async function http(
  method,
  path,
  role = null,
  body = undefined,
  expected = 200,
  label = 'API_REQUEST',
) {
  check(
    path.startsWith('/') && !path.startsWith('//'),
    'INVALID_API_PATH',
  );

  const login = path === '/api/v1/auth/login';

  const write = !login && method !== 'GET';

  if (write) {
    check(
      RUN_MODE === 'EXECUTE',
      'BUSINESS_WRITE_MODE_DISABLED',
    );

    check(
      report.business_write_attempts < WRITE_BUDGET,
      'BUSINESS_WRITE_BUDGET_EXCEEDED',
    );

    check(
      report.operator_attested_approval === true,
      'SIT_WRITE_NOT_AUTHORIZED',
    );

    check(
      fixture?.tableId,
      'OWNED_FIXTURE_REQUIRED',
    );
  }

  if (role) {
    check(tokens[role], 'ROLE_TOKEN_MISSING');
  }

  const headers = {
    Accept: 'application/json',

    ...(role ? {
      Authorization: `Bearer ${tokens[role]}`,
    } : {}),

    ...(body !== undefined ? {
      'Content-Type': 'application/json',
    } : {}),
  };

  let mutation = null;

  if (write) {
    headers['Idempotency-Key'] = randomUUID();

    mutation = {
      checkpoint: activeGate,
      operation: label,
      method,
      idempotency_key: headers['Idempotency-Key'],
      status: 'ATTEMPTING',
    };

    report.mutations.push(mutation);
    report.business_write_attempts++;

    // Write journal before sending the request.
    save();
  }

  let res;

  try {
    res = await fetch(`${BASE}${path}`, {
      method,
      headers,
      redirect: 'error',
      signal: AbortSignal.timeout(20000),

      ...(body !== undefined ? {
        body: JSON.stringify(body),
      } : {}),
    });
  } catch {
    if (mutation) {
      mutation.status = 'OUTCOME_UNKNOWN';
      save();
    }

    // Never include QR URLs or raw fetch errors.
    throw new Error(`${label}_TRANSPORT_ERROR`);
  }

  if (mutation) {
    mutation.http_status = res.status;
    mutation.status =
      res.status === expected
        ? 'HTTP_ACCEPTED'
        : 'HTTP_UNEXPECTED';

    save();
  }

  check(
    res.status === expected,
    `${label}_HTTP_${res.status}_EXPECTED_${expected}`,
  );

  if (res.status === 204) return null;

  try {
    return await res.json();
  } catch {
    throw new Error(`${label}_INVALID_JSON`);
  }
}

const get = (path, role, label = 'GET') =>
  http('GET', path, role, undefined, 200, label);

async function verifyBuild() {
  const v = await get('/version', null, 'VERSION');

  check(
    v.environment === 'staging' &&
    v.commit === SHA,
    'BUILD_OR_ENVIRONMENT_CHANGED',
  );

  return v.commit;
}

async function auth(role) {
  const password = role === 'supervisor'
    ? process.env.DES05_SUPERVISOR_PASSWORD
    : process.env.DES05_SEED_PASSWORD;

  check(password, `PASSWORD_MISSING_${role}`);

  report.login_attempts++;

  const result = await http(
    'POST',
    '/api/v1/auth/login',
    null,
    { username: accounts[role], password },
    200,
    `LOGIN_${role}`,
  );

  check(result.access_token, `TOKEN_MISSING_${role}`);
  tokens[role] = result.access_token;

  rtAuth[role] = {
    accessToken: result.access_token,
    expiresAt: Date.now() +
      Number(result.expires_in_minutes) * 60000,
    staff: result.staff,
  };

  const me = await get(
    '/api/v1/auth/me',
    role,
    `PROFILE_${role}`,
  );

  check(
    me.role === role.toUpperCase() &&
    me.outlet_id === OUTLET &&
    Array.isArray(me.permissions) &&
    required[role].every(
      p => me.permissions.includes(p),
    ),
    `PROFILE_MISMATCH_${role}`,
  );

  console.log(`${role}: QA3 VERIFIED`);
}

async function tables() {
  const rows = await get(
    '/api/v1/tables',
    'waiter',
    'TABLES',
  );

  check(Array.isArray(rows), 'INVALID_TABLE_RESPONSE');

  return rows;
}

async function ownedTable() {
  const row = (await tables()).find(
    t => t.id === fixture.tableId,
  );

  check(row, 'OWNED_TABLE_MISSING');

  check(
    sameIdentity(row, fixture.original),
    'OWNED_TABLE_LAYOUT_CHANGED',
  );

  return row;
}

async function sessionGuard() {
  const t = await ownedTable();

  check(
    fixture.sessionId &&
    t.current_session_id === fixture.sessionId &&
    ['OCCUPIED', 'BILLING'].includes(t.status),
    'SESSION_OWNERSHIP_LOST',
  );

  return t;
}

function orderPath() {
  check(fixture?.orderId, 'ORDER_ID_MISSING');

  return `/api/v1/orders/${fixture.orderId}`;
}

async function orderDetail() {
  const o = await get(
    orderPath(),
    'waiter',
    'ORDER_DETAIL',
  );

  check(
    o.id === fixture.orderId &&
    o.table_session_id === fixture.sessionId &&
    o.table_id === fixture.tableId,
    'ORDER_OWNERSHIP_LOST',
  );

  return o;
}

function stepCounter(rows) {
  return {
    tickets: rows.length,
    quantity: rows.reduce(
      (sum, item) => sum + Number(item.quantity), 0,
    ),
  };
}

function sameIds(a, b) {
  return JSON.stringify([...a].sort()) ===
    JSON.stringify([...b].sort());
}

function checkCounter(actual, expected, label) {
  check(
    actual.tickets === expected.tickets &&
    actual.quantity === expected.quantity,
    label,
  );
}

async function verifyStations(label) {
  const active = await queue();

  const k = await dashboard('kitchen');

  sameDay(k, baselineDash.kitchen);

  check(
    active.every(q =>
      q.order_id === fixture.orderId &&
      fixture.itemIds.includes(q.order_item_id)
    ),
    'UNEXPECTED_ACTIVE_QUEUE_ITEM',
  );

  check(
    new Set(active.map(q => q.id)).size === active.length,
    'DUPLICATE_ACTIVE_TICKET',
  );

  const result = [];

  for (let i = 0; i < menuPair.length; i++) {
    const menu = menuPair[i];

    const stationId = menu.station_id;

    const expected = active.filter(
      q => q.station_id === stationId,
    );

    check(
      expected.every(q =>
        q.order_item_id === fixture.itemIds[i] &&
        q.quantity === QUANTITIES[i]
      ),
      'STATION_ITEM_OR_QUANTITY_MISMATCH',
    );

    const filtered = await queue(
      `?station_id=${encodeURIComponent(stationId)}`,
    );

    check(
      sameIds(
        filtered.map(q => q.id),
        expected.map(q => q.id),
      ),
      'STATION_FILTER_TICKET_SET_MISMATCH',
    );

    check(
      filtered.every(q =>
        q.station_id === stationId
      ),
      'FOREIGN_STATION_TICKET',
    );

    const row = k.data.by_station.find(
      s => s.station_id === stationId,
    );

    check(row, 'DASHBOARD_STATION_ROW_MISSING');

    const queued = stepCounter(
      expected.filter(q => q.status === 'QUEUED'),
    );

    const cooking = stepCounter(
      expected.filter(q => q.status === 'IN_PROGRESS'),
    );

    checkCounter(
      row.queued, queued,
      'STATION_QUEUED_MISMATCH',
    );

    checkCounter(
      row.in_progress, cooking,
      'STATION_COOKING_MISMATCH',
    );

    const total = stepCounter(expected);

    const page = rtPages.kitchen.page;

    const meter = page.locator(
      '.nova-dash-meter',
    ).filter({
      has: page.getByText(
        row.station_name,
        { exact: true },
      ),
    });

    if (total.tickets > 0) {
      await expect(meter).toHaveCount(
        1, { timeout: 10000 },
      );

      const expectedText =
        `${total.tickets} phi\u1ebfu \u00b7 ${total.quantity} ph\u1ea7n`;

      await expect(
        meter.locator('.nova-dash-meter-head span'),
      ).toHaveText(
        expectedText,
        { timeout: 10000 },
      );
    } else {
      await expect(meter).toHaveCount(
        0, { timeout: 10000 },
      );
    }

    result.push({
      station_id: stationId,
      station_name: row.station_name,
      expected_item_id: fixture.itemIds[i],
      active_ticket_ids: expected.map(q => q.id),
      queued,
      cooking,
      workload: total,
      api_filter_verified: true,
      dashboard_ui_meter_verified: true,
    });
  }

  checkCounter(
    k.data.workload,
    stepCounter(active),
    'GLOBAL_WORKLOAD_MISMATCH',
  );

  report.station_checks.push({
    label,
    status: 'PASS',
    stations: result,
  });

  save();

  return result;
}

async function dashboardStep(operation) {
  const actions = [
    'START_COOKING',
    'MARK_READY',
    'PICKUP_ITEM',
    'SERVE_ITEM',
  ];

  if (!actions.includes(operation)) return;

  const id = `DS-${String(
    report.dashboard_steps.length + 1,
  ).padStart(3, '0')}`;

  const record = {
    id,
    operation,
    status: 'CHECKING',
  };

  report.dashboard_steps.push(record);

  try {
    const detail = await orderDetail();

    exactItems(detail, fixture.itemIds);

    const sent = detail.items.filter(
      i => i.status === 'SENT',
    );

    const preparing = detail.items.filter(
      i => i.status === 'PREPARING',
    );

    const ready = detail.items.filter(
      i => i.status === 'READY',
    );

    const done = detail.items.filter(
      i => [
        'READY',
        'PICKED_UP',
        'SERVED',
      ].includes(i.status),
    );

    const activeQueue = ownedQueue(await queue());

    const queuedTickets = activeQueue.filter(
      q => q.status === 'QUEUED',
    );

    const cookingTickets = activeQueue.filter(
      q => q.status === 'IN_PROGRESS',
    );

    check(
      activeQueue.length === sent.length + preparing.length,
      'STEP_ACTIVE_QUEUE_COUNT_MISMATCH',
    );

    check(
      sameIds(
        queuedTickets.map(q => q.order_item_id),
        sent.map(i => i.id),
      ),
      'STEP_QUEUED_ITEM_IDS_MISMATCH',
    );

    check(
      sameIds(
        cookingTickets.map(q => q.order_item_id),
        preparing.map(i => i.id),
      ),
      'STEP_COOKING_ITEM_IDS_MISMATCH',
    );

    check(
      new Set(activeQueue.map(q => q.id)).size ===
        activeQueue.length,
      'STEP_DUPLICATE_TICKET',
    );

    const w = await dashboard('waiter');
    const k = await dashboard('kitchen');

    sameDay(k, baselineDash.kitchen);

    const baseW = baselineDash.waiter.data;
    const baseK = baselineDash.kitchen.data;

    const sentCount = stepCounter(sent);
    const cookingCount = stepCounter(preparing);
    const doneCount = stepCounter(done);

    checkCounter(
      k.data.queued,
      {
        tickets: baseK.queued.tickets + sentCount.tickets,
        quantity: baseK.queued.quantity + sentCount.quantity,
      },
      'STEP_DASH_QUEUED_MISMATCH',
    );

    checkCounter(
      k.data.in_progress,
      {
        tickets: baseK.in_progress.tickets + cookingCount.tickets,
        quantity: baseK.in_progress.quantity + cookingCount.quantity,
      },
      'STEP_DASH_PREPARING_MISMATCH',
    );

    checkCounter(
      k.data.done_today,
      {
        tickets: baseK.done_today.tickets + doneCount.tickets,
        quantity: baseK.done_today.quantity + doneCount.quantity,
      },
      'STEP_DASH_DONE_MISMATCH',
    );

    const readyRows = w.data.ready_list.filter(
      r => r.order_id === fixture.orderId,
    );

    check(
      sameIds(
        readyRows.map(r => r.order_item_id),
        ready.map(i => i.id),
      ),
      'STEP_READY_LIST_IDS_MISMATCH',
    );

    check(
      ready.every(i =>
        readyRows.some(r =>
          r.order_item_id === i.id &&
          r.quantity === i.quantity &&
          r.table_id === fixture.tableId
        )
      ),
      'STEP_READY_LIST_QUANTITY_OR_TABLE_MISMATCH',
    );

    check(
      w.data.ready_items ===
        baseW.ready_items + ready.length,
      'STEP_WAITER_READY_COUNT_MISMATCH',
    );

    const t = await ownedTable();

    check(
      t.ready_items === stepCounter(ready).quantity,
      'STEP_TABLE_READY_QUANTITY_MISMATCH',
    );

    const stationState = await verifyStations(id);

    const roles =
      operation === 'START_COOKING'
        ? ['kitchen']
        : operation === 'MARK_READY'
          ? ['kitchen', 'waiter']
          : ['waiter'];

    for (const role of roles) {
      if (role === 'kitchen') {
        await rtKpi(
          'kitchen',
          '\u0110ang ch\u1edd',
          k.data.queued.tickets,
        );

        await rtKpi(
          'kitchen',
          '\u0110ang n\u1ea5u',
          k.data.in_progress.tickets,
        );

        await rtKpi(
          'kitchen',
          'Xong h\u00f4m nay',
          k.data.done_today.tickets,
        );

      } else {
        await rtKpi(
          'waiter',
          'M\u00f3n ch\u1edd mang ra',
          w.data.ready_items,
        );
      }

      if (role === 'waiter') {
        const readyQuantity = stepCounter(ready).quantity;

        const map = rtMap();

        await expect(map).toHaveCount(1);

        if (readyQuantity > 0) {
          await expect(map).toHaveAttribute(
            'aria-label',
            new RegExp(
              `, ${readyQuantity} m\u00f3n ch\u1edd mang ra`
            ),
            { timeout: 10000 },
          );
        } else {
          await expect(map).not.toHaveAttribute(
            'aria-label',
            /m\u00f3n ch\u1edd mang ra/,
            { timeout: 10000 },
          );
        }
      }

      const page = rtPages[role].page;

      check(
        new URL(page.url()).pathname === '/dashboard',
        'STEP_SCREENSHOT_ROUTE_MISMATCH',
      );

      const filename =
        `LDK14B1C_POS2_RECOVERY_DASH_SIT_${stamp}_${id}_${role}.png`;

      await page.screenshot({
        path: resolve(DIR, filename),
        fullPage: true,
        animations: 'disabled',
      });

      report.dashboard_step_screenshots.push(filename);
    }

    record.status = 'PASS';

    record.observed = {
      sent: sentCount,
      preparing: cookingCount,
      ready: stepCounter(ready),
      done: doneCount,
      waiter_ready_lines: w.data.ready_items,
      table_ready_quantity: t.ready_items,
      item_ids: detail.items.map(i => ({
        id: i.id,
        quantity: i.quantity,
        status: i.status,
      })),
      dashboard_roles_checked: roles,
      stations: stationState,
    };

    console.log(`${id} ${operation}: PASS`);

  } catch {
    record.status = 'FAIL';

    report.dashboard_step_errors.push({
      id,
      operation,
      reason: 'DASHBOARD_STEP_ASSERTION_OR_READ_FAILED',
    });

    console.log(`${id} ${operation}: FAIL`);

    // Do not abandon a live owned order just because
    // a supplementary dashboard assertion failed.
    // Keep the original lifecycle and cleanup guards.
  }

  save();
}

async function write(
  path,
  role,
  body,
  expected,
  label,
  requireOpenSession = true,
) {
  await verifyBuild();

  if (requireOpenSession) {
    await sessionGuard();
  }

  const result = await http(
    'POST',
    path,
    role,
    body,
    expected,
    label,
  );

  await dashboardStep(label);

  return result;
}

async function dashboard(role) {
  const r = await get(
    `/api/v1/dashboard?view=${role}`,
    role,
    `DASHBOARD_${role}`,
  );

  check(
    r.view === role && r[role],
    `DASHBOARD_SCHEMA_${role}`,
  );

  return {
    day: r.day_start,
    generated_at: r.generated_at,
    data: r[role],
  };
}

async function dashboards() {
  return {
    waiter: await dashboard('waiter'),
    kitchen: await dashboard('kitchen'),
    cashier: await dashboard('cashier'),
  };
}

async function queue(query = '') {
  const rows = await get(
    `/api/v1/kitchen/queue${query}`,
    'kitchen',
    'KITCHEN_QUEUE',
  );

  check(Array.isArray(rows), 'INVALID_QUEUE_RESPONSE');

  return rows;
}

function ownedQueue(rows) {
  return rows.filter(
    r => r.order_id === fixture.orderId,
  );
}

function sameDay(d, initial) {
  check(
    d.day === initial.day,
    'REPORTING_DAY_CHANGED',
  );
}

function exactItems(order, ids) {
  check(
    order.items.length === ids.length &&
    ids.every(id => order.items.some(i => i.id === id)),
    'UNEXPECTED_ORDER_ITEM_SET',
  );
}

function persistFixture() {
  report.fixture = {
    table_id: fixture.tableId,
    table_code: fixture.tableCode,
    session_id: fixture.sessionId || null,
    order_id: fixture.orderId || null,
    item_ids: fixture.itemIds || [],
    payment_id: fixture.paymentId || null,
  };

  save();
}

// ============================================================
// 03. PREPARATION AND READ-ONLY GATE
// ============================================================

const RECOVERY_TABLE =
  '57badca1-710d-4fd0-9abe-8dfe8a8e490b';

const RECOVERY_SESSION =
  'a1d0465c-9590-452b-a7ff-3c03e5918240';

const RECOVERY_ORDER =
  '9bccfb6b-7bfe-46d5-99e1-3e41caaab9d3';

const RECOVERY_ITEM =
  'c6a76968-20cf-4441-bc9f-709cbf4b97a8';

const FAILED_EVIDENCE =
  'LDK14B1C_POS2_DASH_SIT_LIFECYCLE_2026-12-10T03-08-03-959Z.json';

let originalFailure = null;

async function recoveryReadiness() {

  await verifyBuild();

  const old = originalFailure;

  const all = await tables();

  check(
    all.length === 3,
    'QA3_TABLE_COUNT_CHANGED',
  );

  const selected = all.find(
    t => t.id === RECOVERY_TABLE,
  );

  check(
    selected &&
    selected.code === 'Q3-1' &&
    selected.status === 'OCCUPIED' &&
    selected.current_session_id === RECOVERY_SESSION &&
    selected.merged_into_table_id === null &&
    sameIdentity(
      selected,
      old.observations.baseline.table,
    ),
    'RECOVERY_TABLE_OWNERSHIP_LOST',
  );

  check(
    all.filter(
      t => t.id !== RECOVERY_TABLE
    ).every(cleanTable),
    'OTHER_QA3_TABLE_NOT_CLEAN',
  );

  const direct = await get(
    `/api/v1/tables/${RECOVERY_TABLE}`,
    'waiter',
    'RECOVERY_DIRECT_TABLE',
  );

  check(
    direct.id === RECOVERY_TABLE &&
    direct.current_session?.id === RECOVERY_SESSION &&
    Array.isArray(direct.orders) &&
    direct.orders.length === 1 &&
    direct.orders[0].id === RECOVERY_ORDER,
    'RECOVERY_DIRECT_OWNERSHIP_MISMATCH',
  );

  baselineTables = all;

  fixture = {
    tableId: RECOVERY_TABLE,
    tableCode: 'Q3-1',
    original: selected,
    sessionId: RECOVERY_SESSION,
    orderId: RECOVERY_ORDER,
    itemIds: [RECOVERY_ITEM],
    paymentId: null,
  };

  persistFixture();

  const order = await orderDetail();

  check(
    order.status === 'NEW' &&
    order.items.length === 1,
    'RECOVERY_ORDER_STATE_CHANGED',
  );

  const item = order.items[0];

  const planned = old.observations.baseline.menu;

  check(
    Array.isArray(planned) &&
    planned.length === 2,
    'RECOVERY_ORIGINAL_MENU_MISSING',
  );

  check(
    item.id === RECOVERY_ITEM &&
    item.menu_item_id === planned[0].id &&
    item.quantity === 2 &&
    item.source === 'POS' &&
    item.status === 'CREATED' &&
    equalMoney(
      item.unit_price,
      planned[0].price,
    ) &&
    item.note === `QA-SIT-001-${old.run_id}-POS`,
    'RECOVERY_EXISTING_POS_ITEM_CHANGED',
  );

  const ledger = await get(
    `${orderPath()}/payments`,
    'cashier',
    'RECOVERY_PAYMENT_BASELINE',
  );

  check(
    ledger.order_id === RECOVERY_ORDER &&
    ledger.payments.length === 0 &&
    money(ledger.summary.paid) === 0,
    'RECOVERY_PAYMENT_ALREADY_EXISTS',
  );

  check(
    (await queue()).length === 0,
    'RECOVERY_ACTIVE_QUEUE_NOT_EMPTY',
  );

  // Read existing QR only. Never reissue a token.

  const qrSession = await get(
    `/api/v1/tables/${RECOVERY_TABLE}/qr-session`,
    'waiter',
    'RECOVERY_EXISTING_QR_SESSION',
  );

  check(
    qrSession.table_id === RECOVERY_TABLE &&
    qrSession.table_session_id === RECOVERY_SESSION &&
    typeof qrSession.token === 'string' &&
    qrSession.token.length > 0,
    'RECOVERY_QR_OWNERSHIP_MISMATCH',
  );

  const expiry = Date.parse(qrSession.expires_at);

  check(
    Number.isFinite(expiry) &&
    expiry > Date.now() + 180000,
    'RECOVERY_QR_EXPIRED_OR_INSUFFICIENT_TTL',
  );

  qrToken = qrSession.token;

  const qr =
    `/api/v1/public/qr/${encodeURIComponent(qrToken)}`;

  const info = await get(
    qr,
    null,
    'RECOVERY_QR_INFO',
  );

  check(
    info.table_code === fixture.tableCode &&
    info.ordering_locked === false &&
    ['DIRECT', 'CONFIRM'].includes(info.send_mode),
    'RECOVERY_QR_NOT_USABLE',
  );

  fixture.qrMode = info.send_mode;

  const publicOrder = await get(
    `${qr}/order`,
    null,
    'RECOVERY_QR_ORDER',
  );

  exactItems(publicOrder, fixture.itemIds);

  check(
    publicOrder.table_code === fixture.tableCode &&
    publicOrder.items[0].quantity === 2 &&
    equalMoney(
      publicOrder.subtotal,
      order.subtotal,
    ),
    'RECOVERY_PUBLIC_ORDER_MISMATCH',
  );

  const publicMenu = await get(
    `${qr}/menu`,
    null,
    'RECOVERY_QR_MENU',
  );

  const menu = await get(
    '/api/v1/menu?available_only=true',
    'waiter',
    'RECOVERY_POS_MENU',
  );

  const categories = await get(
    '/api/v1/menu/categories',
    'waiter',
    'RECOVERY_CATEGORIES',
  );

  const stations = await get(
    '/api/v1/kitchen/stations',
    'kitchen',
    'RECOVERY_STATIONS',
  );

  check(
    [
      publicMenu.items,
      menu,
      categories,
      stations,
    ].every(Array.isArray),
    'RECOVERY_MENU_SCHEMA_MISMATCH',
  );

  const first = menu.find(
    i => i.id === item.menu_item_id,
  );

  check(
    first &&
    first.is_available === true &&
    first.has_modifiers === false &&
    first.station_id === planned[0].station_id &&
    Number(first.prep_minutes) ===
      Number(planned[0].prep_minutes) &&
    equalMoney(first.price, item.unit_price) &&
    stations.some(s =>
      s.id === first.station_id &&
      s.is_active === true
    ),
    'RECOVERY_FIRST_MENU_CHANGED',
  );

  const activeCategories = new Set(
    categories.filter(
      c => c.is_active === true,
    ).map(c => c.id),
  );

  const activeStations = stations.filter(
    s => s.is_active === true,
  );

  const candidates = menu.filter(i =>
    i.id !== first.id &&
    i.is_available === true &&
    i.has_modifiers === false &&
    i.station_id !== first.station_id &&
    Number(i.prep_minutes) > 0 &&
    money(i.price) > 0 &&
    (
      i.category_id == null ||
      activeCategories.has(i.category_id)
    ) &&
    activeStations.some(s =>
      s.id === i.station_id &&
      s.name !== activeStations.find(
        x => x.id === first.station_id,
      )?.name
    ) &&
    publicMenu.items.some(q =>
      q.id === i.id &&
      q.is_available === true &&
      equalMoney(q.price, i.price) &&
      Array.isArray(q.modifier_groups) &&
      q.modifier_groups.length === 0
    )
  ).sort((a, b) =>
    money(a.price) - money(b.price) ||
    a.id.localeCompare(b.id)
  );

  check(
    candidates.length > 0,
    'RECOVERY_NO_VALID_QR_REPLACEMENT',
  );

  menuPair = [first, candidates[0]];

  report.profile = PROFILE;
  report.quantities = QUANTITIES;
  report.billing_source = BILLING_SOURCE;
  report.write_budget = WRITE_BUDGET;

  report.selected_stations = menuPair.map(i => {
    const s = activeStations.find(
      x => x.id === i.station_id,
    );

    return {
      id: s.id,
      name: s.name,
    };
  });

  const currentDash = await dashboards();

  check(
    currentDash.waiter.data.tables_serving === 1 &&
    currentDash.waiter.data.ready_items === 0 &&
    currentDash.waiter.data.billing_tables === 0 &&
    currentDash.kitchen.data.workload.tickets === 0 &&
    currentDash.kitchen.data.workload.quantity === 0 &&
    currentDash.cashier.data.billing_waiting.orders === 0,
    'RECOVERY_DASHBOARD_BASELINE_UNEXPECTED',
  );

  check(
    currentDash.cashier.day ===
      old.observations.baseline.dashboard.cashier.day,
    'RECOVERY_REPORTING_DAY_CHANGED',
  );

  // Preserve the actual recovery baseline.

  report.recovery_live_baseline = {
    tables_serving:
      currentDash.waiter.data.tables_serving,

    ready_items:
      currentDash.waiter.data.ready_items,

    billing_tables:
      currentDash.waiter.data.billing_tables,

    workload:
      currentDash.kitchen.data.workload,

    done_today:
      currentDash.kitchen.data.done_today,

    collected_today:
      currentDash.cashier.data.collected_today,

    cash_expected:
      currentDash.cashier.data.cash_expected,

    day: currentDash.cashier.day,
  };

  // Inherited RT assertions use the pre-open reference.
  // Financial and kitchen baselines remain live.

  baselineDash = structuredClone(currentDash);

  baselineDash.waiter.data.tables_serving -= 1;

  report.recovery_oracle = {
    normalized_preopen_serving:
      baselineDash.waiter.data.tables_serving,

    actual_serving_at_resume:
      currentDash.waiter.data.tables_serving,

    original_open_event_replayed: false,
    original_pos_event_replayed: false,
  };

  report.observations.baseline = {
    table: tableIdentity(selected),

    menu: menuPair.map((i, n) => ({
      id: i.id,
      name: i.name,
      price: i.price,
      prep_minutes: i.prep_minutes,
      station_id: i.station_id,
      category_id: i.category_id,
      quantity: QUANTITIES[n],
    })),

    subtotal_cents: menuPair.reduce(
      (s, i, n) =>
        s + money(i.price) * QUANTITIES[n],
      0,
    ),

    recovered_from_existing_session: true,
  };

  report.recovery_preflight = {
    session_ownership: true,
    order_ownership: true,
    existing_pos_item_preserved: true,
    qr_session_reused: true,
    qr_reissued: false,

    qr_send_mode: fixture.qrMode,
    qr_expiry: qrSession.expires_at,

    eligible_replacement_count:
      candidates.length,

    original_failed_menu_id:
      planned[1].id,

    replacement_menu_id:
      menuPair[1].id,

    replacement_qr_verified: true,
    category_visibility_verified: true,

    existing_payment_count: 0,
    active_queue_count: 0,

    previous_business_writes: 4,
    remaining_write_budget: WRITE_BUDGET,
  };

  save();
}

async function prepare() {

  originalFailure = JSON.parse(
    readFileSync(
      resolve(DIR, FAILED_EVIDENCE),
      'utf8',
    ),
  );

  const old = originalFailure;

  check(
    old.status === 'STOPPED_RECONCILIATION_REQUIRED' &&
    old.qa_sha === QA_SHA &&
    old.build_before === SHA &&
    old.build_after === SHA &&
    old.build_stable === true &&
    old.accepted === false &&
    old.business_write_attempts === 4 &&
    old.operator_attested_approval === true &&
    old.fixture.table_id === RECOVERY_TABLE &&
    old.fixture.session_id === RECOVERY_SESSION &&
    old.fixture.order_id === RECOVERY_ORDER &&
    old.fixture.item_ids.length === 1 &&
    old.fixture.item_ids[0] === RECOVERY_ITEM &&
    !old.fixture.payment_id &&
    old.errors.length === 1 &&
    old.errors[0].reason === 'QR_MENU_ITEM_MISSING' &&
    old.checkpoints['SIT-06'] === 'FAIL',
    'RECOVERY_PREVIOUS_EVIDENCE_INVALID',
  );

  const operations = [
    'OPEN_SESSION',
    'CREATE_POS_ORDER',
    'ADD_POS_ITEM',
    'ISSUE_QR',
  ];

  check(
    old.mutations.length === 4 &&
    old.mutations.every((m, i) =>
      m.operation === operations[i] &&
      m.status === 'HTTP_ACCEPTED'
    ) &&
    new Set(
      old.mutations.map(m => m.idempotency_key)
    ).size === 4,
    'RECOVERY_PREVIOUS_WRITE_JOURNAL_INVALID',
  );

  for (let n = 1; n <= 5; n++) {
    const id = `SIT-${String(n).padStart(2, '0')}`;

    check(
      old.checkpoints[id] === 'PASS',
      'RECOVERY_PREVIOUS_CHECKPOINT_INVALID',
    );
  }

  report.previous_failed_evidence =
    FAILED_EVIDENCE;

  report.previous_run_id = old.run_id;

  report.previous_business_writes = 4;

  report.previous_checkpoints = {
    ...old.checkpoints,
  };

  report.build_before = await verifyBuild();

  const health = await get(
    '/health', null, 'RECOVERY_HEALTH',
  );

  const ready = await get(
    '/ready', null, 'RECOVERY_READY',
  );

  check(
    health.status === 'ok' &&
    ready.status === 'ready' &&
    ready.database === 'connected',
    'RECOVERY_STAGING_NOT_READY',
  );

  for (const role of Object.keys(accounts)) {
    await auth(role);
  }

  await recoveryReadiness();

  apiPass({
    recovery_preflight_verified: true,

    original_checkpoints_not_replayed: [
      'SIT-02',
      'SIT-03',
      'SIT-04',
      'SIT-05',
    ],
  });

  console.log('\n===== POS2 RECOVERY PLAN =====');

  console.log('Table:', fixture.tableCode);
  console.log('Existing session:', fixture.sessionId);
  console.log('Existing order:', fixture.orderId);

  console.table(
    report.observations.baseline.menu,
  );

  console.log(
    'Stations:',
    JSON.stringify(report.selected_stations),
  );

  console.log(
    'QR expiry:',
    report.recovery_preflight.qr_expiry,
  );

  console.log(
    'Replacement candidates:',
    report.recovery_preflight
      .eligible_replacement_count,
  );

  console.log(
    'Subtotal:',
    report.observations.baseline.subtotal_cents / 100,
  );

  console.log('Existing business writes: 4');
  console.log('New business writes before approval: 0');
  console.log('Remaining write budget: 14');
  console.log('QR reissue planned: false');

  report.status = 'PLAN_READY';

  save();
}

async function approve() {
  if (RUN_MODE !== 'EXECUTE') {
    console.log('PLAN mode: business writes disabled');
    return false;
  }

  const rl = createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  try {
    console.log(
      '\nRequired: approved recovery and RFI-LDK-06 scope, ' +
      'approved QA3 business writes, exclusive fixture use.',
    );

    console.log(
      'CASH test records remain in staging financial history.',
    );

    const mode = await rl.question(
      'Type APPLY_LDK14B1C_POS2_RECOVERY or press Enter for PLAN only: ',
    );

    if (mode !== 'APPLY_LDK14B1C_POS2_RECOVERY') return false;

    const reference = (
      await rl.question(
        'Enter actual approval ticket/reference (no secrets): ',
      )
    ).trim();

    check(
      /^[A-Za-z0-9][A-Za-z0-9._/#-]{2,99}$/.test(reference),
      'APPROVAL_REFERENCE_REQUIRED',
    );

    check(
      !/^(reference|referencce|test|demo|none|approved)$/i.test(reference),
      'ACTUAL_APPROVAL_REFERENCE_REQUIRED',
    );

    report.approval_reference = reference;

    // Operator attestation, not independent approval verification.
    report.operator_attested_approval = true;

    report.status = 'EXECUTING';
    save();

    return true;

  } finally {
    rl.close();
  }
}

// ============================================================
// 05. LDK-06B: POS / QR INTEGRATION
// ============================================================

async function phaseB() {

  await sessionGuard();

  const resumeDetail = await orderDetail();

  exactItems(resumeDetail, fixture.itemIds);

  check(
    resumeDetail.status === 'NEW' &&
    resumeDetail.items[0].id === RECOVERY_ITEM &&
    resumeDetail.items[0].quantity === 2 &&
    resumeDetail.items[0].status === 'CREATED',
    'RECOVERY_RESUME_STATE_CHANGED',
  );

  const qr =
    `/api/v1/public/qr/${encodeURIComponent(qrToken)}`;


  gate(6);

  const menu = await get(
    `${qr}/menu`,
    null,
    'QR_MENU',
  );

  check(
    Array.isArray(menu.items),
    'QR_MENU_INVALID_RESPONSE',
  );

  const qrCandidate = menu.items.find(
    i => i.id === menuPair[1].id,
  );

  check(
    qrCandidate,
    'QR_MENU_ITEM_MISSING',
  );

  check(
    qrCandidate.is_available === true,
    'QR_MENU_ITEM_UNAVAILABLE',
  );

  check(
    equalMoney(
      qrCandidate.price,
      menuPair[1].price,
    ),
    'QR_MENU_PRICE_MISMATCH',
  );

  check(
    Array.isArray(qrCandidate.modifier_groups) &&
    qrCandidate.modifier_groups.length === 0,
    'QR_MENU_MODIFIERS_NOT_EMPTY',
  );

  const submitted = await write(
    `${qr}/orders`,
    null,
    {
      items: [{
        menu_item_id: menuPair[1].id,
        quantity: QUANTITIES[1],
        note: `${tag}-QR`,
      }],
    },
    201,
    'SUBMIT_QR_ITEM',
  );

  const qrItem = submitted.items.find(
    i => i.note === `${tag}-QR`,
  );

  check(
    submitted.table_code === fixture.tableCode &&
    qrItem?.id &&
    qrItem.source === 'QR' &&
    qrItem.quantity === QUANTITIES[1] &&
    equalMoney(qrItem.unit_price, menuPair[1].price),
    'QR_ITEM_MISMATCH',
  );

  fixture.itemIds.push(qrItem.id);
  persistFixture();

  check(
    qrItem.status === (
      fixture.qrMode === 'DIRECT' ? 'SENT' : 'CREATED'
    ),
    'QR_SEND_MODE_MISMATCH',
  );

  await pass({
    qr_item_id: qrItem.id,
    send_mode: fixture.qrMode,
    item_status: qrItem.status,
  });

  gate(7);

  const detail = await orderDetail();

  exactItems(detail, fixture.itemIds);

  check(
    detail.items.every(
      i => i.quantity === QUANTITIES[fixture.itemIds.indexOf(i.id)] &&
           i.menu_item_id ===
             menuPair[fixture.itemIds.indexOf(i.id)].id,
    ),
    'POS_QR_ITEM_IDENTITY_MISMATCH',
  );

  const publicOrder = await get(
    `${qr}/order`,
    null,
    'QR_ORDER_VIEW',
  );

  exactItems(publicOrder, fixture.itemIds);

  check(
    money(detail.subtotal) ===
      menuPair.reduce((s, i, n) => s + money(i.price) * QUANTITIES[n], 0) &&
    equalMoney(detail.subtotal, publicOrder.subtotal) &&
    equalMoney(detail.total, publicOrder.total),
    'POS_QR_TOTAL_MISMATCH',
  );

  const expectedNewTickets =
    fixture.qrMode === 'DIRECT' ? 1 : 2;

  const sent = await write(
    `${orderPath()}/send-to-kitchen?expected_version=${detail.current_version}`,
    'waiter',
    undefined,
    200,
    'SEND_TO_KITCHEN',
  );

  check(
    sent.kitchen_queue_entries_created === expectedNewTickets,
    'KITCHEN_TICKET_CREATION_MISMATCH',
  );

  const finalOrder = await orderDetail();

  exactItems(finalOrder, fixture.itemIds);

  check(
    finalOrder.items.every(i => i.status === 'SENT'),
    'ORDER_ITEMS_NOT_SENT',
  );

  await pass({
    item_count: 2,
    subtotal: finalOrder.subtotal,
    total: finalOrder.total,
    new_tickets: expectedNewTickets,
  });
}

// ============================================================
// 06. LDK-06C: KDS LIFECYCLE
// ============================================================

async function phaseC() {
  gate(8);

  const tickets = ownedQueue(await queue());

  check(tickets.length === 2, 'OWNED_TICKET_COUNT');

  const ticketIds = [];

  for (let i = 0; i < 2; i++) {
    const matches = tickets.filter(
      q => q.order_item_id === fixture.itemIds[i],
    );

    check(matches.length === 1, 'DUPLICATE_OR_MISSING_TICKET');

    const q = matches[0];

    check(
      q.status === 'QUEUED' &&
      q.item_status === 'SENT' &&
      q.table_code === fixture.tableCode &&
      q.station_id === menuPair[i].station_id &&
      q.quantity === QUANTITIES[i] &&
      Number(q.prep_minutes) === Number(menuPair[i].prep_minutes),
      'KDS_ROUTING_OR_PREP_MISMATCH',
    );

    ticketIds.push(q.id);
  }

  fixture.ticketIds = ticketIds;
  report.fixture.ticket_ids = ticketIds;

  const kd = await dashboard('kitchen');

  check(
    kd.data.workload.tickets ===
      baselineDash.kitchen.data.workload.tickets + 2,
    'KITCHEN_WORKLOAD_DELTA_MISMATCH',
  );

  try {
    await verifyStations('INITIAL_QUEUED');
  } catch (e) {
    report.station_checks.push({
      label: 'INITIAL_QUEUED',
      status: 'FAIL',
      reason: 'STATION_API_OR_UI_ASSERTION_FAILED',
    });

    save();
  }

  await pass({ ticket_ids: ticketIds });

  gate(9);

  const eta = tickets.map(q => {
    const suggested = Date.parse(q.suggested_start_at);
    const finish = Date.parse(q.eta_at);

    check(
      Number.isFinite(suggested) &&
      Number.isFinite(finish) &&
      finish >= suggested + Number(q.prep_minutes) * 60000,
      'QUEUED_ETA_LOWER_BOUND_MISMATCH',
    );

    return {
      ticket_id: q.id,
      item_id: q.order_item_id,
      suggested_start_at: q.suggested_start_at,
      eta_at: q.eta_at,
      prep_minutes: q.prep_minutes,
    };
  });

  await pass({
    queued_eta_lower_bound_verified: true,
    exact_priority_policy_verified: false,
    tickets: eta,
  });

  gate(10);

  // Longer preparation time first.
  const indexes = [0, 1].sort(
    (a, b) =>
      Number(menuPair[b].prep_minutes) -
      Number(menuPair[a].prep_minutes),
  );

  for (const i of indexes) {
    const id = fixture.itemIds[i];

    const o = await orderDetail();
    exactItems(o, fixture.itemIds);

    check(
      o.items.find(x => x.id === id)?.status === 'SENT',
      'START_COOKING_STATE_MISMATCH',
    );

    await write(
      `${orderPath()}/items/${id}/start-cooking`,
      'kitchen',
      undefined,
      200,
      'START_COOKING',
    );

    const q = ownedQueue(await queue()).find(
      x => x.order_item_id === id,
    );

    check(
      q &&
      q.id === fixture.ticketIds[i] &&
      q.status === 'IN_PROGRESS' &&
      q.item_status === 'PREPARING' &&
      Number.isFinite(Date.parse(q.started_at)) &&
      Date.parse(q.eta_at) ===
        Date.parse(q.started_at) +
        Number(q.prep_minutes) * 60000,
      'COOKING_ETA_MISMATCH',
    );
  }

  await pass({ cooking_items: 2 });

  gate(11);

  for (const id of fixture.itemIds) {
    await write(
      `${orderPath()}/items/${id}/mark-ready`,
      'kitchen',
      undefined,
      200,
      'MARK_READY',
    );
  }

  const readyQueue = ownedQueue(
    await queue('?item_status=READY'),
  );

  check(
    readyQueue.length === 2 &&
    readyQueue.every(
      q => q.status === 'DONE' &&
           q.item_status === 'READY' &&
           q.eta_at === null &&
           Number.isFinite(Date.parse(q.done_at)),
    ),
    'READY_QUEUE_MISMATCH',
  );

  const wd = await dashboard('waiter');

  const readyRows = wd.data.ready_list.filter(
    r => r.order_id === fixture.orderId,
  );

  check(
    readyRows.length === 2 &&
    fixture.itemIds.every(
      id => readyRows.some(r => r.order_item_id === id),
    ) &&
    wd.data.ready_items ===
      baselineDash.waiter.data.ready_items + 2,
    'WAITER_READY_DASHBOARD_MISMATCH',
  );

  check(
    (await ownedTable()).ready_items === TOTAL_QUANTITY,
    'TABLE_READY_COUNT_MISMATCH',
  );

  await pass({ ready_items: 2 });

  gate(12);

  for (const id of fixture.itemIds) {
    const picked = await write(
      `${orderPath()}/items/${id}/pickup`,
      'waiter',
      undefined,
      200,
      'PICKUP_ITEM',
    );

    check(
      picked.items.find(i => i.id === id)?.status === 'PICKED_UP',
      'PICKUP_STATUS_MISMATCH',
    );

    await write(
      `${orderPath()}/items/${id}/served`,
      'waiter',
      undefined,
      200,
      'SERVE_ITEM',
    );
  }

  const served = await orderDetail();

  exactItems(served, fixture.itemIds);

  check(
    served.status === 'SERVED' &&
    served.items.every(i => i.status === 'SERVED'),
    'ORDER_NOT_SERVED',
  );

  const waiter = await dashboard('waiter');

  check(
    !waiter.data.ready_list.some(
      r => r.order_id === fixture.orderId,
    ) &&
    waiter.data.ready_items === baselineDash.waiter.data.ready_items,
    'STALE_READY_DASHBOARD',
  );

  const kitchen = await dashboard('kitchen');

  sameDay(kitchen, baselineDash.kitchen);

  check(
    kitchen.data.done_today.tickets ===
      baselineDash.kitchen.data.done_today.tickets + 2 &&
    kitchen.data.workload.tickets ===
      baselineDash.kitchen.data.workload.tickets,
    'KITCHEN_FINAL_COUNTER_MISMATCH',
  );

  await pass({ served_items: 2 });
}

// ============================================================
// 07. LDK-06D: BILLING / PAYMENT / CLEANUP
// ============================================================

async function phaseD() {
  gate(13);

  const billingPath = BILLING_SOURCE === 'QR'
    ? `/api/v1/public/qr/${encodeURIComponent(qrToken)}/request-bill`
    : `${orderPath()}/request-billing`;

  const billingRole = BILLING_SOURCE === 'QR'
    ? null
    : 'waiter';

  const initial = await orderDetail();

  exactItems(initial, fixture.itemIds);

  check(
    initial.status === 'SERVED',
    'BILLING_PRECONDITION_NOT_SERVED',
  );

  const beforeRequest = await get(
    `${orderPath()}/payments`,
    'cashier',
    'BEFORE_BILLING_PAYMENT_LEDGER',
  );

  check(
    beforeRequest.payments.length === 0,
    'PAYMENT_EXISTS_BEFORE_BILLING',
  );

  const bill = await write(
    billingPath,
    billingRole,
    undefined,
    200,
    'REQUEST_BILLING',
  );

  if (BILLING_SOURCE === 'QR') {
    exactItems(bill, fixture.itemIds);

    check(
      bill.table_code === fixture.tableCode,
      'QR_BILLING_TABLE_MISMATCH',
    );
  } else {
    check(
      bill.status === 'BILLING',
      'BILLING_STATUS',
    );
  }

  report.billing_checks.source = BILLING_SOURCE;
  report.billing_checks.initial_request_accepted = true;

  const o = await orderDetail();
  exactItems(o, fixture.itemIds);

  const t = await sessionGuard();

  check(
    t.status === 'BILLING' &&
    o.status === 'BILLING' &&
    o.pricing_rates.locked === true &&
    money(o.total) > 0 &&
    equalMoney(o.amount_due, o.total),
    'BILLING_STATE_OR_TOTAL_MISMATCH',
  );

  const cashier = await dashboard('cashier');

  const entry = cashier.data.billing_queue.find(
    r => r.order_id === fixture.orderId,
  );

  check(
    entry &&
    entry.table_id === fixture.tableId &&
    equalMoney(entry.total, o.total) &&
    equalMoney(entry.remaining, o.amount_due),
    'CASHIER_BILLING_QUEUE_MISMATCH',
  );

  const waiter = await dashboard('waiter');

  check(
    waiter.data.billing_list.some(
      r => r.table_id === fixture.tableId,
    ),
    'WAITER_BILLING_TABLE_MISSING',
  );

  const qr = `/api/v1/public/qr/${encodeURIComponent(qrToken)}`;

  const info = await get(qr, null, 'QR_BILLING_INFO');

  check(info.ordering_locked === true, 'QR_NOT_LOCKED');

  const beforePay = await get(
    `${orderPath()}/payments`,
    'cashier',
    'PAYMENT_BASELINE',
  );

  check(
    beforePay.order_id === fixture.orderId &&
    beforePay.payments.length === 0 &&
    money(beforePay.summary.paid) === 0 &&
    equalMoney(beforePay.summary.remaining, o.total),
    'EXISTING_PAYMENT_OR_BALANCE_MISMATCH',
  );

  check(
    waiter.data.billing_list.filter(
      r => r.table_id === fixture.tableId
    ).length === 1 &&
    cashier.data.billing_queue.filter(
      r => r.order_id === fixture.orderId
    ).length === 1,
    'DUPLICATE_BILLING_ROW',
  );

  check(
    waiter.data.billing_tables ===
      baselineDash.waiter.data.billing_tables + 1 &&
    cashier.data.billing_waiting.orders ===
      baselineDash.cashier.data.billing_waiting.orders + 1,
    'BILLING_COUNTER_DELTA_MISMATCH',
  );

  check(
    equalMoney(
      cashier.data.collected_today,
      baselineDash.cashier.data.collected_today,
    ) &&
    equalMoney(
      cashier.data.cash_expected,
      baselineDash.cashier.data.cash_expected,
    ),
    'BILLING_CREATED_UNEXPECTED_REVENUE',
  );

  report.billing_checks.unique_billing_row = true;
  report.billing_checks.no_automatic_payment = true;
  report.billing_checks.qr_ordering_locked = true;

  if (BILLING_SOURCE === 'QR') {

    check(
      equalMoney(bill.total, o.total),
      'QR_BILLING_TOTAL_MISMATCH',
    );

    // Explicit repeat request with a fresh idempotency key.
    // This is not a transport retry.
    const repeated = await write(
      billingPath,
      null,
      undefined,
      200,
      'QR_REPEAT_BILLING_REQUEST',
    );

    exactItems(repeated, fixture.itemIds);

    check(
      repeated.table_code === fixture.tableCode &&
      equalMoney(repeated.total, o.total),
      'QR_REPEAT_RESPONSE_MISMATCH',
    );

    const after = await orderDetail();

    const w2 = await dashboard('waiter');
    const c2 = await dashboard('cashier');

    const ledger2 = await get(
      `${orderPath()}/payments`,
      'cashier',
      'QR_REPEAT_PAYMENT_LEDGER',
    );

    exactItems(after, fixture.itemIds);

    check(
      after.id === o.id &&
      after.table_session_id === fixture.sessionId &&
      after.status === 'BILLING' &&
      equalMoney(after.total, o.total) &&
      equalMoney(after.amount_due, o.amount_due),
      'QR_REPEAT_CHANGED_ORDER',
    );

    check(
      w2.data.billing_tables === waiter.data.billing_tables &&
      c2.data.billing_waiting.orders ===
        cashier.data.billing_waiting.orders &&
      w2.data.billing_list.filter(
        r => r.table_id === fixture.tableId
      ).length === 1 &&
      c2.data.billing_queue.filter(
        r => r.order_id === fixture.orderId
      ).length === 1,
      'QR_REPEAT_DUPLICATED_COUNTER',
    );

    check(
      ledger2.payments.length === 0 &&
      money(ledger2.summary.paid) === 0 &&
      equalMoney(ledger2.summary.remaining, o.total) &&
      equalMoney(
        c2.data.collected_today,
        cashier.data.collected_today,
      ) &&
      equalMoney(
        c2.data.cash_expected,
        cashier.data.cash_expected,
      ),
      'QR_REPEAT_CREATED_PAYMENT_OR_REVENUE',
    );

    report.billing_checks.repeat_request_verified = true;
  }

  report.billing_checks.accepted = true;

  await pass({
    subtotal: o.subtotal,
    tax_total: o.tax_total,
    service_charge: o.service_charge,
    total: o.total,
    billing_source: BILLING_SOURCE,
    repeat_request_verified:
      report.billing_checks.repeat_request_verified,
  });

  gate(14);

  // Verify reporting day before recording a payment.
  sameDay(cashier, baselineDash.cashier);

  const payment = await write(
    `${orderPath()}/payments`,
    'cashier',
    {
      method: 'CASH',
      amount: o.amount_due,
      cash_received: o.amount_due,
      expected_total: o.total,
      note: tag,
    },
    201,
    'QA_CASH_PAYMENT',
  );

  check(payment.payment?.id, 'PAYMENT_ID_MISSING');

  fixture.paymentId = payment.payment.id;
  persistFixture();

  check(
    payment.order_status === 'PAID' &&
    payment.payment.order_id === fixture.orderId &&
    payment.payment.method === 'CASH' &&
    payment.payment.status === 'SUCCEEDED' &&
    equalMoney(payment.payment.amount, o.total) &&
    money(payment.summary.remaining) === 0,
    'PAYMENT_RESPONSE_MISMATCH',
  );

  const ledger = await get(
    `${orderPath()}/payments`,
    'cashier',
    'PAYMENT_RECONCILIATION',
  );

  check(
    ledger.payments.length === 1 &&
    ledger.payments[0].id === fixture.paymentId &&
    equalMoney(ledger.summary.paid, o.total) &&
    money(ledger.summary.remaining) === 0,
    'PAYMENT_LEDGER_MISMATCH',
  );

  const paidOrder = await orderDetail();

  check(
    paidOrder.status === 'PAID' &&
    money(paidOrder.amount_due) === 0,
    'ORDER_NOT_PAID',
  );

  const afterPay = await dashboard('cashier');

  sameDay(afterPay, baselineDash.cashier);

  check(
    !afterPay.data.billing_queue.some(
      r => r.order_id === fixture.orderId,
    ) &&
    money(afterPay.data.collected_today) -
      money(baselineDash.cashier.data.collected_today) ===
        money(o.total) &&
    money(afterPay.data.cash_expected) -
      money(baselineDash.cashier.data.cash_expected) ===
        money(o.total),
    'CASHIER_REVENUE_DELTA_MISMATCH',
  );

  await pass({
    payment_id: fixture.paymentId,
    method: 'CASH',
    paid: ledger.summary.paid,
    remaining: ledger.summary.remaining,
  });

  gate(15);

  const beforeClose = await orderDetail();

  check(
    beforeClose.status === 'PAID' &&
    money(beforeClose.amount_due) === 0,
    'UNPAID_ORDER_CLOSE_BLOCKED',
  );

  const cleaning = await ownedTable();

  check(
    cleaning.status === 'CLEANING' &&
    cleaning.current_session_id === null,
    'PAID_TABLE_NOT_CLEANING',
  );

  const closed = await write(
    `${orderPath()}/close`,
    'cashier',
    undefined,
    200,
    'CLOSE_PAID_ORDER',
    false,
  );

  check(
    closed.status === 'CLOSED' &&
    (await orderDetail()).status === 'CLOSED',
    'ORDER_NOT_CLOSED',
  );

  const afterClose = await dashboard('cashier');

  sameDay(afterClose, afterPay);

  check(
    equalMoney(
      afterClose.data.collected_today,
      afterPay.data.collected_today,
    ) &&
    equalMoney(
      afterClose.data.cash_expected,
      afterPay.data.cash_expected,
    ),
    'REVENUE_CHANGED_AFTER_CLOSE',
  );

  await pass({ order_status: 'CLOSED' });

  gate(16);

  const beforeClean = await ownedTable();

  check(
    beforeClean.status === 'CLEANING' &&
    beforeClean.current_session_id === null &&
    (await orderDetail()).status === 'CLOSED',
    'TABLE_NOT_SAFE_TO_CLEAN',
  );

  await write(
    `/api/v1/tables/${fixture.tableId}/mark-clean`,
    'waiter',
    undefined,
    200,
    'MARK_OWNED_TABLE_CLEAN',
    false,
  );

  const finalTable = await ownedTable();

  check(
    cleanTable(finalTable),
    'TABLE_NOT_RESTORED',
  );

  const allTables = await tables();

  check(
    allTables.length === baselineTables.length &&
    allTables.every(t => {
      const old = baselineTables.find(x => x.id === t.id);

      return old && cleanTable(t) && sameIdentity(t, old);
    }),
    'FINAL_QA3_TABLE_BASELINE_MISMATCH',
  );

  check(
    ownedQueue(await queue()).length === 0,
    'OWNED_ACTIVE_KDS_TICKETS_REMAIN',
  );

  const finalLedger = await get(
    `${orderPath()}/payments`,
    'cashier',
    'FINAL_PAYMENT_LEDGER',
  );

  check(
    finalLedger.order_status === 'CLOSED' &&
    finalLedger.payments.length === 1 &&
    finalLedger.payments[0].id === fixture.paymentId &&
    money(finalLedger.summary.remaining) === 0,
    'FINAL_LEDGER_MISMATCH',
  );

  const finalWaiter = await dashboard('waiter');

  check(
    !finalWaiter.data.cleaning_list.some(
      t => t.table_id === fixture.tableId,
    ),
    'STALE_CLEANING_DASHBOARD',
  );

  report.cleanup_verified = true;

  await pass({
    final_table_status: finalTable.status,
    final_order_status: 'CLOSED',
    active_owned_tickets: 0,
    layout_identity_preserved: true,
    financial_history_retained: true,
  });
}

// ============================================================
// 08. EXECUTION AND EVIDENCE
// ============================================================


const { createRequire } = await import('node:module');

const require = createRequire(
  resolve('qa/automation/Testing_POS/package.json'),
);

const { chromium, expect } =
  require('@playwright/test');

const rtAuth = {};
const rtPages = {};
const rt = {
  checks: {},
  observations: {},
  screenshots: [],
  errors: [],
  browser_write_attempts: 0,
  external_requests_blocked: 0,
  cleanup: false,
  accepted: false,
};

report.realtime = rt;

report.integration_scope = {
  target_cases: [
    'QA-DASH-001',
    'QA-DASH-002',
    'QA-DASH-007',
    'QA-SIT-001',
  ],
  partial_cases: ['QA-DASH-006'],
  api_driven_business_lifecycle: true,
  real_dashboard_browser: true,
  original_quantity_preserved: false,
  full_ui_business_lifecycle: false,
  uat_signoff: false,
};

report.station_checks = [];
report.station_accepted = false;

report.billing_checks = {
  source: BILLING_SOURCE,
  initial_request_accepted: false,
  unique_billing_row: false,
  no_automatic_payment: false,
  qr_ordering_locked: false,
  repeat_request_verified: false,
  accepted: false,
};

report.dashboard_steps = [];
report.dashboard_step_screenshots = [];
report.dashboard_step_errors = [];
report.dashboard_step_accepted = false;
report.full_case_kpi_increment = 0;

report.recovery_scope = {
  resumed_existing_session: true,
  original_failed_run_preserved: true,

  previous_business_writes: 4,
  new_write_budget: 14,

  prior_api_checkpoints_not_replayed: [
    'SIT-02',
    'SIT-03',
    'SIT-04',
    'SIT-05',
  ],

  prior_realtime_checkpoint_not_replayed:
    'RT-002',

  full_continuous_lifecycle_verified: false,
  full_ui_lifecycle_verified: false,
  uat_signoff: false,
};

for (let i = 1; i <= 10; i++) {
  rt.checks[`RT-${String(i).padStart(3, '0')}`] =
    'BLOCKED';
}

let rtBrowser = null;

const rtLabels = {
  waiter: 'Ph\u1ee5c v\u1ee5',
  kitchen: 'B\u1ebfp',
  cashier: 'Thu ng\u00e2n',
};

const sleep = ms =>
  new Promise(resolve => setTimeout(resolve, ms));

async function rtWait(fn, reason, timeout = 8000) {
  const deadline = Date.now() + timeout;

  while (Date.now() < deadline) {
    const value = await fn();

    if (value) return value;

    await sleep(100);
  }

  throw new Error(reason);
}

async function rtShot(id, role) {
  const page = rtPages[role].page;

  check(
    new URL(page.url()).pathname === '/dashboard',
    'UNEXPECTED_SCREENSHOT_PATH',
  );

  const name =
    `LDK14B1C_POS2_RECOVERY_DASH_SIT_${stamp}_${id}_${role}.png`;

  await page.screenshot({
    path: resolve(DIR, name),
    fullPage: true,
    animations: 'disabled',
  });

  rt.screenshots.push(name);
}

async function rtCheck(id, roles, fn) {
  try {
    const details = await fn();

    for (const role of roles) {
      await rtShot(id, role);
    }

    rt.checks[id] = 'PASS';
    rt.observations[id] = details;

    console.log(`${id}: PASS`);

  } catch (error) {
    rt.checks[id] = 'FAIL';

    rt.errors.push({
      id,
      reason: String(error.message)
        .replace(/\x1b\[[0-9;]*m/g, '')
        .replace(/https?:\/\/\S+/g, '[URL_REDACTED]')
        .slice(0, 500),
    });

    console.log(`${id}: FAIL`);

    // Observer failures must not interrupt
    // the owned API fixture lifecycle.
  }

  save();
}

async function rtKpi(role, label, value) {
  const page = rtPages[role].page;

  const card = page.locator('.nova-dash-kpis .nova-stat-card')
    .filter({
      has: page.getByText(label, { exact: true }),
    });

  await expect(card).toBeVisible({
    timeout: 5000,
  });

  await expect(card.locator('strong')).toHaveText(
    String(value),
    { timeout: 5000 },
  );
}

function rtMap() {
  return rtPages.waiter.page.locator(
    `a.nova-dash-table[aria-label^="B\u00e0n ${fixture.tableCode},"]`,
  );
}

function rtOwned(e) {
  return (
    e.data.table_id === fixture.tableId ||
    (
      fixture.orderId &&
      e.data.order_id === fixture.orderId
    )
  );
}

async function rtEvent(role, predicate, reason) {
  return rtWait(
    () => rtPages[role].events
      .filter(e => rtOwned(e) && predicate(e))
      .at(-1),
    reason,
  );
}

async function rtItemEvents(role, predicate) {
  return rtWait(() => {
    const events = rtPages[role].events.filter(
      e => rtOwned(e) && predicate(e),
    );

    const ids = new Set(
      events.map(e => e.data.item_id),
    );

    return fixture.itemIds.every(id => ids.has(id))
      ? events.at(-1)
      : null;
  }, 'TWO_OWNED_ITEM_EVENTS_NOT_RECEIVED');
}

async function rtFresh(role, since, predicate) {
  return rtWait(
    () => rtPages[role].responses.find(r =>
      r.started >= since &&
      predicate(r.body),
    ),
    `REST_REFRESH_NOT_VERIFIED_${role}`,
  );
}

function rtEventSummary(e) {
  return {
    type: e.type,
    channel: e.channel,
    reason: e.data.reason || null,
    status: e.data.status || null,
    received_at: new Date(e.received).toISOString(),
  };
}

async function rtOpenPage(role) {
  const auth = rtAuth[role];

  check(
    auth?.accessToken &&
    auth.staff &&
    Number.isFinite(auth.expiresAt),
    'BROWSER_AUTH_SCHEMA_MISMATCH',
  );

  const context = await rtBrowser.newContext({
    viewport: { width: 1366, height: 768 },
    timezoneId: 'Asia/Ho_Chi_Minh',
    serviceWorkers: 'block',
  });

  await context.addInitScript(
    ({ origin, auth }) => {
      if (location.origin !== origin) return;

      localStorage.setItem(
        'pos_auth',
        JSON.stringify(auth),
      );

      localStorage.setItem(
        'nova-ready-sound',
        'off',
      );

      // Instrument native sockets without mocking messages.
      const Native = window.WebSocket;

      window.__qaRTSockets = [];

      window.WebSocket = class extends Native {
        constructor(...args) {
          super(...args);

          window.__qaRTSockets.push(this);

          this.addEventListener('open', () => {
            this.qaOpenAt = Date.now();
          });
        }
      };
    },
    { origin: BASE, auth },
  );

  await context.route('**/*', route => {
    const req = route.request();
    const u = new URL(req.url());

    if (['data:', 'blob:'].includes(u.protocol)) {
      return route.continue();
    }

    if (u.origin !== BASE) {
      rt.external_requests_blocked++;
      return route.abort();
    }

    if (!['GET', 'HEAD'].includes(req.method())) {
      rt.browser_write_attempts++;
      return route.abort();
    }

    return route.continue();
  });

  const page = await context.newPage();

  const state = {
    page,
    context,
    events: [],
    responses: [],
    sockets: 0,
    pongs: 0,
  };

  rtPages[role] = state;

  const starts = new WeakMap();

  page.on('request', req => {
    starts.set(req, Date.now());
  });

  page.on('response', async res => {
    try {
      const u = new URL(res.url());

      if (
        u.origin !== BASE ||
        u.pathname !== '/api/v1/dashboard' ||
        u.searchParams.get('view') !== role ||
        res.request().method() !== 'GET' ||
        res.status() !== 200
      ) return;

      const body = await res.json();

      if (body.view !== role || !body[role]) return;

      state.responses.push({
        started: starts.get(res.request()) || 0,
        body: body[role],
      });

    } catch {
      // Ignore interrupted reads.
    }
  });

  page.on('websocket', ws => {
    const u = new URL(ws.url());

    const expectedChannel =
      role === 'kitchen' ? 'kitchen' : 'tables';

    if (
      u.hostname !== new URL(BASE).hostname ||
      u.pathname !== '/api/v1/ws' ||
      u.searchParams.get('channel') !== expectedChannel
    ) return;

    // Never persist WebSocket URLs or JWT query strings.
    state.sockets++;

    ws.on('framereceived', ({ payload }) => {
      try {
        const msg = JSON.parse(String(payload));

        if (msg.type === 'pong') {
          state.pongs++;
          return;
        }

        if (
          typeof msg.type !== 'string' ||
          msg.channel !== expectedChannel
        ) return;

        const d = msg.data || {};

        state.events.push({
          type: msg.type,
          channel: msg.channel,
          received: Date.now(),
          data: {
            order_id: d.order_id,
            table_id: d.table_id,
            item_id: d.item_id,
            reason: d.reason,
            status: d.status,
          },
        });

      } catch {
        // Ignore non-JSON frames.
      }
    });
  });

  await page.goto(`${BASE}/dashboard`, {
    waitUntil: 'domcontentloaded',
  });

  await expect(
    page.getByRole('heading', {
      name: rtLabels[role],
      exact: true,
    }),
  ).toBeVisible({
    timeout: 15000,
  });

  await expect(
    page.locator('.nova-dash-kpis'),
  ).toBeVisible({
    timeout: 15000,
  });

  await rtWait(
    () => state.responses.length > 0,
    'INITIAL_DASHBOARD_RESPONSE_MISSING',
    15000,
  );

  await rtWait(
    () => page.evaluate(() =>
      window.__qaRTSockets?.some(
        s => s.readyState === 1,
      ),
    ),
    'WEBSOCKET_NOT_OPEN',
    15000,
  );

  const previousPongs = state.pongs;

  await page.evaluate(() => {
    const socket = window.__qaRTSockets.find(
      s => s.readyState === 1,
    );

    socket.send('ping');
  });

  await rtWait(
    () => state.pongs > previousPongs,
    'PONG_NOT_RECEIVED',
  );
}

async function rtStart() {
  await rtCheck(
    'RT-001',
    ['waiter', 'kitchen', 'cashier'],
    async () => {
      rtBrowser = await chromium.launch({
        headless: true,
        args: [
          '--disable-background-timer-throttling',
          '--disable-renderer-backgrounding',
          '--disable-backgrounding-occluded-windows',
        ],
      });

      for (const role of [
        'waiter',
        'kitchen',
        'cashier',
      ]) {
        await rtOpenPage(role);
      }

      for (const role of Object.keys(rtPages)) {
        check(
          await rtPages[role].page.evaluate(
            () => document.visibilityState === 'visible',
          ),
          `OBSERVER_NOT_VISIBLE_${role}`,
        );
      }

      await expect(rtMap()).toBeVisible({
        timeout: 10000,
      });

      await expect(rtMap()).toHaveAttribute(
        'href',
        `/tables/${RECOVERY_TABLE}`,
      );

      await expect(rtMap()).not.toHaveAttribute(
        'aria-label',
        /Tr\u1ed1ng/,
      );

      await rtFresh(
        'waiter',
        0,
        d => d.tables_serving ===
          baselineDash.waiter.data.tables_serving + 1,
      );

      await rtKpi(
        'waiter',
        'B\u00e0n c\u00f3 kh\u00e1ch',
        baselineDash.waiter.data.tables_serving + 1,
      );

      check(
        rt.browser_write_attempts === 0,
        'UNEXPECTED_BROWSER_WRITE',
      );

      return {
        connected_roles: 3,
        pong_verified: true,
        initial_layout_visible: true,
        mocked_websocket: false,
      };
    },
  );

  // Fail before opening a table if observer setup fails.
  check(
    rt.checks['RT-001'] === 'PASS',
    'REALTIME_PREFLIGHT_FAILED',
  );
}

// ============================================================
// REALTIME CHECKPOINTS AFTER API ASSERTIONS
// ============================================================

async function rtObserve(gateId) {
  if (!rtBrowser) return;

  const w = baselineDash.waiter.data;
  const k = baselineDash.kitchen.data;
  const c = baselineDash.cashier.data;

  if (gateId === 'SIT-02') {
    await rtCheck('RT-002', ['waiter'], async () => {
      const e = await rtEvent(
        'waiter',
        e => e.type === 'TABLE_SESSION_OPENED',
        'TABLE_OPEN_EVENT_MISSING',
      );

      await rtFresh(
        'waiter',
        e.received,
        d => d.tables_serving === w.tables_serving + 1,
      );

      await rtKpi(
        'waiter',
        'B\u00e0n c\u00f3 kh\u00e1ch',
        w.tables_serving + 1,
      );

      await expect(rtMap()).toHaveAttribute(
        'aria-label',
        /\u0110\u00e3 m\u1edf, ch\u01b0a g\u1ecdi m\u00f3n/,
        { timeout: 5000 },
      );

      return rtEventSummary(e);
    });
  }

  if (gateId === 'SIT-07') {
    await rtCheck('RT-003', ['waiter'], async () => {

      const qr = await rtEvent(
        'waiter',
        e => e.type === 'ORDER_UPDATED' &&
          [
            'QR_ITEMS_SENT_TO_KITCHEN',
            'QR_ITEMS_SUBMITTED',
          ].includes(e.data.reason),
        'RECOVERY_QR_ORDER_EVENT_MISSING',
      );

      check(
        qr.data.order_id === RECOVERY_ORDER,
        'RECOVERY_QR_EVENT_ORDER_MISMATCH',
      );

      await rtFresh(
        'waiter',
        qr.received,
        d => d.tables_serving === w.tables_serving + 1,
      );

      return {
        qr: rtEventSummary(qr),
        same_existing_order: true,
        original_pos_event_replayed: false,
        recovery_only: true,
        pos_qr_ui_exercised: false,
      };
    });
  }


  if (gateId === 'SIT-08') {
    await rtCheck('RT-004', ['kitchen'], async () => {
      const e = await rtEvent(
        'kitchen',
        e => e.type === 'KITCHEN_QUEUE_UPDATED',
        'KITCHEN_QUEUE_EVENT_MISSING',
      );

      await rtFresh(
        'kitchen',
        e.received,
        d => d.queued.tickets === k.queued.tickets + 2,
      );

      await rtKpi(
        'kitchen',
        '\u0110ang ch\u1edd',
        k.queued.tickets + 2,
      );

      return rtEventSummary(e);
    });
  }

  if (gateId === 'SIT-10') {
    await rtCheck('RT-005', ['kitchen'], async () => {
      const e = await rtItemEvents(
        'kitchen',
        e => e.type === 'ORDER_ITEM_STATUS_CHANGED' &&
             e.data.status === 'PREPARING',
      );

      await rtFresh(
        'kitchen',
        e.received,
        d => d.in_progress.tickets ===
          k.in_progress.tickets + 2,
      );

      await rtKpi(
        'kitchen',
        '\u0110ang n\u1ea5u',
        k.in_progress.tickets + 2,
      );

      check(
        report.checkpoints['SIT-09'] === 'PASS' &&
        report.checkpoints['SIT-10'] === 'PASS',
        'ETA_API_NOT_VERIFIED',
      );

      return {
        ...rtEventSummary(e),
        eta_api_verified: true,
        eta_ui_timer_verified: false,
      };
    });
  }

  if (gateId === 'SIT-11') {
    await rtCheck('RT-006', ['waiter'], async () => {
      const e = await rtItemEvents(
        'waiter',
        e => e.type === 'ORDER_UPDATED' &&
             e.data.reason === 'ITEM_READY',
      );

      await rtFresh(
        'waiter',
        e.received,
        d => d.ready_items === w.ready_items + 2 &&
          fixture.itemIds.every(id =>
            d.ready_list.some(
              r => r.order_item_id === id,
            ),
          ),
      );

      await rtKpi(
        'waiter',
        'M\u00f3n ch\u1edd mang ra',
        w.ready_items + 2,
      );

      return rtEventSummary(e);
    });
  }

  if (gateId === 'SIT-13') {
    await rtCheck('RT-007', ['cashier'], async () => {
      const e = await rtEvent(
        'cashier',
        e => e.type === 'ORDER_UPDATED' &&
             e.data.reason === 'BILLING_REQUESTED',
        'BILLING_EVENT_MISSING',
      );

      await rtFresh(
        'cashier',
        e.received,
        d => d.billing_queue.some(
          x => x.order_id === fixture.orderId,
        ) &&
        d.billing_waiting.orders ===
          c.billing_waiting.orders + 1,
      );

      await rtKpi(
        'cashier',
        'Ch\u1edd thanh to\u00e1n',
        `${c.billing_waiting.orders + 1} \u0111\u01a1n`,
      );

      return rtEventSummary(e);
    });
  }

  if (gateId === 'SIT-14') {
    await rtCheck('RT-008', ['cashier'], async () => {
      const e = await rtEvent(
        'cashier',
        e => e.type === 'ORDER_UPDATED' &&
             e.data.reason === 'ORDER_PAID',
        'PAYMENT_EVENT_MISSING',
      );

      const paid = money(
        report.observations['SIT-14'].paid,
      );

      const expectedCollected =
        money(c.collected_today) + paid;

      const expectedCash =
        money(c.cash_expected) + paid;

      await rtFresh(
        'cashier',
        e.received,
        d => money(d.collected_today) ===
               expectedCollected &&
             money(d.cash_expected) === expectedCash &&
             !d.billing_queue.some(
               x => x.order_id === fixture.orderId,
             ),
      );

      const format = cents =>
        new Intl.NumberFormat('vi-VN', {
          style: 'currency',
          currency: 'VND',
          maximumFractionDigits: 0,
        }).format(cents / 100);

      await rtKpi(
        'cashier',
        '\u0110\u00e3 thu h\u00f4m nay',
        format(expectedCollected),
      );

      await rtKpi(
        'cashier',
        'Ti\u1ec1n m\u1eb7t trong k\u00e9t (d\u1ef1 ki\u1ebfn)',
        format(expectedCash),
      );

      return {
        ...rtEventSummary(e),
        paid_cents: paid,
        collected_verified: true,
        cash_expected_verified: true,
      };
    });
  }

  if (gateId === 'SIT-16') {
    await rtCheck('RT-009', ['waiter'], async () => {
      const e = await rtEvent(
        'waiter',
        e => e.type === 'TABLE_STATUS_CHANGED' &&
             e.data.status === 'AVAILABLE',
        'TABLE_CLEAN_EVENT_MISSING',
      );

      await rtFresh(
        'waiter',
        e.received,
        d => d.tables_serving === w.tables_serving &&
          !d.cleaning_list.some(
            x => x.table_id === fixture.tableId,
          ),
      );

      await expect(rtMap()).toHaveAttribute(
        'aria-label',
        /Tr\u1ed1ng/,
        { timeout: 5000 },
      );

      await rtKpi(
        'waiter',
        'B\u00e0n c\u00f3 kh\u00e1ch',
        w.tables_serving,
      );

      return {
        ...rtEventSummary(e),
        final_layout_available: true,
      };
    });
  }
}

async function pass(details = {}) {
  apiPass(details);
  await rtObserve(activeGate);
}

// ============================================================
// RECONNECT / REST RESYNC
// ============================================================

async function rtReconnect() {
  await rtCheck('RT-010', ['waiter'], async () => {
    const state = rtPages.waiter;
    const oldSockets = state.sockets;
    const oldPongs = state.pongs;

    const disconnectedAt = Date.now();

    const closed = await state.page.evaluate(() => {
      const open = window.__qaRTSockets.filter(
        s => s.readyState === 1,
      );

      for (const socket of open) {
        socket.close(1000, 'QA_RECONNECT_TEST');
      }

      return open.length;
    });

    check(closed > 0, 'NO_OPEN_SOCKET_TO_DISCONNECT');

    const reopenedAt = await rtWait(
      () => state.page.evaluate(since => {
        const socket = window.__qaRTSockets.find(
          s => s.readyState === 1 &&
               s.qaOpenAt >= since,
        );

        return socket?.qaOpenAt || null;
      }, disconnectedAt),
      'WEBSOCKET_RECONNECT_FAILED',
      15000,
    );

    check(
      state.sockets > oldSockets,
      'NEW_WEBSOCKET_NOT_OBSERVED',
    );

    await state.page.evaluate(() => {
      const socket = window.__qaRTSockets.find(
        s => s.readyState === 1,
      );

      socket.send('ping');
    });

    await rtWait(
      () => state.pongs > oldPongs,
      'RECONNECT_PONG_MISSING',
    );

    await rtFresh(
      'waiter',
      reopenedAt,
      d => d.tables_serving ===
             baselineDash.waiter.data.tables_serving &&
           !d.cleaning_list.some(
             x => x.table_id === fixture.tableId,
           ),
    );

    await expect(rtMap()).toHaveAttribute(
      'aria-label',
      /Tr\u1ed1ng/,
    );

    return {
      socket_reconnected: true,
      pong_verified: true,
      rest_resync_verified: true,
      missed_mutation_recovery_tested: false,
      manual_page_reload: false,
    };
  });
}

async function rtClose() {
  try {
    if (rtBrowser) {
      await rtBrowser.close();
    }

    rt.cleanup = true;

  } catch {
    rt.errors.push({
      reason: 'BROWSER_CLEANUP_FAILED',
    });
  }

  for (const role of Object.keys(rtAuth)) {
    delete rtAuth[role];
  }

  rt.passed = Object.values(rt.checks)
    .filter(v => v === 'PASS').length;

  rt.failed = Object.values(rt.checks)
    .filter(v => v === 'FAIL').length;

  rt.blocked = Object.values(rt.checks)
    .filter(v => v === 'BLOCKED').length;

  rt.accepted =
    rt.passed === 9 &&
    rt.failed === 0 &&
    rt.blocked === 1 &&
    rt.checks['RT-002'] === 'BLOCKED' &&
    rt.errors.length === 0 &&
    rt.browser_write_attempts === 0 &&
    rt.cleanup &&
    rt.screenshots.length === 11 &&
    new Set(rt.screenshots).size === 11 &&
    rt.screenshots.every(name =>
      readFileSync(resolve(DIR, name))
        .subarray(0, 8).toString('hex') ===
          '89504e470d0a1a0a',
    );
}

try {
  await prepare();

  if (await approve()) {

    const approvedReplacement = menuPair[1].id;

    await recoveryReadiness();

    check(
      menuPair[1].id === approvedReplacement,
      'RECOVERY_MENU_CHANGED_AFTER_APPROVAL',
    );

    await rtStart();

    // Final read-only ownership and QR reconciliation.

    await recoveryReadiness();

    check(
      menuPair[1].id === approvedReplacement &&
      report.business_write_attempts === 0,
      'RECOVERY_PREWRITE_GUARD_FAILED',
    );

    await phaseB();
    await phaseC();
    await phaseD();
    await rtReconnect();

    report.status = 'RECOVERY_LIFECYCLE_COMPLETED';

  } else {
    report.status = 'PLAN_ONLY';
  }

} catch (error) {
  if (report.checkpoints[activeGate] !== 'PASS') {
    report.checkpoints[activeGate] = 'FAIL';
  }

  report.errors.push({
    checkpoint: activeGate,

    // Only log controlled messages; no raw response bodies.
    reason: String(error.message)
      .replace(/https?:\/\/\S+/g, '[URL_REDACTED]')
      .replace(/\/public\/qr\/[^/\s]+/g, '/public/qr/[REDACTED]')
      .slice(0, 300),
  });

  report.status =
    report.business_write_attempts > 0
      ? 'STOPPED_RECONCILIATION_REQUIRED'
      : 'BLOCKED_BEFORE_WRITE';

  // Read-only reconciliation. Never force a payment,
  // void a served item, or modify an unknown session.
  if (fixture && report.business_write_attempts > 0) {
    try {
      await verifyBuild();

      const t = await ownedTable();

      report.reconciliation = {
        table_id: t.id,
        table_status: t.status,
        current_session_id: t.current_session_id,
      };

      if (fixture.orderId) {
        const o = await orderDetail();

        report.reconciliation.order_status = o.status;
        report.reconciliation.amount_due = o.amount_due;

        report.reconciliation.items = o.items.map(i => ({
          id: i.id,
          status: i.status,
        }));
      }

    } catch {
      report.reconciliation_failed = true;
    }
  }

} finally {

  try {
    report.build_after = await verifyBuild();

    report.build_stable =
      report.build_before === SHA &&
      report.build_after === SHA;

  } catch {
    report.errors.push({
      reason: 'FINAL_BUILD_CHECK_FAILED',
    });
  }

  await rtClose();

  report.passed = Object.values(report.checkpoints)
    .filter(x => x === 'PASS').length;

  report.failed = Object.values(report.checkpoints)
    .filter(x => x === 'FAIL').length;

  report.blocked = Object.values(report.checkpoints)
    .filter(x => x === 'BLOCKED').length;

  report.accepted =
    report.status === 'RECOVERY_LIFECYCLE_COMPLETED' &&
    report.passed === 12 &&
    report.failed === 0 &&
    report.blocked === 4 &&
    ['SIT-02', 'SIT-03', 'SIT-04', 'SIT-05']
      .every(id =>
        report.checkpoints[id] === 'BLOCKED'
      ) &&
    report.errors.length === 0 &&
    report.build_stable &&
    report.cleanup_verified &&
    report.operator_attested_approval;

  report.api_lifecycle_accepted = report.accepted;

  report.recovery_websocket_verified = rt.accepted;
  report.websocket_verified = false;

  const steps = report.dashboard_steps;

  const expectedOperations = {
    START_COOKING: 2,
    MARK_READY: 2,
    PICKUP_ITEM: 2,
    SERVE_ITEM: 2,
  };

  const manifest = report.dashboard_step_screenshots;

  report.dashboard_step_accepted =
    steps.length === 8 &&
    steps.every(s => s.status === 'PASS') &&
    Object.entries(expectedOperations).every(
      ([operation, count]) =>
        steps.filter(s => s.operation === operation).length === count,
    ) &&
    report.dashboard_step_errors.length === 0 &&
    manifest.length === 10 &&
    new Set(manifest).size === 10 &&
    manifest.every(name => {
      try {
        return readFileSync(resolve(DIR, name))
          .subarray(0, 8).toString('hex') ===
            '89504e470d0a1a0a';
      } catch {
        return false;
      }
    });

  report.station_accepted =
    report.station_checks.length === 9 &&
    report.station_checks.every(s =>
      s.status === 'PASS' &&
      s.stations.length === 2
    );

  const billingAccepted =
    report.billing_checks.accepted === true &&
    report.billing_checks.initial_request_accepted &&
    report.billing_checks.unique_billing_row &&
    report.billing_checks.no_automatic_payment &&
    report.billing_checks.qr_ordering_locked &&
    (
      BILLING_SOURCE !== 'QR' ||
      report.billing_checks.repeat_request_verified
    );

  console.log('\n===== B1C QUANTITY / STATION / BILLING =====');
  console.log('Profile:', PROFILE);
  console.log('Quantities:', JSON.stringify(QUANTITIES));
  console.log('Station checks:', report.station_checks.length);
  console.log('Station acceptance:', report.station_accepted);
  console.log('Billing acceptance:', billingAccepted);
  console.log('Billing source:', BILLING_SOURCE);
  console.log(
    'Repeat QR verified:',
    report.billing_checks.repeat_request_verified,
  );

  const expectedRecoveryOps = [
    'SUBMIT_QR_ITEM',
    'SEND_TO_KITCHEN',
    'START_COOKING',
    'START_COOKING',
    'MARK_READY',
    'MARK_READY',
    'PICKUP_ITEM',
    'SERVE_ITEM',
    'PICKUP_ITEM',
    'SERVE_ITEM',
    'REQUEST_BILLING',
    'QA_CASH_PAYMENT',
    'CLOSE_PAID_ORDER',
    'MARK_OWNED_TABLE_CLEAN',
  ];

  const priorKeys = new Set(
    (originalFailure?.mutations || [])
      .map(m => m.idempotency_key),
  );

  report.recovery_journal_verified =
    report.mutations.length === 14 &&
    report.mutations.every((m, n) =>
      m.operation === expectedRecoveryOps[n] &&
      m.status === 'HTTP_ACCEPTED' &&
      !priorKeys.has(m.idempotency_key)
    ) &&
    new Set(
      report.mutations.map(m => m.idempotency_key)
    ).size === 14;

  report.combined_business_writes =
    4 + report.business_write_attempts;

  report.accepted =
    report.api_lifecycle_accepted &&
    rt.accepted &&
    report.station_accepted &&
    billingAccepted &&
    report.recovery_journal_verified &&
    report.combined_business_writes === 18 &&
    report.dashboard_step_accepted &&
    report.business_write_attempts === WRITE_BUDGET;

  console.log('\n===== INTEGRATED DASHBOARD CHECKS =====');

  for (const step of steps) {
    console.log(
      `${step.id} ${step.operation}: ${step.status}`,
    );
  }

  console.log('Dashboard steps:', steps.length);
  console.log(
    'Dashboard step passes:',
    steps.filter(s => s.status === 'PASS').length,
  );
  console.log('Additional dashboard screenshots:', manifest.length);
  console.log('Dashboard step acceptance:', report.dashboard_step_accepted);
  console.log('Business write budget:', WRITE_BUDGET);
  console.log('Execution mode:', RUN_MODE);
  console.log('Full-case KPI increment: 0');
  console.log('UAT executed: false');

  console.log('\n===== REALTIME CHECKPOINTS =====');

  for (const [id, status] of Object.entries(rt.checks)) {
    console.log(`${id}: ${status}`);
  }

  console.log('Realtime passed:', rt.passed);
  console.log('Realtime failed:', rt.failed);
  console.log('Realtime blocked:', rt.blocked);

  console.log(
    'Browser write attempts:',
    rt.browser_write_attempts,
  );

  console.log(
    'External requests blocked:',
    rt.external_requests_blocked,
  );

  console.log('Screenshots:', rt.screenshots.length);
  console.log('Browser cleanup:', rt.cleanup);
  console.log('API accepted:', report.api_lifecycle_accepted);
  console.log('Realtime accepted:', rt.accepted);

  if (rt.errors.length) {
    console.log(
      JSON.stringify(rt.errors, null, 2),
    );
  }

  report.coverage = report.accepted
    ? 'RECOVERY_API_DASHBOARD_QUANTITY_STATION_BILLING'
    : report.status === 'PLAN_ONLY'
      ? 'READ_ONLY_PLAN'
      : 'NOT_ACCEPTED';

  qrToken = null;

  for (const role of Object.keys(tokens)) {
    delete tokens[role];
  }

  save();

  console.log('\n===== LDK-14B.1C POS2 RECOVERY DASHBOARD SIT RESULT =====');

  console.log('Status:', report.status);
  console.log('QA SHA:', QA_SHA);
  console.log('Build before:', report.build_before);
  console.log('Build after:', report.build_after);
  console.log('Build stable:', report.build_stable);

  for (const [id, status] of Object.entries(report.checkpoints)) {
    console.log(`${id}: ${status}`);
  }

  console.log('Passed:', report.passed);
  console.log('Failed:', report.failed);
  console.log('Blocked:', report.blocked);

  console.log('Fixture:', JSON.stringify(report.fixture));

  console.log(
    'Business write attempts:',
    report.business_write_attempts,
  );

  console.log('Cleanup verified:', report.cleanup_verified);
  console.log('UI lifecycle verified: false');
  console.log('WebSocket verified:', report.websocket_verified);
  console.log('Full-case passed: false');
  console.log('Coverage:', report.coverage);
  console.log('Evidence:', output);
  console.log(
    'Recovery WebSocket verified:',
    report.recovery_websocket_verified,
  );

  console.log(
    'Recovery write journal verified:',
    report.recovery_journal_verified,
  );

  console.log(
    'Previous business writes:',
    report.previous_business_writes ?? 4,
  );

  console.log(
    'Combined business writes:',
    report.combined_business_writes,
  );

  console.log('Historical failure preserved: true');
  console.log('Continuous full lifecycle: false');
  console.log('Accepted:', report.accepted);

  if (report.errors.length) {
    console.log('===== ERROR DETAILS =====');
    console.log(JSON.stringify(report.errors, null, 2));
  }

  process.exitCode =
    report.accepted ||
    (
      report.status === 'PLAN_ONLY' &&
      report.errors.length === 0 &&
      report.build_stable
    ) ? 0 : 1;
}