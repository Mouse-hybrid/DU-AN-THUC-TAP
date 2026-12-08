import {
  chromium,
  request,
  expect,
} from '@playwright/test';

import {
  mkdirSync,
  writeFileSync,
} from 'node:fs';

import { resolve } from 'node:path';

// QA-LAY-016 V3
// Dynamic 2-seat fixture.
// Correct accessible name from current frontend source.
// Controlled after-commit response loss.
// User presses ArrowDown manually after ARMED.

const BASE = 'https://staging.novapos.io.vn';

const SHA =
  '55ee116d203d9738048d9078721115c3ddf353c7';

const OUTLET =
  'e18cd918-24e9-41b0-b733-1eb4e1ac4def';

const AREA_NAME =
  'QA-LAY-016-UI-20261208';

const APPROVED_AREA_ID =
  '9d2b5dfa-f157-49b1-b103-5b9ce6ddebac';

const REQUIRED_SEATS = 2;
const CELL = 48;

if (
  process.env.LAYOUT_AFTER_COMMIT_APPROVED !== 'true'
) {
  throw new Error(
    'BLOCKED_WRITE_APPROVAL_REQUIRED',
  );
}

const stamp = new Date()
  .toISOString()
  .replace(/[:.]/g, '-');

const outputDir = resolve(
  process.cwd(),
  '../../../evidence/AFG_POS',
);

mkdirSync(outputDir, {
  recursive: true,
});

const output = resolve(
  outputDir,
  `QA_LAY_016_AFTER_COMMIT_V3_${stamp}.json`,
);

const report = {
  testcase: 'QA-LAY-016',
  runner_version: 'V3',
  fixture_detection: 'DYNAMIC',
  app_sha: SHA,
  outlet_id: OUTLET,
  browser_service_workers: 'blocked',

  stage: 'INITIALIZATION',
  result: 'BLOCKED',
  fixture: null,

  patch_attempts: 0,
  forwarded_patches: 0,
  unexpected_writes: 0,

  server_commit_confirmed: false,
  response_aborted: false,
  browser_reconciled: false,
  error_notification: false,

  navigation_after_armed: false,
  foreign_layout_unchanged: false,
  build_stable: false,

  cleanup: 'PENDING_MANUAL',
  timeline: [],
};

let browser;
let context;
let page;
let reader;

let token;
let staffId;

let fixture;
let startPosition;
let targetPosition;

let baseline;
let baselineAudit;

let phase = 'preflight';
let loginAttempts = 0;
let loginCompleted = false;
let loginStatus = null;

let routeError = null;
let faultSequence = 0;
let errorObservation;

const readStarts = new WeakMap();
const pendingReads = new Set();

class CheckError extends Error {}

function check(condition, code) {
  if (!condition) {
    throw new CheckError(code);
  }
}

function save() {
  writeFileSync(
    output,
    JSON.stringify(report, null, 2),
    'utf8',
  );
}

function event(kind, fields = {}) {
  const entry = {
    seq: report.timeline.length + 1,
    at: new Date().toISOString(),
    kind,
    ...fields,
  };

  report.timeline.push(entry);
  save();

  console.log(
    `[LAY-016] ${kind} ${JSON.stringify(fields)}`,
  );

  return entry;
}

function stage(name) {
  report.stage = name;

  event('STAGE', {
    name,
  });
}

function same(a, b) {
  return JSON.stringify(a) ===
    JSON.stringify(b);
}

function positionMatches(row, expected) {
  return Boolean(
    row &&
    expected &&
    row.pos_x === expected.pos_x &&
    row.pos_y === expected.pos_y
  );
}

function layoutFields(row) {
  return {
    id: row.id,
    code: row.code,
    area_id: row.area_id,
    seats: row.seats,
    shape: row.shape,
    rotated: row.rotated,
    pos_x: row.pos_x,
    pos_y: row.pos_y,
    merged_into_table_id:
      row.merged_into_table_id,
  };
}

function patchPath() {
  check(
    Boolean(fixture?.table_id),
    'BLOCKED_FIXTURE_NOT_INITIALIZED',
  );

  return `/api/v1/tables/${fixture.table_id}`;
}

async function poll(
  callback,
  expected,
  timeout,
  errorCode,
) {
  try {
    await expect.poll(
      callback,
      { timeout },
    ).toEqual(expected);

  } catch {
    throw new CheckError(errorCode);
  }
}

// ============================================================
// 01. INDEPENDENT API READS
// ============================================================

