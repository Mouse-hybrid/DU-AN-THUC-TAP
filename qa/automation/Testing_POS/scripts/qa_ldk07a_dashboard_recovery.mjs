import {
  readFileSync,
  writeFileSync,
  mkdirSync,
} from 'node:fs';

import { resolve } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(
  resolve('qa/automation/Testing_POS/package.json'),
);

const { chromium, expect } =
  require('@playwright/test');

const BASE = 'https://staging.novapos.io.vn';

const SHA = '9aedf44e5e74bae513e1ff87cd7f7715adfce75f';

const QA_SHA = '69f417617cb11d639911c311c5467daefec79c8b';

const OUTLET = 'bf3373d1-afba-406a-8b5c-edbe5b076a67';

const DIR = resolve('evidence/AFG_POS');

mkdirSync(DIR, { recursive: true });

const stamp = new Date().toISOString().replace(/[:.]/g, '-');

const output = resolve(
  DIR,
  `LDK07A_DASHBOARD_RECOVERY_${stamp}.json`,
);

const report = {
  suite: 'LDK-07A Dashboard Recovery',
  qa_sha: QA_SHA,
  expected_sha: SHA,
  outlet_id: OUTLET,

  checks: {},
  observations: {},
  screenshots: [],
  errors: [],

  build_before: null,
  build_after: null,
  build_stable: false,

  login_attempts: 0,
  live_dashboard_reads: 0,
  injected_500: 0,
  injected_empty: 0,

  business_write_attempts: 0,
  unexpected_browser_writes: 0,
  external_requests_blocked: 0,

  actual_websocket_verified: false,
  rest_resync_verified: false,

  fixture_unchanged: false,
  browser_cleanup: false,

  full_case_passed: false,
  accepted: false,
};

for (let i = 1; i <= 10; i++) {
  report.checks[`DR-${String(i).padStart(3, '0')}`] =
    'BLOCKED';
}

const auths = {};
let browser;
let active = 'DR-001';
let beforeTables;

const heading = {
  waiter: 'Ph\u1ee5c v\u1ee5',
  kitchen: 'B\u1ebfp',
  cashier: 'Thu ng\u00e2n',
};

const text = {
  loading: '\u0110ang t\u1ea3i t\u1ed5ng quan',

  error:
    'Kh\u00f4ng th\u1ec3 t\u1ea3i t\u1ed5ng quan',

  empty:
    'Ch\u01b0a c\u00f3 ho\u1ea1t \u0111\u1ed9ng',

  stale:
    'D\u1eef li\u1ec7u c\u00f3 th\u1ec3 \u0111\u00e3 c\u0169',

  refresh:
    'L\u00e0m m\u1edbi t\u1ed5ng quan',

  collected:
    '\u0110\u00e3 thu h\u00f4m nay',
};

const sleep = ms =>
  new Promise(r => setTimeout(r, ms));

function check(condition, reason) {
  if (!condition) throw new Error(reason);
}

function save() {
  writeFileSync(output, JSON.stringify(report, null, 2));
}

function gate(n) {
  active = `DR-${String(n).padStart(3, '0')}`;
}

function pass(details = {}) {
  report.checks[active] = 'PASS';
  report.observations[active] = details;

  console.log(`${active}: PASS`);
  save();
}

async function waitFor(fn, reason, timeout = 15000) {
  const end = Date.now() + timeout;

  while (Date.now() < end) {
    const value = await fn();

    if (value) return value;

    await sleep(100);
  }

  throw new Error(reason);
}

// ============================================================
// READ-ONLY STAGING API
// ============================================================

async function get(path, role = null) {
  const r = await fetch(`${BASE}${path}`, {
    method: 'GET',
    redirect: 'error',
    signal: AbortSignal.timeout(20000),

    headers: {
      Accept: 'application/json',

      ...(role ? {
        Authorization: `Bearer ${auths[role].accessToken}`,
      } : {}),
    },
  });

  check(r.status === 200, `READ_HTTP_${r.status}`);

  return r.json();
}

async function version() {
  const v = await get('/version');

  check(
    v.environment === 'staging' &&
    v.commit === SHA,
    'BUILD_CHANGED',
  );

  return v.commit;
}

