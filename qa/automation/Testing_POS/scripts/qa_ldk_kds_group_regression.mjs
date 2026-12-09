import { chromium, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { existsSync, statSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import { execFileSync } from 'node:child_process';

const SHA = '4fc4d7ae2e024ed296508e7e53b092e4d3c16955';
const WORKTREE = 'D:/POS_FRONTEND_QA_4fc4d7ae';
const DIST = resolve(WORKTREE, 'frontend/dist');
const DIR = 'D:/POS_SYSTEM_QA/evidence/AFG_POS';

const ORIGIN = 'http://127.0.0.1:41789';
const TOKEN = 'QA-LOCAL-KDS-GROUP-ONLY';

const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const prefix = `LDK_KDS_GROUP_REGRESSION_${stamp}`;
const output = resolve(DIR, `${prefix}.json`);

mkdirSync(DIR, { recursive: true });

const staff = {
  id: randomUUID(),
  username: 'qa-kitchen-local',
  full_name: 'QA Local Kitchen',
  role: 'KITCHEN',
  outlet_id: randomUUID(),
  is_active: true,
  permissions: ['VIEW_KDS', 'KITCHEN_ACTION'],
};

const STATION_1 = randomUUID();
const STATION_2 = randomUUID();

const stations = [
  {
    id: STATION_1,
    name: 'QA Station 1',
    is_active: true,
  },
  {
    id: STATION_2,
    name: 'QA Station 2',
    is_active: true,
  },
];

const ORDER_1 = randomUUID();
const ORDER_2 = randomUUID();
const ORDER_3 = randomUUID();

const now = Date.now();

function makeRow({
  table,
  order,
  name,
  priority,
  quantity,
  station,
  prep,
  offset,
}) {
  return {
    id: randomUUID(),
    order_item_id: randomUUID(),
    order_id: order,
    table_code: table,
    station_id: station,
    menu_item_id: randomUUID(),
    menu_item_name: name,
    quantity,
    prep_minutes: prep,
    priority,
    status: 'QUEUED',
    item_status: 'SENT',
    sla_status: 'NORMAL',
    queued_at: new Date(now - offset).toISOString(),
    suggested_start_at: new Date(now).toISOString(),
    eta_at: new Date(now + prep * 60000).toISOString(),
    started_at: null,
    done_at: null,
    elapsed_minutes: 0,
    image_url: null,
    note: null,
    modifiers: [],
    batch_count: 1,
    batch_quantity: quantity,
    batch_tables: [],
  };
}

const fixture = [
  makeRow({
    table: 'QA-A',
    order: ORDER_1,
    name: 'Pho',
    priority: 'RUSH',
    quantity: 2,
    station: STATION_1,
    prep: 34,
    offset: 3000,
  }),
  makeRow({
    table: 'QA-B',
    order: ORDER_3,
    name: 'Com chien',
    priority: 'VIP',
    quantity: 1,
    station: STATION_1,
    prep: 8,
    offset: 2000,
  }),
  makeRow({
    table: 'QA-A',
    order: ORDER_2,
    name: 'Cha gio',
    priority: 'ALLERGY',
    quantity: 1,
    station: STATION_1,
    prep: 15,
    offset: 1000,
  }),
  makeRow({
    table: 'QA-A',
    order: ORDER_2,
    name: 'Nuoc ep',
    priority: 'NORMAL',
    quantity: 3,
    station: STATION_2,
    prep: 3,
    offset: 0,
  }),
];

const report = {
  suite: 'LDK-02D KDS Group-by-table',
  source_sha: SHA,
  environment: 'LOCAL_FRONTEND_MOCK_API',
  results: Object.fromEntries(
    Array.from({ length: 8 }, (_, i) => [
      `KDS-GROUP-${String(i + 1).padStart(3, '0')}`,
      'BLOCKED',
    ]),
  ),
  screenshots: [],
  scenarios: [],
  errors: [],
  external_requests_blocked: 0,
  unexpected_api_requests: 0,
  staging_mutations: 0,
  source_stable: false,
  cleanup: false,
  priority_header_review: null,
  accepted: false,
};

let browser;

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

function record(id, verdict, reason = null) {
  report.results[id] = verdict;

  if (reason) {
    report.errors.push({ id, reason });
  }

  console.log(`${id}: ${verdict}`);
  save();
}

async function checkpoint(id, fn) {
  try {
    await fn();
    record(id, 'PASS');
  } catch (error) {
    record(id, 'FAIL', String(error.message));
  }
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

async function capture(page, label) {
  const filename = `${prefix}_${label}.png`;

  await page.locator('main').screenshot({
    path: resolve(DIR, filename),
    animations: 'disabled',
  });

  report.screenshots.push(filename);
  save();
}

const card = (page, table) =>
  page.getByTestId('kds-table-card').filter({
    has: page.locator('.nova-kds-table').filter({
      hasText: table,
    }),
  });

const rowKey = row =>
  `${row.order_id}/${row.order_item_id}`;

const callKey = call =>
  `${call.order_id}/${call.item_id}`;

function sameList(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

async function setupScenario(label, rejectItem = null) {
  const rows = structuredClone(fixture);
  const calls = [];

  const scenario = {
    label,
    calls,
    queue_requests: [],
    initial_rows: rows.map(row => ({
      id: row.id,
      order_id: row.order_id,
      item_id: row.order_item_id,
      table: row.table_code,
      quantity: row.quantity,
      station: row.station_id,
      priority: row.priority,
    })),
  };

  report.scenarios.push(scenario);

  const context = await browser.newContext({
    serviceWorkers: 'block',
    viewport: { width: 1440, height: 1000 },
    timezoneId: 'Asia/Ho_Chi_Minh',
  });

  check(
    typeof context.routeWebSocket === 'function',
    'WEBSOCKET_GUARD_UNAVAILABLE',
  );

  // No WebSocket connection is forwarded.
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

  // All HTTP responses are fulfilled by the test harness.
  // No route.continue() or route.fetch() is used.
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
      if (
        method === 'GET' &&
        path === '/api/v1/auth/me'
      ) {
        return json(staff);
      }

      if (
        method === 'GET' &&
        path === '/api/v1/kitchen/stations'
      ) {
        return json(stations);
      }

      if (
        method === 'GET' &&
        path === '/api/v1/kitchen/queue'
      ) {
        const station = url.searchParams.get('station_id');
        const ready = url.searchParams
          .getAll('item_status')
          .includes('READY');

        scenario.queue_requests.push({
          station_id: station,
          ready,
        });

        const selected = rows.filter(row =>
          (!station || row.station_id === station) &&
          (ready
            ? row.item_status === 'READY'
            : row.item_status !== 'READY')
        );

        return json(selected);
      }

      const action = path.match(
        /^\/api\/v1\/orders\/([^/]+)\/items\/([^/]+)\/mark-ready$/,
      );

      if (method === 'POST' && action) {
        const [, orderId, itemId] = action;

        const row = rows.find(
          value =>
            value.order_id === orderId &&
            value.order_item_id === itemId,
        );

        if (!row) {
          report.unexpected_api_requests++;

          return json({
            detail: 'Unknown fixture item',
          }, 404);
        }

        const key = req.headers()['idempotency-key'];

        const call = {
          order_id: orderId,
          item_id: itemId,
          table: row.table_code,
          station: row.station_id,
          has_idempotency_key: Boolean(key),
          key: key || null,
          status: null,
        };

        calls.push(call);

        // A delayed response exposes repeated-click behavior.
        await new Promise(resolve => setTimeout(resolve, 350));

        if (itemId === rejectItem) {
          call.status = 409;

          return json({
            detail: 'QA injected item conflict',
          }, 409);
        }

        if (row.item_status === 'READY') {
          call.status = 409;

          return json({
            detail: 'Duplicate mock update',
          }, 409);
        }

        row.item_status = 'READY';
        row.status = 'DONE';
        row.done_at = new Date().toISOString();

        call.status = 200;

        return json({
          id: itemId,
          status: 'READY',
        });
      }

      report.unexpected_api_requests++;

      return json({
        detail: 'Unexpected mock API request',
      }, 404);
    }

    if (!['GET', 'HEAD'].includes(method)) {
      report.unexpected_api_requests++;
      return route.abort();
    }

    // Serve the real compiled frontend from disk.
    const file = resolve(DIST, `.${decodeURIComponent(path)}`);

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

    if (
      req.resourceType() === 'document' &&
      !path.startsWith('/api/')
    ) {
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

  await page.goto(`${ORIGIN}/kitchen`);

  await expect(
    page.getByTestId('kds-table-card'),
  ).toHaveCount(2, { timeout: 15000 });

  return {
    context,
    page,
    rows,
    calls,
    scenario,
  };
}

async function closeScenario(s) {
  s.scenario.final_rows = s.rows.map(row => ({
    id: row.id,
    item_id: row.order_item_id,
    table: row.table_code,
    status: row.status,
    item_status: row.item_status,
  }));

  // Store only the key-presence and uniqueness evidence.
  s.scenario.unique_request_keys = new Set(
    s.calls.map(call => call.key),
  ).size;

  for (const call of s.calls) {
    delete call.key;
  }

  await s.context.close();
  save();
}

try {
  check(sourceClean(), 'BLOCKED_SOURCE_SHA_OR_DIRTY');

  check(
    existsSync(resolve(DIST, 'index.html')),
    'BLOCKED_FRONTEND_BUILD_MISSING',
  );

  browser = await chromium.launch({
    headless: false,
  });

  // ==========================================================
  // SCENARIO 1: GROUPING, QUANTITY, PRIORITY, WHOLE-TABLE ACTION
  // ==========================================================

  let s = await setupScenario('GROUP_AND_COMPLETE');

  try {
    const { page, rows, calls } = s;

    const a = card(page, 'QA-A');
    const b = card(page, 'QA-B');

    await checkpoint('KDS-GROUP-001', async () => {
      await expect(a).toHaveCount(1);

      await expect(
        a.locator('.nova-kds-item'),
      ).toHaveCount(3);

      await expect(
        a.locator('.nova-kds-order-code'),
      ).toHaveText('2 đơn');
    });

    await checkpoint('KDS-GROUP-002', async () => {
      await expect(b).toHaveCount(1);

      await expect(
        b.locator('.nova-kds-item'),
      ).toHaveCount(1);

      await expect(b).toContainText('Com chien');
      await expect(a).not.toContainText('Com chien');
    });

    await checkpoint('KDS-GROUP-003', async () => {
      await expect(a).toContainText('2× Pho');
      await expect(a).toContainText('1× Cha gio');
      await expect(a).toContainText('3× Nuoc ep');

      await expect(
        a.getByRole('button', {
          name: 'Món xong bàn QA-A',
          exact: true,
        }),
      ).toContainText('6 món');
    });

    await checkpoint('KDS-GROUP-007', async () => {
      const order = await page.locator(
        '.nova-kds-table',
      ).allTextContents();

      const actual = order.map(
        text => text.replace(/^Bàn\s*/, '').trim(),
      );

      check(
        sameList(actual, ['QA-A', 'QA-B']),
        'GROUP_ORDER_MISMATCH',
      );

      const actualHeader = await a.getByTestId(
        'kds-priority',
      ).innerText();

      report.priority_header_review = {
        queue_highest_priority: 'RUSH',
        actual_header_label: actualHeader,
        matches_queue_highest: actualHeader === 'Gấp',
        status: actualHeader === 'Gấp'
          ? 'MATCH'
          : 'NEEDS_CONTRACT_REVIEW',
      };

      save();

      // Group ordering is asserted separately from
      // the unconfirmed header badge policy.
    });

    await capture(page, 'GROUPED_BEFORE_ACTION');

    // Real mouse clicks while the first response is delayed.
    const button = a.getByRole('button', {
      name: 'Món xong bàn QA-A',
      exact: true,
    });

    const box = await button.boundingBox();

    check(box, 'ACTION_BUTTON_NOT_VISIBLE');

    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;

    await page.mouse.click(x, y);
    await page.mouse.click(x, y);

    await checkpoint('KDS-GROUP-004', async () => {
      await expect(a).toHaveCount(0, {
        timeout: 15000,
      });

      await expect(b).toHaveCount(1);

      const expected = fixture
        .filter(row => row.table_code === 'QA-A')
        .map(rowKey);

      check(
        sameList(calls.map(callKey), expected),
        'WRONG_ORDER_OR_ITEM_ID',
      );

      check(
        calls.every(call => call.status === 200),
        'MOCK_UPDATE_FAILED',
      );

      check(
        rows.filter(row => row.table_code === 'QA-A')
          .every(row => row.item_status === 'READY'),
        'OWNED_TABLE_NOT_READY',
      );

      check(
        rows.find(row => row.table_code === 'QA-B')
          .item_status === 'SENT',
        'OTHER_TABLE_CHANGED',
      );
    });

    await checkpoint('KDS-GROUP-005', async () => {
      check(calls.length === 3, 'DUPLICATE_ACTION_CALL');

      check(
        new Set(calls.map(callKey)).size === 3,
        'DUPLICATE_ITEM_REQUEST',
      );

      check(
        calls.every(call => call.has_idempotency_key) &&
        new Set(calls.map(call => call.key)).size === 3,
        'IDEMPOTENCY_KEYS_INVALID',
      );
    });

    await page.getByRole('tab', {
      name: 'Sẵn sàng',
      exact: true,
    }).click();

    await expect(a.locator('.nova-kds-item'))
      .toHaveCount(3);

    await expect(b).toHaveCount(0);

    await expect(
      a.getByRole('button', {
        name: 'Món xong bàn QA-A',
        exact: true,
      }),
    ).toHaveCount(0);

    await capture(page, 'GROUPED_READY');

  } finally {
    await closeScenario(s);
  }

  // ==========================================================
  // SCENARIO 2: PARTIAL FAILURE
  // ==========================================================

  const rejected = fixture[2].order_item_id;

  s = await setupScenario('PARTIAL_409', rejected);

  try {
    const { page, rows, calls } = s;

    await checkpoint('KDS-GROUP-006', async () => {
      const a = card(page, 'QA-A');

      await a.getByRole('button', {
        name: 'Món xong bàn QA-A',
        exact: true,
      }).click();

      await expect(
        page.getByText(
          /Đã xong 1 món, còn lại chưa cập nhật/,
        ),
      ).toBeVisible({ timeout: 15000 });

      await expect(
        a.locator('.nova-kds-item'),
      ).toHaveCount(2);

      check(
        calls.length === 2 &&
        calls[0].status === 200 &&
        calls[1].status === 409 &&
        calls[1].item_id === rejected,
        'PARTIAL_FAILURE_SEQUENCE_MISMATCH',
      );

      check(
        rows[0].item_status === 'READY' &&
        rows[1].item_status === 'SENT' &&
        rows[2].item_status === 'SENT' &&
        rows[3].item_status === 'SENT',
        'PARTIAL_FAILURE_STATE_MISMATCH',
      );

      await expect(
        a.getByRole('button', {
          name: 'Món xong bàn QA-A',
          exact: true,
        }),
      ).toBeEnabled();

      await capture(page, 'PARTIAL_CONFLICT');
    });

  } finally {
    await closeScenario(s);
  }

  // ==========================================================
  // SCENARIO 3: STATION FILTER ISOLATION
  // ==========================================================

  s = await setupScenario('STATION_ISOLATION');

  try {
    const { page, rows, calls } = s;

    await checkpoint('KDS-GROUP-008', async () => {
      const a = card(page, 'QA-A');

      await page.locator('#nova-station-filter')
        .selectOption(STATION_1);

      await expect(
        a.locator('.nova-kds-item'),
      ).toHaveCount(2);

      await expect(a).not.toContainText('Nuoc ep');

      await a.getByRole('button', {
        name: 'Món xong bàn QA-A',
        exact: true,
      }).click();

      await expect(a).toHaveCount(0, {
        timeout: 15000,
      });

      check(
        calls.length === 2 &&
        calls.every(call =>
          call.table === 'QA-A' &&
          call.station === STATION_1 &&
          call.status === 200
        ),
        'OUTSIDE_STATION_MUTATION',
      );

      check(
        rows[3].item_status === 'SENT' &&
        rows[1].item_status === 'SENT',
        'FOREIGN_FIXTURE_STATE_CHANGED',
      );

      await page.locator('#nova-station-filter')
        .selectOption(STATION_2);

      await expect(
        a.locator('.nova-kds-item'),
      ).toHaveCount(1);

      await expect(a).toContainText('Nuoc ep');

      await capture(page, 'STATION_ISOLATION');
    });

  } finally {
    await closeScenario(s);
  }

} catch (error) {
  report.failure_reason = String(error.message);
  console.log('Runner stopped:', report.failure_reason);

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

  report.accepted =
    report.passed === 8 &&
    report.failed === 0 &&
    report.blocked === 0 &&
    !report.failure_reason &&
    report.external_requests_blocked === 0 &&
    report.unexpected_api_requests === 0 &&
    report.source_stable &&
    report.cleanup;

  save();

  console.log('');
  console.log('===== LDK-02D KDS GROUP REGRESSION RESULT =====');

  for (const [id, verdict] of Object.entries(report.results)) {
    console.log(`${id}: ${verdict}`);
  }

  console.log('PASS:', `${report.passed}/8`);
  console.log('FAIL:', report.failed);
  console.log('BLOCKED:', report.blocked);
  console.log(
    'Priority header review:',
    report.priority_header_review?.status ?? 'NOT_TESTED',
  );
  console.log('External requests blocked:', report.external_requests_blocked);
  console.log('Unexpected API requests:', report.unexpected_api_requests);
  console.log('Staging mutations:', report.staging_mutations);
  console.log('Screenshots:', report.screenshots.length);
  console.log('Source stable:', report.source_stable);
  console.log('Cleanup:', report.cleanup);
  console.log('Accepted:', report.accepted);
  console.log('Evidence:', output);

  process.exitCode = report.accepted ? 0 : 1;
}
