import { request } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const BASE = 'https://staging.novapos.io.vn';
const SHA = '55ee116d203d9738048d9078721115c3ddf353c7';
const OUTLET = 'bf3373d1-afba-406a-8b5c-edbe5b076a67';
const STAFF = '250ddb13-ee22-4f92-8546-70980e17ac29';

const runId = randomUUID().slice(0, 8);
const AREA_NAME = `QA-EXPO-${runId}`;

const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const outputDir = 'D:/POS_SYSTEM_QA/evidence/AFG_POS';

mkdirSync(outputDir, { recursive: true });

const output = resolve(
  outputDir,
  `EXPEDITOR_STAGING_FUNCTIONAL_${stamp}.json`,
);

const RANK = {
  RUSH: 0,
  VIP: 1,
  ALLERGY: 2,
  NORMAL: 3,
};

// Send NORMAL groups first, RUSH group last.
const fixtures = [
  {
    label: 'B',
    code: `EXPO-B-${runId}`,
    x: 0,
    y: 0,
    priorities: ['NORMAL'],
    expectedState: 'IN_PROGRESS',
    expectedReady: 0,
    items: [],
  },
  {
    label: 'C',
    code: `EXPO-C-${runId}`,
    x: 3,
    y: 0,
    priorities: ['NORMAL'],
    expectedState: 'ALL_READY',
    expectedReady: 1,
    items: [],
  },
  {
    label: 'A',
    code: `EXPO-A-${runId}`,
    x: 0,
    y: 3,
    priorities: ['NORMAL', 'ALLERGY', 'RUSH', 'VIP'],
    expectedState: 'PARTIAL_READY',
    expectedReady: 1,
    items: [],
  },
];

const report = {
  suite: 'Expeditor Staging Functional Regression',
  runner_version: 'V1',
  expected_sha: SHA,
  outlet_id: OUTLET,
  area_name: AREA_NAME,
  area_id: null,
  fixtures,

  stage: 'INITIALIZATION',

  results: {
    'EXPO-API-003': 'BLOCKED',
    'EXPO-API-004': 'BLOCKED',
    'EXPO-API-005': 'BLOCKED',
  },

  orders_created: 0,
  payments_created: 0,
  business_mutation_requests: 0,
  unexpected_writes: 0,
  external_bank_transactions: 0,

  owned_groups: 0,
  owned_items: 0,
  actual_group_order: [],
  expected_group_order: ['A', 'B', 'C'],

  active_fixture_kitchen_tickets: null,
  remaining_expeditor_groups: null,
  foreign_layout_unchanged: false,
  uncertain_mutation: false,
  build_stable: false,

  cleanup: 'NOT_REQUIRED',
  accepted: false,
  timeline: [],
};

let api;
let token;
let profile;
let areaId;
let menuItem;

let baseline;
let areaAttempted = false;
let uncertainMutation = false;
let lastMutation = null;

const executedWrites = new Set();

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
    `[EXPO-STG] ${kind} ${JSON.stringify(fields)}`,
  );

  save();
}

function stage(name) {
  report.stage = name;
  log('STAGE', { name });
}

function check(condition, code) {
  if (!condition) throw new Error(code);
}

function validId(value) {
  return typeof value === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
      .test(value);
}

function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function cents(value) {
  const raw = String(value);

  check(
    /^\d+(?:\.\d+)?$/.test(raw),
    'INVALID_MONEY',
  );

  const [whole, fraction = ''] = raw.split('.');

  check(
    !/[1-9]/.test(fraction.slice(2)),
    'INVALID_MONEY_PRECISION',
  );

  return BigInt(whole) * 100n +
    BigInt(fraction.padEnd(2, '0').slice(0, 2));
}

function money(value) {
  return `${value / 100n}.` +
    String(value % 100n).padStart(2, '0');
}

function record(id, verdict, details = {}) {
  report.results[id] = verdict;

  log('CHECKPOINT', {
    id,
    verdict,
    ...details,
  });
}

async function http(method, path, data, auth = true) {
  check(
    path.startsWith('/') && !path.startsWith('//'),
    'BLOCKED_INVALID_PATH',
  );

  return api.fetch(path, {
    method,
    headers: {
      'Cache-Control': 'no-cache',
      ...(auth && token
        ? { Authorization: `Bearer ${token}` }
        : {}),
      ...(method !== 'GET'
        ? { 'Idempotency-Key': randomUUID() }
        : {}),
    },
    ...(data === undefined ? {} : { data }),
    maxRetries: 0,
    maxRedirects: 0,
    failOnStatusCode: false,
    timeout: 20000,
  });
}

async function get(path, auth = true) {
  const response = await http(
    'GET', path, undefined, auth,
  );

  check(
    response.status() === 200,
    `GET_HTTP_${response.status()}`,
  );

  return response.json();
}

async function rows(path) {
  const body = await get(path);
  check(Array.isArray(body), 'INVALID_ARRAY_RESPONSE');
  return body;
}