async function get(path) {
  const headers = {
    'Cache-Control': 'no-cache',
  };

  if (
    token &&
    path.startsWith('/api/')
  ) {
    headers.Authorization =
      `Bearer ${token}`;
  }

  const response = await reader.get(
    path,
    {
      headers,
      timeout: 15000,
      maxRetries: 0,
      maxRedirects: 0,
      failOnStatusCode: false,
    },
  );

  check(
    response.status() === 200,
    `READ_HTTP_${response.status()}`,
  );

  return response.json();
}

async function verifyBuild() {
  const version = await get('/version');

  check(
    version.commit === SHA &&
    version.environment === 'staging',
    'BLOCKED_BUILD_MISMATCH',
  );

  return version.commit;
}

async function tables() {
  const rows = await get(
    '/api/v1/tables',
  );

  check(
    Array.isArray(rows),
    'INVALID_TABLE_LIST',
  );

  return rows;
}

async function areas() {
  const rows = await get(
    '/api/v1/areas',
  );

  check(
    Array.isArray(rows),
    'INVALID_AREA_LIST',
  );

  return rows;
}

// ============================================================
// 02. DYNAMIC FIXTURE DETECTION
// ============================================================

async function detectFixture() {
  const matchingAreas =
    (await areas()).filter(
      row =>
        row.name === AREA_NAME &&
        row.is_active === true,
    );

  check(
    matchingAreas.length === 1,
    'BLOCKED_QA_AREA_NOT_UNIQUE',
  );

  const area = matchingAreas[0];

  check(
    area.id === APPROVED_AREA_ID,
    'BLOCKED_UNAPPROVED_QA_AREA',
  );

  const allTables = await tables();

  const inArea = allTables.filter(
    row => row.area_id === area.id,
  );

  check(
    inArea.length === 1 &&
    area.table_count === 1,
    'BLOCKED_QA_AREA_MUST_HAVE_ONE_TABLE',
  );

  const table = inArea[0];

  check(
    table.seats === REQUIRED_SEATS &&
    table.shape === 'RECT' &&
    table.rotated === false,
    'BLOCKED_UNSUPPORTED_TABLE_SHAPE',
  );

  check(
    table.status === 'AVAILABLE' &&
    table.current_session_id === null &&
    table.merged_into_table_id === null &&
    table.ready_items === 0 &&
    table.ordered_items === 0,
    'BLOCKED_FIXTURE_NOT_EMPTY',
  );

  check(
    Number.isInteger(table.pos_x) &&
    Number.isInteger(table.pos_y) &&
    table.pos_x >= 0 &&
    table.pos_y >= 0,
    'BLOCKED_INVALID_POSITION',
  );

  // Two-seat rectangular tables occupy 2x2 cells.
  // Target movement is one cell downward.

  check(
    Number.isInteger(area.cols) &&
    Number.isInteger(area.rows) &&
    table.pos_x + 2 <= area.cols &&
    table.pos_y + 3 <= area.rows,
    'BLOCKED_INSUFFICIENT_SPACE',
  );

  check(
    Array.isArray(area.decor) &&
    area.decor.length === 0,
    'BLOCKED_QA_AREA_HAS_DECOR',
  );

  fixture = {
    table_id: table.id,
    table_code: table.code,
    area_id: area.id,
    area_name: area.name,
    seats: table.seats,
  };

  startPosition = {
    pos_x: table.pos_x,
    pos_y: table.pos_y,
  };

  targetPosition = {
    pos_x: table.pos_x,
    pos_y: table.pos_y + 1,
  };

  report.fixture = fixture;

  report.start_position =
    startPosition;

  report.target_position =
    targetPosition;

  await ownedFixture(startPosition);

  event('DYNAMIC_FIXTURE_DETECTED', {
    ...fixture,
    start: startPosition,
    target: targetPosition,
  });
}

