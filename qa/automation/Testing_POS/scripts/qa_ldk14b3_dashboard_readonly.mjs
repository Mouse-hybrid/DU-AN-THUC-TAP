import {
  readFileSync,
  writeFileSync,
  existsSync,
} from 'node:fs';

import { resolve } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { isDeepStrictEqual } from 'node:util';

const BASE = 'https://staging.novapos.io.vn';
const QA = '2248e85a06da3c4be3f0d24e00569a5604b1937d';
const BUILD = '9aedf44e5e74bae513e1ff87cd7f7715adfce75f';
const OUTLET = 'bf3373d1-afba-406a-8b5c-edbe5b076a67';

const DIR = resolve('evidence/AFG_POS');

const stamp = new Date()
  .toISOString()
  .replace(/[:.]/g, '-');

const output = resolve(
  DIR,
  `LDK14B3_DASHBOARD_READONLY_${stamp}.json`,
);

const report = {
  suite: 'LDK-14B.3 Remaining Dashboard',
  run_id: randomUUID(),
  qa_sha: QA,
  expected_sha: BUILD,
  outlet_id: OUTLET,
  status: 'PREPARING',
  checks: {},
  observations: {},
  historical_evidence: {},
  historical_checks_reused: 0,
  errors: [],
  findings: [],
  screenshots: [],
  dashboard_matrix: [],
  read_requests: 0,
  login_attempts: 0,
  business_write_attempts: 0,
  browser_write_attempts: 0,
  external_requests_blocked: 0,
  build_before: null,
  build_after: null,
  build_stable: false,
  fixture_unchanged: false,
  browser_cleanup: false,
  evidence_review_accepted: false,
  full_case_passed: false,
  full_case_kpi_increment: 0,
  accepted: false,
};

const accounts = {
  supervisor: 'qa3_admin',
  waiter: 'qa3_waiter',
  kitchen: 'qa3_kitchen',
  cashier: 'qa3_cashier',
};

const allowed = {
  supervisor: ['waiter', 'kitchen', 'cashier'],
  waiter: ['waiter'],
  kitchen: ['kitchen'],
  cashier: ['cashier'],
};

const permission = {
  waiter: 'SERVE_FOOD',
  kitchen: 'VIEW_KDS',
  cashier: 'PROCESS_PAYMENT',
};

const labels = {
  waiter: 'Ph\u1ee5c v\u1ee5',
  kitchen: 'B\u1ebfp',
  cashier: 'Thu ng\u00e2n',
};

const views = ['waiter', 'kitchen', 'cashier'];

const tokens = {};
const auth = {};

let browser = null;
let gate = 'B3-01';

function check(ok, reason) {
  if (!ok) throw new Error(reason);
}

function hash(data) {
  return createHash('sha256')
    .update(data)
    .digest('hex')
    .toUpperCase();
}

function save() {
  writeFileSync(
    output,
    JSON.stringify(report, null, 2),
  );
}

function pass(id, data = {}) {
  report.checks[id] = 'PASS';
  report.observations[id] = data;
  console.log(`${id}: PASS`);
  save();
}

function money(value) {
  return Math.round(Number(value) * 100);
}

function errorCode(e) {
  const s = String(e?.message ?? '');

  return /^[A-Z0-9_-]+$/.test(s)
    ? s
    : 'REQUEST_OR_UI_ASSERTION_FAILED';
}

check(!existsSync(output), 'EVIDENCE_EXISTS');

save();

// ============================================================
// 01. HISTORICAL EVIDENCE REVIEW
// ============================================================

const historical = [
  [
    'LDK07A_DASHBOARD_RECOVERY_2026-12-09T13-33-48-419Z.json',
    10,
  ],
  [
    'LDK07B1_RBAC_READONLY_2026-12-09T13-49-54-232Z.json',
    10,
  ],
  [
    'LDK07B2_RBAC_UI_WRITE_DENIAL_2026-12-09T14-01-37-395Z.json',
    10,
  ],
  [
    'LDK_DASH_WAITER_REGRESSION_2026-12-09T15-47-59-183Z.json',
    5,
  ],
  [
    'LDK_DASH_KITCHEN_REGRESSION_2026-12-09T15-48-02-919Z.json',
    5,
  ],
  [
    'LDK09_DASHBOARD_LEDGER_READONLY_2026-12-09T15-58-16-501Z.json',
    10,
  ],
  [
    'LDK10_BACKEND_DASHBOARD_2026-12-09T16-02-16-958Z.xml',
    30,
  ],
  [
    'LDK12B2_KDS_PRIORITY_2026-12-09T16-27-04-638Z.xml',
    13,
  ],
  [
    'LDK06E_SIT003_NETWORK_RECOVERY_2026-12-09T13-14-00-209Z.json',
    12,
  ],
];

