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
import { randomUUID } from 'node:crypto';

// ============================================================
// CONFIGURATION
// ============================================================

const BASE = 'https://staging.novapos.io.vn';

const SHA =
  '55ee116d203d9738048d9078721115c3ddf353c7';

const OUTLET = 'bf3373d1-afba-406a-8b5c-edbe5b076a67';

const START = { pos_x: 2, pos_y: 2 };
const TARGET = { pos_x: 2, pos_y: 3 };

const runId = randomUUID().slice(0, 8);

const AREA_NAME = `QA-PWA-REC-${runId}`;
const TABLE_CODE = `PWA-${runId}`;

const outputDir =
  'D:/POS_SYSTEM_QA/evidence/AFG_POS';

mkdirSync(outputDir, { recursive: true });

const stamp = new Date()
  .toISOString()
  .replace(/[:.]/g, '-');

const output = resolve(
  outputDir,
  `PWA_STAGING_RECOVERY_${stamp}.json`,
);

const report = {
  suite: 'PWA Staging Recovery',
  runner_version: 'V2.1',
  fault_type: 'APPLICATION_FETCH_REJECTION_AFTER_HTTP_200',
  transport_socket_drop: false,

  expected_sha: SHA,
  outlet_id: OUTLET,

  area_name: AREA_NAME,
  table_code: TABLE_CODE,

  area_id: null,
  table_id: null,

  stage: 'PREFLIGHT',

  results: {
    'PWA-STG-005': 'BLOCKED',
    'PWA-STG-006': 'BLOCKED',
  },

  service_worker_controlled: false,
  patch_attempts: 0,
  intercepted_patch_requests: 0,

  server_commit_confirmed: false,
  simulated_response_loss: false,

  sw_reconciliation: false,
  error_notification: false,

  final_ui_position: null,
  final_cached_position: null,
  final_server_position: null,

  outbox_empty: null,
  update_audits: null,

  unexpected_writes: 0,
  foreign_layout_unchanged: false,
  build_stable: false,

  cleanup: 'NOT_REQUIRED',

  accepted: false,
  timeline: [],
};

let api;
let browser;
let context;
let page;

let token;
let profile;
let areaId;
let tableId;

let baseline;
let baselineAudit;

let areaAttempted = false;
let tableAttempted = false;

let swTargetObserved = false;
let foreignWrites = 0;
let routedPatches = 0;
let browserArmed = false;

// ============================================================
// HELPERS
// ============================================================

function save() {
  writeFileSync(
    output,
    JSON.stringify(report, null, 2),
    'utf8',
  );
}

function log(kind, fields = {}) {
  const entry = {
    at: new Date().toISOString(),
    kind,
    ...fields,
  };

  report.timeline.push(entry);

  console.log(
    `[PWA-STG] ${kind} ${JSON.stringify(fields)}`,
  );

  save();
}

function stage(name) {
  report.stage = name;
  log('STAGE', { name });
}

function check(condition, reason) {
  if (!condition) {
    throw new Error(reason);
  }
}

function samePosition(value, expected) {
  return Boolean(
    value &&
    value.pos_x === expected.pos_x &&
    value.pos_y === expected.pos_y
  );
}

function position(row) {
  return row
    ? {
        pos_x: row.pos_x,
        pos_y: row.pos_y,
      }
    : null;
}

function headers() {
  return {
    'Cache-Control': 'no-cache',
    ...(token
      ? { Authorization: `Bearer ${token}` }
      : {}),
  };
}

async function get(path) {
  const res = await api.get(path, {
    headers: headers(),
    maxRetries: 0,
    maxRedirects: 0,
    timeout: 20000,
    failOnStatusCode: false,
  });

  check(
    res.status() === 200,
    `GET_HTTP_${res.status()}`,
  );

  return res.json();
}

async function verifyBuild() {
  const version = await get('/version');

  check(
    version.commit === SHA &&
    version.environment === 'staging',
    'BLOCKED_BUILD_CHANGED',
  );

  return version.commit;
}

