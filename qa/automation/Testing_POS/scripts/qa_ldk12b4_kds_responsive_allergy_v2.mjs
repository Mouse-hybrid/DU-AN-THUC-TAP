import { chromium, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { existsSync, statSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import { execFileSync } from 'node:child_process';

const SHA = '9aedf44e5e74bae513e1ff87cd7f7715adfce75f';
const WORKTREE = 'D:/POS_FRONTEND_QA_9aedf44e';
const DIST = resolve(WORKTREE, 'frontend/dist');
const DIR = 'D:/POS_SYSTEM_QA/evidence/AFG_POS';

const ORIGIN = 'http://127.0.0.1:41814';
const TOKEN = 'QA-LOCAL-KDS-GROUP-ONLY';

const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const prefix = `LDK12B4V2_KDS_RESPONSIVE_ALLERGY_${stamp}`;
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

async function setupScenario(label, rejectItem = null, viewport = { width: 1440, height: 1000 }) {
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
    viewport,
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

    if (path.startsWith('/api/')) { if (!['GET','HEAD'].includes(method)) { report.unexpected_api_requests++; return route.abort(); }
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

      if (method === 'POST' && action) { return route.abort();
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



report.suite = 'LDK-12B.4 V2 KDS Actionability';
report.qa_sha = execFileSync(
  'git', ['rev-parse', 'HEAD'],
  { encoding: 'utf8' }
).trim();

report.results = {};
report.viewport_results = [];
report.findings = [];
report.full_case_passed = false;
report.partial_cases = ['QA-KDS-020'];
report.coverage = 'LOCAL_KDS_RESPONSIVE_ALLERGY';

const allergyNote =
  'DỊ ỨNG ĐẬU PHỘNG. Không sử dụng đậu phộng hoặc dầu đậu phộng. ' +
  'Kiểm tra toàn bộ nguyên liệu, sử dụng dụng cụ chế biến riêng. ' +
  'Không dùng chung chảo, dao hoặc thớt với món chứa chất gây dị ứng. ' +
  'Thông báo nhân viên phục vụ trước khi mang món ra bàn.';

fixture[2].note = allergyNote;

const profiles = [
  { name: 'mobile', width: 375, height: 812 },
  { name: 'tablet', width: 768, height: 1024 },
  { name: 'desktop', width: 1366, height: 768 },
];

for (let i = 1; i <= 9; i++) {
  report.results[`KR-${String(i).padStart(3, '0')}`] = 'BLOCKED';
}

function id(index, offset) {
  return `KR-${String(index * 3 + offset).padStart(3, '0')}`;
}

async function keyboardReach(page, locator) {
  await page.evaluate(() => {
    document.activeElement?.blur();
  });

  for (let i = 1; i <= 60; i++) {
    await page.keyboard.press('Tab');

    if (await locator.evaluate(
      el => el === document.activeElement
    )) {
      return i;
    }
  }

  throw new Error('KEYBOARD_TARGET_UNREACHABLE');
}

async function geometry(locator) {
  await locator.scrollIntoViewIfNeeded();

  return locator.evaluate(el => {
    const b = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    const range = document.createRange();
    range.selectNodeContents(el);

    const rects = [...range.getClientRects()]
      .filter(r => r.width > 0 && r.height > 0);

    const tolerance = 2;

    const textFits = rects.every(r =>
      r.left >= b.left - tolerance &&
      r.right <= b.right + tolerance &&
      r.top >= b.top - tolerance &&
      r.bottom <= b.bottom + tolerance
    );

    return {
      width: Math.round(b.width),
      height: Math.round(b.height),
      font_size: style.fontSize,
      horizontal_overflow:
        el.scrollWidth > el.clientWidth + tolerance,
      text_fits_element: textFits,
      in_horizontal_viewport:
        b.left >= -tolerance &&
        b.right <= innerWidth + tolerance,
      document_width:
        document.documentElement.scrollWidth,
      viewport_width: innerWidth,
    };
  });
}

try {
  check(sourceClean(), 'SOURCE_NOT_CLEAN');

  check(
    existsSync(resolve(DIST, 'index.html')),
    'FRONTEND_BUILD_MISSING'
  );

  browser = await chromium.launch({
    headless: true,
  });

  for (const [index, profile] of profiles.entries()) {

    console.log(`\n===== ${profile.name.toUpperCase()} =====`);

    let s;

    const result = {
      profile: profile.name,
      width: profile.width,
      height: profile.height,
    };

    report.viewport_results.push(result);

    try {
      s = await setupScenario(
        profile.name,
        null,
        { width: profile.width, height: profile.height }
      );

      const { page, calls } = s;

      const a = card(page, 'QA-A');

      const item = a.locator('.nova-kds-item').filter({
        has: page.locator('h2').filter({
          hasText: 'Cha gio'
        })
      });

      const note = item.locator('.nova-kds-note');
      const priority = item.locator('.nova-kds-priority');
      const eta = item.getByTestId('kds-eta');

      const detail = item.getByRole('link', {
        name: 'Chi tiết Cha gio bàn QA-A',
        exact: true,
      });

      const action = a.getByRole('button', {
        name: 'Món xong bàn QA-A',
        exact: true,
      });

      // Content / textual priority / ETA

      await checkpoint(id(index, 1), async () => {
        await expect(item).toHaveCount(1);

        await expect(a.locator('.nova-kds-table'))
          .toContainText('QA-A');

        await expect(note).toBeVisible();
        await expect(note).toContainText(allergyNote);

        await expect(priority).toHaveText('Dị ứng');

        const expectedEta = new Date(
          fixture[2].eta_at
        ).toLocaleTimeString('vi-VN', {
          hour: '2-digit',
          minute: '2-digit',
          timeZone: 'Asia/Ho_Chi_Minh',
        });

        await expect(eta).toHaveText(`Xong ~${expectedEta}`);

        await expect(item.locator('.nova-kds-prep'))
          .toContainText('15p');

        await expect(a.locator('.nova-kds-timer'))
          .toBeVisible();

        result.content_verified = true;
      });

      // Geometry / clipping / responsive layout

      await checkpoint(id(index, 2), async () => {
        result.geometry = {};

        for (const [name, locator] of [
          ['note', note],
          ['priority', priority],
          ['eta', eta],
          ['heading', item.locator('h2')],
        ]) {
          result.geometry[name] = await geometry(locator);
        }

        const issues = Object.entries(result.geometry)
          .filter(([, g]) =>
            g.horizontal_overflow ||
            !g.text_fits_element ||
            !g.in_horizontal_viewport ||
            g.document_width > g.viewport_width + 2
          )
          .map(([name]) => name);

        result.geometry_issues = issues;

        if (issues.length > 0) {
          report.findings.push({
            testcase: 'QA-KDS-020',
            profile: profile.name,
            type: 'RESPONSIVE_GEOMETRY_REVIEW',
            elements: issues,
          });
        }

        check(
          issues.length === 0,
          'RESPONSIVE_GEOMETRY_MISMATCH'
        );
      });

      // Keyboard accessibility / safe action reachability

      await checkpoint(id(index, 3), async () => {
        await expect(detail).toBeVisible();
        await expect(action).toBeEnabled();

        result.detail_tab_steps =
          await keyboardReach(page, detail);

        result.action_tab_steps =
          await keyboardReach(page, action);

        // V2: diagnose the original center hit-test.
        // No real click, no forced action, no DOM modification.

        async function inspectAction() {
          return action.evaluate(el => {
            const b = el.getBoundingClientRect();

            const describe = node => node ? {
              tag: node.tagName,
              id: node.id || null,
              class_name: node.getAttribute('class'),
              role: node.getAttribute('role'),
              position: getComputedStyle(node).position,
              pointer_events: getComputedStyle(node).pointerEvents,
              z_index: getComputedStyle(node).zIndex,
            } : null;

            function probe(x, y) {
              const inside =
                x >= 0 && x < innerWidth &&
                y >= 0 && y < innerHeight;

              const target = inside
                ? document.elementFromPoint(x, y)
                : null;

              return {
                x,
                y,
                inside_viewport: inside,
                target: describe(target),
                target_matches_button: Boolean(
                  target &&
                  (target === el || el.contains(target))
                ),
                stack: inside
                  ? document.elementsFromPoint(x, y)
                      .slice(0, 6)
                      .map(describe)
                  : [],
              };
            }

            const center = probe(
              b.x + b.width / 2,
              b.y + b.height / 2
            );

            const left = Math.max(0, b.left);
            const right = Math.min(innerWidth, b.right);
            const top = Math.max(0, b.top);
            const bottom = Math.min(innerHeight, b.bottom);

            const clippedCenter =
              right > left && bottom > top
                ? probe(
                    (left + right) / 2,
                    (top + bottom) / 2
                  )
                : null;

            const ancestors = [];

            for (
              let p = el.parentElement;
              p && ancestors.length < 12;
              p = p.parentElement
            ) {
              const style = getComputedStyle(p);
              const rect = p.getBoundingClientRect();

              ancestors.push({
                ...describe(p),
                overflow_x: style.overflowX,
                overflow_y: style.overflowY,
                transform: style.transform,
                zoom: style.zoom,
                scroll_top: p.scrollTop,
                scroll_left: p.scrollLeft,
                client_height: p.clientHeight,
                scroll_height: p.scrollHeight,
                rect: {
                  x: rect.x,
                  y: rect.y,
                  width: rect.width,
                  height: rect.height,
                },
              });
            }

            return {
              rect: {
                x: b.x,
                y: b.y,
                width: b.width,
                height: b.height,
              },
              center,
              clipped_center: clippedCenter,
              viewport: {
                width: innerWidth,
                height: innerHeight,
                scroll_x: scrollX,
                scroll_y: scrollY,
                device_pixel_ratio: devicePixelRatio,
                visual_scale: visualViewport?.scale ?? null,
              },
              focused: el === document.activeElement,
              ancestors,
            };
          });
        }

        async function actionScreenshot(label) {
          const filename =
            `${prefix}_${profile.name}_${label}.png`;

          await page.screenshot({
            path: resolve(DIR, filename),
            animations: 'disabled',
            fullPage: false,
          });

          report.screenshots.push(filename);
          save();
        }

        await action.scrollIntoViewIfNeeded();

        result.actionability = {
          before: await inspectAction(),
          trial_passed: false,
          trial_error: null,
        };

        await actionScreenshot('ACTION_BEFORE');

        try {
          // Playwright checks visibility, stability,
          // enabled state and whether the button
          // actually receives pointer events.
          // trial:true does not perform the click.

          await action.click({
            trial: true,
            timeout: 7000,
          });

          result.actionability.trial_passed = true;

        } catch (error) {

          result.actionability.trial_error =
            String(error.message).slice(0, 4000);

        } finally {

          result.actionability.after =
            await inspectAction();

          await actionScreenshot('ACTION_AFTER');
        }

        const rawCenterPassed =
          result.actionability.before.center
            .target_matches_button;

        const finalCenterPassed =
          result.actionability.after.center
            .target_matches_button;

        const clippedCenterPassed = Boolean(
          result.actionability.after.clipped_center
            ?.target_matches_button
        );

        if (!result.actionability.trial_passed) {

          result.actionability.classification =
            'ACTIONABILITY_TRIAL_FAILED';

          report.findings.push({
            testcase: 'QA-KDS-020',
            profile: profile.name,
            type: 'ACTIONABILITY_TRIAL_FAILED',
            center_target:
              result.actionability.after.center.target,
            clipped_center_target:
              result.actionability.after.clipped_center
                ?.target ?? null,
          });

        } else if (!rawCenterPassed) {

          result.actionability.classification =
            finalCenterPassed
              ? 'INITIAL_CENTER_HIT_RECOVERED'
              : 'TRIAL_PASS_CENTER_HIT_REVIEW';

          report.findings.push({
            testcase: 'QA-KDS-020',
            profile: profile.name,
            type: result.actionability.classification,
            original_center_target:
              result.actionability.before.center.target,
            final_center_target:
              result.actionability.after.center.target,
            clipped_center_passed: clippedCenterPassed,
          });

        } else {

          result.actionability.classification =
            'ACTIONABLE';
        }

        check(
          result.actionability.trial_passed,
          'ACTIONABILITY_TRIAL_FAILED'
        );

        check(calls.length === 0, 'UNEXPECTED_ACTION');

        result.action_unobscured = finalCenterPassed;
        result.action_trial_passed = true;
        result.keyboard_verified = true;
        result.business_action_triggered = false;
      });

      await capture(page, `${profile.name}_FULL`);

      const filename =
        `${prefix}_${profile.name}_ALLERGY.png`;

      await note.scrollIntoViewIfNeeded();

      await item.screenshot({
        path: resolve(DIR, filename),
        animations: 'disabled',
      });

      report.screenshots.push(filename);

    } finally {
      if (s) await closeScenario(s);
    }
  }

} catch (error) {
  report.errors.push({
    reason: String(error.message),
  });

} finally {
  if (browser) {
    await browser.close();
    report.cleanup = true;
  }

  report.source_stable = sourceClean();

  const values = Object.values(report.results);

  report.passed = values.filter(v => v === 'PASS').length;
  report.failed = values.filter(v => v === 'FAIL').length;
  report.blocked = values.filter(v => v === 'BLOCKED').length;

  report.accepted =
    report.passed === 9 &&
    report.failed === 0 &&
    report.blocked === 0 &&
    report.errors.length === 0 &&
    report.screenshots.length === 12 &&
    report.external_requests_blocked === 0 &&
    report.unexpected_api_requests === 0 &&
    report.source_stable &&
    report.cleanup;

  save();

  console.log('\n===== LDK-12B.4 V2 ACTIONABILITY RESULT =====');

  console.log('QA SHA:', report.qa_sha);
  console.log('Frontend SHA:', SHA);
  console.log('Passed:', report.passed);
  console.log('Failed:', report.failed);
  console.log('Blocked:', report.blocked);
  console.log('Viewports:', report.viewport_results.length);
  console.log('Screenshots:', report.screenshots.length);
  console.log('Source stable:', report.source_stable);
  console.log('Browser cleanup:', report.cleanup);
  console.log('Unexpected API requests:', report.unexpected_api_requests);
  console.log('External requests blocked:', report.external_requests_blocked);
  console.log('Staging mutations:', report.staging_mutations);
  console.log('Accepted:', report.accepted);

  console.log(
    'Findings:',
    JSON.stringify(report.findings, null, 2)
  );

  console.log(
    'Errors:',
    JSON.stringify(report.errors, null, 2)
  );

  console.log('Actionability diagnostics:', JSON.stringify(
    report.viewport_results.map(v => ({
      profile: v.profile,
      classification: v.actionability?.classification ?? null,
      trial_passed: v.actionability?.trial_passed ?? false,
      before_center: v.actionability?.before?.center ?? null,
      after_center: v.actionability?.after?.center ?? null,
      clipped_center: v.actionability?.after?.clipped_center ?? null,
      trial_error: v.actionability?.trial_error ?? null,
    })),
    null,
    2
  ));

  console.log('Full-case KPI increment: 0');
  console.log('Evidence:', output);

  process.exitCode = report.accepted ? 0 : 1;
}