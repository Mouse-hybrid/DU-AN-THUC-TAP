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

const ORIGIN = 'http://127.0.0.1:41794';
const TOKEN = 'QA-LOCAL-DASH-KITCHEN-ONLY';

const MIDNIGHT = Date.parse('2026-12-08T17:00:00Z');
const NOW = Date.parse('2026-12-09T03:00:00Z');

const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const prefix = `LDK_DASH_KITCHEN_REGRESSION_${stamp}`;
const output = resolve(DIR, `${prefix}.json`);

mkdirSync(DIR, { recursive: true });

const stations = [
  {
    id: randomUUID(),
    name: 'QA Bep A',
    is_active: true,
  },
  {
    id: randomUUID(),
    name: 'QA Quay B',
    is_active: true,
  },
];

const staff = {
  id: randomUUID(),
  username: 'qa-kitchen-dashboard-local',
  full_name: 'QA Kitchen Dashboard',
  role: 'KITCHEN',
  outlet_id: randomUUID(),
  is_active: true,
  permissions: ['VIEW_KDS', 'KITCHEN_ACTION'],
};

const SHOTS = [
  'STATION_FILTER',
  'LIFECYCLE_COUNTERS',
  'MIDNIGHT_BOUNDARY',
  'PRIORITY_REFRESH',
  'RECALL_COUNTER',
  'REFIRE_HISTORY',
];

const report = {
  suite: 'LDK-04B Dashboard Kitchen',
  source_sha: SHA,
  environment: 'LOCAL_FRONTEND_MOCK_API',

  results: Object.fromEntries(
    Array.from({ length: 5 }, (_, i) => [
      `KITCHEN-${String(i + 6).padStart(3, '0')}`,
      'BLOCKED',
    ]),
  ),

  observations: [],
  findings: [],
  screenshots: [],
  errors: [],

  dashboard_requests: 0,
  queue_requests: [],

  external_requests_blocked: 0,
  unexpected_api_requests: 0,
  browser_write_attempts: 0,

  staging_mutations: 0,
  server_clock_changes: 0,
  os_clock_changes: 0,

  actual_backend_lifecycle_tested: false,
  actual_backend_period_boundary_tested: false,
  actual_backend_refire_tested: false,

  source_stable: false,
  cleanup: false,
  accepted: false,
};

let browser;
let context;
let page;

let frameRows = [];
let frameNow = NOW;

const iso = value => new Date(value).toISOString();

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

function makeRow(code, name, quantity, stationIndex) {
  return {
    id: randomUUID(),
    order_item_id: randomUUID(),
    order_id: randomUUID(),
    menu_item_id: randomUUID(),

    table_code: code,
    menu_item_name: name,
    quantity,

    station_id: stations[stationIndex].id,

    status: 'QUEUED',
    item_status: 'SENT',
    priority: 'NORMAL',

    queued_at: iso(NOW - 60000),
    started_at: null,
    done_at: null,

    prep_minutes: 15,
    suggested_start_at: iso(NOW - 60000),
    eta_at: iso(NOW + 14 * 60000),

    elapsed_minutes: 1,
    sla_status: 'NORMAL',

    note: null,
    image_url: null,
    modifiers: [],

    batch_count: 1,
    batch_quantity: quantity,
    batch_tables: [],
  };
}

const A = makeRow('QA-A', 'QA Pho', 1, 0);
const B = makeRow('QA-B', 'QA Nuoc', 3, 1);

function active(row, started) {
  const elapsed = (NOW - started) / 60000;

  return {
    ...row,
    status: 'IN_PROGRESS',
    item_status: 'PREPARING',
    started_at: iso(started),
    done_at: null,
    elapsed_minutes: Number(elapsed.toFixed(1)),

    sla_status:
      elapsed >= 15 ? 'CRITICAL' :
      elapsed >= 12 ? 'DELAYED' :
      elapsed >= 8 ? 'WARNING' : 'NORMAL',

    eta_at: iso(started + row.prep_minutes * 60000),
  };
}

function done(row, ended, duration, itemStatus = 'READY') {
  return {
    ...row,
    status: 'DONE',
    item_status: itemStatus,
    started_at: iso(ended - duration * 60000),
    done_at: iso(ended),
    elapsed_minutes: null,
    sla_status: 'NORMAL',
    eta_at: null,
  };
}

function frame(rows, now = NOW) {
  frameRows = rows.map(row => ({ ...row }));
  frameNow = now;
}

