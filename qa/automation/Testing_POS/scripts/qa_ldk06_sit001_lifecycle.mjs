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
const QA_SHA = '61285a1b1d2ed7fbf741e8d93335a3abdb50418e';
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
  `LDK06_SIT001_LIFECYCLE_${stamp}.json`,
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
  suite: 'QA-SIT-001 Integrated Lifecycle',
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

function pass(details = {}) {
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

  return http(
    'POST',
    path,
    role,
    body,
    expected,
    label,
  );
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

async function prepare() {
  const pf = JSON.parse(
    readFileSync(resolve(DIR, PREFLIGHT), 'utf8'),
  );

  const ui = JSON.parse(
    readFileSync(resolve(DIR, UI_EVIDENCE), 'utf8'),
  );

  for (const e of [pf, ui]) {
    check(
      e.accepted === true &&
      e.qa_sha === EVIDENCE_SHA &&
      e.build_before === SHA &&
      e.build_after === SHA &&
      e.build_stable === true,
      'PREVIOUS_EVIDENCE_MISMATCH',
    );
  }

  check(
    pf.passed === 9 &&
    pf.technical_readiness === true &&
    pf.expected_outlet === OUTLET &&
    ui.passed === 10 &&
    ui.outlet_id === OUTLET &&
    ui.screenshot_manifest_matched === true,
    'READINESS_EVIDENCE_NOT_ACCEPTED',
  );

  report.build_before = await verifyBuild();

  const health = await get('/health', null, 'HEALTH');
  const ready = await get('/ready', null, 'READY');

  check(
    health.status === 'ok' &&
    ready.status === 'ready' &&
    ready.database === 'connected',
    'STAGING_NOT_READY',
  );

  for (const role of Object.keys(accounts)) {
    await auth(role);
  }

  baselineTables = await tables();

  check(
    baselineTables.length === 3 &&
    baselineTables.every(cleanTable),
    'QA3_NOT_EXCLUSIVELY_READY',
  );

  const known = pf.observations.tables;

  for (const t of baselineTables) {
    const previous = known.find(x => x.id === t.id);

    check(
      previous &&
      previous.code === t.code &&
      previous.x === t.pos_x &&
      previous.y === t.pos_y,
      'TABLE_BASELINE_CHANGED',
    );
  }

  const selected = [...baselineTables]
    .filter(t => t.seats >= 2)
    .sort((a, b) => a.code.localeCompare(b.code))[0];

  check(selected, 'NO_AVAILABLE_TABLE');

  fixture = {
    tableId: selected.id,
    tableCode: selected.code,
    original: selected,
    sessionId: null,
    orderId: null,
    itemIds: [],
    paymentId: null,
  };

  persistFixture();

  const menu = await get(
    '/api/v1/menu?available_only=true',
    'waiter',
    'MENU',
  );

  menuPair = pf.observations.sit_menu_candidates.map(old => {
    const live = menu.find(i => i.id === old.id);

    check(
      live &&
      live.is_available === true &&
      live.has_modifiers === false &&
      live.course === 'MAIN' &&
      live.station_id === old.station_id &&
      Number(live.prep_minutes) === Number(old.prep_minutes) &&
      equalMoney(live.price, old.price),
      'MENU_FIXTURE_CHANGED',
    );

    return live;
  });

  check(
    menuPair.length === 2 &&
    menuPair[0].id !== menuPair[1].id &&
    menuPair[0].station_id === menuPair[1].station_id &&
    Number(menuPair[0].prep_minutes) !==
      Number(menuPair[1].prep_minutes),
    'INVALID_MENU_PAIR',
  );

  const stations = await get(
    '/api/v1/kitchen/stations',
    'kitchen',
    'STATIONS',
  );

  check(
    stations.some(
      s => s.id === menuPair[0].station_id &&
           s.is_active === true,
    ),
    'STATION_NOT_ACTIVE',
  );

  check(
    (await queue()).length === 0,
    'EXISTING_ACTIVE_KITCHEN_QUEUE',
  );

  baselineDash = await dashboards();

  report.observations.baseline = {
    table: tableIdentity(selected),

    menu: menuPair.map(i => ({
      id: i.id,
      name: i.name,
      price: i.price,
      prep_minutes: i.prep_minutes,
      station_id: i.station_id,
    })),

    subtotal_cents:
      menuPair.reduce((s, i) => s + money(i.price), 0),

    dashboard: {
      waiter: {
        ready_items: baselineDash.waiter.data.ready_items,
        billing_tables:
          baselineDash.waiter.data.billing_tables,
      },

      kitchen: {
        workload: baselineDash.kitchen.data.workload,
        done_today: baselineDash.kitchen.data.done_today,
      },

      cashier: {
        day: baselineDash.cashier.day,
        collected_today:
          baselineDash.cashier.data.collected_today,

        cash_expected:
          baselineDash.cashier.data.cash_expected,
      },
    },
  };

  pass({
    roles_verified: 4,
    preflight_verified: true,
    staging_ui_verified: true,
    clean_tables: baselineTables.length,
  });

  console.log('\n===== QA-SIT-001 EXECUTION PLAN =====');
  console.log('Table:', fixture.tableCode);

  console.table(
    report.observations.baseline.menu,
  );

  console.log(
    'Subtotal:',
    report.observations.baseline.subtotal_cents / 100,
  );

  console.log('Payment method: CASH');
  console.log('External payment provider: NONE');
  console.log('Business writes before approval: 0');

  report.status = 'PLAN_READY';
  save();
}

// ============================================================
// 04. APPROVAL GATE
// ============================================================

async function approve() {
  const rl = createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  try {
    console.log(
      '\nRequired: approved RFI-LDK-12 scope, ' +
      'approved QA3 business writes, exclusive fixture use.',
    );

    console.log(
      'CASH test records remain in staging financial history.',
    );

    const mode = await rl.question(
      'Type APPLY_QA_SIT001 or press Enter for PLAN only: ',
    );

    if (mode !== 'APPLY_QA_SIT001') return false;

    const reference = (
      await rl.question(
        'Enter actual approval ticket/reference (no secrets): ',
      )
    ).trim();

    check(
      /^[A-Za-z0-9][A-Za-z0-9._/#-]{2,99}$/.test(reference),
      'APPROVAL_REFERENCE_REQUIRED',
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
  gate(2);

  const t = await ownedTable();

  check(cleanTable(t), 'TABLE_NO_LONGER_AVAILABLE');

  const opened = await write(
    `/api/v1/tables/${fixture.tableId}/open-session`,
    'waiter',
    { guest_count: 2 },
    201,
    'OPEN_SESSION',
    false,
  );

  check(
    opened.id &&
    opened.table_id === fixture.tableId &&
    opened.status === 'OPEN',
    'OPEN_SESSION_RESPONSE_MISMATCH',
  );

  fixture.sessionId = opened.id;
  persistFixture();

  check(
    (await sessionGuard()).status === 'OCCUPIED',
    'TABLE_NOT_OCCUPIED',
  );

  pass({ table: fixture.tableCode });

  gate(3);

  const order = await write(
    '/api/v1/orders',
    'waiter',
    { table_session_id: fixture.sessionId },
    201,
    'CREATE_POS_ORDER',
  );

  check(
    order.id &&
    order.table_session_id === fixture.sessionId &&
    order.status === 'NEW',
    'CREATE_ORDER_MISMATCH',
  );

  fixture.orderId = order.id;
  persistFixture();

  check(
    (await orderDetail()).items.length === 0,
    'NEW_ORDER_NOT_EMPTY',
  );

  pass({ order_id: fixture.orderId });

  gate(4);

  const pos = await write(
    `${orderPath()}/items`,
    'waiter',
    {
      items: [{
        menu_item_id: menuPair[0].id,
        quantity: 1,
        note: `${tag}-POS`,
      }],
    },
    201,
    'ADD_POS_ITEM',
  );

  check(pos.items.length === 1, 'POS_ITEM_COUNT');

  const item = pos.items[0];

  check(
    item.id &&
    item.menu_item_id === menuPair[0].id &&
    item.source === 'POS' &&
    item.status === 'CREATED' &&
    item.quantity === 1 &&
    item.note === `${tag}-POS` &&
    equalMoney(item.unit_price, menuPair[0].price),
    'POS_ITEM_MISMATCH',
  );

  fixture.itemIds.push(item.id);
  persistFixture();

  pass({ pos_item_id: item.id });

  gate(5);

  const issued = await write(
    `/api/v1/tables/${fixture.tableId}/qr-session`,
    'waiter',
    undefined,
    201,
    'ISSUE_QR',
  );

  check(
    issued.table_id === fixture.tableId &&
    issued.table_session_id === fixture.sessionId &&
    typeof issued.token === 'string' &&
    issued.token.length > 0,
    'QR_SESSION_MISMATCH',
  );

  // Token stays in memory. Never save it to evidence.
  qrToken = issued.token;

  const qr = `/api/v1/public/qr/${encodeURIComponent(qrToken)}`;

  const info = await get(qr, null, 'QR_INFO');

  check(
    info.table_code === fixture.tableCode &&
    info.ordering_locked === false &&
    ['DIRECT', 'CONFIRM'].includes(info.send_mode),
    'QR_INFO_MISMATCH',
  );

  fixture.qrMode = info.send_mode;

  pass({ send_mode: fixture.qrMode });

  gate(6);

  const menu = await get(
    `${qr}/menu`,
    null,
    'QR_MENU',
  );

  check(
    menu.items.some(
      i => i.id === menuPair[1].id &&
           i.is_available === true &&
           equalMoney(i.price, menuPair[1].price),
    ),
    'QR_MENU_ITEM_MISSING',
  );

  const submitted = await write(
    `${qr}/orders`,
    null,
    {
      items: [{
        menu_item_id: menuPair[1].id,
        quantity: 1,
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
    qrItem.quantity === 1 &&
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

  pass({
    qr_item_id: qrItem.id,
    send_mode: fixture.qrMode,
    item_status: qrItem.status,
  });

  gate(7);

  const detail = await orderDetail();

  exactItems(detail, fixture.itemIds);

  check(
    detail.items.every(
      i => i.quantity === 1 &&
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
      menuPair.reduce((s, i) => s + money(i.price), 0) &&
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

  pass({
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
      q.quantity === 1 &&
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

  pass({ ticket_ids: ticketIds });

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

  pass({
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

  pass({ cooking_items: 2 });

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
    (await ownedTable()).ready_items === 2,
    'TABLE_READY_COUNT_MISMATCH',
  );

  pass({ ready_items: 2 });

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

  pass({ served_items: 2 });
}

// ============================================================
// 07. LDK-06D: BILLING / PAYMENT / CLEANUP
// ============================================================

async function phaseD() {
  gate(13);

  const bill = await write(
    `${orderPath()}/request-billing`,
    'waiter',
    undefined,
    200,
    'REQUEST_BILLING',
  );

  check(bill.status === 'BILLING', 'BILLING_STATUS');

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

  pass({
    subtotal: o.subtotal,
    tax_total: o.tax_total,
    service_charge: o.service_charge,
    total: o.total,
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

  pass({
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

  pass({ order_status: 'CLOSED' });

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

  pass({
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

try {
  await prepare();

  if (await approve()) {

    // Recheck fixture after the approval prompt.
    await verifyBuild();

    check(
      (await tables()).every(cleanTable) &&
      (await queue()).length === 0,
      'FIXTURE_CHANGED_AFTER_APPROVAL',
    );

    // Refresh dashboard baseline immediately before writes.
    baselineDash = await dashboards();

    await phaseB();
    await phaseC();
    await phaseD();

    report.status = 'API_LIFECYCLE_COMPLETED';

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

  report.passed = Object.values(report.checkpoints)
    .filter(x => x === 'PASS').length;

  report.failed = Object.values(report.checkpoints)
    .filter(x => x === 'FAIL').length;

  report.blocked = Object.values(report.checkpoints)
    .filter(x => x === 'BLOCKED').length;

  report.accepted =
    report.status === 'API_LIFECYCLE_COMPLETED' &&
    report.passed === 16 &&
    report.failed === 0 &&
    report.blocked === 0 &&
    report.errors.length === 0 &&
    report.build_stable &&
    report.cleanup_verified &&
    report.operator_attested_approval;

  report.coverage = report.accepted
    ? 'STAGING_API_LIFECYCLE_BRANCH_ONLY'
    : report.status === 'PLAN_ONLY'
      ? 'READ_ONLY_PLAN'
      : 'NOT_ACCEPTED';

  qrToken = null;

  for (const role of Object.keys(tokens)) {
    delete tokens[role];
  }

  save();

  console.log('\n===== QA-SIT-001 INTEGRATED LIFECYCLE RESULT =====');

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
  console.log('WebSocket verified: false');
  console.log('Full-case passed: false');
  console.log('Coverage:', report.coverage);
  console.log('Evidence:', output);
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