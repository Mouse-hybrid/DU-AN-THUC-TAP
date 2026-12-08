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

const SHA = '55ee116d203d9738048d9078721115c3ddf353c7';
const FRONTEND = 'D:/POS_FRONTEND_QA_55ee116d/frontend';
const DIST = resolve(FRONTEND, 'dist');
const EVIDENCE = 'D:/POS_SYSTEM_QA/evidence/AFG_POS';

const stamp = new Date().toISOString().replace(/[:.]/g, '-');

mkdirSync(EVIDENCE, { recursive: true });

const output = resolve(
  EVIDENCE,
  `PWA_LAYOUT_RECOVERY_V2_${stamp}.json`,
);

const screenshot = resolve(
  EVIDENCE,
  `PWA_LAYOUT_RECOVERY_V2_${stamp}.png`,
);

const TOKEN = 'QA-LOCAL-SYNTHETIC-TOKEN';
const STAFF_ID = '11111111-1111-4111-8111-111111111111';
const OUTLET_ID = '22222222-2222-4222-8222-222222222222';
const AREA_ID = '33333333-3333-4333-8333-333333333333';
const TABLE_ID = '44444444-4444-4444-8444-444444444444';

const TABLE_CODE = 'QA-PWA-2';
const PATCH_PATH = `/api/v1/tables/${TABLE_ID}`;

const START = { pos_x: 2, pos_y: 2 };
const TARGET = { pos_x: 2, pos_y: 3 };

const staff = {
  id: STAFF_ID,
  username: 'qa-local',
  full_name: 'QA Local Fixture',
  role: 'SUPERVISOR',
  outlet_id: OUTLET_ID,
  is_active: true,
  permissions: [
    'TABLE_LAYOUT_MANAGE',
    'AUDIT_READ',
  ],
};

const area = {
  id: AREA_ID,
  name: 'PWA QA Local',
  sort_order: 0,
  is_active: true,
  cols: 20,
  rows: 12,
  decor: [],
  table_count: 1,
};

let table = {
  id: TABLE_ID,
  code: TABLE_CODE,
  area_id: AREA_ID,
  area_name: area.name,
  seats: 2,
  shape: 'RECT',
  rotated: false,
  status: 'AVAILABLE',
  merged_into_table_id: null,
  current_session_id: null,
  guest_count: null,
  opened_at: null,
  ready_items: 0,
  ordered_items: 0,
  ...START,
};

const report = {
  testcase: 'PWA-REC-001',
  runner_version: 'V2',
  source_sha: SHA,
  environment: 'LOCALHOST_MOCK_API',
  fault_type: 'RESPONSE_BODY_TRUNCATION',
  stage: 'INITIALIZATION',
  result: 'BLOCKED',

  service_worker_controlled: false,

  browser_patch_attempts: 0,
  mock_patch_attempts: 0,
  mock_commits: 0,

  patch_headers_received: false,
  response_dropped: false,
  browser_patch_failed: false,

  network_get_after_commit: 0,
  sw_get_after_commit: false,

  error_notification: null,
  outbox_empty: null,

  final_ui_position: null,
  final_cached_position: null,
  final_mock_server_position: null,

  unexpected_writes: 0,
  staging_business_mutations: 0,
  mock_server_error: false,

  source_stable: false,
  cleanup_complete: false,

  assertions: {},
  timeline: [],
};

let server;
let browser;
let context;
let page;
let origin;

let armed = false;
let committed = false;
let faultInvalid = false;

const sockets = new Set();
const recoveryRequests = new Set();
const pendingResponses = new Set();

function save() {
  writeFileSync(
    output,
    JSON.stringify(report, null, 2),
    'utf8',
  );
}

function event(kind, fields = {}) {
  report.timeline.push({
    seq: report.timeline.length + 1,
    at: new Date().toISOString(),
    kind,
    ...fields,
  });

  console.log(
    `[PWA-REC-V2] ${kind} ${JSON.stringify(fields)}`,
  );

  save();
}

function stage(name) {
  report.stage = name;
  event('STAGE', { name });
}

function check(condition, code) {
  if (!condition) {
    throw new Error(code);
  }
}

