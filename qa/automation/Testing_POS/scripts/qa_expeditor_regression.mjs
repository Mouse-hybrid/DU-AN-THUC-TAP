import { chromium, expect } from '@playwright/test';
import { createServer } from 'node:http';
import {
  readFileSync,
  writeFileSync,
  existsSync,
  statSync,
  mkdirSync,
} from 'node:fs';
import { resolve, extname, sep } from 'node:path';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';

const SHA = '55ee116d203d9738048d9078721115c3ddf353c7';
const FRONTEND = 'D:/POS_FRONTEND_QA_55ee116d/frontend';
const DIST = resolve(FRONTEND, 'dist');
const EVIDENCE = 'D:/POS_SYSTEM_QA/evidence/AFG_POS';

const stamp = new Date().toISOString().replace(/[:.]/g, '-');

mkdirSync(EVIDENCE, { recursive: true });

const output = resolve(
  EVIDENCE,
  `EXPEDITOR_REGRESSION_${stamp}.json`,
);

const cases = Array.from(
  { length: 8 },
  (_, i) => `EXPO-${String(i + 1).padStart(3, '0')}`,
);

const TOKEN = 'QA-LOCAL-EXPO-TOKEN';
const API = '/api/v1/kitchen/expeditor';

const staff = {
  id: randomUUID(),
  username: 'qa-kitchen-local',
  full_name: 'QA Local Kitchen',
  role: 'KITCHEN',
  outlet_id: randomUUID(),
  is_active: true,
  permissions: ['VIEW_KDS', 'KITCHEN_ACTION'],
};

const report = {
  suite: 'Expeditor Frontend Regression',
  source_sha: SHA,
  environment: 'LOCALHOST_MOCK_API',
  service_worker: 'blocked',
  staging_business_mutations: 0,
  unexpected_writes: 0,
  external_requests_blocked: 0,
  websocket_upgrade_attempts: 0,
  expo_get_requests: 0,
  source_stable: false,
  cleanup_complete: false,
  results: Object.fromEntries(
    cases.map(id => [id, { status: 'PENDING' }]),
  ),
};

let server;
let browser;
let context;
let page;
let origin;

let rows = [];
let apiError = false;
let currentCase = null;
let failed = false;

const sockets = new Set();

function log(message) {
  console.log(`[EXPO-QA] ${message}`);
}

function save() {
  writeFileSync(
    output,
    JSON.stringify(report, null, 2),
    'utf8',
  );
}

function check(condition, message) {
  if (!condition) throw new Error(message);
}

function sourceSHA() {
  return execFileSync(
    'git',
    ['-C', FRONTEND, 'rev-parse', 'HEAD'],
    { encoding: 'utf8' },
  ).trim();
}

function sourceClean() {
  return execFileSync(
    'git',
    [
      '-C',
      FRONTEND,
      'status',
      '--porcelain',
      '--untracked-files=no',
    ],
    { encoding: 'utf8' },
  ).trim() === '';
}

function item(name, status, priority, quantity = 1, note = null) {
  return {
    order_id: randomUUID(),
    order_item_id: randomUUID(),
    menu_item_name: name,
    status,
    priority,
    quantity,
    note,
  };
}

function group(code, state, priority, items) {
  return {
    table_session_id: randomUUID(),
    table_code: code,
    state,
    top_priority: priority,
    total: items.length,
    ready_count: items.filter(
      row => row.status === 'READY',
    ).length,
    oldest_queued_at: new Date().toISOString(),
    items,
  };
}

// Synthetic API fixtures.
// Response ordering represents the backend contract.
// This runner verifies rendering, not backend sorting.

const partial = group(
  'QA-EXPO-RUSH',
  'PARTIAL_READY',
  'RUSH',
  [
    item('QA Pho', 'READY', 'RUSH', 3, 'QA note'),
    item('QA Goi', 'PREPARING', 'NORMAL', 1),
  ],
);

const ready = group(
  'QA-EXPO-VIP',
  'ALL_READY',
  'VIP',
  [
    item('QA Com', 'READY', 'VIP', 2),
    item('QA Nuoc', 'READY', 'NORMAL', 1),
  ],
);

