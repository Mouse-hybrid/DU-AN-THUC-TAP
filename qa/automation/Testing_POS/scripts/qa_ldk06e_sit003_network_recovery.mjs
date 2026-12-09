import {
  readFileSync,
  writeFileSync,
  mkdirSync,
} from 'node:fs';

import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { createInterface } from 'node:readline/promises';

const require = createRequire(
  resolve('qa/automation/Testing_POS/package.json'),
);

const { chromium, expect } =
  require('@playwright/test');

// ============================================================
// CONFIGURATION
// ============================================================

const BASE = 'https://staging.novapos.io.vn';
const SHA = '9aedf44e5e74bae513e1ff87cd7f7715adfce75f';
const QA_SHA = '80f78683ece2615e5a89a405e2c94ff5e4abcea8';
const OUTLET = 'bf3373d1-afba-406a-8b5c-edbe5b076a67';

const DIR = resolve('evidence/AFG_POS');
mkdirSync(DIR, { recursive: true });

const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const tag = `QA-SIT-003-${randomUUID()}`;

const output = resolve(
  DIR,
  `LDK06E_SIT003_NETWORK_RECOVERY_${stamp}.json`,
);

const report = {
  suite: 'QA-SIT-003 Network Recovery',
  qa_sha: QA_SHA,
  expected_sha: SHA,
  outlet_id: OUTLET,

  status: 'PREPARING',

  build_before: null,
  build_after: null,
  build_stable: false,

  checks: {},
  observations: {},
  errors: [],
  mutations: [],
  screenshots: [],

  fixture: {},

  login_attempts: 0,
  read_requests: 0,
  business_write_attempts: 0,
  unexpected_browser_writes: 0,

  approval_reference: null,
  operator_attested_approval: false,
  rfi_12_independently_verified: false,

  layout_restored: false,
  cleanup_verified: false,
  browser_cleanup: false,

  full_case_passed: false,
  accepted: false,
};

for (let i = 1; i <= 12; i++) {
  report.checks[`REC-${String(i).padStart(3, '0')}`] =
    'BLOCKED';
}

const auths = {};
const observers = {};

let active = 'REC-001';

let browser;
let harness;
let fault;

let baselineTables;
let original;
let targetPosition;
let menu;
let baseline;
let layoutAuditBefore;

const f = report.fixture;

const sleep = ms =>
  new Promise(r => setTimeout(r, ms));

function check(value, reason) {
  if (!value) throw new Error(reason);
}

function save() {
  writeFileSync(output, JSON.stringify(report, null, 2));
}

function gate(n) {
  active = `REC-${String(n).padStart(3, '0')}`;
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

  check(Number.isSafeInteger(n), 'MONEY_RANGE');

  return n;
}

async function waitFor(fn, reason, timeout = 12000) {
  const end = Date.now() + timeout;

  while (Date.now() < end) {
    const value = await fn();

    if (value) return value;

    await sleep(100);
  }

  throw new Error(reason);
}

function clean(t) {
  return (
    t?.status === 'AVAILABLE' &&
    t.current_session_id === null &&
    t.merged_into_table_id === null &&
    t.ordered_items === 0 &&
    t.ready_items === 0 &&
    Number.isInteger(t.pos_x) &&
    Number.isInteger(t.pos_y)
  );
}

function identity(t) {
  return [
    t.id, t.code, t.area_id, t.seats,
    t.shape, t.rotated, t.pos_x, t.pos_y,
  ];
}

// ============================================================
// SAFE HTTP TRANSPORT
// ============================================================

async function http(
  path,
  role = null,
  {
    method = 'GET',
    body,
    expected = 200,
    key,
    label = 'API',
  } = {},
) {
  check(
    path.startsWith('/') && !path.startsWith('//'),
    'INVALID_PATH',
  );

  const login = path === '/api/v1/auth/login';
  const write = !login && method !== 'GET';

  let entry;

  if (write) {
    check(
      report.operator_attested_approval,
      'WRITE_NOT_AUTHORIZED',
    );

    entry = {
      checkpoint: active,
      operation: label,
      method,
      idempotency_key: key || null,
      status: 'ATTEMPTING',
    };

    report.mutations.push(entry);
    report.business_write_attempts++;

    save();

  } else if (login) {
    report.login_attempts++;

  } else {
    report.read_requests++;
  }

  let response;

  try {
    response = await fetch(`${BASE}${path}`, {
      method,
      redirect: 'error',
      signal: AbortSignal.timeout(20000),

      headers: {
        Accept: 'application/json',

        ...(role ? {
          Authorization:
            `Bearer ${auths[role].accessToken}`,
        } : {}),

        ...(key ? {
          'Idempotency-Key': key,
        } : {}),

        ...(body !== undefined ? {
          'Content-Type': 'application/json',
        } : {}),
      },

      ...(body !== undefined ? {
        body: JSON.stringify(body),
      } : {}),
    });

  } catch {
    if (entry) {
      entry.status = 'OUTCOME_UNKNOWN';
      save();
    }

    throw new Error(`${label}_TRANSPORT_ERROR`);
  }

  if (entry) {
    entry.http_status = response.status;

    entry.status =
      response.status === expected
        ? 'HTTP_ACCEPTED'
        : 'HTTP_UNEXPECTED';

    save();
  }

  check(
    response.status === expected,
    `${label}_HTTP_${response.status}_EXPECTED_${expected}`,
  );

  return {
    status: response.status,
    total: response.headers.get('X-Total-Count'),
    body: await response.json(),
  };
}

const get = async (path, role = null) =>
  (await http(path, role)).body;

async function version() {
  const v = await get('/version');

  check(
    v.environment === 'staging' &&
    v.commit === SHA,
    'BUILD_CHANGED',
  );

  return v.commit;
}