function assertion(name, condition) {
  report.assertions[name] =
    Boolean(condition) ? 'PASS' : 'FAIL';

  event('ASSERTION', {
    name,
    status: report.assertions[name],
  });
}

function positionMatches(row, expected) {
  return Boolean(
    row &&
    row.pos_x === expected.pos_x &&
    row.pos_y === expected.pos_y
  );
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

const delay = ms =>
  new Promise(resolve => setTimeout(resolve, ms));

async function until(
  callback,
  timeout = 12000,
) {
  const deadline = Date.now() + timeout;

  while (Date.now() < deadline) {
    try {
      if (await callback()) {
        return true;
      }
    } catch {
      // Recheck transient browser state.
    }

    await delay(100);
  }

  return false;
}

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
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
};

// ============================================================
// 01. MOCK PATCH WITH TRUNCATED RESPONSE BODY
// ============================================================

async function handlePatch(req, res) {
  report.mock_patch_attempts++;

  event('MOCK_PATCH_RECEIVED', {
    attempt: report.mock_patch_attempts,
  });

  if (
    !armed ||
    report.mock_patch_attempts !== 1
  ) {
    event('ADDITIONAL_PATCH_REJECTED');

    return json(
      res,
      { detail: 'Additional PATCH blocked' },
      409,
    );
  }

  check(
    req.headers.authorization === `Bearer ${TOKEN}`,
    'MOCK_AUTH_MISMATCH',
  );

  check(
    Boolean(req.headers['idempotency-key']),
    'MOCK_IDEMPOTENCY_KEY_MISSING',
  );

  const chunks = [];

  for await (const chunk of req) {
    chunks.push(chunk);
  }

  const body = JSON.parse(
    Buffer.concat(chunks).toString('utf8'),
  );

  check(
    Object.keys(body).sort().join(',') ===
      'pos_x,pos_y',
    'MOCK_WRONG_PATCH_BODY',
  );

  check(
    positionMatches(body, TARGET),
    'MOCK_WRONG_TARGET_POSITION',
  );

  check(
    positionMatches(table, START),
    'MOCK_INITIAL_POSITION_CHANGED',
  );

  // Exactly one synthetic commit.

  table = {
    ...table,
    ...TARGET,
  };

  committed = true;
  report.mock_commits++;

  event('MOCK_SERVER_COMMIT', {
    position: TARGET,
    commits: report.mock_commits,
  });

  // V2: send HTTP response headers and partial body.
  // Do not destroy the connection before headers.

  const fullBody = Buffer.from(
    JSON.stringify(table),
    'utf8',
  );

  res.writeHead(200, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': fullBody.length,
    'Cache-Control': 'no-store',
    Connection: 'close',
  });

  res.flushHeaders();

  // An intentionally incomplete JSON body.
  res.write(fullBody.subarray(0, 12));

  event('PARTIAL_RESPONSE_SENT', {
    declared_bytes: fullBody.length,
    sent_bytes: 12,
  });

  // Playwright response event confirms Chromium
  // has received the HTTP status and headers.

  const headersObserved = await until(
    () => report.patch_headers_received,
    8000,
  );

  if (!headersObserved) {
    faultInvalid = true;

    event('FAULT_HEADERS_NOT_OBSERVED');

    res.destroy();
    return;
  }

  await delay(100);

  report.response_dropped = true;

  event('RESPONSE_BODY_TRUNCATED', {
    headers_confirmed: true,
  });

  // Client has received response headers,
  // but cannot finish reading the response body.

  res.destroy();
}

// ============================================================
// 02. LOCAL MOCK HTTP SERVER
// ============================================================