async function ownedFixture(expected) {
  check(
    Boolean(fixture),
    'BLOCKED_FIXTURE_NOT_INITIALIZED',
  );

  const allTables = await tables();

  const area = (await areas()).find(
    row => row.id === fixture.area_id,
  );

  check(
    area?.name === AREA_NAME &&
    area.is_active === true &&
    area.table_count === 1 &&
    Array.isArray(area.decor) &&
    area.decor.length === 0,
    'BLOCKED_OWNED_AREA_CHANGED',
  );

  const inArea = allTables.filter(
    row =>
      row.area_id === fixture.area_id,
  );

  check(
    inArea.length === 1,
    'BLOCKED_OWNED_AREA_TABLE_COUNT',
  );

  const table = inArea[0];

  check(
    table.id === fixture.table_id &&
    table.code === fixture.table_code &&
    table.seats === REQUIRED_SEATS &&
    table.shape === 'RECT' &&
    table.rotated === false,
    'BLOCKED_FIXTURE_IDENTITY_CHANGED',
  );

  check(
    table.status === 'AVAILABLE' &&
    table.current_session_id === null &&
    table.merged_into_table_id === null &&
    table.ready_items === 0 &&
    table.ordered_items === 0,
    'BLOCKED_FIXTURE_OCCUPANCY_CHANGED',
  );

  check(
    allTables.filter(
      row =>
        row.id === fixture.table_id ||
        row.code === fixture.table_code,
    ).length === 1,
    'BLOCKED_DUPLICATE_FIXTURE',
  );

  const detail = await get(
    patchPath(),
  );

  check(
    detail.id === fixture.table_id &&
    detail.code === fixture.table_code &&
    detail.area_id === fixture.area_id &&
    detail.status === 'AVAILABLE' &&
    detail.current_session === null &&
    Array.isArray(detail.orders) &&
    detail.orders.length === 0,
    'BLOCKED_FIXTURE_SESSION_OR_ORDER',
  );

  if (expected) {
    check(
      positionMatches(table, expected),
      'FIXTURE_POSITION_MISMATCH',
    );
  }

  return layoutFields(table);
}

async function foreignSnapshot() {
  const foreignTables =
    (await tables())
      .filter(
        row =>
          row.id !== fixture.table_id,
      )
      .map(layoutFields)
      .sort(
        (a, b) =>
          a.id.localeCompare(b.id),
      );

  const foreignAreas =
    (await areas())
      .filter(
        row =>
          row.id !== fixture.area_id,
      )
      .map(row => ({
        id: row.id,
        name: row.name,
        sort_order: row.sort_order,
        is_active: row.is_active,
        cols: row.cols,
        rows: row.rows,
        decor: row.decor,
      }))
      .sort(
        (a, b) =>
          a.id.localeCompare(b.id),
      );

  return JSON.stringify({
    tables: foreignTables,
    areas: foreignAreas,
  });
}

async function updateAudits() {
  const rows = await get(
    '/api/v1/audit-logs?' +
    'entity_type=table' +
    `&entity_id=${fixture.table_id}` +
    '&action=TABLE_UPDATED' +
    '&limit=500&offset=0',
  );

  check(
    Array.isArray(rows),
    'INVALID_AUDIT_LIST',
  );

  check(
    rows.every(row =>
      row.entity_id === fixture.table_id &&
      row.entity_type === 'table' &&
      row.action === 'TABLE_UPDATED',
    ),
    'AUDIT_SCOPE_MISMATCH',
  );

  return rows;
}

// ============================================================
// 03. CORRECTED FRONTEND LOCATORS
// ============================================================

function canvas() {
  return page.locator(
    '[data-drop="canvas"]',
  );
}

function expectedLabel() {
  return (
    'Bàn vuông / chữ nhật ' +
    fixture.table_code +
    ', 2 chỗ'
  );
}

function tableButton() {
  // Correct V3 locator.
  // Based on SHAPE_LABEL.RECT in floor.ts.

  return canvas().getByRole(
    'button',
    {
      name: expectedLabel(),
      exact: true,
    },
  );
}

async function uiPosition() {
  if (
    await tableButton().count() !== 1
  ) {
    return null;
  }

  return tableButton().evaluate(
    (element, cell) => ({
      pos_x:
        parseFloat(element.style.left) /
        cell,

      pos_y:
        parseFloat(element.style.top) /
        cell,
    }),
    CELL,
  );
}

async function observeErrorToast() {
  try {
    const toast = page.locator(
      '.nova-toast--error',
    );

    await toast.waitFor({
      state: 'visible',
      timeout: 15000,
    });

    const message =
      await toast.innerText();

    const matched = message.includes(
      'Mất kết nối khi lưu',
    );

    report.error_notification =
      matched;

    event('ERROR_TOAST', {
      expected_message_visible: matched,
    });

    return matched;

  } catch {
    event(
      'ERROR_TOAST_NOT_OBSERVED',
    );

    return false;
  }
}

// ============================================================
// 04. REQUEST INTERCEPTION
// ============================================================