async function write(
  path, role, body, expected, label,
  key = randomUUID(), method = 'POST',
) {
  await version();

  return (await http(path, role, {
    method, body, expected, key, label,
  })).body;
}

async function auth(role, permissions) {
  const supervisor = role === 'supervisor';

  const password = supervisor
    ? process.env.DES05_SUPERVISOR_PASSWORD
    : process.env.DES05_SEED_PASSWORD;

  check(password, `PASSWORD_MISSING_${role}`);

  const r = (await http(
    '/api/v1/auth/login',
    null,
    {
      method: 'POST',
      body: {
        username: supervisor
          ? 'qa3_admin'
          : `qa3_${role}`,
        password,
      },
      label: 'LOGIN',
    },
  )).body;

  check(
    r.access_token && r.staff &&
    Number(r.expires_in_minutes) > 0,
    'LOGIN_SCHEMA_MISMATCH',
  );

  auths[role] = {
    accessToken: r.access_token,
    staff: r.staff,
    expiresAt: Date.now() +
      Number(r.expires_in_minutes) * 60000,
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

async function table() {
  const t = (await tables()).find(x => x.id === f.table_id);

  check(t, 'OWNED_TABLE_MISSING');

  return t;
}

function op() {
  check(f.order_id, 'ORDER_ID_MISSING');

  return `/api/v1/orders/${f.order_id}`;
}

async function order() {
  const o = await get(op(), 'waiter');

  check(
    o.id === f.order_id &&
    o.table_id === f.table_id &&
    o.table_session_id === f.session_id,
    'ORDER_OWNERSHIP_LOST',
  );

  return o;
}

async function owned() {
  const t = await table();

  check(
    t.current_session_id === f.session_id &&
    ['OCCUPIED', 'BILLING'].includes(t.status),
    'SESSION_OWNERSHIP_LOST',
  );

  return t;
}

async function queue(query = '') {
  return get(`/api/v1/kitchen/queue${query}`, 'kitchen');
}

async function ownedTickets(query = '') {
  return (await queue(query)).filter(
    q => q.order_id === f.order_id,
  );
}

async function ledger() {
  return get(`${op()}/payments`, 'cashier');
}

async function dash(role) {
  const r = await get(
    `/api/v1/dashboard?view=${role}`,
    role,
  );

  check(r.view === role && r[role], 'DASHBOARD_SCHEMA');

  return r;
}

async function layoutAuditCount() {
  const params = new URLSearchParams({
    entity_id: f.table_id,
    action: 'TABLE_UPDATED',
    limit: '1',
  });

  const r = await http(
    `/api/v1/audit-logs?${params}`,
    'supervisor',
  );

  check(
    r.total !== null &&
    Number.isInteger(Number(r.total)),
    'AUDIT_TOTAL_MISSING',
  );

  return Number(r.total);
}

// ============================================================
// SAFE LAYOUT TARGET
// ============================================================

function footprint(t) {
  const n = Number(t.seats);

  if (t.shape === 'STOOL') return [1, 1];

  if (t.shape === 'ROUND') {
    const side = n <= 4 ? 2 : n <= 8 ? 3 : 4;
    return [side, side];
  }

  const w = n <= 4 ? 2 : n <= 8 ? 4 : 6;

  return t.rotated ? [2, w] : [w, 2];
}

function overlap(a, b) {
  return (
    a.x < b.x + b.w &&
    a.x + a.w > b.x &&
    a.y < b.y + b.h &&
    a.y + a.h > b.y
  );
}

async function choosePosition(t, rows) {
  const areas = await get(
    '/api/v1/areas?active_only=true',
    'supervisor',
  );

  const area = areas.find(a => a.id === t.area_id);

  check(
    area &&
    Number.isInteger(area.cols) &&
    Number.isInteger(area.rows),
    'LAYOUT_AREA_MISSING',
  );

  const [w, h] = footprint(t);

  const obstacles = rows
    .filter(x =>
      x.id !== t.id &&
      x.area_id === t.area_id &&
      Number.isInteger(x.pos_x) &&
      Number.isInteger(x.pos_y),
    )
    .map(x => {
      const [ow, oh] = footprint(x);

      return {
        x: x.pos_x, y: x.pos_y,
        w: ow, h: oh,
      };
    });

  for (const d of area.decor || []) {
    if (d.kind !== 'ZONE') obstacles.push(d);
  }

  const candidates = [];

  for (let y = 0; y + h <= area.rows; y++) {
    for (let x = 0; x + w <= area.cols; x++) {

      if (x === t.pos_x && y === t.pos_y) continue;

      const rect = { x, y, w, h };

      if (obstacles.some(o => overlap(rect, o))) {
        continue;
      }

      candidates.push({
        pos_x: x,
        pos_y: y,
        distance:
          Math.abs(x - t.pos_x) +
          Math.abs(y - t.pos_y),
      });
    }
  }

  candidates.sort((a, b) => a.distance - b.distance);

  check(candidates.length > 0, 'NO_SAFE_LAYOUT_POSITION');

  return {
    pos_x: candidates[0].pos_x,
    pos_y: candidates[0].pos_y,
  };
}

// ============================================================
// BROWSER FAULT INJECTION HARNESS
// ============================================================

async function startHarness() {
  const context = await browser.newContext({
    serviceWorkers: 'block',
  });

  harness = await context.newPage();

  await context.route('**/*', async route => {
    const req = route.request();
    const url = new URL(req.url());

    if (
      url.origin === BASE &&
      url.pathname === '/__qa_recovery_harness' &&
      req.method() === 'GET'
    ) {
      return route.fulfill({
        status: 200,
        contentType: 'text/html',
        body: '<html><title>QA Recovery Harness</title></html>',
      });
    }

    if (
      fault &&
      !fault.used &&
      url.origin === BASE &&
      url.pathname + url.search === fault.path &&
      req.method() === fault.method
    ) {
      fault.used = true;

      try {
        // REAL staging request. No mocked API response.
        const upstream = await route.fetch({
          maxRetries: 0,
          maxRedirects: 0,
          timeout: 20000,
        });

        fault.upstream_status = upstream.status();

        await upstream.dispose();

      } catch {
        fault.upstream_unknown = true;
      }

      // Browser never receives the server response.
      await route.abort('failed');

      return;
    }

    if (!['GET', 'HEAD'].includes(req.method())) {
      report.unexpected_browser_writes++;
    }

    return route.abort();
  });

  await harness.goto(`${BASE}/__qa_recovery_harness`);
}

async function dropResponse(
  path, role, method, body, expected, label,
  key = null,
) {
  check(
    report.operator_attested_approval,
    'WRITE_NOT_AUTHORIZED',
  );

  await version();

  fault = {
    path,
    method,
    used: false,
    upstream_status: null,
    upstream_unknown: false,
  };

  const entry = {
    checkpoint: active,
    operation: label,
    method,
    idempotency_key: key,
    status: 'ATTEMPTING',
  };

  report.mutations.push(entry);
  report.business_write_attempts++;

  save();

  let result;

  try {
    result = await harness.evaluate(
      async ({ path, method, body, token, key }) => {
        try {
          const r = await fetch(path, {
            method,
            redirect: 'error',

            headers: {
              Authorization: `Bearer ${token}`,
              Accept: 'application/json',

              ...(body !== undefined ? {
                'Content-Type': 'application/json',
              } : {}),

              ...(key ? {
                'Idempotency-Key': key,
              } : {}),
            },

            ...(body !== undefined ? {
              body: JSON.stringify(body),
            } : {}),
          });

          return {
            client_received_response: true,
            status: r.status,
          };

        } catch (e) {
          return {
            client_received_response: false,
            error_name: e.name,
          };
        }
      },
      {
        path, method, body, key,
        token: auths[role].accessToken,
      },
    );

  } catch {
    entry.status = 'OUTCOME_UNKNOWN';
    save();
    throw new Error('FAULT_INJECTION_EXECUTION_FAILED');
  }

  entry.upstream_status = fault.upstream_status;

  entry.client_received_response =
    result.client_received_response;

  entry.status =
    fault.used &&
    fault.upstream_status === expected &&
    result.client_received_response === false
      ? 'SERVER_ACCEPTED_CLIENT_RESPONSE_LOST'
      : 'OUTCOME_UNKNOWN';

  save();

  check(
    entry.status ===
      'SERVER_ACCEPTED_CLIENT_RESPONSE_LOST' &&
    result.error_name === 'TypeError',
    `${label}_FAULT_NOT_VERIFIED`,
  );

  fault = null;

  return {
    upstream_status: entry.upstream_status,
    client_received_response: false,
  };
}

// ============================================================
// REAL DASHBOARD OBSERVERS
// ============================================================

const labels = {
  waiter: 'Ph\u1ee5c v\u1ee5',
  kitchen: 'B\u1ebfp',
  cashier: 'Thu ng\u00e2n',
};

async function startObserver(role) {
  const context = await browser.newContext({
    viewport: { width: 1366, height: 768 },
    timezoneId: 'Asia/Ho_Chi_Minh',
    serviceWorkers: 'block',
  });

  await context.addInitScript(
    ({ origin, auth }) => {
      if (location.origin !== origin) return;

      localStorage.setItem('pos_auth', JSON.stringify(auth));

      const Native = window.WebSocket;

      window.__qaSockets = [];

      window.WebSocket = class extends Native {
        constructor(...args) {
          super(...args);

          window.__qaSockets.push(this);

          this.addEventListener('open', () => {
            this.qaOpenedAt = Date.now();
          });
        }
      };
    },
    { origin: BASE, auth: auths[role] },
  );

  await context.route('**/*', route => {
    const req = route.request();
    const url = new URL(req.url());

    if (url.origin !== BASE) {
      return route.abort();
    }

    if (!['GET', 'HEAD'].includes(req.method())) {
      report.unexpected_browser_writes++;
      return route.abort();
    }

    return route.continue();
  });

  const page = await context.newPage();

  const state = {
    context,
    page,
    responses: [],
    events: [],
    connections: 0,
    pongs: 0,
  };

  observers[role] = state;

  const started = new WeakMap();

  page.on('request', req => {
    started.set(req, Date.now());
  });

  page.on('response', async res => {
    try {
      const url = new URL(res.url());

      if (
        url.origin !== BASE ||
        url.pathname !== '/api/v1/dashboard' ||
        url.searchParams.get('view') !== role ||
        res.status() !== 200
      ) return;

      const body = await res.json();

      if (body.view !== role || !body[role]) return;

      state.responses.push({
        started: started.get(res.request()) || 0,
        data: body[role],
      });

    } catch {}
  });

  page.on('websocket', ws => {
    const url = new URL(ws.url());

    const channel =
      role === 'kitchen' ? 'kitchen' : 'tables';

    if (
      url.hostname !== new URL(BASE).hostname ||
      url.pathname !== '/api/v1/ws' ||
      url.searchParams.get('channel') !== channel
    ) return;

    state.connections++;

    ws.on('framereceived', ({ payload }) => {
      try {
        const m = JSON.parse(String(payload));

        if (m.type === 'pong') {
          state.pongs++;
          return;
        }

        state.events.push({
          type: m.type,
          order_id: m.data?.order_id,
          item_id: m.data?.item_id,
          reason: m.data?.reason,
          status: m.data?.status,
        });

      } catch {}
    });
  });

  await page.goto(`${BASE}/dashboard`, {
    waitUntil: 'domcontentloaded',
  });

  await expect(
    page.getByRole('heading', {
      name: labels[role],
      exact: true,
    }),
  ).toBeVisible({ timeout: 15000 });

  await waitFor(
    () => state.responses.length > 0,
    `DASHBOARD_RESPONSE_MISSING_${role}`,
  );

  await waitFor(
    () => page.evaluate(() =>
      window.__qaSockets.some(s => s.readyState === 1),
    ),
    `SOCKET_NOT_OPEN_${role}`,
  );

  await ping(role);
}

async function ping(role) {
  const s = observers[role];
  const old = s.pongs;

  await s.page.evaluate(() => {
    window.__qaSockets
      .find(x => x.readyState === 1)
      .send('ping');
  });

  await waitFor(
    () => s.pongs > old,
    `PONG_MISSING_${role}`,
  );
}

async function fresh(role, since, predicate) {
  return waitFor(
    () => observers[role].responses.find(
      r => r.started >= since &&
           predicate(r.data),
    ),
    `REST_RESYNC_MISSING_${role}`,
    15000,
  );
}

async function kpi(role, label, value) {
  const page = observers[role].page;

  const card = page
    .locator('.nova-dash-kpis .nova-stat-card')
    .filter({
      has: page.getByText(label, { exact: true }),
    });

  await expect(card.locator('strong')).toHaveText(
    String(value),
    { timeout: 7000 },
  );
}

async function shot(label, role) {
  const page = observers[role].page;

  check(
    new URL(page.url()).pathname === '/dashboard',
    'SCREENSHOT_PATH_INVALID',
  );

  const name =
    `LDK06E_SIT003_${stamp}_${label}_${role}.png`;

  await page.screenshot({
    path: resolve(DIR, name),
    fullPage: true,
    animations: 'disabled',
  });

  report.screenshots.push(name);
  save();
}

function waiterMap() {
  return observers.waiter.page.locator(
    `a.nova-dash-table[aria-label^="B\u00e0n ${f.table_code},"]`,
  );
}

async function verifyMapPosition(position) {
  await waitFor(
    () => waiterMap().evaluate(el =>
      ({
        x: parseFloat(el.style.left) / 48,
        y: parseFloat(el.style.top) / 48,
      }),
    ).then(v =>
      v.x === position.pos_x &&
      v.y === position.pos_y,
    ),
    'LAYOUT_UI_NOT_SYNCHRONIZED',
  );
}

// ============================================================
// REC-001: PREFLIGHT
// ============================================================

async function prepare() {
  report.build_before = await version();

  const previous = JSON.parse(readFileSync(
    resolve(
      DIR,
      'LDK06E_SIT002_TRANSFER_MERGE_2026-12-09T13-00-09-328Z.json',
    ),
    'utf8',
  ));

  check(
    previous.accepted === true &&
    previous.cleanup_verified === true &&
    previous.passed === 12 &&
    previous.build_after === SHA &&
    previous.outlet_id === OUTLET,
    'SIT002_NOT_ACCEPTED',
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
    'ORDER_WRITE',
    'SEND_TO_KITCHEN',
    'SERVE_FOOD',
    'REQUEST_BILLING',
    'TABLE_MARK_CLEAN',
  ]);

  await auth('kitchen', [
    'VIEW_KDS',
    'KITCHEN_ACTION',
  ]);

  await auth('cashier', ['PROCESS_PAYMENT']);

  await auth('supervisor', [
    'TABLE_LAYOUT_MANAGE',
    'AUDIT_READ',
  ]);

  baselineTables = await tables();

  check(
    baselineTables.length === 3 &&
    baselineTables.every(clean) &&
    (await queue()).length === 0,
    'QA3_NOT_ISOLATED',
  );

  original = baselineTables.find(
    t => t.id === '57badca1-710d-4fd0-9abe-8dfe8a8e490b',
  );

  check(
    original?.code === 'Q3-1' &&
    original.seats >= 2,
    'TABLE_FIXTURE_MISMATCH',
  );

  f.table_id = original.id;
  f.table_code = original.code;

  targetPosition = await choosePosition(
    original,
    baselineTables,
  );

  const rows = await get(
    '/api/v1/menu?available_only=true',
    'waiter',
  );

  menu = rows.find(
    i => i.id === '4e190566-e761-410d-9a3f-1a995ce2ddde',
  );

  check(
    menu?.is_available === true &&
    menu.has_modifiers === false &&
    money(menu.price) > 0 &&
    Number(menu.prep_minutes) > 0,
    'MENU_FIXTURE_NOT_READY',
  );

  const stations = await get(
    '/api/v1/kitchen/stations',
    'kitchen',
  );

  check(
    stations.some(s =>
      s.id === menu.station_id &&
      s.is_active === true,
    ),
    'STATION_NOT_ACTIVE',
  );

  pass({
    table: f.table_code,
    original_position: {
      pos_x: original.pos_x,
      pos_y: original.pos_y,
    },
    target_position: targetPosition,
    menu_id: menu.id,
    price: menu.price,
    prep_minutes: menu.prep_minutes,
    roles_verified: 4,
  });

  console.log('\n===== QA-SIT-003 EXECUTION PLAN =====');
  console.log('Table:', f.table_code);

  console.log(
    'Original position:',
    original.pos_x,
    original.pos_y,
  );

  console.log('Temporary position:', targetPosition);
  console.log('Menu:', menu.name);
  console.log('Subtotal:', menu.price);
  console.log('Payment method: CASH');
  console.log('Business writes before approval: 0');
  console.log('RFI-LDK-12 approval: NOT VERIFIED');
}

async function approve() {
  const rl = createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  try {
    console.log(
      'Required: approved SIT-003 fault injection, ' +
      'temporary layout changes, CASH test records, ' +
      'and exclusive QA3 fixture use.',
    );

    const mode = await rl.question(
      'Type APPLY_QA_SIT003 or Enter for PLAN only: ',
    );

    if (mode !== 'APPLY_QA_SIT003') return false;

    const ref = (
      await rl.question(
        'Actual approval reference (no secrets): ',
      )
    ).trim();

    check(
      /^[A-Za-z0-9][A-Za-z0-9._/#-]{2,99}$/.test(ref),
      'APPROVAL_REFERENCE_REQUIRED',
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
// INTEGRATED RECOVERY
// ============================================================

async function execute() {
  browser = await chromium.launch({
    headless: true,
    args: [
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
      '--disable-backgrounding-occluded-windows',
    ],
  });

  await startHarness();

  for (const role of [
    'waiter', 'kitchen', 'cashier',
  ]) {
    await startObserver(role);
  }

  check(
    (await tables()).every(clean) &&
    (await queue()).length === 0 &&
    JSON.stringify(identity(await table())) ===
      JSON.stringify(identity(original)),
    'FIXTURE_CHANGED_AFTER_APPROVAL',
  );

  const livePosition = await choosePosition(
    original,
    await tables(),
  );

  check(
    JSON.stringify(livePosition) ===
      JSON.stringify(targetPosition),
    'LAYOUT_TARGET_CHANGED',
  );

  baseline = {
    waiter: await dash('waiter'),
    kitchen: await dash('kitchen'),
    cashier: await dash('cashier'),
  };

  layoutAuditBefore = await layoutAuditCount();

  // REC-002: Layout PATCH response loss
  gate(2);

  const tablePath = `/api/v1/tables/${f.table_id}`;

  const layoutFault = await dropResponse(
    tablePath,
    'supervisor',
    'PATCH',
    targetPosition,
    200,
    'DROP_LAYOUT_RESPONSE',
  );

  pass(layoutFault);

  // REC-003: Reconcile BEFORE retry; restore layout.
  gate(3);

  const moved = await table();

  check(
    clean(moved) &&
    moved.pos_x === targetPosition.pos_x &&
    moved.pos_y === targetPosition.pos_y &&
    await layoutAuditCount() === layoutAuditBefore + 1,
    'LAYOUT_SERVER_RECONCILIATION_FAILED',
  );

  let layoutUIVerified = false;

  try {
    await verifyMapPosition(targetPosition);
    await shot('REC-003_MOVED', 'waiter');
    layoutUIVerified = true;

  } catch {
    // Restore the owned layout even if UI observation fails.
  }

  const restore = {
    pos_x: original.pos_x,
    pos_y: original.pos_y,
  };

  await write(
    tablePath,
    'supervisor',
    restore,
    200,
    'RESTORE_LAYOUT',
    null,
    'PATCH',
  );

  check(
    JSON.stringify(identity(await table())) ===
      JSON.stringify(identity(original)) &&
    await layoutAuditCount() === layoutAuditBefore + 2,
    'LAYOUT_RESTORE_FAILED',
  );

  report.layout_restored = true;
  save();

  await verifyMapPosition(restore);
  await shot('REC-003_RESTORED', 'waiter');

  check(layoutUIVerified, 'MOVED_LAYOUT_UI_NOT_VERIFIED');

  pass({
    server_committed: true,
    blind_retry_performed: false,
    layout_idempotency_supported: false,
    layout_restored: true,
    audit_update_delta: 2,
    ui_position_verified: true,
  });

  // REC-004: Owned fixture + same-key item replay.
  gate(4);

  check(clean(await table()), 'TABLE_NOT_AVAILABLE');

  const session = await write(
    `${tablePath}/open-session`,
    'waiter',
    { guest_count: 2 },
    201,
    'OPEN_SESSION',
  );

  check(
    session.id &&
    session.table_id === f.table_id &&
    session.status === 'OPEN',
    'OPEN_SESSION_MISMATCH',
  );

  f.session_id = session.id;
  save();

  await owned();

  const created = await write(
    '/api/v1/orders',
    'waiter',
    { table_session_id: f.session_id },
    201,
    'CREATE_ORDER',
  );

  f.order_id = created.id;
  save();

  const empty = await order();

  check(
    empty.status === 'NEW' &&
    empty.items.length === 0,
    'NEW_ORDER_NOT_EMPTY',
  );

  const itemsPath = `${op()}/items`;
  const itemKey = randomUUID();

  const itemBody = {
    items: [{
      menu_item_id: menu.id,
      quantity: 1,
      note: tag,
    }],
  };

  await owned();

  const added = await write(
    itemsPath,
    'waiter',
    itemBody,
    201,
    'ADD_ITEM',
    itemKey,
  );

  check(
    added.items.length === 1 &&
    added.items[0].id &&
    added.items[0].menu_item_id === menu.id &&
    added.items[0].quantity === 1 &&
    money(added.items[0].unit_price) === money(menu.price),
    'ADD_ITEM_MISMATCH',
  );

  f.item_id = added.items[0].id;
  save();

  await owned();

  const replay = await write(
    itemsPath,
    'waiter',
    itemBody,
    201,
    'REPLAY_SAME_ITEM_KEY',
    itemKey,
  );

  const afterReplay = await order();

  check(
    replay.items.length === 1 &&
    replay.items[0].id === f.item_id &&
    afterReplay.items.length === 1 &&
    afterReplay.items[0].id === f.item_id &&
    afterReplay.current_version === added.current_version,
    'ITEM_REPLAY_DUPLICATED',
  );

  pass({
    same_item_id: true,
    item_count: 1,
    version_preserved: true,
  });

  // REC-005: Same key, different payload -> conflict.
  gate(5);

  await owned();

  await write(
    itemsPath,
    'waiter',
    {
      items: [{
        ...itemBody.items[0],
        quantity: 2,
      }],
    },
    409,
    'REJECT_CHANGED_ITEM_PAYLOAD',
    itemKey,
  );

  const afterConflict = await order();

  check(
    afterConflict.items.length === 1 &&
    afterConflict.items[0].id === f.item_id &&
    afterConflict.items[0].quantity === 1 &&
    afterConflict.current_version === added.current_version,
    'CONFLICT_MUTATED_ORDER',
  );

  pass({
    conflict_http_status: 409,
    item_count: 1,
    quantity_preserved: true,
  });

  // REC-006: Send-to-kitchen lost response.
  gate(6);

  await owned();

  const sendPath = `${op()}/send-to-kitchen`;
  const sendKey = randomUUID();

  const sendFault = await dropResponse(
    sendPath,
    'waiter',
    'POST',
    undefined,
    200,
    'DROP_SEND_RESPONSE',
    sendKey,
  );

  const sent = await order();
  const tickets = await ownedTickets();

  check(
    sent.items.length === 1 &&
    sent.items[0].id === f.item_id &&
    sent.items[0].status === 'SENT' &&
    tickets.length === 1 &&
    tickets[0].order_item_id === f.item_id &&
    tickets[0].status === 'QUEUED' &&
    tickets[0].station_id === menu.station_id,
    'SEND_SERVER_RECONCILIATION_FAILED',
  );

  f.ticket_id = tickets[0].id;
  save();

  pass({
    ...sendFault,
    rest_reconciled_before_retry: true,
    ticket_id: f.ticket_id,
  });

  // REC-007: Replay same send key.
  gate(7);

  await owned();

  const sentReplay = await write(
    sendPath,
    'waiter',
    undefined,
    200,
    'REPLAY_SEND_KEY',
    sendKey,
  );

  const afterSend = await order();
  const afterTickets = await ownedTickets();

  check(
    sentReplay.order.id === f.order_id &&
    afterSend.current_version === sent.current_version &&
    afterTickets.length === 1 &&
    afterTickets[0].id === f.ticket_id,
    'SEND_REPLAY_DUPLICATED_TICKET',
  );

  const kitchenBaseline = baseline.kitchen.kitchen;

  await kpi(
    'kitchen',
    '\u0110ang ch\u1edd',
    kitchenBaseline.queued.tickets + 1,
  );

  pass({
    ticket_count: 1,
    same_ticket_id: true,
    version_preserved: true,
  });

  // REC-008: Disconnect real dashboards.
  gate(8);

  const oldConnections = {};
  const oldReadyEvents = {};

  for (const role of Object.keys(observers)) {
    const s = observers[role];

    await shot('REC-008_BEFORE', role);

    oldConnections[role] = s.connections;

    oldReadyEvents[role] = s.events.filter(e =>
      e.order_id === f.order_id &&
      (
        e.reason === 'ITEM_READY' ||
        e.status === 'READY'
      ),
    ).length;

    await s.context.setOffline(true);

    await s.page.evaluate(() => {
      for (const socket of window.__qaSockets) {
        if ([0, 1].includes(socket.readyState)) {
          socket.close();
        }
      }
    });

    await waitFor(
      () => s.page.evaluate(() =>
        !navigator.onLine &&
        window.__qaSockets.every(
          socket => ![0, 1].includes(socket.readyState),
        ),
      ),
      `OFFLINE_SOCKET_NOT_CLOSED_${role}`,
    );
  }

  pass({
    offline_contexts: 3,
    active_observer_sockets: 0,
  });

  // REC-009: Real mutation during observer outage.
  gate(9);

  await owned();

  await write(
    `${op()}/items/${f.item_id}/mark-ready`,
    'kitchen',
    undefined,
    200,
    'MARK_READY_WHILE_OBSERVERS_OFFLINE',
  );

  const readyOrder = await order();

  check(
    readyOrder.items.length === 1 &&
    readyOrder.items[0].id === f.item_id &&
    readyOrder.items[0].status === 'READY',
    'OFFLINE_MUTATION_NOT_COMMITTED',
  );

  const readyTickets = await ownedTickets('?item_status=READY');

  check(
    readyTickets.length === 1 &&
    readyTickets[0].id === f.ticket_id &&
    readyTickets[0].status === 'DONE',
    'OFFLINE_KDS_MUTATION_MISMATCH',
  );

  for (const role of Object.keys(observers)) {
    const s = observers[role];

    check(
      await s.page.evaluate(() => !navigator.onLine) &&
      s.events.filter(e =>
        e.order_id === f.order_id &&
        (
          e.reason === 'ITEM_READY' ||
          e.status === 'READY'
        ),
      ).length === oldReadyEvents[role],
      `OBSERVER_DID_NOT_MISS_MUTATION_${role}`,
    );
  }

  pass({
    server_item_status: 'READY',
    server_ticket_status: 'DONE',
    mutation_committed_during_outage: true,
    observers_missed_event: true,
  });

  // REC-010: Reconnect without manual page reload.
  gate(10);

  try {
    for (const role of Object.keys(observers)) {
      const s = observers[role];
      const reconnectAt = Date.now();

      await s.context.setOffline(false);

      const openedAt = await waitFor(
        () => s.page.evaluate(since => {
          const socket = window.__qaSockets.find(
            x => x.readyState === 1 &&
                 x.qaOpenedAt >= since,
          );

          return socket?.qaOpenedAt || null;
        }, reconnectAt),
        `RECONNECT_FAILED_${role}`,
        20000,
      );

      check(
        s.connections > oldConnections[role],
        `NEW_SOCKET_NOT_OBSERVED_${role}`,
      );

      await ping(role);

      if (role === 'waiter') {
        await fresh(role, openedAt, d =>
          d.ready_items ===
            baseline.waiter.waiter.ready_items + 1 &&
          d.ready_list.some(
            r => r.order_item_id === f.item_id,
          ),
        );

        await kpi(
          role,
          'M\u00f3n ch\u1edd mang ra',
          baseline.waiter.waiter.ready_items + 1,
        );

      } else if (role === 'kitchen') {
        await fresh(role, openedAt, d =>
          d.done_today.tickets ===
            kitchenBaseline.done_today.tickets + 1 &&
          d.workload.tickets ===
            kitchenBaseline.workload.tickets,
        );

        await kpi(
          role,
          'Xong h\u00f4m nay',
          kitchenBaseline.done_today.tickets + 1,
        );

      } else {
        await fresh(role, openedAt, d =>
          d.billing_waiting.orders ===
            baseline.cashier.cashier.billing_waiting.orders,
        );

        await kpi(
          role,
          'Ch\u1edd thanh to\u00e1n',
          `${baseline.cashier.cashier.billing_waiting.orders} \u0111\u01a1n`,
        );
      }

      await shot('REC-010_RECOVERED', role);
    }

    pass({
      reconnected_roles: 3,
      rest_resync_verified: true,
      missed_mutation_recovered: true,
      manual_page_reload: false,
      mocked_websocket: false,
    });

  } catch (e) {
    report.checks[active] = 'FAIL';

    report.errors.push({
      checkpoint: active,
      reason: 'DASHBOARD_RECONNECT_OR_RESYNC_FAILED',
    });

    console.log(`${active}: FAIL`);
    save();

    // Continue approved business lifecycle if ownership is safe.
  }

  // REC-011: Payment response loss and replay.
  gate(11);

  await owned();

  await write(
    `${op()}/items/${f.item_id}/pickup`,
    'waiter',
    undefined, 200, 'PICKUP',
  );

  await owned();

  await write(
    `${op()}/items/${f.item_id}/served`,
    'waiter',
    undefined, 200, 'SERVE',
  );

  check(
    (await order()).status === 'SERVED',
    'ORDER_NOT_SERVED',
  );

  await owned();

  await write(
    `${op()}/request-billing`,
    'waiter',
    undefined, 200, 'BILLING',
  );

  const bill = await order();

  check(
    bill.status === 'BILLING' &&
    bill.items.length === 1 &&
    bill.items[0].id === f.item_id &&
    money(bill.amount_due) === money(bill.total) &&
    money(bill.total) > 0 &&
    (await ledger()).payments.length === 0,
    'PAYMENT_PRECONDITION_FAILED',
  );

  const cashBefore = await dash('cashier');

  check(
    cashBefore.day_start === baseline.cashier.day_start,
    'REPORTING_DAY_CHANGED',
  );

  const paymentPath = `${op()}/payments`;
  const paymentKey = randomUUID();

  const paymentBody = {
    method: 'CASH',
    amount: bill.amount_due,
    cash_received: bill.amount_due,
    expected_total: bill.total,
    note: tag,
  };

  await owned();

  const paymentFault = await dropResponse(
    paymentPath,
    'cashier',
    'POST',
    paymentBody,
    201,
    'DROP_PAYMENT_RESPONSE',
    paymentKey,
  );

  // Reconcile ledger before sending any replay.
  const paidLedger = await ledger();

  check(
    paidLedger.order_status === 'PAID' &&
    paidLedger.payments.length === 1 &&
    paidLedger.payments[0].status === 'SUCCEEDED' &&
    paidLedger.payments[0].method === 'CASH' &&
    money(paidLedger.payments[0].amount) ===
      money(bill.total) &&
    money(paidLedger.summary.remaining) === 0,
    'PAYMENT_RECONCILIATION_FAILED',
  );

  f.payment_id = paidLedger.payments[0].id;
  save();

  check(
    (await order()).status === 'PAID' &&
    (await table()).status === 'CLEANING',
    'PAID_FIXTURE_STATE_MISMATCH',
  );

  const replayPayment = await write(
    paymentPath,
    'cashier',
    paymentBody,
    201,
    'REPLAY_PAYMENT_KEY',
    paymentKey,
  );

  const finalLedger = await ledger();
  const cashAfter = await dash('cashier');

  check(
    replayPayment.payment.id === f.payment_id &&
    finalLedger.payments.length === 1 &&
    finalLedger.payments[0].id === f.payment_id &&
    money(finalLedger.summary.remaining) === 0 &&
    cashAfter.day_start === cashBefore.day_start &&
    money(cashAfter.cashier.collected_today) -
      money(cashBefore.cashier.collected_today) ===
        money(bill.total) &&
    money(cashAfter.cashier.cash_expected) -
      money(cashBefore.cashier.cash_expected) ===
        money(bill.total),
    'PAYMENT_REPLAY_DUPLICATED_OR_REVENUE_MISMATCH',
  );

  pass({
    ...paymentFault,
    reconciled_before_retry: true,
    payment_id: f.payment_id,
    payment_count: 1,
    total: bill.total,
    remaining: 0,
    duplicate_charge: false,
  });

  // REC-012: Cleanup and final audit.
  gate(12);

  check(
    (await order()).status === 'PAID' &&
    money((await ledger()).summary.remaining) === 0,
    'ORDER_NOT_SAFE_TO_CLOSE',
  );

  await write(
    `${op()}/close`,
    'cashier',
    undefined, 200, 'CLOSE_ORDER',
  );

  const cleaning = await table();

  check(
    cleaning.status === 'CLEANING' &&
    cleaning.current_session_id === null &&
    (await order()).status === 'CLOSED',
    'TABLE_NOT_SAFE_TO_CLEAN',
  );

  await write(
    `${tablePath}/mark-clean`,
    'waiter',
    undefined, 200, 'CLEAN_TABLE',
  );

  const finalTables = await tables();

  check(
    finalTables.length === baselineTables.length &&
    finalTables.every(t =>
      clean(t) &&
      baselineTables.some(b =>
        JSON.stringify(identity(b)) ===
          JSON.stringify(identity(t)),
      ),
    ),
    'FINAL_LAYOUT_BASELINE_MISMATCH',
  );

  check(
    (await queue()).length === 0,
    'ACTIVE_QUEUE_REMAINS',
  );

  report.cleanup_verified = true;
  save();

  const done = await ownedTickets('?status=DONE');

  check(
    done.length === 1 &&
    done[0].id === f.ticket_id &&
    done[0].item_status === 'SERVED',
    'FINAL_TICKET_HISTORY_MISMATCH',
  );

  const closedLedger = await ledger();

  check(
    closedLedger.order_status === 'CLOSED' &&
    closedLedger.payments.length === 1 &&
    closedLedger.payments[0].id === f.payment_id &&
    money(closedLedger.summary.remaining) === 0,
    'FINAL_LEDGER_MISMATCH',
  );

  const params = new URLSearchParams({
    order_id: f.order_id,
    limit: '500',
  });

  params.append('entity_id', f.session_id);

  const audit = await http(
    `/api/v1/audit-logs?${params}`,
    'supervisor',
  );

  check(
    Array.isArray(audit.body) &&
    audit.total !== null &&
    Number(audit.total) === audit.body.length,
    'AUDIT_LOG_INCOMPLETE',
  );

  for (const action of [
    'ORDER_CREATED',
    'ORDER_ITEMS_ADDED',
    'ORDER_SENT_TO_KITCHEN',
    'PAYMENT_RECORDED',
    'ORDER_PAID',
    'ORDER_CLOSED',
  ]) {
    check(
      audit.body.filter(l =>
        l.action === action &&
        l.entity_id === f.order_id,
      ).length === 1,
      `DUPLICATE_OR_MISSING_AUDIT_${action}`,
    );
  }

  check(
    await layoutAuditCount() === layoutAuditBefore + 2,
    'UNEXPECTED_LAYOUT_MUTATION',
  );

  const finalCash = await dash('cashier');

  check(
    finalCash.day_start === cashAfter.day_start &&
    money(finalCash.cashier.collected_today) ===
      money(cashAfter.cashier.collected_today) &&
    money(finalCash.cashier.cash_expected) ===
      money(cashAfter.cashier.cash_expected),
    'REVENUE_CHANGED_AFTER_CLOSE',
  );

  pass({
    order_status: 'CLOSED',
    tables_available: finalTables.length,
    active_queue: 0,
    payment_count: 1,
    duplicate_audit_actions: 0,
    layout_restored: true,
    payment_history_retained: true,
  });
}

// ============================================================
// EXECUTION AND EVIDENCE
// ============================================================

try {
  await prepare();

  if (await approve()) {
    report.status = 'EXECUTING';
    save();

    await execute();

    report.status = 'NETWORK_RECOVERY_COMPLETED';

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
      .replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, '[JWT_REDACTED]')
      .slice(0, 300),
  });

  report.status = report.business_write_attempts > 0
    ? 'STOPPED_RECONCILIATION_REQUIRED'
    : 'BLOCKED_BEFORE_WRITE';

  if (f.table_id && report.business_write_attempts > 0) {
    try {
      const t = await table();

      report.reconciliation = {
        table_status: t.status,
        current_session_id: t.current_session_id,
        position: [t.pos_x, t.pos_y],
      };

      if (f.order_id) {
        const o = await order();

        report.reconciliation.order_status = o.status;
        report.reconciliation.amount_due = o.amount_due;
      }

    } catch {
      report.reconciliation_failed = true;
    }
  }

} finally {
  try {
    if (browser) await browser.close();

    report.browser_cleanup = true;

  } catch {
    report.errors.push({
      reason: 'BROWSER_CLEANUP_FAILED',
    });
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

  report.screenshot_manifest_verified =
    report.screenshots.length === 8 &&
    new Set(report.screenshots).size === 8 &&
    report.screenshots.every(name =>
      readFileSync(resolve(DIR, name))
        .subarray(0, 8).toString('hex') ===
          '89504e470d0a1a0a',
    );

  report.accepted =
    report.status === 'NETWORK_RECOVERY_COMPLETED' &&
    report.passed === 12 &&
    report.failed === 0 &&
    report.blocked === 0 &&
    report.errors.length === 0 &&
    report.layout_restored &&
    report.cleanup_verified &&
    report.browser_cleanup &&
    report.build_stable &&
    report.operator_attested_approval &&
    report.screenshot_manifest_verified &&
    report.unexpected_browser_writes === 0;

  report.coverage = report.accepted
    ? 'NETWORK_RECOVERY_API_DASHBOARD_BRANCH_ONLY'
    : report.status === 'PLAN_ONLY'
      ? 'READ_ONLY_PLAN'
      : 'NOT_ACCEPTED';

  for (const role of Object.keys(auths)) {
    delete auths[role];
  }

  save();

  console.log('\n===== QA-SIT-003 NETWORK RECOVERY RESULT =====');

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

  console.log('Fixture:', JSON.stringify(f));

  console.log(
    'Business write attempts:',
    report.business_write_attempts,
  );

  console.log('Layout restored:', report.layout_restored);
  console.log('Cleanup verified:', report.cleanup_verified);
  console.log('Browser cleanup:', report.browser_cleanup);

  console.log(
    'Unexpected browser writes:',
    report.unexpected_browser_writes,
  );

  console.log('Screenshots:', report.screenshots.length);

  console.log(
    'Screenshot manifest:',
    report.screenshot_manifest_verified,
  );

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