import {
  readFileSync,
  writeFileSync,
  existsSync,
} from 'node:fs';

import { resolve } from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { createRequire } from 'node:module';

// ============================================================
// 01. CONFIGURATION AND EXECUTION LOCK
// ============================================================

const BASE = 'https://staging.novapos.io.vn';

const QA =
  'aae0a27bb17b27e4c5cc7709bff4f01466eaa1a5';

const BUILD =
  '9aedf44e5e74bae513e1ff87cd7f7715adfce75f';

const OUTLET =
  'bf3373d1-afba-406a-8b5c-edbe5b076a67';

const DIR = resolve('evidence/AFG_POS');

const PLAN =
  'LDK14B2_FINANCIAL_PLAN_2026-12-10T04-38-44-141Z.json';

const BUDGET = 16;

const PARTIAL = 90000 * 100;
const REFUND = 50000 * 100;

const runId = randomUUID();
const tag = `QA-LDK14B2-${runId}`;

const stamp = new Date()
  .toISOString()
  .replace(/[:.]/g, '-');

const output = resolve(
  DIR,
  `LDK14B2_FINANCIAL_EXECUTE_${stamp}.json`,
);

function check(ok, reason) {
  if (!ok) throw new Error(reason);
}

check(
  process.env.LDK14B2_MODE === 'EXECUTE' &&
  process.env.LDK14B2_APPROVED ===
    'APPLY_LDK14B2_CASH_16',
  'EXECUTION_NOT_AUTHORIZED',
);

const approval =
  process.env.LDK14B2_APPROVAL_REFERENCE?.trim();

check(
  approval &&
  approval.length >= 5 &&
  !/^(test|qa|yes|approved|approval|dummy|placeholder|none|n\/a|todo|tbd|\d+)([-_ ]*\d*)?$/i.test(approval),
  'INVALID_APPROVAL_REFERENCE',
);

const report = {
  suite: 'LDK-14B.2 Financial Dashboard',
  run_id: runId,
  qa_sha: QA,
  expected_sha: BUILD,
  outlet_id: OUTLET,

  status: 'PREPARING',
  approval_reference: approval,
  operator_attested_approval: true,
  approval_independently_verified: false,

  build_before: null,
  build_after: null,
  build_stable: false,

  plan_evidence: PLAN,

  checks: {},
  observations: {},
  mutations: [],
  screenshots: [],
  ui_checks: [],
  errors: [],

  fixture: {
    table_id: null,
    session_id: null,
    order_id: null,
    item_id: null,
    ticket_id: null,
    payment_ids: [],
    refund_id: null,
  },

  write_budget: BUDGET,
  business_write_attempts: 0,
  read_requests: 0,
  login_attempts: 0,

  browser_write_attempts: 0,
  browser_external_requests_blocked: 0,

  vnpay_requests: 0,
  reward_mutations: 0,

  cleanup_verified: false,
  core_cash_accepted: false,
  refund_accepted: false,
  full_case_passed: false,
  full_case_kpi_increment: 0,
  ui_lifecycle_verified: false,
  accepted: false,

  coverage: {
    'QA-DASH-011': 'PENDING',
    'QA-DASH-012': 'LOCAL_EVIDENCE_ONLY',
    'QA-DASH-013': 'PENDING',
    'QA-DASH-014': 'PENDING',
    'QA-DASH-015': 'LOCAL_EVIDENCE_ONLY',
  },
};

const f = report.fixture;

const accounts = {
  waiter: 'qa3_waiter',
  kitchen: 'qa3_kitchen',
  cashier: 'qa3_cashier',
  supervisor: 'qa3_admin',
};

const tokens = {};
const browserAuth = {};

let gate = 'FIN-01';
let browser = null;
let page = null;
let initialTables = null;
let originalTable = null;
let baseline = null;
let menuItem = null;
let total = null;

const browserResponses = [];

function save() {
  writeFileSync(
    output,
    JSON.stringify(report, null, 2),
  );
}

check(
  !existsSync(output),
  'EVIDENCE_ALREADY_EXISTS',
);

save();

function pass(id, data = {}) {
  report.checks[id] = 'PASS';
  report.observations[id] = data;
  console.log(`${id}: PASS`);
  save();
}

function money(v) {
  if (
    v == null ||
    !/^-?\d+(\.\d{1,2})?$/.test(String(v))
  ) return NaN;

  return Math.round(Number(v) * 100);
}

function decimal(cents) {
  return (cents / 100).toFixed(2);
}

function equalMoney(a, b) {
  return Number.isFinite(money(a)) &&
    money(a) === money(b);
}

function hash(raw) {
  return createHash('sha256')
    .update(raw)
    .digest('hex')
    .toUpperCase();
}

function safeError(error) {
  const s = String(error?.message ?? '');

  return /^[A-Z0-9_]+$/.test(s)
    ? s
    : 'REQUEST_OR_ASSERTION_FAILED';
}

// ============================================================
// 02. SAFE TRANSPORT
// ============================================================

