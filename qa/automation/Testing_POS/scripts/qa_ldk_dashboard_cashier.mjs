import { chromium, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';

import {
  existsSync,
  statSync,
  mkdirSync,
  writeFileSync,
} from 'node:fs';

import { resolve, sep } from 'node:path';
import { execFileSync } from 'node:child_process';

// ============================================================
// 01. CONFIGURATION
// ============================================================

const SHA = '4fc4d7ae2e024ed296508e7e53b092e4d3c16955';

const WORKTREE = 'D:/POS_FRONTEND_QA_4fc4d7ae';
const DIST = resolve(WORKTREE, 'frontend/dist');
const DIR = 'D:/POS_SYSTEM_QA/evidence/AFG_POS';

const ORIGIN = 'http://127.0.0.1:41795';
const TOKEN = 'QA-LOCAL-DASH-CASHIER-ONLY';

const NOW = Date.parse('2026-12-09T04:00:00Z');
const DAY_START = '2026-12-08T17:00:00.000Z';

const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const prefix = `LDK_DASH_CASHIER_REGRESSION_${stamp}`;
const output = resolve(DIR, `${prefix}.json`);

mkdirSync(DIR, { recursive: true });

const staff = {
  id: randomUUID(),
  username: 'qa-cashier-dashboard-local',
  full_name: 'QA Cashier Dashboard',
  role: 'CASHIER',
  outlet_id: randomUUID(),
  is_active: true,
  permissions: ['PROCESS_PAYMENT'],
};

const table = {
  id: randomUUID(),
  code: 'QA-CASHIER-A',
};

const orderId = randomUUID();
const paymentId = randomUUID();

const SHOTS = [
  'PARTIAL_PAYMENT',
  'VNPAY_PENDING',
  'VNPAY_FAILED',
  'SUCCESS_REPEATED_SNAPSHOT',
  'REFUND_RECONCILIATION',
  'DISCOUNT_APPLIED',
  'DISCOUNT_REMOVED',
];

const IDS = [
  'CASHIER-011',
  'CASHIER-012',
  'CASHIER-013',
  'CASHIER-014',
  'CASHIER-015',
];

const report = {
  suite: 'LDK-05A Dashboard Cashier',
  source_sha: SHA,
  environment: 'LOCAL_FRONTEND_MOCK_API',

  results: Object.fromEntries(
    IDS.map(id => [id, 'BLOCKED']),
  ),

  observations: [],
  findings: [],
  screenshots: [],
  errors: [],

  dashboard_requests: 0,
  document_requests: 0,
  unexpected_api_requests: 0,
  external_requests_blocked: 0,
  browser_write_attempts: 0,
  websocket_connections_intercepted: 0,

  staging_mutations: 0,
  actual_cash_payment_tested: false,
  actual_vnpay_callback_tested: false,
  actual_callback_replay_tested: false,
  actual_refund_tested: false,
  actual_discount_tested: false,
  actual_ledger_tested: false,
  actual_realtime_tested: false,

  source_stable: false,
  cleanup: false,
  accepted: false,
};

let browser;
let context;
let page;
let currentFrame;

// ============================================================
// 02. HELPERS
// ============================================================

function save() {
  writeFileSync(
    output,
    JSON.stringify(report, null, 2),
  );
}

function check(ok, reason) {
  if (!ok) throw new Error(reason);
}

function sourceClean() {
  const head = execFileSync(
    'git',
    ['-C', WORKTREE, 'rev-parse', 'HEAD'],
    { encoding: 'utf8' },
  ).trim();

  const dirty = execFileSync(
    'git',
    ['-C', WORKTREE, 'status', '--porcelain'],
    { encoding: 'utf8' },
  ).trim();

  return head === SHA && dirty === '';
}

const iso = value => new Date(value).toISOString();

const money = value =>
  new Intl.NumberFormat('vi-VN', {
    style: 'currency',
    currency: 'VND',
    maximumFractionDigits: 0,
  }).format(value);

const bucket = (orders, amount) => ({
  orders,
  amount: String(amount),
});

function finding(id, status, detail) {
  report.findings.push({
    id,
    status,
    ...detail,
  });

  save();
}

function observe(id, detail) {
  report.observations.push({
    id,
    ...detail,
  });

  save();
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

// ============================================================
// 03. MOCK API SNAPSHOT
// ============================================================

function makeFrame({
  total = 0,
  paid = 0,
  waiting = 0,

  collectedCash = 0,
  collectedVnpay = 0,

  refundCash = 0,
  refundVnpay = 0,

  failed = false,
  now = NOW,
} = {}) {
  const remaining = Math.max(total - paid, 0);
  const open = total > 0 && remaining > 0;

  const unpaid = open && paid === 0 && waiting === 0;
  const partial = open && paid > 0 && waiting === 0;
  const pending = open && waiting > 0;

  const collected = collectedCash + collectedVnpay;
  const refunded = refundCash + refundVnpay;

  const refunds = [];

  if (refundCash > 0) {
    refunds.push({
      refund_id: randomUUID(),
      table_code: table.code,
      method: 'CASH',
      amount: String(refundCash),
      at: iso(now),
    });
  }

  if (refundVnpay > 0) {
    refunds.push({
      refund_id: randomUUID(),
      table_code: table.code,
      method: 'VNPAY',
      amount: String(refundVnpay),
      at: iso(now),
    });
  }

  const methods = [];

  if (collectedCash > 0) {
    methods.push({
      method: 'CASH',
      amount: String(collectedCash),
      count: 1,
    });
  }

  if (collectedVnpay > 0) {
    methods.push({
      method: 'VNPAY',
      amount: String(collectedVnpay),
      count: 1,
    });
  }

  methods.sort(
    (a, b) => Number(b.amount) - Number(a.amount),
  );

  return {
    view: 'cashier',
    generated_at: iso(now),
    day_start: DAY_START,
    waiter: null,
    kitchen: null,

    cashier: {
      unpaid: bucket(
        unpaid ? 1 : 0,
        unpaid ? remaining : 0,
      ),

      partially_paid: bucket(
        partial ? 1 : 0,
        partial ? remaining : 0,
      ),

      pending: bucket(
        pending ? 1 : 0,
        pending ? waiting : 0,
      ),

      outstanding_total: String(
        open ? remaining : 0,
      ),

      collected_today: String(collected),
      refunded_today: String(refunded),
      net_collected_today: String(collected - refunded),
      cash_expected: String(collectedCash - refundCash),

      serving: {
        tables: 0,
        estimated_total: '0',
      },

      billing_waiting: bucket(
        open ? 1 : 0,
        open ? remaining : 0,
      ),

      billing_queue: open ? [{
        order_id: orderId,
        table_id: table.id,
        table_code: table.code,

        guest_count: 2,

        total: String(total),
        paid: String(paid),
        pending: String(waiting),
        remaining: String(remaining),

        billing_since: iso(now - 600000),
        waited_minutes: 10,
      }] : [],

      vnpay_pending: pending ? [{
        payment_id: paymentId,
        table_id: table.id,
        table_code: table.code,
        amount: String(waiting),
        expires_at: iso(now + 300000),
        minutes_left: 5,
      }] : [],

      failed_recent: failed && open && waiting === 0 ? [{
        payment_id: paymentId,
        table_id: table.id,
        table_code: table.code,
        method: 'VNPAY',
        status: 'FAILED',
        amount: String(remaining),
        at: iso(now),
      }] : [],

      refunds_today: refunds,
      collected_by_method: methods,
    },
  };
}

function setFrame(options) {
  currentFrame = makeFrame(options);
}

function kpi(label) {
  return page.locator('.nova-stat-card').filter({
    has: page.getByText(label, {
      exact: true,
    }),
  });
}

function block(title) {
  return page.locator('.nova-dash-card').filter({
    has: page.getByRole('heading', {
      name: title,
      exact: true,
    }),
  });
}

function queueRow() {
  return block('Hàng chờ thanh toán')
    .locator('.nova-dash-queue li');
}

function attentionBlock() {
  return block('Giao dịch cần xử lý');
}

async function assertKpi(label, value) {
  const card = kpi(label);

  await expect(card).toHaveCount(1);

  await expect(
    card.locator('strong'),
  ).toHaveText(value);
}

async function assertRecon(label, value) {
  const row = block('Đối soát hôm nay')
    .locator('.nova-dash-recon > div')
    .filter({
      has: page.getByText(label, {
        exact: true,
      }),
    });

  await expect(row).toHaveCount(1);

  await expect(
    row.locator('dd'),
  ).toHaveText(money(value));
}

async function assertMoney({
  collected,
  refunded,
  net,
  cash,
}) {
  await assertKpi(
    'Đã thu hôm nay',
    money(collected),
  );

  await expect(
    kpi('Đã thu hôm nay'),
  ).toContainText(`thực thu ${money(net)}`);

  await assertKpi(
    'Tiền mặt trong két (dự kiến)',
    money(cash),
  );

  await assertRecon('Đã thu', collected);
  await assertRecon('Đã hoàn', refunded);
  await assertRecon('Thực thu', net);

  await assertRecon(
    'Tiền mặt trong két (dự kiến)',
    cash,
  );
}

async function assertDue(amount, orders = 1) {
  await assertKpi(
    'Chờ thanh toán',
    `${orders} đơn`,
  );

  await expect(
    kpi('Chờ thanh toán'),
  ).toContainText(`còn thu ${money(amount)}`);

  await expect(
    queueRow(),
  ).toHaveCount(orders);

  if (orders > 0) {
    await expect(
      queueRow().locator('strong'),
    ).toHaveText(money(amount));
  }
}

async function load() {
  await page.goto(`${ORIGIN}/dashboard`);

  await expect(
    page.getByRole('heading', {
      name: 'Thu ngân',
      exact: true,
    }),
  ).toBeVisible({ timeout: 15000 });

  await expect(
    page.locator('.nova-dash-kpis'),
  ).toBeVisible();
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

  await expect(
    page.getByRole('button', {
      name: 'Làm mới tổng quan',
      exact: true,
    }),
  ).toBeEnabled();
}

async function autoRefresh() {
  const previous = report.dashboard_requests;
  const documents = report.document_requests;

  // Advance browser clock only.
  // Never change Windows or staging server clock.
  await page.clock.fastForward(31000);

  await expect.poll(
    () => report.dashboard_requests,
    { timeout: 15000 },
  ).toBeGreaterThan(previous);

  check(
    report.document_requests === documents,
    'UNEXPECTED_DOCUMENT_RELOAD',
  );
}

async function capture(label) {
  check(
    SHOTS.includes(label),
    'UNKNOWN_SCREENSHOT_LABEL',
  );

  const name = `${prefix}_${label}.png`;

  check(
    !report.screenshots.includes(name),
    'DUPLICATE_SCREENSHOT',
  );

  await page.locator('main').screenshot({
    path: resolve(DIR, name),
    animations: 'disabled',
  });

  report.screenshots.push(name);

  save();
}

// ============================================================
// 04. LOCAL MOCK TRANSPORT
// ============================================================

try {
  check(sourceClean(), 'BLOCKED_SOURCE_SHA_OR_DIRTY');

  check(
    existsSync(resolve(DIST, 'index.html')),
    'BLOCKED_FRONTEND_BUILD_MISSING',
  );

  browser = await chromium.launch({
    headless: false,
  });

  context = await browser.newContext({
    serviceWorkers: 'block',
    viewport: {
      width: 1440,
      height: 1000,
    },
    timezoneId: 'Asia/Ho_Chi_Minh',
  });

  check(
    typeof context.routeWebSocket === 'function',
    'WEBSOCKET_GUARD_REQUIRED',
  );

  await context.routeWebSocket('**/*', ws => {
    report.websocket_connections_intercepted++;
    ws.close();
  });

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
    {
      origin: ORIGIN,
      token: TOKEN,
      staff,
    },
  );

  await context.route('**/*', async route => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname;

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

    if (!['GET', 'HEAD'].includes(req.method())) {
      report.browser_write_attempts++;
      return route.abort();
    }

    if (path.startsWith('/api/')) {
      if (path === '/api/v1/auth/me') {
        return json(staff);
      }

      if (
        path === '/api/v1/dashboard' &&
        url.searchParams.get('view') === 'cashier'
      ) {
        report.dashboard_requests++;

        return json(currentFrame);
      }

      report.unexpected_api_requests++;

      return json({
        detail: 'Unexpected local mock API',
      }, 404);
    }

    const file = resolve(
      DIST,
      `.${decodeURIComponent(path)}`,
    );

    if (file !== DIST && !file.startsWith(DIST + sep)) {
      return route.abort();
    }

    if (
      existsSync(file) &&
      statSync(file).isFile()
    ) {
      if (req.resourceType() === 'document') {
        report.document_requests++;
      }

      return route.fulfill({
        path: file,
      });
    }

    if (req.resourceType() === 'document') {
      report.document_requests++;

      return route.fulfill({
        path: resolve(DIST, 'index.html'),
        contentType: 'text/html',
      });
    }

    return route.fulfill({
      status: 404,
      body: '',
    });
  });

  page = await context.newPage();

  check(
    typeof page.clock?.install === 'function' &&
    typeof page.clock?.fastForward === 'function',
    'BLOCKED_BROWSER_CLOCK_API',
  );

  await page.clock.install({
    time: new Date(NOW),
  });

  // ==========================================================
  // 05. CASHIER-011: PARTIAL PAYMENT
  // ==========================================================

  await checkpoint('CASHIER-011', async () => {
    setFrame({
      total: 200000,
      paid: 90000,
      collectedCash: 90000,
    });

    await load();

    await assertDue(110000);

    await assertMoney({
      collected: 90000,
      refunded: 0,
      net: 90000,
      cash: 90000,
    });

    await expect(queueRow()).toContainText(
      `đã trả trước ${money(90000)}`,
    );

    const summary = block(
      'Hàng chờ thanh toán',
    ).locator('.nova-dash-idle');

    await expect(summary).toContainText(
      `chưa trả 0 đơn (${money(0)})`,
    );

    await expect(summary).toContainText(
      `trả một phần 1 đơn (${money(110000)})`,
    );

    await expect(summary).toContainText(
      `đang chờ VNPay 0 đơn (${money(0)})`,
    );

    await expect(
      page.getByRole('link', {
        name: `Thu tiền bàn ${table.code}`,
        exact: true,
      }),
    ).toHaveAttribute(
      'href',
      `/tables/${table.id}/summary`,
    );

    await capture('PARTIAL_PAYMENT');

    observe('CASHIER-011', {
      total: 200000,
      paid: 90000,
      remaining: 110000,
      billing_orders: 1,
      exclusive_mock_bucket: 'partially_paid',
      payment_link_verified: true,
    });

    finding(
      'LDK-DASH-CASHIER-PARTIAL',
      'MOCK_ONLY',
      {
        actual_cash_payment_tested: false,
        actual_ledger_tested: false,
      },
    );
  });

  // ==========================================================
  // 06. CASHIER-012: VNPAY PENDING -> FAILED
  // ==========================================================

  await checkpoint('CASHIER-012', async () => {
    setFrame({
      total: 200000,
      paid: 90000,
      waiting: 110000,
      collectedCash: 90000,
    });

    await load();

    await assertDue(110000);

    await assertKpi(
      'VNPay đang chờ quét',
      '1 giao dịch',
    );

    await expect(
      attentionBlock(),
    ).toContainText(
      `VNPay chờ khách quét · ${money(110000)}`,
    );

    await expect(
      queueRow(),
    ).toContainText(
      `VNPay đang giữ ${money(110000)}`,
    );

    await assertMoney({
      collected: 90000,
      refunded: 0,
      net: 90000,
      cash: 90000,
    });

    await expect(
      block('Hàng chờ thanh toán')
        .locator('.nova-dash-idle'),
    ).toContainText(
      `trả một phần 0 đơn (${money(0)})`,
    );

    await capture('VNPAY_PENDING');

    setFrame({
      total: 200000,
      paid: 90000,
      collectedCash: 90000,
      failed: true,
      now: NOW + 60000,
    });

    await refresh();

    await assertDue(110000);

    await assertKpi(
      'VNPay đang chờ quét',
      '0 giao dịch',
    );

    await expect(
      attentionBlock(),
    ).toContainText(
      `VNPay lỗi · ${money(110000)}`,
    );

    await expect(
      attentionBlock(),
    ).toContainText(
      'Đơn chưa thu đủ, cần thu lại',
    );

    await expect(
      attentionBlock().getByText(
        /VNPay chờ khách quét/,
      ),
    ).toHaveCount(0);

    await assertMoney({
      collected: 90000,
      refunded: 0,
      net: 90000,
      cash: 90000,
    });

    await capture('VNPAY_FAILED');

    observe('CASHIER-012', {
      pending_amount: 110000,
      failed_amount: 110000,
      collected_before: 90000,
      collected_after: 90000,
      mock_payment_state: 'FAILED',
    });

    finding(
      'LDK-DASH-CASHIER-VNPAY',
      'MOCK_ONLY',
      {
        actual_sandbox_payment_tested: false,
        actual_signed_return_tested: false,
      },
    );
  });

  // ==========================================================
  // 07. CASHIER-013: REPEATED SUCCESS SNAPSHOT
  // ==========================================================

  await checkpoint('CASHIER-013', async () => {
    setFrame({
      total: 200000,
      paid: 200000,
      collectedCash: 90000,
      collectedVnpay: 110000,
    });

    await load();

    const expected = {
      collected: 200000,
      refunded: 0,
      net: 200000,
      cash: 90000,
    };

    await assertDue(0, 0);
    await assertMoney(expected);

    await assertKpi(
      'VNPay đang chờ quét',
      '0 giao dịch',
    );

    for (let i = 0; i < 3; i++) {
      await refresh();

      await assertDue(0, 0);
      await assertMoney(expected);
    }

    await capture('SUCCESS_REPEATED_SNAPSHOT');

    observe('CASHIER-013', {
      repeated_refreshes: 3,
      collected_before: 200000,
      collected_after: 200000,
      billing_orders: 0,
      actual_callback_replay_tested: false,
    });

    finding(
      'LDK-DASH-CASHIER-REPLAY',
      'MOCK_ONLY',
      {
        repeated_snapshot_verified: true,
        actual_vnpay_callback_tested: false,
        actual_callback_replay_tested: false,
        actual_ledger_tested: false,
      },
    );
  });

  // ==========================================================
  // 08. CASHIER-014: REFUND AND RECONCILIATION
  // ==========================================================

  await checkpoint('CASHIER-014', async () => {
    setFrame({
      collectedCash: 90000,
      collectedVnpay: 110000,

      refundCash: 20000,
      refundVnpay: 10000,
    });

    await load();

    await assertMoney({
      collected: 200000,
      refunded: 30000,
      net: 170000,
      cash: 70000,
    });

    await expect(
      attentionBlock().getByText(
        `Hoàn tiền ${money(20000)}`,
        { exact: true },
      ),
    ).toHaveCount(1);

    await expect(
      attentionBlock().getByText(
        `Hoàn tiền ${money(10000)}`,
        { exact: true },
      ),
    ).toHaveCount(1);

    await expect(
      block('Đối soát hôm nay'),
    ).toContainText('Tiền mặt');

    await expect(
      block('Đối soát hôm nay'),
    ).toContainText('VNPay');

    await refresh();

    await assertMoney({
      collected: 200000,
      refunded: 30000,
      net: 170000,
      cash: 70000,
    });

    await capture('REFUND_RECONCILIATION');

    observe('CASHIER-014', {
      cash_collected: 90000,
      vnpay_collected: 110000,
      cash_refunded: 20000,
      vnpay_refunded: 10000,
      gross: 200000,
      refunded: 30000,
      net: 170000,
      cash_expected: 70000,
    });

    finding(
      'LDK-DASH-CASHIER-REFUND',
      'NEEDS_CONTRACT_REVIEW',
      {
        rfi: 'RFI-LDK-07',
        frontend_mock_reconciliation_verified: true,
        actual_refund_tested: false,
        actual_backend_period_tested: false,
      },
    );
  });

  // ==========================================================
  // 09. CASHIER-015: DISCOUNT AUTO-REFRESH
  // ==========================================================

  await checkpoint('CASHIER-015', async () => {
    const ledger = {
      collectedCash: 90000,
      collectedVnpay: 110000,

      refundCash: 20000,
      refundVnpay: 10000,
    };

    const expected = {
      collected: 200000,
      refunded: 30000,
      net: 170000,
      cash: 70000,
    };

    setFrame({
      ...ledger,
      total: 315000,
    });

    await load();

    await assertDue(315000);
    await assertMoney(expected);

    const documents = report.document_requests;

    setFrame({
      ...ledger,
      total: 283500,
      now: NOW + 31000,
    });

    await autoRefresh();

    await assertDue(283500);
    await assertMoney(expected);

    await capture('DISCOUNT_APPLIED');

    setFrame({
      ...ledger,
      total: 315000,
      now: NOW + 62000,
    });

    await autoRefresh();

    await assertDue(315000);
    await assertMoney(expected);

    check(
      report.document_requests === documents,
      'DISCOUNT_TRIGGERED_DOCUMENT_RELOAD',
    );

    await capture('DISCOUNT_REMOVED');

    observe('CASHIER-015', {
      original_total: 315000,
      discount_percent: 10,
      discounted_total: 283500,
      restored_total: 315000,
      collected_unchanged: true,
      net_unchanged: true,
      document_reload: false,
      refresh_mechanism: 'BROWSER_POLLING',
      actual_discount_tested: false,
    });

    finding(
      'LDK-DASH-CASHIER-DISCOUNT',
      'MOCK_ONLY',
      {
        polling_refresh_verified: true,
        actual_apply_remove_discount_tested: false,
        actual_payment_panel_tested: false,
        actual_ledger_tested: false,
        actual_realtime_tested: false,
      },
    );
  });

} catch (error) {
  report.failure_reason = String(error.message);

  report.errors.push({
    id: 'RUNNER',
    reason: report.failure_reason,
  });

} finally {

  // ==========================================================
  // 10. CLEANUP AND ACCEPTANCE
  // ==========================================================

  let cleanup = true;

  if (context) {
    try {
      await context.close();
    } catch {
      cleanup = false;
    }
  }

  if (browser) {
    try {
      await browser.close();
    } catch {
      cleanup = false;
    }
  }

  report.cleanup = cleanup;

  try {
    report.source_stable = sourceClean();
  } catch {
    report.source_stable = false;
  }

  report.passed = Object.values(
    report.results,
  ).filter(x => x === 'PASS').length;

  report.failed = Object.values(
    report.results,
  ).filter(x => x === 'FAIL').length;

  report.blocked = Object.values(
    report.results,
  ).filter(x => x === 'BLOCKED').length;

  const expectedShots = SHOTS.map(
    label => `${prefix}_${label}.png`,
  );

  report.screenshot_manifest_matched =
    report.screenshots.length === SHOTS.length &&
    new Set(report.screenshots).size === SHOTS.length &&
    expectedShots.every(
      name =>
        report.screenshots.includes(name) &&
        existsSync(resolve(DIR, name)) &&
        statSync(resolve(DIR, name)).size > 8,
    );

  report.coverage = 'PASSED_BRANCH_ONLY';

  report.accepted =
    report.passed === 5 &&
    report.failed === 0 &&
    report.blocked === 0 &&
    report.findings.length === 5 &&
    report.errors.length === 0 &&
    !report.failure_reason &&
    report.screenshot_manifest_matched &&
    report.external_requests_blocked === 0 &&
    report.unexpected_api_requests === 0 &&
    report.browser_write_attempts === 0 &&
    report.staging_mutations === 0 &&
    report.source_stable &&
    report.cleanup;

  if (!report.accepted) {
    report.coverage = 'NOT_ACCEPTED';
  }

  save();

  console.log('');
  console.log('===== LDK-05A CASHIER RESULT =====');
  console.log('Source SHA:', SHA);
  console.log('Environment:', report.environment);

  for (const id of IDS) {
    console.log(`${id}: ${report.results[id]}`);
  }

  console.log('Passed:', report.passed);
  console.log('Failed:', report.failed);
  console.log('Blocked:', report.blocked);
  console.log('Findings:', report.findings.length);

  console.log(
    'Screenshots:',
    `${report.screenshots.length}/${SHOTS.length}`,
  );

  console.log(
    'Screenshot manifest matched:',
    report.screenshot_manifest_matched,
  );

  console.log(
    'Dashboard requests:',
    report.dashboard_requests,
  );

  console.log(
    'Unexpected API requests:',
    report.unexpected_api_requests,
  );

  console.log(
    'External requests blocked:',
    report.external_requests_blocked,
  );

  console.log(
    'Browser write attempts:',
    report.browser_write_attempts,
  );

  console.log(
    'Staging mutations:',
    report.staging_mutations,
  );

  console.log('Actual payment tested: false');
  console.log('Actual callback replay tested: false');
  console.log('Actual refund tested: false');
  console.log('Actual discount tested: false');

  console.log('Source stable:', report.source_stable);
  console.log('Cleanup:', report.cleanup);
  console.log('Coverage:', report.coverage);
  console.log('Evidence:', output);
  console.log('Accepted:', report.accepted);

  if (report.errors.length) {
    console.log('');
    console.log('===== ERROR DETAILS =====');
    console.log(
      JSON.stringify(report.errors, null, 2),
    );
  }

  process.exitCode = report.accepted ? 0 : 1;
}