function diagnosticPath(url) {
  // Never record query strings, authorization
  // headers, tokens or request body values.

  if (url.origin !== BASE) {
    return 'EXTERNAL_ORIGIN';
  }

  if (
    /^\/api\/v1\/[a-zA-Z0-9_/-]+$/
      .test(url.pathname)
  ) {
    return url.pathname;
  }

  return 'OTHER_PATH_REDACTED';
}

async function handleRoute(route) {
  const req = route.request();

  const url = new URL(
    req.url(),
  );

  const method = req.method();

  if (
    ['GET', 'HEAD', 'OPTIONS']
      .includes(method)
  ) {
    return route.continue();
  }

  // Allow exactly one manual authentication.

  if (
    phase === 'login' &&
    loginAttempts === 0 &&
    url.origin === BASE &&
    url.pathname === '/api/v1/auth/login' &&
    !url.search &&
    method === 'POST'
  ) {
    loginAttempts++;

    event(
      'LOGIN_REQUEST_DETECTED',
    );

    const response =
      await route.fetch({
        maxRetries: 0,
        maxRedirects: 0,
        timeout: 20000,
      });

    loginStatus = response.status();

    if (loginStatus === 200) {
      const body =
        await response.json();

      token = body.access_token;
    }

    await route.fulfill({
      response,
    });

    loginCompleted = true;

    event('LOGIN_HTTP', {
      status: loginStatus,
      token_received:
        Boolean(token),
    });

    return;
  }

  const targetPatch =
    Boolean(fixture) &&
    url.origin === BASE &&
    method === 'PATCH' &&
    url.pathname === patchPath() &&
    !url.search &&
    !url.hash;

  if (
    !targetPatch ||
    phase !== 'armed'
  ) {
    report.unexpected_writes++;

    event(
      'UNEXPECTED_WRITE_BLOCKED',
      {
        method,
        path: diagnosticPath(url),
        phase,
        stage: report.stage,
        target_fixture:
          targetPatch,
      },
    );

    return route.abort(
      'blockedbyclient',
    );
  }

  report.patch_attempts++;

  event('PATCH_ATTEMPT', {
    number: report.patch_attempts,
    table_code: fixture.table_code,
    path: patchPath(),
  });

  // A second attempt is evidence of retry
  // or unexpected repeated interaction.
  // It must never reach the server.

  if (report.patch_attempts > 1) {
    event(
      'ADDITIONAL_PATCH_BLOCKED',
    );

    return route.abort('failed');
  }

  check(
    report.unexpected_writes === 0 &&
    !report.navigation_after_armed,
    'BLOCKED_UNEXPECTED_INTERACTION',
  );

  const authorization =
    await req.headerValue(
      'authorization',
    );

  check(
    authorization ===
      `Bearer ${token}`,
    'BLOCKED_AUTH_CONTEXT_CHANGED',
  );

  const body =
    req.postDataJSON();

  check(
    body &&
    Object.keys(body).sort().join(',') ===
      'pos_x,pos_y' &&
    positionMatches(
      body,
      targetPosition,
    ),
    'BLOCKED_WRONG_PATCH_BODY',
  );

  await verifyBuild();

  const current =
    await ownedFixture(startPosition);

  check(
    same(current, report.before),
    'BLOCKED_FIXTURE_CHANGED_BEFORE_PATCH',
  );

  check(
    await foreignSnapshot() === baseline,
    'BLOCKED_FOREIGN_LAYOUT_CHANGED',
  );

  const auditsNow =
    await updateAudits();

  check(
    same(
      auditsNow.map(row => row.id).sort(),
      baselineAudit.map(row => row.id).sort(),
    ),
    'BLOCKED_AUDIT_CHANGED_BEFORE_PATCH',
  );

  check(
    report.patch_attempts === 1 &&
    report.unexpected_writes === 0 &&
    !report.navigation_after_armed,
    'BLOCKED_INTERACTION_BEFORE_FORWARD',
  );

  report.forwarded_patches++;

  event('PATCH_FORWARDED', {
    table_id: fixture.table_id,
    target: targetPosition,
  });

  // Forward the actual browser request once.

  const response =
    await route.fetch({
      maxRetries: 0,
      maxRedirects: 0,
      timeout: 20000,
    });

  report.server_http =
    response.status();

  check(
    response.status() === 200,
    'PATCH_SERVER_NOT_200',
  );

  const updated =
    await response.json();

  check(
    updated.id === fixture.table_id &&
    updated.code === fixture.table_code &&
    updated.area_id === fixture.area_id &&
    positionMatches(
      updated,
      targetPosition,
    ),
    'PATCH_RESPONSE_MISMATCH',
  );

  // Confirm actual persistence with an
  // independent API context before aborting.

  const committed =
    await ownedFixture(
      targetPosition,
    );

  report.server_commit_confirmed =
    true;

  report.server_after_commit =
    committed;

  event(
    'SERVER_COMMIT_CONFIRMED',
    {
      http: 200,
      position: targetPosition,
    },
  );

  errorObservation =
    observeErrorToast();

  const fault = event(
    'RESPONSE_ABORT_INITIATED',
  );

  faultSequence = fault.seq;

  // Never deliver the successful PATCH
  // response to the application.

  await route.abort('failed');

  report.response_aborted = true;

  event('RESPONSE_ABORTED');
}