async function mutate(method, path, data, expected) {
  await verifyBuild();

  // Allow only explicitly scoped fixture mutations.
  const allowed =
    (
      method === 'POST' &&
      path === '/api/v1/areas' &&
      data.name === AREA_NAME
    ) ||
    (
      method === 'POST' &&
      path === '/api/v1/tables' &&
      areaId &&
      data.area_id === areaId &&
      data.code === TABLE_CODE
    ) ||
    (
      method === 'PATCH' &&
      tableId &&
      path === `/api/v1/tables/${tableId}` &&
      data.is_active === false &&
      Object.keys(data).length === 1
    ) ||
    (
      method === 'PATCH' &&
      areaId &&
      path === `/api/v1/areas/${areaId}` &&
      data.is_active === false &&
      Object.keys(data).length === 1
    );

  check(allowed, 'BLOCKED_MUTATION_SCOPE');

  const res = await api.fetch(path, {
    method,
    headers: {
      ...headers(),
      'Idempotency-Key': randomUUID(),
    },
    data,
    maxRedirects: 0,
    maxRetries: 0,
    timeout: 20000,
    failOnStatusCode: false,
  });

  log('FIXTURE_MUTATION', {
    method,
    path,
    status: res.status(),
  });

  check(
    res.status() === expected,
    `FIXTURE_MUTATION_HTTP_${res.status()}`,
  );

  return res.json();
}

async function tables() {
  const rows = await get('/api/v1/tables');

  check(Array.isArray(rows), 'INVALID_TABLE_LIST');

  return rows;
}

async function areas() {
  const rows = await get('/api/v1/areas');

  check(Array.isArray(rows), 'INVALID_AREA_LIST');

  return rows;
}

async function ownedArea() {
  const row = (await areas()).find(
    item => item.id === areaId,
  );

  check(
    row &&
    row.name === AREA_NAME,
    'OWNED_AREA_IDENTITY_MISMATCH',
  );

  return row;
}

async function ownedTable(expected = null) {
  const rows = await tables();

  const matches = rows.filter(
    row =>
      row.id === tableId ||
      row.code === TABLE_CODE,
  );

  check(
    matches.length === 1,
    'OWNED_TABLE_NOT_UNIQUE',
  );

  const row = matches[0];

  check(
    row.id === tableId &&
    row.code === TABLE_CODE &&
    row.area_id === areaId &&
    row.seats === 2 &&
    row.shape === 'RECT' &&
    row.rotated === false,
    'OWNED_TABLE_IDENTITY_MISMATCH',
  );

  check(
    row.status === 'AVAILABLE' &&
    row.current_session_id === null &&
    row.merged_into_table_id === null &&
    row.ready_items === 0 &&
    row.ordered_items === 0,
    'BLOCKED_TABLE_NOT_EMPTY',
  );

  const detail = await get(
    `/api/v1/tables/${tableId}`,
  );

  check(
    detail.id === tableId &&
    detail.status === 'AVAILABLE' &&
    detail.current_session === null &&
    Array.isArray(detail.orders) &&
    detail.orders.length === 0,
    'BLOCKED_SESSION_OR_ORDER_EXISTS',
  );

  check(
    rows.filter(
      item => item.area_id === areaId,
    ).length === 1,
    'BLOCKED_FOREIGN_TABLE_IN_QA_AREA',
  );

  if (expected) {
    check(
      samePosition(row, expected),
      'POSITION_MISMATCH',
    );
  }

  return row;
}

async function foreignSnapshot() {
  const t = (await tables())
    .filter(row => row.id !== tableId)
    .map(row => ({
      id: row.id,
      code: row.code,
      area_id: row.area_id,
      seats: row.seats,
      shape: row.shape,
      rotated: row.rotated,
      pos_x: row.pos_x,
      pos_y: row.pos_y,
      merged_into_table_id: row.merged_into_table_id,
    }))
    .sort((a, b) => a.id.localeCompare(b.id));

  const a = (await areas())
    .filter(row => row.id !== areaId)
    .map(row => ({
      id: row.id,
      name: row.name,
      sort_order: row.sort_order,
      is_active: row.is_active,
      cols: row.cols,
      rows: row.rows,
      decor: row.decor,
    }))
    .sort((a, b) => a.id.localeCompare(b.id));

  return JSON.stringify({
    tables: t,
    areas: a,
  });
}

async function audit(action) {
  const rows = await get(
    '/api/v1/audit-logs?' +
    'entity_type=table' +
    `&entity_id=${tableId}` +
    `&action=${action}` +
    '&limit=500&offset=0',
  );

  check(Array.isArray(rows), 'INVALID_AUDIT_LIST');

  check(
    rows.every(row =>
      row.entity_id === tableId &&
      row.entity_type === 'table' &&
      row.action === action
    ),
    'AUDIT_SCOPE_MISMATCH',
  );

  return rows;
}

