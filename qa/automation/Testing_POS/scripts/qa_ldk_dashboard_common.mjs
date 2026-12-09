import { chromium, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';

import {
  existsSync,
  statSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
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

const ORIGIN = 'http://127.0.0.1:41796';

const NOW = Date.parse('2026-12-09T05:00:00Z');

const MIDNIGHT = Date.parse(
  '2026-12-09T17:00:00Z',
);

const stamp = new Date().toISOString().replace(/[:.]/g, '-');

const prefix =
  `LDK_DASH_COMMON_REGRESSION_${stamp}`;

const output = resolve(DIR, `${prefix}.json`);

mkdirSync(DIR, { recursive: true });

const IDS = [
  'COMMON-016',
  'COMMON-017',
  'COMMON-018',
];

const SHOTS = [
  'ROLE_WAITER',
  'ROLE_KITCHEN',
  'ROLE_CASHIER',
  'ROLE_SUPERVISOR',
  'FORBIDDEN_403',

  'LOADING',
  'INITIAL_ERROR',
  'EMPTY',
  'STALE_DATA',
  'RECONNECTED',

  'MIDNIGHT_BEFORE',
  'MIDNIGHT_AFTER',
  'VIEWPORT_375',
  'VIEWPORT_768',
  'VIEWPORT_1366',
];

const LABELS = {
  waiter: 'Phục vụ',
  kitchen: 'Bếp',
  cashier: 'Thu ngân',
};

const PERMISSIONS = {
  waiter: 'SERVE_FOOD',
  kitchen: 'VIEW_KDS',
  cashier: 'PROCESS_PAYMENT',
};

const MATRIX = {
  WAITER: ['waiter'],
  KITCHEN: ['kitchen'],
  CASHIER: ['cashier'],
  SUPERVISOR: [
    'waiter',
    'kitchen',
    'cashier',
  ],
};

const report = {
  suite: 'LDK-05B Dashboard Common',

  source_sha: SHA,
  environment: 'LOCAL_FRONTEND_MOCK_API',

  results: Object.fromEntries(
    IDS.map(id => [id, 'BLOCKED']),
  ),

  observations: [],
  findings: [],
  errors: [],
  screenshots: [],

  dashboard_requests: 0,
  dashboard_request_history: [],

  document_requests: 0,

  unexpected_api_requests: 0,
  external_requests_blocked: 0,
  browser_write_attempts: 0,

  mocked_websocket_connections: 0,
  mocked_websocket_reconnections: 0,

  staging_mutations: 0,

  actual_backend_rbac_tested: false,
  actual_cross_outlet_tested: false,
  actual_staging_websocket_tested: false,
  actual_backend_period_tested: false,

  os_clock_changes: 0,
  server_clock_changes: 0,

  source_stable: false,
  cleanup: false,
  accepted: false,
};

let browser;
let context;
let page;

let currentRole;
let currentStaff;
let currentToken;

let mode = 'ok';
let collected = 0;
let frameNow = NOW;

let sockets = [];
let releaseLoading = null;
let holdLoading = null;

let cleanupOK = true;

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

const bucket = () => ({
  orders: 0,
  amount: '0',
});

const tickets = () => ({
  tickets: 0,
  quantity: 0,
});

function observe(id, detail) {
  report.observations.push({
    id,
    ...detail,
  });

  save();
}

function finding(id, status, detail) {
  report.findings.push({
    id,
    status,
    ...detail,
  });

  save();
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

  await page.screenshot({
    path: resolve(DIR, name),
    animations: 'disabled',
    fullPage: true,
  });

  report.screenshots.push(name);

  save();
}

async function closeContext() {
  if (releaseLoading) {
    releaseLoading();
    releaseLoading = null;
  }

  if (context) {
    try {
      await context.close();
    } catch {
      cleanupOK = false;
    }
  }

  context = null;
  page = null;

  sockets = [];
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

      diagnostic: page
        ? await page.evaluate(() => {
            let auth = null;

            try {
              auth = JSON.parse(
                localStorage.getItem('pos_auth') || 'null',
              );
            } catch {}

            return {
              pathname: location.pathname,

              browser_now:
                new Date(Date.now()).toISOString(),

              auth_present: Boolean(auth),

              auth_expires_at:
                auth && Number.isFinite(auth.expiresAt)
                  ? new Date(auth.expiresAt).toISOString()
                  : null,

              auth_expired:
                auth && Number.isFinite(auth.expiresAt)
                  ? auth.expiresAt <= Date.now()
                  : null,

              headings: Array.from(
                document.querySelectorAll('h1'),
              ).map(node => node.textContent),

              viewport: {
                width: window.innerWidth,
                height: window.innerHeight,
              },

              online: navigator.onLine,
            };
          }).catch(() => ({
            diagnostic_unavailable: true,
          }))
        : null,
    });

  } finally {
    await closeContext();
  }

  console.log(`${id}: ${report.results[id]}`);

  save();
}