const count = rows => ({
  tickets: rows.length,
  quantity: rows.reduce((sum, row) => sum + row.quantity, 0),
});

const rank = {
  RUSH: 0,
  VIP: 1,
  ALLERGY: 2,
  NORMAL: 3,
};

function queueSort(a, b) {
  return rank[a.priority] - rank[b.priority] ||
    Date.parse(a.suggested_start_at || a.queued_at) -
      Date.parse(b.suggested_start_at || b.queued_at) ||
    Date.parse(a.queued_at) - Date.parse(b.queued_at);
}

function stationName(id) {
  return stations.find(s => s.id === id)?.name || '';
}

function lateMinutes(row) {
  return Math.max(
    0,
    Math.floor(
      (frameNow - Date.parse(row.started_at)) / 60000,
    ) - 12,
  );
}

// This fixture generator models the reviewed API contract.
// It is not an execution of the real backend.

function dashboard() {
  const dayStart =
    Math.floor((frameNow + 7 * 3600000) / 86400000) *
      86400000 - 7 * 3600000;

  const queued = frameRows.filter(
    row => row.status === 'QUEUED',
  );

  const progress = frameRows.filter(
    row => row.status === 'IN_PROGRESS',
  );

  const late = progress.filter(
    row => ['DELAYED', 'CRITICAL'].includes(row.sla_status),
  );

  const completed = frameRows.filter(
    row => row.status === 'DONE' &&
      Date.parse(row.done_at) >= dayStart,
  );

  const completedLate = completed.filter(
    row => Date.parse(row.done_at) -
      Date.parse(row.started_at) >= 12 * 60000,
  );

  const startNow = queued.filter(
    row => Date.parse(row.suggested_start_at) <= frameNow,
  ).sort(queueSort);

  const byStation = stations.map(station => ({
    station_id: station.id,
    station_name: station.name,

    queued: count(queued.filter(
      row => row.station_id === station.id,
    )),

    in_progress: count(progress.filter(
      row => row.station_id === station.id,
    )),

    late: count(late.filter(
      row => row.station_id === station.id,
    )),
  }));

  byStation.sort((a, b) =>
    (b.queued.tickets + b.in_progress.tickets) -
    (a.queued.tickets + a.in_progress.tickets) ||
    a.station_name.localeCompare(b.station_name),
  );

  return {
    view: 'kitchen',
    generated_at: iso(frameNow),
    waiter: null,
    cashier: null,

    kitchen: {
      queued: count(queued),
      in_progress: count(progress),
      workload: count([...queued, ...progress]),
      late_in_progress: count(late),
      start_now: count(startNow),
      done_today: count(completed),
      late_done_today: count(completedLate),
      late_after_minutes: 12,

      by_station: byStation,

      start_now_list: startNow.map(row => ({
        queue_id: row.id,
        table_code: row.table_code,
        menu_item_name: row.menu_item_name,
        image_url: null,
        quantity: row.quantity,
        station_name: stationName(row.station_id),
        priority: row.priority,
        overdue_minutes: Math.max(
          0,
          Math.floor(
            (frameNow -
              Date.parse(row.suggested_start_at)) / 60000,
          ),
        ),
      })),

      late_list: late
        .sort((a, b) =>
          Date.parse(a.started_at) - Date.parse(b.started_at),
        )
        .map(row => ({
          queue_id: row.id,
          table_code: row.table_code,
          menu_item_name: row.menu_item_name,
          image_url: null,
          quantity: row.quantity,
          station_name: stationName(row.station_id),
          started_at: row.started_at,
          late_minutes: lateMinutes(row),
        })),

      top_queued_dishes: [],
    },
  };
}