const allergy = group(
  'QA-EXPO-ALLERGY',
  'IN_PROGRESS',
  'ALLERGY',
  [
    item('QA Sup', 'PREPARING', 'ALLERGY'),
  ],
);

const progress = group(
  'QA-EXPO-NORMAL',
  'IN_PROGRESS',
  'NORMAL',
  [
    item('QA Mi', 'SENT', 'NORMAL'),
    item('QA Banh', 'PREPARING', 'NORMAL'),
  ],
);

const allGroups = [
  partial,
  ready,
  allergy,
  progress,
];

function json(res, body, status = 200) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });

  res.end(JSON.stringify(body));
}

const mime = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.webmanifest': 'application/manifest+json',
};

// ============================================================
// LOCAL SERVER - READ ONLY
// ============================================================

function serve(req, res) {
  const url = new URL(req.url, 'http://127.0.0.1');
  const path = url.pathname;

  if (!['GET', 'HEAD'].includes(req.method)) {
    report.unexpected_writes++;

    return json(res, {
      detail: 'Unexpected mutation blocked',
    }, 405);
  }

  if (path === '/api/v1/auth/me') {
    return json(res, staff);
  }

  if (path === API) {
    report.expo_get_requests++;

    if (apiError) {
      return json(res, {
        detail: 'QA controlled API error',
      }, 422);
    }

    return json(res, rows);
  }

  if (path === '/api/v1/kitchen/queue' ||
      path === '/api/v1/kitchen/stations') {
    return json(res, []);
  }

  if (path.startsWith('/api/')) {
    return json(res, {
      detail: 'MOCK_ROUTE_NOT_IMPLEMENTED',
    }, 404);
  }

  let file = resolve(
    DIST,
    '.' + decodeURIComponent(path),
  );

  if (file !== DIST &&
      !file.startsWith(DIST + sep)) {
    res.writeHead(403);
    return res.end();
  }

  if (!existsSync(file) ||
      !statSync(file).isFile()) {

    if (extname(path)) {
      res.writeHead(404);
      return res.end();
    }

    file = resolve(DIST, 'index.html');
  }

  res.writeHead(200, {
    'Content-Type':
      mime[extname(file)] ||
      'application/octet-stream',
    'Cache-Control': 'no-store',
  });

  res.end(readFileSync(file));
}

// ============================================================
// BROWSER HELPERS
// ============================================================

function cards() {
  return page.getByTestId('expo-table');
}

function card(code) {
  return cards().filter({
    has: page.getByText(`Bàn ${code}`, {
      exact: true,
    }),
  });
}

function refresh() {
  return page.getByRole('button', {
    name: 'Làm mới màn điều phối',
    exact: true,
  });
}

async function openExpo() {
  await page.goto(`${origin}/kitchen/expeditor`);

  await expect(
    page.getByRole('heading', {
      name: 'Điều phối món theo bàn',
      exact: true,
    }),
  ).toBeVisible({ timeout: 15000 });
}

async function manualRefresh() {
  await expect(refresh()).toBeEnabled();

  const response = page.waitForResponse(
    res =>
      new URL(res.url()).origin === origin &&
      new URL(res.url()).pathname === API &&
      res.request().method() === 'GET',
    { timeout: 10000 },
  );

  await refresh().click();

  return response;
}

async function capture(label) {
  const file = resolve(
    EVIDENCE,
    `EXPEDITOR_${label}_${stamp}.png`,
  );

  await page.locator('main').screenshot({
    path: file,
  });

  return file.split(/[\\/]/).pop();
}

async function checkpoint(id, description, fn) {
  currentCase = id;

  const start = Date.now();

  try {
    const details = await fn();

    report.results[id] = {
      status: 'PASS',
      description,
      elapsed_ms: Date.now() - start,
      details: details ?? {},
    };

    log(`${id} : PASS`);

  } catch (error) {
    failed = true;

    report.results[id] = {
      status: 'FAIL',
      description,
      reason: error.message,
    };

    log(`${id} : FAIL`);

    throw error;

  } finally {
    save();
  }
}