// ============================================================
// 03. DASHBOARD MOCK CONTRACT
// ============================================================

function snapshot(view) {
  const dayStart =
    Math.floor(
      (frameNow + 7 * 3600000) / 86400000,
    ) * 86400000 - 7 * 3600000;

  const body = {
    view,
    generated_at: iso(frameNow),
    day_start: iso(dayStart),
    waiter: null,
    kitchen: null,
    cashier: null,
  };

  if (view === 'waiter') {
    body.waiter = {
      tables_serving: 0,
      tables_seated: 0,
      ready_items: 0,
      billing_tables: 0,
      qr_pending_items: 0,
      cleaning_tables: 0,

      ready_list: [],
      ready_list_truncated: false,
      billing_list: [],
      qr_pending_list: [],
      cleaning_list: [],
    };
  }

  if (view === 'kitchen') {
    body.kitchen = {
      queued: tickets(),
      in_progress: tickets(),
      workload: tickets(),
      late_in_progress: tickets(),
      start_now: tickets(),
      done_today: tickets(),
      late_done_today: tickets(),

      late_after_minutes: 12,

      by_station: [],
      start_now_list: [],
      late_list: [],
      top_queued_dishes: [],
    };
  }

  if (view === 'cashier') {
    body.cashier = {
      unpaid: bucket(),
      partially_paid: bucket(),
      pending: bucket(),

      outstanding_total: '0',

      collected_today: String(collected),
      refunded_today: '0',
      net_collected_today: String(collected),
      cash_expected: String(collected),

      serving: {
        tables: 0,
        estimated_total: '0',
      },

      billing_waiting: bucket(),
      billing_queue: [],

      vnpay_pending: [],
      failed_recent: [],
      refunds_today: [],

      collected_by_method: collected > 0 ? [{
        method: 'CASH',
        amount: String(collected),
        count: 1,
      }] : [],
    };
  }

  return body;
}

function kpi(label) {
  return page.locator('.nova-stat-card').filter({
    has: page.getByText(label, {
      exact: true,
    }),
  });
}

async function assertCollected(value) {
  await expect(
    kpi('Đã thu hôm nay').locator('strong'),
  ).toHaveText(money(value));
}

async function assertView(view) {
  await expect(
    page.getByRole('heading', {
      name: LABELS[view],
      exact: true,
    }),
  ).toBeVisible();

  await expect(
    page.getByRole('region', {
      name: `Tổng quan ${LABELS[view]}`,
    }),
  ).toBeVisible();

  const expectedLabel = {
    waiter: 'Bàn có khách',
    kitchen: 'Đang chờ',
    cashier: 'Đã thu hôm nay',
  }[view];

  await expect(
    kpi(expectedLabel),
  ).toBeVisible();

  if (view !== 'cashier') {
    await expect(
      kpi('Đã thu hôm nay'),
    ).toHaveCount(0);

    await expect(
      kpi('Tiền mặt trong két (dự kiến)'),
    ).toHaveCount(0);
  }
}