function kpi(label) {
  return page.locator('.nova-stat-card').filter({
    has: page.getByText(label, { exact: true }),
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

async function counters(queued, progress, completed, late, startNow) {
  const expected = [
    ['Đang chờ', queued],
    ['Đang nấu', progress],
    ['Xong hôm nay', completed],
    ['Đang trễ', late],
    ['Cần bắt đầu ngay', startNow],
  ];

  for (const [label, value] of expected) {
    await expect(
      kpi(label).locator('strong'),
    ).toHaveText(String(value));
  }

  report.observations.push({
    type: 'COUNTERS',
    mock_time: iso(frameNow),
    queued,
    in_progress: progress,
    done_today: completed,
    late,
    start_now: startNow,
    verdict: 'PASS',
  });

  save();
}

async function load() {
  await page.goto(`${ORIGIN}/dashboard`);

  await expect(
    page.getByRole('heading', {
      name: 'Bếp',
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

function detailHref(row) {
  return `/kitchen/orders/${row.order_id}/items/${row.order_item_id}`;
}

async function verifyQueue(expectedRows) {
  const links = page.locator('.nova-kds-detail-link');

  await expect(links).toHaveCount(expectedRows.length);

  await expect.poll(
    () => links.evaluateAll(
      elements => elements.map(
        element => element.getAttribute('href'),
      ),
    ),
  ).toEqual(expectedRows.map(detailHref));
}

// ============================================================
// LOCAL MOCK TRANSPORT: ALL REQUESTS INTERCEPTED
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

    if (!['GET', 'HEAD'].includes(method)) {
      report.browser_write_attempts++;
      return route.abort();
    }

    if (path.startsWith('/api/')) {
      if (path === '/api/v1/auth/me') {
        return json(staff);
      }

      if (
        path === '/api/v1/dashboard' &&
        url.searchParams.get('view') === 'kitchen'
      ) {
        report.dashboard_requests++;
        return json(dashboard());
      }

      if (path === '/api/v1/kitchen/stations') {
        return json(stations);
      }

      if (path === '/api/v1/kitchen/queue') {
        const station = url.searchParams.get('station_id');

        const ready = url.searchParams
          .getAll('item_status').includes('READY');

        const delayed =
          url.searchParams.get('delayed_only') === 'true';

        const selected = frameRows.filter(row => {
          if (station && row.station_id !== station) {
            return false;
          }

          if (ready) {
            return row.status === 'DONE' &&
              row.item_status === 'READY';
          }

          if (!['QUEUED', 'IN_PROGRESS'].includes(row.status)) {
            return false;
          }

          return !delayed ||
            ['DELAYED', 'CRITICAL'].includes(row.sla_status);
        }).sort(queueSort);

        report.queue_requests.push({
          station_id: station || null,
          delayed_only: delayed,
          ready_only: ready,
          returned_ticket_ids: selected.map(row => row.id),
        });

        return json(selected);
      }

      report.unexpected_api_requests++;

      return json({
        detail: 'Unexpected local mock API',
      }, 404);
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
  // KITCHEN-006: station load and KDS station filtering.
  // ----------------------------------------------------------

  await checkpoint('KITCHEN-006', async () => {
    frame([A, B]);

    await load();
    await counters(2, 0, 0, 0, 2);

    const stationBlock = block('Tải theo trạm');

    await expect(
      stationBlock.locator('.nova-dash-meter'),
    ).toHaveCount(2);

    for (const [station, quantity] of [
      [stations[0], 1],
      [stations[1], 3],
    ]) {
      const meter = stationBlock
        .locator('.nova-dash-meter')
        .filter({
          has: page.getByText(station.name, {
            exact: true,
          }),
        });

      await expect(meter).toContainText(
        `1 phiếu · ${quantity} phần`,
      );
    }

    await kpi('Đang chờ').click();

    await expect(page).toHaveURL(`${ORIGIN}/kitchen`);

    await verifyQueue([A, B]);

    const filter = page.locator('#nova-station-filter');

    await filter.selectOption(stations[0].id);
    await verifyQueue([A]);

    await filter.selectOption(stations[1].id);
    await verifyQueue([B]);

    for (const [station, row] of [
      [stations[0], A],
      [stations[1], B],
    ]) {
      check(
        report.queue_requests.some(request =>
          request.station_id === station.id &&
          request.returned_ticket_ids.length === 1 &&
          request.returned_ticket_ids[0] === row.id
        ),
        'STATION_REQUEST_SCOPE_MISMATCH',
      );
    }

    await capture('STATION_FILTER');

    report.findings.push({
      testcase: 'QA-DASH-006',
      coverage: 'BRANCH_ONLY',
      dashboard_station_filter: false,
      kds_station_filter_verified: true,
    });
  });

  // ----------------------------------------------------------
  // KITCHEN-007: ticket count versus quantity.
  // Both items belong to one order.
  // ----------------------------------------------------------

  await checkpoint('KITCHEN-007', async () => {
    const sameOrderB = {
      ...B,
      order_id: A.order_id,
      table_code: A.table_code,
    };

    frame([A, sameOrderB]);

    await load();
    await counters(2, 0, 0, 0, 2);

    await expect(kpi('Đang chờ'))
      .toContainText('2 phiếu · 4 phần');

    const cooking = active(A, NOW - 60000);

    frame([cooking, sameOrderB]);

    await refresh();
    await counters(1, 1, 0, 0, 1);

    await expect(kpi('Đang chờ'))
      .toContainText('1 phiếu · 3 phần');

    await expect(kpi('Đang nấu'))
      .toContainText('1 phiếu · 1 phần');

    frame([done(cooking, NOW, 1), sameOrderB]);

    await refresh();
    await counters(1, 0, 1, 0, 1);

    await capture('LIFECYCLE_COUNTERS');

    report.observations.push({
      type: 'LIFECYCLE',
      quantities: [1, 3],
      one_order: true,
      lifecycle: ['SENT', 'PREPARING', 'READY'],
      source: 'MOCK_SNAPSHOTS',
      verdict: 'PASS',
    });
  });

  // ----------------------------------------------------------
  // KITCHEN-008: period snapshots at VN midnight.
  // No actual backend clock is modified.
  // ----------------------------------------------------------

  await checkpoint('KITCHEN-008', async () => {
    const historical = done(
      A, MIDNIGHT - 1000, 15, 'SERVED',
    );

    const exact = done(
      B, MIDNIGHT, 12,
    );

    const later = done(
      makeRow('QA-C', 'QA Dish C', 1, 0),
      MIDNIGHT + 1000,
      11,
      'SERVED',
    );

    frame([historical], MIDNIGHT - 1000);

    await load();
    await counters(0, 0, 1, 0, 0);

    await expect(kpi('Xong hôm nay'))
      .toContainText('1 phiếu trễ');

    frame([historical, exact], MIDNIGHT);

    await refresh();
    await counters(0, 0, 1, 0, 0);

    await expect(kpi('Xong hôm nay'))
      .toContainText('1 phiếu trễ');

    frame(
      [historical, exact, later],
      MIDNIGHT + 1000,
    );

    await refresh();
    await counters(0, 0, 2, 0, 0);

    await expect(kpi('Xong hôm nay'))
      .toContainText('1 phiếu trễ');

    await expect(page.getByText(
      'Hôm nay tính từ 00:00 giờ Việt Nam',
      { exact: true },
    )).toBeVisible();

    // Active late ticket is a subset of IN_PROGRESS.
    const delayed = active(
      makeRow('QA-D', 'QA Late Dish', 2, 0),
      NOW - 12 * 60000,
    );

    frame([historical, exact, later, delayed]);

    await refresh();
    await counters(0, 1, 2, 1, 0);

    await expect(kpi('Đang trễ'))
      .toContainText('1 phiếu · 2 phần');

    await expect(block('Món đang trễ'))
      .toContainText('QA Late Dish × 2');

    await capture('MIDNIGHT_BOUNDARY');

    report.findings.push({
      testcase: 'QA-DASH-008',
      coverage: 'BRANCH_ONLY',
      timezone: 'Asia/Ho_Chi_Minh',
      server_clock_changed: false,
      backend_period_boundary_tested: false,
    });
  });

  // ----------------------------------------------------------
  // KITCHEN-009: updated urgency and correct KDS item.
  // ----------------------------------------------------------

  await checkpoint('KITCHEN-009', async () => {
    const first = {
      ...A,
      queued_at: iso(NOW - 120000),
      suggested_start_at: iso(NOW - 120000),
    };

    frame([first, B]);

    await load();
    await counters(2, 0, 0, 0, 2);

    const start = block('Cần bắt đầu ngay');

    await expect(
      start.locator('li').nth(0),
    ).toContainText('QA Pho');

    const rush = {
      ...B,
      priority: 'RUSH',
    };

    frame([first, rush]);

    await refresh();

    await expect(
      start.locator('li').nth(0),
    ).toContainText('QA Nuoc');

    await expect(
      start.locator('li').nth(0),
    ).toContainText('Gấp');

    await expect(
      start.locator('li').nth(1),
    ).toContainText('QA Pho');

    const target = start.locator('li').nth(0).locator('a');

    await expect(target).toHaveAttribute(
      'href', '/kitchen',
    );

    await capture('PRIORITY_REFRESH');

    await target.click();

    await expect(page).toHaveURL(`${ORIGIN}/kitchen`);

    await verifyQueue([rush, first]);

    await expect(
      page.getByTestId('kds-table-card').first()
        .getByTestId('kds-priority'),
    ).toHaveText('Gấp');

    report.findings.push({
      id: 'LDK-DASH-KITCHEN-PRIORITY-LINK',
      testcase: 'QA-DASH-009',
      status: 'NEEDS_CONTRACT_REVIEW',
      priority_refresh_verified: true,
      target_item_present: true,
      actual_link: '/kitchen',
      dedicated_item_deep_link: false,
    });
  });

  // ----------------------------------------------------------
  // KITCHEN-010: recall/refire snapshot characterization.
  // ----------------------------------------------------------

  await checkpoint('KITCHEN-010', async () => {
    const completed = done(
      A, NOW - 60000, 10,
    );

    frame([completed]);

    await load();
    await counters(0, 0, 1, 0, 0);

    // Recall reuses the original ticket identity.
    const recalled = {
      ...active(
        A, Date.parse(completed.started_at),
      ),
      id: completed.id,
    };

    frame([recalled]);

    await refresh();
    await counters(0, 1, 0, 0, 0);

    check(
      recalled.id === completed.id,
      'RECALL_TICKET_ID_CHANGED',
    );

    await capture('RECALL_COUNTER');

    const oldDone = done(
      recalled, NOW, 11, 'SERVED',
    );

    frame([oldDone]);

    await refresh();
    await counters(0, 0, 1, 0, 0);

    // Refire creates a new ticket for the same item.
    const refired = {
      ...A,
      id: randomUUID(),
      item_status: 'REFIRED',
      priority: 'RUSH',
      queued_at: iso(NOW),
      suggested_start_at: iso(NOW),
      eta_at: iso(NOW + 15 * 60000),
    };

    frame([oldDone, refired]);

    await refresh();
    await counters(1, 0, 1, 0, 1);

    const refireDone = done(
      refired, NOW + 10 * 60000, 10,
    );

    frame(
      [oldDone, refireDone],
      NOW + 10 * 60000,
    );

    await refresh();
    await counters(0, 0, 2, 0, 0);

    check(
      new Set(frameRows.map(row => row.id)).size === 2 &&
      new Set(frameRows.map(row => row.order_item_id)).size === 1,
      'REFIRE_FIXTURE_IDENTITY_MISMATCH',
    );

    await capture('REFIRE_HISTORY');

    report.findings.push({
      id: 'LDK-DASH-KITCHEN-REFIRE-COUNT',
      testcase: 'QA-DASH-010',
      status: 'NEEDS_CONTRACT_REVIEW',
      unique_order_items: 1,
      completed_tickets: 2,
      active_tickets: 0,
      actual_backend_refire_tested: false,
      contract: 'RFI-LDK-11',
    });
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
    report.findings.length === 4 &&
    report.external_requests_blocked === 0 &&
    report.unexpected_api_requests === 0 &&
    report.browser_write_attempts === 0 &&
    report.screenshot_manifest_matched &&
    report.source_stable &&
    report.cleanup;

  save();

  console.log('');
  console.log('===== LDK-04B DASHBOARD KITCHEN RESULT =====');

  for (const [id, verdict] of Object.entries(report.results)) {
    console.log(`${id}: ${verdict}`);
  }

  console.log('PASS:', `${report.passed}/5`);
  console.log('FAIL:', report.failed);
  console.log('BLOCKED:', report.blocked);

  console.log('Contract findings:', report.findings.length);
  console.log('Actual backend lifecycle tested:', false);
  console.log('Actual backend period boundary tested:', false);
  console.log('Actual backend refire tested:', false);

  console.log('External requests blocked:', report.external_requests_blocked);
  console.log('Unexpected API requests:', report.unexpected_api_requests);
  console.log('Browser write attempts:', report.browser_write_attempts);
  console.log('Staging mutations:', report.staging_mutations);
  console.log('Server clock changes:', report.server_clock_changes);
  console.log('OS clock changes:', report.os_clock_changes);

  console.log('Screenshots:', `${report.screenshots.length}/${SHOTS.length}`);
  console.log('Screenshot manifest matched:', report.screenshot_manifest_matched);
  console.log('Source stable:', report.source_stable);
  console.log('Cleanup:', report.cleanup);
  console.log('Failure reason:', report.failure_reason || 'NONE');
  console.log('Accepted:', report.accepted);
  console.log('Evidence:', output);

  process.exitCode = report.accepted ? 0 : 1;
}