async function login(role, permission) {
  const password = process.env.DES05_SEED_PASSWORD;

  check(password, 'SEED_PASSWORD_MISSING');

  report.login_attempts++;

  const r = await fetch(`${BASE}/api/v1/auth/login`, {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(20000),

    headers: {
      'Content-Type': 'application/json',
    },

    body: JSON.stringify({
      username: `qa3_${role}`,
      password,
    }),
  });

  check(r.status === 200, `LOGIN_FAILED_${role}`);

  const auth = await r.json();

  auths[role] = {
    accessToken: auth.access_token,
    staff: auth.staff,

    expiresAt:
      Date.now() +
      Number(auth.expires_in_minutes) * 60000,
  };

  const me = await get('/api/v1/auth/me', role);

  check(
    me.role === role.toUpperCase() &&
    me.outlet_id === OUTLET &&
    me.permissions.includes(permission),
    `ROLE_SCOPE_MISMATCH_${role}`,
  );
}

async function tableSnapshot() {
  const rows = await get('/api/v1/tables', 'waiter');

  check(
    rows.length === 3 &&
    rows.every(t =>
      t.status === 'AVAILABLE' &&
      t.current_session_id === null &&
      t.merged_into_table_id === null
    ),
    'QA3_NOT_CLEAN',
  );

  return rows.map(t => ({
    id: t.id,
    code: t.code,
    area_id: t.area_id,
    pos_x: t.pos_x,
    pos_y: t.pos_y,
    seats: t.seats,
    status: t.status,
    current_session_id: t.current_session_id,
    ordered_items: t.ordered_items,
    ready_items: t.ready_items,
  })).sort((a, b) => a.id.localeCompare(b.id));
}

async function shot(page, suffix) {
  check(
    new URL(page.url()).pathname === '/dashboard',
    'SCREENSHOT_PATH_INVALID',
  );

  const name = `LDK07A_${stamp}_${suffix}.png`;

  await page.screenshot({
    path: resolve(DIR, name),
    fullPage: true,
    animations: 'disabled',
  });

  report.screenshots.push(name);
  save();
}

function formatVnd(value) {
  return new Intl.NumberFormat('vi-VN', {
    style: 'currency',
    currency: 'VND',
    maximumFractionDigits: 0,
  }).format(Number(value));
}

async function collected(page, value) {
  const card = page
    .locator('.nova-dash-kpis .nova-stat-card')
    .filter({
      has: page.getByText(text.collected, {
        exact: true,
      }),
    });

  await expect(card.locator('strong')).toHaveText(
    formatVnd(value),
    { timeout: 10000 },
  );
}

// ============================================================
// CONTROLLED EMPTY STATE
// ============================================================

function emptyCashier(snapshot) {
  const result = structuredClone(snapshot);

  const bucket = () => ({
    orders: 0,
    amount: '0.00',
  });

  result.generated_at = new Date().toISOString();

  result.cashier = {
    unpaid: bucket(),
    partially_paid: bucket(),
    pending: bucket(),

    outstanding_total: '0.00',
    collected_today: '0.00',
    refunded_today: '0.00',
    net_collected_today: '0.00',
    cash_expected: '0.00',

    serving: {
      tables: 0,
      estimated_total: '0.00',
    },

    billing_waiting: bucket(),
    billing_queue: [],
    vnpay_pending: [],
    failed_recent: [],
    refunds_today: [],
    collected_by_method: [],
  };

  return result;
}

// ============================================================
// REAL BROWSER + CONTROLLED READ FAULTS
// ============================================================