const reused = {};

function reviewHistorical() {

  for (const [name, count] of historical) {

    const raw = readFileSync(
      resolve(DIR, name),
      'utf8',
    );

    if (name.endsWith('.xml')) {

      const suite =
        raw.match(/<testsuite\b[^>]*>/)?.[0];

      check(
        suite &&
        suite.includes(`tests="${count}"`) &&
        /\bfailures="0"/.test(suite) &&
        /\berrors="0"/.test(suite) &&
        /\bskipped="0"/.test(suite),
        'HISTORICAL_PYTEST_NOT_ACCEPTED',
      );

      check(
        (raw.match(/<testcase\b/g) ?? []).length
          === count,
        'HISTORICAL_PYTEST_COUNT_MISMATCH',
      );

      reused[name] = raw;

    } else {

      const data = JSON.parse(raw);

      const stable = data.source_sha
        ? (
          data.source_sha === BUILD &&
          data.source_stable === true
        )
        : (
          data.build_before === BUILD &&
          data.build_after === BUILD &&
          data.build_stable === true
        );

      const results = data.checks ?? data.results;

      check(
        stable &&
        data.accepted === true &&
        data.passed === count &&
        data.failed === 0 &&
        Object.values(results ?? {})
          .filter(x => x === 'PASS').length
            === count,
        'HISTORICAL_JSON_NOT_ACCEPTED',
      );

      reused[name] = data;
    }

    report.historical_evidence[name] = {
      sha256: hash(raw),
      passed: count,
      type: name.endsWith('.xml')
        ? 'LOCAL_BACKEND'
        : 'PREVIOUS_ACCEPTED_REGRESSION',
    };

    report.historical_checks_reused += count;

    console.log(`REUSED ${count}: ${name}`);
  }

  check(
    report.historical_checks_reused === 105,
    'HISTORICAL_COUNT_MISMATCH',
  );

  const recovery = reused[historical[0][0]];
  const rbac = reused[historical[1][0]];
  const rbacUi = reused[historical[2][0]];
  const waiter = reused[historical[3][0]];
  const kitchen = reused[historical[4][0]];
  const backend = reused[historical[6][0]];
  const priority = reused[historical[7][0]];
  const sit003 = reused[historical[8][0]];

  check(
    recovery.actual_websocket_verified === true &&
    recovery.rest_resync_verified === true &&
    recovery.fixture_unchanged === true &&
    recovery.observations['DR-005']
      .replaced_with_zero === false &&
    recovery.observations['DR-007']
      .manual_reload === false &&
    sit003.observations['REC-010']
      .missed_mutation_recovered === true,
    'RECOVERY_EVIDENCE_MISMATCH',
  );

  check(
    rbac.observations['RB-005'].matrix_checks === 18 &&
    rbac.observations['RB-005'].denied === 8 &&
    rbac.observations['RB-005']
      .foreign_dashboard_references === 0 &&
    rbacUi.observations['RW-004']
      .views_verified === 10 &&
    rbacUi.snapshots_unchanged === true,
    'RBAC_EVIDENCE_MISMATCH',
  );

  for (const name of [
    'test_vn_day_start',
    'test_kitchen_midnight_and_late_boundary',
    'test_kitchen_refire_counts_each_ticket_separately',
    'test_money_block_only_for_cashier_view',
    'test_other_outlet_does_not_leak',
    'test_cashier_refund_dates_and_collected_midnight',
  ]) {
    check(
      backend.includes(`name="${name}"`),
      'REQUIRED_BACKEND_TEST_MISSING',
    );
  }

  for (const name of [
    'test_change_priority',
    'test_recall_ready_item',
    'test_refire_sets_rush',
    'test_priority_downgrade_preserves_ticket',
  ]) {
    check(
      priority.includes(`name="${name}"`),
      'REQUIRED_PRIORITY_TEST_MISSING',
    );
  }

  const navigationFinding = waiter.findings.find(
    x => x.id === 'LDK-DASH-WAITER-KPI-FILTER',
  );

  const priorityFinding = kitchen.findings.find(
    x => x.id === 'LDK-DASH-KITCHEN-PRIORITY-LINK',
  );

  const refireFinding = kitchen.findings.find(
    x => x.id === 'LDK-DASH-KITCHEN-REFIRE-COUNT',
  );

  check(
    navigationFinding &&
    priorityFinding &&
    refireFinding,
    'HISTORICAL_CONTRACT_FINDING_MISSING',
  );

  report.findings.push(
    navigationFinding,
    priorityFinding,
    refireFinding,
  );

  pass('B3-01', {
    reused_suites: 9,
    reused_technical_checks: 105,
    previous_recovery_verified: true,
    previous_cross_outlet_verified: true,
    historical_findings_preserved: true,
    historical_checks_rerun: false,
  });
}