async function verifyBuild() {
  const version = await get('/version', false);

  check(
    version.commit === SHA &&
    version.environment === 'staging',
    'BLOCKED_BUILD_CHANGED',
  );

  return version.commit;
}

const tables = () => rows('/api/v1/tables');
const areas = () => rows('/api/v1/areas');
const expeditor = () => rows('/api/v1/kitchen/expeditor');

function orderPath(f) {
  check(
    fixtures.includes(f) && validId(f.orderId),
    'OWNED_ORDER_REQUIRED',
  );

  return `/api/v1/orders/${f.orderId}`;
}

async function detail(f) {
  const order = await get(orderPath(f));

  check(
    order.id === f.orderId &&
    order.table_session_id === f.sessionId,
    'ORDER_OWNERSHIP_MISMATCH',
  );

  return order;
}

async function ownedArea() {
  const area = (await areas()).find(
    row => row.id === areaId,
  );

  check(
    area?.name === AREA_NAME,
    'OWNED_AREA_MISMATCH',
  );

  return area;
}

async function ownedTable(f) {
  check(
    fixtures.includes(f) && validId(f.tableId),
    'OWNED_TABLE_REQUIRED',
  );

  const all = await tables();

  const matches = all.filter(
    row => row.id === f.tableId || row.code === f.code,
  );

  check(
    matches.length === 1,
    'OWNED_TABLE_NOT_UNIQUE',
  );

  const row = matches[0];

  check(
    row.id === f.tableId &&
    row.code === f.code &&
    row.area_id === areaId &&
    row.seats === 2 &&
    row.merged_into_table_id === null,
    'OWNED_TABLE_MISMATCH',
  );

  return row;
}

async function foreignSnapshot() {
  const ownedIds = new Set(
    fixtures.map(f => f.tableId).filter(Boolean),
  );

  return JSON.stringify({
    tables: (await tables())
      .filter(row => !ownedIds.has(row.id))
      .map(row => ({
        id: row.id,
        code: row.code,
        area_id: row.area_id,
        seats: row.seats,
        shape: row.shape,
        rotated: row.rotated,
        pos_x: row.pos_x,
        pos_y: row.pos_y,
        merged_into_table_id: row.merged_into_table_id,
      }))
      .sort((a, b) => a.id.localeCompare(b.id)),

    areas: (await areas())
      .filter(row => row.id !== areaId)
      .map(row => ({
        id: row.id,
        name: row.name,
        sort_order: row.sort_order,
        cols: row.cols,
        rows: row.rows,
        decor: row.decor,
        is_active: row.is_active,
      }))
      .sort((a, b) => a.id.localeCompare(b.id)),
  });
}

// ============================================================
// WRITE GUARD
// ============================================================

function allowedWrite(method, path, data) {
  if (
    method === 'POST' &&
    path === '/api/v1/areas'
  ) {
    return data?.name === AREA_NAME && !areaId;
  }

  if (
    method === 'POST' &&
    path === '/api/v1/tables'
  ) {
    return validId(areaId) &&
      data?.area_id === areaId &&
      fixtures.some(f =>
        !f.tableId &&
        f.code === data.code &&
        data.seats === 2 &&
        data.shape === 'RECT' &&
        data.pos_x === f.x &&
        data.pos_y === f.y
      );
  }

  if (
    method === 'PATCH' &&
    validId(areaId) &&
    path === `/api/v1/areas/${areaId}`
  ) {
    return data?.is_active === false &&
      Object.keys(data).length === 1;
  }

  for (const f of fixtures) {
    if (validId(f.tableId)) {
      if (
        method === 'POST' &&
        path === `/api/v1/tables/${f.tableId}/open-session`
      ) {
        return !f.sessionId && data?.guest_count === 1;
      }

      if (
        method === 'POST' &&
        path === `/api/v1/tables/${f.tableId}/mark-clean`
      ) {
        return true;
      }

      if (
        method === 'PATCH' &&
        path === `/api/v1/tables/${f.tableId}`
      ) {
        return data?.is_active === false &&
          Object.keys(data).length === 1;
      }
    }

    if (
      method === 'POST' &&
      path === '/api/v1/orders' &&
      validId(f.sessionId) &&
      data?.table_session_id === f.sessionId &&
      !f.orderId
    ) {
      return true;
    }

    if (method !== 'POST' || !validId(f.orderId)) {
      continue;
    }

    const root = `/api/v1/orders/${f.orderId}`;

    if (path === `${root}/items`) {
      return f.items.length === 0 &&
        Array.isArray(data?.items) &&
        data.items.length === f.priorities.length &&
        data.items.every((item, i) =>
          item.menu_item_id === menuItem.id &&
          item.quantity === 1 &&
          item.priority === f.priorities[i] &&
          item.note === `EXPO-QA-${runId}-${f.label}-${i}`
        );
    }

    if ([
      `${root}/send-to-kitchen`,
      `${root}/request-billing`,
      `${root}/close`,
    ].includes(path)) {
      return true;
    }

    if (path === `${root}/payments`) {
      return data?.method === 'CASH' &&
        !f.paymentId &&
        report.payments_created < 3;
    }

    if (f.items.some(item =>
      validId(item.id) &&
      [
        `${root}/items/${item.id}/mark-ready`,
        `${root}/items/${item.id}/pickup`,
        `${root}/items/${item.id}/served`,
      ].includes(path)
    )) {
      return true;
    }
  }

  return false;
}

