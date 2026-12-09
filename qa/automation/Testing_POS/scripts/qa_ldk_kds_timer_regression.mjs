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

const SHA = '4fc4d7ae2e024ed296508e7e53b092e4d3c16955';
const WORKTREE = 'D:/POS_FRONTEND_QA_4fc4d7ae';
const DIST = resolve(WORKTREE, 'frontend/dist');
const DIR = 'D:/POS_SYSTEM_QA/evidence/AFG_POS';

const ORIGIN = 'http://127.0.0.1:41791';
const TOKEN = 'QA-LOCAL-KDS-TIMER-ONLY';

const BASE_TIME = Date.parse('2026-12-09T03:00:00Z');
const STATION = randomUUID();

const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const prefix = `LDK_KDS_TIMER_REGRESSION_${stamp}`;
const output = resolve(DIR, `${prefix}.json`);

mkdirSync(DIR, { recursive: true });

const staff = {
  id: randomUUID(),
  username: 'qa-kds-timer-local',
  full_name: 'QA Timer Local',
  role: 'KITCHEN',
  outlet_id: randomUUID(),
  is_active: true,
  permissions: ['VIEW_KDS', 'KITCHEN_ACTION'],
};

const stations = [{
  id: STATION,
  name: 'QA Timer Station',
  is_active: true,
}];

const LABELS = {
  NORMAL: 'Đúng tiến độ',
  WARNING: 'Sắp trễ',
  DELAYED: 'Trễ',
  CRITICAL: 'Rất trễ',
};

// Independent expected display values.
//
// Backend returns elapsed_minutes rounded to 1 decimal.
// At threshold -1 second, IN_PROGRESS can display
// the next whole minute while SLA remains below threshold.
//
// [seconds, expected SLA, queued timer, in-progress timer]
const BOUNDARIES = [
  [479, 'NORMAL',   '7p',  '8p'],
  [480, 'WARNING',  '8p',  '8p'],
  [481, 'WARNING',  '8p',  '8p'],

  [719, 'WARNING',  '11p', '12p'],
  [720, 'DELAYED',  '12p', '12p'],
  [721, 'DELAYED',  '12p', '12p'],

  [899, 'DELAYED',  '14p', '15p'],
  [900, 'CRITICAL', '15p', '15p'],
  [901, 'CRITICAL', '15p', '15p'],
];

const EXPECTED_SCREENSHOTS = [
  'WARNING_EXACT',
  'DELAYED_EXACT',
  'CRITICAL_EXACT',
  'READY_WAIT',
  'CLOCK_SKEW',
  'CLOCK_RESYNC',
];

const report = {
  suite: 'LDK-03B KDS Timer Regression',
  source_sha: SHA,
  environment: 'LOCAL_FRONTEND_MOCK_API',

  results: Object.fromEntries(
    Array.from({ length: 13 }, (_, i) => [
      `TIMER-${String(i + 1).padStart(3, '0')}`,
      'BLOCKED',
    ]),
  ),

  boundary_observations: [],
  clock_observations: [],
  lifecycle_observations: [],
  findings: [],
  screenshots: [],
  errors: [],

  external_requests_blocked: 0,
  unexpected_api_requests: 0,
  browser_write_attempts: 0,

  mock_queue_requests: 0,
  staging_mutations: 0,
  server_clock_changes: 0,
  os_clock_changes: 0,

  websocket_delivery_tested: false,
  source_stable: false,
  cleanup: false,
  accepted: false,
};

let browser;
let mockRows = [];

function save() {
  writeFileSync(
    output,
    JSON.stringify(report, null, 2),
    'utf8',
  );
}

function check(ok, reason) {
  if (!ok) throw new Error(reason);
}