// ============================================================
// 02. READ-ONLY HTTP TRANSPORT
// ============================================================

async function http(
  method,
  path,
  role = null,
  body = undefined,
  expected = 200,
) {
  const login =
    method === 'POST' &&
    path === '/api/v1/auth/login';

  check(
    method === 'GET' || login,
    'BUSINESS_WRITE_FORBIDDEN',
  );

  check(
    path.startsWith('/') &&
    !path.startsWith('//') &&
    !/\/payments\/vnpay\/(?:return|ipn)/i.test(path),
    'UNAPPROVED_PATH',
  );

  if (role) {
    check(tokens[role], 'TOKEN_MISSING');
  }

  const headers = {
    Accept: 'application/json',
  };

  if (role) {
    headers.Authorization = `Bearer ${tokens[role]}`;
  }

  if (login) {
    report.login_attempts++;
    headers['Content-Type'] = 'application/json';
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
      ...(login
        ? { body: JSON.stringify(body) }
        : {}),
    });
  } catch {
    throw new Error('READ_REQUEST_TRANSPORT_FAILED');
  }

  check(
    response.status === expected,
    `HTTP_${response.status}_EXPECTED_${expected}`,
  );

  return response.json();
}

const get = (path, role = null, expected = 200) =>
  http('GET', path, role, undefined, expected);

async function version() {
  const v = await get('/version');

  check(
    v.environment === 'staging' &&
    v.commit === BUILD,
    'STAGING_BUILD_CHANGED',
  );

  return v.commit;
}

async function login(role) {

  const password = role === 'supervisor'
    ? process.env.DES05_SUPERVISOR_PASSWORD
    : process.env.DES05_SEED_PASSWORD;

  check(password, 'PASSWORD_MISSING');

  const r = await http(
    'POST',
    '/api/v1/auth/login',
    null,
    {
      username: accounts[role],
      password,
    },
  );

  check(
    r.access_token &&
    r.staff &&
    Number(r.expires_in_minutes) > 0,
    'LOGIN_SCHEMA_MISMATCH',
  );

  tokens[role] = r.access_token;

  auth[role] = {
    accessToken: r.access_token,
    expiresAt: Date.now() +
      Number(r.expires_in_minutes) * 60000,
    staff: r.staff,
  };

  const me = await get('/api/v1/auth/me', role);

  check(
    me.role === role.toUpperCase() &&
    me.outlet_id === OUTLET &&
    Array.isArray(me.permissions) &&
    views.every(v =>
      me.permissions.includes(permission[v]) ===
        allowed[role].includes(v),
    ),
    `ROLE_SCOPE_MISMATCH_${role.toUpperCase()}`,
  );
}

async function dashboard(view, role = view) {

  const d = await get(
    `/api/v1/dashboard?view=${view}`,
    role,
  );

  check(
    d.view === view &&
    d[view] &&
    views.filter(x => x !== view)
      .every(x => d[x] == null),
    'DASHBOARD_FOREIGN_VIEW_DATA',
  );

  return d;
}

function expectedDayStart(value) {

  const time = Date.parse(value);

  check(
    Number.isFinite(time),
    'INVALID_GENERATED_TIMESTAMP',
  );

  const local = new Date(
    time + 7 * 3600000,
  );

  local.setUTCHours(0, 0, 0, 0);

  return local.getTime() - 7 * 3600000;
}

function verifyDay(d) {
  check(
    Date.parse(d.day_start) ===
      expectedDayStart(d.generated_at),
    'UTC7_REPORTING_BOUNDARY_MISMATCH',
  );
}