async function createPage(role, options = {}) {
  const context = await browser.newContext({
    viewport: { width: 1366, height: 768 },
    timezoneId: 'Asia/Ho_Chi_Minh',
    serviceWorkers: 'block',
  });

  const state = {
    context,
    role,

    mode: options.mode || 'live',
    emptySnapshot: options.emptySnapshot,

    reads: [],
    documents: 0,
    connections: 0,
    pongs: 0,

    release: null,
  };

  const hold = new Promise(resolve => {
    state.release = resolve;
  });

  await context.addInitScript(
    ({ origin, auth }) => {
      if (location.origin !== origin) return;

      localStorage.setItem(
        'pos_auth',
        JSON.stringify(auth),
      );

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
    {
      origin: BASE,
      auth: auths[role],
    },
  );

  await context.route('**/*', async route => {
    const request = route.request();
    const url = new URL(request.url());

    if (url.origin !== BASE) {
      report.external_requests_blocked++;

      return route.abort();
    }

    if (!['GET', 'HEAD'].includes(request.method())) {
      report.unexpected_browser_writes++;

      return route.abort();
    }

    if (
      url.pathname !== '/api/v1/dashboard' ||
      url.searchParams.get('view') !== role
    ) {
      return route.continue();
    }

    const started = Date.now();

    if (state.mode === 'hold') await hold;

    if (state.mode === '500') {
      report.injected_500++;

      return route.fulfill({
        status: 500,

        json: {
          detail: 'QA_BROWSER_INJECTED_500',
        },
      });
    }

    if (state.mode === 'empty') {
      report.injected_empty++;

      return route.fulfill({
        status: 200,
        json: state.emptySnapshot,
      });
    }

    let upstream;

    try {
      upstream = await route.fetch({
        maxRetries: 0,
        maxRedirects: 0,
        timeout: 20000,
      });

      if (upstream.status() === 200) {
        const body = await upstream.json();

        check(
          body.view === role && body[role],
          'LIVE_DASHBOARD_SCHEMA',
        );

        report.live_dashboard_reads++;

        state.reads.push({
          started,
          body,
        });
      }

      await route.fulfill({
        response: upstream,
      });

    } catch {
      await route.abort().catch(() => {});

    } finally {
      if (upstream) {
        await upstream.dispose().catch(() => {});
      }
    }
  });

  const page = await context.newPage();
  state.page = page;

  page.on('request', request => {
    if (request.resourceType() === 'document') {
      state.documents++;
    }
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
        if (JSON.parse(String(payload)).type === 'pong') {
          state.pongs++;
        }
      } catch {}
    });
  });

  await page.goto(`${BASE}/dashboard`, {
    waitUntil: 'domcontentloaded',
  });

  await expect(
    page.getByRole('heading', {
      name: heading[role],
      exact: true,
    }),
  ).toBeVisible({ timeout: 15000 });

  return state;
}

async function refresh(state) {
  const button = state.page.getByRole('button', {
    name: text.refresh,
    exact: true,
  });

  await expect(button).toBeEnabled({
    timeout: 15000,
  });

  await button.click();
}

async function refreshLive(state) {
  const before = state.reads.length;

  state.mode = 'live';

  await refresh(state);

  return waitFor(
    () => state.reads.length > before
      ? state.reads.at(-1).body
      : null,
    'LIVE_REFRESH_MISSING',
  );
}

async function ping(state) {
  const before = state.pongs;

  await state.page.evaluate(() => {
    const socket = window.__qaSockets.find(
      s => s.readyState === 1,
    );

    if (!socket) throw new Error('SOCKET_MISSING');

    socket.send('ping');
  });

  await waitFor(
    () => state.pongs > before,
    'PONG_MISSING',
  );
}

// ============================================================
// PREFLIGHT
// ============================================================

