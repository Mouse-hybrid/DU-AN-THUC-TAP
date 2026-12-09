import { request } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const BASE = 'https://staging.novapos.io.vn';

const SHA =
  '55ee116d203d9738048d9078721115c3ddf353c7';

const OUTLET_A =
  'e18cd918-24e9-41b0-b733-1eb4e1ac4def';

const OUTLET_B =
  'bf3373d1-afba-406a-8b5c-edbe5b076a67';

const STAFF_B =
  '250ddb13-ee22-4f92-8546-70980e17ac29';

const runId = randomUUID().slice(0, 8);

const AREA_NAME = `QA-ERP-XO-${runId}`;
const TABLE_CODE = `ERP-XO-${runId}`;

const stamp = new Date()
  .toISOString()
  .replace(/[:.]/g, '-');

const outputDir =
  'D:/POS_SYSTEM_QA/evidence/AFG_POS';

mkdirSync(outputDir, { recursive: true });

const output = resolve(
  outputDir,
  `ERP_CROSS_OUTLET_FUNCTIONAL_${stamp}.json`,
);

const report = {
  testcase: 'ERP-013',
  environment: 'STAGING',
  runner_version: 'V1',
  expected_sha: SHA,
  outlet_a: OUTLET_A,
  outlet_b: OUTLET_B,

  area_name: AREA_NAME,
  table_code: TABLE_CODE,

  area_id: null,
  table_id: null,
  session_id: null,
  order_id: null,
  item_id: null,
  payment_id: null,

  stage: 'PREFLIGHT',

  results: {
    'ERP-XO-001': 'BLOCKED',
    'ERP-XO-002': 'BLOCKED',
    'ERP-XO-003': 'BLOCKED',
    'ERP-XO-004': 'BLOCKED',
    'ERP-XO-005': 'BLOCKED',
    'ERP-XO-006': 'BLOCKED',
    'ERP-XO-007': 'BLOCKED',
  },

  orders_created: 0,
  payments_created: 0,
  outlet_a_business_mutations: 0,
  outlet_b_business_mutations: 0,
  unexpected_writes: 0,

  external_bank_transactions: 0,

  fixture_paid: false,
  fixture_closed: false,
  active_kitchen_tickets: null,
  foreign_layout_unchanged: false,

  build_stable: false,
  cleanup: 'NOT_REQUIRED',
  uncertain_mutation: false,
  verdict: 'BLOCKED',
  accepted: false,

  timeline: [],
};

let api;
let authA;
let authB;

let areaId;
let tableId;
let sessionId;
let orderId;
let itemId;

let baseline;
let lastMutation;

let areaAttempted = false;
let tableAttempted = false;
let sessionAttempted = false;
let orderAttempted = false;

let uncertainMutation = false;

function save() {
  writeFileSync(
    output,
    JSON.stringify(report, null, 2),
    'utf8',
  );
}

function log(kind, fields = {}) {
  report.timeline.push({
    at: new Date().toISOString(),
    kind,
    ...fields,
  });

  console.log(
    `[ERP-XO] ${kind} ${JSON.stringify(fields)}`,
  );

  save();
}

function stage(name) {
  report.stage = name;
  log('STAGE', { name });
}

function check(condition, code) {
  if (!condition) {
    throw new Error(code);
  }
}

function vnDate(offset = 0) {
  return new Date(
    Date.now() +
    7 * 60 * 60 * 1000 +
    offset * 86400000,
  ).toISOString().slice(0, 10);
}

function cents(value) {
  const raw = String(value);

  check(
    /^\d+(?:\.\d+)?$/.test(raw),
    'INVALID_MONEY_VALUE',
  );

  const [whole, fraction = ''] = raw.split('.');

  check(
    !/[1-9]/.test(fraction.slice(2)),
    'UNSUPPORTED_MONEY_PRECISION',
  );

  return BigInt(whole) * 100n +
    BigInt(
      fraction.padEnd(2, '0').slice(0, 2),
    );
}

function money(value) {
  return `${value / 100n}.` +
    String(value % 100n).padStart(2, '0');
}

function validId(value) {
  return typeof value === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
      .test(value);
}

async function http(
  method,
  path,
  auth = null,
  data = undefined,
) {
  const response = await api.fetch(path, {
    method,

    headers: {
      'Cache-Control': 'no-cache',

      ...(auth
        ? { Authorization: `Bearer ${auth.token}` }
        : {}),

      ...(method !== 'GET'
        ? { 'Idempotency-Key': randomUUID() }
        : {}),
    },

    ...(data === undefined
      ? {}
      : { data }),

    timeout: 20000,
    maxRetries: 0,
    maxRedirects: 0,
    failOnStatusCode: false,
  });

  return response;
}