function same(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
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

  return head === SHA && dirty.length === 0;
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

const iso = milliseconds =>
  new Date(milliseconds).toISOString();

function makeRow(table, prep, status) {
  const active = status === 'IN_PROGRESS';

  return {
    id: randomUUID(),
    order_item_id: randomUUID(),
    order_id: randomUUID(),
    menu_item_id: randomUUID(),

    table_code: table,
    menu_item_name: `QA Dish ${prep}`,
    station_id: STATION,

    quantity: 1,
    prep_minutes: prep,
    priority: 'NORMAL',

    status,
    item_status: active ? 'PREPARING' : 'SENT',

    // Active tickets have already spent 10 minutes
    // waiting before cooking starts.
    queued_at: iso(
      BASE_TIME - (active ? 600000 : 0),
    ),

    started_at: active ? iso(BASE_TIME) : null,
    done_at: null,

    suggested_start_at: active
      ? null
      : iso(BASE_TIME + 20 * 60000),

    eta_at: iso(
      BASE_TIME +
      (active ? prep : prep + 20) * 60000,
    ),

    elapsed_minutes: 0,
    sla_status: 'NORMAL',

    image_url: null,
    note: null,
    modifiers: [],

    batch_count: 1,
    batch_quantity: 1,
    batch_tables: [],
  };
}

const fixture = [
  makeRow('QA-Q15', 15, 'QUEUED'),
  makeRow('QA-Q34', 34, 'QUEUED'),
  makeRow('QA-P15', 15, 'IN_PROGRESS'),
  makeRow('QA-P34', 34, 'IN_PROGRESS'),
];

function mockFrame(seconds, sla) {
  mockRows = fixture.map(row => ({
    ...row,
    elapsed_minutes: Number(
      (seconds / 60).toFixed(1),
    ),
    sla_status: sla,
  }));
}

function expectedEta(table) {
  const values = {
    'QA-Q15': 'Xong ~10:35',
    'QA-Q34': 'Xong ~10:54',
    'QA-P15': 'Xong ~10:15',
    'QA-P34': 'Xong ~10:34',
  };

  return values[table];
}

function card(page, table) {
  return page.getByTestId('kds-table-card').filter({
    has: page.locator('.nova-kds-table').filter({
      hasText: table,
    }),
  });
}

async function capture(page, label) {
  check(
    EXPECTED_SCREENSHOTS.includes(label),
    'UNEXPECTED_SCREENSHOT_LABEL',
  );

  const filename = `${prefix}_${label}.png`;

  check(
    !report.screenshots.includes(filename),
    'DUPLICATE_SCREENSHOT',
  );

  await page.locator('main').screenshot({
    path: resolve(DIR, filename),
    animations: 'disabled',
  });

  report.screenshots.push(filename);

  save();
}

// ============================================================
// FULLY ISOLATED BROWSER TRANSPORT
// ============================================================

async function newPage() {
  const context = await browser.newContext({
    serviceWorkers: 'block',
    viewport: {
      width: 1440,
      height: 1000,
    },
    timezoneId: 'Asia/Ho_Chi_Minh',
  });

  check(
    typeof context.routeWebSocket === 'function',
    'WEBSOCKET_GUARD_UNAVAILABLE',
  );

  // No WebSocket message reaches a real server.
  await context.routeWebSocket('**/*', ws => ws.close());

  await context.addInitScript(
    ({ origin, token, staff }) => {
      if (location.origin !== origin) return;

      localStorage.setItem(
        'pos_auth',
        JSON.stringify({
          accessToken: token,
          expiresAt: Date.parse('2099-01-01T00:00:00Z'),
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
    const method = req.method();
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

    if (!['GET', 'HEAD'].includes(method)) {
      report.browser_write_attempts++;

      return route.abort();
    }

    if (path.startsWith('/api/')) {
      if (path === '/api/v1/auth/me') {
        return json(staff);
      }

      if (path === '/api/v1/kitchen/stations') {
        return json(stations);
      }

      if (path === '/api/v1/kitchen/queue') {
        report.mock_queue_requests++;

        const station = url.searchParams.get(
          'station_id',
        );

        const ready = url.searchParams
          .getAll('item_status')
          .includes('READY');

        const delayed =
          url.searchParams.get('delayed_only') === 'true';

        const selected = mockRows.filter(row => {
          if (station && row.station_id !== station) {
            return false;
          }

          if (ready) {
            return row.item_status === 'READY';
          }

          if (!['QUEUED', 'IN_PROGRESS'].includes(row.status)) {
            return false;
          }

          if (delayed) {
            return ['DELAYED', 'CRITICAL']
              .includes(row.sla_status);
          }

          return true;
        });

        return json(selected);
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

    if (
      file !== DIST &&
      !file.startsWith(DIST + sep)
    ) {
      return route.abort();
    }

    if (
      existsSync(file) &&
      statSync(file).isFile()
    ) {
      return route.fulfill({ path: file });
    }

    if (req.resourceType() === 'document') {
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

  const page = await context.newPage();

  check(
    typeof page.clock?.setFixedTime === 'function',
    'PLAYWRIGHT_CLOCK_API_UNAVAILABLE',
  );

  return { context, page };
}

// Clock override is confined to the individual browser page.
async function loadAt(page, seconds) {
  await page.clock.setFixedTime(
    new Date(BASE_TIME + seconds * 1000),
  );

  await page.goto(
    `${ORIGIN}/kitchen`,
    { waitUntil: 'domcontentloaded' },
  );

  await expect(
    page.getByRole('tab', {
      name: 'Cần làm',
      exact: true,
    }),
  ).toBeVisible({ timeout: 15000 });
}

async function verifyCard(
  page,
  row,
  sla,
  timer,
  eta = expectedEta(row.table_code),
) {
  const target = card(page, row.table_code);

  await expect(target).toHaveCount(1);

  await expect(target).toHaveClass(
    new RegExp(`nova-kds-ticket--${sla.toLowerCase()}`),
  );

  await expect(
    target.getByText(LABELS[sla], { exact: true }),
  ).toBeVisible();

  await expect(
    target.locator('.nova-kds-timer'),
  ).toHaveText(
    new RegExp(`${timer}$`),
  );

  await expect(
    target.locator('.nova-kds-prep'),
  ).toContainText(`≈ ${row.prep_minutes}p`);

  if (eta !== null) {
    await expect(
      target.getByTestId('kds-eta'),
    ).toHaveText(eta);
  } else {
    await expect(
      target.getByTestId('kds-eta'),
    ).toHaveCount(0);
  }

  return target;
}

async function verifyAll(
  page,
  sla,
  queuedTimer,
  progressTimer,
) {
  await expect(
    page.getByTestId('kds-table-card'),
  ).toHaveCount(4);

  for (const row of mockRows) {
    await verifyCard(
      page,
      row,
      sla,
      row.status === 'QUEUED'
        ? queuedTimer
        : progressTimer,
    );
  }
}

async function openReady(page) {
  await page.getByRole('tab', {
    name: 'Sẵn sàng',
    exact: true,
  }).click();
}

// ============================================================
// TEST EXECUTION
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

  const first = await newPage();
  const page = first.page;

  // ----------------------------------------------------------
  // TIMER-001..009: boundary display, 36 observations.
  // ----------------------------------------------------------

  for (const [index, values] of BOUNDARIES.entries()) {
    const [
      seconds,
      sla,
      queuedTimer,
      progressTimer,
    ] = values;

    const id = `TIMER-${String(index + 1).padStart(3, '0')}`;

    await checkpoint(id, async () => {
      mockFrame(seconds, sla);

      await loadAt(page, seconds);

      await expect(
        page.getByTestId('kds-table-card'),
      ).toHaveCount(4);

      for (const row of mockRows) {
        const expectedTimer =
          row.status === 'QUEUED'
            ? queuedTimer
            : progressTimer;

        const target = await verifyCard(
          page,
          row,
          sla,
          expectedTimer,
        );

        report.boundary_observations.push({
          checkpoint: id,
          seconds,
          table: row.table_code,
          prep_minutes: row.prep_minutes,
          queue_status: row.status,
          server_elapsed_minutes: row.elapsed_minutes,
          expected_timer: expectedTimer,
          actual_timer: await target
            .locator('.nova-kds-timer').innerText(),
          sla_status: sla,
          eta_label: expectedEta(row.table_code),
          verdict: 'PASS',
        });

        save();
      }

      if (seconds === 480) {
        await capture(page, 'WARNING_EXACT');
      }

      if (seconds === 720) {
        await capture(page, 'DELAYED_EXACT');
      }

      if (seconds === 900) {
        await capture(page, 'CRITICAL_EXACT');
      }
    });
  }

  const boundaryPassed =
    report.boundary_observations.length === 36 &&
    Object.entries(report.results)
      .filter(([id]) => /^TIMER-00[1-9]$/.test(id))
      .every(([, verdict]) => verdict === 'PASS');

  if (boundaryPassed) {
    report.findings.push({
      id: 'LDK-TIMER-ROUNDING',
      status: 'NEEDS_CONTRACT_REVIEW',
      description:
        'IN_PROGRESS uses server elapsed rounded to 0.1 minute; ' +
        'timer may display 8p/12p/15p one second before SLA threshold.',
      product_defect_confirmed: false,
    });
  }

  // ----------------------------------------------------------
  // TIMER-010: critical alert and late tab.
  // ----------------------------------------------------------

  await checkpoint('TIMER-010', async () => {
    mockFrame(901, 'CRITICAL');

    await loadAt(page, 901);

    await page.getByRole('tab', {
      name: 'Món trễ',
      exact: true,
    }).click();

    await expect(
      page.getByTestId('kds-table-card'),
    ).toHaveCount(4);

    await expect(
      page.locator('.nova-kds-alert'),
    ).toContainText('4 phiếu trễ nghiêm trọng');

    for (const row of mockRows) {
      await verifyCard(
        page,
        row,
        'CRITICAL',
        '15p',
      );
    }
  });

  // ----------------------------------------------------------
  // TIMER-011: READY is pickup-wait timer, not cooking SLA.
  // ----------------------------------------------------------

  const doneSeconds = 900;

  const readyRow = {
    ...fixture[2],
    status: 'DONE',
    item_status: 'READY',
    done_at: iso(BASE_TIME + doneSeconds * 1000),
    elapsed_minutes: null,
    sla_status: 'NORMAL',
    eta_at: null,
    suggested_start_at: null,
  };

  await checkpoint('TIMER-011', async () => {
    mockRows = [readyRow];

    for (const waitMinutes of [2, 7]) {
      await loadAt(
        page,
        doneSeconds + waitMinutes * 60,
      );

      await openReady(page);

      const target = await verifyCard(
        page,
        readyRow,
        'NORMAL',
        `${waitMinutes}p`,
        null,
      );

      await expect(
        target.locator('.nova-kds-timer'),
      ).toContainText('Đã chờ lấy');

      await expect(
        target.getByRole('button', {
          name: `Món xong bàn ${readyRow.table_code}`,
          exact: true,
        }),
      ).toHaveCount(0);

      report.lifecycle_observations.push({
        item_status: 'READY',
        queue_status: 'DONE',
        done_at: readyRow.done_at,
        pickup_wait_minutes: waitMinutes,
        cooking_sla: 'NORMAL',
        cooking_eta_visible: false,
        verdict: 'PASS',
      });
    }

    await capture(page, 'READY_WAIT');
  });

  // ----------------------------------------------------------
  // TIMER-012: pickup and served leave active/ready queues.
  // ----------------------------------------------------------

  await checkpoint('TIMER-012', async () => {
    for (const state of ['PICKED_UP', 'SERVED']) {
      mockRows = [{
        ...readyRow,
        item_status: state,
      }];

      await loadAt(page, 1500);

      await expect(
        page.getByText('Chưa có món', {
          exact: true,
        }),
      ).toBeVisible();

      await expect(
        page.getByTestId('kds-table-card'),
      ).toHaveCount(0);

      await openReady(page);

      await expect(
        page.getByText('Chưa có món', {
          exact: true,
        }),
      ).toBeVisible();

      await expect(
        page.getByTestId('kds-table-card'),
      ).toHaveCount(0);

      report.lifecycle_observations.push({
        item_status: state,
        queue_status: 'DONE',
        done_at: readyRow.done_at,
        active_card_count: 0,
        ready_card_count: 0,
        verdict: 'PASS',
      });
    }
  });

  // ----------------------------------------------------------
  // TIMER-013: two contexts with simulated clock offset.
  //
  // This is a diagnostic of current UI behavior.
  // PASS does not mean the server-clock policy is satisfied.
  // ----------------------------------------------------------

  await checkpoint('TIMER-013', async () => {
    mockFrame(480, 'WARNING');

    const second = await newPage();
    const page2 = second.page;

    try {
      // Both contexts initially agree with mock server time.
      await loadAt(page, 480);
      await loadAt(page2, 480);

      await verifyAll(page, 'WARNING', '8p', '8p');
      await verifyAll(page2, 'WARNING', '8p', '8p');

      const baselineIdentity = mockRows.map(row => ({
        id: row.id,
        order_item_id: row.order_item_id,
        order_id: row.order_id,
        status: row.status,
        item_status: row.item_status,
        priority: row.priority,
        eta_at: row.eta_at,
        elapsed_minutes: row.elapsed_minutes,
        sla_status: row.sla_status,
      }));

      // Server fixture stays fixed at 8 minutes.
      // Only browser Date changes.
      await loadAt(page, 480 - 300);
      await loadAt(page2, 480 + 300);

      await verifyAll(page, 'WARNING', '3p', '8p');
      await verifyAll(page2, 'WARNING', '13p', '8p');

      report.clock_observations.push(
        {
          context: 1,
          offset_minutes: -5,
          server_elapsed_minutes: 8,
          observed_queued_timer: '3p',
          observed_progress_timer: '8p',
          sla_status: 'WARNING',
          eta_unchanged: true,
        },
        {
          context: 2,
          offset_minutes: 5,
          server_elapsed_minutes: 8,
          observed_queued_timer: '13p',
          observed_progress_timer: '8p',
          sla_status: 'WARNING',
          eta_unchanged: true,
        },
      );

      await capture(page2, 'CLOCK_SKEW');

      // Restore both browser clocks and reload data.
      // This is explicit resync, not WebSocket reconnect.
      await loadAt(page, 480);
      await loadAt(page2, 480);

      await verifyAll(page, 'WARNING', '8p', '8p');
      await verifyAll(page2, 'WARNING', '8p', '8p');

      const afterIdentity = mockRows.map(row => ({
        id: row.id,
        order_item_id: row.order_item_id,
        order_id: row.order_id,
        status: row.status,
        item_status: row.item_status,
        priority: row.priority,
        eta_at: row.eta_at,
        elapsed_minutes: row.elapsed_minutes,
        sla_status: row.sla_status,
      }));

      check(
        same(baselineIdentity, afterIdentity),
        'MOCK_FIXTURE_IDENTITY_CHANGED',
      );

      report.clock_resync = {
        contexts: 2,
        method: 'CLOCK_RESTORE_AND_EXPLICIT_RELOAD',
        queued_timer_restored: true,
        progress_timer_restored: true,
        eta_unchanged: true,
        identities_unchanged: true,
        websocket_reconnect_tested: false,
      };

      report.findings.push({
        id: 'LDK-TIMER-CLIENT-CLOCK',
        status: 'NEEDS_CONTRACT_REVIEW',
        description:
          'QUEUED display differs by 10 minutes between ' +
          'clients with -5/+5 minute clock offsets. ' +
          'IN_PROGRESS, server SLA labels and ETA stay stable.',
        product_defect_confirmed: false,
        server_clock_policy_satisfied: false,
      });

      await capture(page, 'CLOCK_RESYNC');

      save();

    } finally {
      await second.context.close();
    }
  });

  await first.context.close();

} catch (error) {
  report.failure_reason = String(error.message);

  console.log(
    'Execution stopped:',
    report.failure_reason,
  );

} finally {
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

  report.passed = values.filter(
    value => value === 'PASS',
  ).length;

  report.failed = values.filter(
    value => value === 'FAIL',
  ).length;

  report.blocked = values.filter(
    value => value === 'BLOCKED',
  ).length;

  const expectedManifest =
    EXPECTED_SCREENSHOTS.map(
      label => `${prefix}_${label}.png`,
    );

  report.screenshot_manifest_matched =
    report.screenshots.length ===
      expectedManifest.length &&
    expectedManifest.every(name =>
      report.screenshots.includes(name) &&
      existsSync(resolve(DIR, name))
    );

  report.accepted =
    report.passed === 13 &&
    report.failed === 0 &&
    report.blocked === 0 &&
    !report.failure_reason &&
    report.boundary_observations.length === 36 &&
    report.lifecycle_observations.length === 4 &&
    report.clock_observations.length === 2 &&
    report.clock_resync?.identities_unchanged === true &&
    report.screenshot_manifest_matched &&
    report.external_requests_blocked === 0 &&
    report.unexpected_api_requests === 0 &&
    report.browser_write_attempts === 0 &&
    report.source_stable &&
    report.cleanup;

  save();

  console.log('');
  console.log('===== LDK-03B KDS TIMER REGRESSION RESULT =====');

  for (const [id, verdict] of Object.entries(report.results)) {
    console.log(`${id}: ${verdict}`);
  }

  console.log('PASS:', `${report.passed}/13`);
  console.log('FAIL:', report.failed);
  console.log('BLOCKED:', report.blocked);

  console.log(
    'Boundary observations:',
    `${report.boundary_observations.length}/36`,
  );

  console.log(
    'Lifecycle observations:',
    `${report.lifecycle_observations.length}/4`,
  );

  console.log(
    'Clock offset observations:',
    `${report.clock_observations.length}/2`,
  );

  console.log(
    'Clock resync:',
    report.clock_resync?.identities_unchanged ?? false,
  );

  console.log('Contract findings:', report.findings.length);
  console.log('WebSocket reconnect tested:', false);

  console.log('Browser write attempts:', report.browser_write_attempts);
  console.log('External requests blocked:', report.external_requests_blocked);
  console.log('Unexpected API requests:', report.unexpected_api_requests);
  console.log('Staging mutations:', report.staging_mutations);
  console.log('Server clock changes:', report.server_clock_changes);
  console.log('OS clock changes:', report.os_clock_changes);

  console.log(
    'Screenshots:',
    `${report.screenshots.length}/${EXPECTED_SCREENSHOTS.length}`,
  );

  console.log(
    'Screenshot manifest matched:',
    report.screenshot_manifest_matched,
  );

  console.log('Source stable:', report.source_stable);
  console.log('Cleanup:', report.cleanup);
  console.log('Failure reason:', report.failure_reason || 'NONE');
  console.log('Accepted:', report.accepted);
  console.log('Evidence:', output);

  process.exitCode = report.accepted ? 0 : 1;
}
