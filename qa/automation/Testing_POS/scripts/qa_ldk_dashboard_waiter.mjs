import { chromium, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import {
  existsSync, statSync, mkdirSync, writeFileSync,
} from 'node:fs';
import { resolve, sep } from 'node:path';
import { execFileSync } from 'node:child_process';

const SHA = '4fc4d7ae2e024ed296508e7e53b092e4d3c16955';
const WORKTREE = 'D:/POS_FRONTEND_QA_4fc4d7ae';
const DIST = resolve(WORKTREE, 'frontend/dist');
const DIR = 'D:/POS_SYSTEM_QA/evidence/AFG_POS';

const ORIGIN = 'http://127.0.0.1:41793';
const TOKEN = 'QA-LOCAL-DASH-WAITER-ONLY';

const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const prefix = `LDK_DASH_WAITER_REGRESSION_${stamp}`;
const output = resolve(DIR, `${prefix}.json`);

mkdirSync(DIR, { recursive: true });

const AREA = randomUUID();
const OUTLET = randomUUID();

const staff = {
  id: randomUUID(),
  username: 'qa-waiter-local',
  full_name: 'QA Waiter Local',
  role: 'WAITER',
  outlet_id: OUTLET,
  is_active: true,
  permissions: [
    'SERVE_FOOD',
    'TABLE_OPEN',
    'TABLE_MARK_CLEAN',
    'TABLE_TRANSFER',
    'ORDER_WRITE',
    'SEND_TO_KITCHEN',
    'REQUEST_BILLING',
    'QR_SESSION_MANAGE',
  ],
};

const now = new Date().toISOString();
const readySince = new Date(Date.now() - 300000).toISOString();

const areas = [{
  id: AREA,
  name: 'QA Waiter Area',
  sort_order: 0,
  cols: 20,
  rows: 12,
  decor: [],
  is_active: true,
  table_count: 3,
}];

function makeTable(code, x) {
  return {
    id: randomUUID(),
    code,
    seats: 2,
    shape: 'RECT',
    rotated: false,
    area_id: AREA,
    area_name: areas[0].name,
    pos_x: x,
    pos_y: 2,
    status: 'AVAILABLE',
    is_active: true,
    merged_into_table_id: null,
    current_session_id: null,
    guest_count: null,
    opened_at: null,
    ready_items: 0,
    ordered_items: 0,
    orders: [],
  };
}

const A = makeTable('QA-A', 2);
const B = makeTable('QA-B', 6);
const C = makeTable('QA-C', 10);
const tables = [A, B, C];

const ORDER = randomUUID();
const ITEM = randomUUID();

let orderOwner = A;
let itemStatus = 'CREATED';
let sequence = 0;
let browser;
let context;
let page;

const SHOTS = [
  'TABLE_OPEN',
  'READY_QUANTITY',
  'SERVED_REFRESH',
  'BILLING',
  'TRANSFER_MERGE',
  'NAVIGATION_BACK',
];

const report = {
  suite: 'LDK-04A Dashboard Waiter',
  source_sha: SHA,
  environment: 'LOCAL_FRONTEND_MOCK_API',
  results: Object.fromEntries(
    Array.from({ length: 5 }, (_, i) => [
      `WAITER-${String(i + 1).padStart(3, '0')}`,
      'BLOCKED',
    ]),
  ),
  observations: [],
  mock_action_calls: [],
  dashboard_requests: 0,
  table_detail_requests: [],
  screenshots: [],
  findings: [],
  errors: [],
  external_requests_blocked: 0,
  unexpected_api_requests: 0,
  unexpected_write_attempts: 0,
  staging_mutations: 0,
  actual_transfer_merge_tested: false,
  actual_pos_qr_billing_tested: false,
  source_stable: false,
  cleanup: false,
  accepted: false,
};

function save() {
  writeFileSync(output, JSON.stringify(report, null, 2));
}

function check(ok, reason) {
  if (!ok) throw new Error(reason);
}

function sourceClean() {
  const head = execFileSync(
    'git', ['-C', WORKTREE, 'rev-parse', 'HEAD'],
    { encoding: 'utf8' },
  ).trim();

  const dirty = execFileSync(
    'git', ['-C', WORKTREE, 'status', '--porcelain'],
    { encoding: 'utf8' },
  ).trim();

  return head === SHA && dirty === '';
}

async function checkpoint(id, fn) {
  try {
    await fn();
    report.results[id] = 'PASS';
  } catch (error) {
    report.results[id] = 'FAIL';
    report.errors.push({
      id,
      reason: String(error.message),
    });
  }

  console.log(`${id}: ${report.results[id]}`);
  save();
}

function openTable(table) {
  Object.assign(table, {
    status: 'OCCUPIED',
    current_session_id: randomUUID(),
    guest_count: 2,
    opened_at: now,
    merged_into_table_id: null,
  });
}

function clearTable(table) {
  Object.assign(table, {
    status: 'AVAILABLE',
    current_session_id: null,
    guest_count: null,
    opened_at: null,
    ready_items: 0,
    ordered_items: 0,
    orders: [],
  });
}

function orderItem() {
  return {
    id: ITEM,
    menu_item_id: randomUUID(),
    menu_item_name: 'QA Pho',
    image_url: null,
    quantity: 2,
    status: itemStatus,
    unit_price: '10000',
    line_total: '20000',
    note: null,
    source: 'POS',
    priority: 'NORMAL',
    modifiers: [],
  };
}

const MENU_ID = randomUUID();

function tableOrders(table) {
  if (table !== orderOwner || !table.current_session_id) {
    return [];
  }

  const item = {
    ...orderItem(),
    menu_item_id: MENU_ID,
  };

  return [{
    id: ORDER,
    table_session_id: table.current_session_id,
    table_id: table.id,
    table_code: table.code,
    current_version: 2,
    created_at: now,
    customer_id: null,
    status: table.status === 'BILLING'
      ? 'BILLING'
      : itemStatus,
    items: [item],
    subtotal: '20000',
    total: '20000',
    discount_total: '0',
    service_charge: '0',
    tax_total: '0',
    amount_paid: '0',
    amount_due: '20000',
    applied_reward: null,
    has_pending_member: false,
    pricing_rates: {
      vat_rate: '0',
      prices_include_vat: false,
      service_charge_rate: '0',
      locked: false,
    },
  }];
}

function tableRow(table) {
  const hasOrder =
    table === orderOwner &&
    Boolean(table.current_session_id) &&
    table.ordered_items > 0;

  return {
    ...table,
    ordered_items: hasOrder ? 1 : 0,
    ready_items:
      hasOrder && itemStatus === 'READY' ? 2 : 0,
  };
}

function detail(table) {
  return {
    ...tableRow(table),
    current_session: table.current_session_id
      ? {
          id: table.current_session_id,
          table_id: table.id,
          status: 'OPEN',
          guest_count: table.guest_count,
          opened_at: table.opened_at,
          closed_at: null,
        }
      : null,
    orders: table.ordered_items > 0
      ? tableOrders(table)
      : [],
  };
}

function dashboard() {
  const active = tables.filter(
    t => t.current_session_id && !t.merged_into_table_id,
  );

  const readyList =
    active.includes(orderOwner) &&
    orderOwner.ordered_items > 0 &&
    itemStatus === 'READY'
      ? [{
          table_id: orderOwner.id,
          table_code: orderOwner.code,
          order_id: ORDER,
          order_item_id: ITEM,
          menu_item_name: 'QA Pho',
          image_url: null,
          quantity: 2,
          ready_since: readySince,
          waited_minutes: 5,
        }]
      : [];

  const billingList = tables
    .filter(t => t.status === 'BILLING')
    .map(t => ({
      table_id: t.id,
      table_code: t.code,
      guest_count: t.guest_count,
      billing_since: now,
      waited_minutes: 0,
    }));

  return {
    view: 'waiter',
    generated_at: new Date(
      Date.now() + (++sequence),
    ).toISOString(),

    waiter: {
      tables_serving: active.length,
      tables_seated: active.filter(t =>
        t.status === 'OCCUPIED' &&
        tableRow(t).ordered_items === 0
      ).length,

      ready_items: readyList.length,
      ready_list: readyList,
      ready_list_truncated: false,

      billing_tables: billingList.length,
      billing_list: billingList,

      qr_pending_items: 0,
      qr_pending_list: [],

      cleaning_tables: 0,
      cleaning_list: [],
    },

    kitchen: null,
    cashier: null,
  };
}

function kpi(label) {
  return page.locator('.nova-stat-card').filter({
    has: page.getByText(label, { exact: true }),
  });
}

function floorTable(table) {
  return page.locator(
    `.nova-dash-table[href="/tables/${table.id}"]`,
  );
}

function block(title) {
  return page.locator('.nova-dash-card').filter({
    has: page.getByRole('heading', {
      name: title,
      exact: true,
    }),
  });
}

async function verifyCounters(serving, ready, billing) {
  for (const [label, expected] of [
    ['Bàn có khách', serving],
    ['Món chờ mang ra', ready],
    ['Bàn chờ thanh toán', billing],
  ]) {
    await expect(
      kpi(label).locator('strong'),
    ).toHaveText(String(expected));
  }

  report.observations.push({
    type: 'COUNTERS',
    serving,
    ready_lines: ready,
    billing_tables: billing,
    verdict: 'PASS',
  });

  save();
}

async function load() {
  await page.goto(`${ORIGIN}/dashboard`);

  await expect(
    page.getByRole('heading', {
      name: 'Phục vụ',
      exact: true,
    }),
  ).toBeVisible({ timeout: 15000 });

  await expect(
    page.locator('.nova-dash-kpis'),
  ).toBeVisible();

  await expect(floorTable(A)).toBeVisible();
}

async function refresh() {
  const previous = report.dashboard_requests;

  await page.getByRole('button', {
    name: 'Làm mới tổng quan',
    exact: true,
  }).click();

  await expect.poll(
    () => report.dashboard_requests,
  ).toBeGreaterThan(previous);
}

async function capture(label) {
  check(SHOTS.includes(label), 'UNKNOWN_SCREENSHOT_LABEL');

  const name = `${prefix}_${label}.png`;

  await page.locator('main').screenshot({
    path: resolve(DIR, name),
    animations: 'disabled',
  });

  report.screenshots.push(name);
  save();
}

// ============================================================
// LOCAL MOCK TRANSPORT: NO NETWORK FORWARDING
// ============================================================

try {
  check(sourceClean(), 'BLOCKED_SOURCE_SHA_OR_DIRTY');
  check(
    existsSync(resolve(DIST, 'index.html')),
    'BLOCKED_FRONTEND_BUILD_MISSING',
  );

  browser = await chromium.launch({ headless: false });

  context = await browser.newContext({
    serviceWorkers: 'block',
    viewport: { width: 1440, height: 1000 },
    timezoneId: 'Asia/Ho_Chi_Minh',
  });

  check(
    typeof context.routeWebSocket === 'function',
    'WEBSOCKET_GUARD_REQUIRED',
  );

  await context.routeWebSocket('**/*', ws => ws.close());

  await context.addInitScript(
    ({ origin, token, staff }) => {
      if (location.origin !== origin) return;

      localStorage.setItem(
        'pos_auth',
        JSON.stringify({
          accessToken: token,
          expiresAt: Date.now() + 3600000,
          staff,
        }),
      );

      localStorage.setItem(
        'pos_permissions',
        JSON.stringify({
          token,
          permissions: staff.permissions,
        }),
      );
    },
    { origin: ORIGIN, token: TOKEN, staff },
  );

  let allowServe = false;

  await context.route('**/*', async route => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname;
    const method = req.method();

    const json = (body, status = 200) =>
      route.fulfill({
        status,
        contentType: 'application/json',
        body: JSON.stringify(body),
      });

    if (url.origin !== ORIGIN) {
      report.external_requests_blocked++;
      return route.abort();
    }

    if (path.startsWith('/api/')) {
      if (method === 'GET') {
        if (path === '/api/v1/auth/me') {
          return json(staff);
        }

        if (
          path === '/api/v1/dashboard' &&
          url.searchParams.get('view') === 'waiter'
        ) {
          report.dashboard_requests++;
          return json(dashboard());
        }

        if (path === '/api/v1/areas') {
          return json(areas);
        }

        if (path === '/api/v1/tables') {
          return json(tables.map(tableRow));
        }

        const table = tables.find(
          t => path === `/api/v1/tables/${t.id}`,
        );

        if (table) {
          report.table_detail_requests.push(table.id);
          return json(detail(table));
        }
      }

      const root = `/api/v1/orders/${ORDER}/items/${ITEM}`;

      if (
        method === 'POST' &&
        allowServe &&
        [ `${root}/pickup`, `${root}/served` ].includes(path)
      ) {
        const action = path.split('/').at(-1);
        const key = req.headers()['idempotency-key'];

        const expected =
          action === 'pickup' ? 'READY' : 'PICKED_UP';

        if (!key || itemStatus !== expected) {
          report.unexpected_write_attempts++;
          return json({ detail: 'Mock conflict' }, 409);
        }

        itemStatus =
          action === 'pickup' ? 'PICKED_UP' : 'SERVED';

        report.mock_action_calls.push({
          action,
          order_id: ORDER,
          item_id: ITEM,
          has_idempotency_key: true,
          result: itemStatus,
        });

        return json(tableOrders(orderOwner)[0]);
      }

      if (method !== 'GET') {
        report.unexpected_write_attempts++;
      } else {
        report.unexpected_api_requests++;
      }

      return json({ detail: 'Unexpected mock request' }, 404);
    }

    if (!['GET', 'HEAD'].includes(method)) {
      report.unexpected_write_attempts++;
      return route.abort();
    }

    const file = resolve(
      DIST, `.${decodeURIComponent(path)}`,
    );

    if (file !== DIST && !file.startsWith(DIST + sep)) {
      return route.abort();
    }

    if (existsSync(file) && statSync(file).isFile()) {
      return route.fulfill({ path: file });
    }

    if (req.resourceType() === 'document') {
      return route.fulfill({
        path: resolve(DIST, 'index.html'),
        contentType: 'text/html',
      });
    }

    return route.fulfill({ status: 404, body: '' });
  });

  page = await context.newPage();

  // ----------------------------------------------------------
  // WAITER-001: table counter changes and reload.
  // ----------------------------------------------------------

  await checkpoint('WAITER-001', async () => {
    await load();
    await verifyCounters(0, 0, 0);

    openTable(A);

    await refresh();
    await verifyCounters(1, 0, 0);

    await expect(
      floorTable(A).locator('.nova-floor-table'),
    ).toHaveClass(/nova-floor-table--seated/);

    await expect(
      kpi('Bàn có khách'),
    ).toContainText('gồm 1 bàn chưa gọi món');

    await capture('TABLE_OPEN');

    await load();
    await verifyCounters(1, 0, 0);

    clearTable(A);

    await refresh();
    await verifyCounters(0, 0, 0);
  });

  // ----------------------------------------------------------
  // WAITER-002: one READY line, two portions, actual UI action.
  // ----------------------------------------------------------

  await checkpoint('WAITER-002', async () => {
    openTable(A);
    orderOwner = A;
    A.ordered_items = 1;
    itemStatus = 'READY';

    await load();
    await verifyCounters(1, 1, 0);

    await expect(
      kpi('Món chờ mang ra'),
    ).toContainText('dòng món');

    await expect(
      floorTable(A).locator('.nova-dash-badge--ready'),
    ).toHaveText('2 món chờ');

    const ready = block('Món chờ mang ra');

    await expect(
      ready.locator('.nova-dash-ready-row'),
    ).toHaveCount(1);

    await expect(ready).toContainText('QA Pho × 2');
    await expect(ready).toContainText('2 món');
    await expect(ready).toContainText('chờ 5 phút');

    await expect(
      ready.locator('.nova-dash-warn'),
    ).toBeVisible();

    await capture('READY_QUANTITY');

    allowServe = true;

    try {
      const button = page.getByRole('button', {
        name: 'Lấy món bàn QA-A',
        exact: true,
      });

      await button.click();

      await verifyCounters(1, 0, 0);

      await expect(ready).toContainText(
        'Chưa có món chờ mang ra',
      );

      await expect(
        floorTable(A).locator('.nova-dash-badge--ready'),
      ).toHaveCount(0);

      check(
        itemStatus === 'SERVED' &&
        report.mock_action_calls.length === 2 &&
        report.mock_action_calls[0].action === 'pickup' &&
        report.mock_action_calls[1].action === 'served',
        'PICKUP_SERVE_SEQUENCE_MISMATCH',
      );

      check(
        report.mock_action_calls.every(call =>
          call.order_id === ORDER &&
          call.item_id === ITEM &&
          call.has_idempotency_key
        ),
        'ACTION_ID_OR_KEY_MISMATCH',
      );

    } finally {
      allowServe = false;
    }

    await capture('SERVED_REFRESH');
  });

  // ----------------------------------------------------------
  // WAITER-003: billing display, not POS/QR creation.
  // ----------------------------------------------------------

  await checkpoint('WAITER-003', async () => {
    A.status = 'BILLING';
    openTable(B);
    B.status = 'BILLING';

    await load();
    await verifyCounters(2, 0, 2);

    const billing = block('Bàn chờ thanh toán');

    await expect(
      billing.locator('li'),
    ).toHaveCount(2);

    for (const table of [A, B]) {
      await expect(
        billing.locator(`a[href="/tables/${table.id}"]`),
      ).toHaveCount(1);

      await expect(
        floorTable(table).locator('.nova-dash-badge--bill'),
      ).toHaveText('Thanh toán');
    }

    await capture('BILLING');
    await load();
    await verifyCounters(2, 0, 2);

    report.findings.push({
      testcase: 'QA-DASH-003',
      coverage: 'BRANCH_ONLY',
      actual_pos_qr_request_creation_tested: false,
    });
  });

  // ----------------------------------------------------------
  // WAITER-004: externally updated transfer/merge snapshots.
  // No transfer/merge API mutation is executed.
  // ----------------------------------------------------------

  await checkpoint('WAITER-004', async () => {
    for (const table of tables) clearTable(table);

    openTable(A);
    openTable(B);

    orderOwner = A;
    A.ordered_items = 1;
    itemStatus = 'READY';

    await load();
    await verifyCounters(2, 1, 0);

    // Simulate backend snapshot after A -> C transfer.
    const session = A.current_session_id;
    const opened = A.opened_at;

    clearTable(A);

    openTable(C);
    C.current_session_id = session;
    C.opened_at = opened;
    C.ordered_items = 1;
    orderOwner = C;

    await refresh();
    await verifyCounters(2, 1, 0);

    await expect(
      block('Món chờ mang ra')
        .locator(`a[href="/tables/${C.id}"]`),
    ).toHaveCount(1);

    await expect(
      floorTable(A).locator('.nova-dash-badge--ready'),
    ).toHaveCount(0);

    await expect(
      floorTable(C).locator('.nova-dash-badge--ready'),
    ).toHaveText('2 món chờ');

    // Simulate merge B into C.
    clearTable(B);
    B.merged_into_table_id = C.id;
    C.guest_count = 4;

    await refresh();
    await verifyCounters(1, 1, 0);

    await expect(
      block('Món chờ mang ra')
        .locator('.nova-dash-ready-row'),
    ).toHaveCount(1);

    await capture('TRANSFER_MERGE');

    report.findings.push({
      testcase: 'QA-DASH-004',
      coverage: 'BRANCH_ONLY',
      actual_transfer_merge_api_tested: false,
    });
  });

  // ----------------------------------------------------------
  // WAITER-005: navigation to actual detail page and Back.
  // ----------------------------------------------------------

  await checkpoint('WAITER-005', async () => {
    for (const table of tables) clearTable(table);

    A.merged_into_table_id = null;
    B.merged_into_table_id = null;
    C.merged_into_table_id = null;

    openTable(A);
    openTable(B);

    orderOwner = A;
    A.ordered_items = 1;
    itemStatus = 'READY';

    B.status = 'BILLING';

    await load();
    await verifyCounters(2, 1, 1);

    const readyLink = block('Món chờ mang ra')
      .locator(`a[href="/tables/${A.id}"]`);

    const billingLink = block('Bàn chờ thanh toán')
      .locator(`a[href="/tables/${B.id}"]`);

    const targets = {};

    for (const label of [
      'Món chờ mang ra',
      'Bàn chờ thanh toán',
    ]) {
      targets[label] = await kpi(label).getAttribute('href');
    }

    check(
      Object.values(targets).every(
        value => value === '/tables',
      ),
      'KPI_LINK_CONTRACT_CHANGED',
    );

    const writesBefore = report.mock_action_calls.length;

    for (const [table, link] of [
      [A, readyLink],
      [B, billingLink],
    ]) {
      await link.click();

      await expect(page).toHaveURL(
        `${ORIGIN}/tables/${table.id}`,
      );

      await expect(
        page.getByRole('heading', {
          name: `Bàn ${table.code}`,
          exact: true,
        }),
      ).toBeVisible({ timeout: 15000 });

      check(
        report.table_detail_requests.includes(table.id),
        'DETAIL_API_ID_MISMATCH',
      );

      await page.goBack();

      await expect(page).toHaveURL(
        `${ORIGIN}/dashboard`,
      );

      await verifyCounters(2, 1, 1);
    }

    check(
      report.mock_action_calls.length === writesBefore,
      'NAVIGATION_CREATED_MUTATION',
    );

    report.findings.push({
      id: 'LDK-DASH-WAITER-KPI-FILTER',
      testcase: 'QA-DASH-005',
      status: 'NEEDS_CONTRACT_REVIEW',
      actual_targets: targets,
      dedicated_filter_present: false,
      detail_navigation_passed: true,
    });

    await capture('NAVIGATION_BACK');
  });

} catch (error) {
  report.failure_reason = String(error.message);

} finally {
  if (context) {
    await context.close().catch(() => {});
  }

  if (browser) {
    try {
      await browser.close();
      report.cleanup = true;
    } catch {
      report.cleanup = false;
    }
  }

  try {
    report.source_stable = sourceClean();
  } catch {
    report.source_stable = false;
  }

  const values = Object.values(report.results);

  report.passed = values.filter(v => v === 'PASS').length;
  report.failed = values.filter(v => v === 'FAIL').length;
  report.blocked = values.filter(v => v === 'BLOCKED').length;

  const manifest = SHOTS.map(
    label => `${prefix}_${label}.png`,
  );

  report.screenshot_manifest_matched =
    report.screenshots.length === manifest.length &&
    manifest.every(name =>
      report.screenshots.includes(name) &&
      existsSync(resolve(DIR, name))
    );

  report.accepted =
    report.passed === 5 &&
    report.failed === 0 &&
    report.blocked === 0 &&
    !report.failure_reason &&
    report.mock_action_calls.length === 2 &&
    report.external_requests_blocked === 0 &&
    report.unexpected_api_requests === 0 &&
    report.unexpected_write_attempts === 0 &&
    report.screenshot_manifest_matched &&
    report.source_stable &&
    report.cleanup;

  save();

  console.log('');
  console.log('===== LDK-04A DASHBOARD WAITER RESULT =====');

  for (const [id, verdict] of Object.entries(report.results)) {
    console.log(`${id}: ${verdict}`);
  }

  console.log('PASS:', `${report.passed}/5`);
  console.log('FAIL:', report.failed);
  console.log('BLOCKED:', report.blocked);

  console.log('Mock pickup/served calls:', report.mock_action_calls.length);
  console.log('Actual POS/QR billing tested:', false);
  console.log('Actual transfer/merge tested:', false);

  console.log('Contract findings:', report.findings.length);
  console.log('External requests blocked:', report.external_requests_blocked);
  console.log('Unexpected API requests:', report.unexpected_api_requests);
  console.log('Unexpected writes:', report.unexpected_write_attempts);
  console.log('Staging mutations:', report.staging_mutations);

  console.log('Screenshots:', `${report.screenshots.length}/${SHOTS.length}`);
  console.log('Screenshot manifest matched:', report.screenshot_manifest_matched);

  console.log('Source stable:', report.source_stable);
  console.log('Cleanup:', report.cleanup);
  console.log('Failure reason:', report.failure_reason || 'NONE');
  console.log('Accepted:', report.accepted);
  console.log('Evidence:', output);

  process.exitCode = report.accepted ? 0 : 1;
}