async function load() {
  await page.goto(`${ORIGIN}/dashboard`);
}

async function refresh() {
  const before = report.dashboard_requests;

  const button = page.getByRole('button', {
    name: 'Làm mới tổng quan',
    exact: true,
  });

  await button.click();

  await expect.poll(
    () => report.dashboard_requests,
  ).toBeGreaterThan(before);

  await expect(button).toBeEnabled();
}

async function switchView(view) {
  await page.getByRole('tab', {
    name: LABELS[view],
    exact: true,
  }).click();

  await assertView(view);

  await expect(
    page.getByRole('tab', {
      name: LABELS[view],
      exact: true,
    }),
  ).toHaveAttribute('aria-selected', 'true');
}

// ============================================================
// 04. ISOLATED BROWSER CONTEXT
// ============================================================

async function session(role, options = {}) {
  await closeContext();

  currentRole = role;
  mode = options.mode || 'ok';

  collected = options.collected || 0;
  frameNow = options.now || NOW;

  const allowed = MATRIX[role];

  currentToken = `QA-LOCAL-${role}-${randomUUID()}`;

  currentStaff = {
    id: randomUUID(),
    username: `qa-local-${role.toLowerCase()}`,
    full_name: `QA Local ${role}`,
    role,
    outlet_id: randomUUID(),
    is_active: true,

    permissions: allowed.map(
      view => PERMISSIONS[view],
    ),
  };

  const staff = currentStaff;
  const token = currentToken;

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
    const url = new URL(ws.url());
    const expected = new URL(ORIGIN);

    if (
      url.protocol !== 'ws:' ||
      url.host !== expected.host ||
      url.pathname !== '/api/v1/ws'
    ) {
      report.external_requests_blocked++;
      ws.close();
      return;
    }

    // No connectToServer() call:
    // Playwright acts as the mock WebSocket server.

    report.mocked_websocket_connections++;

    sockets.push(ws);

    ws.onMessage(message => {
      if (message === 'ping') {
        ws.send(JSON.stringify({
          type: 'pong',
        }));
      }
    });
  });

  await context.addInitScript(
    ({ origin, token, staff, mockExpiresAt }) => {
      if (location.origin !== origin) return;

      localStorage.setItem(
        'pos_auth',
        JSON.stringify({
          accessToken: token,
          expiresAt: mockExpiresAt,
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

      localStorage.setItem(
        'nova-ready-sound',
        'off',
      );
    },
    {
      origin: ORIGIN,
      mockExpiresAt: Math.max(Date.now(), frameNow, MIDNIGHT) + 86400000,
      token,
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
        path === '/api/v1/tables' ||
        path === '/api/v1/areas'
      ) {
        return json([]);
      }

      if (path === '/api/v1/dashboard') {
        const view = url.searchParams.get('view');

        report.dashboard_requests++;

        if (mode === 'hold' && holdLoading) {
          await holdLoading;
        }

        const status =
          !allowed.includes(view) || mode === '403'
            ? 403
            : mode === '500'
              ? 500
              : 200;

        report.dashboard_request_history.push({
          role,
          view,
          status,
        });

        if (status !== 200) {
          return json({
            detail: 'QA MOCK ERROR',
          }, status);
        }

        return json(snapshot(view));
      }

      report.unexpected_api_requests++;

      return json({
        detail: 'Unexpected local API',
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

  await page.clock.setFixedTime(
    new Date(frameNow),
  );
}

// ============================================================
// 05. EXECUTION
// ============================================================

try {
  check(
    sourceClean(),
    'BLOCKED_SOURCE_SHA_OR_DIRTY',
  );

  check(
    existsSync(resolve(DIST, 'index.html')),
    'BLOCKED_FRONTEND_BUILD_MISSING',
  );

  browser = await chromium.launch({
    headless: false,
  });

  // ----------------------------------------------------------
  // COMMON-016: Permission-aware dashboard UI
  // ----------------------------------------------------------

  await checkpoint('COMMON-016', async () => {
    for (const role of Object.keys(MATRIX)) {
      const allowed = MATRIX[role];

      const start =
        report.dashboard_request_history.length;

      await session(role, {
        collected: 90000,
      });

      await load();

      await assertView(allowed[0]);

      if (allowed.length === 1) {
        await expect(
          page.getByRole('tablist', {
            name: 'Chọn view',
          }),
        ).toHaveCount(0);

        if (role === 'CASHIER') {
          await assertCollected(90000);
        }

      } else {
        const tabs = page.getByRole('tablist', {
          name: 'Chọn view',
        });

        await expect(
          tabs.getByRole('tab'),
        ).toHaveCount(3);

        for (const view of allowed) {
          await switchView(view);
        }

        await assertCollected(90000);

        // Switching back must not leak cashier KPIs.
        await switchView('waiter');
        await switchView('kitchen');
      }

      const calls =
        report.dashboard_request_history.slice(start);

      check(
        calls.length > 0 &&
        calls.every(call =>
          allowed.includes(call.view) &&
          call.status === 200,
        ),
        `UNEXPECTED_VIEW_REQUEST_${role}`,
      );

      await capture(`ROLE_${role}`);

      observe('COMMON-016', {
        role,
        allowed_views: allowed,
        requested_views: [
          ...new Set(calls.map(call => call.view)),
        ],
        frontend_permission_check: 'PASS',
      });
    }

    // Verify frontend behavior when server denies a
    // view that cached permissions still allow.

    await session('CASHIER', {
      collected: 90000,
      mode: '403',
    });

    await load();

    await expect(
      page.getByText('Chưa được cấp quyền', {
        exact: true,
      }),
    ).toBeVisible();

    await expect(
      page.locator('.nova-dash-kpis'),
    ).toHaveCount(0);

    check(
      report.dashboard_request_history.some(
        call =>
          call.role === 'CASHIER' &&
          call.view === 'cashier' &&
          call.status === 403,
      ),
      'MOCK_403_NOT_OBSERVED',
    );

    await capture('FORBIDDEN_403');

    finding(
      'LDK-DASH-COMMON-RBAC',
      'NEEDS_CONTRACT_REVIEW',
      {
        rfi: 'RFI-LDK-04',
        default_permission_matrix_tested: true,
        mock_403_ui_tested: true,
        actual_backend_rbac_tested: false,
        actual_cross_outlet_tested: false,
      },
    );
  });

  // ----------------------------------------------------------
  // COMMON-017: Loading / error / empty / stale / reconnect
  // ----------------------------------------------------------

  await checkpoint('COMMON-017', async () => {
    await session('CASHIER', {
      mode: 'hold',
    });

    holdLoading = new Promise(resolve => {
      releaseLoading = resolve;
    });

    await load();

    await expect(
      page.getByText('Đang tải tổng quan', {
        exact: true,
      }),
    ).toBeVisible();

    await expect(
      page.locator('.nova-dash-kpis'),
    ).toHaveCount(0);

    await capture('LOADING');

    mode = '500';

    releaseLoading();
    releaseLoading = null;

    await expect(
      page.getByText('Không thể tải tổng quan', {
        exact: true,
      }),
    ).toBeVisible({
      timeout: 15000,
    });

    await expect(
      page.locator('.nova-dash-kpis'),
    ).toHaveCount(0);

    await capture('INITIAL_ERROR');

    mode = 'ok';
    collected = 0;

    await refresh();

    await assertView('cashier');

    await expect(
      page.getByText('Chưa có hoạt động', {
        exact: true,
      }),
    ).toBeVisible();

    await assertCollected(0);

    await capture('EMPTY');

    collected = 90000;

    await refresh();

    await assertCollected(90000);

    mode = '500';

    await refresh();

    await expect(
      page.getByText('Dữ liệu có thể đã cũ', {
        exact: true,
      }),
    ).toBeVisible();

    // Error must not replace previous data with zero.
    await assertCollected(90000);

    await capture('STALE_DATA');

    // Mock WebSocket reconnect.
    // The CASHIER context has no ReadyNotifier socket.

    await expect.poll(
      () => sockets.length,
    ).toBeGreaterThan(0);

    mode = 'ok';

    // Recover a valid snapshot before disconnecting.

    await refresh();

    await expect(
      page.getByText('Dữ liệu có thể đã cũ', {
        exact: true,
      }),
    ).toHaveCount(0);

    await assertCollected(90000);

    const socketCount = sockets.length;
    const before = report.dashboard_requests;
    const documents = report.document_requests;

    collected = 120000;

    const reconnectStarted = Date.now();

    sockets.at(-1).close({
      code: 1001,
      reason: 'QA mock disconnect',
    });

    await expect.poll(
      () => sockets.length,
      { timeout: 15000 },
    ).toBeGreaterThan(socketCount);

    await expect.poll(
      () => report.dashboard_requests,
      { timeout: 15000 },
    ).toBeGreaterThan(before);

    await assertCollected(120000);

    check(
      Date.now() - reconnectStarted < 30000,
      'RECONNECT_EXCEEDED_POLLING_WINDOW',
    );

    check(
      report.document_requests === documents,
      'UNEXPECTED_DOCUMENT_RELOAD',
    );

    report.mocked_websocket_reconnections++;

    // Repeated events must not increment money totals.

    const ws = sockets.at(-1);

    const event = JSON.stringify({
      type: 'ORDER_UPDATED',
      channel: 'tables',
      data: {},
      at: iso(frameNow),
    });

    const beforeEvents =
      report.dashboard_requests;

    ws.send(event);
    ws.send(event);
    ws.send(event);

    await expect.poll(
      () => report.dashboard_requests,
    ).toBeGreaterThan(beforeEvents);

    await assertCollected(120000);

    await capture('RECONNECTED');

    observe('COMMON-017', {
      loading_verified: true,
      initial_500_verified: true,
      empty_verified: true,
      stale_value_preserved: 90000,
      reconnected_value: 120000,
      repeated_events: 3,
      document_reload: false,
      transport: 'MOCK_WEBSOCKET',
    });

    finding(
      'LDK-DASH-COMMON-RECOVERY',
      'MOCK_ONLY',
      {
        mocked_websocket_reconnect_verified: true,
        actual_network_offline_tested: false,
        actual_staging_websocket_tested: false,
        actual_backend_event_tested: false,
      },
    );
  });

  // ----------------------------------------------------------
  // COMMON-018: Midnight / responsive / report period
  // ----------------------------------------------------------

  await checkpoint('COMMON-018', async () => {
    await session('CASHIER', {
      collected: 90000,
      now: MIDNIGHT - 60000,
    });

    await load();

    await assertView('cashier');
    await assertCollected(90000);

    await expect(
      page.getByText(
        'Hôm nay tính từ 00:00 giờ Việt Nam',
        { exact: true },
      ),
    ).toBeVisible();

    const previousDayStart =
      snapshot('cashier').day_start;

    await capture('MIDNIGHT_BEFORE');

    frameNow = MIDNIGHT + 60000;

    await page.clock.setFixedTime(
      new Date(frameNow),
    );

    collected = 0;

    await refresh();
    await assertCollected(0);

    const nextDayStart =
      snapshot('cashier').day_start;

    check(
      Date.parse(nextDayStart) -
      Date.parse(previousDayStart) === 86400000,
      'INVALID_MOCK_DAY_BOUNDARY',
    );

    await capture('MIDNIGHT_AFTER');

    collected = 120000;

    await refresh();
    await assertCollected(120000);

    const viewportResults = [];

    for (const width of [375, 768, 1366]) {
      await page.setViewportSize({
        width,
        height: 900,
      });

      await assertView('cashier');
      await assertCollected(120000);

      await expect(
        page.getByRole('button', {
          name: 'Làm mới tổng quan',
          exact: true,
        }),
      ).toBeVisible();

      await expect(
        kpi('Chờ thanh toán'),
      ).toBeVisible();

      await expect(
        kpi('Tiền mặt trong két (dự kiến)'),
      ).toBeVisible();

      const dimensions = await page.evaluate(() => ({
        viewport: window.innerWidth,
        document_width:
          document.documentElement.scrollWidth,
      }));

      viewportResults.push({
        width,
        ...dimensions,
        horizontal_overflow:
          dimensions.document_width >
          dimensions.viewport + 2,
      });

      await capture(`VIEWPORT_${width}`);
    }

    const overflow = viewportResults.filter(
      result => result.horizontal_overflow,
    );

    observe('COMMON-018', {
      timezone: 'Asia/Ho_Chi_Minh',
      previous_day_start: previousDayStart,
      next_day_start: nextDayStart,
      collected_before_midnight: 90000,
      collected_after_midnight: 0,
      viewport_results: viewportResults,
      browser_clock_only: true,
    });

    finding(
      'LDK-DASH-COMMON-PERIOD',
      'NEEDS_CONTRACT_REVIEW',
      {
        rfi: 'RFI-LDK-07',
        actual_backend_period_tested: false,
        actual_shift_filter_tested: false,
        cashier_viewports_tested: [375, 768, 1366],
        waiter_kitchen_responsive_tested: false,
        mock_midnight_snapshot_tested: true,
      },
    );

    check(
      overflow.length === 0,
      `RESPONSIVE_OVERFLOW: ${JSON.stringify(overflow)}`,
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
  // 06. CLEANUP AND ACCEPTANCE
  // ==========================================================

  await closeContext();

  if (browser) {
    try {
      await browser.close();
    } catch {
      cleanupOK = false;
    }
  }

  report.cleanup = cleanupOK;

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

  const pngHeader = '89504e470d0a1a0a';

  report.screenshot_manifest_matched =
    report.screenshots.length === SHOTS.length &&
    new Set(report.screenshots).size === SHOTS.length &&
    SHOTS.every(label => {
      const name = `${prefix}_${label}.png`;
      const file = resolve(DIR, name);

      return report.screenshots.includes(name) &&
        existsSync(file) &&
        statSync(file).size > 8 &&
        readFileSync(file)
          .subarray(0, 8)
          .toString('hex') === pngHeader;
    });

  report.accepted =
    report.passed === 3 &&
    report.failed === 0 &&
    report.blocked === 0 &&
    report.errors.length === 0 &&
    report.findings.length === 3 &&
    !report.failure_reason &&
    report.mocked_websocket_reconnections >= 1 &&
    report.screenshot_manifest_matched &&
    report.external_requests_blocked === 0 &&
    report.unexpected_api_requests === 0 &&
    report.browser_write_attempts === 0 &&
    report.staging_mutations === 0 &&
    report.source_stable &&
    report.cleanup;

  report.coverage = report.accepted
    ? 'PASSED_BRANCH_ONLY'
    : 'NOT_ACCEPTED';

  save();

  console.log('');
  console.log('===== LDK-05B COMMON RESULT =====');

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
    'Mock WebSocket connections:',
    report.mocked_websocket_connections,
  );

  console.log(
    'Mock WebSocket reconnects:',
    report.mocked_websocket_reconnections,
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

  console.log('Staging mutations:', report.staging_mutations);

  console.log('Actual backend RBAC tested: false');
  console.log('Actual cross-outlet tested: false');
  console.log('Actual staging WebSocket tested: false');
  console.log('Actual backend period tested: false');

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