async function http(
  method,
  path,
  role = null,
  body = undefined,
  expected = [200],
  operation = 'READ',
  key = null,
) {
  check(
    path.startsWith('/') && !path.startsWith('//'),
    'INVALID_API_PATH',
  );

  const login =
    method === 'POST' &&
    path === '/api/v1/auth/login';

  const write = !login && method !== 'GET';

  check(
    ['GET', 'POST'].includes(method),
    'UNAPPROVED_HTTP_METHOD',
  );

  check(
    !/vnpay|\/rewards|\/customers/i.test(path),
    'EXCLUDED_API_PATH',
  );

  if (role) {
    check(tokens[role], 'ROLE_TOKEN_MISSING');
  }

  const headers = {
    Accept: 'application/json',
  };

  if (role) {
    headers.Authorization = `Bearer ${tokens[role]}`;
  }

  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  let entry = null;

  if (write) {

    check(
      report.operator_attested_approval === true &&
      report.business_write_attempts < BUDGET &&
      f.table_id,
      'WRITE_NOT_AUTHORIZED',
    );

    headers['Idempotency-Key'] =
      key ?? randomUUID();

    entry = {
      checkpoint: gate,
      operation,
      method,
      idempotency_key:
        headers['Idempotency-Key'],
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

    response = await fetch(BASE + path, {
      method,
      headers,
      redirect: 'error',
      signal: AbortSignal.timeout(20000),

      ...(body !== undefined ? {
        body: JSON.stringify(body),
      } : {}),
    });

  } catch {

    if (entry) {
      entry.status = 'OUTCOME_UNKNOWN';
      save();
    }

    throw new Error(
      `${operation}_TRANSPORT_ERROR`,
    );
  }

  if (entry) {

    entry.http_status = response.status;

    entry.status = response.ok
      ? 'HTTP_ACCEPTED'
      : 'HTTP_REJECTED';

    save();
  }

  check(
    expected.includes(response.status),
    `${operation}_HTTP_${response.status}`,
  );

  let data;

  try {
    data = await response.json();
  } catch {
    throw new Error(
      `${operation}_INVALID_RESPONSE`,
    );
  }

  return {
    status: response.status,
    data,
    key: headers['Idempotency-Key'] ?? null,
  };
}

async function get(path, role = null) {
  return (await http(
    'GET',
    path,
    role,
  )).data;
}

async function verifyBuild() {

  const version = await get('/version');

  check(
    version.environment === 'staging' &&
    version.commit === BUILD,
    'STAGING_BUILD_CHANGED',
  );

  return version.commit;
}

async function login(role) {

  const password =
    role === 'supervisor'
      ? process.env.DES05_SUPERVISOR_PASSWORD
      : process.env.DES05_SEED_PASSWORD;

  check(password, `PASSWORD_MISSING_${role}`);

  const result = (await http(
    'POST',
    '/api/v1/auth/login',
    null,
    {
      username: accounts[role],
      password,
    },
    [200],
    `LOGIN_${role}`,
  )).data;

  check(
    result.access_token,
    'ACCESS_TOKEN_MISSING',
  );

  tokens[role] = result.access_token;

  browserAuth[role] = {
    accessToken: result.access_token,
    expiresAt: Date.now() +
      Number(result.expires_in_minutes) * 60000,
    staff: result.staff,
  };

  const me = await get(
    '/api/v1/auth/me',
    role,
  );

  const required = {
    waiter: [
      'TABLE_OPEN',
      'ORDER_WRITE',
      'SEND_TO_KITCHEN',
      'SERVE_FOOD',
      'REQUEST_BILLING',
      'TABLE_MARK_CLEAN',
    ],
    kitchen: [
      'VIEW_KDS',
      'KITCHEN_ACTION',
    ],
    cashier: [
      'PROCESS_PAYMENT',
    ],
    supervisor: [
      'AUDIT_READ',
      'PAYMENT_REFUND',
    ],
  };

  check(
    me.role === role.toUpperCase() &&
    me.outlet_id === OUTLET &&
    required[role].every(p =>
      me.permissions?.includes(p),
    ),
    `ROLE_OR_PERMISSION_MISMATCH_${role}`,
  );
}

function identity(t) {
  return {
    id: t.id,
    code: t.code,
    area_id: t.area_id,
    pos_x: t.pos_x,
    pos_y: t.pos_y,
    seats: t.seats,
    shape: t.shape,
    rotated: t.rotated,
  };
}

function clean(t) {
  return (
    t.status === 'AVAILABLE' &&
    t.current_session_id === null &&
    t.merged_into_table_id === null &&
    t.ordered_items === 0 &&
    t.ready_items === 0 &&
    t.area_id != null &&
    Number.isInteger(t.pos_x) &&
    Number.isInteger(t.pos_y)
  );
}

async function tables() {
  return get('/api/v1/tables', 'waiter');
}

async function queue() {
  return get(
    '/api/v1/kitchen/queue',
    'kitchen',
  );
}

async function ownedTable() {

  const t = (await tables()).find(
    t => t.id === f.table_id,
  );

  check(
    t &&
    isDeepStrictEqual(
      identity(t),
      identity(originalTable),
    ),
    'OWNED_TABLE_IDENTITY_CHANGED',
  );

  return t;
}

function orderPath() {
  check(f.order_id, 'OWNED_ORDER_REQUIRED');
  return `/api/v1/orders/${f.order_id}`;
}

async function order() {

  const o = await get(
    orderPath(),
    'waiter',
  );

  check(
    o.id === f.order_id &&
    o.table_id === f.table_id &&
    o.table_session_id === f.session_id,
    'ORDER_OWNERSHIP_LOST',
  );

  if (f.item_id) {
    check(
      o.items.length === 1 &&
      o.items[0].id === f.item_id &&
      o.items[0].quantity === 1,
      'OWNED_ITEM_SET_CHANGED',
    );
  }

  return o;
}

async function ledger() {

  const p = await get(
    `${orderPath()}/payments`,
    'cashier',
  );

  check(
    p.order_id === f.order_id &&
    Array.isArray(p.payments),
    'PAYMENT_LEDGER_OWNERSHIP_MISMATCH',
  );

  return p;
}

async function cashier() {

  const d = await get(
    '/api/v1/dashboard?view=cashier',
    'cashier',
  );

  check(
    d.view === 'cashier' &&
    d.cashier &&
    typeof d.day_start === 'string',
    'CASHIER_SCHEMA_MISMATCH',
  );

  if (baseline) {
    check(
      d.day_start === baseline.day_start,
      'REPORTING_DAY_CHANGED',
    );
  }

  return d;
}

async function write(
  operation,
  path,
  role,
  body,
  expected = [200],
  key = null,
) {
  await verifyBuild();

  const t = await ownedTable();

  if (operation === 'OPEN_SESSION') {

    check(clean(t), 'TABLE_NOT_AVAILABLE');

  } else if (
    [
      'FINAL_PAYMENT_REPLAY',
      'PARTIAL_REFUND',
      'CLOSE_PAID_ORDER',
      'MARK_OWNED_TABLE_CLEAN',
    ].includes(operation)
  ) {

    const o = await order();

    check(
      o.status === (
        operation === 'MARK_OWNED_TABLE_CLEAN'
          ? 'CLOSED'
          : 'PAID'
      ) &&
      money(o.amount_due) === 0 &&
      t.status === 'CLEANING' &&
      t.current_session_id === null,
      'POST_PAYMENT_OWNERSHIP_OR_STATE_LOST',
    );

  } else {

    check(
      f.session_id &&
      t.current_session_id === f.session_id &&
      ['OCCUPIED', 'BILLING'].includes(t.status),
      'SESSION_OWNERSHIP_LOST',
    );

    if (f.order_id) {
      await order();
    }
  }

  return http(
    'POST',
    path,
    role,
    body,
    expected,
    operation,
    key,
  );
}

// ============================================================
// 03. REAL CASHIER DASHBOARD OBSERVER
// ============================================================

async function startBrowser() {

  const require = createRequire(import.meta.url);

  let chromium;

  try {
    chromium = require('@playwright/test').chromium;
  } catch {
    chromium = require('playwright').chromium;
  }

  check(
    browserAuth.cashier.staff &&
    Number.isFinite(
      browserAuth.cashier.expiresAt,
    ),
    'BROWSER_AUTH_SCHEMA_MISMATCH',
  );

  browser = await chromium.launch({
    headless: true,
    args: [
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
    ],
  });

  const context = await browser.newContext({
    viewport: {
      width: 1366,
      height: 768,
    },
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

    },
    {
      origin: BASE,
      auth: browserAuth.cashier,
    },
  );

  await context.route('**/*', route => {

    const req = route.request();
    const u = new URL(req.url());

    if (
      ['data:', 'blob:'].includes(u.protocol)
    ) {
      return route.continue();
    }

    if (u.origin !== BASE) {
      report.browser_external_requests_blocked++;
      return route.abort();
    }

    if (
      !['GET', 'HEAD'].includes(req.method())
    ) {
      report.browser_write_attempts++;
      return route.abort();
    }

    if (
      /\/payments\/vnpay\/(?:return|ipn)/i
        .test(u.pathname)
    ) {
      return route.abort();
    }

    return route.continue();
  });

  page = await context.newPage();

  page.on('response', async response => {

    try {

      const u = new URL(response.url());

      if (
        u.origin !== BASE ||
        u.pathname !== '/api/v1/dashboard' ||
        u.searchParams.get('view') !== 'cashier' ||
        response.status() !== 200 ||
        response.request().method() !== 'GET'
      ) return;

      const data = await response.json();

      if (data.view !== 'cashier') return;

      browserResponses.push({
        received: Date.now(),
        day_start: data.day_start,
        data: data.cashier,
      });

    } catch {
      // Ignore interrupted browser responses.
    }
  });

  await page.goto(
    `${BASE}/dashboard`,
    { waitUntil: 'domcontentloaded' },
  );

  await page.locator(
    '.nova-dash-recon',
  ).waitFor({
    state: 'visible',
    timeout: 15000,
  });

  check(
    new URL(page.url()).pathname === '/dashboard',
    'CASHIER_BROWSER_ROUTE_MISMATCH',
  );
}

function dashboardMatch(a, b) {

  const fields = [
    'collected_today',
    'refunded_today',
    'net_collected_today',
    'cash_expected',
    'outstanding_total',
  ];

  return (
    fields.every(k =>
      equalMoney(a?.[k], b?.[k]),
    ) &&
    a?.billing_waiting?.orders ===
      b?.billing_waiting?.orders &&
    a?.partially_paid?.orders ===
      b?.partially_paid?.orders
  );
}

async function observe(label, api, ownedRow) {

  const result = {
    label,
    status: 'CHECKING',
    manual_reload: false,
  };

  report.ui_checks.push(result);

  try {

    const deadline = Date.now() + 20000;

    let matching = false;

    while (Date.now() < deadline) {

      matching = browserResponses.some(r =>
        r.day_start === api.day_start &&
        dashboardMatch(r.data, api.cashier),
      );

      const actual = await page.locator(
        '.nova-dash-recon dd',
      ).allTextContents();

      const expected = [
        api.cashier.collected_today,
        api.cashier.refunded_today,
        api.cashier.net_collected_today,
        api.cashier.cash_expected,
      ];

      const correct =
        actual.length === 4 &&
        actual.every((text, i) => {

          const parsed = Number(
            text.replace(/[^\d-]/g, ''),
          );

          return parsed ===
            Math.round(Number(expected[i]));
        });

      let rowCorrect = true;

      if (f.table_code) {

        const link = page.getByRole('link', {
          name: `Thu tiền bàn ${f.table_code}`,
          exact: true,
        });

        if (ownedRow) {

          const count = await link.count();

          rowCorrect = false;

          if (count === 1) {

            const row = link.locator(
              'xpath=ancestor::li[1]',
            );

            const amount = await row
              .locator('.nova-dash-row-main strong')
              .textContent();

            rowCorrect =
              Number(amount.replace(/[^\d-]/g, '')) ===
                Math.round(Number(ownedRow.remaining));
          }

        } else {
          rowCorrect = (await link.count()) === 0;
        }
      }

      if (matching && correct && rowCorrect) {
        break;
      }

      await new Promise(r =>
        setTimeout(r, 300),
      );

      matching = false;
    }

    check(
      matching,
      'DASHBOARD_UI_NOT_SYNCHRONIZED',
    );

    const filename =
      `LDK14B2_FINANCIAL_${stamp}_${label}.png`;

    await page.screenshot({
      path: resolve(DIR, filename),
      fullPage: true,
      animations: 'disabled',
    });

    report.screenshots.push(filename);

    result.status = 'PASS';

    result.rest_and_ui_consistent = true;

    result.websocket_trigger_independently_verified =
      false;

    console.log(`${label}: UI PASS`);

  } catch (error) {

    result.status = 'FAIL';
    result.reason = safeError(error);

    console.log(`${label}: UI FAIL`);

    // Supplementary UI failure must not abandon
    // an otherwise valid owned financial lifecycle.

  }

  save();
}

// ============================================================
// 04. FINANCIAL ASSERTIONS
// ============================================================

function cashMethod(d) {
  return d.collected_by_method?.find(
    m => m.method === 'CASH',
  ) ?? { amount: '0', count: 0 };
}

async function financial(
  label,
  grossDelta,
  refundDelta,
  remaining,
  paid,
  expectedPaymentCount,
) {
  const api = await cashier();

  const d = api.cashier;
  const b = baseline.cashier;

  check(
    money(d.collected_today) -
      money(b.collected_today) === grossDelta &&

    money(d.refunded_today) -
      money(b.refunded_today) === refundDelta &&

    money(d.net_collected_today) -
      money(b.net_collected_today) ===
        grossDelta - refundDelta &&

    money(d.cash_expected) -
      money(b.cash_expected) ===
        grossDelta - refundDelta &&

    money(d.outstanding_total) -
      money(b.outstanding_total) === remaining,

    `${label}_FINANCIAL_DELTA_MISMATCH`,
  );

  check(
    money(d.net_collected_today) ===
      money(d.collected_today) -
      money(d.refunded_today),
    `${label}_NET_FORMULA_MISMATCH`,
  );

  check(
    money(cashMethod(d).amount) -
      money(cashMethod(b).amount) === grossDelta &&

    cashMethod(d).count -
      cashMethod(b).count === expectedPaymentCount,

    `${label}_CASH_METHOD_MISMATCH`,
  );

  const p = await ledger();

  check(
    p.payments.length === expectedPaymentCount &&
    money(p.summary.total) === total &&
    money(p.summary.paid) === paid &&
    money(p.summary.remaining) === remaining &&
    money(p.summary.refunded) === refundDelta &&
    money(p.summary.pending) === 0 &&

    p.payments.every(x =>
      x.order_id === f.order_id &&
      x.method === 'CASH' &&
      x.status === 'SUCCEEDED',
    ) &&

    new Set(
      p.payments.map(x => x.id),
    ).size === expectedPaymentCount &&

    p.payments.every(x =>
      f.payment_ids.includes(x.id),
    ),

    `${label}_LEDGER_MISMATCH`,
  );

  const rows = d.billing_queue.filter(
    r => r.order_id === f.order_id,
  );

  let ownedRow = null;

  if (remaining > 0) {

    check(
      rows.length === 1 &&
      rows[0].table_id === f.table_id &&
      money(rows[0].total) === total &&
      money(rows[0].paid) === paid &&
      money(rows[0].remaining) === remaining &&
      money(rows[0].pending) === 0 &&
      d.billing_waiting.orders === 1 &&
      money(d.billing_waiting.amount) === remaining &&
      p.order_status === 'BILLING',

      `${label}_BILLING_ROW_MISMATCH`,
    );

    ownedRow = rows[0];

  } else {

    check(
      rows.length === 0 &&
      d.billing_waiting.orders === 0 &&
      ['PAID', 'CLOSED'].includes(p.order_status),
      `${label}_PAID_ORDER_STILL_IN_QUEUE`,
    );
  }

  check(
    d.partially_paid.orders ===
      Number(paid > 0 && remaining > 0) &&

    money(d.partially_paid.amount) ===
      (
        paid > 0 && remaining > 0
          ? remaining
          : 0
      ) &&

    d.unpaid.orders ===
      Number(paid === 0 && remaining > 0) &&

    money(d.unpaid.amount) ===
      (paid === 0 ? remaining : 0) &&

    d.pending.orders === 0,

    `${label}_PAYMENT_BUCKET_MISMATCH`,
  );

  report.observations[label] = {
    gross_delta: decimal(grossDelta),
    refund_delta: decimal(refundDelta),
    net_delta: decimal(grossDelta - refundDelta),
    cash_delta: decimal(grossDelta - refundDelta),

    paid: p.summary.paid,
    remaining: p.summary.remaining,
    refunded: p.summary.refunded,

    payment_count: p.payments.length,
    payment_ids: p.payments.map(x => x.id),

    order_status: p.order_status,
    billing_rows: rows.length,

    partially_paid_orders:
      d.partially_paid.orders,

    day_start: api.day_start,
  };

  save();

  await observe(label, api, ownedRow);

  return p;
}

// ============================================================
// 05. REVALIDATE PLAN AND BASELINE
// ============================================================

try {

  gate = 'FIN-01';

  const rawPlan = readFileSync(
    resolve(DIR, PLAN),
    'utf8',
  );

  const plan = JSON.parse(rawPlan);

  report.plan_sha256 = hash(rawPlan);

  check(
    plan.status === 'PLAN_ONLY' &&
    plan.qa_sha === QA &&
    plan.expected_sha === BUILD &&
    plan.outlet_id === OUTLET &&
    plan.build_stable === true &&
    plan.business_write_attempts === 0 &&
    plan.core_cash_preflight_ready === true &&
    plan.failed === 0 &&
    plan.refund_permission_ready === true &&
    plan.checks['FIN-PF-08'] === 'BLOCKED',
    'PLAN_NOT_ACCEPTED_FOR_CASH_SCOPE',
  );

  const chosenTable =
    plan.execution_plan?.selected_table_id;

  const chosenItem =
    plan.execution_plan?.selected_menu_item_id;

  check(
    chosenTable && chosenItem,
    'PLAN_FIXTURE_MISSING',
  );

  report.build_before = await verifyBuild();

  const health = await get('/health');
  const ready = await get('/ready');

  check(
    health.status === 'ok' &&
    ready.status === 'ready' &&
    ready.database === 'connected',
    'STAGING_NOT_READY',
  );

  for (const role of Object.keys(accounts)) {
    await login(role);
  }

  initialTables = await tables();

  check(
    initialTables.length === 3 &&
    initialTables.every(clean) &&
    (await queue()).length === 0,
    'QA3_NOT_CLEAN',
  );

  originalTable = initialTables.find(
    t => t.id === chosenTable,
  );

  check(
    originalTable,
    'PLAN_TABLE_NOT_AVAILABLE',
  );

  f.table_id = originalTable.id;
  f.table_code = originalTable.code;

  const menu = await get(
    '/api/v1/menu?available_only=true',
    'waiter',
  );

  const stations = await get(
    '/api/v1/kitchen/stations',
    'kitchen',
  );

  const categories = await get(
    '/api/v1/menu/categories',
    'waiter',
  );

  menuItem = menu.find(
    i => i.id === chosenItem,
  );

  check(
    menuItem &&
    menuItem.is_available === true &&
    menuItem.has_modifiers === false &&
    menuItem.course === 'MAIN' &&
    equalMoney(
      menuItem.price,
      plan.observations['FIN-PF-07'].price,
    ) &&
    stations.some(s =>
      s.id === menuItem.station_id &&
      s.is_active === true,
    ) &&
    (
      menuItem.category_id == null ||
      categories.some(c =>
        c.id === menuItem.category_id &&
        c.is_active === true,
      )
    ),
    'PLAN_MENU_CHANGED',
  );

  baseline = await cashier();

  const b = baseline.cashier;

  check(
    money(b.outstanding_total) === 0 &&
    b.billing_waiting.orders === 0 &&
    b.billing_queue.length === 0 &&
    b.pending.orders === 0 &&
    b.partially_paid.orders === 0 &&
    b.unpaid.orders === 0 &&
    b.vnpay_pending.length === 0,
    'FOREIGN_FINANCIAL_ACTIVITY',
  );

  check(
    money(b.net_collected_today) ===
      money(b.collected_today) -
      money(b.refunded_today),
    'BASELINE_NET_FORMULA_MISMATCH',
  );

  pass(gate, {
    plan_revalidated: true,
    table_code: f.table_code,
    menu_item_id: menuItem.id,
    menu_name: menuItem.name,
    unit_price: menuItem.price,
    day_start: baseline.day_start,
    baseline_gross: b.collected_today,
    baseline_refunded: b.refunded_today,
    baseline_net: b.net_collected_today,
    baseline_cash: b.cash_expected,
  });

  gate = 'FIN-02';

  await startBrowser();

  const initial = await cashier();

  check(
    dashboardMatch(
      initial.cashier,
      baseline.cashier,
    ),
    'BASELINE_CHANGED_BEFORE_EXECUTE',
  );

  await observe(
    'UI-BASELINE',
    initial,
    null,
  );

  check(
    report.ui_checks.at(-1)?.status === 'PASS',
    'UI_PREFLIGHT_FAILED',
  );

  pass(gate);

  // ========================================================
  // 06. OWNED SESSION / ORDER / KITCHEN
  // ========================================================

  gate = 'FIN-03';

  const opened = (await write(
    'OPEN_SESSION',
    `/api/v1/tables/${f.table_id}/open-session`,
    'waiter',
    { guest_count: 2 },
    [201],
  )).data;

  check(
    opened.id &&
    opened.table_id === f.table_id &&
    opened.status === 'OPEN',
    'OPEN_SESSION_MISMATCH',
  );

  f.session_id = opened.id;
  save();

  const created = (await write(
    'CREATE_POS_ORDER',
    '/api/v1/orders',
    'waiter',
    { table_session_id: f.session_id },
    [201],
  )).data;

  check(
    created.id &&
    created.table_session_id === f.session_id &&
    created.status === 'NEW',
    'CREATE_ORDER_MISMATCH',
  );

  f.order_id = created.id;
  save();

  check(
    (await order()).items.length === 0,
    'NEW_ORDER_NOT_EMPTY',
  );

  const added = (await write(
    'ADD_POS_ITEM',
    `${orderPath()}/items`,
    'waiter',
    {
      items: [{
        menu_item_id: menuItem.id,
        quantity: 1,
        note: tag,
      }],
    },
    [201],
  )).data;

  const item = added.items?.[0];

  check(
    added.items?.length === 1 &&
    item?.id &&
    item.menu_item_id === menuItem.id &&
    item.status === 'CREATED' &&
    item.source === 'POS' &&
    item.quantity === 1 &&
    item.note === tag &&
    equalMoney(
      item.unit_price,
      menuItem.price,
    ),
    'CREATED_ITEM_MISMATCH',
  );

  f.item_id = item.id;
  save();

  pass(gate);

  gate = 'FIN-04';

  const detail = await order();

  const sent = (await write(
    'SEND_TO_KITCHEN',
    `${orderPath()}/send-to-kitchen?expected_version=${detail.current_version}`,
    'waiter',
    undefined,
  )).data;

  check(
    sent.kitchen_queue_entries_created === 1,
    'KITCHEN_TICKET_CREATION_MISMATCH',
  );

  const active = await queue();

  check(
    active.length === 1 &&
    active[0].order_id === f.order_id &&
    active[0].order_item_id === f.item_id &&
    active[0].station_id === menuItem.station_id &&
    active[0].quantity === 1 &&
    active[0].status === 'QUEUED',
    'OWNED_KDS_TICKET_MISMATCH',
  );

  f.ticket_id = active[0].id;
  save();

  const itemPath =
    `${orderPath()}/items/${f.item_id}`;

  for (const action of [
    {
      label: 'START_COOKING',
      endpoint: 'start-cooking',
      role: 'kitchen',
      before: 'SENT',
      after: 'PREPARING',
    },
    {
      label: 'MARK_READY',
      endpoint: 'mark-ready',
      role: 'kitchen',
      before: 'PREPARING',
      after: 'READY',
    },
    {
      label: 'PICKUP_ITEM',
      endpoint: 'pickup',
      role: 'waiter',
      before: 'READY',
      after: 'PICKED_UP',
    },
    {
      label: 'SERVE_ITEM',
      endpoint: 'served',
      role: 'waiter',
      before: 'PICKED_UP',
      after: 'SERVED',
    },
  ]) {

    check(
      (await order()).items[0].status ===
        action.before,
      `${action.label}_PRECONDITION`,
    );

    await write(
      action.label,
      `${itemPath}/${action.endpoint}`,
      action.role,
      undefined,
    );

    check(
      (await order()).items[0].status ===
        action.after,
      `${action.label}_STATE_MISMATCH`,
    );
  }

  check(
    (await order()).status === 'SERVED' &&
    (await queue()).length === 0,
    'SERVING_LIFECYCLE_INCOMPLETE',
  );

  pass(gate);

  // ========================================================
  // 07. BILLING
  // ========================================================

  gate = 'FIN-05';

  await write(
    'REQUEST_BILLING',
    `${orderPath()}/request-billing`,
    'waiter',
    undefined,
  );

  const billed = await order();

  total = money(billed.total);

  check(
    billed.status === 'BILLING' &&
    billed.pricing_rates?.locked === true &&
    Number.isFinite(total) &&
    total > PARTIAL &&
    money(billed.amount_due) === total &&
    money(billed.subtotal) === money(menuItem.price),
    'BILLING_TOTAL_OR_STATE_MISMATCH',
  );

  await financial(
    'BILLING',
    0,
    0,
    total,
    0,
    0,
  );

  pass(gate, {
    subtotal: billed.subtotal,
    total: billed.total,
    tax_total: billed.tax_total,
    service_charge: billed.service_charge,
  });

  // ========================================================
  // 08. PARTIAL PAYMENT — DASH-011
  // ========================================================

  gate = 'FIN-06';

  const partialBody = {
    method: 'CASH',
    amount: decimal(PARTIAL),
    cash_received: decimal(PARTIAL),
    expected_total: decimal(total),
    note: `${tag}-PARTIAL`,
  };

  const partial = await write(
    'PARTIAL_CASH_PAYMENT',
    `${orderPath()}/payments`,
    'cashier',
    partialBody,
    [201],
  );

  const first = partial.data;

  check(
    first.payment?.id &&
    first.payment.order_id === f.order_id &&
    first.payment.status === 'SUCCEEDED' &&
    first.order_status === 'BILLING' &&
    money(first.payment.amount) === PARTIAL,
    'PARTIAL_PAYMENT_RESPONSE_MISMATCH',
  );

  f.payment_ids.push(first.payment.id);
  save();

  await financial(
    'PARTIAL_PAYMENT',
    PARTIAL,
    0,
    total - PARTIAL,
    PARTIAL,
    1,
  );

  pass(gate);

  // ========================================================
  // 09. PARTIAL PAYMENT REPLAY
  // ========================================================

  gate = 'FIN-07';

  const replayPartial = await write(
    'PARTIAL_PAYMENT_REPLAY',
    `${orderPath()}/payments`,
    'cashier',
    partialBody,
    [201],
    partial.key,
  );

  check(
    isDeepStrictEqual(
      replayPartial.data,
      first,
    ),
    'PARTIAL_REPLAY_RESPONSE_CHANGED',
  );

  await financial(
    'PARTIAL_REPLAY',
    PARTIAL,
    0,
    total - PARTIAL,
    PARTIAL,
    1,
  );

  pass(gate);

  // ========================================================
  // 10. FINAL PAYMENT
  // ========================================================

  gate = 'FIN-08';

  const remaining = total - PARTIAL;

  const finalBody = {
    method: 'CASH',
    amount: decimal(remaining),
    cash_received: decimal(remaining),
    expected_total: decimal(total),
    note: `${tag}-FINAL`,
  };

  const final = await write(
    'FINAL_CASH_PAYMENT',
    `${orderPath()}/payments`,
    'cashier',
    finalBody,
    [201],
  );

  const last = final.data;

  check(
    last.payment?.id &&
    last.payment.id !== first.payment.id &&
    last.payment.order_id === f.order_id &&
    last.payment.status === 'SUCCEEDED' &&
    last.order_status === 'PAID' &&
    money(last.payment.amount) === remaining,
    'FINAL_PAYMENT_RESPONSE_MISMATCH',
  );

  f.payment_ids.push(last.payment.id);
  save();

  await financial(
    'FINAL_PAYMENT',
    total,
    0,
    0,
    total,
    2,
  );

  pass(gate);

  // ========================================================
  // 11. FINAL PAYMENT REPLAY — DASH-013
  // ========================================================

  gate = 'FIN-09';

  const replayFinal = await write(
    'FINAL_PAYMENT_REPLAY',
    `${orderPath()}/payments`,
    'cashier',
    finalBody,
    [201],
    final.key,
  );

  check(
    isDeepStrictEqual(
      replayFinal.data,
      last,
    ),
    'FINAL_REPLAY_RESPONSE_CHANGED',
  );

  await financial(
    'FINAL_REPLAY',
    total,
    0,
    0,
    total,
    2,
  );

  pass(gate);

  // ========================================================
  // 12. REFUND — OWNED PAYMENT ONLY
  // ========================================================

  gate = 'FIN-10';

  const preRefund = await ledger();

  check(
    preRefund.order_status === 'PAID' &&
    preRefund.payments.length === 2 &&
    money(preRefund.summary.remaining) === 0 &&
    money(preRefund.summary.refunded) === 0 &&
    preRefund.payments.some(p =>
      p.id === first.payment.id &&
      p.method === 'CASH' &&
      money(p.amount) === PARTIAL &&
      money(p.refunded_amount) === 0,
    ),
    'REFUND_PRECONDITION_FAILED',
  );

  const refund = await write(
    'PARTIAL_REFUND',
    `/api/v1/payments/${first.payment.id}/refunds`,
    'supervisor',
    {
      amount: decimal(REFUND),
      reason: `${tag}-PARTIAL-REFUND`,
    },
    [201, 403],
  );

  let actualRefund = 0;

  if (refund.status === 403) {

    const afterDenied = await ledger();

    check(
      afterDenied.order_status === 'PAID' &&
      money(afterDenied.summary.refunded) === 0 &&
      afterDenied.payments.length === 2 &&
      afterDenied.payments.every(p =>
        money(p.refunded_amount) === 0,
      ),
      'DENIED_REFUND_CHANGED_LEDGER',
    );

    await financial(
      'REFUND_BLOCKED',
      total,
      0,
      0,
      total,
      2,
    );

    report.checks[gate] = 'BLOCKED';

    report.observations[gate] = {
      http_status: 403,
      approval_or_permission_gate: true,
      refund_applied: false,
      approval_bypass_attempted: false,
    };

    console.log(
      `${gate}: BLOCKED — REFUND APPROVAL`,
    );

    save();

  } else {

    const afterRefund = await ledger();

    const refundedPayment =
      afterRefund.payments.find(
        p => p.id === first.payment.id,
      );

    check(
      refundedPayment?.refunds?.length === 1 &&
      money(
        refundedPayment.refunded_amount,
      ) === REFUND &&
      money(
        refundedPayment.refunds[0].amount,
      ) === REFUND &&
      money(afterRefund.summary.refunded) === REFUND &&
      afterRefund.order_status === 'PAID',
      'REFUND_LEDGER_MISMATCH',
    );

    f.refund_id =
      refundedPayment.refunds[0].id;

    check(
      f.refund_id,
      'REFUND_ID_MISSING',
    );

    save();

    await financial(
      'REFUND',
      total,
      REFUND,
      0,
      total,
      2,
    );

    const dash = await cashier();

    check(
      dash.cashier.refunds_today.filter(r =>
        r.refund_id === f.refund_id &&
        r.method === 'CASH' &&
        money(r.amount) === REFUND,
      ).length === 1,
      'REFUND_DASHBOARD_ROW_MISMATCH',
    );

    actualRefund = REFUND;

    report.refund_accepted = true;

    pass(gate, {
      refund_id: f.refund_id,
      refund_amount: decimal(REFUND),
    });
  }

  // ========================================================
  // 13. CLOSE AND CLEANUP
  // ========================================================

  gate = 'FIN-11';

  await write(
    'CLOSE_PAID_ORDER',
    `${orderPath()}/close`,
    'cashier',
    undefined,
  );

  check(
    (await order()).status === 'CLOSED',
    'ORDER_NOT_CLOSED',
  );

  await write(
    'MARK_OWNED_TABLE_CLEAN',
    `/api/v1/tables/${f.table_id}/mark-clean`,
    'waiter',
    undefined,
  );

  const finalTables = await tables();

  check(
    finalTables.length === initialTables.length &&
    finalTables.every(clean) &&
    finalTables.every(t =>
      initialTables.some(old =>
        isDeepStrictEqual(
          identity(t),
          identity(old),
        ),
      ),
    ) &&
    (await queue()).length === 0,
    'CLEANUP_OR_LAYOUT_MISMATCH',
  );

  const finalLedger = await financial(
    'CLEANUP',
    total,
    actualRefund,
    0,
    total,
    2,
  );

  check(
    finalLedger.order_status === 'CLOSED',
    'CLOSED_FINANCIAL_HISTORY_MISMATCH',
  );

  report.cleanup_verified = true;

  pass(gate, {
    table_status: 'AVAILABLE',
    order_status: 'CLOSED',
    payment_count: 2,
    active_tickets: 0,
    layout_identity_preserved: true,
    financial_history_retained: true,
  });

  // ========================================================
  // 14. WRITE JOURNAL AND ACCEPTANCE
  // ========================================================

  gate = 'FIN-12';

  const expectedOperations = [
    'OPEN_SESSION',
    'CREATE_POS_ORDER',
    'ADD_POS_ITEM',
    'SEND_TO_KITCHEN',
    'START_COOKING',
    'MARK_READY',
    'PICKUP_ITEM',
    'SERVE_ITEM',
    'REQUEST_BILLING',
    'PARTIAL_CASH_PAYMENT',
    'PARTIAL_PAYMENT_REPLAY',
    'FINAL_CASH_PAYMENT',
    'FINAL_PAYMENT_REPLAY',
    'PARTIAL_REFUND',
    'CLOSE_PAID_ORDER',
    'MARK_OWNED_TABLE_CLEAN',
  ];

  const writes = report.mutations;

  const keys = new Set(
    writes.map(m => m.idempotency_key),
  );

  check(
    writes.length === 16 &&
    report.business_write_attempts === 16 &&
    expectedOperations.every((op, i) =>
      writes[i]?.operation === op,
    ) &&
    keys.size === 14 &&

    writes[9].idempotency_key ===
      writes[10].idempotency_key &&

    writes[11].idempotency_key ===
      writes[12].idempotency_key &&

    writes.every((m, i) =>
      i === 13
        ? (
          report.refund_accepted
            ? m.http_status === 201
            : m.http_status === 403
        )
        : m.status === 'HTTP_ACCEPTED',
    ),

    'WRITE_JOURNAL_MISMATCH',
  );

  report.build_after = await verifyBuild();

  report.build_stable =
    report.build_before === report.build_after;

  check(
    report.build_stable &&
    report.browser_write_attempts === 0,
    'BUILD_OR_BROWSER_GUARD_FAILED',
  );

  report.core_cash_accepted = true;

  const uiPassed = report.ui_checks.every(
    x => x.status === 'PASS',
  );

  report.cashier_ui_accepted = uiPassed;

  report.coverage['QA-DASH-011'] =
    uiPassed
      ? 'STAGING_API_UI_PASS'
      : 'STAGING_API_PASS_UI_REVIEW';

  report.coverage['QA-DASH-013'] =
    report.coverage['QA-DASH-011'];

  report.coverage['QA-DASH-014'] =
    report.refund_accepted
      ? (
        uiPassed
          ? 'STAGING_REFUND_API_UI_PASS_PERIOD_PARTIAL'
          : 'STAGING_REFUND_API_PASS_UI_REVIEW'
      )
      : 'STAGING_REFUND_BLOCKED_LOCAL_PASS';

  report.accepted =
    report.core_cash_accepted &&
    report.refund_accepted &&
    uiPassed &&
    report.cleanup_verified &&
    report.build_stable;

  report.status = report.accepted
    ? 'FINANCIAL_LIFECYCLE_COMPLETED'
    : 'FINANCIAL_CORE_COMPLETED_WITH_LIMITATIONS';

  pass(gate, {
    business_write_attempts: 16,
    unique_idempotency_keys: 14,
    intentional_replays: 2,
    payment_records: 2,
    refund_records: report.refund_accepted ? 1 : 0,
    no_reward_mutations: true,
    no_vnpay_requests: true,
  });

  if (!report.accepted) {
    process.exitCode = 2;
  }

} catch (error) {

  report.checks[gate] = 'FAIL';

  report.errors.push({
    checkpoint: gate,
    reason: safeError(error),
  });

  report.status =
    report.business_write_attempts > 0
      ? 'STOPPED_RECONCILIATION_REQUIRED'
      : 'STOPPED_BEFORE_WRITES';

  console.log(
    `${gate}: FAIL — ${safeError(error)}`,
  );

  process.exitCode = 1;

} finally {

  if (browser) {

    try {
      await browser.close();
    } catch {
      report.errors.push({
        reason: 'BROWSER_CLOSE_FAILED',
      });
    }
  }

  for (let n = 1; n <= 12; n++) {

    const id =
      `FIN-${String(n).padStart(2, '0')}`;

    if (!report.checks[id]) {
      report.checks[id] = 'BLOCKED';
    }
  }

  report.passed = Object.values(report.checks)
    .filter(x => x === 'PASS').length;

  report.failed = Object.values(report.checks)
    .filter(x => x === 'FAIL').length;

  report.blocked = Object.values(report.checks)
    .filter(x => x === 'BLOCKED').length;

  save();

  console.log(
    '\n===== FINANCIAL CHECKPOINT VALUES =====',
  );

  console.table(
    Object.entries(report.observations)
      .filter(([, v]) =>
        v.gross_delta !== undefined,
      )
      .map(([step, v]) => ({
        step,
        gross: v.gross_delta,
        refund: v.refund_delta,
        net: v.net_delta,
        cash: v.cash_delta,
        paid: v.paid,
        remaining: v.remaining,
        payments: v.payment_count,
        billing_rows: v.billing_rows,
      })),
  );

  console.log(
    '\n===== CASHIER DASHBOARD UI =====',
  );

  console.table(
    report.ui_checks.map(v => ({
      step: v.label,
      status: v.status,
      reload: v.manual_reload,
      reason: v.reason ?? '',
    })),
  );

  console.log(
    '\n===== LDK-14B.2 FINANCIAL EXECUTE RESULT =====',
  );

  console.log('Status:', report.status);
  console.log('QA SHA:', QA);
  console.log('Build before:', report.build_before);
  console.log('Build after:', report.build_after);
  console.log('Build stable:', report.build_stable);

  for (const [id, state] of
    Object.entries(report.checks).sort()
  ) {
    console.log(`${id}: ${state}`);
  }

  console.log('Passed:', report.passed);
  console.log('Failed:', report.failed);
  console.log('Blocked:', report.blocked);

  console.log(
    'Fixture:',
    JSON.stringify(f),
  );

  console.log(
    'Business write attempts:',
    report.business_write_attempts,
  );

  console.log(
    'Unique Idempotency-Keys:',
    new Set(
      report.mutations.map(
        m => m.idempotency_key,
      ),
    ).size,
  );

  console.log(
    'Core CASH accepted:',
    report.core_cash_accepted,
  );

  console.log(
    'Refund accepted:',
    report.refund_accepted,
  );

  console.log(
    'Cashier UI accepted:',
    report.cashier_ui_accepted === true,
  );

  console.log(
    'Cleanup verified:',
    report.cleanup_verified,
  );

  console.log(
    'Screenshots:',
    report.screenshots.length,
  );

  console.log(
    'Coverage:',
    JSON.stringify(report.coverage),
  );

  console.log(
    'Browser write attempts:',
    report.browser_write_attempts,
  );

  console.log('VNPay requests: 0');
  console.log('Reward mutations: 0');
  console.log('Full-case KPI increment: 0');
  console.log('Accepted:', report.accepted);
  console.log('Evidence:', output);
}