async function snapshot() {

  const tables = await get(
    '/api/v1/tables',
    'waiter',
  );

  const queue = await get(
    '/api/v1/kitchen/queue',
    'kitchen',
  );

  const waiter = await dashboard('waiter');
  const kitchen = await dashboard('kitchen');
  const cashier = await dashboard('cashier');

  check(
    tables.length === 3 &&
    tables.every(t =>
      t.status === 'AVAILABLE' &&
      t.current_session_id === null &&
      t.ordered_items === 0 &&
      t.ready_items === 0,
    ) &&
    queue.length === 0,
    'QA3_NOT_EXCLUSIVELY_CLEAN',
  );

  return {
    tables: tables.map(t => ({
      id: t.id,
      code: t.code,
      status: t.status,
      area_id: t.area_id,
      x: t.pos_x,
      y: t.pos_y,
      seats: t.seats,
      shape: t.shape,
      rotated: t.rotated,
      current_session_id: t.current_session_id,
      ordered_items: t.ordered_items,
      ready_items: t.ready_items,
    })).sort((a, b) => a.id.localeCompare(b.id)),

    active_queue: queue.length,

    day_start: cashier.day_start,

    waiter: {
      serving: waiter.waiter.tables_serving,
      ready: waiter.waiter.ready_items,
      billing: waiter.waiter.billing_tables,
    },

    kitchen: {
      queued: kitchen.kitchen.queued,
      preparing: kitchen.kitchen.in_progress,
      done: kitchen.kitchen.done_today,
      late: kitchen.kitchen.late_in_progress,
    },

    cashier: {
      gross: cashier.cashier.collected_today,
      refunded: cashier.cashier.refunded_today,
      net: cashier.cashier.net_collected_today,
      cash: cashier.cashier.cash_expected,
      outstanding: cashier.cashier.outstanding_total,
    },
  };
}

// ============================================================
// 03. READ-ONLY PLAYWRIGHT OBSERVER
// ============================================================

async function startBrowser() {

  const require = createRequire(import.meta.url);

  let chromium;

  try {
    chromium = require('@playwright/test').chromium;
  } catch {
    chromium = require('playwright').chromium;
  }

  browser = await chromium.launch({
    headless: true,
    args: ['--disable-background-timer-throttling'],
  });
}

async function screenshot(page, label) {

  const name =
    `LDK14B3_DASHBOARD_${stamp}_${label}.png`;

  await page.screenshot({
    path: resolve(DIR, name),
    fullPage: true,
    animations: 'disabled',
  });

  report.screenshots.push(name);
}

async function openPage(role) {

  const context = await browser.newContext({
    viewport: { width: 1366, height: 768 },
    timezoneId: 'Asia/Ho_Chi_Minh',
    serviceWorkers: 'block',
  });

  await context.addInitScript(
    ({ origin, data }) => {

      if (location.origin !== origin) return;

      localStorage.setItem(
        'pos_auth',
        JSON.stringify(data),
      );

      localStorage.setItem(
        'nova-ready-sound',
        'off',
      );

    },
    {
      origin: BASE,
      data: auth[role],
    },
  );

  await context.route('**/*', route => {

    const request = route.request();
    const url = new URL(request.url());

    if (['data:', 'blob:'].includes(url.protocol)) {
      return route.continue();
    }

    if (!['GET', 'HEAD'].includes(request.method())) {
      report.browser_write_attempts++;
      return route.abort();
    }

    if (url.origin !== BASE) {
      report.external_requests_blocked++;
      return route.abort();
    }

    if (
      /\/payments\/vnpay\/(?:return|ipn)/i
        .test(url.pathname)
    ) {
      return route.abort();
    }

    return route.continue();
  });

  const page = await context.newPage();

  await page.goto(
    `${BASE}/dashboard`,
    { waitUntil: 'domcontentloaded' },
  );

  return { page, context };
}

async function waitDashboard(page, view) {

  await page.getByRole('heading', {
    name: labels[view],
    exact: true,
  }).waitFor({
    state: 'visible',
    timeout: 15000,
  });

  await page.locator(
    '.nova-dash-kpis .nova-stat-card',
  ).first().waitFor({
    state: 'visible',
    timeout: 15000,
  });

  check(
    new URL(page.url()).pathname === '/dashboard',
    'DASHBOARD_ROUTE_MISMATCH',
  );
}

async function waitUntil(fn, reason) {

  const deadline = Date.now() + 15000;

  while (Date.now() < deadline) {

    if (await fn()) return;

    await new Promise(r => setTimeout(r, 300));
  }

  throw new Error(reason);
}