function tableButton() {
  return page
    .locator('[data-drop="canvas"]')
    .getByRole('button', {
      name: `Bàn vuông / chữ nhật ${TABLE_CODE}, 2 chỗ`,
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
  return page.evaluate(async id => {
    if (!(await caches.has('nova-api'))) {
      return null;
    }

    const cache = await caches.open('nova-api');

    const auth = JSON.parse(
      localStorage.getItem('pos_auth') || 'null',
    );

    if (!auth?.accessToken) return null;

    const cacheRequest = new Request(
      new URL('/api/v1/tables', location.origin),
      {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${auth.accessToken}`,
        },
      },
    );

    const response = await cache.match(cacheRequest);

    if (!response) return null;

    const rows = await response.json();

    const row = rows.find(item => item.id === id);

    return row
      ? {
          pos_x: row.pos_x,
          pos_y: row.pos_y,
        }
      : null;
  }, tableId);
}

async function outboxEmpty() {
  return page.evaluate(staffId => {
    const value = JSON.parse(
      localStorage.getItem(
        `nova.outbox.q.${staffId}`,
      ) || '[]',
    );

    return Array.isArray(value) &&
      value.length === 0;
  }, profile.id);
}

async function poll(fn, expected, reason) {
  try {
    await expect.poll(fn, {
      timeout: 20000,
    }).toEqual(expected);
  } catch {
    throw new Error(reason);
  }
}

// ============================================================
// CLEANUP — OWNED FIXTURE ONLY
// ============================================================

async function cleanup() {
  if (!areaAttempted) return;

  report.cleanup = 'PENDING_MANUAL';

  await verifyBuild();

  // Unknown mutation outcome must never be blindly retried.
  check(
    areaId && (!tableAttempted || tableId),
    'UNCONFIRMED_FIXTURE_CREATION',
  );

  const area = await ownedArea();

  check(
    area.is_active === true,
    'OWNED_AREA_INACTIVE',
  );

  const contained = (await tables()).filter(
    row => row.area_id === areaId,
  );

  check(
    contained.every(row =>
      row.id === tableId &&
      row.code === TABLE_CODE
    ),
    'FOREIGN_TABLE_PREVENTS_CLEANUP',
  );

  if (tableId) {
    await ownedTable();

    const before = await audit('TABLE_DEACTIVATED');

    await mutate(
      'PATCH',
      `/api/v1/tables/${tableId}`,
      { is_active: false },
      200,
    );

    check(
      !(await tables()).some(
        row => row.id === tableId,
      ),
      'TABLE_STILL_ACTIVE',
    );

    const after = await audit('TABLE_DEACTIVATED');

    check(
      after.length === before.length + 1,
      'TABLE_CLEANUP_AUDIT_MISMATCH',
    );

    log('TABLE_CLEANUP_VERIFIED');
  }

  check(
    (await ownedArea()).table_count === 0 &&
    !(await tables()).some(
      row => row.area_id === areaId,
    ),
    'AREA_NOT_EMPTY',
  );

  await mutate(
    'PATCH',
    `/api/v1/areas/${areaId}`,
    { is_active: false },
    200,
  );

  check(
    (await ownedArea()).is_active === false,
    'AREA_STILL_ACTIVE',
  );

  report.cleanup = 'PASS';

  log('AREA_CLEANUP_VERIFIED');
}

// ============================================================
// EXECUTION
// ============================================================

try {
  check(
    process.env.PWA_STAGING_WRITE_APPROVED === 'true',
    'BLOCKED_WRITE_APPROVAL_REQUIRED',
  );

  const username =
    process.env.DES05_SUPERVISOR_USERNAME;

  const password =
    process.env.DES05_SUPERVISOR_PASSWORD;

  check(
    username && password,
    'BLOCKED_MISSING_CREDENTIALS',
  );

  api = await request.newContext({
    baseURL: BASE,
    timeout: 20000,
  });

  report.build_before = await verifyBuild();

  check(
    (await get('/health')).status === 'ok',
    'BLOCKED_UNHEALTHY_STAGING',
  );

  const login = await api.post(
    '/api/v1/auth/login',
    {
      data: { username, password },
      maxRetries: 0,
      maxRedirects: 0,
    },
  );

  check(
    login.status() === 200,
    `BLOCKED_LOGIN_HTTP_${login.status()}`,
  );

  const auth = await login.json();

  token = auth.access_token;

  check(
    typeof token === 'string' &&
    token.length > 0 &&
    Number.isFinite(auth.expires_in_minutes) &&
    auth.expires_in_minutes > 0 &&
    auth.staff,
    'BLOCKED_INVALID_AUTH_RESPONSE',
  );

  profile = await get('/api/v1/auth/me');

  check(
    profile.role === 'SUPERVISOR' &&
    profile.outlet_id === OUTLET &&
    auth.staff.id === profile.id &&
    profile.username === 'qa3_admin' &&
    profile.id === '250ddb13-ee22-4f92-8546-70980e17ac29',
    'BLOCKED_ROLE_OR_OUTLET',
  );

  for (const permission of [
    'TABLE_LAYOUT_MANAGE',
    'AUDIT_READ',
  ]) {
    check(
      profile.permissions.includes(permission),
      `BLOCKED_PERMISSION_${permission}`,
    );
  }

  baseline = await foreignSnapshot();

  log('PREFLIGHT_PASS');

  // ----------------------------------------------------------
  // Create dedicated fixture.
  // ----------------------------------------------------------

  stage('CREATE_QA_AREA');

  const allAreas = await areas();
  const allTables = await tables();

  check(
    !allAreas.some(row => row.name === AREA_NAME) &&
    !allTables.some(row => row.code === TABLE_CODE),
    'FIXTURE_NAME_COLLISION',
  );

  const sortOrder = Math.max(
    -1,
    ...allAreas.map(row => Number(row.sort_order)),
  ) + 1;

  check(
    sortOrder <= 10000,
    'BLOCKED_SORT_ORDER_LIMIT',
  );

  areaAttempted = true;

  const createdArea = await mutate(
    'POST',
    '/api/v1/areas',
    {
      name: AREA_NAME,
      sort_order: sortOrder,
    },
    201,
  );

  check(
    createdArea.id &&
    createdArea.name === AREA_NAME,
    'AREA_CREATION_IDENTITY_MISMATCH',
  );

  areaId = createdArea.id;
  report.area_id = areaId;

  save();

  const confirmedArea = await ownedArea();

  check(
    confirmedArea.is_active === true &&
    confirmedArea.table_count === 0 &&
    confirmedArea.cols >= 8 &&
    confirmedArea.rows >= 6 &&
    Array.isArray(confirmedArea.decor) &&
    confirmedArea.decor.length === 0,
    'BLOCKED_AREA_NOT_SUITABLE',
  );

  stage('CREATE_QA_TABLE');

  tableAttempted = true;

  const createdTable = await mutate(
    'POST',
    '/api/v1/tables',
    {
      code: TABLE_CODE,
      area_id: areaId,
      seats: 2,
      shape: 'RECT',
      rotated: false,
      ...START,
    },
    201,
  );

  check(
    createdTable.id &&
    createdTable.code === TABLE_CODE &&
    createdTable.area_id === areaId,
    'TABLE_CREATION_IDENTITY_MISMATCH',
  );

  tableId = createdTable.id;
  report.table_id = tableId;

  save();

  await ownedTable(START);

  check(
    (await ownedArea()).table_count === 1,
    'AREA_TABLE_COUNT_MISMATCH',
  );

  baselineAudit = await audit('TABLE_UPDATED');

  log('OWNED_FIXTURE_READY', {
    area_id: areaId,
    table_id: tableId,
    table_code: TABLE_CODE,
  });

  // ----------------------------------------------------------
  // Launch fresh browser with Service Worker enabled.
  // ----------------------------------------------------------

  stage('START_PWA_BROWSER');

  browser = await chromium.launch({
    headless: false,
  });

  context = await browser.newContext({
    serviceWorkers: 'allow',
    viewport: {
      width: 1440,
      height: 1000,
    },
  });

  const patchPath = `/api/v1/tables/${tableId}`;

  // Additional browser request guard.
  // SW-controlled requests may bypass Playwright routing.
  await context.route('**/*', async route => {
    const req = route.request();

    const url = new URL(req.url());
    const method = req.method();

    if (
      url.origin === BASE &&
      ['GET', 'HEAD', 'OPTIONS'].includes(method)
    ) {
      return route.continue();
    }

    if (
      url.origin === BASE &&
      method === 'PATCH' &&
      url.pathname === patchPath
    ) {
      let payload;

      try {
        payload = req.postDataJSON();
      } catch {
        payload = null;
      }

      if (
        browserArmed &&
        routedPatches === 0 &&
        samePosition(payload, TARGET) &&
        Object.keys(payload || {}).length === 2
      ) {
        routedPatches++;

        return route.continue();
      }
    }

    if (!['GET', 'HEAD', 'OPTIONS'].includes(method)) {
      foreignWrites++;
    }

    return route.abort('blockedbyclient');
  });

  // ----------------------------------------------------------
  // Seed verified authentication.
  // Install a single-use application fetch fault.
  // ----------------------------------------------------------

  await context.addInitScript(
    ({
      base,
      authData,
      permissions,
      patchPath,
      target,
      ownedId,
    }) => {
      if (location.origin !== base) return;

      if (!localStorage.getItem('pos_auth')) {
        localStorage.setItem(
          'pos_auth',
          JSON.stringify(authData),
        );

        localStorage.setItem(
          'pos_permissions',
          JSON.stringify({
            token: authData.accessToken,
            permissions,
          }),
        );
      }

      const nativeFetch = window.fetch.bind(window);

      const state = {
        armed: false,
        attempts: 0,
        prearmAttempts: 0,
        nativePatchCalls: 0,
        attemptDetails: [],
        unexpectedWrites: 0,

        serverStatus: null,
        serverCommitted: false,
        responseSuppressed: false,

        getsAfterFault: 0,
      };

      window.__qaPwaRecovery = state;

      window.fetch = async function (input, init) {
        const req = new Request(input, init);

        const url = new URL(req.url);
        const method = req.method;

        if (
          ['GET', 'HEAD', 'OPTIONS'].includes(method)
        ) {
          if (
            state.responseSuppressed &&
            url.origin === base &&
            url.pathname === '/api/v1/tables'
          ) {
            state.getsAfterFault++;
          }

          return nativeFetch(req);
        }

        if (
          url.origin !== base ||
          method !== 'PATCH' ||
          url.pathname !== patchPath
        ) {
          state.unexpectedWrites++;

          throw new TypeError(
            'QA blocked unexpected write',
          );
        }

        state.attempts++;

        let payload = null;

        try {
          payload = await req.clone().json();
        } catch {}

        state.attemptDetails.push({
          attempt: state.attempts,
          armed: state.armed,
          at: new Date().toISOString(),
          targetMatches: Boolean(
            payload &&
            payload.pos_x === target.pos_x &&
            payload.pos_y === target.pos_y
          ),
          payloadKeys:
            payload && typeof payload === 'object'
              ? Object.keys(payload).sort()
              : [],
        });

        if (!state.armed) {
          state.prearmAttempts++;

          throw new TypeError(
            'QA blocked pre-arm PATCH',
          );
        }

        if (state.attempts !== 1) {
          throw new TypeError(
            'QA blocked additional PATCH',
          );
        }

        if (!payload || typeof payload !== 'object') {
          state.unexpectedWrites++;

          throw new TypeError(
            'QA blocked invalid PATCH payload',
          );
        }

        if (
          Object.keys(payload).length !== 2 ||
          payload.pos_x !== target.pos_x ||
          payload.pos_y !== target.pos_y
        ) {
          state.unexpectedWrites++;

          throw new TypeError(
            'QA blocked incorrect target',
          );
        }

        // Send one actual PATCH to staging.
        state.nativePatchCalls++;

        const response = await nativeFetch(req);

        state.serverStatus = response.status;

        if (response.status !== 200) {
          return response;
        }

        const result = await response.clone().json();

        if (
          result.id !== ownedId ||
          result.pos_x !== target.pos_x ||
          result.pos_y !== target.pos_y
        ) {
          return response;
        }

        state.serverCommitted = true;

        // The server succeeded, but the application receives
        // a controlled fetch rejection instead of success.
        state.responseSuppressed = true;

        throw new TypeError(
          'QA simulated response loss after commit',
        );
      };
    },
    {
      base: BASE,
      authData: {
        accessToken: token,
        expiresAt:
          Date.now() + auth.expires_in_minutes * 60000,
        staff: auth.staff,
      },
      permissions: profile.permissions,
      patchPath,
      target: TARGET,
      ownedId: tableId,
    },
  );

  page = await context.newPage();

  page.on('response', response => {
    const url = new URL(response.url());

    if (
      url.origin !== BASE ||
      url.pathname !== '/api/v1/tables' ||
      response.request().method() !== 'GET' ||
      response.status() !== 200 ||
      !response.fromServiceWorker()
    ) {
      return;
    }

    void response.json().then(rows => {
      if (!Array.isArray(rows)) return;

      const item = rows.find(
        row => row.id === tableId,
      );

      if (samePosition(item, TARGET)) {
        swTargetObserved = true;
      }
    }).catch(() => {});
  });

  await page.goto(`${BASE}/admin/layout`);

  await poll(
    () => page.evaluate(async () => {
      const reg =
        await navigator.serviceWorker.getRegistration();

      return reg?.active?.state === 'activated';
    }),
    true,
    'BLOCKED_SW_NOT_ACTIVATED',
  );

  const beforeReload = await page.evaluate(
    () => ({ ...window.__qaPwaRecovery }),
  );

  report.before_sw_reload = {
    attempts: beforeReload.attempts,
    prearm_attempts: beforeReload.prearmAttempts,
    native_patch_calls: beforeReload.nativePatchCalls,
    unexpected_writes: beforeReload.unexpectedWrites,
    attempt_details: beforeReload.attemptDetails,
  };

  log('BEFORE_SW_RELOAD', report.before_sw_reload);

  check(
    beforeReload.attempts === 0 &&
    beforeReload.nativePatchCalls === 0 &&
    beforeReload.unexpectedWrites === 0 &&
    foreignWrites === 0 &&
    routedPatches === 0,
    'BLOCKED_MUTATION_BEFORE_SW_RELOAD',
  );

  // Force the application to load again under the active SW.
  // No cache deletion and no manual cache writes.

  await page.reload({
    waitUntil: 'domcontentloaded',
  });

  log('SW_ACTIVATION_RELOAD_COMPLETE');

  await poll(
    () => page.evaluate(
      () => Boolean(navigator.serviceWorker.controller),
    ),
    true,
    'BLOCKED_SW_NOT_CONTROLLING',
  );

  report.service_worker_controlled = true;

  // ----------------------------------------------------------
  // Select only the newly created QA fixture.
  // ----------------------------------------------------------

  stage('VERIFY_INITIAL_LAYOUT');

  const areaTab = page.getByRole('tab', {
    name: AREA_NAME,
    exact: true,
  });

  await expect(areaTab).toBeVisible({
    timeout: 20000,
  });

  if (
    await areaTab.getAttribute('aria-selected') !== 'true'
  ) {
    await areaTab.dispatchEvent('click');
  }

  await expect(tableButton()).toBeVisible({
    timeout: 20000,
  });

  await poll(
    uiPosition,
    START,
    'BLOCKED_UI_INITIAL_POSITION',
  );

  try {
    await poll(
      cachedPosition,
      START,
      'BLOCKED_CACHE_INITIAL_POSITION',
    );
  } catch (error) {
    report.cache_diagnostic = await page.evaluate(
      async id => {
        const names = await caches.keys();

        const result = {
          online: navigator.onLine,
          sw_controlling: Boolean(
            navigator.serviceWorker.controller,
          ),
          api_cache_present: names.includes('nova-api'),
          api_cache_entries: 0,
          matching_table_entries: [],
        };

        if (!result.api_cache_present) return result;

        const cache = await caches.open('nova-api');
        const keys = await cache.keys();

        result.api_cache_entries = keys.length;

        for (const key of keys) {
          const url = new URL(key.url);

          if (
            url.origin !== location.origin ||
            url.pathname !== '/api/v1/tables'
          ) {
            continue;
          }

          const response = await cache.match(key);

          const entry = {
            pathname: url.pathname,
            has_query: Boolean(url.search),
            response_status: response?.status ?? null,
            vary: response?.headers.get('Vary') ?? null,
            fixture_present: false,
            fixture_position: null,
          };

          if (response) {
            try {
              const rows = await response.json();

              const item = Array.isArray(rows)
                ? rows.find(row => row.id === id)
                : null;

              entry.fixture_present = Boolean(item);

              if (item) {
                entry.fixture_position = {
                  pos_x: item.pos_x,
                  pos_y: item.pos_y,
                };
              }
            } catch {}
          }

          result.matching_table_entries.push(entry);
        }

        return result;
      },
      tableId,
    );

    log('CACHE_INITIAL_DIAGNOSTIC', report.cache_diagnostic);

    throw error;
  }

  check(
    await outboxEmpty(),
    'BLOCKED_OUTBOX_NOT_EMPTY',
  );

  await tableButton().dispatchEvent('click');

  await expect(tableButton()).toHaveAttribute(
    'aria-pressed',
    'true',
  );

  await tableButton().focus();

  await verifyBuild();
  await ownedTable(START);

  check(
    await foreignSnapshot() === baseline,
    'BLOCKED_FOREIGN_LAYOUT_CHANGED',
  );

  const preArmState = await page.evaluate(
    () => ({ ...window.__qaPwaRecovery }),
  );

  const existingToastCount =
    await page.locator('.nova-toast--error').count();

  report.pre_arm_diagnostic = {
    attempts: preArmState.attempts,
    prearm_attempts: preArmState.prearmAttempts,
    native_patch_calls: preArmState.nativePatchCalls,
    attempt_details: preArmState.attemptDetails,
    unexpected_writes: preArmState.unexpectedWrites,
    route_attempts: routedPatches,
    error_toast_count: existingToastCount,
  };

  log('PRE_ARM_DIAGNOSTIC', report.pre_arm_diagnostic);

  check(
    preArmState.attempts === 0 &&
    preArmState.prearmAttempts === 0 &&
    preArmState.nativePatchCalls === 0 &&
    preArmState.unexpectedWrites === 0 &&
    foreignWrites === 0 &&
    routedPatches === 0,
    'BLOCKED_PRE_ARM_MUTATION_ATTEMPT',
  );

  check(
    existingToastCount === 0,
    'BLOCKED_PREEXISTING_TOAST',
  );

  log('INITIAL_STATE_VERIFIED', {
    ui: START,
    cache: START,
    server: START,
  });

  // ----------------------------------------------------------
  // Exactly one automatic move and controlled response loss.
  // ----------------------------------------------------------

  stage('AFTER_COMMIT_FAULT');

  const toastObservation = page
    .locator('.nova-toast--error')
    .waitFor({
      state: 'visible',
      timeout: 20000,
    })
    .then(async () => {
      const message = await page
        .locator('.nova-toast--error')
        .innerText();

      return message.includes('Mất kết nối khi lưu');
    })
    .catch(() => false);

  await page.evaluate(() => {
    window.__qaPwaRecovery.armed = true;
  });

  browserArmed = true;

  log('FAULT_ARMED');

  await page.keyboard.press('ArrowDown');

  await poll(
    () => page.evaluate(
      () => window.__qaPwaRecovery.responseSuppressed,
    ),
    true,
    'BLOCKED_FAULT_NOT_ESTABLISHED',
  );

  report.simulated_response_loss = true;

  const afterPatch = await ownedTable(TARGET);

  report.server_commit_confirmed = true;

  report.final_server_position =
    position(afterPatch);

  // ----------------------------------------------------------
  // STG-005: Application recovery and SW reconciliation.
  // ----------------------------------------------------------

  stage('VERIFY_RECOVERY');

  report.error_notification = await toastObservation;

  check(
    report.error_notification,
    'ERROR_NOTIFICATION_NOT_OBSERVED',
  );

  await poll(
    uiPosition,
    TARGET,
    'UI_RECONCILIATION_MISMATCH',
  );

  await poll(
    cachedPosition,
    TARGET,
    'CACHE_RECONCILIATION_MISMATCH',
  );

  await poll(
    () => swTargetObserved,
    true,
    'SW_TARGET_RESPONSE_NOT_OBSERVED',
  );

  const state = await page.evaluate(
    () => ({ ...window.__qaPwaRecovery }),
  );

  report.patch_attempts = state.attempts;

  report.intercepted_patch_requests = routedPatches;

  report.sw_reconciliation =
    swTargetObserved &&
    state.getsAfterFault > 0;

  report.final_ui_position =
    await uiPosition();

  report.final_cached_position =
    await cachedPosition();

  report.outbox_empty =
    await outboxEmpty();

  report.unexpected_writes =
    state.unexpectedWrites + foreignWrites;

  check(
    state.serverStatus === 200 &&
    state.serverCommitted &&
    state.responseSuppressed &&
    report.sw_reconciliation,
    'RECOVERY_EVIDENCE_INCOMPLETE',
  );

  check(
    await page.evaluate(
      () => Boolean(navigator.serviceWorker.controller),
    ),
    'SW_CONTROLLER_LOST',
  );

  report.results['PWA-STG-005'] = 'PASS';

  log('PWA_STG_005_PASS');

  // ----------------------------------------------------------
  // STG-006: Independent audit and integrity verification.
  // ----------------------------------------------------------

  stage('VERIFY_AUDIT_AND_INTEGRITY');

  check(
    report.patch_attempts === 1 &&
    report.intercepted_patch_requests === 1 &&
    state.nativePatchCalls === 1 &&
    state.prearmAttempts === 0,
    'PATCH_ATTEMPT_COUNT_MISMATCH',
  );

  check(
    report.unexpected_writes === 0,
    'UNEXPECTED_BROWSER_WRITE',
  );

  check(
    report.outbox_empty,
    'UNEXPECTED_OFFLINE_OUTBOX',
  );

  const auditAfter = await audit('TABLE_UPDATED');

  const oldIds = new Set(
    baselineAudit.map(row => row.id),
  );

  const delta = auditAfter.filter(
    row => !oldIds.has(row.id),
  );

  report.update_audits = delta.length;

  check(
    auditAfter.length === baselineAudit.length + 1 &&
    delta.length === 1,
    'UPDATE_AUDIT_COUNT_MISMATCH',
  );

  check(
    delta[0].staff_id === profile.id &&
    delta[0].staff_role === 'SUPERVISOR',
    'AUDIT_ACTOR_MISMATCH',
  );

  check(
    delta[0].payload?.pos_y?.before === START.pos_y &&
    delta[0].payload?.pos_y?.after === TARGET.pos_y,
    'AUDIT_POSITION_MISMATCH',
  );

  await ownedTable(TARGET);

  report.foreign_layout_unchanged =
    await foreignSnapshot() === baseline;

  check(
    report.foreign_layout_unchanged,
    'FOREIGN_LAYOUT_CHANGED',
  );

  report.results['PWA-STG-006'] = 'PASS';

  await page.screenshot({
    path: resolve(
      outputDir,
      `PWA_STAGING_RECOVERY_${stamp}.png`,
    ),
  });

  log('PWA_STG_006_PASS');

} catch (error) {
  // Keep incomplete executions under review.
  // Do not automatically classify harness failures as product bugs.
  report.failure_stage = report.stage;

  const reason = String(error.message || '');

  report.failure_reason =
    /^[A-Z0-9_]+$/.test(reason)
      ? reason
      : 'RUNNER_OR_ENVIRONMENT_ERROR';

  log('NOT_ACCEPTED', {
    stage: report.failure_stage,
    reason: report.failure_reason,
  });

} finally {
  // Capture observed browser counts before closing.
  if (page && !page.isClosed()) {
    try {
      const state = await page.evaluate(
        () => window.__qaPwaRecovery || null,
      );

      if (state) {
        report.browser_diagnostic = {
          attempts: state.attempts,
          prearm_attempts: state.prearmAttempts,
          native_patch_calls: state.nativePatchCalls,
          attempt_details: state.attemptDetails,
          server_status: state.serverStatus,
          gets_after_fault: state.getsAfterFault,
        };

        console.log(
          'Browser diagnostic:',
          JSON.stringify(report.browser_diagnostic),
        );
        report.patch_attempts = state.attempts;

        report.intercepted_patch_requests =
          routedPatches;

        report.unexpected_writes =
          state.unexpectedWrites + foreignWrites;
      }
    } catch {
      // Evidence may be incomplete if browser crashed.
    }
  }

  try {
    await context?.close();
    await browser?.close();

    report.browser_cleanup = true;

  } catch {
    report.browser_cleanup = false;
  }

  if (api && token && areaAttempted) {
    try {
      stage('CLEANUP');

      await cleanup();

    } catch {
      report.cleanup = 'PENDING_MANUAL';

      log('MANUAL_CLEANUP_REQUIRED', {
        area_name: AREA_NAME,
        area_id: areaId || null,
        table_code: TABLE_CODE,
        table_id: tableId || null,
      });
    }
  }

  if (api) {
    try {
      report.build_after = await verifyBuild();

      report.build_stable =
        report.build_before === SHA &&
        report.build_after === SHA;

      if (baseline && report.cleanup === 'PASS') {
        report.foreign_layout_unchanged =
          await foreignSnapshot() === baseline;
      }

    } catch {
      report.build_stable = false;
    }

    await api.dispose().catch(() => {});
  }

  report.unexpected_writes = Math.max(
    report.unexpected_writes,
    foreignWrites,
  );

  report.accepted =
    Object.values(report.results)
      .every(value => value === 'PASS') &&
    !report.failure_reason &&
    report.build_stable &&
    report.cleanup === 'PASS' &&
    report.browser_cleanup === true &&
    report.foreign_layout_unchanged &&
    report.unexpected_writes === 0;

  save();

  console.log('');
  console.log('===== PWA STAGING RECOVERY RESULT =====');

  for (const [id, result] of Object.entries(report.results)) {
    console.log(`${id}: ${result}`);
  }

  console.log(
    'Failure reason:',
    report.failure_reason || 'NONE',
  );

  console.log('QA area:', AREA_NAME);
  console.log('QA table:', TABLE_CODE);

  console.log(
    'Service Worker active:',
    report.service_worker_controlled,
  );

  console.log(
    'Browser PATCH attempts:',
    report.patch_attempts,
  );

  console.log(
    'Intercepted PATCH requests:',
    report.intercepted_patch_requests,
  );

  console.log(
    'Server commit confirmed:',
    report.server_commit_confirmed,
  );

  console.log(
    'Simulated response loss:',
    report.simulated_response_loss,
  );

  console.log(
    'SW reconciliation:',
    report.sw_reconciliation,
  );

  console.log(
    'Error notification:',
    report.error_notification,
  );

  console.log('Final UI:', report.final_ui_position);
  console.log('Final cache:', report.final_cached_position);
  console.log('Final server:', report.final_server_position);

  console.log('Outbox empty:', report.outbox_empty);
  console.log('Update audits:', report.update_audits);

  console.log(
    'Unexpected writes:',
    report.unexpected_writes,
  );

  console.log(
    'Foreign layout unchanged:',
    report.foreign_layout_unchanged,
  );

  console.log('Build stable:', report.build_stable);
  console.log('Cleanup:', report.cleanup);
  console.log('Accepted:', report.accepted);
  console.log('Evidence:', output);

  process.exitCode = report.accepted ? 0 : 1;
}