async function mutate(method, path, data, expected) {
  check(
    process.env.EXPO_STAGING_WRITE_APPROVED === 'true' &&
    profile?.outlet_id === OUTLET &&
    profile?.id === STAFF,
    'BLOCKED_WRITE_APPROVAL_OR_SCOPE',
  );

  check(
    !uncertainMutation,
    'BLOCKED_UNCERTAIN_MUTATION',
  );

  await verifyBuild();

  if (!allowedWrite(method, path, data)) {
    report.unexpected_writes++;
    throw new Error('BLOCKED_UNEXPECTED_WRITE');
  }

  // Creation endpoints may be called once per unique fixture.
  const uniqueKey = JSON.stringify([
    method, path, data ?? null,
  ]);

  check(
    !executedWrites.has(uniqueKey),
    'BLOCKED_DUPLICATE_MUTATION',
  );

  executedWrites.add(uniqueKey);

  lastMutation = { method, path };
  report.last_mutation = lastMutation;
  report.business_mutation_requests++;

  save();

  try {
    const response = await http(method, path, data);

    log('MUTATION', {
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
    uncertainMutation = true;
    report.uncertain_mutation = true;
    save();
    throw error;
  }
}

const post = (path, data, expected = 200) =>
  mutate('POST', path, data, expected);

// ============================================================
// FIXTURE SETUP
// ============================================================

async function createFixture(f) {
  f.tableAttempted = true;

  const table = await post(
    '/api/v1/tables',
    {
      code: f.code,
      area_id: areaId,
      seats: 2,
      shape: 'RECT',
      rotated: false,
      pos_x: f.x,
      pos_y: f.y,
    },
    201,
  );

  check(
    validId(table.id) &&
    table.code === f.code &&
    table.area_id === areaId,
    'TABLE_CREATION_MISMATCH',
  );

  f.tableId = table.id;
  save();

  const initial = await ownedTable(f);

  check(
    initial.status === 'AVAILABLE' &&
    initial.current_session_id === null &&
    initial.ready_items === 0 &&
    initial.ordered_items === 0,
    'FIXTURE_TABLE_NOT_EMPTY',
  );

  f.sessionAttempted = true;

  const session = await post(
    `/api/v1/tables/${f.tableId}/open-session`,
    { guest_count: 1 },
    201,
  );

  check(
    validId(session.id) &&
    session.table_id === f.tableId &&
    session.status === 'OPEN',
    'SESSION_CREATION_MISMATCH',
  );

  f.sessionId = session.id;
  save();

  f.orderAttempted = true;

  const order = await post(
    '/api/v1/orders',
    { table_session_id: f.sessionId },
    201,
  );

  check(
    validId(order.id) &&
    order.table_session_id === f.sessionId,
    'ORDER_CREATION_MISMATCH',
  );

  f.orderId = order.id;
  report.orders_created++;
  save();

  const lines = f.priorities.map((priority, i) => ({
    menu_item_id: menuItem.id,
    quantity: 1,
    priority,
    note: `EXPO-QA-${runId}-${f.label}-${i}`,
  }));

  const added = await post(
    `${orderPath(f)}/items`,
    { items: lines },
    201,
  );

  check(
    Array.isArray(added.items) &&
    added.items.length === lines.length,
    'ORDER_ITEM_COUNT_MISMATCH',
  );

  f.items = lines.map(line => {
    const matches = added.items.filter(
      item => item.note === line.note,
    );

    check(
      matches.length === 1 &&
      validId(matches[0].id) &&
      matches[0].menu_item_id === menuItem.id &&
      matches[0].quantity === 1 &&
      matches[0].priority === line.priority,
      'ORDER_ITEM_IDENTITY_MISMATCH',
    );

    return {
      id: matches[0].id,
      note: line.note,
      priority: line.priority,
      quantity: 1,
      expectedStatus: 'SENT',
    };
  });

  check(
    new Set(f.items.map(i => i.id)).size === f.items.length,
    'DUPLICATE_OWNED_ITEM_ID',
  );

  save();

  const sent = await post(
    `${orderPath(f)}/send-to-kitchen`,
  );

  check(
    sent.kitchen_queue_entries_created === f.items.length,
    'QUEUE_COUNT_MISMATCH',
  );

  // Independent queued_at baseline, before READY transition.
  const queue = await rows(
    '/api/v1/kitchen/queue?status=QUEUED',
  );

  const own = queue.filter(
    row => row.order_id === f.orderId,
  );

  check(
    own.length === f.items.length,
    'OWNED_QUEUE_COUNT_MISMATCH',
  );

  for (const item of f.items) {
    const matches = own.filter(
      row => row.order_item_id === item.id,
    );

    check(
      matches.length === 1 &&
      matches[0].priority === item.priority &&
      matches[0].status === 'QUEUED' &&
      Number.isFinite(Date.parse(matches[0].queued_at)),
      'OWNED_QUEUE_IDENTITY_MISMATCH',
    );

    item.queuedAt = matches[0].queued_at;
  }

  f.oldestQueuedAt = Math.min(
    ...f.items.map(item => Date.parse(item.queuedAt)),
  );

  log('FIXTURE_SENT', {
    label: f.label,
    table: f.code,
    items: f.items.length,
    oldest_queued_at: new Date(
      f.oldestQueuedAt,
    ).toISOString(),
  });

  // Ensure B and C are sent at distinguishable times.
  await delay(350);
}

async function markReady(f, item) {
  check(
    f.items.includes(item),
    'OWNED_ITEM_REQUIRED',
  );

  const current = await detail(f);

  const row = current.items.find(
    value => value.id === item.id,
  );

  check(
    row?.status === 'SENT',
    'ITEM_NOT_SENT_BEFORE_READY',
  );

  await post(
    `${orderPath(f)}/items/${item.id}/mark-ready`,
  );

  item.expectedStatus = 'READY';

  const confirmed = await detail(f);

  check(
    confirmed.items.find(
      value => value.id === item.id,
    )?.status === 'READY',
    'READY_NOT_PERSISTED',
  );
}

// ============================================================
// EXPEDITOR ASSERTIONS
// ============================================================

async function verifyExpeditor() {
  const snapshot = await expeditor();

  const owned = snapshot.filter(group =>
    fixtures.some(f =>
      f.sessionId === group.table_session_id
    ),
  );

  report.owned_groups = owned.length;
  report.owned_items = owned.reduce(
    (n, group) =>
      n + (Array.isArray(group.items) ? group.items.length : 0),
    0,
  );

  report.actual_group_order = owned.map(group =>
    fixtures.find(
      f => f.sessionId === group.table_session_id,
    )?.label,
  );

  // Record only owned fixture data.
  report.expeditor_snapshot = owned;

  save();

  const findGroup = f =>
    owned.find(
      group => group.table_session_id === f.sessionId,
    );

  // EXPO-API-003: exact fixture grouping and state counts.
  let groupingOK = owned.length === 3;

  for (const f of fixtures) {
    const matches = owned.filter(
      g => g.table_session_id === f.sessionId,
    );

    const group = matches[0];

    const ready = Array.isArray(group?.items)
      ? group.items.filter(
          item => item.status === 'READY',
        ).length
      : -1;

    const ok =
      matches.length === 1 &&
      group.table_code === f.code &&
      Array.isArray(group.items) &&
      group.total === f.items.length &&
      group.items.length === f.items.length &&
      group.ready_count === f.expectedReady &&
      ready === f.expectedReady &&
      group.state === f.expectedState;

    groupingOK = groupingOK && Boolean(ok);

    log('GROUP_CHECK', {
      label: f.label,
      expected_state: f.expectedState,
      actual_state: group?.state ?? null,
      expected_ready: f.expectedReady,
      actual_ready: group?.ready_count ?? null,
      expected_total: f.items.length,
      actual_total: group?.total ?? null,
      matched: Boolean(ok),
    });
  }

  record(
    'EXPO-API-003',
    groupingOK ? 'PASS' : 'FAIL',
  );

  // EXPO-API-004: priority and independent time ordering.
  const a = fixtures.find(f => f.label === 'A');
  const b = fixtures.find(f => f.label === 'B');
  const c = fixtures.find(f => f.label === 'C');

  const tieExercised =
    Number.isFinite(b.oldestQueuedAt) &&
    Number.isFinite(c.oldestQueuedAt) &&
    b.oldestQueuedAt < c.oldestQueuedAt;

  report.equal_priority_distinct_time_exercised =
    tieExercised;

  if (!groupingOK || !tieExercised) {
    record('EXPO-API-004', 'BLOCKED', {
      reason: !groupingOK
        ? 'GROUPING_PRECONDITION_FAILED'
        : 'DISTINCT_TIE_TIMESTAMPS_NOT_ESTABLISHED',
    });

  } else {
    let priorityOK =
      JSON.stringify(report.actual_group_order) ===
      JSON.stringify(['A', 'B', 'C']);

    for (const f of fixtures) {
      const group = findGroup(f);

      const expectedPriorities = [...f.priorities]
        .sort((x, y) => RANK[x] - RANK[y]);

      const actualPriorities =
        group.items.map(item => item.priority);

      const matches =
        JSON.stringify(actualPriorities) ===
          JSON.stringify(expectedPriorities) &&
        group.top_priority === expectedPriorities[0] &&
        Date.parse(group.oldest_queued_at) ===
          f.oldestQueuedAt;

      priorityOK = priorityOK && matches;

      log('PRIORITY_CHECK', {
        label: f.label,
        expected_priorities: expectedPriorities,
        actual_priorities: actualPriorities,
        top_priority: group.top_priority,
        independent_time_matched:
          Date.parse(group.oldest_queued_at) ===
          f.oldestQueuedAt,
        matched: matches,
      });
    }

    record(
      'EXPO-API-004',
      priorityOK ? 'PASS' : 'FAIL',
      {
        expected_order: ['A', 'B', 'C'],
        actual_order: report.actual_group_order,
        tie_break_exercised: tieExercised,
        rush_group_sent_last:
          a.oldestQueuedAt > c.oldestQueuedAt,
      },
    );
  }

  // EXPO-API-005: all identities, quantities, names,
  // priorities, notes and states match owned orders.
  let dataOK = owned.length === 3;
  const seenSessions = new Set();
  const seenItems = new Set();

  for (const f of fixtures) {
    const group = findGroup(f);

    if (!group || !Array.isArray(group.items)) {
      dataOK = false;
      continue;
    }

    if (
      !validId(group.table_session_id) ||
      seenSessions.has(group.table_session_id) ||
      group.table_code !== f.code ||
      group.items.length !== f.items.length
    ) {
      dataOK = false;
    }

    seenSessions.add(group.table_session_id);

    for (const row of group.items) {
      const item = f.items.find(
        value => value.id === row.order_item_id,
      );

      const matches =
        Boolean(item) &&
        validId(row.order_item_id) &&
        validId(row.order_id) &&
        row.order_id === f.orderId &&
        row.menu_item_name === menuItem.name &&
        row.quantity === item.quantity &&
        row.priority === item.priority &&
        row.note === item.note &&
        row.status === item.expectedStatus &&
        !seenItems.has(row.order_item_id);

      if (!matches) dataOK = false;

      seenItems.add(row.order_item_id);

      log('ITEM_DATA_CHECK', {
        label: f.label,
        priority: row.priority,
        status: row.status,
        matched: Boolean(matches),
      });
    }
  }

  // Check fixture identities also appear exactly once
  // in the entire response, including non-fixture groups.
  for (const f of fixtures) {
    for (const item of f.items) {
      const occurrences = snapshot.flatMap(
        group => Array.isArray(group.items) ? group.items : [],
      ).filter(
        row => row.order_item_id === item.id,
      ).length;

      if (occurrences !== 1) dataOK = false;
    }
  }

  dataOK = dataOK &&
    seenSessions.size === 3 &&
    seenItems.size === 6;

  record(
    'EXPO-API-005',
    dataOK ? 'PASS' : 'FAIL',
    {
      unique_sessions: seenSessions.size,
      unique_items: seenItems.size,
    },
  );
}

// ============================================================
// COMPLETE APPROVED BUSINESS LIFECYCLE
// ============================================================

async function finishOrder(f) {
  check(
    !uncertainMutation &&
    validId(f.orderId),
    'BLOCKED_UNCERTAIN_ORDER',
  );

  const table = await ownedTable(f);

  check(
    table.current_session_id === f.sessionId,
    'SESSION_CHANGED_BEFORE_COMPLETION',
  );

  const order = await detail(f);

  check(
    Array.isArray(order.items) &&
    order.items.length === f.items.length &&
    order.items.every(row =>
      f.items.some(item => item.id === row.id) &&
      ['SENT', 'READY'].includes(row.status)
    ),
    'ORDER_CHANGED_BEFORE_COMPLETION',
  );

  for (const item of f.items) {
    let current = await detail(f);

    let row = current.items.find(
      value => value.id === item.id,
    );

    if (row?.status === 'SENT') {
      await markReady(f, item);

      current = await detail(f);

      row = current.items.find(
        value => value.id === item.id,
      );
    }

    check(
      row?.status === 'READY',
      'ITEM_NOT_READY_FOR_PICKUP',
    );

    await post(
      `${orderPath(f)}/items/${item.id}/pickup`,
    );

    await post(
      `${orderPath(f)}/items/${item.id}/served`,
    );
  }

  const served = await detail(f);

  check(
    served.status === 'SERVED' &&
    served.items.every(item => item.status === 'SERVED'),
    'ORDER_NOT_FULLY_SERVED',
  );

  const bill = await post(
    `${orderPath(f)}/request-billing`,
  );

  check(
    bill.status === 'BILLING',
    'ORDER_NOT_BILLING',
  );

  const summary = await get(
    `${orderPath(f)}/payments`,
  );

  check(
    summary.order_id === f.orderId &&
    summary.order_status === 'BILLING' &&
    Array.isArray(summary.payments) &&
    summary.payments.length === 0 &&
    cents(summary.summary.pending) === 0n,
    'PAYMENT_PRECONDITION_MISMATCH',
  );

  const amount = cents(summary.summary.remaining);
  const billingOrder = await detail(f);

  check(
    amount > 0n &&
    amount === cents(summary.summary.total) &&
    amount === cents(billingOrder.total) &&
    billingOrder.status === 'BILLING',
    'PAYMENT_AMOUNT_MISMATCH',
  );

  const paid = await post(
    `${orderPath(f)}/payments`,
    {
      method: 'CASH',
      amount: money(amount),
      expected_total: summary.summary.total,
      note: `EXPO QA TEST ONLY - ${runId}-${f.label}`,
    },
    201,
  );

  check(
    validId(paid.payment?.id) &&
    paid.payment.status === 'SUCCEEDED' &&
    paid.order_status === 'PAID' &&
    cents(paid.summary.remaining) === 0n,
    'CASH_PAYMENT_NOT_CONFIRMED',
  );

  f.paymentId = paid.payment.id;
  f.paymentTotal = money(amount);

  report.payments_created++;

  save();

  const persisted = await detail(f);

  const paymentCheck = await get(
    `${orderPath(f)}/payments`,
  );

  check(
    persisted.status === 'PAID' &&
    paymentCheck.order_id === f.orderId &&
    paymentCheck.payments.length === 1 &&
    paymentCheck.payments[0].id === f.paymentId &&
    cents(paymentCheck.summary.remaining) === 0n,
    'PAYMENT_NOT_PERSISTED',
  );

  f.paid = true;

  await post(`${orderPath(f)}/close`);

  check(
    (await detail(f)).status === 'CLOSED',
    'ORDER_NOT_CLOSED',
  );

  f.closed = true;

  log('ORDER_LIFECYCLE_COMPLETE', {
    label: f.label,
    paid: true,
    closed: true,
    payment_method: 'CASH',
  });
}

// ============================================================
// SAFE CLEANUP
// ============================================================

async function cleanup() {
  if (!areaAttempted) return;

  report.cleanup = 'PENDING_MANUAL';

  check(
    !uncertainMutation && validId(areaId),
    'MANUAL_RECONCILIATION_REQUIRED',
  );

  await verifyBuild();

  const contained = (await tables()).filter(
    row => row.area_id === areaId,
  );

  check(
    contained.every(row =>
      fixtures.some(f =>
        f.tableId === row.id && f.code === row.code
      )
    ),
    'FOREIGN_TABLE_PREVENTS_CLEANUP',
  );

  for (const f of fixtures) {
    check(
      (!f.tableAttempted || validId(f.tableId)) &&
      (!f.sessionAttempted || validId(f.sessionId)) &&
      (!f.orderAttempted || validId(f.orderId)),
      'UNCONFIRMED_FIXTURE_CREATION',
    );

    if (!f.tableId || f.inactive) continue;

    // Cleanup must not create payments.
    if (f.sessionId) {
      check(
        validId(f.orderId),
        'OPEN_SESSION_REQUIRES_MANUAL_CLEANUP',
      );

      let order = await detail(f);

      if (order.status === 'PAID' && f.paid && f.paymentId) {
        await post(`${orderPath(f)}/close`);
        order = await detail(f);
      }

      check(
        order.status === 'CLOSED',
        'UNPAID_ORDER_REQUIRES_MANUAL_CLEANUP',
      );

      f.closed = true;

      for (const status of ['QUEUED', 'IN_PROGRESS']) {
        const queue = await rows(
          `/api/v1/kitchen/queue?status=${status}`,
        );

        check(
          !queue.some(row => row.order_id === f.orderId),
          'ACTIVE_TICKET_PREVENTS_CLEANUP',
        );
      }
    }

    let table = await ownedTable(f);

    if (table.status === 'CLEANING' && f.closed) {
      await post(
        `/api/v1/tables/${f.tableId}/mark-clean`,
      );

      table = await ownedTable(f);
    }

    check(
      table.status === 'AVAILABLE' &&
      table.current_session_id === null,
      'TABLE_NOT_SAFE_TO_DEACTIVATE',
    );

    await mutate(
      'PATCH',
      `/api/v1/tables/${f.tableId}`,
      { is_active: false },
      200,
    );

    check(
      !(await tables()).some(row => row.id === f.tableId),
      'TABLE_DEACTIVATION_FAILED',
    );

    f.inactive = true;

    log('TABLE_CLEANUP_PASS', {
      label: f.label,
      code: f.code,
    });
  }

  check(
    (await ownedArea()).table_count === 0 &&
    !(await tables()).some(row => row.area_id === areaId),
    'AREA_NOT_EMPTY',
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
  stage('PREFLIGHT');

  check(
    process.env.EXPO_STAGING_WRITE_APPROVED === 'true',
    'BLOCKED_WRITE_APPROVAL_REQUIRED',
  );

  const username = process.env.EXPO_QA_USERNAME;
  const password = process.env.EXPO_QA_PASSWORD;

  check(
    username === 'qa3_admin' && password,
    'BLOCKED_MISSING_APPROVED_CREDENTIALS',
  );

  api = await request.newContext({
    baseURL: BASE,
    timeout: 20000,
  });

  report.build_before = await verifyBuild();

  check(
    (await get('/health', false)).status === 'ok',
    'BLOCKED_STAGING_HEALTH',
  );

  const login = await http(
    'POST',
    '/api/v1/auth/login',
    { username, password },
    false,
  );

  check(
    login.status() === 200,
    `BLOCKED_LOGIN_HTTP_${login.status()}`,
  );

  const auth = await login.json();

  check(
    typeof auth.access_token === 'string' &&
    auth.access_token.length > 0,
    'BLOCKED_TOKEN_MISSING',
  );

  token = auth.access_token;

  profile = await get('/api/v1/auth/me');

  check(
    profile.username === 'qa3_admin' &&
    profile.id === STAFF &&
    profile.outlet_id === OUTLET &&
    profile.role === 'SUPERVISOR' &&
    auth.staff?.id === STAFF &&
    Array.isArray(profile.permissions),
    'BLOCKED_AUTH_SCOPE',
  );

  for (const permission of [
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
  ]) {
    check(
      profile.permissions.includes(permission),
      `BLOCKED_PERMISSION_${permission}`,
    );
  }

  const stations = await rows('/api/v1/kitchen/stations');

  const active = new Set(
    stations.filter(
      row => row.is_active === true,
    ).map(row => row.id),
  );

  const menu = await rows('/api/v1/menu?available_only=true');

  const candidates = menu.filter(row =>
    validId(row.id) &&
    row.is_available === true &&
    active.has(row.station_id) &&
    typeof row.name === 'string' &&
    row.name.length > 0 &&
    Number.isFinite(Number(row.price)) &&
    Number(row.price) > 0
  ).sort(
    (a, b) => Number(a.price) - Number(b.price),
  );

  check(
    candidates.length > 0,
    'BLOCKED_NO_VALID_MENU_ITEM',
  );

  menuItem = candidates[0];

  report.selected_menu_item = {
    id: menuItem.id,
    price: menuItem.price,
    station_id: menuItem.station_id,
  };

  baseline = await foreignSnapshot();

  const allAreas = await areas();
  const allTables = await tables();

  check(
    !allAreas.some(row => row.name === AREA_NAME) &&
    !allTables.some(row =>
      fixtures.some(f => f.code === row.code)
    ),
    'BLOCKED_FIXTURE_COLLISION',
  );

  const sortOrder = Math.max(
    -1,
    ...allAreas.map(row => Number(row.sort_order)),
  ) + 1;

  check(
    Number.isInteger(sortOrder) && sortOrder <= 10000,
    'BLOCKED_SORT_ORDER',
  );

  await expeditor();

  log('PREFLIGHT_PASS');

  // ----------------------------------------------------------
  // Create the approved area and three tables/orders.
  // ----------------------------------------------------------

  stage('CREATE_AREA');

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
    validId(area.id) && area.name === AREA_NAME,
    'AREA_CREATION_MISMATCH',
  );

  areaId = area.id;
  report.area_id = areaId;
  save();

  const owned = await ownedArea();

  check(
    owned.is_active === true &&
    owned.table_count === 0 &&
    owned.cols >= 8 &&
    owned.rows >= 6 &&
    Array.isArray(owned.decor) &&
    owned.decor.length === 0,
    'BLOCKED_AREA_NOT_SUITABLE',
  );

  stage('CREATE_AND_SEND_FIXTURES');

  for (const f of fixtures) {
    await createFixture(f);
  }

  check(
    report.orders_created === 3 &&
    (await ownedArea()).table_count === 3 &&
    fixtures.reduce(
      (n, f) => n + f.items.length,
      0,
    ) === 6,
    'FIXTURE_COUNT_MISMATCH',
  );

  // ----------------------------------------------------------
  // Establish three simultaneous Expeditor states.
  // ----------------------------------------------------------

  stage('PREPARE_EXPEDITOR_STATES');

  const a = fixtures.find(f => f.label === 'A');
  const c = fixtures.find(f => f.label === 'C');

  await markReady(
    a,
    a.items.find(item => item.priority === 'RUSH'),
  );

  await markReady(c, c.items[0]);

  // Confirm actual item states independently.
  for (const f of fixtures) {
    const order = await detail(f);

    check(
      order.items.length === f.items.length &&
      f.items.every(item =>
        order.items.some(row =>
          row.id === item.id &&
          row.status === item.expectedStatus &&
          row.priority === item.priority
        )
      ),
      'EXPEDITOR_FIXTURE_STATE_NOT_ESTABLISHED',
    );
  }

  stage('VERIFY_EXPEDITOR');

  await verifyExpeditor();

  // ----------------------------------------------------------
  // Complete the approved lifecycle. Assertion failures
  // do not authorize extra orders or extra payments.
  // ----------------------------------------------------------

  stage('COMPLETE_APPROVED_LIFECYCLE');

  for (const f of fixtures) {
    await finishOrder(f);
  }

  const remaining = await expeditor();

  report.remaining_expeditor_groups =
    remaining.filter(group =>
      fixtures.some(f =>
        f.sessionId === group.table_session_id
      ),
    ).length;

  check(
    report.remaining_expeditor_groups === 0,
    'SERVED_FIXTURE_STILL_IN_EXPEDITOR',
  );

  const fixtureOrderIds = new Set(
    fixtures.map(f => f.orderId),
  );

  let activeTickets = 0;

  for (const status of ['QUEUED', 'IN_PROGRESS']) {
    const queue = await rows(
      `/api/v1/kitchen/queue?status=${status}`,
    );

    activeTickets += queue.filter(
      row => fixtureOrderIds.has(row.order_id),
    ).length;
  }

  report.active_fixture_kitchen_tickets = activeTickets;

  check(
    activeTickets === 0,
    'ACTIVE_FIXTURE_TICKETS_REMAIN',
  );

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
  if (api && profile && areaAttempted) {
    try {
      stage('CLEANUP');
      await cleanup();

    } catch {
      report.cleanup = 'PENDING_MANUAL';

      log('MANUAL_CLEANUP_REQUIRED', {
        area_id: areaId || null,
        last_mutation: lastMutation,
        uncertain_mutation: uncertainMutation,
        fixtures: fixtures.map(f => ({
          label: f.label,
          table_id: f.tableId ?? null,
          session_id: f.sessionId ?? null,
          order_id: f.orderId ?? null,
          paid: Boolean(f.paid),
          closed: Boolean(f.closed),
          inactive: Boolean(f.inactive),
        })),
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

  report.paid_orders = fixtures.filter(
    f => f.paid,
  ).length;

  report.closed_orders = fixtures.filter(
    f => f.closed,
  ).length;

  report.deactivated_tables = fixtures.filter(
    f => f.inactive,
  ).length;

  const results = Object.values(report.results);

  report.passed = results.filter(
    value => value === 'PASS',
  ).length;

  report.failed = results.filter(
    value => value === 'FAIL',
  ).length;

  report.blocked = results.filter(
    value => value === 'BLOCKED',
  ).length;

  report.accepted =
    report.passed === 3 &&
    !report.failure_reason &&
    report.owned_groups === 3 &&
    report.owned_items === 6 &&
    report.orders_created === 3 &&
    report.payments_created === 3 &&
    report.paid_orders === 3 &&
    report.closed_orders === 3 &&
    report.deactivated_tables === 3 &&
    report.active_fixture_kitchen_tickets === 0 &&
    report.remaining_expeditor_groups === 0 &&
    report.unexpected_writes === 0 &&
    report.foreign_layout_unchanged &&
    report.build_stable &&
    report.cleanup === 'PASS' &&
    !uncertainMutation;

  save();

  console.log('');
  console.log(
    '===== EXPEDITOR STAGING FUNCTIONAL RESULT =====',
  );

  for (const [id, verdict] of Object.entries(report.results)) {
    console.log(`${id}: ${verdict}`);
  }

  console.log(
    'Failure reason:',
    report.failure_reason || 'NONE',
  );

  console.log('PASS:', `${report.passed}/3`);
  console.log('FAIL:', report.failed);
  console.log('BLOCKED:', report.blocked);

  console.log('Owned groups:', report.owned_groups);
  console.log('Owned items:', report.owned_items);

  console.log(
    'Expected group order:',
    report.expected_group_order.join(' > '),
  );

  console.log(
    'Actual group order:',
    report.actual_group_order.join(' > '),
  );

  console.log(
    'Distinct equal-priority timestamps:',
    report.equal_priority_distinct_time_exercised ?? false,
  );

  console.log('Orders created:', report.orders_created);
  console.log('Payments created:', report.payments_created);
  console.log('Paid orders:', report.paid_orders);
  console.log('Closed orders:', report.closed_orders);

  console.log(
    'Deactivated tables:',
    report.deactivated_tables,
  );

  console.log(
    'Active fixture kitchen tickets:',
    report.active_fixture_kitchen_tickets,
  );

  console.log(
    'Remaining Expeditor groups:',
    report.remaining_expeditor_groups,
  );

  console.log(
    'Business mutation requests:',
    report.business_mutation_requests,
  );

  console.log('Unexpected writes:', report.unexpected_writes);

  console.log(
    'Foreign layout unchanged:',
    report.foreign_layout_unchanged,
  );

  console.log('Build stable:', report.build_stable);
  console.log('Cleanup:', report.cleanup);
  console.log('Accepted:', report.accepted);
  console.log('Evidence:', output);

  process.exitCode = report.accepted ? 0 : 1;
}