async function kpi(page, label, expected) {

  const card = page.locator(
    '.nova-dash-kpis .nova-stat-card',
  ).filter({
    has: page.getByText(label, { exact: true }),
  });

  await waitUntil(async () => {

    if (await card.count() !== 1) return false;

    return (await card.locator('strong').textContent())
      ?.trim() === String(expected);

  }, 'DASHBOARD_KPI_MISMATCH');
}

async function checkRoleUI(page, view) {

  await waitDashboard(page, view);

  const api = await dashboard(view);
  const data = api[view];

  const cards = page.locator(
    '.nova-dash-kpis .nova-stat-card',
  );

  check(
    await cards.count() ===
      (view === 'cashier' ? 4 : 5),
    'UNEXPECTED_KPI_CARD_COUNT',
  );

  if (view === 'waiter') {

    await kpi(
      page,
      'B\u00e0n c\u00f3 kh\u00e1ch',
      data.tables_serving,
    );

    await kpi(
      page,
      'M\u00f3n ch\u1edd mang ra',
      data.ready_items,
    );

    await kpi(
      page,
      'B\u00e0n ch\u1edd thanh to\u00e1n',
      data.billing_tables,
    );

  } else if (view === 'kitchen') {

    await kpi(
      page,
      '\u0110ang ch\u1edd',
      data.queued.tickets,
    );

    await kpi(
      page,
      '\u0110ang n\u1ea5u',
      data.in_progress.tickets,
    );

    await kpi(
      page,
      '\u0110ang tr\u1ec5',
      data.late_in_progress.tickets,
    );

    await kpi(
      page,
      'Xong h\u00f4m nay',
      data.done_today.tickets,
    );

  } else {

    await waitUntil(async () => {

      const actual = await page.locator(
        '.nova-dash-recon dd',
      ).allTextContents();

      const expected = [
        data.collected_today,
        data.refunded_today,
        data.net_collected_today,
        data.cash_expected,
      ];

      return actual.length === 4 &&
        actual.every((s, i) =>
          Number(s.replace(/[^\d-]/g, '')) ===
            Math.round(Number(expected[i])),
        );

    }, 'CASHIER_UI_LEDGER_MISMATCH');
  }

  if (view !== 'cashier') {
    check(
      await page.locator('.nova-dash-recon').count() === 0,
      'FOREIGN_FINANCIAL_BLOCK_VISIBLE',
    );
  }

  return api;
}

// ============================================================
// 04. COMBINED REGRESSION
// ============================================================