async function get(path, auth = null) {
  const response = await http(
    'GET',
    path,
    auth,
  );

  check(
    response.status() === 200,
    `GET_HTTP_${response.status()}`,
  );

  return response.json();
}

async function verifyBuild() {
  const version = await get('/version');

  check(
    version.commit === SHA &&
    version.environment === 'staging',
    'BLOCKED_BUILD_CHANGED',
  );

  return version.commit;
}

async function login(label, username, password) {
  check(
    username && password,
    `BLOCKED_MISSING_CREDENTIALS_${label}`,
  );

  const response = await http(
    'POST',
    '/api/v1/auth/login',
    null,
    { username, password },
  );

  check(
    response.status() === 200,
    `BLOCKED_LOGIN_${label}_HTTP_${response.status()}`,
  );

  const body = await response.json();

  check(
    typeof body.access_token === 'string' &&
    body.access_token.length > 0,
    `BLOCKED_TOKEN_MISSING_${label}`,
  );

  const auth = {
    token: body.access_token,
  };

  const profile = await get(
    '/api/v1/auth/me',
    auth,
  );

  const expectedOutlet =
    label === 'A' ? OUTLET_A : OUTLET_B;

  check(
    profile.role === 'SUPERVISOR' &&
    profile.outlet_id === expectedOutlet &&
    validId(profile.id) &&
    body.staff?.id === profile.id &&
    Array.isArray(profile.permissions),
    `BLOCKED_AUTH_SCOPE_${label}`,
  );

  if (label === 'B') {
    check(
      profile.username === 'qa3_admin' &&
      profile.id === STAFF_B,
      'BLOCKED_STAFF_B_IDENTITY',
    );
  }

  auth.profile = profile;

  log('AUTH_VERIFIED', {
    outlet: label,
    role: profile.role,
    verified: true,
  });

  return auth;
}

function requirePermissions(auth, permissions) {
  for (const permission of permissions) {
    check(
      auth.profile.permissions.includes(permission),
      `BLOCKED_PERMISSION_${permission}`,
    );
  }
}

async function tables() {
  const rows = await get(
    '/api/v1/tables',
    authB,
  );

  check(
    Array.isArray(rows),
    'INVALID_TABLE_LIST',
  );

  return rows;
}

async function areas() {
  const rows = await get(
    '/api/v1/areas',
    authB,
  );

  check(
    Array.isArray(rows),
    'INVALID_AREA_LIST',
  );

  return rows;
}

async function ownedArea() {
  const area = (await areas()).find(
    row => row.id === areaId,
  );

  check(
    area &&
    area.name === AREA_NAME,
    'OWNED_AREA_MISMATCH',
  );

  return area;
}

async function ownedTable() {
  const rows = await tables();

  const matches = rows.filter(
    row =>
      row.id === tableId ||
      row.code === TABLE_CODE,
  );

  check(
    matches.length === 1,
    'OWNED_TABLE_NOT_UNIQUE',
  );

  const table = matches[0];

  check(
    table.id === tableId &&
    table.code === TABLE_CODE &&
    table.area_id === areaId &&
    table.seats === 2 &&
    table.merged_into_table_id === null,
    'OWNED_TABLE_IDENTITY_MISMATCH',
  );

  check(
    rows.filter(
      row => row.area_id === areaId,
    ).length === 1,
    'FOREIGN_TABLE_IN_OWNED_AREA',
  );

  return table;
}

async function foreignSnapshot() {
  const tableRows = (await tables())
    .filter(row => row.id !== tableId)
    .map(row => ({
      id: row.id,
      code: row.code,
      area_id: row.area_id,
      seats: row.seats,
      shape: row.shape,
      rotated: row.rotated,
      pos_x: row.pos_x,
      pos_y: row.pos_y,
      merged_into_table_id:
        row.merged_into_table_id,
    }))
    .sort((a, b) => a.id.localeCompare(b.id));

  const areaRows = (await areas())
    .filter(row => row.id !== areaId)
    .map(row => ({
      id: row.id,
      name: row.name,
      sort_order: row.sort_order,
      is_active: row.is_active,
      cols: row.cols,
      rows: row.rows,
      decor: row.decor,
    }))
    .sort((a, b) => a.id.localeCompare(b.id));

  return JSON.stringify({
    tables: tableRows,
    areas: areaRows,
  });
}

// ============================================================
// WRITE GUARD
// All business writes use the approved outlet B token.
// No generic mutation against outlet A is exposed.
// ============================================================