async function serve(req, res) {
  const url = new URL(
    req.url,
    'http://127.0.0.1',
  );

  const path = url.pathname;

  if (
    path === PATCH_PATH &&
    req.method === 'PATCH'
  ) {
    return handlePatch(req, res);
  }

  if (
    !['GET', 'HEAD'].includes(req.method)
  ) {
    report.unexpected_writes++;

    event('UNEXPECTED_WRITE_BLOCKED', {
      method: req.method,
      path,
    });

    return json(
      res,
      { detail: 'Unexpected write blocked' },
      405,
    );
  }

  if (path === '/api/v1/auth/me') {
    return json(res, staff);
  }

  if (path === '/api/v1/areas') {
    return json(res, [area]);
  }

  if (path === '/api/v1/tables') {
    if (
      committed &&
      report.response_dropped
    ) {
      report.network_get_after_commit++;

      event('NETWORK_GET_AFTER_FAULT', {
        position: {
          pos_x: table.pos_x,
          pos_y: table.pos_y,
        },
      });
    }

    return json(res, [table]);
  }

  if (path === PATCH_PATH) {
    return json(res, {
      ...table,
      current_session: null,
      orders: [],
    });
  }

  if (path.startsWith('/api/')) {
    return json(
      res,
      { detail: 'Mock route not implemented' },
      404,
    );
  }

  let file = resolve(
    DIST,
    '.' + decodeURIComponent(path),
  );

  if (
    file !== DIST &&
    !file.startsWith(DIST + sep)
  ) {
    res.writeHead(403);
    return res.end();
  }

  if (
    !existsSync(file) ||
    !statSync(file).isFile()
  ) {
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
// 03. UI, CACHE AND OUTBOX HELPERS
// ============================================================

function tableButton() {
  return page.locator(
    '[data-drop="canvas"]',
  ).getByRole('button', {
    name:
      `Bàn vuông / chữ nhật ${TABLE_CODE}, 2 chỗ`,
    exact: true,
  });
}

async function uiPosition() {
  if (await tableButton().count() !== 1) {
    return null;
  }

  return tableButton().evaluate(el => ({
    pos_x: parseFloat(el.style.left) / 48,
    pos_y: parseFloat(el.style.top) / 48,
  }));
}

async function cachedPosition() {
  return page.evaluate(async tableId => {
    if (!(await caches.has('nova-api'))) {
      return null;
    }

    const cache = await caches.open('nova-api');

    const response = await cache.match(
      new URL('/api/v1/tables', location.origin),
    );

    if (!response) return null;

    const rows = await response.json();

    const row = rows.find(
      item => item.id === tableId,
    );

    return row
      ? {
          pos_x: row.pos_x,
          pos_y: row.pos_y,
        }
      : null;
  }, TABLE_ID);
}

async function queueIsEmpty() {
  return page.evaluate(staffId => {
    const key = `nova.outbox.q.${staffId}`;

    const queue = JSON.parse(
      localStorage.getItem(key) || '[]',
    );

    return (
      Array.isArray(queue) &&
      queue.length === 0
    );
  }, STAFF_ID);
}

// ============================================================
// 04. RUN TEST
// ============================================================

try {
  stage('PREFLIGHT');

  check(
    sourceSHA() === SHA,
    'BLOCKED_SOURCE_SHA_MISMATCH',
  );

  check(
    sourceClean(),
    'BLOCKED_SOURCE_MODIFIED',
  );

  for (const file of [
    'index.html',
    'sw.js',
    'registerSW.js',
    'manifest.webmanifest',
  ]) {
    check(
      existsSync(resolve(DIST, file)),
      `BLOCKED_MISSING_ARTIFACT_${file}`,
    );
  }

  server = createServer((req, res) => {
    serve(req, res).catch(error => {
      report.mock_server_error = true;

      event('MOCK_SERVER_ERROR', {
        reason: error.message,
      });

      if (!res.headersSent) {
        json(res, { detail: 'Mock failure' }, 500);
      } else {
        res.destroy();
      }
    });
  });

  server.on('connection', socket => {
    sockets.add(socket);

    socket.on('close', () => {
      sockets.delete(socket);
    });
  });

  server.on('upgrade', (req, socket) => {
    socket.destroy();
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });

  origin =
    `http://127.0.0.1:${server.address().port}`;

  event('LOCAL_SERVER_READY', { origin });

  browser = await chromium.launch({
    headless: true,
  });

  context = await browser.newContext({
    serviceWorkers: 'allow',
    viewport: {
      width: 1440,
      height: 1000,
    },
  });

  page = await context.newPage();

  page.setDefaultTimeout(15000);

  // ----------------------------------------------------------
  // Browser network observations
  // ----------------------------------------------------------

  page.on('request', req => {
    const url = new URL(req.url());

    if (url.origin !== origin) return;

    if (
      req.method() === 'PATCH' &&
      url.pathname === PATCH_PATH
    ) {
      report.browser_patch_attempts++;

      event('BROWSER_PATCH_ATTEMPT', {
        attempt: report.browser_patch_attempts,
      });
    }

    if (
      report.response_dropped &&
      req.method() === 'GET' &&
      url.pathname === '/api/v1/tables'
    ) {
      recoveryRequests.add(req);
    }
  });

  page.on('response', response => {
    const req = response.request();
    const url = new URL(req.url());

    if (url.origin !== origin) return;

    if (
      req.method() === 'PATCH' &&
      url.pathname === PATCH_PATH &&
      response.status() === 200
    ) {
      report.patch_headers_received = true;

      event('BROWSER_PATCH_HEADERS_RECEIVED', {
        status: response.status(),
      });
    }

    if (!recoveryRequests.has(req)) {
      return;
    }

    const task = (async () => {
      try {
        if (response.status() !== 200) return;

        const rows = await response.json();

        const row = Array.isArray(rows)
          ? rows.find(item => item.id === TABLE_ID)
          : null;

        if (
          response.fromServiceWorker() &&
          positionMatches(row, TARGET)
        ) {
          report.sw_get_after_commit = true;

          event('SW_RECOVERY_GET_VERIFIED', {
            position: TARGET,
          });
        }

      } catch {
        event('RECOVERY_RESPONSE_UNAVAILABLE');
      }
    })();

    pendingResponses.add(task);

    task.finally(() => {
      pendingResponses.delete(task);
    }).catch(() => {});
  });

  page.on('requestfailed', req => {
    const url = new URL(req.url());

    if (
      url.origin === origin &&
      req.method() === 'PATCH' &&
      url.pathname === PATCH_PATH
    ) {
      report.browser_patch_failed = true;

      event('BROWSER_PATCH_BODY_FAILURE', {
        error: req.failure()?.errorText,
      });
    }
  });

  // ----------------------------------------------------------
  // Activate generated Service Worker
  // ----------------------------------------------------------

  stage('ACTIVATE_SERVICE_WORKER');

  await page.goto(`${origin}/login`);

  check(
    await until(
      () => page.evaluate(async () => {
        const registration =
          await navigator.serviceWorker.getRegistration();

        return Boolean(registration?.active);
      }),
      20000,
    ),
    'BLOCKED_SW_NOT_ACTIVE',
  );

  if (
    !await page.evaluate(
      () => Boolean(navigator.serviceWorker.controller),
    )
  ) {
    await page.reload();
  }

  check(
    await until(
      () => page.evaluate(
        () => Boolean(navigator.serviceWorker.controller),
      ),
    ),
    'BLOCKED_SW_NOT_CONTROLLING',
  );

  report.service_worker_controlled = true;

  event('SERVICE_WORKER_CONTROLLING');

  // ----------------------------------------------------------
  // Synthetic local authentication
  // ----------------------------------------------------------

  stage('SEED_LOCAL_AUTH');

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

  await page.goto(`${origin}/admin/layout`);

  stage('VERIFY_BASELINE');

  await expect(tableButton()).toBeVisible({
    timeout: 20000,
  });

  check(
    await until(
      async () =>
        positionMatches(await uiPosition(), START),
    ),
    'BLOCKED_UI_BASELINE',
  );

  check(
    await until(
      async () =>
        positionMatches(await cachedPosition(), START),
    ),
    'BLOCKED_CACHE_BASELINE',
  );

  check(
    await queueIsEmpty(),
    'BLOCKED_OUTBOX_BASELINE',
  );

  event('BASELINE_VERIFIED', {
    ui: START,
    cache: START,
    mock_server: START,
  });

  // ----------------------------------------------------------
  // Inject controlled response-body failure
  // ----------------------------------------------------------

  stage('AFTER_COMMIT_FAULT');

  await tableButton().click();

  await expect(tableButton()).toHaveAttribute(
    'aria-pressed',
    'true',
  );

  await tableButton().focus();

  check(
    await page.evaluate(
      () => navigator.onLine &&
        Boolean(navigator.serviceWorker.controller),
    ),
    'BLOCKED_BROWSER_NOT_READY',
  );

  const toast = page.locator('.nova-toast--error');

  check(
    await toast.count() === 0,
    'BLOCKED_PREEXISTING_TOAST',
  );

  // Record the first error toast after the fault.
  // This observation runs concurrently with recovery.

  const toastObservation = toast.waitFor({
    state: 'visible',
    timeout: 15000,
  }).then(async () => {
    const message = await toast.innerText();

    report.observed_error_message = message;

    return message.includes('Mất kết nối khi lưu');
  }).catch(() => false);

  armed = true;

  event('FAULT_ARMED');

  await page.keyboard.press('ArrowDown');

  check(
    await until(
      () =>
        report.response_dropped ||
        faultInvalid ||
        report.mock_server_error,
      15000,
    ),
    'BLOCKED_FAULT_TIMEOUT',
  );

  check(
    !faultInvalid &&
    !report.mock_server_error &&
    report.patch_headers_received &&
    report.response_dropped,
    'BLOCKED_FAULT_NOT_ESTABLISHED',
  );

  // ----------------------------------------------------------
  // Collect all recovery results, even if one fails
  // ----------------------------------------------------------

  stage('OBSERVE_RECOVERY');

  const observations = await Promise.allSettled([
    toastObservation,

    until(
      () => report.sw_get_after_commit,
      15000,
    ),

    until(
      async () =>
        positionMatches(await uiPosition(), TARGET),
      15000,
    ),

    until(
      async () =>
        positionMatches(await cachedPosition(), TARGET),
      15000,
    ),
  ]);

  report.error_notification =
    observations[0].status === 'fulfilled'
      ? observations[0].value
      : null;

  // Bounded additional-retry observation.
  await delay(5000);

  await Promise.allSettled([...pendingResponses]);

  report.final_ui_position =
    await uiPosition();

  report.final_cached_position =
    await cachedPosition();

  report.final_mock_server_position = {
    pos_x: table.pos_x,
    pos_y: table.pos_y,
  };

  report.outbox_empty =
    await queueIsEmpty();

  report.service_worker_controlled =
    await page.evaluate(
      () => Boolean(navigator.serviceWorker.controller),
    );

  // ----------------------------------------------------------
  // Independently classify each assertion
  // ----------------------------------------------------------

  stage('ASSERT_RESULTS');

  assertion(
    'SW_CONTROLLING',
    report.service_worker_controlled,
  );

  assertion(
    'RESPONSE_BODY_FAILURE',
    report.patch_headers_received &&
    report.response_dropped &&
    report.browser_patch_failed,
  );

  assertion(
    'SINGLE_BROWSER_PATCH',
    report.browser_patch_attempts === 1,
  );

  assertion(
    'SINGLE_SERVER_PATCH',
    report.mock_patch_attempts === 1,
  );

  assertion(
    'SINGLE_MOCK_COMMIT',
    report.mock_commits === 1,
  );

  assertion(
    'NETWORK_RECONCILIATION',
    report.network_get_after_commit > 0,
  );

  assertion(
    'SERVICE_WORKER_RECONCILIATION',
    report.sw_get_after_commit,
  );

  assertion(
    'ERROR_NOTIFICATION',
    report.error_notification === true,
  );

  assertion(
    'UI_POSITION',
    positionMatches(
      report.final_ui_position,
      TARGET,
    ),
  );

  assertion(
    'CACHE_POSITION',
    positionMatches(
      report.final_cached_position,
      TARGET,
    ),
  );

  assertion(
    'SERVER_POSITION',
    positionMatches(
      report.final_mock_server_position,
      TARGET,
    ),
  );

  assertion(
    'OUTBOX_EMPTY',
    report.outbox_empty === true,
  );

  assertion(
    'NO_UNEXPECTED_WRITES',
    report.unexpected_writes === 0,
  );

  assertion(
    'BUSINESS_STATE_UNCHANGED',
    table.status === 'AVAILABLE' &&
    table.current_session_id === null &&
    table.ordered_items === 0 &&
    table.ready_items === 0,
  );

  // Preserve screenshot even when assertions fail.

  stage('SAVE_EVIDENCE');

  await page.locator(
    '[data-drop="canvas"]',
  ).screenshot({
    path: screenshot,
  });

  report.screenshot =
    screenshot.split(/[\\/]/).pop();

  const assertionValues =
    Object.values(report.assertions);

  report.assertions_passed =
    assertionValues.filter(
      value => value === 'PASS',
    ).length;

  report.assertions_failed =
    assertionValues.filter(
      value => value === 'FAIL',
    ).length;

  // A transport-level replay is not automatically
  // classified as an application retry defect.

  if (
    report.browser_patch_attempts === 1 &&
    report.mock_patch_attempts > 1
  ) {
    report.result = 'BLOCKED';

    report.failure_reason =
      'HTTP_TRANSPORT_REPLAY_REQUIRES_INVESTIGATION';

  } else if (
    report.mock_server_error ||
    faultInvalid ||
    report.unexpected_writes > 0
  ) {
    report.result = 'BLOCKED';

    report.failure_reason =
      'TEST_HARNESS_INVALID';

  } else {
    report.result =
      report.assertions_failed === 0
        ? 'PASS'
        : 'FAIL';
  }

  event('ASSERTIONS_COMPLETED', {
    passed: report.assertions_passed,
    failed: report.assertions_failed,
    result: report.result,
  });

} catch (error) {
  report.failure_reason = error.message;

  report.result = 'BLOCKED';

  event('RUNNER_BLOCKED', {
    stage: report.stage,
    reason: report.failure_reason,
  });

} finally {
  // Attempt read-only diagnostic collection
  // even when the main runner stops early.

  if (page && !page.isClosed()) {
    try {
      report.final_ui_position =
        await uiPosition();
    } catch {}

    try {
      report.final_cached_position =
        await cachedPosition();
    } catch {}

    try {
      report.outbox_empty =
        await queueIsEmpty();
    } catch {}
  }

  report.final_mock_server_position = {
    pos_x: table.pos_x,
    pos_y: table.pos_y,
  };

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
      sourceSHA() === SHA &&
      sourceClean();

  } catch {
    report.source_stable = false;
  }

  report.accepted =
    report.result === 'PASS' &&
    report.source_stable &&
    report.cleanup_complete &&
    report.browser_patch_attempts === 1 &&
    report.mock_patch_attempts === 1 &&
    report.mock_commits === 1 &&
    report.unexpected_writes === 0 &&
    !report.mock_server_error &&
    !faultInvalid;

  if (
    report.result === 'PASS' &&
    !report.accepted
  ) {
    report.result = 'BLOCKED';
  }

  save();

  console.log('');
  console.log(
    '===== PWA LAYOUT RECOVERY V2 RESULT =====',
  );

  console.log('PWA-REC-001:', report.result);

  console.log(
    'Failure reason:',
    report.failure_reason || 'NONE',
  );

  console.log(
    'Service Worker active:',
    report.service_worker_controlled,
  );

  console.log(
    'Browser PATCH attempts:',
    report.browser_patch_attempts,
  );

  console.log(
    'Mock server PATCH attempts:',
    report.mock_patch_attempts,
  );

  console.log('Mock commits:', report.mock_commits);

  console.log(
    'Response headers received:',
    report.patch_headers_received,
  );

  console.log(
    'Response body dropped:',
    report.response_dropped,
  );

  console.log(
    'Browser body failure:',
    report.browser_patch_failed,
  );

  console.log(
    'SW reconciliation:',
    report.sw_get_after_commit,
  );

  console.log(
    'Error notification:',
    report.error_notification,
  );

  console.log(
    'Final UI:',
    report.final_ui_position,
  );

  console.log(
    'Final cache:',
    report.final_cached_position,
  );

  console.log(
    'Final mock server:',
    report.final_mock_server_position,
  );

  console.log('Outbox empty:', report.outbox_empty);

  console.log(
    'Assertions passed:',
    report.assertions_passed ?? 'NOT_EXECUTED',
  );

  console.log(
    'Assertions failed:',
    report.assertions_failed ?? 'NOT_EXECUTED',
  );

  console.log(
    'Unexpected writes:',
    report.unexpected_writes,
  );

  console.log('Staging business mutations: 0');
  console.log('Source stable:', report.source_stable);
  console.log('Cleanup:', report.cleanup_complete);
  console.log('Accepted:', report.accepted);
  console.log('Evidence:', output);

  process.exitCode = report.accepted ? 0 : 1;
}