// ============================================================
// 05. EXECUTION
// ============================================================

try {
  stage('STAGING_PREFLIGHT');

  reader = await request.newContext({
    baseURL: BASE,
    timeout: 15000,
  });

  report.build_before =
    await verifyBuild();

  check(
    (await get('/health')).status === 'ok',
    'BLOCKED_UNHEALTHY_STAGING',
  );

  event('STAGING_PREFLIGHT_OK', {
    sha: report.build_before,
  });

  stage('OPEN_BROWSER');

  browser = await chromium.launch({
    headless: false,
  });

  context = await browser.newContext({
    viewport: {
      width: 1440,
      height: 1000,
    },

    serviceWorkers: 'block',
  });

  page = await context.newPage();

  page.setDefaultTimeout(15000);

  await context.route(
    '**/*',
    async route => {
      try {
        await handleRoute(route);

      } catch (error) {
        routeError =
          error instanceof CheckError
            ? error.message
            : 'ROUTE_OR_TRANSPORT_ERROR';

        event('ROUTE_ERROR', {
          code: routeError,
          phase,
          stage: report.stage,
        });

        await route.abort('failed')
          .catch(() => {});
      }
    },
  );

  // ----------------------------------------------------------
  // OBSERVE BROWSER GET REQUESTS
  // ----------------------------------------------------------

  page.on('request', req => {
    const url =
      new URL(req.url());

    if (
      faultSequence > 0 &&
      req.method() === 'GET' &&
      url.origin === BASE &&
      url.pathname === '/api/v1/tables'
    ) {
      const started = event(
        'BROWSER_GET_STARTED',
      );

      readStarts.set(
        req,
        started.seq,
      );
    }
  });

  page.on('response', response => {
    const startSequence =
      readStarts.get(
        response.request(),
      );

    if (!startSequence) return;

    const task = (async () => {
      try {
        if (
          response.status() !== 200
        ) return;

        const rows =
          await response.json();

        if (
          !Array.isArray(rows)
        ) return;

        const row = rows.find(
          item =>
            item.id === fixture.table_id,
        );

        if (!row) return;

        event(
          'BROWSER_GET_COMPLETED',
          {
            start_seq: startSequence,
            http: 200,
            table_code: row.code,
            position: {
              pos_x: row.pos_x,
              pos_y: row.pos_y,
            },
          },
        );

        if (
          startSequence > faultSequence &&
          row.area_id === fixture.area_id &&
          positionMatches(
            row,
            targetPosition,
          )
        ) {
          report.browser_reconciled =
            true;

          save();
        }

      } catch {
        event(
          'BROWSER_GET_BODY_UNAVAILABLE',
        );
      }
    })();

    pendingReads.add(task);

    task.finally(() => {
      pendingReads.delete(task);
    }).catch(() => {});
  });

  page.on(
    'framenavigated',
    frame => {
      if (
        phase === 'armed' &&
        frame === page.mainFrame()
      ) {
        report.navigation_after_armed =
          true;

        event(
          'NAVIGATION_AFTER_ARMED',
        );
      }
    },
  );

  // ----------------------------------------------------------
  // MANUAL LOGIN
  // ----------------------------------------------------------

  stage('WAITING_FOR_MANUAL_LOGIN');

  phase = 'login';

  await page.goto(
    `${BASE}/login`,
    {
      waitUntil: 'domcontentloaded',
    },
  );

  console.log('');
  console.log(
    'MANUAL STEP 1: Sign in as QA Supervisor.',
  );

  console.log(
    'After login, do not touch the browser.',
  );

  console.log(
    'Wait for ARMED.',
  );

  await poll(
    () =>
      loginCompleted ||
      Boolean(routeError),
    true,
    180000,
    'BLOCKED_LOGIN_TIMEOUT',
  );

  check(
    !routeError &&
    loginStatus === 200 &&
    Boolean(token),
    'BLOCKED_LOGIN_NOT_SUCCESSFUL',
  );

  phase = 'read_only';

  stage('VERIFY_ROLE_AND_OUTLET');

  const profile = await get(
    '/api/v1/auth/me',
  );

  check(
    profile.role === 'SUPERVISOR' &&
    profile.outlet_id === OUTLET &&
    profile.permissions?.includes(
      'TABLE_LAYOUT_MANAGE',
    ) &&
    profile.permissions?.includes(
      'AUDIT_READ',
    ),
    'BLOCKED_ROLE_OUTLET_OR_PERMISSION',
  );

  staffId = profile.id;

  check(
    typeof staffId === 'string' &&
    staffId.length > 0,
    'BLOCKED_STAFF_ID_MISSING',
  );

  event(
    'SUPERVISOR_VERIFIED',
    {
      outlet_id: OUTLET,
    },
  );

  // ----------------------------------------------------------
  // DETECT TABLE WITHOUT HARDCODED CODE
  // ----------------------------------------------------------

  stage('DETECT_DYNAMIC_FIXTURE');

  await detectFixture();

  report.before =
    await ownedFixture(startPosition);

  baseline =
    await foreignSnapshot();

  baselineAudit =
    await updateAudits();

  // ----------------------------------------------------------
  // AUTOMATIC NAVIGATION AND AREA SELECTION
  // ----------------------------------------------------------

  stage('WAIT_FOR_LOGIN_REDIRECT');

  await page.waitForURL(
    url =>
      url.pathname !== '/login',
    {
      timeout: 20000,
    },
  );

  stage('OPEN_ADMIN_LAYOUT');

  await page.goto(
    `${BASE}/admin/layout`,
    {
      waitUntil: 'domcontentloaded',
    },
  );

  await expect(
    page.getByRole(
      'heading',
      {
        name: 'Sơ đồ nhà hàng',
        exact: true,
      },
    ),
  ).toBeVisible({
    timeout: 30000,
  });

  stage('SELECT_QA_AREA');

  const areaTab =
    page.getByRole('tab', {
      name: AREA_NAME,
      exact: true,
    });

  await expect(areaTab)
    .toBeVisible({
      timeout: 30000,
    });

  if (
    await areaTab.getAttribute(
      'aria-selected',
    ) !== 'true'
  ) {
    await areaTab.click();
  }

  await expect(areaTab)
    .toHaveAttribute(
      'aria-selected',
      'true',
    );

  event('QA_AREA_SELECTED');

  // ----------------------------------------------------------
  // CORRECT V3 TABLE LOCATOR
  // ----------------------------------------------------------

  stage('VERIFY_TABLE_LOCATOR');

  event('LOCATOR_EXPECTED', {
    accessible_name:
      expectedLabel(),
    scope:
      'layout_canvas',
  });

  try {
    await expect(canvas())
      .toBeVisible();

    await expect(tableButton())
      .toHaveCount(1, {
        timeout: 15000,
      });

    await expect(tableButton())
      .toBeVisible();

  } catch {
    const labels = await canvas()
      .locator('button[aria-label]')
      .evaluateAll(
        elements =>
          elements
            .map(
              item =>
                item.getAttribute(
                  'aria-label',
                ),
            )
            .filter(
              label =>
                label &&
                label.includes(
                  fixture.table_code,
                ),
            ),
      )
      .catch(() => []);

    event('LOCATOR_DIAGNOSTIC', {
      expected:
        expectedLabel(),

      actual_matching_labels:
        labels,
    });

    throw new CheckError(
      'BLOCKED_TABLE_LOCATOR_MISMATCH',
    );
  }

  await poll(
    uiPosition,
    startPosition,
    15000,
    'BLOCKED_UI_INITIAL_POSITION',
  );

  check(
    report.unexpected_writes === 0,
    'BLOCKED_UNEXPECTED_WRITE_DURING_SETUP',
  );

  // Select table automatically.
  // No position change should occur here.

  stage('SELECT_OWNED_TABLE');

  await tableButton().click();

  await expect(tableButton())
    .toHaveAttribute(
      'aria-pressed',
      'true',
    );

  await tableButton().focus();

  await verifyBuild();
  await ownedFixture(startPosition);

  check(
    report.unexpected_writes === 0 &&
    !routeError,
    'BLOCKED_SETUP_WRITE_ATTEMPT',
  );

  check(
    await foreignSnapshot() === baseline,
    'BLOCKED_FOREIGN_LAYOUT_CHANGED',
  );

  check(
    await page.locator(
      '.nova-toast--error',
    ).count() === 0,
    'BLOCKED_PREEXISTING_ERROR_TOAST',
  );

  event('UI_FIXTURE_READY', {
    table_code: fixture.table_code,
    accessible_name:
      expectedLabel(),
    position: startPosition,
    selected: true,
  });

  // ----------------------------------------------------------
  // MANUAL AFTER-COMMIT TEST
  // ----------------------------------------------------------

  stage('WAITING_FOR_MANUAL_MOVE');

  phase = 'armed';

  event('ARMED', {
    table_code: fixture.table_code,
    start: startPosition,
    target: targetPosition,
  });

  console.log('');
  console.log(
    '========================================',
  );

  console.log(
    `Table ${fixture.table_code} is selected.`,
  );

  console.log(
    'MANUAL STEP 2: Press DOWN ARROW ONCE.',
  );

  console.log(
    'Do not click another table.',
  );

  console.log(
    'Do not reload or repeat the key.',
  );

  console.log(
    '========================================',
  );

  await poll(
    () =>
      report.response_aborted ||
      Boolean(routeError) ||
      report.unexpected_writes > 0,
    true,
    120000,
    'BLOCKED_MANUAL_MOVE_TIMEOUT',
  );

  check(
    !routeError &&
    report.unexpected_writes === 0,
    'BLOCKED_FAULT_NOT_ESTABLISHED',
  );

  check(
    report.server_commit_confirmed &&
    report.response_aborted,
    'BLOCKED_FAULT_NOT_CONFIRMED',
  );

  // ----------------------------------------------------------
  // AUTOMATIC RECOVERY
  // ----------------------------------------------------------

  stage('VERIFY_BROWSER_RECONCILIATION');

  await poll(
    () => report.browser_reconciled,
    true,
    15000,
    'BROWSER_RECONCILIATION_NOT_OBSERVED',
  );

  await poll(
    uiPosition,
    targetPosition,
    15000,
    'UI_POSITION_NOT_RECONCILED',
  );

  report.ui_position_after_recovery =
    await uiPosition();

  report.error_notification =
    await errorObservation;

  stage('VERIFY_NO_AUTOMATIC_RETRY');

  // Observe delayed retry within 5 seconds.

  await page.waitForTimeout(5000);

  await Promise.allSettled(
    [...pendingReads],
  );

  check(
    report.patch_attempts === 1 &&
    report.forwarded_patches === 1,
    'ADDITIONAL_PATCH_ATTEMPT_OBSERVED',
  );

  check(
    report.unexpected_writes === 0 &&
    !report.navigation_after_armed,
    'BLOCKED_UNEXPECTED_INTERACTION',
  );

  // ----------------------------------------------------------
  // VERIFY SERVER AND AUDIT
  // ----------------------------------------------------------

  stage('VERIFY_SERVER_AND_AUDIT');

  report.final_server_position =
    await ownedFixture(targetPosition);

  const auditAfter =
    await updateAudits();

  const newAudit = auditAfter.filter(
    row =>
      !baselineAudit.some(
        previous =>
          previous.id === row.id,
      ),
  );

  check(
    auditAfter.length ===
      baselineAudit.length + 1 &&
    newAudit.length === 1,
    'DUPLICATE_OR_MISSING_UPDATE_AUDIT',
  );

  check(
    newAudit[0].staff_id === staffId &&
    newAudit[0].payload?.pos_y?.before ===
      startPosition.pos_y &&
    newAudit[0].payload?.pos_y?.after ===
      targetPosition.pos_y,
    'TABLE_UPDATE_AUDIT_MISMATCH',
  );

  report.additional_update_audits =
    newAudit.length;

  report.foreign_layout_unchanged =
    await foreignSnapshot() === baseline;

  check(
    report.foreign_layout_unchanged,
    'BLOCKED_FOREIGN_LAYOUT_CHANGED',
  );

  check(
    report.error_notification,
    'BLOCKED_ERROR_TOAST_NOT_VERIFIED',
  );

  // ----------------------------------------------------------
  // SAVE EVIDENCE
  // ----------------------------------------------------------

  stage('SAVE_EVIDENCE');

  const screenshot = resolve(
    outputDir,
    `QA_LAY_016_AFTER_COMMIT_V3_${stamp}.png`,
  );

  await canvas().screenshot({
    path: screenshot,
  });

  report.screenshot =
    screenshot.split(/[\\/]/).pop();

  check(
    report.patch_attempts === 1 &&
    report.forwarded_patches === 1 &&
    report.unexpected_writes === 0 &&
    !report.navigation_after_armed,
    'BLOCKED_INTERACTION_DURING_EVIDENCE',
  );

  report.result = 'PASSED';

  event(
    'AFTER_COMMIT_ASSERTIONS_OK',
    {
      table_code:
        fixture.table_code,

      attempts:
        report.patch_attempts,

      forwarded:
        report.forwarded_patches,

      browser_get:
        report.browser_reconciled,

      ui_position:
        report.ui_position_after_recovery,

      error_notification:
        report.error_notification,

      update_audits:
        report.additional_update_audits,
    },
  );

} catch (error) {
  report.failure_code =
    error instanceof CheckError
      ? error.message
      : `BLOCKED_EXECUTION_AT_${report.stage}`;

  const scopeInvalid =
    report.unexpected_writes > 0 ||
    report.navigation_after_armed ||
    report.failure_code.startsWith(
      'BLOCKED_',
    ) ||
    Boolean(routeError);

  report.result =
    report.server_commit_confirmed &&
    report.response_aborted &&
    !scopeInvalid
      ? 'FAILED'
      : 'BLOCKED';

  event(
    'AFTER_COMMIT_NOT_PASSED',
    {
      stage: report.stage,
      result: report.result,
      code: report.failure_code,
    },
  );

} finally {
  // Stop all browser activity.

  phase = 'closing';

  await browser?.close()
    .catch(() => {});

  await Promise.allSettled(
    [...pendingReads],
  );

  if (reader) {
    try {
      report.build_after =
        await verifyBuild();

      report.build_stable =
        report.build_before === SHA &&
        report.build_after === SHA;

    } catch {
      report.build_stable = false;
    }
  }

  if (reader && token && fixture) {
    try {
      report.final_observed_fixture =
        await ownedFixture();

    } catch {
      report.final_observed_fixture =
        null;
    }
  }

  if (
    !report.build_stable ||
    report.unexpected_writes > 0 ||
    report.navigation_after_armed ||
    routeError
  ) {
    report.result = 'BLOCKED';
  }

  if (
    report.result === 'PASSED' &&
    (
      report.patch_attempts !== 1 ||
      report.forwarded_patches !== 1 ||
      !positionMatches(
        report.final_observed_fixture,
        targetPosition,
      )
    )
  ) {
    report.result = 'BLOCKED';

    report.failure_code =
      'BLOCKED_FINAL_VERIFICATION';
  }

  if (report.result === 'PASSED') {
    stage('COMPLETED');
  }

  save();

  await reader?.dispose()
    .catch(() => {});

  token = undefined;

  console.log('');
  console.log(
    '========== QA-LAY-016 V3 RESULT ==========',
  );

  console.log(
    'Result:',
    report.result,
  );

  console.log(
    'Last stage:',
    report.stage,
  );

  console.log(
    'Failure code:',
    report.failure_code || 'NONE',
  );

  console.log(
    'Detected table:',
    fixture?.table_code ||
      'NOT_DETECTED',
  );

  console.log(
    'Start position:',
    startPosition,
  );

  console.log(
    'Target position:',
    targetPosition,
  );

  console.log(
    'Patch attempts:',
    report.patch_attempts,
  );

  console.log(
    'Forwarded PATCH:',
    report.forwarded_patches,
  );

  console.log(
    'Unexpected writes:',
    report.unexpected_writes,
  );

  console.log(
    'Server committed:',
    report.server_commit_confirmed,
  );

  console.log(
    'Response aborted:',
    report.response_aborted,
  );

  console.log(
    'Browser reconciliation:',
    report.browser_reconciled,
  );

  console.log(
    'Error notification:',
    report.error_notification,
  );

  console.log(
    'UI position:',
    report.ui_position_after_recovery,
  );

  console.log(
    'Foreign layout unchanged:',
    report.foreign_layout_unchanged,
  );

  console.log(
    'Build stable:',
    report.build_stable,
  );

  console.log(
    'Cleanup:',
    report.cleanup,
  );

  console.log(
    'Evidence:',
    output,
  );

  process.exitCode =
    report.result === 'PASSED'
      ? 0
      : 1;
}