async function mutate(
  method,
  path,
  data,
  expected,
) {
  check(
    process.env.ERP_XO_WRITE_APPROVED === 'true',
    'BLOCKED_WRITE_APPROVAL',
  );

  check(
    authB?.profile.outlet_id === OUTLET_B &&
    authB?.profile.id === STAFF_B,
    'BLOCKED_WRITE_AUTH_SCOPE',
  );

  check(
    !uncertainMutation,
    'BLOCKED_UNCERTAIN_MUTATION',
  );

  await verifyBuild();

  const allowed =
    (
      method === 'POST' &&
      path === '/api/v1/areas' &&
      data?.name === AREA_NAME
    ) ||
    (
      method === 'POST' &&
      path === '/api/v1/tables' &&
      validId(areaId) &&
      data?.area_id === areaId &&
      data?.code === TABLE_CODE
    ) ||
    (
      method === 'POST' &&
      validId(tableId) &&
      path === `/api/v1/tables/${tableId}/open-session` &&
      data?.guest_count === 2
    ) ||
    (
      method === 'POST' &&
      path === '/api/v1/orders' &&
      validId(sessionId) &&
      data?.table_session_id === sessionId
    ) ||
    (
      method === 'POST' &&
      validId(orderId) &&
      [
        `/api/v1/orders/${orderId}/items`,
        `/api/v1/orders/${orderId}/send-to-kitchen`,
        `/api/v1/orders/${orderId}/request-billing`,
        `/api/v1/orders/${orderId}/close`,
      ].includes(path)
    ) ||
    (
      method === 'POST' &&
      validId(orderId) &&
      validId(itemId) &&
      [
        `/api/v1/orders/${orderId}/items/${itemId}/mark-ready`,
        `/api/v1/orders/${orderId}/items/${itemId}/pickup`,
        `/api/v1/orders/${orderId}/items/${itemId}/served`,
      ].includes(path)
    ) ||
    (
      method === 'POST' &&
      validId(orderId) &&
      path === `/api/v1/orders/${orderId}/payments` &&
      data?.method === 'CASH' &&
      report.payments_created === 0
    ) ||
    (
      method === 'POST' &&
      validId(tableId) &&
      path === `/api/v1/tables/${tableId}/mark-clean`
    ) ||
    (
      method === 'PATCH' &&
      validId(tableId) &&
      path === `/api/v1/tables/${tableId}` &&
      data?.is_active === false &&
      Object.keys(data).length === 1
    ) ||
    (
      method === 'PATCH' &&
      validId(areaId) &&
      path === `/api/v1/areas/${areaId}` &&
      data?.is_active === false &&
      Object.keys(data).length === 1
    );

  if (!allowed) {
    report.unexpected_writes++;

    throw new Error('BLOCKED_MUTATION_SCOPE');
  }

  lastMutation = { method, path };

  report.last_mutation = lastMutation;
  report.outlet_b_business_mutations++;

  save();

  try {
    const response = await http(
      method,
      path,
      authB,
      data,
    );

    log('BUSINESS_MUTATION', {
      method,
      path,
      status: response.status(),
    });

    check(
      response.status() === expected,
      `MUTATION_HTTP_${response.status()}`,
    );

    return await response.json();

  } catch (error) {
    // Never repeat an uncertain write automatically.

    uncertainMutation = true;
    report.uncertain_mutation = true;

    save();

    throw error;
  }
}

function post(path, data, expected = 200) {
  return mutate(
    'POST',
    path,
    data,
    expected,
  );
}

function orderPath() {
  check(
    validId(orderId),
    'OWNED_ORDER_REQUIRED',
  );

  return `/api/v1/orders/${orderId}`;
}

async function orderDetail() {
  const row = await get(
    orderPath(),
    authB,
  );

  check(
    row.id === orderId &&
    row.table_session_id === sessionId,
    'OWNED_ORDER_MISMATCH',
  );

  return row;
}

async function paymentSummary() {
  const body = await get(
    `${orderPath()}/payments`,
    authB,
  );

  check(
    body.order_id === orderId &&
    Array.isArray(body.payments) &&
    body.summary,
    'INVALID_PAYMENT_SUMMARY',
  );

  return body;
}

async function erpSales(auth, date) {
  const body = await get(
    `/api/v1/erp/sales?date=${date}`,
    auth,
  );

  check(
    body.date === date &&
    Array.isArray(body.sales) &&
    body.orders === body.sales.length &&
    body.sales.every(row =>
      validId(row.order_id)
    ),
    'INVALID_ERP_RESPONSE',
  );

  return body.sales;
}

async function collectSales(auth, dates) {
  const sales = [];

  for (const date of dates) {
    sales.push(
      ...await erpSales(auth, date),
    );
  }

  return sales;
}

