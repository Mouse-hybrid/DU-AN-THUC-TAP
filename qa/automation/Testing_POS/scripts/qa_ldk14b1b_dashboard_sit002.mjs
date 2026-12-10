import { createRequire } from 'node:module';

const RUN_MODE = process.env.LDK14B1B_MODE;

if (!['PLAN', 'EXECUTE'].includes(RUN_MODE)) {
  throw new Error('LDK14B1B_EXECUTION_LOCKED');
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
// CONFIGURATION
// ============================================================

const BASE = 'https://staging.novapos.io.vn';
const SHA = '9aedf44e5e74bae513e1ff87cd7f7715adfce75f';
const QA_SHA = '7e0818e1e5fe260cf1da930a62dc21974dd17d79';
const OUTLET = 'bf3373d1-afba-406a-8b5c-edbe5b076a67';

const DIR = resolve('evidence/AFG_POS');

mkdirSync(DIR, { recursive: true });

const stamp = new Date().toISOString().replace(/[:.]/g, '-');

const output = resolve(
  DIR,
  `LDK14B1B_DASH_SIT002_${stamp}.json`,
);

const tag = `QA-SIT-002-${randomUUID()}`;

const report = {
  suite: 'LDK-14B.1B Dashboard SIT002',
  qa_sha: QA_SHA,
  expected_sha: SHA,
  outlet_id: OUTLET,
  build_before: null,
  build_after: null,
  build_stable: false,
  status: 'PREPARING',
  checks: {},
  observations: {},
  errors: [],
  mutations: [],
  fixtures: {},
  login_attempts: 0,
  read_requests: 0,
  business_write_attempts: 0,
  approval_reference: null,
  operator_attested_approval: false,
  rfi_11_independently_verified: false,
  cleanup_verified: false,
  websocket_verified: false,
  ui_verified: false,
  full_case_passed: false,
  accepted: false,
};

for (let i = 1; i <= 12; i++) {
  report.checks[`TM-${String(i).padStart(3, '0')}`] =
    'BLOCKED';
}

const tokens = {};

const require = createRequire(
  resolve('qa/automation/Testing_POS/package.json'),
);

const { chromium, expect } =
  require('@playwright/test');

const dashboardAuth = {};
const dashboardPages = {};

let dashboardBrowser = null;
let dashboardAreas = [];
let latestWriteStarted = 0;

report.dashboard_checks = {};
report.dashboard_observations = {};
report.dashboard_errors = [];
report.dashboard_screenshots = [];
report.browser_write_attempts = 0;
report.browser_cleanup = false;
report.dashboard_accepted = false;

report.full_ui_business_lifecycle = false;
report.full_case_kpi_increment = 0;
report.uat_signoff = false;

report.target_testcases = [
  'QA-DASH-001',
  'QA-DASH-004',
  'QA-SIT-002',
];

report.deferred_testcases = ['QA-DASH-003'];

for (let i = 1; i <= 7; i++) {
  report.dashboard_checks[
    `DM-${String(i).padStart(3, '0')}`
  ] = 'BLOCKED';
}
const sockets = [];
const events = [];

let active = 'TM-001';
let originalTables;
let tableA;
let tableB;
let primary;
let secondary;
let menus;
let baseline;

function check(value, reason) {
  if (!value) throw new Error(reason);
}

function save() {
  writeFileSync(output, JSON.stringify(report, null, 2));
}

function gate(n) {
  active = `TM-${String(n).padStart(3, '0')}`;
}

function pass(details = {}) {
  report.checks[active] = 'PASS';
  report.observations[active] = details;

  console.log(`${active}: PASS`);
  save();
}

function money(v) {
  check(
    v != null && /^\d+(\.\d{1,2})?$/.test(String(v)),
    'INVALID_MONEY',
  );

  const n = Math.round(Number(v) * 100);

  check(Number.isSafeInteger(n), 'INVALID_MONEY_RANGE');

  return n;
}

function identity(t) {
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

function clean(t) {
  return (
    t?.status === 'AVAILABLE' &&
    t.current_session_id === null &&
    t.merged_into_table_id === null &&
    t.ordered_items === 0 &&
    t.ready_items === 0 &&
    Number.isInteger(t.pos_x) &&
    Number.isInteger(t.pos_y) &&
    t.area_id != null
  );
}

// ============================================================
// HTTP TRANSPORT
// ============================================================

async function request(
  path,
  role = null,
  body = undefined,
  status = 200,
  label = 'GET',
  method = 'GET',
) {
  check(
    path.startsWith('/') && !path.startsWith('//'),
    'INVALID_PATH',
  );

  const login = path === '/api/v1/auth/login';
  const write = method !== 'GET' && !login;

  const headers = {
    Accept: 'application/json',

    ...(role ? {
      Authorization: `Bearer ${tokens[role]}`,
    } : {}),

    ...(body !== undefined ? {
      'Content-Type': 'application/json',
    } : {}),
  };

  let journal;

  if (write) {
    check(
      RUN_MODE === 'EXECUTE',
      'BUSINESS_WRITE_MODE_DISABLED',
    );

    check(
      report.business_write_attempts < 22,
      'BUSINESS_WRITE_BUDGET_EXCEEDED',
    );

    latestWriteStarted = Date.now();

    check(
      report.operator_attested_approval,
      'WRITE_NOT_AUTHORIZED',
    );

    headers['Idempotency-Key'] = randomUUID();

    journal = {
      checkpoint: active,
      operation: label,
      idempotency_key: headers['Idempotency-Key'],
      status: 'ATTEMPTING',
    };

    report.mutations.push(journal);
    report.business_write_attempts++;

    save();

  } else if (login) {
    report.login_attempts++;

  } else {
    report.read_requests++;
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
    if (journal) {
      journal.status = 'OUTCOME_UNKNOWN';
      save();
    }

    throw new Error(`${label}_TRANSPORT_ERROR`);
  }

  if (journal) {
    journal.http_status = res.status;

    journal.status = res.status === status
      ? 'HTTP_ACCEPTED'
      : 'HTTP_UNEXPECTED';

    save();
  }

  check(
    res.status === status,
    `${label}_HTTP_${res.status}_EXPECTED_${status}`,
  );

  return res.json();
}

const get = (path, role = null) =>
  request(path, role);

async function version() {
  const v = await get('/version');

  check(
    v.environment === 'staging' &&
    v.commit === SHA,
    'BUILD_CHANGED',
  );

  return v.commit;
}

async function post(path, role, body, status, label) {
  await version();

  return request(
    path, role, body, status, label, 'POST',
  );
}

async function auth(role, permissions) {
  const supervisor = role === 'supervisor';

  const password = supervisor
    ? process.env.DES05_SUPERVISOR_PASSWORD
    : process.env.DES05_SEED_PASSWORD;

  check(password, `PASSWORD_MISSING_${role}`);

  const r = await request(
    '/api/v1/auth/login',
    null,
    {
      username: supervisor
        ? 'qa3_admin'
        : `qa3_${role}`,
      password,
    },
    200,
    `LOGIN_${role}`,
    'POST',
  );

  check(r.access_token, 'LOGIN_TOKEN_MISSING');

  tokens[role] = r.access_token;

  dashboardAuth[role] = {
    accessToken: r.access_token,
    expiresAt: Date.now() +
      Number(r.expires_in_minutes) * 60000,
    staff: r.staff,
  };

  const me = await get('/api/v1/auth/me', role);

  check(
    me.role === role.toUpperCase() &&
    me.outlet_id === OUTLET &&
    permissions.every(p => me.permissions.includes(p)),
    `AUTH_SCOPE_MISMATCH_${role}`,
  );
}

async function tables() {
  return get('/api/v1/tables', 'waiter');
}

async function table(id) {
  const t = (await tables()).find(x => x.id === id);

  check(t, 'TABLE_MISSING');

  const old = originalTables.find(x => x.id === id);

  check(
    old &&
    JSON.stringify(identity(old)) ===
      JSON.stringify(identity(t)),
    'TABLE_LAYOUT_CHANGED',
  );

  return t;
}

async function order(id) {
  return get(`/api/v1/orders/${id}`, 'waiter');
}

async function ledger(id) {
  return get(`/api/v1/orders/${id}/payments`, 'cashier');
}

async function queue(query = '') {
  return get(`/api/v1/kitchen/queue${query}`, 'kitchen');
}

async function dash(role) {
  const r = await get(
    `/api/v1/dashboard?view=${role}`,
    role,
  );

  check(r.view === role && r[role], 'DASHBOARD_SCHEMA');

  return { day: r.day_start, data: r[role] };
}

async function owned(f) {
  const t = await table(f.table_id);

  check(
    t.current_session_id === f.session_id &&
    ['OCCUPIED', 'BILLING'].includes(t.status),
    'SESSION_OWNERSHIP_LOST',
  );

  if (f.order_id) {
    const o = await order(f.order_id);

    check(
      o.table_session_id === f.session_id &&
      o.table_id === f.table_id,
      'ORDER_OWNERSHIP_LOST',
    );
  }

  return t;
}

async function ticket(itemId) {
  const matches = (await queue()).filter(
    q => q.order_item_id === itemId,
  );

  check(matches.length === 1, 'TICKET_COUNT_MISMATCH');

  return matches[0];
}

function ticketSnapshot(q) {
  return {
    id: q.id,
    order_id: q.order_id,
    order_item_id: q.order_item_id,
    table_code: q.table_code,
    station_id: q.station_id,
    status: q.status,
    item_status: q.item_status,
    queued_at: q.queued_at,
    started_at: q.started_at,
    eta_at: q.eta_at,
    suggested_start_at: q.suggested_start_at,
    prep_minutes: q.prep_minutes,
    elapsed_minutes: q.elapsed_minutes,
  };
}

function preserved(before, after, preparing) {
  for (const k of [
    'id', 'order_item_id', 'station_id',
    'queued_at', 'started_at', 'prep_minutes',
    'status', 'item_status',
  ]) {
    check(
      before[k] === after[k],
      `TICKET_CHANGED_${k}`,
    );
  }

  if (preparing) {
    check(
      Date.parse(before.eta_at) ===
        Date.parse(after.eta_at),
      'PREPARING_ETA_RESET',
    );

    check(
      Number(after.elapsed_minutes) >=
        Number(before.elapsed_minutes),
      'ELAPSED_TIMER_RESET',
    );
  }
}

function remember(f, name) {
  report.fixtures[name] = { ...f };
  save();
}

// ============================================================
// REAL WEBSOCKET OBSERVERS
// ============================================================

async function openSocket(role, channel) {
  const u = new URL('/api/v1/ws', BASE);

  u.protocol = 'wss:';
  u.searchParams.set('token', tokens[role]);
  u.searchParams.set('channel', channel);

  const ws = new WebSocket(u);

  sockets.push(ws);

  await new Promise((resolve, reject) => {
    const timeout = setTimeout(
      () => reject(new Error(`WS_TIMEOUT_${channel}`)),
      10000,
    );

    ws.addEventListener('message', e => {
      try {
        const m = JSON.parse(String(e.data));

        if (m.type === 'pong') {
          clearTimeout(timeout);
          resolve();
          return;
        }

        if (m.channel !== channel) return;

        const d = m.data || {};

        events.push({
          channel,
          type: m.type,
          received: Date.now(),
          table_id: d.table_id,
          order_id: d.order_id,
          session_id: d.table_session_id,
          from_table_id: d.from_table_id,
          to_table_id: d.to_table_id,
          merged_table_ids: d.merged_table_ids,
          reason: d.reason,
          status: d.status,
        });

      } catch {
        // Ignore non-JSON frames.
      }
    });

    ws.addEventListener('open', () => ws.send('ping'));

    ws.addEventListener('error', () => {
      clearTimeout(timeout);
      reject(new Error(`WS_ERROR_${channel}`));
    });
  });
}

async function waitEvent(predicate) {
  const deadline = Date.now() + 8000;

  while (Date.now() < deadline) {
    const e = events.find(predicate);

    if (e) return e;

    await new Promise(r => setTimeout(r, 100));
  }

  throw new Error('EXPECTED_WS_EVENT_MISSING');
}

// ============================================================
// CREATE OWNED TABLE + ORDER
// ============================================================

async function createFixture(t, menu, name) {
  check(clean(await table(t.id)), 'TABLE_NOT_AVAILABLE');

  const f = {
    table_id: t.id,
    table_code: t.code,
    session_id: null,
    order_id: null,
    item_id: null,
    ticket_id: null,
  };

  remember(f, name);

  const session = await post(
    `/api/v1/tables/${t.id}/open-session`,
    'waiter',
    { guest_count: 2 },
    201,
    `OPEN_${name}`,
  );

  f.session_id = session.id;
  remember(f, name);

  check(
    session.table_id === t.id &&
    session.status === 'OPEN',
    'SESSION_RESPONSE_MISMATCH',
  );

  await owned(f);

  const o = await post(
    '/api/v1/orders',
    'waiter',
    { table_session_id: f.session_id },
    201,
    `ORDER_${name}`,
  );

  f.order_id = o.id;
  remember(f, name);

  await owned(f);

  const added = await post(
    `/api/v1/orders/${f.order_id}/items`,
    'waiter',
    {
      items: [{
        menu_item_id: menu.id,
        quantity: 1,
        note: `${tag}-${name}`,
      }],
    },
    201,
    `ITEM_${name}`,
  );

  check(
    added.items.length === 1 &&
    added.items[0].menu_item_id === menu.id &&
    added.items[0].status === 'CREATED' &&
    money(added.items[0].unit_price) === money(menu.price),
    'CREATED_ITEM_MISMATCH',
  );

  f.item_id = added.items[0].id;

  remember(f, name);

  await owned(f);

  const sent = await post(
    `/api/v1/orders/${f.order_id}/send-to-kitchen`,
    'waiter',
    undefined,
    200,
    `SEND_${name}`,
  );

  check(
    sent.kitchen_queue_entries_created === 1,
    'SEND_TICKET_COUNT',
  );

  const q = await ticket(f.item_id);

  f.ticket_id = q.id;
  remember(f, name);

  check(
    q.order_id === f.order_id &&
    q.table_code === f.table_code &&
    q.status === 'QUEUED' &&
    q.item_status === 'SENT' &&
    q.station_id === menu.station_id &&
    Number(q.prep_minutes) === Number(menu.prep_minutes),
    'TICKET_ROUTING_MISMATCH',
  );

  return f;
}

// ============================================================
// TM-001: PREFLIGHT
// ============================================================

async function prepare() {
  report.build_before = await version();

  const previous = JSON.parse(readFileSync(
    resolve(
      DIR,
      'LDK14B1A_DASH_SIT_LIFECYCLE_2026-12-10T02-11-13-970Z.json',
    ),
    'utf8',
  ));

  check(
    previous.accepted === true &&
    previous.cleanup_verified === true &&
    previous.realtime?.accepted === true &&
    previous.dashboard_step_accepted === true &&
    previous.build_after === SHA &&
    previous.outlet_id === OUTLET,
    'PREVIOUS_BATCH_NOT_ACCEPTED',
  );

  const health = await get('/health');
  const ready = await get('/ready');

  check(
    health.status === 'ok' &&
    ready.status === 'ready' &&
    ready.database === 'connected',
    'STAGING_NOT_READY',
  );

  await auth('waiter', [
    'TABLE_OPEN',
    'TABLE_TRANSFER',
    'ORDER_WRITE',
    'SEND_TO_KITCHEN',
    'SERVE_FOOD',
    'REQUEST_BILLING',
    'TABLE_MARK_CLEAN',
  ]);

  await auth('kitchen', [
    'VIEW_KDS', 'KITCHEN_ACTION',
  ]);

  await auth('cashier', ['PROCESS_PAYMENT']);
  await auth('supervisor', ['AUDIT_READ']);

  originalTables = await tables();

  check(
    originalTables.length === 3 &&
    originalTables.every(clean),
    'QA3_FIXTURE_NOT_CLEAN',
  );

  tableA = originalTables.find(t => t.code === 'Q3-1');
  tableB = originalTables.find(t => t.code === 'Q3-2');

  check(
    tableA?.id === '57badca1-710d-4fd0-9abe-8dfe8a8e490b' &&
    tableB?.id === '024f8dbd-b714-426d-bc65-f3794d744584' &&
    tableA.seats >= 2 &&
    tableB.seats >= 4,
    'TRANSFER_TABLE_FIXTURE_MISMATCH',
  );

  check(
    (await queue()).length === 0,
    'EXISTING_KITCHEN_ACTIVITY',
  );

  const menu = await get(
    '/api/v1/menu?available_only=true',
    'waiter',
  );

  const ids = [
    '4e190566-e761-410d-9a3f-1a995ce2ddde',
    '3496b352-fd87-4916-807b-97e540199ef5',
  ];

  menus = ids.map(id => menu.find(i => i.id === id));

  check(
    menus.every(i =>
      i &&
      i.is_available === true &&
      i.has_modifiers === false &&
      i.course === 'MAIN' &&
      money(i.price) > 0 &&
      Number(i.prep_minutes) > 0,
    ) &&
    menus[0].station_id === menus[1].station_id &&
    Number(menus[0].prep_minutes) !==
      Number(menus[1].prep_minutes),
    'MENU_FIXTURE_NOT_READY',
  );

  const stations = await get(
    '/api/v1/kitchen/stations',
    'kitchen',
  );

  check(
    stations.some(s =>
      s.id === menus[0].station_id &&
      s.is_active === true,
    ),
    'STATION_NOT_ACTIVE',
  );

  report.observations.preflight = {
    tables: originalTables.map(identity),
    menu: menus.map(i => ({
      id: i.id,
      name: i.name,
      price: i.price,
      prep_minutes: i.prep_minutes,
      station_id: i.station_id,
    })),
    roles_verified: 4,
    active_queue: 0,
  };

  pass({ technical_readiness: true });

  console.log('\n===== QA-SIT-002 EXECUTION PLAN =====');

  console.log('Transfer: Q3-1 -> Q3-2');
  console.log('Merge: Q3-1 into Q3-2');
  console.log('Primary item: PREPARING');
  console.log('Secondary item: SENT');

  console.table(report.observations.preflight.menu);

  console.log('Business writes before approval: 0');
  console.log('RFI-LDK-11 approval: NOT VERIFIED');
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
      'Required: approved RFI-LDK-11 oracle, ' +
      'SIT write scope, and exclusive QA3 fixture use.',
    );

    const mode = await rl.question(
      'Type APPLY_LDK14B1B or Enter for PLAN only: ',
    );

    if (mode !== 'APPLY_LDK14B1B') return false;

    const ref = (
      await rl.question(
        'Actual approval reference (no secrets): ',
      )
    ).trim();

    check(
      /^[A-Za-z0-9][A-Za-z0-9._/#-]{2,99}$/.test(ref),
      'APPROVAL_REFERENCE_REQUIRED',
    );

    check(
      !/^(reference|referencce|test|demo|none|approved)$/i.test(ref),
      'ACTUAL_APPROVAL_REFERENCE_REQUIRED',
    );

    report.approval_reference = ref;
    report.operator_attested_approval = true;

    save();

    return true;

  } finally {
    rl.close();
  }
}

// ============================================================
// INTEGRATED TRANSFER / MERGE
// ============================================================

const UI_LABELS = {
  waiter: 'Ph\u1ee5c v\u1ee5',
  kitchen: 'B\u1ebfp',
  cashier: 'Thu ng\u00e2n',
};

const MAP_LABELS = {
  AVAILABLE: 'Tr\u1ed1ng',
  OCCUPIED: '\u0110ang ph\u1ee5c v\u1ee5',
  MERGED: '\u0110\u00e3 g\u1ed9p',
  BILLING: 'Ch\u1edd thanh to\u00e1n',
  CLEANING: '\u0110ang d\u1ecdn',
};

function equalIds(a, b) {
  return JSON.stringify([...a].sort()) ===
    JSON.stringify([...b].sort());
}

function countRows(rows) {
  return {
    tickets: rows.length,
    quantity: rows.reduce(
      (sum, q) => sum + Number(q.quantity), 0,
    ),
  };
}

function assertCount(actual, expected, reason) {
  check(
    actual.tickets === expected.tickets &&
    actual.quantity === expected.quantity,
    reason,
  );
}

async function observerStart() {
  dashboardAreas = await get(
    '/api/v1/areas?active_only=true',
    'waiter',
  );

  dashboardBrowser = await chromium.launch({
    headless: true,
    args: [
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
      '--disable-backgrounding-occluded-windows',
    ],
  });

  for (const role of ['waiter', 'kitchen', 'cashier']) {
    const auth = dashboardAuth[role];

    check(
      auth?.accessToken &&
      auth.staff &&
      Number.isFinite(auth.expiresAt),
      'DASHBOARD_BROWSER_AUTH_INVALID',
    );

    const context = await dashboardBrowser.newContext({
      viewport: { width: 1366, height: 768 },
      timezoneId: 'Asia/Ho_Chi_Minh',
      serviceWorkers: 'block',
    });

    await context.addInitScript(
      ({ origin, auth }) => {
        if (location.origin !== origin) return;

        localStorage.setItem(
          'pos_auth', JSON.stringify(auth),
        );

        localStorage.setItem(
          'nova-ready-sound', 'off',
        );
      },
      { origin: BASE, auth },
    );

    await context.route('**/*', route => {
      const req = route.request();
      const url = new URL(req.url());

      if (['data:', 'blob:'].includes(url.protocol)) {
        return route.continue();
      }

      if (url.origin !== BASE) {
        return route.abort();
      }

      if (!['GET', 'HEAD'].includes(req.method())) {
        report.browser_write_attempts++;

        return route.abort();
      }

      return route.continue();
    });

    const page = await context.newPage();

    const state = {
      page,
      context,
      responses: [],
    };

    dashboardPages[role] = state;

    const requestTimes = new WeakMap();

    page.on('request', req => {
      requestTimes.set(req, Date.now());
    });

    page.on('response', async res => {
      try {
        const url = new URL(res.url());

        if (
          url.origin !== BASE ||
          url.pathname !== '/api/v1/dashboard' ||
          url.searchParams.get('view') !== role ||
          res.request().method() !== 'GET' ||
          res.status() !== 200
        ) return;

        const body = await res.json();

        if (body.view !== role || !body[role]) return;

        state.responses.push({
          started: requestTimes.get(res.request()) || 0,
          data: body[role],
        });

        if (state.responses.length > 200) {
          state.responses.shift();
        }

      } catch {
        // Interrupted GET responses are ignored.
      }
    });

    await page.goto(`${BASE}/dashboard`, {
      waitUntil: 'domcontentloaded',
    });

    await expect(
      page.getByRole('heading', {
        name: UI_LABELS[role],
        exact: true,
      }),
    ).toBeVisible({ timeout: 15000 });

    await expect(
      page.locator('.nova-dash-kpis'),
    ).toBeVisible({ timeout: 15000 });
  }
}

async function freshDashboard(role, predicate) {
  const deadline = Date.now() + 40000;

  while (Date.now() < deadline) {
    const entries = dashboardPages[role].responses;

    const match = [...entries].reverse().find(
      r => r.started >= latestWriteStarted &&
           predicate(r.data),
    );

    if (match) return;

    await new Promise(r => setTimeout(r, 150));
  }

  throw new Error(`DASHBOARD_FRESH_READ_MISSING_${role}`);
}

async function uiKpi(role, label, value) {
  const page = dashboardPages[role].page;

  const card = page
    .locator('.nova-dash-kpis .nova-stat-card')
    .filter({
      has: page.getByText(label, { exact: true }),
    });

  await expect(card.locator('strong')).toHaveText(
    String(value),
    { timeout: 8000 },
  );
}

async function uiTable(t) {
  const page = dashboardPages.waiter.page;

  const area = dashboardAreas.find(
    a => a.id === t.area_id,
  );

  check(area, 'TABLE_AREA_NOT_FOUND');

  const tab = page.getByRole('tab', {
    name: area.name,
    exact: true,
  });

  if (await tab.count() > 0) {
    if (
      await tab.getAttribute('aria-selected') !== 'true'
    ) {
      await tab.click();
    }
  }

  const link = page.locator(
    `a.nova-dash-table[href="/tables/${encodeURIComponent(t.id)}"]`,
  );

  await expect(link).toHaveCount(1);

  const label =
    t.status === 'OCCUPIED' &&
    t.ordered_items === 0
      ? '\u0110\u00e3 m\u1edf, ch\u01b0a g\u1ecdi m\u00f3n'
      : MAP_LABELS[t.status];

  check(label, 'UNSUPPORTED_TABLE_UI_STATUS');

  await expect(link).toHaveAttribute(
    'aria-label',
    new RegExp(label),
    { timeout: 12000 },
  );

  return {
    table_id: t.id,
    table_code: t.code,
    status: t.status,
    area_id: t.area_id,
    ui_label: await link.getAttribute('aria-label'),
  };
}

async function observerShot(id, role) {
  const page = dashboardPages[role].page;

  check(
    new URL(page.url()).pathname === '/dashboard',
    'DASHBOARD_SCREENSHOT_ROUTE_MISMATCH',
  );

  const name =
    `LDK14B1B_DASH_SIT002_${stamp}_${id}_${role}.png`;

  await page.screenshot({
    path: resolve(DIR, name),
    fullPage: true,
    animations: 'disabled',
  });

  report.dashboard_screenshots.push(name);
}

async function dashboardCheckpoint(id, stage) {
  try {
    const rows = await tables();

    const a = rows.find(t => t.id === tableA.id);
    const b = rows.find(t => t.id === tableB.id);

    check(a && b, 'FIXTURE_TABLE_MISSING');

    check(
      rows.length === originalTables.length &&
      new Set(rows.map(t => t.id)).size === rows.length,
      'DUPLICATE_OR_MISSING_TABLE',
    );

    const expected = {
      baseline: {
        serving: 0, a: 'AVAILABLE', b: 'AVAILABLE',
      },
      before_transfer: {
        serving: 1, a: 'OCCUPIED', b: 'AVAILABLE',
      },
      after_transfer: {
        serving: 1, a: 'AVAILABLE', b: 'OCCUPIED',
      },
      before_merge: {
        serving: 2, a: 'OCCUPIED', b: 'OCCUPIED',
      },
      after_merge: {
        serving: 1, a: 'MERGED', b: 'OCCUPIED',
      },
      billing: {
        serving: 1, b: 'BILLING',
      },
      cleanup: {
        serving: 0, a: 'AVAILABLE', b: 'AVAILABLE',
      },
    }[stage];

    check(expected, 'INVALID_DASHBOARD_STAGE');

    check(
      (!expected.a || a.status === expected.a) &&
      b.status === expected.b,
      'EXPECTED_TABLE_TRANSITION_MISMATCH',
    );

    const serving = rows.filter(
      t => t.current_session_id !== null,
    ).length;

    check(
      serving === expected.serving,
      'TABLE_SERVING_ORACLE_MISMATCH',
    );

    if (
      stage === 'after_transfer' ||
      stage === 'after_merge'
    ) {
      check(
        a.current_session_id === null &&
        b.current_session_id === primary.session_id,
        'STALE_SOURCE_SESSION',
      );
    }

    if (stage === 'after_merge') {
      check(
        a.merged_into_table_id === b.id,
        'MERGED_PARENT_MISMATCH',
      );
    }

    const activeQueue = await queue();

    const expectedItems =
      ['before_transfer', 'after_transfer'].includes(stage)
        ? [primary.item_id]
        : ['before_merge', 'after_merge'].includes(stage)
          ? [primary.item_id, secondary.item_id]
          : [];

    check(
      equalIds(
        activeQueue.map(q => q.order_item_id),
        expectedItems,
      ),
      'DASHBOARD_QUEUE_ITEM_SET_MISMATCH',
    );

    check(
      new Set(activeQueue.map(q => q.id)).size ===
        activeQueue.length,
      'DUPLICATE_KITCHEN_TICKET',
    );

    if (
      stage === 'after_transfer' ||
      stage === 'after_merge'
    ) {
      check(
        activeQueue.every(q =>
          q.table_code === b.code &&
          q.order_id === primary.order_id
        ),
        'STALE_SOURCE_QUEUE_LABEL',
      );
    }

    const queued = countRows(
      activeQueue.filter(q => q.status === 'QUEUED'),
    );

    const cooking = countRows(
      activeQueue.filter(q => q.status === 'IN_PROGRESS'),
    );

    const workload = countRows(activeQueue);

    check(
      queued.tickets + cooking.tickets ===
        workload.tickets,
      'UNEXPECTED_ACTIVE_QUEUE_STATUS',
    );

    const w = await dash('waiter');
    const k = await dash('kitchen');

    check(
      w.day === baseline.waiter.day &&
      k.day === baseline.kitchen.day,
      'DASHBOARD_REPORTING_DAY_CHANGED',
    );

    check(
      w.data.tables_serving === serving,
      'WAITER_SERVING_COUNT_MISMATCH',
    );

    assertCount(
      k.data.queued, queued,
      'KITCHEN_QUEUED_COUNT_MISMATCH',
    );

    assertCount(
      k.data.in_progress, cooking,
      'KITCHEN_COOKING_COUNT_MISMATCH',
    );

    assertCount(
      k.data.workload, workload,
      'KITCHEN_WORKLOAD_MISMATCH',
    );

    await freshDashboard('waiter', data =>
      data.tables_serving === serving &&
      data.billing_tables === w.data.billing_tables,
    );

    await freshDashboard('kitchen', data =>
      data.queued.tickets === queued.tickets &&
      data.in_progress.tickets === cooking.tickets &&
      data.workload.tickets === workload.tickets &&
      data.workload.quantity === workload.quantity,
    );

    await uiKpi(
      'waiter', 'B\u00e0n c\u00f3 kh\u00e1ch', serving,
    );

    await uiKpi(
      'kitchen', '\u0110ang ch\u1edd', queued.tickets,
    );

    await uiKpi(
      'kitchen', '\u0110ang n\u1ea5u', cooking.tickets,
    );

    const map = [
      await uiTable(a),
      await uiTable(b),
    ];

    const roles = ['waiter', 'kitchen'];

    if (stage === 'billing') {
      const c = await dash('cashier');

      const entry = c.data.billing_queue.filter(
        r => r.order_id === primary.order_id,
      );

      check(
        entry.length === 1 &&
        entry[0].table_id === b.id &&
        !c.data.billing_queue.some(
          r => r.order_id === secondary.order_id
        ),
        'DUPLICATE_OR_STALE_BILLING_ORDER',
      );

      check(
        w.data.billing_list.filter(
          r => r.table_id === b.id
        ).length === 1 &&
        !w.data.billing_list.some(
          r => r.table_id === a.id
        ),
        'WAITER_MERGED_BILLING_LIST_MISMATCH',
      );

      await freshDashboard('cashier', data =>
        data.billing_queue.some(
          r => r.order_id === primary.order_id &&
               r.table_id === b.id
        ),
      );

      await uiKpi(
        'waiter',
        'B\u00e0n ch\u1edd thanh to\u00e1n',
        w.data.billing_tables,
      );

      await uiKpi(
        'cashier',
        'Ch\u1edd thanh to\u00e1n',
        `${c.data.billing_waiting.orders} \u0111\u01a1n`,
      );

      const waiterPage = dashboardPages.waiter.page;

      const billingLink = waiterPage.locator(
        `a.nova-dash-row[href="/tables/${b.id}"]`,
      );

      await expect(billingLink).toHaveCount(1);

      const cashierPage = dashboardPages.cashier.page;

      await expect(
        cashierPage.getByLabel(
          `Thu ti\u1ec1n b\u00e0n ${b.code}`,
          { exact: true },
        ),
      ).toBeVisible();

      roles.push('cashier');
    }

    if (stage === 'cleanup') {
      check(
        w.data.ready_items ===
          baseline.waiter.data.ready_items &&
        w.data.billing_tables ===
          baseline.waiter.data.billing_tables &&
        w.data.cleaning_tables ===
          baseline.waiter.data.cleaning_tables,
        'DASHBOARD_BASELINE_NOT_RESTORED',
      );
    }

    for (const role of roles) {
      await observerShot(id, role);
    }

    report.dashboard_checks[id] = 'PASS';

    report.dashboard_observations[id] = {
      stage,
      serving,
      queued,
      cooking,
      workload,
      map,
      active_item_ids: activeQueue.map(
        q => q.order_item_id
      ),
      active_ticket_ids: activeQueue.map(q => q.id),
      dashboard_roles: roles,
      fresh_browser_rest_verified: true,
    };

    console.log(`${id} ${stage}: PASS`);

  } catch (e) {
    report.dashboard_checks[id] = 'FAIL';

    const reason = String(e.message);

    report.dashboard_errors.push({
      id,
      stage,
      reason: /^[A-Z0-9_]+$/.test(reason)
        ? reason
        : 'DASHBOARD_UI_OR_READ_ASSERTION_FAILED',
    });

    console.log(`${id} ${stage}: FAIL`);
  }

  save();
}

async function observerClose() {
  try {
    if (dashboardBrowser) {
      await dashboardBrowser.close();
    }

    report.browser_cleanup = true;

  } catch {
    report.dashboard_errors.push({
      reason: 'DASHBOARD_BROWSER_CLEANUP_FAILED',
    });
  }

  for (const role of Object.keys(dashboardAuth)) {
    delete dashboardAuth[role];
  }
}

async function execute() {
  await openSocket('waiter', 'tables');
  await openSocket('kitchen', 'kitchen');

  check(
    (await tables()).length === originalTables.length &&
    (await tables()).every(clean) &&
    (await queue()).length === 0,
    'FIXTURE_CHANGED_AFTER_APPROVAL',
  );

  baseline = {
    waiter: await dash('waiter'),
    kitchen: await dash('kitchen'),
    cashier: await dash('cashier'),
  };

  await observerStart();

  await dashboardCheckpoint('DM-001', 'baseline');

  check(
    report.dashboard_checks['DM-001'] === 'PASS' &&
    report.browser_write_attempts === 0,
    'DASHBOARD_PREFLIGHT_FAILED',
  );

  // TM-002: Primary fixture
  gate(2);

  primary = await createFixture(
    tableA, menus[0], 'primary',
  );

  pass({ fixture: primary });

  // TM-003: Start cooking
  gate(3);

  await owned(primary);

  await post(
    `/api/v1/orders/${primary.order_id}/items/${primary.item_id}/start-cooking`,
    'kitchen',
    undefined,
    200,
    'START_PRIMARY_COOKING',
  );

  const beforeTransfer = await ticket(primary.item_id);

  check(
    beforeTransfer.status === 'IN_PROGRESS' &&
    beforeTransfer.item_status === 'PREPARING' &&
    Number.isFinite(Date.parse(beforeTransfer.started_at)) &&
    Date.parse(beforeTransfer.eta_at) ===
      Date.parse(beforeTransfer.started_at) +
      Number(beforeTransfer.prep_minutes) * 60000,
    'PRIMARY_COOKING_STATE',
  );

  pass(ticketSnapshot(beforeTransfer));

  await dashboardCheckpoint(
    'DM-002', 'before_transfer',
  );

  // TM-004: Transfer
  gate(4);

  await owned(primary);

  check(clean(await table(tableB.id)), 'TARGET_NOT_CLEAN');

  const moved = await post(
    `/api/v1/tables/${tableA.id}/transfer`,
    'waiter',
    { target_table_id: tableB.id },
    200,
    'TRANSFER_PRIMARY',
  );

  check(
    moved.table_session_id === primary.session_id &&
    moved.from_table.id === tableA.id &&
    moved.from_table.status === 'AVAILABLE' &&
    moved.to_table.id === tableB.id &&
    moved.to_table.status === 'OCCUPIED',
    'TRANSFER_RESPONSE_MISMATCH',
  );

  primary.table_id = tableB.id;
  primary.table_code = tableB.code;

  remember(primary, 'primary');

  pass({ session_id: primary.session_id });

  // TM-005: Ownership and identity
  gate(5);

  check(clean(await table(tableA.id)), 'SOURCE_NOT_RELEASED');

  await owned(primary);

  const movedOrder = await order(primary.order_id);

  check(
    movedOrder.items.length === 1 &&
    movedOrder.items[0].id === primary.item_id &&
    movedOrder.items[0].status === 'PREPARING',
    'TRANSFER_ITEM_IDENTITY_MISMATCH',
  );

  check(
    (await ledger(primary.order_id)).payments.length === 0,
    'UNEXPECTED_TRANSFER_PAYMENT',
  );

  pass({
    same_session: true,
    same_order: true,
    same_item: true,
  });

  // TM-006: Preserve active timer
  gate(6);

  const afterTransfer = await ticket(primary.item_id);

  preserved(beforeTransfer, afterTransfer, true);

  check(
    afterTransfer.order_id === primary.order_id &&
    afterTransfer.table_code === tableB.code,
    'TRANSFER_TICKET_TABLE_MISMATCH',
  );

  pass({
    before: ticketSnapshot(beforeTransfer),
    after: ticketSnapshot(afterTransfer),
    preparing_timer_preserved: true,
  });

  await dashboardCheckpoint(
    'DM-003', 'after_transfer',
  );

  // TM-007: Secondary fixture and merge
  gate(7);

  secondary = await createFixture(
    tableA, menus[1], 'secondary',
  );

  await owned(primary);
  await owned(secondary);

  const preMergePrimary = await ticket(primary.item_id);
  const preMergeSecondary = await ticket(secondary.item_id);

  const beforePrimary = await order(primary.order_id);
  const beforeSecondary = await order(secondary.order_id);

  check(
    (await ledger(primary.order_id)).payments.length === 0 &&
    (await ledger(secondary.order_id)).payments.length === 0,
    'MERGE_PAYMENT_PRECONDITION',
  );

  const beforeMergeDashboard = {
    waiter: await dash('waiter'),
    kitchen: await dash('kitchen'),
  };

  await dashboardCheckpoint(
    'DM-004', 'before_merge',
  );

  const merged = await post(
    `/api/v1/tables/${tableB.id}/merge`,
    'waiter',
    { table_ids: [tableA.id] },
    200,
    'MERGE_SECONDARY',
  );

  check(
    merged.table_session_id === primary.session_id &&
    merged.order_id === primary.order_id &&
    merged.table.id === tableB.id &&
    merged.merged_tables.length === 1 &&
    merged.merged_tables[0].id === tableA.id &&
    merged.merged_tables[0].status === 'MERGED' &&
    merged.merged_tables[0].merged_into_table_id === tableB.id,
    'MERGE_RESPONSE_MISMATCH',
  );

  pass({
    primary_order_id: primary.order_id,
    secondary_order_id: secondary.order_id,
  });

  // TM-008: No lost/duplicated items and tickets
  gate(8);

  await owned(primary);

  const a = await table(tableA.id);
  const b = await table(tableB.id);

  check(
    a.status === 'MERGED' &&
    a.current_session_id === null &&
    a.merged_into_table_id === b.id &&
    b.guest_count === 4,
    'MERGED_SESSION_STATE',
  );

  const combined = await order(primary.order_id);
  const retired = await order(secondary.order_id);

  check(
    retired.status === 'CLOSED' &&
    retired.items.length === 0 &&
    combined.items.length === 2 &&
    combined.items.some(i =>
      i.id === primary.item_id &&
      i.status === 'PREPARING',
    ) &&
    combined.items.some(i =>
      i.id === secondary.item_id &&
      i.status === 'SENT',
    ),
    'MERGED_ITEM_SET_MISMATCH',
  );

  check(
    money(combined.subtotal) ===
      money(beforePrimary.subtotal) +
      money(beforeSecondary.subtotal),
    'MERGED_SUBTOTAL_MISMATCH',
  );

  const postMergePrimary = await ticket(primary.item_id);
  const postMergeSecondary = await ticket(secondary.item_id);

  preserved(preMergePrimary, postMergePrimary, true);
  preserved(preMergeSecondary, postMergeSecondary, false);

  const active = await queue();

  check(
    active.length === 2 &&
    active.every(q =>
      q.order_id === primary.order_id &&
      q.table_code === tableB.code,
    ),
    'MERGED_QUEUE_MISMATCH',
  );

  check(
    (await ledger(secondary.order_id)).payments.length === 0 &&
    (await ledger(primary.order_id)).payments.length === 0,
    'UNEXPECTED_MERGE_PAYMENT',
  );

  pass({
    item_count: 2,
    ticket_count: 2,
    subtotal: combined.subtotal,
    primary_before: ticketSnapshot(preMergePrimary),
    primary_after: ticketSnapshot(postMergePrimary),
    secondary_before: ticketSnapshot(preMergeSecondary),
    secondary_after: ticketSnapshot(postMergeSecondary),
    preparing_timer_preserved: true,
    queued_eta_policy_verified: false,
  });

  await dashboardCheckpoint(
    'DM-005', 'after_merge',
  );

  // TM-009: Dashboard + real WebSocket
  gate(9);

  try {
    const w = await dash('waiter');
    const k = await dash('kitchen');

    check(
      w.data.tables_serving ===
        beforeMergeDashboard.waiter.data.tables_serving - 1 &&
      k.data.workload.tickets ===
        beforeMergeDashboard.kitchen.data.workload.tickets &&
      k.data.workload.quantity ===
        beforeMergeDashboard.kitchen.data.workload.quantity,
      'MERGE_DASHBOARD_COUNTER_MISMATCH',
    );

    const transferEvent = await waitEvent(e =>
      e.type === 'TABLE_TRANSFERRED' &&
      e.session_id === primary.session_id &&
      e.from_table_id === tableA.id &&
      e.to_table_id === tableB.id,
    );

    const mergeEvent = await waitEvent(e =>
      e.type === 'TABLE_MERGED' &&
      e.session_id === primary.session_id &&
      e.table_id === tableB.id &&
      e.merged_table_ids?.includes(tableA.id),
    );

    const kitchenEvent = await waitEvent(e =>
      e.channel === 'kitchen' &&
      e.type === 'KITCHEN_QUEUE_UPDATED' &&
      e.reason === 'TABLES_MERGED' &&
      e.order_id === primary.order_id,
    );

    report.websocket_verified = true;

    pass({
      transfer_event: transferEvent,
      merge_event: mergeEvent,
      kitchen_event: kitchenEvent,
      workload_preserved: true,
      ui_verified: false,
    });

  } catch (e) {
    report.checks[active] = 'FAIL';

    report.errors.push({
      checkpoint: active,
      reason: String(e.message).slice(0, 250),
    });

    console.log(`${active}: FAIL`);

    save();

    // Continue normal approved lifecycle for fixture cleanup.
  }

  // TM-010: Serve, bill and pay merged order
  gate(10);

  const orderPath = `/api/v1/orders/${primary.order_id}`;

  for (const itemId of [
    primary.item_id,
    secondary.item_id,
  ]) {
    await owned(primary);

    const o = await order(primary.order_id);

    check(
      o.items.length === 2 &&
      o.items.some(i =>
        i.id === itemId &&
        ['PREPARING', 'SENT'].includes(i.status),
      ),
      'ITEM_NOT_OWNED_OR_INVALID_STATE',
    );

    await post(
      `${orderPath}/items/${itemId}/mark-ready`,
      'kitchen',
      undefined, 200, 'MARK_READY',
    );

    await owned(primary);

    await post(
      `${orderPath}/items/${itemId}/pickup`,
      'waiter',
      undefined, 200, 'PICKUP',
    );

    await owned(primary);

    await post(
      `${orderPath}/items/${itemId}/served`,
      'waiter',
      undefined, 200, 'SERVED',
    );
  }

  const served = await order(primary.order_id);

  check(
    served.status === 'SERVED' &&
    served.items.length === 2 &&
    served.items.every(i => i.status === 'SERVED'),
    'MERGED_ORDER_NOT_SERVED',
  );

  await owned(primary);

  await post(
    `${orderPath}/request-billing`,
    'waiter',
    undefined, 200, 'BILLING',
  );

  const bill = await order(primary.order_id);

  check(
    bill.status === 'BILLING' &&
    bill.pricing_rates.locked === true &&
    money(bill.total) > 0 &&
    money(bill.amount_due) === money(bill.total),
    'BILLING_TOTAL_MISMATCH',
  );

  const cashier = await dash('cashier');

  check(
    cashier.day === baseline.cashier.day &&
    cashier.data.billing_queue.some(r =>
      r.order_id === primary.order_id &&
      r.table_id === tableB.id &&
      money(r.remaining) === money(bill.total),
    ),
    'MERGED_BILLING_DASHBOARD_MISMATCH',
  );

  check(
    (await ledger(primary.order_id)).payments.length === 0 &&
    (await ledger(secondary.order_id)).payments.length === 0,
    'PAYMENT_ALREADY_EXISTS',
  );

  await owned(primary);

  await dashboardCheckpoint(
    'DM-006', 'billing',
  );

  const paid = await post(
    `${orderPath}/payments`,
    'cashier',
    {
      method: 'CASH',
      amount: bill.amount_due,
      cash_received: bill.amount_due,
      expected_total: bill.total,
      note: tag,
    },
    201,
    'MERGED_CASH_PAYMENT',
  );

  report.payment_id = paid.payment?.id || null;
  save();

  check(
    paid.order_status === 'PAID' &&
    paid.payment.status === 'SUCCEEDED' &&
    paid.payment.method === 'CASH' &&
    money(paid.payment.amount) === money(bill.total) &&
    money(paid.summary.remaining) === 0,
    'MERGED_PAYMENT_MISMATCH',
  );

  const finalPayment = await ledger(primary.order_id);

  check(
    finalPayment.payments.length === 1 &&
    finalPayment.payments[0].id === report.payment_id &&
    money(finalPayment.summary.remaining) === 0 &&
    (await ledger(secondary.order_id)).payments.length === 0,
    'MERGED_PAYMENT_LEDGER_MISMATCH',
  );

  const afterPay = await dash('cashier');

  check(
    afterPay.day === baseline.cashier.day &&
    money(afterPay.data.collected_today) -
      money(baseline.cashier.data.collected_today) ===
        money(bill.total) &&
    money(afterPay.data.cash_expected) -
      money(baseline.cashier.data.cash_expected) ===
        money(bill.total),
    'MERGED_REVENUE_MISMATCH',
  );

  pass({
    payment_id: report.payment_id,
    subtotal: bill.subtotal,
    total: bill.total,
    paid: paid.payment.amount,
    remaining: 0,
    payment_count: 1,
  });

  // TM-011: Close and cleanup both tables
  gate(11);

  const paidOrder = await order(primary.order_id);

  check(
    paidOrder.status === 'PAID' &&
    money(paidOrder.amount_due) === 0,
    'ORDER_NOT_SAFE_TO_CLOSE',
  );

  for (const id of [tableA.id, tableB.id]) {
    const t = await table(id);

    check(
      t.status === 'CLEANING' &&
      t.current_session_id === null &&
      t.merged_into_table_id === null,
      'MERGED_TABLE_NOT_RELEASED',
    );
  }

  await post(
    `${orderPath}/close`,
    'cashier',
    undefined, 200, 'CLOSE_PRIMARY_ORDER',
  );

  check(
    (await order(primary.order_id)).status === 'CLOSED',
    'PRIMARY_ORDER_NOT_CLOSED',
  );

  for (const id of [tableA.id, tableB.id]) {
    const t = await table(id);

    check(
      t.status === 'CLEANING' &&
      t.current_session_id === null,
      'TABLE_NOT_SAFE_TO_CLEAN',
    );

    await post(
      `/api/v1/tables/${id}/mark-clean`,
      'waiter',
      undefined, 200, 'CLEAN_OWNED_TABLE',
    );
  }

  const finalTables = await tables();

  check(
    finalTables.length === originalTables.length &&
    finalTables.every(t =>
      clean(t) &&
      originalTables.some(old =>
        JSON.stringify(identity(old)) ===
          JSON.stringify(identity(t)),
      ),
    ),
    'FINAL_TABLE_BASELINE_MISMATCH',
  );

  check(
    (await queue()).length === 0,
    'ACTIVE_KITCHEN_TICKETS_REMAIN',
  );

  report.cleanup_verified = true;

  pass({
    tables_available: finalTables.length,
    layout_preserved: true,
    active_queue: 0,
    payment_history_retained: true,
  });

  await dashboardCheckpoint(
    'DM-007', 'cleanup',
  );

  // TM-012: Post-lifecycle audit
  gate(12);

  const finalOrder = await order(primary.order_id);
  const oldOrder = await order(secondary.order_id);

  check(
    finalOrder.status === 'CLOSED' &&
    finalOrder.items.length === 2 &&
    finalOrder.items.every(i => i.status === 'SERVED') &&
    oldOrder.status === 'CLOSED' &&
    oldOrder.items.length === 0,
    'FINAL_ORDER_HISTORY_MISMATCH',
  );

  const done = (await queue('?status=DONE')).filter(q =>
    [primary.item_id, secondary.item_id]
      .includes(q.order_item_id),
  );

  check(
    done.length === 2 &&
    done.every(q =>
      q.order_id === primary.order_id &&
      q.item_status === 'SERVED' &&
      [primary.ticket_id, secondary.ticket_id].includes(q.id),
    ),
    'FINAL_KDS_HISTORY_MISMATCH',
  );

  const params = new URLSearchParams({
    order_id: primary.order_id,
    limit: '500',
  });

  params.append('entity_id', primary.session_id);
  params.append('entity_id', secondary.session_id);
  params.append('entity_id', secondary.order_id);

  const logs = await get(
    `/api/v1/audit-logs?${params}`,
    'supervisor',
  );

  for (const [action, entity, actor] of [
    ['TABLE_TRANSFERRED', primary.session_id, 'qa3_waiter'],
    ['TABLE_MERGED', primary.session_id, 'qa3_waiter'],
    ['ORDER_MERGED', secondary.order_id, 'qa3_waiter'],
    ['PAYMENT_RECORDED', primary.order_id, 'qa3_cashier'],
    ['ORDER_CLOSED', primary.order_id, 'qa3_cashier'],
  ]) {
    check(
      logs.filter(l =>
        l.action === action &&
        l.entity_id === entity &&
        l.staff_username === actor,
      ).length === 1,
      `AUDIT_MISMATCH_${action}`,
    );
  }

  const finalLedger = await ledger(primary.order_id);

  check(
    finalLedger.order_status === 'CLOSED' &&
    finalLedger.payments.length === 1 &&
    finalLedger.payments[0].id === report.payment_id &&
    money(finalLedger.summary.remaining) === 0 &&
    (await ledger(secondary.order_id)).payments.length === 0,
    'FINAL_LEDGER_MISMATCH',
  );

  const finalCashier = await dash('cashier');

  check(
    finalCashier.day === afterPay.day &&
    money(finalCashier.data.collected_today) ===
      money(afterPay.data.collected_today),
    'REVENUE_CHANGED_AFTER_CLOSE',
  );

  pass({
    completed_tickets: done.map(ticketSnapshot),
    primary_order_closed: true,
    secondary_order_closed: true,
    payment_count: 1,
    audit_actions_verified: 5,
  });
}

// ============================================================
// EXECUTION
// ============================================================

try {
  await prepare();

  if (await approve()) {
    report.status = 'EXECUTING';

    await execute();

    report.status = 'TRANSFER_MERGE_COMPLETED';

  } else {
    report.status = 'PLAN_ONLY';
  }

} catch (e) {
  if (report.checks[active] !== 'PASS') {
    report.checks[active] = 'FAIL';
  }

  report.errors.push({
    checkpoint: active,
    reason: String(e.message)
      .replace(/https?:\/\/\S+/g, '[URL_REDACTED]')
      .slice(0, 300),
  });

  report.status = report.business_write_attempts > 0
    ? 'STOPPED_RECONCILIATION_REQUIRED'
    : 'BLOCKED_BEFORE_WRITE';

  if (report.business_write_attempts > 0) {
    try {
      report.reconciliation = (await tables())
        .filter(t =>
          [tableA.id, tableB.id].includes(t.id),
        )
        .map(t => ({
          table_id: t.id,
          code: t.code,
          status: t.status,
          current_session_id: t.current_session_id,
          merged_into_table_id: t.merged_into_table_id,
        }));

    } catch {
      report.reconciliation_failed = true;
    }
  }

} finally {
  await observerClose();

  for (const ws of sockets) {
    try { ws.close(); } catch {}
  }

  try {
    report.build_after = await version();

    report.build_stable =
      report.build_before === SHA &&
      report.build_after === SHA;

  } catch {
    report.errors.push({
      reason: 'FINAL_BUILD_CHECK_FAILED',
    });
  }

  report.passed = Object.values(report.checks)
    .filter(v => v === 'PASS').length;

  report.failed = Object.values(report.checks)
    .filter(v => v === 'FAIL').length;

  report.blocked = Object.values(report.checks)
    .filter(v => v === 'BLOCKED').length;

  report.accepted =
    report.status === 'TRANSFER_MERGE_COMPLETED' &&
    report.passed === 12 &&
    report.failed === 0 &&
    report.blocked === 0 &&
    report.errors.length === 0 &&
    report.cleanup_verified &&
    report.websocket_verified &&
    report.build_stable &&
    report.operator_attested_approval;

  report.api_ws_accepted = report.accepted;

  report.dashboard_passed = Object.values(
    report.dashboard_checks,
  ).filter(v => v === 'PASS').length;

  report.dashboard_failed = Object.values(
    report.dashboard_checks,
  ).filter(v => v === 'FAIL').length;

  report.dashboard_accepted =
    report.dashboard_passed === 7 &&
    report.dashboard_errors.length === 0 &&
    report.browser_write_attempts === 0 &&
    report.browser_cleanup &&
    report.dashboard_screenshots.length === 15 &&
    new Set(report.dashboard_screenshots).size === 15 &&
    report.dashboard_screenshots.every(name => {
      try {
        return readFileSync(resolve(DIR, name))
          .subarray(0, 8).toString('hex') ===
            '89504e470d0a1a0a';
      } catch {
        return false;
      }
    });

  report.ui_verified = report.dashboard_accepted;

  report.accepted =
    report.api_ws_accepted &&
    report.dashboard_accepted &&
    report.business_write_attempts === 22;

  console.log('\n===== DASHBOARD TRANSFER MERGE CHECKS =====');

  for (const [id, status] of Object.entries(
    report.dashboard_checks,
  )) {
    console.log(`${id}: ${status}`);
  }

  console.log('Dashboard passed:', report.dashboard_passed);
  console.log('Dashboard failed:', report.dashboard_failed);
  console.log('Dashboard accepted:', report.dashboard_accepted);
  console.log('Screenshots:', report.dashboard_screenshots.length);
  console.log('Browser writes:', report.browser_write_attempts);
  console.log('Browser cleanup:', report.browser_cleanup);
  console.log('Full-case KPI increment: 0');

  if (report.dashboard_errors.length) {
    console.log(
      JSON.stringify(report.dashboard_errors, null, 2),
    );
  }

  report.coverage = report.accepted
    ? 'TRANSFER_MERGE_API_WS_DASHBOARD_UI'
    : report.status === 'PLAN_ONLY'
      ? 'READ_ONLY_PLAN'
      : 'NOT_ACCEPTED';

  for (const key of Object.keys(tokens)) {
    delete tokens[key];
  }

  save();

  console.log('\n===== LDK-14B.1B DASHBOARD SIT002 RESULT =====');

  console.log('Status:', report.status);
  console.log('QA SHA:', QA_SHA);
  console.log('Build before:', report.build_before);
  console.log('Build after:', report.build_after);
  console.log('Build stable:', report.build_stable);

  for (const [id, status] of Object.entries(report.checks)) {
    console.log(`${id}: ${status}`);
  }

  console.log('Passed:', report.passed);
  console.log('Failed:', report.failed);
  console.log('Blocked:', report.blocked);

  console.log('Fixtures:', JSON.stringify(report.fixtures));

  console.log('Payment ID:', report.payment_id || null);

  console.log(
    'Business write attempts:',
    report.business_write_attempts,
  );

  console.log('Cleanup verified:', report.cleanup_verified);
  console.log('WebSocket verified:', report.websocket_verified);
  console.log('Dashboard UI verified:', report.ui_verified);
  console.log('Full-case passed: false');
  console.log('Coverage:', report.coverage);
  console.log('Evidence:', output);
  console.log('Accepted:', report.accepted);

  if (report.errors.length) {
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