try {
  report.build_before = await version();

  const previous = JSON.parse(readFileSync(
    resolve(
      DIR,
      'LDK06E_SIT003_NETWORK_RECOVERY_2026-12-09T13-14-00-209Z.json',
    ),
    'utf8',
  ));

  check(
    previous.accepted === true &&
    previous.cleanup_verified === true &&
    previous.build_after === SHA &&
    previous.observations['REC-010']
      .missed_mutation_recovered === true,
    'SIT003_EVIDENCE_NOT_ACCEPTED',
  );

  await login('waiter', 'SERVE_FOOD');
  await login('kitchen', 'VIEW_KDS');
  await login('cashier', 'PROCESS_PAYMENT');

  beforeTables = await tableSnapshot();

  check(
    (await get(
      '/api/v1/kitchen/queue',
      'kitchen',
    )).length === 0,
    'QA3_QUEUE_NOT_EMPTY',
  );

  const realSnapshot = await get(
    '/api/v1/dashboard?view=cashier',
    'cashier',
  );

  check(
    realSnapshot.view === 'cashier' &&
    Number(realSnapshot.cashier.collected_today) > 0,
    'NONZERO_CASHIER_BASELINE_REQUIRED',
  );

  report.observations.preflight = {
    roles_verified: 3,
    tables_available: beforeTables.length,
    staging_mutations_required: 0,

    previous_recovery_evidence:
      'LDK06E_SIT003_NETWORK_RECOVERY_2026-12-09T13-14-00-209Z.json',
  };

  browser = await chromium.launch({
    headless: true,

    args: [
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
      '--disable-backgrounding-occluded-windows',
    ],
  });

  // ----------------------------------------------------------
  // DR-001: Initial loading must not show false zero KPIs
  // ----------------------------------------------------------

  gate(1);

  const state = await createPage('cashier', {
    mode: 'hold',
    emptySnapshot: emptyCashier(realSnapshot),
  });

  const page = state.page;

  await expect(
    page.getByText(text.loading, { exact: true }),
  ).toBeVisible();

  await expect(
    page.locator('.nova-dash-kpis'),
  ).toHaveCount(0);

  await shot(page, 'DR-001_LOADING');

  pass({
    loading_visible: true,
    false_zero_kpis: false,
  });

  // ----------------------------------------------------------
  // DR-002: Initial HTTP 500
  // ----------------------------------------------------------

  gate(2);

  state.mode = '500';
  state.release();

  await expect(
    page.getByText(text.error, { exact: true }),
  ).toBeVisible({ timeout: 15000 });

  await expect(
    page.locator('.nova-dash-kpis'),
  ).toHaveCount(0);

  await shot(page, 'DR-002_INITIAL_500');

  pass({
    browser_injected_status: 500,
    initial_error_visible: true,
    false_zero_kpis: false,
  });

  // ----------------------------------------------------------
  // DR-003: Controlled empty state
  // ----------------------------------------------------------

  gate(3);

  state.mode = 'empty';

  await refresh(state);

  await expect(
    page.getByText(text.empty, { exact: true }),
  ).toBeVisible();

  await collected(page, 0);

  await shot(page, 'DR-003_EMPTY');

  pass({
    empty_visible: true,
    collected: 0,
    data_source: 'CONTROLLED_BROWSER_SNAPSHOT',
    actual_ledger_modified: false,
  });

  // ----------------------------------------------------------
  // DR-004: Recover real nonzero staging data
  // ----------------------------------------------------------

  gate(4);

  const live = await refreshLive(state);

  const liveValue = live.cashier.collected_today;

  check(
    Number(liveValue) > 0,
    'LIVE_NONZERO_VALUE_REQUIRED',
  );

  await collected(page, liveValue);

  await expect(
    page.getByText(text.empty, { exact: true }),
  ).toHaveCount(0);

  await shot(page, 'DR-004_LIVE_DATA');

  pass({
    source: 'REAL_STAGING_API',
    collected: liveValue,
    api_ui_consistent: true,
  });

  // ----------------------------------------------------------
  // DR-005: HTTP 500 after successful data load
  // ----------------------------------------------------------

  gate(5);

  state.mode = '500';

  await refresh(state);

  await expect(
    page.getByText(text.stale, { exact: true }),
  ).toBeVisible();

  await collected(page, liveValue);

  await shot(page, 'DR-005_STALE_DATA');

  pass({
    stale_warning_visible: true,
    previous_value: liveValue,
    displayed_value: liveValue,
    replaced_with_zero: false,
  });

  // ----------------------------------------------------------
  // DR-006: Retry and clear stale warning
  // ----------------------------------------------------------

  gate(6);

  const recovered = await refreshLive(state);

  await collected(
    page,
    recovered.cashier.collected_today,
  );

  await expect(
    page.getByText(text.stale, { exact: true }),
  ).toHaveCount(0);

  await shot(page, 'DR-006_RETRY');

  pass({
    retry_successful: true,
    stale_warning_cleared: true,
    api_ui_consistent: true,
  });

  // ----------------------------------------------------------
  // DR-007: Actual WebSocket disconnect/reconnect
  // ----------------------------------------------------------

  gate(7);

  await waitFor(
    () => page.evaluate(() =>
      window.__qaSockets.some(s => s.readyState === 1),
    ),
    'INITIAL_SOCKET_NOT_OPEN',
  );

  await ping(state);

  const connectionsBefore = state.connections;
  const documentsBefore = state.documents;

  await state.context.setOffline(true);

  await page.evaluate(() => {
    for (const s of window.__qaSockets) {
      if ([0, 1].includes(s.readyState)) s.close();
    }
  });

  await waitFor(
    () => page.evaluate(() =>
      !navigator.onLine &&
      window.__qaSockets.every(
        s => ![0, 1].includes(s.readyState),
      ),
    ),
    'OFFLINE_NOT_VERIFIED',
  );

  const reconnectAt = Date.now();

  await state.context.setOffline(false);

  const openedAt = await waitFor(
    () => page.evaluate(since => {
      const socket = window.__qaSockets.find(
        s => s.readyState === 1 &&
             s.qaOpenedAt >= since,
      );

      return socket?.qaOpenedAt || null;
    }, reconnectAt),
    'RECONNECT_FAILED',
    20000,
  );

  check(
    state.connections > connectionsBefore,
    'NEW_CONNECTION_NOT_OBSERVED',
  );

  await ping(state);

  const fresh = await waitFor(
    () => state.reads.find(
      r => r.started >= openedAt,
    ),
    'REST_RESYNC_MISSING',
  );

  await collected(
    page,
    fresh.body.cashier.collected_today,
  );

  await expect(
    page.getByText(text.stale, { exact: true }),
  ).toHaveCount(0);

  check(
    state.documents === documentsBefore,
    'UNEXPECTED_PAGE_RELOAD',
  );

  report.actual_websocket_verified = true;
  report.rest_resync_verified = true;

  await shot(page, 'DR-007_RECONNECTED');

  pass({
    real_websocket: true,
    offline_verified: true,
    pong_verified: true,
    rest_resync_verified: true,
    manual_reload: false,
    new_business_mutation: false,

    missed_mutation_evidence:
      'SIT003 REC-009/010',
  });

  await state.context.close();

  // ----------------------------------------------------------
  // DR-008/009/010: Responsive, real staging data
  // ----------------------------------------------------------

  for (const [index, role] of [
    'waiter',
    'kitchen',
    'cashier',
  ].entries()) {

    gate(8 + index);

    const s = await createPage(role);

    await waitFor(
      () => s.reads.length > 0,
      `LIVE_DATA_MISSING_${role}`,
    );

    const expectedCards = role === 'cashier' ? 4 : 5;

    const observations = [];

    for (const width of [375, 768, 1366]) {
      await s.page.setViewportSize({
        width,
        height: 768,
      });

      const data = await refreshLive(s);

      await expect(
        s.page.getByRole('heading', {
          name: heading[role],
          exact: true,
        }),
      ).toBeVisible();

      const cards = s.page.locator(
        '.nova-dash-kpis .nova-stat-card',
      );

      await expect(cards).toHaveCount(expectedCards);

      for (let i = 0; i < expectedCards; i++) {
        await expect(cards.nth(i)).toBeVisible();

        const value =
          await cards.nth(i).locator('strong').innerText();

        check(
          value.trim().length > 0,
          'KPI_VALUE_EMPTY',
        );
      }

      if (role === 'cashier') {
        await collected(
          s.page,
          data.cashier.collected_today,
        );
      }

      const geometry = await s.page.evaluate(() => ({
        viewport: window.innerWidth,
        document_width: document.documentElement.scrollWidth,
        kpi_width:
          document.querySelector('.nova-dash-kpis')
            ?.getBoundingClientRect().width || 0,
      }));

      check(
        geometry.viewport === width &&
        geometry.kpi_width > 0,
        'INVALID_RESPONSIVE_GEOMETRY',
      );

      observations.push({
        viewport: width,
        cards: expectedCards,
        visible: true,

        document_horizontal_overflow:
          geometry.document_width > width + 1,

        live_api_verified: true,
      });

      await shot(
        s.page,
        `${active}_${role}_${width}`,
      );
    }

    pass({
      role,
      viewports: observations,
      backend_period_boundary_tested: false,
      shift_filter_tested: false,
    });

    await s.context.close();
  }

  report.status = 'DASHBOARD_RECOVERY_COMPLETED';

} catch (e) {
  report.checks[active] = 'FAIL';

  report.status = 'STOPPED';

  // Avoid persisting raw Playwright errors or credential URLs.
  const message = String(e.message || '');

  report.errors.push({
    checkpoint: active,

    reason: /^[A-Z0-9_]+$/.test(message)
      ? message
      : 'ASSERTION_OR_BROWSER_EXECUTION_FAILED',
  });

  console.log(`${active}: FAIL`);

  console.log(
    'Safe diagnostic:',
    report.errors.at(-1).reason,
  );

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

  if (beforeTables) {
    try {
      const after = await tableSnapshot();

      report.fixture_unchanged =
        JSON.stringify(beforeTables) ===
          JSON.stringify(after) &&
        (await get(
          '/api/v1/kitchen/queue',
          'kitchen',
        )).length === 0;

    } catch {
      report.errors.push({
        reason: 'FINAL_FIXTURE_CHECK_FAILED',
      });
    }
  }

  report.passed = Object.values(report.checks)
    .filter(v => v === 'PASS').length;

  report.failed = Object.values(report.checks)
    .filter(v => v === 'FAIL').length;

  report.blocked = Object.values(report.checks)
    .filter(v => v === 'BLOCKED').length;

  report.screenshot_manifest_verified =
    report.screenshots.length === 16 &&
    new Set(report.screenshots).size === 16 &&
    report.screenshots.every(name => {
      try {
        return readFileSync(resolve(DIR, name))
          .subarray(0, 8).toString('hex') ===
            '89504e470d0a1a0a';
      } catch {
        return false;
      }
    });

  report.accepted =
    report.passed === 10 &&
    report.failed === 0 &&
    report.blocked === 0 &&
    report.errors.length === 0 &&
    report.build_stable &&
    report.fixture_unchanged &&
    report.browser_cleanup &&
    report.actual_websocket_verified &&
    report.rest_resync_verified &&
    report.screenshot_manifest_verified &&
    report.business_write_attempts === 0 &&
    report.unexpected_browser_writes === 0;

  report.coverage = report.accepted
    ? 'STAGING_DASHBOARD_RECOVERY_AND_RESPONSIVE'
    : 'NOT_ACCEPTED';

  report.full_case_candidates = report.accepted
    ? ['QA-DASH-017']
    : [];

  report.partial_cases = ['QA-DASH-018'];

  for (const role of Object.keys(auths)) {
    delete auths[role];
  }

  save();

  console.log('\n===== LDK-07A DASHBOARD RECOVERY RESULT =====');

  console.log('Status:', report.status);
  console.log('QA SHA:', QA_SHA);
  console.log('Build before:', report.build_before);
  console.log('Build after:', report.build_after);
  console.log('Build stable:', report.build_stable);

  for (const [id, value] of Object.entries(report.checks)) {
    console.log(`${id}: ${value}`);
  }

  console.log('Passed:', report.passed);
  console.log('Failed:', report.failed);
  console.log('Blocked:', report.blocked);

  console.log('Live dashboard reads:', report.live_dashboard_reads);
  console.log('Injected HTTP 500:', report.injected_500);
  console.log('Injected empty:', report.injected_empty);

  console.log('WebSocket verified:', report.actual_websocket_verified);
  console.log('REST resync verified:', report.rest_resync_verified);

  console.log('Business writes:', report.business_write_attempts);
  console.log('Unexpected browser writes:', report.unexpected_browser_writes);

  console.log('Fixture unchanged:', report.fixture_unchanged);
  console.log('Browser cleanup:', report.browser_cleanup);

  console.log('Screenshots:', report.screenshots.length);
  console.log('Screenshot manifest:', report.screenshot_manifest_verified);

  console.log(
    'Full-case candidates:',
    JSON.stringify(report.full_case_candidates),
  );

  console.log('Full-case passed: false');
  console.log('Coverage:', report.coverage);
  console.log('Evidence:', output);
  console.log('Accepted:', report.accepted);

  if (report.errors.length) {
    console.log(JSON.stringify(report.errors, null, 2));
  }

  process.exitCode = report.accepted ? 0 : 1;
}