async function readStatus(auth, id) {
  check(
    validId(id),
    'INVALID_CONTROL_ORDER_ID',
  );

  const response = await http(
    'GET',
    `/api/v1/orders/${id}`,
    auth,
  );

  if (response.status() === 200) {
    const body = await response.json();

    check(
      body.id === id,
      'CONTROL_ORDER_IDENTITY_MISMATCH',
    );
  }

  return response.status();
}

function result(id, verdict, details = {}) {
  report.results[id] = verdict;

  log('CHECKPOINT', {
    id,
    verdict,
    ...details,
  });
}

// ============================================================
// SAFE CLEANUP
// ============================================================

async function cleanup() {
  if (!areaAttempted) return;

  report.cleanup = 'PENDING_MANUAL';

  check(
    !uncertainMutation &&
    validId(areaId) &&
    (!tableAttempted || validId(tableId)) &&
    (!sessionAttempted || validId(sessionId)) &&
    (!orderAttempted || validId(orderId)),
    'MANUAL_RECONCILIATION_REQUIRED',
  );

  await verifyBuild();

  if (sessionId) {
    // Never force payment to clean up an unpaid order.

    check(
      validId(orderId),
      'SESSION_WITHOUT_CONFIRMED_ORDER',
    );

    let order = await orderDetail();

    if (order.status === 'PAID') {
      await post(`${orderPath()}/close`);

      order = await orderDetail();
    }

    check(
      order.status === 'CLOSED',
      'UNPAID_ORDER_REQUIRES_MANUAL_CLEANUP',
    );

    report.fixture_closed = true;

    let table = await ownedTable();

    if (table.status === 'CLEANING') {
      await post(
        `/api/v1/tables/${tableId}/mark-clean`,
      );

      table = await ownedTable();
    }

    check(
      table.status === 'AVAILABLE' &&
      table.current_session_id === null,
      'TABLE_NOT_RESTORED',
    );

    let activeTickets = 0;

    for (const status of [
      'QUEUED',
      'IN_PROGRESS',
    ]) {
      const queue = await get(
        `/api/v1/kitchen/queue?status=${status}`,
        authB,
      );

      check(
        Array.isArray(queue),
        'INVALID_KITCHEN_QUEUE',
      );

      activeTickets += queue.filter(
        row => row.order_id === orderId,
      ).length;
    }

    report.active_kitchen_tickets = activeTickets;

    check(
      activeTickets === 0,
      'ACTIVE_FIXTURE_KITCHEN_TICKETS',
    );
  }

  const area = await ownedArea();

  check(
    area.is_active === true,
    'OWNED_AREA_NOT_ACTIVE',
  );

  const contained = (await tables()).filter(
    row => row.area_id === areaId,
  );

  check(
    contained.every(row =>
      row.id === tableId &&
      row.code === TABLE_CODE
    ),
    'FOREIGN_TABLE_PREVENTS_CLEANUP',
  );

  if (tableId) {
    const table = await ownedTable();

    check(
      table.status === 'AVAILABLE' &&
      table.current_session_id === null,
      'TABLE_NOT_SAFE_TO_DEACTIVATE',
    );

    await mutate(
      'PATCH',
      `/api/v1/tables/${tableId}`,
      { is_active: false },
      200,
    );

    check(
      !(await tables()).some(
        row => row.id === tableId,
      ),
      'TABLE_DEACTIVATION_FAILED',
    );

    log('TABLE_CLEANUP_VERIFIED');
  }

  check(
    (await ownedArea()).table_count === 0 &&
    !(await tables()).some(
      row => row.area_id === areaId,
    ),
    'OWNED_AREA_NOT_EMPTY',
  );

  await mutate(
    'PATCH',
    `/api/v1/areas/${areaId}`,
    { is_active: false },
    200,
  );

  check(
    (await ownedArea()).is_active === false,
    'AREA_DEACTIVATION_FAILED',
  );

  report.cleanup = 'PASS';

  log('CLEANUP_PASS');
}

// ============================================================
// MAIN EXECUTION
// ============================================================