try {

  gate = 'B3-01';
  reviewHistorical();

  gate = 'B3-02';

  report.build_before = await version();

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

  const before = await snapshot();

  pass(gate, {
    roles_verified: 4,
    available_tables: before.tables.length,
    active_queue: before.active_queue,
    baseline: before,
  });

  // ----------------------------------------------------------
  // DASH-016: Current QA3 API permission matrix
  // ----------------------------------------------------------

  gate = 'B3-03';

  for (const role of Object.keys(accounts)) {

    for (const view of views) {

      const expected =
        allowed[role].includes(view)
          ? 200
          : 403;

      const result = await get(
        `/api/v1/dashboard?view=${view}`,
        role,
        expected,
      );

      if (expected === 200) {

        check(
          result.view === view &&
          result[view] &&
          views.filter(x => x !== view)
            .every(x => result[x] == null),
          'DASHBOARD_FOREIGN_VIEW_LEAK',
        );

      } else {

        check(
          views.every(v => result[v] == null),
          'FORBIDDEN_RESPONSE_CONTAINS_VIEW',
        );
      }

      report.dashboard_matrix.push({
        role,
        view,
        expected_http: expected,
        actual_http: expected,
        status: 'PASS',
      });
    }
  }

  check(
    report.dashboard_matrix.length === 12 &&
    report.dashboard_matrix.filter(
      x => x.expected_http === 200,
    ).length === 6 &&
    report.dashboard_matrix.filter(
      x => x.expected_http === 403,
    ).length === 6,
    'RBAC_MATRIX_COUNT_MISMATCH',
  );

  console.table(report.dashboard_matrix);

  pass(gate, {
    current_qa3_matrix: 12,
    allowed: 6,
    denied: 6,
    previous_cross_outlet_matrix_reused: 18,
    current_qa2_retest_performed: false,
  });

  // ----------------------------------------------------------
  // DASH-008 / DASH-018: Day boundary and counters
  // ----------------------------------------------------------

  gate = 'B3-04';

  const daySamples = [];

  for (const view of views) {

    const d = await dashboard(view);

    verifyDay(d);

    daySamples.push({
      view,
      day_start: d.day_start,
      generated_at: d.generated_at,
    });
  }

  check(
    new Set(daySamples.map(x => x.day_start)).size === 1,
    'INCONSISTENT_REPORTING_DAY',
  );

  const kitchen = (await dashboard('kitchen')).kitchen;

  check(
    kitchen.workload.tickets ===
      kitchen.queued.tickets +
      kitchen.in_progress.tickets &&

    kitchen.workload.quantity ===
      kitchen.queued.quantity +
      kitchen.in_progress.quantity &&

    kitchen.late_in_progress.tickets <=
      kitchen.in_progress.tickets &&

    kitchen.late_done_today.tickets <=
      kitchen.done_today.tickets,
    'KITCHEN_COUNTER_RELATION_MISMATCH',
  );

  const cash = (await dashboard('cashier')).cashier;

  check(
    money(cash.collected_today) -
      money(cash.refunded_today) ===
      money(cash.net_collected_today),
    'CASHIER_NET_FORMULA_MISMATCH',
  );

  pass(gate, {
    timezone: 'Asia/Ho_Chi_Minh',
    day_samples: daySamples,
    done_today: kitchen.done_today,
    late_done_today: kitchen.late_done_today,
    late_after_minutes: kitchen.late_after_minutes,
    actual_midnight_transition_reused_from_local: true,
    shift_filter_verified: false,
  });

  // ----------------------------------------------------------
  // DASH-016: UI roles and Supervisor view switching
  // ----------------------------------------------------------

  gate = 'B3-05';

  await startBrowser();

  const roleResults = [];

  for (const role of views) {

    const { page, context } = await openPage(role);

    await checkRoleUI(page, role);

    check(
      await page.getByRole('tablist', {
        name: 'Ch\u1ecdn view',
        exact: true,
      }).count() === 0,
      'UNAUTHORIZED_VIEW_SWITCH_VISIBLE',
    );

    await screenshot(page, `ROLE_${role}`);

    roleResults.push({
      role,
      verified_view: role,
      unauthorized_tabs_visible: false,
    });

    await context.close();
  }

  const supervisor = await openPage('supervisor');

  for (const view of views) {

    await supervisor.page.getByRole('tab', {
      name: labels[view],
      exact: true,
    }).click();

    await waitDashboard(supervisor.page, view);

    const selected = supervisor.page.getByRole('tab', {
      name: labels[view],
      exact: true,
    });

    await waitUntil(async () =>

      await selected.getAttribute('aria-selected')
        === 'true' &&

      await supervisor.page.locator(
        '.nova-dash-kpis .nova-stat-card',
      ).count() === (view === 'cashier' ? 4 : 5),

      'SUPERVISOR_VIEW_SWITCH_FAILED',
    );

    await waitUntil(async () =>

      await supervisor.page.locator(
        '.nova-dash-recon',
      ).count() === Number(view === 'cashier'),

      'SUPERVISOR_FOREIGN_VIEW_BLOCK',
    );

    await screenshot(
      supervisor.page,
      `SUPERVISOR_${view}`,
    );
  }

  await supervisor.context.close();

  pass(gate, {
    role_results: roleResults,
    supervisor_views: views,
    ui_view_checks: 6,
  });

  // ----------------------------------------------------------
  // DASH-005: Real navigation and table ID mapping
  // ----------------------------------------------------------

  gate = 'B3-06';

  const w = await openPage('waiter');

  await waitDashboard(w.page, 'waiter');

  const floor = w.page.locator(
    'a.nova-dash-table:visible',
  ).first();

  await floor.waitFor({
    state: 'visible',
    timeout: 10000,
  });

  const href = await floor.getAttribute('href');

  check(
    typeof href === 'string' &&
    /^\/tables\/[0-9a-f-]{36}$/i.test(href),
    'TABLE_DETAIL_HREF_INVALID',
  );

  const tableId = href.split('/').at(-1);

  check(
    before.tables.some(t => t.id === tableId),
    'TABLE_LINK_OUTSIDE_FIXTURE',
  );

  const detail = await get(
    `/api/v1/tables/${tableId}`,
    'waiter',
  );

  check(
    detail.id === tableId,
    'TABLE_DETAIL_ID_MISMATCH',
  );

  await floor.click();

  await w.page.waitForURL(
    `${BASE}${href}`,
    { timeout: 15000 },
  );

  await screenshot(w.page, 'NAV_TABLE_DETAIL');

  await w.page.goBack();

  await waitDashboard(w.page, 'waiter');

  const kpiLink = w.page.locator(
    '.nova-dash-kpis .nova-stat-card',
  ).filter({
    has: w.page.getByText(
      'M\u00f3n ch\u1edd mang ra',
      { exact: true },
    ),
  });

  const kpiHref =
    await kpiLink.getAttribute('href');

  check(
    kpiHref === '/tables',
    'WAITER_KPI_TARGET_CHANGED',
  );

  await kpiLink.click();

  await w.page.waitForURL(
    `${BASE}/tables`,
    { timeout: 15000 },
  );

  await screenshot(w.page, 'NAV_WAITER_KPI');

  await w.page.goBack();

  await waitDashboard(w.page, 'waiter');

  await screenshot(w.page, 'NAV_BACK');

  await w.context.close();

  pass(gate, {
    table_id: tableId,
    actual_detail_navigation: true,
    api_detail_id_matched: true,
    kpi_target: kpiHref,
    back_navigation: true,
    dedicated_ready_filter_verified: false,
    filter_requirement_resolved: false,
  });

  // ----------------------------------------------------------
  // DASH-018: Current responsive UI
  // ----------------------------------------------------------

  gate = 'B3-07';

  const responsive = [];

  for (const view of views) {

    const { page, context } = await openPage(view);

    for (const width of [375, 768, 1366]) {

      await page.setViewportSize({
        width,
        height: 844,
      });

      await checkRoleUI(page, view);

      const geometry = await page.evaluate(() => ({
        viewport: window.innerWidth,
        document_width:
          document.documentElement.scrollWidth,
      }));

      check(
        geometry.document_width <=
          geometry.viewport + 1,
        'DOCUMENT_HORIZONTAL_OVERFLOW',
      );

      await screenshot(
        page,
        `RESP_${view}_${width}`,
      );

      responsive.push({
        view,
        width,
        horizontal_overflow: false,
        api_ui_consistent: true,
      });
    }

    await context.close();
  }

  pass(gate, {
    viewport_checks: responsive.length,
    results: responsive,
    complete_accessibility_audit: false,
  });

  // ----------------------------------------------------------
  // DASH-009 / DASH-010 / DASH-017: Evidence reuse
  // ----------------------------------------------------------

  gate = 'B3-08';

  const k = await openPage('kitchen');

  await waitDashboard(k.page, 'kitchen');

  const kitchenLinks = await k.page.locator(
    '.nova-dash-kpis .nova-stat-card',
  ).evaluateAll(nodes =>
    nodes.map(n => n.getAttribute('href')),
  );

  check(
    kitchenLinks.length === 5 &&
    kitchenLinks.every(x => x === '/kitchen'),
    'KITCHEN_KPI_TARGET_CHANGED',
  );

  await screenshot(k.page, 'KITCHEN_LINKS');

  await k.context.close();

  pass(gate, {
    priority_refresh_evidence_reused: true,
    priority_backend_regression_reused: true,
    refire_backend_regression_reused: true,
    recovery_and_missed_event_evidence_reused: true,
    current_active_priority_mutation_performed: false,
    current_refire_mutation_performed: false,
    current_network_fault_injected: false,
    kitchen_kpi_target: '/kitchen',
    item_deep_link_verified: false,
    rfi_11_independently_verified: false,
  });

  // ----------------------------------------------------------
  // Fixture, financial integrity and build
  // ----------------------------------------------------------

  gate = 'B3-09';

  const after = await snapshot();

  check(
    isDeepStrictEqual(before, after),
    'BASELINE_CHANGED_DURING_READONLY_REGRESSION',
  );

  report.fixture_unchanged = true;

  report.build_after = await version();

  report.build_stable =
    report.build_before === report.build_after;

  check(
    report.build_stable &&
    report.business_write_attempts === 0 &&
    report.browser_write_attempts === 0,
    'READONLY_GUARD_FAILED',
  );

  pass(gate, {
    fixture_unchanged: true,
    financial_baseline_unchanged: true,
    kitchen_baseline_unchanged: true,
    build_stable: true,
  });

  // ----------------------------------------------------------
  // 05. EVIDENCE REVIEW AND ACCEPTANCE
  // ----------------------------------------------------------

  gate = 'B3-10';

  const pngReview = [];

  for (const name of report.screenshots) {

    const data = readFileSync(resolve(DIR, name));

    const valid =
      data.length > 33 &&
      data.subarray(0, 8).toString('hex')
        === '89504e470d0a1a0a' &&
      data.subarray(12, 16).toString() === 'IHDR' &&
      data.readUInt32BE(16) > 0 &&
      data.readUInt32BE(20) > 0 &&
      data.subarray(-8, -4).toString() === 'IEND';

    check(valid, 'INVALID_PNG_EVIDENCE');

    pngReview.push({
      name,
      width: data.readUInt32BE(16),
      height: data.readUInt32BE(20),
      sha256: hash(data),
    });
  }

  check(
    pngReview.length === 19 &&
    new Set(report.screenshots).size === 19,
    'SCREENSHOT_MANIFEST_MISMATCH',
  );

  report.coverage = {
    'QA-DASH-005':
      'LIVE_NAVIGATION_PASS_FILTER_CONTRACT_OPEN',

    'QA-DASH-008':
      'LOCAL_BOUNDARY_PASS_LIVE_DAY_START_PASS',

    'QA-DASH-009':
      'LOCAL_PRIORITY_AND_UI_REUSE_DEEP_LINK_OPEN',

    'QA-DASH-010':
      'LOCAL_RECALL_REFIRE_PASS_RFI11_OPEN',

    'QA-DASH-016':
      'LIVE_QA3_RBAC_PASS_CROSS_OUTLET_REUSED',

    'QA-DASH-017':
      'PREVIOUS_STAGING_RECOVERY_ACCEPTED_REUSED',

    'QA-DASH-018':
      'LIVE_RESPONSIVE_UTC7_PASS_FILTER_RFI_OPEN',
  };

  report.evidence_review_accepted = true;

  pass(gate, {
    historical_checks_verified: 105,
    current_checks_verified: 10,
    screenshot_manifest: pngReview,
    screenshot_visual_inspection: false,
    official_kpi_increment: 0,
  });

  await browser.close();
  browser = null;

  report.browser_cleanup = true;
  report.accepted = true;

  report.status =
    'DASHBOARD_READONLY_COMPLETE_WITH_LIMITATIONS';

} catch (e) {

  report.checks[gate] = 'FAIL';

  report.errors.push({
    checkpoint: gate,
    reason: errorCode(e),
  });

  report.status = 'STOPPED_REVIEW_REQUIRED';

  console.log(
    `${gate}: FAIL — ${errorCode(e)}`,
  );

  process.exitCode = 1;

} finally {

  if (browser) {
    try {
      await browser.close();
      report.browser_cleanup = true;
    } catch {
      report.browser_cleanup = false;
    }
  }

  for (let i = 1; i <= 10; i++) {

    const id = `B3-${String(i).padStart(2, '0')}`;

    if (!report.checks[id]) {
      report.checks[id] = 'BLOCKED';
    }
  }

  report.passed = Object.values(report.checks)
    .filter(s => s === 'PASS').length;

  report.failed = Object.values(report.checks)
    .filter(s => s === 'FAIL').length;

  report.blocked = Object.values(report.checks)
    .filter(s => s === 'BLOCKED').length;

  save();

  console.log('\n===== B3 TESTCASE COVERAGE =====');

  console.table(
    Object.entries(report.coverage ?? {})
      .map(([testcase, coverage]) => ({
        testcase,
        coverage,
      })),
  );

  console.log('\n===== B3 CONTRACT FINDINGS =====');
  console.log(JSON.stringify(report.findings, null, 2));

  console.log(
    '\n===== LDK-14B.3 DASHBOARD READONLY RESULT =====',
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
    'Historical technical checks reused:',
    report.historical_checks_reused,
  );

  console.log(
    'Current RBAC matrix:',
    report.dashboard_matrix.length,
  );

  console.log(
    'Responsive checks:',
    report.observations['B3-07']
      ?.viewport_checks ?? 0,
  );

  console.log('Screenshots:', report.screenshots.length);
  console.log('Fixture unchanged:', report.fixture_unchanged);
  console.log('Browser cleanup:', report.browser_cleanup);
  console.log('Read requests:', report.read_requests);
  console.log('Login attempts:', report.login_attempts);

  console.log('Business write attempts: 0');

  console.log(
    'Browser write attempts:',
    report.browser_write_attempts,
  );

  console.log(
    'Evidence review accepted:',
    report.evidence_review_accepted,
  );

  console.log('Full-case KPI increment: 0');
  console.log('Accepted:', report.accepted);
  console.log('Evidence:', output);
}