// ============================================================
// EXECUTION
// ============================================================

try {
  check(
    sourceSHA() === SHA,
    'BLOCKED_SOURCE_SHA_MISMATCH',
  );

  check(
    sourceClean(),
    'BLOCKED_SOURCE_MODIFIED',
  );

  check(
    existsSync(resolve(DIST, 'index.html')),
    'BLOCKED_BUILD_ARTIFACT_MISSING',
  );

  server = createServer((req, res) => {
    try {
      serve(req, res);

    } catch {
      report.mock_server_error = true;

      if (!res.headersSent) {
        json(res, {
          detail: 'Mock server failure',
        }, 500);
      } else {
        res.destroy();
      }
    }
  });

  server.on('connection', socket => {
    sockets.add(socket);

    socket.on('close', () => {
      sockets.delete(socket);
    });
  });

  // WebSocket is intentionally unavailable.
  // This tests REST polling fallback.

  server.on('upgrade', (req, socket) => {
    report.websocket_upgrade_attempts++;
    socket.destroy();
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);

    server.listen(0, '127.0.0.1', resolve);
  });

  origin =
    `http://127.0.0.1:${server.address().port}`;

  log(`Local mock: ${origin}`);

  browser = await chromium.launch({
    headless: true,
  });

  context = await browser.newContext({
    serviceWorkers: 'block',
    viewport: {
      width: 1440,
      height: 1000,
    },
  });

  // Block external HTTP traffic and all mutations.

  await context.route('**/*', async route => {
    const req = route.request();
    const url = new URL(req.url());

    if (url.origin !== origin) {
      report.external_requests_blocked++;

      return route.abort('blockedbyclient');
    }

    if (!['GET', 'HEAD'].includes(req.method())) {
      report.unexpected_writes++;

      return route.abort('blockedbyclient');
    }

    return route.continue();
  });

  // Ensure WebSocket traffic stays on localhost.

  await context.routeWebSocket('**/*', ws => {
    const url = new URL(ws.url());

    const expected = new URL(origin);

    if (
      url.protocol !== 'ws:' ||
      url.host !== expected.host
    ) {
      report.external_requests_blocked++;
      ws.close();
      return;
    }

    ws.connectToServer();
  });

  page = await context.newPage();

  page.setDefaultTimeout(10000);

  await page.goto(`${origin}/login`);

  await page.evaluate(
    ({ staff, token }) => {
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
    { staff, token: TOKEN },
  );

  // ----------------------------------------------------------
  // EXPO-001: Empty state
  // ----------------------------------------------------------

  await checkpoint(
    'EXPO-001',
    'Empty state',
    async () => {
      rows = [];

      await openExpo();

      await expect(
        page.getByRole('heading', {
          name: 'Không có món đang làm',
          exact: true,
        }),
      ).toBeVisible();

      await expect(cards()).toHaveCount(0);

      return {
        table_cards: 0,
        empty_state: true,
      };
    },
  );

  // ----------------------------------------------------------
  // EXPO-002: IN_PROGRESS
  // ----------------------------------------------------------

  await checkpoint(
    'EXPO-002',
    'IN_PROGRESS rendering',
    async () => {
      rows = allGroups;

      const response = await manualRefresh();

      check(
        response.status() === 200,
        'Refresh HTTP mismatch',
      );

      await expect(cards()).toHaveCount(4);

      const target = card('QA-EXPO-NORMAL');

      await expect(
        target.getByTestId('expo-state'),
      ).toHaveText('Đang làm');

      await expect(target)
        .toContainText('0/2 món xong');

      return {
        state: 'IN_PROGRESS',
        ready_count: 0,
        total: 2,
      };
    },
  );

  // ----------------------------------------------------------
  // EXPO-003: PARTIAL_READY
  // ----------------------------------------------------------

  await checkpoint(
    'EXPO-003',
    'PARTIAL_READY rendering',
    async () => {
      const target = card('QA-EXPO-RUSH');

      await expect(
        target.getByTestId('expo-state'),
      ).toHaveText('Có món đã xong');

      await expect(target)
        .toContainText('1/2 món xong');

      return {
        state: 'PARTIAL_READY',
        ready_count: 1,
        total: 2,
      };
    },
  );

  // ----------------------------------------------------------
  // EXPO-004: ALL_READY
  // ----------------------------------------------------------

  await checkpoint(
    'EXPO-004',
    'ALL_READY rendering',
    async () => {
      const target = card('QA-EXPO-VIP');

      await expect(
        target.getByTestId('expo-state'),
      ).toHaveText('Đủ món, mang ra được');

      await expect(target)
        .toContainText('2/2 món xong');

      return {
        state: 'ALL_READY',
        ready_count: 2,
        total: 2,
      };
    },
  );

  // ----------------------------------------------------------
  // EXPO-005: Priority, count, quantity and note
  // ----------------------------------------------------------

  await checkpoint(
    'EXPO-005',
    'Priority and item rendering',
    async () => {
      const expectedOrder = [
        'QA-EXPO-RUSH',
        'QA-EXPO-VIP',
        'QA-EXPO-ALLERGY',
        'QA-EXPO-NORMAL',
      ];

      await expect(cards()).toHaveCount(4);

      for (let i = 0; i < expectedOrder.length; i++) {
        await expect(
          cards().nth(i).getByText(
            `Bàn ${expectedOrder[i]}`,
            { exact: true },
          ),
        ).toBeVisible();
      }

      await expect(
        card('QA-EXPO-RUSH')
          .locator('.nova-kds-priority'),
      ).toHaveText('Gấp');

      await expect(
        card('QA-EXPO-VIP')
          .locator('.nova-kds-priority'),
      ).toHaveText('VIP');

      await expect(
        card('QA-EXPO-ALLERGY')
          .locator('.nova-kds-priority'),
      ).toHaveText('Dị ứng');

      await expect(
        card('QA-EXPO-NORMAL')
          .locator('.nova-kds-priority'),
      ).toHaveCount(0);

      const target = card('QA-EXPO-RUSH');

      await expect(target)
        .toContainText('3 × QA Pho');

      await expect(target)
        .toContainText('QA note');

      // ready_count counts item rows,
      // not the quantity of individual servings.

      await expect(target)
        .toContainText('1/2 món xong');

      return {
        response_order_preserved: true,
        priority_badges: true,
        quantity_rendered: true,
        note_rendered: true,
        screenshot: await capture('STATES_PRIORITY'),
      };
    },
  );

  // ----------------------------------------------------------
  // EXPO-006: Error and stale data
  // ----------------------------------------------------------

  await checkpoint(
    'EXPO-006',
    'Initial error and stale data retention',
    async () => {
      apiError = true;

      const response = await manualRefresh();

      check(
        response.status() === 422,
        'Controlled error HTTP mismatch',
      );

      await expect(
        page.getByText('Dữ liệu có thể đã cũ', {
          exact: true,
        }),
      ).toBeVisible();

      await expect(cards()).toHaveCount(4);

      const staleScreenshot =
        await capture('STALE_DATA');

      // Reload only the synthetic local page
      // to test a first-load failure.

      await openExpo();

      await expect(
        page.getByRole('heading', {
          name: 'Không thể tải điều phối',
          exact: true,
        }),
      ).toBeVisible();

      await expect(cards()).toHaveCount(0);

      return {
        stale_notice: true,
        retained_cards: 4,
        initial_error_state: true,
        screenshot: staleScreenshot,
      };
    },
  );

  // ----------------------------------------------------------
  // EXPO-007: Recover via manual refresh
  // ----------------------------------------------------------

  await checkpoint(
    'EXPO-007',
    'Manual refresh recovery',
    async () => {
      apiError = false;
      rows = [ready];

      const response = await manualRefresh();

      check(
        response.status() === 200,
        'Recovery HTTP mismatch',
      );

      await expect(cards()).toHaveCount(1);

      await expect(
        card('QA-EXPO-VIP')
          .getByTestId('expo-state'),
      ).toHaveText('Đủ món, mang ra được');

      await expect(
        page.getByText('Dữ liệu có thể đã cũ', {
          exact: true,
        }),
      ).toHaveCount(0);

      await expect(
        page.getByRole('heading', {
          name: 'Không thể tải điều phối',
        }),
      ).toHaveCount(0);

      return {
        recovery_http: 200,
        table_cards: 1,
        error_cleared: true,
      };
    },
  );

  // ----------------------------------------------------------
  // EXPO-008: REST polling fallback
  // ----------------------------------------------------------

  await checkpoint(
    'EXPO-008',
    'Polling while WebSocket is unavailable',
    async () => {
      check(
        report.websocket_upgrade_attempts > 0,
        'WebSocket failure not established',
      );

      check(
        await page.evaluate(
          () => navigator.onLine &&
            document.visibilityState === 'visible',
        ),
        'Browser must be online and visible',
      );

      const before = report.expo_get_requests;
      const start = Date.now();

      // Change synthetic backend response only.
      // Do not click refresh or reload.

      rows = [progress, allergy];

      await expect(cards()).toHaveCount(2, {
        timeout: 12000,
      });

      await expect(
        card('QA-EXPO-NORMAL'),
      ).toBeVisible();

      await expect(
        card('QA-EXPO-ALLERGY'),
      ).toBeVisible();

      check(
        report.expo_get_requests > before,
        'No automatic REST polling observed',
      );

      return {
        polling_observed: true,
        elapsed_ms: Date.now() - start,
        automatic_get_requests:
          report.expo_get_requests - before,
        manual_refresh: false,
        websocket_available: false,
        screenshot: await capture('POLLING_FALLBACK'),
      };
    },
  );

} catch (error) {
  report.execution_error = error.message;

  log(`Execution stopped: ${error.message}`);

} finally {
  for (const id of cases) {
    if (report.results[id].status === 'PENDING') {
      report.results[id] = {
        status: 'BLOCKED',
        reason: failed
          ? `Prerequisite failed: ${currentCase}`
          : 'Runner setup incomplete',
      };
    }
  }

  try {
    await context?.close();
    await browser?.close();

    for (const socket of sockets) {
      socket.destroy();
    }

    if (server?.listening) {
      await new Promise(
        resolve => server.close(resolve),
      );
    }

    report.cleanup_complete = true;

  } catch {
    report.cleanup_complete = false;
  }

  try {
    report.source_stable =
      sourceSHA() === SHA && sourceClean();

  } catch {
    report.source_stable = false;
  }

  const values = Object.values(report.results);

  report.summary = {
    passed: values.filter(
      row => row.status === 'PASS',
    ).length,

    failed: values.filter(
      row => row.status === 'FAIL',
    ).length,

    blocked: values.filter(
      row => row.status === 'BLOCKED',
    ).length,
  };

  report.accepted =
    report.summary.passed === cases.length &&
    report.unexpected_writes === 0 &&
    report.external_requests_blocked === 0 &&
    !report.mock_server_error &&
    report.source_stable &&
    report.cleanup_complete;

  save();

  console.log('');
  console.log('===== EXPEDITOR REGRESSION RESULT =====');

  for (const id of cases) {
    console.log(
      `${id} : ${report.results[id].status}`,
    );
  }

  console.log('PASS:', report.summary.passed + '/8');
  console.log('FAIL:', report.summary.failed);
  console.log('BLOCKED:', report.summary.blocked);

  console.log(
    'WebSocket connection attempts:',
    report.websocket_upgrade_attempts,
  );

  console.log(
    'Expeditor GET requests:',
    report.expo_get_requests,
  );

  console.log(
    'Unexpected writes:',
    report.unexpected_writes,
  );

  console.log(
    'External requests blocked:',
    report.external_requests_blocked,
  );

  console.log('Staging business mutations: 0');
  console.log('Source stable:', report.source_stable);
  console.log('Cleanup:', report.cleanup_complete);
  console.log('Accepted:', report.accepted);
  console.log('Evidence:', output);

  process.exitCode = report.accepted ? 0 : 1;
}