try {
  check(
    process.env.ERP_XO_WRITE_APPROVED === 'true',
    'BLOCKED_WRITE_APPROVAL_REQUIRED',
  );

  api = await request.newContext({
    baseURL: BASE,
    timeout: 20000,
  });

  report.build_before = await verifyBuild();

  check(
    (await get('/health')).status === 'ok',
    'BLOCKED_STAGING_HEALTH',
  );

  authA = await login(
    'A',
    process.env.ERP_XO_A_USERNAME,
    process.env.ERP_XO_A_PASSWORD,
  );

  authB = await login(
    'B',
    process.env.ERP_XO_B_USERNAME,
    process.env.ERP_XO_B_PASSWORD,
  );

  check(
    authA.profile.outlet_id !==
      authB.profile.outlet_id &&
    authA.profile.id !== authB.profile.id,
    'BLOCKED_OUTLETS_NOT_DISTINCT',
  );

  requirePermissions(authA, [
    'AUDIT_READ',
  ]);

  requirePermissions(authB, [
    'AUDIT_READ',
    'TABLE_LAYOUT_MANAGE',
    'TABLE_OPEN',
    'ORDER_WRITE',
    'SEND_TO_KITCHEN',
    'VIEW_KDS',
    'KITCHEN_ACTION',
    'SERVE_FOOD',
    'REQUEST_BILLING',
    'PROCESS_PAYMENT',
    'TABLE_MARK_CLEAN',
  ]);

  const date = vnDate();

  const dates = [
    date,
    vnDate(-1),
    vnDate(-2),
  ];

  report.dates = dates;

  // Positive control from outlet A before any fixture write.

  const beforeA = await collectSales(
    authA,
    dates,
  );

  const beforeB = await collectSales(
    authB,
    dates,
  );

  log('ERP_BASELINE', {
    sales_a: beforeA.length,
    sales_b: beforeB.length,
  });

  check(
    beforeA.length > 0,
    'BLOCKED_NO_OUTLET_A_PAID_SALES',
  );

  result('ERP-XO-001', 'PASS');
  result('ERP-XO-002', 'PASS');

  // Verify at least one A-owned positive control.
  // No A business mutation is permitted.

  let positiveA = null;

  for (const sale of beforeA.slice(0, 3)) {
    const own = await readStatus(
      authA,
      sale.order_id,
    );

    const cross = await readStatus(
      authB,
      sale.order_id,
    );

    if (own === 200 && cross === 200) {
      result('ERP-XO-005', 'FAIL');

      throw new Error(
        'CROSS_OUTLET_A_ORDER_ACCESS',
      );
    }

    if (own === 200 && cross === 404) {
      positiveA = sale.order_id;
      break;
    }
  }

  check(
    positiveA,
    'BLOCKED_NO_VALID_A_POSITIVE_CONTROL',
  );

  // Verify menu and active stations before creating anything.

  const menu = await get(
    '/api/v1/menu?available_only=true',
    authB,
  );

  const stations = await get(
    '/api/v1/kitchen/stations',
    authB,
  );

  check(
    Array.isArray(menu) &&
    Array.isArray(stations),
    'INVALID_MENU_OR_STATIONS',
  );

  const activeStations = new Set(
    stations
      .filter(row => row.is_active === true)
      .map(row => row.id),
  );

  const candidates = menu.filter(row =>
    row.is_available === true &&
    validId(row.id) &&
    activeStations.has(row.station_id) &&
    Number.isFinite(Number(row.price)) &&
    Number(row.price) > 0
  ).sort(
    (a, b) => Number(a.price) - Number(b.price),
  );

  check(
    candidates.length > 0,
    'BLOCKED_NO_VALID_MENU_ITEM',
  );

  const selected = candidates[0];

  baseline = await foreignSnapshot();

  const allAreas = await areas();
  const allTables = await tables();

  check(
    !allAreas.some(row =>
      row.name === AREA_NAME
    ) &&
    !allTables.some(row =>
      row.code === TABLE_CODE
    ),
    'BLOCKED_FIXTURE_NAME_COLLISION',
  );

  const sortOrder = Math.max(
    -1,
    ...allAreas.map(
      row => Number(row.sort_order),
    ),
  ) + 1;

  check(
    Number.isInteger(sortOrder) &&
    sortOrder <= 10000,
    'BLOCKED_SORT_ORDER_LIMIT',
  );

  // ----------------------------------------------------------
  // Create isolated area and table.
  // ----------------------------------------------------------

  stage('CREATE_FIXTURE');

  areaAttempted = true;
  report.cleanup = 'PENDING_MANUAL';

  save();

  const area = await post(
    '/api/v1/areas',
    {
      name: AREA_NAME,
      sort_order: sortOrder,
    },
    201,
  );

  check(
    validId(area.id) &&
    area.name === AREA_NAME,
    'AREA_IDENTITY_MISMATCH',
  );

  areaId = area.id;
  report.area_id = areaId;

  save();

  const createdArea = await ownedArea();

  check(
    createdArea.is_active === true &&
    createdArea.table_count === 0 &&
    createdArea.cols >= 8 &&
    createdArea.rows >= 6,
    'BLOCKED_AREA_NOT_SUITABLE',
  );

  tableAttempted = true;

  const table = await post(
    '/api/v1/tables',
    {
      code: TABLE_CODE,
      area_id: areaId,
      seats: 2,
      shape: 'RECT',
      rotated: false,
      pos_x: 2,
      pos_y: 2,
    },
    201,
  );

  check(
    validId(table.id) &&
    table.code === TABLE_CODE &&
    table.area_id === areaId,
    'TABLE_CREATION_MISMATCH',
  );

  tableId = table.id;
  report.table_id = tableId;

  save();

  const initial = await ownedTable();

  check(
    initial.status === 'AVAILABLE' &&
    initial.current_session_id === null &&
    initial.ordered_items === 0 &&
    initial.ready_items === 0,
    'BLOCKED_TABLE_NOT_EMPTY',
  );

  // ----------------------------------------------------------
  // Open one session and create one owned order.
  // ----------------------------------------------------------

  stage('CREATE_ORDER');

  sessionAttempted = true;

  const session = await post(
    `/api/v1/tables/${tableId}/open-session`,
    { guest_count: 2 },
    201,
  );

  check(
    validId(session.id) &&
    session.table_id === tableId &&
    session.status === 'OPEN',
    'SESSION_IDENTITY_MISMATCH',
  );

  sessionId = session.id;
  report.session_id = sessionId;

  save();

  orderAttempted = true;

  const order = await post(
    '/api/v1/orders',
    { table_session_id: sessionId },
    201,
  );

  check(
    validId(order.id) &&
    order.table_session_id === sessionId,
    'ORDER_CREATION_MISMATCH',
  );

  orderId = order.id;

  report.order_id = orderId;
  report.orders_created = 1;

  save();

  const note = `ERP-XO-QA-${runId}`;

  const added = await post(
    `${orderPath()}/items`,
    {
      items: [{
        menu_item_id: selected.id,
        quantity: 1,
        note,
      }],
    },
    201,
  );

  check(
    Array.isArray(added.items) &&
    added.items.length === 1 &&
    added.items[0].note === note &&
    added.items[0].menu_item_id === selected.id &&
    validId(added.items[0].id),
    'ORDER_ITEM_IDENTITY_MISMATCH',
  );

  itemId = added.items[0].id;
  report.item_id = itemId;

  save();

  // ----------------------------------------------------------
  // Complete owned KDS ticket.
  // ----------------------------------------------------------

  stage('KDS_LIFECYCLE');

  const sent = await post(
    `${orderPath()}/send-to-kitchen`,
  );

  check(
    sent.kitchen_queue_entries_created === 1,
    'KITCHEN_TICKET_COUNT_MISMATCH',
  );

  await post(
    `${orderPath()}/items/${itemId}/mark-ready`,
  );

  await post(
    `${orderPath()}/items/${itemId}/pickup`,
  );

  await post(
    `${orderPath()}/items/${itemId}/served`,
  );

  check(
    (await orderDetail()).status === 'SERVED',
    'ORDER_NOT_SERVED',
  );

  const bill = await post(
    `${orderPath()}/request-billing`,
  );

  check(
    bill.status === 'BILLING',
    'ORDER_NOT_BILLING',
  );

  // ----------------------------------------------------------
  // One exact CASH settlement — no external bank.
  // ----------------------------------------------------------

  stage('CASH_PAYMENT');

  check(
    vnDate() === date,
    'BLOCKED_DATE_ROLLOVER',
  );

  const summary = await paymentSummary();

  check(
    summary.order_status === 'BILLING' &&
    summary.payments.length === 0 &&
    cents(summary.summary.pending) === 0n,
    'BLOCKED_PAYMENT_PRECONDITION',
  );

  const amount = cents(
    summary.summary.remaining,
  );

  check(
    amount > 0n &&
    amount === cents(summary.summary.total),
    'INVALID_PAYMENT_AMOUNT',
  );

  const currentOrder = await orderDetail();

  check(
    currentOrder.status === 'BILLING' &&
    cents(currentOrder.total) === amount,
    'ORDER_TOTAL_MISMATCH',
  );

  const paid = await post(
    `${orderPath()}/payments`,
    {
      method: 'CASH',
      amount: money(amount),
      expected_total: summary.summary.total,
      note: `QA TEST ONLY - ${runId}`,
    },
    201,
  );

  check(
    paid.payment?.status === 'SUCCEEDED' &&
    validId(paid.payment.id) &&
    paid.order_status === 'PAID' &&
    cents(paid.summary.remaining) === 0n,
    'CASH_PAYMENT_NOT_CONFIRMED',
  );

  report.payment_id = paid.payment.id;
  report.payments_created = 1;

  const paidOrder = await orderDetail();
  const paidSummary = await paymentSummary();

  check(
    paidOrder.status === 'PAID' &&
    paidSummary.payments.length === 1 &&
    paidSummary.payments[0].id === paid.payment.id &&
    cents(paidOrder.total) === amount,
    'PAID_STATE_NOT_PERSISTED',
  );

  report.fixture_paid = true;
  report.fixture_total = money(amount);

  log('PAID_FIXTURE_VERIFIED', {
    order_id: orderId,
    payment_method: 'CASH',
    status: 'PAID',
  });

  // ----------------------------------------------------------
  // ERP isolation checks BEFORE closing the order.
  // ----------------------------------------------------------

  stage('VERIFY_ERP_ISOLATION');

  check(
    vnDate() === date,
    'BLOCKED_DATE_ROLLOVER',
  );

  await verifyBuild();

  const salesA = await collectSales(
    authA,
    dates,
  );

  const salesB = await collectSales(
    authB,
    dates,
  );

  report.sales_a = salesA.length;
  report.sales_b = salesB.length;

  const idsA = new Set(
    salesA.map(row => row.order_id),
  );

  const idsB = new Set(
    salesB.map(row => row.order_id),
  );

  const overlap = [...idsA].filter(
    id => idsB.has(id),
  );

  report.overlapping_order_ids =
    overlap.length;

  const ownedSalesB = salesB.filter(
    row => row.order_id === orderId,
  );

  report.fixture_sale_in_a =
    idsA.has(orderId);

  report.fixture_sale_in_b =
    ownedSalesB.length === 1;

  if (ownedSalesB.length === 1) {
    report.fixture_sale_total_matched =
      cents(ownedSalesB[0].total) === amount;
  }

  if (
    overlap.length > 0 ||
    report.fixture_sale_in_a
  ) {
    result('ERP-XO-003', 'FAIL', {
      overlap_count: overlap.length,
      fixture_in_wrong_outlet:
        report.fixture_sale_in_a,
    });

  } else if (
    salesA.length > 0 &&
    ownedSalesB.length === 1 &&
    report.fixture_sale_total_matched
  ) {
    result('ERP-XO-003', 'PASS', {
      overlap_count: 0,
      fixture_in_owner_outlet: true,
    });
  }

  // A-owned sales: sample up to three currently visible orders.

  let aOwnPassed = 0;
  let aCrossPassed = 0;
  let aCrossFailed = false;

  const sampleA = [...idsA].slice(0, 3);

  for (const id of sampleA) {
    const own = await readStatus(
      authA,
      id,
    );

    if (own === 200) {
      aOwnPassed++;

      const cross = await readStatus(
        authB,
        id,
      );

      if (cross === 404) {
        aCrossPassed++;
      } else if (cross === 200) {
        aCrossFailed = true;
      }

      log('A_CONTROL', {
        owner_http: own,
        cross_http: cross,
      });
    }
  }

  result(
    'ERP-XO-004',
    sampleA.length > 0 &&
      aOwnPassed === sampleA.length
      ? 'PASS'
      : 'BLOCKED',
  );

  result(
    'ERP-XO-005',
    aCrossFailed
      ? 'FAIL'
      : sampleA.length > 0 &&
        aCrossPassed === sampleA.length
        ? 'PASS'
        : 'BLOCKED',
  );

  // B-owned positive control is our actual paid fixture.

  const bOwnerHTTP = await readStatus(
    authB,
    orderId,
  );

  const bCrossHTTP = await readStatus(
    authA,
    orderId,
  );

  report.b_owner_http = bOwnerHTTP;
  report.b_cross_http = bCrossHTTP;

  result(
    'ERP-XO-006',
    bOwnerHTTP === 200
      ? 'PASS'
      : 'BLOCKED',
  );

  result(
    'ERP-XO-007',
    bOwnerHTTP === 200 &&
      bCrossHTTP === 200
      ? 'FAIL'
      : bOwnerHTTP === 200 &&
        bCrossHTTP === 404
        ? 'PASS'
        : 'BLOCKED',
    {
      owner_http: bOwnerHTTP,
      cross_http: bCrossHTTP,
    },
  );

  log('ISOLATION_SNAPSHOT', {
    sales_a: report.sales_a,
    sales_b: report.sales_b,
    overlap: report.overlapping_order_ids,
    fixture_in_a: report.fixture_sale_in_a,
    fixture_in_b: report.fixture_sale_in_b,
    total_matched: report.fixture_sale_total_matched,
  });

} catch (error) {
  const reason = String(error.message || '');

  report.failure_stage = report.stage;

  report.failure_reason =
    /^[A-Z0-9_]+$/.test(reason)
      ? reason
      : 'RUNNER_OR_ENVIRONMENT_ERROR';

  log('EXECUTION_STOPPED', {
    stage: report.failure_stage,
    reason: report.failure_reason,
  });

} finally {
  if (api && authB && areaAttempted) {
    try {
      stage('CLEANUP');

      await cleanup();

    } catch {
      report.cleanup = 'PENDING_MANUAL';

      log('MANUAL_CLEANUP_REQUIRED', {
        area_name: AREA_NAME,
        table_code: TABLE_CODE,
        area_id: areaId || null,
        table_id: tableId || null,
        session_id: sessionId || null,
        order_id: orderId || null,
        last_mutation: lastMutation || null,
        uncertain_mutation: uncertainMutation,
      });
    }
  }

  if (api) {
    try {
      report.build_after = await verifyBuild();

      report.build_stable =
        report.build_before === SHA &&
        report.build_after === SHA;

      if (baseline && report.cleanup === 'PASS') {
        report.foreign_layout_unchanged =
          await foreignSnapshot() === baseline;
      }

    } catch {
      report.build_stable = false;
    }

    await api.dispose().catch(() => {});
  }

  const values = Object.values(
    report.results,
  );

  report.passed = values.filter(
    value => value === 'PASS',
  ).length;

  report.failed = values.filter(
    value => value === 'FAIL',
  ).length;

  report.blocked = values.filter(
    value => value === 'BLOCKED',
  ).length;

  const accepted =
    report.passed === 7 &&
    !report.failure_reason &&
    report.fixture_paid &&
    report.fixture_closed &&
    report.fixture_sale_in_b === true &&
    report.fixture_sale_in_a === false &&
    report.fixture_sale_total_matched === true &&
    report.orders_created === 1 &&
    report.payments_created === 1 &&
    report.outlet_a_business_mutations === 0 &&
    report.unexpected_writes === 0 &&
    report.active_kitchen_tickets === 0 &&
    report.cleanup === 'PASS' &&
    report.foreign_layout_unchanged &&
    report.build_stable &&
    !uncertainMutation;

  report.accepted = accepted;

  if (accepted) {
    report.verdict = 'PASS';

  } else if (
    report.build_stable &&
    report.failed > 0
  ) {
    report.verdict = 'FAIL';

  } else {
    report.verdict = 'BLOCKED';
  }

  save();

  console.log('');
  console.log(
    '===== ERP CROSS-OUTLET FUNCTIONAL RESULT =====',
  );

  for (const [id, verdict] of Object.entries(
    report.results,
  )) {
    console.log(`${id}: ${verdict}`);
  }

  console.log('ERP-013:', report.verdict);

  console.log(
    'Failure reason:',
    report.failure_reason || 'NONE',
  );

  console.log('PASS:', `${report.passed}/7`);
  console.log('FAIL:', report.failed);
  console.log('BLOCKED:', report.blocked);

  console.log('Sales A:', report.sales_a ?? null);
  console.log('Sales B:', report.sales_b ?? null);

  console.log(
    'Overlapping order IDs:',
    report.overlapping_order_ids ?? null,
  );

  console.log(
    'B fixture present in ERP B:',
    report.fixture_sale_in_b ?? null,
  );

  console.log(
    'B fixture present in ERP A:',
    report.fixture_sale_in_a ?? null,
  );

  console.log(
    'B owner HTTP:',
    report.b_owner_http ?? null,
  );

  console.log(
    'A cross HTTP:',
    report.b_cross_http ?? null,
  );

  console.log('Orders created:', report.orders_created);
  console.log('Payments created:', report.payments_created);

  console.log('Fixture PAID:', report.fixture_paid);
  console.log('Fixture CLOSED:', report.fixture_closed);

  console.log(
    'Outlet A business mutations:',
    report.outlet_a_business_mutations,
  );

  console.log(
    'Outlet B business mutations:',
    report.outlet_b_business_mutations,
  );

  console.log(
    'Active fixture kitchen tickets:',
    report.active_kitchen_tickets,
  );

  console.log(
    'Unexpected writes:',
    report.unexpected_writes,
  );

  console.log(
    'Foreign layout unchanged:',
    report.foreign_layout_unchanged,
  );

  console.log(
    'Build stable:',
    report.build_stable,
  );

  console.log('Cleanup:', report.cleanup);
  console.log('Accepted:', report.accepted);
  console.log('Evidence:', output);

  process.exitCode = report.accepted ? 0 : 1;
}
