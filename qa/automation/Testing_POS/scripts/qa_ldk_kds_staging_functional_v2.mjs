import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  evaluateAcceptance,
  assertFinalAcceptance,
} from './ldk_kds_acceptance_v2.mjs';

// V2 is deliberately not released for staging.
// A separate source/build/authorization review is required.

const APPROVAL_REFERENCE =
  String(process.env.LDK_KDS_APPROVAL_REF || '').trim();

const STAGING_RELEASED =
  process.env.LDK_KDS_V2_RELEASE === 'APPLY_LDK_KDS_V2' &&
  process.env.LDK_KDS_WRITE_APPROVED === 'true' &&
  APPROVAL_REFERENCE.length >= 4 &&
  !/^(ticket|reference|approved|test|none|n\/a)$/i
    .test(APPROVAL_REFERENCE);

if (!STAGING_RELEASED) {
  throw new Error('V2_STAGING_NOT_RELEASED');
}

const SOURCE_PATH =
  fileURLToPath(import.meta.url);

const HELPER_PATH =
  fileURLToPath(
    new URL('./ldk_kds_acceptance_v2.mjs', import.meta.url),
  );

const REPO_ROOT =
  fileURLToPath(
    new URL('../../../../', import.meta.url),
  );

const QA_SHA =
  execFileSync(
    'git',
    ['rev-parse', 'HEAD'],
    {
      cwd: REPO_ROOT,
      encoding: 'utf8',
    },
  ).trim();

const RUNNER_SHA256 =
  createHash('sha256')
    .update(readFileSync(SOURCE_PATH))
    .digest('hex');

const HELPER_SHA256 =
  createHash('sha256')
    .update(readFileSync(HELPER_PATH))
    .digest('hex');

import { chromium, request, expect } from '@playwright/test';
import { randomUUID, createHash } from 'node:crypto';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const releaseFiles = [
  'qa/automation/Testing_POS/scripts/qa_ldk_kds_staging_functional_v2.mjs',
  'qa/automation/Testing_POS/scripts/ldk_kds_acceptance_v2.mjs',
  'qa/automation/Testing_POS/scripts/tests/ldk_kds_acceptance_v2.test.mjs',
];

const gitOptions = {
  cwd: REPO_ROOT,
  encoding: 'utf8',
  stdio: ['ignore', 'pipe', 'pipe'],
};

if (
  execFileSync(
    'git',
    ['branch', '--show-current'],
    gitOptions,
  ).trim() !== 'ONLY_TESTING'
) {
  throw new Error('WRONG_BRANCH');
}

execFileSync(
  'git',
  ['ls-files', '--error-unmatch', '--', ...releaseFiles],
  gitOptions,
);

execFileSync(
  'git',
  ['diff', '--quiet', 'HEAD', '--', ...releaseFiles],
  gitOptions,
);

const BASE = 'https://staging.novapos.io.vn';
const SHA = '9aedf44e5e74bae513e1ff87cd7f7715adfce75f';
const OUTLET = 'bf3373d1-afba-406a-8b5c-edbe5b076a67';
const STAFF = '250ddb13-ee22-4f92-8546-70980e17ac29';

const RUN = randomUUID().slice(0, 8);
const DIR = 'D:/POS_SYSTEM_QA/evidence/AFG_POS';
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const prefix = `LDK_KDS_STAGING_FUNCTIONAL_V2_${stamp}`;
const output = resolve(DIR, `${prefix}.json`);

mkdirSync(DIR, { recursive: true });

const station = {
  name: `LDK-STATION-${RUN}`,
  id: null,
};

const area = {
  name: `LDK-AREA-${RUN}`,
  id: null,
};

const menus = [
  {
    name: `LDK-PHO-${RUN}`,
    initial: 34,
    id: null,
  },
  {
    name: `LDK-CHAGIO-${RUN}`,
    initial: 15,
    id: null,
  },
];

const fixtures = [
  {
    label: 'A',
    code: `LDK-A-${RUN}`,
    x: 2,
    y: 2,
    menuIndexes: [0, 1],
    items: [],
  },
  {
    label: 'B',
    code: `LDK-B-${RUN}`,
    x: 6,
    y: 2,
    menuIndexes: [0],
    items: [],
  },
];

const INVALID = [null, 0, -1, 'abc', '', 241];
const RANK = { RUSH: 0, VIP: 1, ALLERGY: 2, NORMAL: 3 };

const report = {
  suite: 'LDK-02E KDS Staging Functional',
  runner_version: 'V2',
  qa_sha: QA_SHA,
  runner_sha256: RUNNER_SHA256,
  helper_sha256: HELPER_SHA256,
  approval_reference: APPROVAL_REFERENCE,
  operator_attested_approval: true,
  approval_independently_verified: false,
  full_case_passed: false,
  environment: 'STAGING',
  expected_sha: SHA,
  outlet_id: OUTLET,
  run_id: RUN,

  station,
  area,
  menus,
  fixtures,

  stage: 'INITIALIZATION',

  results: {
    'QA-KDS-001': 'BLOCKED',
    'QA-KDS-002': 'BLOCKED',
    'QA-KDS-003': 'BLOCKED',
    'QA-KDS-006': 'BLOCKED',
    'QA-KDS-009': 'BLOCKED',
  },

  business_requests: 0,
  successful_business_requests: 0,
  expected_validation_rejections: 0,
  unexpected_writes_blocked: 0,
  browser_mutations_forwarded: 0,

  orders_created: 0,
  items_created: 0,
  payments_created: 0,

  external_bank_requests: 0,
  uncertain_mutation: false,
  foreign_resources_unchanged: false,
  active_owned_tickets: null,

  screenshots: [],
  timeline: [],

  build_stable: false,
  cleanup: 'NOT_REQUIRED',
  accepted: false,
};

let api;
let token;
let auth;
let profile;
let browser;
let baseline;
let arm = null;

const contexts = [];
const executed = new Set();

function save() {
  writeFileSync(
    output,
    JSON.stringify(report, null, 2),
    'utf8',
  );
}

function log(event, fields = {}) {
  report.timeline.push({
    at: new Date().toISOString(),
    event,
    ...fields,
  });

  console.log(event, JSON.stringify(fields));
  save();
}

function stage(name) {
  report.stage = name;
  log('STAGE', { name });
}

function check(ok, reason) {
  if (!ok) throw new Error(reason);
}

function safeError(error) {
  const message = String(error?.message || '');

  return /^[A-Z0-9_:-]+$/.test(message)
    ? message
    : 'ASSERTION_OR_RUNNER_ERROR';
}

function record(id, verdict, details = {}) {
  report.results[id] = verdict;
  log('CHECKPOINT', { id, verdict, ...details });
}

const validId = value =>
  typeof value === 'string' &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
    .test(value);

const delay = ms =>
  new Promise(resolve => setTimeout(resolve, ms));

function canonical(value) {
  if (Array.isArray(value)) {
    return value.map(canonical);
  }

  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value).sort()
        .map(key => [key, canonical(value[key])]),
    );
  }

  return value;
}

const same = (a, b) =>
  JSON.stringify(canonical(a)) ===
  JSON.stringify(canonical(b));

function hash(value) {
  return createHash('sha256')
    .update(JSON.stringify(canonical(value)))
    .digest('hex');
}

function timestamp(value) {
  if (typeof value !== 'string') return NaN;

  return Date.parse(
    /(?:Z|[+-]\d{2}:\d{2})$/i.test(value)
      ? value
      : `${value}Z`,
  );
}

function cents(value) {
  const raw = String(value);

  check(
    /^\d+(?:\.\d+)?$/.test(raw),
    'INVALID_MONEY',
  );

  const [whole, fraction = ''] = raw.split('.');

  check(
    !/[1-9]/.test(fraction.slice(2)),
    'INVALID_MONEY_PRECISION',
  );

  return BigInt(whole) * 100n +
    BigInt(fraction.padEnd(2, '0').slice(0, 2));
}

function money(value) {
  return `${value / 100n}.` +
    String(value % 100n).padStart(2, '0');
}

async function http(
  method,
  path,
  data,
  authenticated = true,
  key = randomUUID(),
) {
  check(
    path.startsWith('/') && !path.startsWith('//'),
    'INVALID_REQUEST_PATH',
  );

  return api.fetch(path, {
    method,
    headers: {
      'Cache-Control': 'no-cache',

      ...(authenticated && token
        ? { Authorization: `Bearer ${token}` }
        : {}),

      ...(method !== 'GET'
        ? { 'Idempotency-Key': key }
        : {}),
    },

    ...(data === undefined ? {} : { data }),

    maxRetries: 0,
    maxRedirects: 0,
    failOnStatusCode: false,
    timeout: 20000,
  });
}

async function get(path, authenticated = true) {
  const response = await http(
    'GET', path, undefined, authenticated,
  );

  check(
    response.status() === 200,
    `GET_HTTP_${response.status()}`,
  );

  return response.json();
}

async function rows(path) {
  const value = await get(path);

  check(Array.isArray(value), 'INVALID_ARRAY_RESPONSE');

  return value;
}

async function verifyBuild() {
  const value = await get('/version', false);

  check(
    value.commit === SHA &&
    value.environment === 'staging',
    'BLOCKED_BUILD_CHANGED',
  );

  return value.commit;
}

const listMenu = () =>
  rows('/api/v1/menu?available_only=false');

const listStations = () =>
  rows('/api/v1/kitchen/stations');

const listAreas = () =>
  rows('/api/v1/areas');

const listTables = () =>
  rows('/api/v1/tables');

async function ownedMenu(m) {
  check(menus.includes(m) && validId(m.id), 'MENU_ID_REQUIRED');

  const value = (await listMenu()).find(row => row.id === m.id);

  check(
    value?.name === m.name &&
    value.station_id === station.id,
    'MENU_OWNERSHIP_MISMATCH',
  );

  return value;
}

async function ownedStation() {
  const value = (await listStations())
    .find(row => row.id === station.id);

  check(
    value?.name === station.name,
    'STATION_OWNERSHIP_MISMATCH',
  );

  return value;
}

async function ownedArea() {
  const value = (await listAreas())
    .find(row => row.id === area.id);

  check(
    value?.name === area.name,
    'AREA_OWNERSHIP_MISMATCH',
  );

  return value;
}

async function ownedTable(f) {
  check(
    fixtures.includes(f) && validId(f.tableId),
    'TABLE_ID_REQUIRED',
  );

  const value = (await listTables())
    .find(row => row.id === f.tableId);

  check(
    value?.code === f.code &&
    value.area_id === area.id &&
    value.seats === 2 &&
    value.merged_into_table_id === null,
    'TABLE_OWNERSHIP_MISMATCH',
  );

  return value;
}

function orderPath(f) {
  check(
    fixtures.includes(f) && validId(f.orderId),
    'ORDER_ID_REQUIRED',
  );

  return `/api/v1/orders/${f.orderId}`;
}

function itemPath(f, item) {
  check(
    f.items.includes(item) && validId(item.id),
    'ITEM_ID_REQUIRED',
  );

  return `${orderPath(f)}/items/${item.id}`;
}

async function detail(f) {
  const value = await get(orderPath(f));

  check(
    value.id === f.orderId &&
    value.table_session_id === f.sessionId,
    'ORDER_OWNERSHIP_MISMATCH',
  );

  return value;
}

function expectedLines(f) {
  return f.menuIndexes.map((index, i) => ({
    menu_item_id: menus[index].id,
    quantity: 1,
    priority: 'NORMAL',
    note: `LDK-QA-${RUN}-${f.label}-${i}`,
  }));
}

function exactItems(f, order) {
  return Array.isArray(order.items) &&
    order.items.length === f.items.length &&
    f.items.length === f.menuIndexes.length &&
    f.items.every(item =>
      order.items.some(row =>
        row.id === item.id &&
        row.menu_item_id === item.menu_item_id &&
        row.note === item.note &&
        row.quantity === 1
      )
    );
}

async function foreignSnapshot() {
  const sort = data =>
    data.sort((a, b) => a.id.localeCompare(b.id));

  return hash({
    stations: sort(
      (await listStations())
        .filter(row => row.id !== station.id),
    ),

    menus: sort(
      (await listMenu()).filter(row =>
        !menus.some(m => m.id === row.id)
      ),
    ),

    tables: sort(
      (await listTables())
        .filter(row =>
          !fixtures.some(f => f.tableId === row.id)
        )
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
        })),
    ),

    areas: sort(
      (await listAreas())
        .filter(row => row.id !== area.id)
        .map(row => ({
          id: row.id,
          name: row.name,
          sort_order: row.sort_order,
          rows: row.rows,
          cols: row.cols,
          decor: row.decor,
          is_active: row.is_active,
        })),
    ),
  });
}

// ============================================================
// STRICT WRITE ALLOWLIST
// ============================================================

function menuCreateAllowed(body, m) {
  return !m.id &&
    validId(station.id) &&
    body?.name === m.name &&
    Number(body.price) === 10000 &&
    body.station_id === station.id &&
    body.category_id === null &&
    body.prep_minutes === m.initial &&
    body.course === 'MAIN' &&
    body.is_available === true &&
    body.image_url === null &&
    body.description === null &&
    same(Object.keys(body).sort(), [
      'category_id',
      'course',
      'description',
      'image_url',
      'is_available',
      'name',
      'prep_minutes',
      'price',
      'station_id',
    ]);
}

function allowed(method, path, data, expected) {
  if (method === 'POST') {
    if (path === '/api/v1/kitchen/stations') {
      return !station.id &&
        same(data, {
          name: station.name,
          is_active: true,
        });
    }

    if (path === '/api/v1/areas') {
      return !area.id &&
        data?.name === area.name &&
        Number.isInteger(data.sort_order) &&
        data.sort_order >= 0 &&
        data.sort_order <= 10000 &&
        Object.keys(data).length === 2;
    }

    if (path === '/api/v1/menu') {
      return menus.some(m => menuCreateAllowed(data, m));
    }

    if (path === '/api/v1/tables') {
      return validId(area.id) &&
        fixtures.some(f =>
          !f.tableId &&
          same(data, {
            code: f.code,
            area_id: area.id,
            seats: 2,
            shape: 'RECT',
            rotated: false,
            pos_x: f.x,
            pos_y: f.y,
          })
        );
    }

    if (path === '/api/v1/orders') {
      return fixtures.some(f =>
        validId(f.sessionId) &&
        !f.orderId &&
        same(data, { table_session_id: f.sessionId })
      );
    }
  }

  if (method === 'PATCH') {
    if (
      validId(station.id) &&
      path === `/api/v1/kitchen/stations/${station.id}`
    ) {
      return same(data, { is_active: false });
    }

    if (
      validId(area.id) &&
      path === `/api/v1/areas/${area.id}`
    ) {
      return same(data, { is_active: false });
    }

    for (const m of menus) {
      if (
        validId(m.id) &&
        path === `/api/v1/menu/${m.id}`
      ) {
        if (same(data, { is_available: false })) {
          return true;
        }

        if (Object.keys(data || {}).length !== 1) {
          return false;
        }

        if (expected === 422) {
          return m === menus[1] &&
            INVALID.some(value =>
              same(data, { prep_minutes: value })
            );
        }

        return m === menus[0]
          ? same(data, { prep_minutes: 30 })
          : [1, 240, 15].some(value =>
              same(data, { prep_minutes: value })
            );
      }
    }
  }

  for (const f of fixtures) {
    if (validId(f.tableId)) {
      const root = `/api/v1/tables/${f.tableId}`;

      if (
        method === 'POST' &&
        path === `${root}/open-session`
      ) {
        return !f.sessionId &&
          same(data, { guest_count: 1 });
      }

      if (
        method === 'POST' &&
        path === `${root}/mark-clean`
      ) {
        return f.closed === true && data === undefined;
      }

      if (method === 'PATCH' && path === root) {
        return same(data, { is_active: false });
      }
    }

    if (!validId(f.orderId)) continue;

    const root = orderPath(f);

    if (
      method === 'POST' &&
      path === `${root}/items`
    ) {
      return f.items.length === 0 &&
        report.items_created + f.menuIndexes.length <= 3 &&
        same(data, { items: expectedLines(f) });
    }

    if (
      method === 'POST' &&
      [
        `${root}/send-to-kitchen`,
        `${root}/request-billing`,
        `${root}/close`,
      ].includes(path)
    ) {
      return data === undefined;
    }

    if (
      method === 'POST' &&
      path === `${root}/payments`
    ) {
      return !f.paymentId &&
        report.payments_created < 2 &&
        typeof f.amount === 'string' &&
        same(data, {
          method: 'CASH',
          amount: f.amount,
          expected_total: f.expectedTotal,
          note: `LDK QA TEST ONLY ${RUN}-${f.label}`,
        });
    }

    for (const item of f.items) {
      const target = itemPath(f, item);

      if (
        method === 'POST' &&
        [
          `${target}/mark-ready`,
          `${target}/pickup`,
          `${target}/served`,
        ].includes(path)
      ) {
        return data === undefined;
      }

      if (
        method === 'PATCH' &&
        f === fixtures[1] &&
        path === `${target}/priority`
      ) {
        return same(data, { priority: 'RUSH' });
      }
    }
  }

  return false;
}

async function write(
  label,
  method,
  path,
  data,
  expected = 200,
  adopt = null,
  browserKey = undefined,
) {
  check(
    process.env.LDK_KDS_WRITE_APPROVED === 'true' &&
    profile?.id === STAFF &&
    profile?.outlet_id === OUTLET,
    'BLOCKED_WRITE_SCOPE',
  );

  check(
    !report.uncertain_mutation,
    'BLOCKED_UNCERTAIN_MUTATION',
  );

  check(
    report.business_requests < 48,
    'BLOCKED_WRITE_BUDGET',
  );

  check(
    !executed.has(label),
    'BLOCKED_DUPLICATE_OPERATION',
  );

  if (!allowed(method, path, data, expected)) {
    report.unexpected_writes_blocked++;
    throw new Error('BLOCKED_UNEXPECTED_WRITE');
  }

  await verifyBuild();

  executed.add(label);
  report.business_requests++;
  report.cleanup = 'PENDING_MANUAL';

  report.last_mutation = {
    label,
    method,
    path,
    expected,
  };

  log('WRITE_ATTEMPT', report.last_mutation);

  try {
    const response = await http(
      method,
      path,
      data,
      true,
      browserKey || randomUUID(),
    );

    const status = response.status();

    log('WRITE_RESPONSE', {
      label,
      method,
      path,
      status,
    });

    check(
      status === expected,
      `UNEXPECTED_WRITE_HTTP_${status}`,
    );

    const value = await response.json();

    if (adopt) adopt(value);

    if (status === 422) {
      report.expected_validation_rejections++;
    } else {
      report.successful_business_requests++;
    }

    save();

    return value;

  } catch (error) {
    // Never retry a write with an unknown outcome.
    report.uncertain_mutation = true;
    save();
    throw error;
  }
}

const post = (label, path, data, status = 200, adopt = null) =>
  write(label, 'POST', path, data, status, adopt);

const patch = (label, path, data, status = 200) =>
  write(label, 'PATCH', path, data, status);

async function audit(entityType, id, action) {
  const params = new URLSearchParams({
    entity_type: entityType,
    entity_id: id,
    action,
    limit: '500',
    offset: '0',
  });

  return rows(`/api/v1/audit-logs?${params}`);
}

function auditDelta(before, after) {
  const ids = new Set(before.map(row => row.id));

  return after.filter(row => !ids.has(row.id));
}

function verifyActor(row) {
  check(
    row?.staff_id === STAFF &&
    row.staff_role === 'SUPERVISOR',
    'AUDIT_ACTOR_MISMATCH',
  );
}

async function screenshot(locator, label) {
  const filename = `${prefix}_${label}.png`;

  await locator.screenshot({
    path: resolve(DIR, filename),
    animations: 'disabled',
  });

  report.screenshots.push(filename);
  save();
}

// ============================================================
// BROWSER GUARD AND REAL MENU UI SUBMISSION
// ============================================================

async function newContext(mode) {
  const context = await browser.newContext({
    serviceWorkers: 'block',
    viewport: { width: 1440, height: 1000 },
    timezoneId: 'Asia/Ho_Chi_Minh',
  });

  contexts.push(context);

  check(
    typeof context.routeWebSocket === 'function',
    'WEBSOCKET_GUARD_REQUIRED',
  );

  // Polling and explicit refresh are tested.
  // Live WebSocket delivery is not asserted in this runner.
  await context.routeWebSocket('**/*', ws => ws.close());

  await context.addInitScript(
    ({ base, authData, permissions }) => {
      if (location.origin !== base) return;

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
    },
  );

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

    if (['GET', 'HEAD', 'OPTIONS'].includes(method)) {
      return route.abort();
    }

    const active = arm;

    if (
      mode !== 'MENU' ||
      !active ||
      active.started ||
      url.origin !== BASE ||
      url.pathname !== active.path ||
      url.search ||
      method !== active.method
    ) {
      report.unexpected_writes_blocked++;
      save();
      return route.abort();
    }

    active.started = true;

    try {
      const body = req.postDataJSON();
      const key = req.headers()['idempotency-key'];

      check(
        typeof key === 'string' && key.length > 0,
        'BROWSER_IDEMPOTENCY_KEY_MISSING',
      );

      check(
        active.validate(body),
        'BROWSER_PAYLOAD_MISMATCH',
      );

      const result = await write(
        active.label,
        active.method,
        active.path,
        body,
        active.expected,
        active.adopt,
        key,
      );

      report.browser_mutations_forwarded++;

      await route.fulfill({
        status: active.expected,
        contentType: 'application/json',
        body: JSON.stringify(result),
      });

      active.done = true;
      save();

    } catch (error) {
      active.error = safeError(error);
      save();
      await route.abort().catch(() => {});
    }
  });

  return context;
}

async function menuSubmit(page, options) {
  check(arm === null, 'BROWSER_ARM_ALREADY_ACTIVE');

  const current = {
    ...options,
    started: false,
    done: false,
    error: null,
  };

  arm = current;

  try {
    await page.locator(
      'button[type="submit"][form="nova-item-form"]',
    ).click();

    await expect.poll(
      () => current.done || Boolean(current.error),
      { timeout: 30000 },
    ).toBe(true);

    check(
      !current.error && current.done,
      current.error || 'BROWSER_WRITE_NOT_CONFIRMED',
    );

    await expect(page).toHaveURL(
      /\/admin\/menu\/categories$/,
      { timeout: 15000 },
    );

  } finally {
    if (current.started && !current.done && !current.error) {
      report.uncertain_mutation = true;
    }

    arm = null;
    save();
  }
}

async function createMenuUI(page, m) {
  await page.goto(`${BASE}/admin/menu/new`);

  await expect(page.locator('#nova-item-form'))
    .toBeVisible({ timeout: 15000 });

  await page.locator('#nova-item-name').fill(m.name);
  await page.locator('#nova-item-price').fill('10000');

  await page.locator('#nova-item-prep')
    .fill(String(m.initial));

  await page.locator('#nova-item-station')
    .selectOption(station.id);

  await expect(page.locator('#nova-item-course'))
    .toHaveValue('MAIN');

  await expect(page.locator('#nova-item-available'))
    .toBeChecked();

  await menuSubmit(page, {
    label: `CREATE_MENU_${m.initial}`,
    method: 'POST',
    path: '/api/v1/menu',
    expected: 201,

    validate: body => menuCreateAllowed(body, m),

    adopt: value => {
      check(validId(value.id), 'MENU_ID_NOT_CONFIRMED');

      m.id = value.id;
      save();

      check(
        value.name === m.name &&
        value.station_id === station.id &&
        value.prep_minutes === m.initial &&
        value.is_available === true,
        'MENU_CREATION_MISMATCH',
      );
    },
  });

  await page.goto(`${BASE}/admin/menu/${m.id}/edit`);

  await expect(page.locator('#nova-item-prep'))
    .toHaveValue(String(m.initial), { timeout: 15000 });

  const saved = await ownedMenu(m);

  check(
    saved.prep_minutes === m.initial,
    'MENU_PREP_NOT_PERSISTED',
  );

  await screenshot(
    page.locator('#nova-item-form'),
    `MENU_${m.initial}_SAVED`,
  );
}

async function editMenuUI(page, m, value, label) {
  const before = await ownedMenu(m);

  await page.goto(`${BASE}/admin/menu/${m.id}/edit`);

  await expect(page.locator('#nova-item-prep'))
    .toHaveValue(String(before.prep_minutes), {
      timeout: 15000,
    });

  await page.locator('#nova-item-prep')
    .fill(String(value));

  await menuSubmit(page, {
    label,
    method: 'PATCH',
    path: `/api/v1/menu/${m.id}`,
    expected: 200,

    validate: body =>
      same(body, { prep_minutes: value }),
  });

  await page.goto(`${BASE}/admin/menu/${m.id}/edit`);

  await expect(page.locator('#nova-item-prep'))
    .toHaveValue(String(value), { timeout: 15000 });

  const after = await ownedMenu(m);

  check(
    same(after, { ...before, prep_minutes: value }),
    'MENU_EDIT_CHANGED_OTHER_FIELDS',
  );
}

// ============================================================
// OWNED ORDER FIXTURES
// ============================================================

async function createTable(f) {
  await post(
    `CREATE_TABLE_${f.label}`,
    '/api/v1/tables',
    {
      code: f.code,
      area_id: area.id,
      seats: 2,
      shape: 'RECT',
      rotated: false,
      pos_x: f.x,
      pos_y: f.y,
    },
    201,
    value => {
      check(validId(value.id), 'TABLE_ID_NOT_CONFIRMED');

      f.tableId = value.id;
      save();

      check(
        value.code === f.code &&
        value.area_id === area.id,
        'TABLE_CREATE_MISMATCH',
      );
    },
  );

  const table = await ownedTable(f);

  check(
    table.status === 'AVAILABLE' &&
    table.current_session_id === null &&
    table.ordered_items === 0 &&
    table.ready_items === 0,
    'TABLE_NOT_EMPTY',
  );
}

async function sendOrder(f) {
  await ownedTable(f);

  for (const index of f.menuIndexes) {
    const menu = await ownedMenu(menus[index]);

    check(
      menu.is_available === true,
      'MENU_NOT_AVAILABLE',
    );
  }

  await post(
    `OPEN_SESSION_${f.label}`,
    `/api/v1/tables/${f.tableId}/open-session`,
    { guest_count: 1 },
    201,
    value => {
      check(validId(value.id), 'SESSION_ID_NOT_CONFIRMED');

      f.sessionId = value.id;
      save();

      check(
        value.table_id === f.tableId &&
        value.status === 'OPEN',
        'SESSION_CREATE_MISMATCH',
      );
    },
  );

  await post(
    `CREATE_ORDER_${f.label}`,
    '/api/v1/orders',
    { table_session_id: f.sessionId },
    201,
    value => {
      check(validId(value.id), 'ORDER_ID_NOT_CONFIRMED');

      f.orderId = value.id;
      report.orders_created++;
      save();

      check(
        value.table_session_id === f.sessionId,
        'ORDER_CREATE_MISMATCH',
      );
    },
  );

  const lines = expectedLines(f);

  await post(
    `ADD_ITEMS_${f.label}`,
    `${orderPath(f)}/items`,
    { items: lines },
    201,
    value => {
      check(
        Array.isArray(value.items) &&
        value.items.length === lines.length,
        'ITEM_COUNT_MISMATCH',
      );

      f.items = lines.map(line => {
        const matches = value.items.filter(row =>
          row.note === line.note &&
          row.menu_item_id === line.menu_item_id &&
          row.quantity === 1 &&
          row.priority === 'NORMAL'
        );

        check(
          matches.length === 1 &&
          validId(matches[0].id),
          'ITEM_IDENTITY_MISMATCH',
        );

        return {
          id: matches[0].id,
          menu_item_id: line.menu_item_id,
          note: line.note,
        };
      });

      check(
        new Set(f.items.map(item => item.id)).size ===
          lines.length,
        'DUPLICATE_ITEM_ID',
      );

      report.items_created += f.items.length;
      save();
    },
  );

  await post(
    `SEND_KITCHEN_${f.label}`,
    `${orderPath(f)}/send-to-kitchen`,
    undefined,
    200,
    value => {
      check(
        value.kitchen_queue_entries_created === f.items.length,
        'SEND_QUEUE_COUNT_MISMATCH',
      );

      f.sent = true;
      save();
    },
  );

  const order = await detail(f);

  check(
    exactItems(f, order) &&
    order.items.every(item => item.status === 'SENT'),
    'SENT_ORDER_MISMATCH',
  );

  log('ORDER_SENT', {
    label: f.label,
    items: f.items.length,
  });
}

async function queue() {
  const all = await rows(
    `/api/v1/kitchen/queue?station_id=${station.id}&status=QUEUED`,
  );

  check(
    all.every(row =>
      row.station_id === station.id &&
      fixtures.some(f =>
        f.orderId === row.order_id &&
        f.code === row.table_code &&
        f.items.some(item => item.id === row.order_item_id)
      )
    ),
    'FOREIGN_ITEM_IN_OWNED_STATION',
  );

  return all;
}

function queueRow(data, f, item) {
  const matches = data.filter(row =>
    row.order_id === f.orderId &&
    row.order_item_id === item.id
  );

  check(matches.length === 1, 'QUEUE_ITEM_NOT_UNIQUE');

  return matches[0];
}

function verifyPrep(row, minutes) {
  check(
    row.prep_minutes === minutes &&
    row.status === 'QUEUED' &&
    row.item_status === 'SENT',
    'QUEUE_PREP_OR_STATE_MISMATCH',
  );

  const suggested = timestamp(row.suggested_start_at);
  const eta = timestamp(row.eta_at);

  check(
    Number.isFinite(suggested) &&
    Number.isFinite(eta) &&
    eta >= suggested + minutes * 60000,
    'ETA_SNAPSHOT_MISMATCH',
  );
}

function verifySort(data) {
  const sorted = [...data].sort((a, b) =>
    RANK[a.priority] - RANK[b.priority] ||
    timestamp(a.suggested_start_at || a.queued_at) -
      timestamp(b.suggested_start_at || b.queued_at) ||
    timestamp(a.queued_at) - timestamp(b.queued_at)
  );

  check(
    same(
      data.map(row => row.id),
      sorted.map(row => row.id),
    ),
    'QUEUE_SORT_MISMATCH',
  );
}

function queueEvidence(data) {
  return data.map(row => ({
    ticket_id: row.id,
    order_id: row.order_id,
    item_id: row.order_item_id,
    table: row.table_code,
    priority: row.priority,
    prep_minutes: row.prep_minutes,
    suggested_start_at: row.suggested_start_at,
    queued_at: row.queued_at,
    eta_at: row.eta_at,
  }));
}

const card = (page, f) =>
  page.getByTestId('kds-table-card').filter({
    has: page.locator('.nova-kds-table').filter({
      hasText: f.code,
    }),
  });

const linkFor = row =>
  `/kitchen/orders/${row.order_id}/items/${row.order_item_id}`;

function groupedLinks(data) {
  const tables = new Map();

  for (const row of data) {
    if (!tables.has(row.table_code)) {
      tables.set(row.table_code, []);
    }

    tables.get(row.table_code).push(linkFor(row));
  }

  return [...tables.values()];
}

async function actualGroups(page) {
  return page.getByTestId('kds-table-card')
    .evaluateAll(cards =>
      cards.map(card =>
        [...card.querySelectorAll('.nova-kds-detail-link')]
          .map(link => link.getAttribute('href'))
      )
    );
}

async function verifyKds(page, data) {
  const groups = groupedLinks(data);

  await expect.poll(
    () => actualGroups(page),
    { timeout: 15000 },
  ).toEqual(groups);

  for (const row of data) {
    const locator = page.locator(
      `.nova-kds-item:has(a[href="${linkFor(row)}"])`,
    );

    await expect(locator).toHaveCount(1);

    await expect(
      locator.locator('.nova-kds-prep'),
    ).toContainText(`≈ ${row.prep_minutes}p`);

    await expect(
      locator.getByTestId('kds-eta'),
    ).toBeVisible();

    if (row.priority === 'RUSH') {
      const f = fixtures.find(
        f => f.code === row.table_code,
      );

      await expect(
        card(page, f).getByTestId('kds-priority'),
      ).toHaveText('Gấp');
    }
  }

  const expectedTables = [
    ...new Set(data.map(row => row.table_code)),
  ];

  const actualTables = (
    await page.locator('.nova-kds-table').allTextContents()
  ).map(value => value.replace(/^Bàn\s*/, '').trim());

  check(
    same(actualTables, expectedTables),
    'KDS_TABLE_ORDER_MISMATCH',
  );

  return actualTables;
}

async function openKds(page) {
  await page.goto(`${BASE}/kitchen`);

  const select = page.locator('#nova-station-filter');

  await expect(select).toBeVisible({ timeout: 15000 });

  await select.selectOption(station.id);

  await expect(select).toHaveValue(station.id);
}

async function reloadKds(page) {
  await page.reload();

  const select = page.locator('#nova-station-filter');

  await expect(select).toBeVisible({ timeout: 15000 });

  await select.selectOption(station.id);

  await expect(select).toHaveValue(station.id);
}

// ============================================================
// APPROVED LIFECYCLE AND CLEANUP
// ============================================================

async function finishOrder(f) {
  check(
    f.sent && validId(f.orderId),
    'UNCONFIRMED_ORDER_REQUIRES_MANUAL_REVIEW',
  );

  let order = await detail(f);

  check(
    exactItems(f, order),
    'ORDER_CHANGED_OUTSIDE_FIXTURE',
  );

  if (order.status === 'CLOSED') {
    check(
      f.paymentId && f.paid,
      'UNKNOWN_CLOSED_ORDER',
    );

    f.closed = true;
    return;
  }

  const table = await ownedTable(f);

  check(
    table.current_session_id === f.sessionId,
    'SESSION_OWNERSHIP_CHANGED',
  );

  if (order.status !== 'PAID' && order.status !== 'BILLING') {
    for (const item of f.items) {
      order = await detail(f);

      check(
        exactItems(f, order),
        'ORDER_ITEMS_CHANGED',
      );

      let current = order.items.find(
        row => row.id === item.id,
      );

      const root = itemPath(f, item);

      if (current.status === 'SENT') {
        await post(
          `READY_${item.id}`,
          `${root}/mark-ready`,
        );

        current = (await detail(f)).items
          .find(row => row.id === item.id);
      }

      if (current.status === 'READY') {
        await post(
          `PICKUP_${item.id}`,
          `${root}/pickup`,
        );

        current = (await detail(f)).items
          .find(row => row.id === item.id);
      }

      if (current.status === 'PICKED_UP') {
        await post(
          `SERVED_${item.id}`,
          `${root}/served`,
        );

        current = (await detail(f)).items
          .find(row => row.id === item.id);
      }

      check(
        current.status === 'SERVED',
        'ITEM_NOT_SAFELY_SERVED',
      );
    }

    order = await detail(f);

    check(
      order.status === 'SERVED' &&
      exactItems(f, order) &&
      order.items.every(item => item.status === 'SERVED'),
      'ORDER_NOT_SERVED',
    );

    await post(
      `BILLING_${f.label}`,
      `${orderPath(f)}/request-billing`,
    );

    order = await detail(f);
  }

  if (order.status === 'BILLING') {
    const payment = await get(
      `${orderPath(f)}/payments`,
    );

    check(
      payment.order_id === f.orderId &&
      payment.order_status === 'BILLING' &&
      Array.isArray(payment.payments) &&
      payment.payments.length === 0 &&
      cents(payment.summary.pending) === 0n,
      'PAYMENT_PRECONDITION_MISMATCH',
    );

    const amount = cents(payment.summary.remaining);

    check(
      amount > 0n &&
      amount === cents(payment.summary.total) &&
      amount === cents(order.total) &&
      amount <= 3000000n,
      'CASH_AMOUNT_OUTSIDE_SAFE_SCOPE',
    );

    f.amount = money(amount);
    f.expectedTotal = payment.summary.total;

    await post(
      `PAYMENT_${f.label}`,
      `${orderPath(f)}/payments`,
      {
        method: 'CASH',
        amount: f.amount,
        expected_total: f.expectedTotal,
        note: `LDK QA TEST ONLY ${RUN}-${f.label}`,
      },
      201,
      value => {
        check(
          validId(value.payment?.id),
          'PAYMENT_ID_NOT_CONFIRMED',
        );

        f.paymentId = value.payment.id;
        report.payments_created++;
        save();

        check(
          value.payment.status === 'SUCCEEDED' &&
          value.order_status === 'PAID' &&
          cents(value.summary.remaining) === 0n,
          'CASH_PAYMENT_NOT_CONFIRMED',
        );

        f.paid = true;
        save();
      },
    );

    order = await detail(f);
  }

  const payment = await get(
    `${orderPath(f)}/payments`,
  );

  check(
    order.status === 'PAID' &&
    f.paid &&
    validId(f.paymentId) &&
    payment.payments.length === 1 &&
    payment.payments[0].id === f.paymentId &&
    cents(payment.summary.remaining) === 0n,
    'PAYMENT_PERSISTENCE_MISMATCH',
  );

  await post(
    `CLOSE_${f.label}`,
    `${orderPath(f)}/close`,
  );

  check(
    (await detail(f)).status === 'CLOSED',
    'ORDER_NOT_CLOSED',
  );

  f.closed = true;
  save();

  log('ORDER_CLOSED', {
    label: f.label,
    payment_method: 'CASH',
    amount: f.amount,
  });
}

async function verifyNoActiveTickets() {
  const ids = new Set(
    fixtures.map(f => f.orderId).filter(Boolean),
  );

  let count = 0;

  for (const status of ['QUEUED', 'IN_PROGRESS']) {
    const all = await rows(
      `/api/v1/kitchen/queue?status=${status}`,
    );

    count += all.filter(row =>
      ids.has(row.order_id) ||
      (station.id && row.station_id === station.id)
    ).length;
  }

  report.active_owned_tickets = count;

  check(count === 0, 'ACTIVE_KITCHEN_TICKETS_REMAIN');

  const expeditor = await rows(
    '/api/v1/kitchen/expeditor',
  );

  check(
    !expeditor.some(group =>
      fixtures.some(f =>
        f.sessionId &&
        group.table_session_id === f.sessionId
      )
    ),
    'ACTIVE_EXPEDITOR_GROUP_REMAINS',
  );
}

async function cleanup() {
  if (report.business_requests === 0) return;

  stage('CLEANUP');

  check(
    !report.uncertain_mutation,
    'MANUAL_RECONCILIATION_REQUIRED',
  );

  await verifyBuild();

  // Complete only already-created and confirmed SENT orders.
  // Never create replacement orders during cleanup.
  for (const f of fixtures) {
    if (!f.sessionId) continue;

    check(
      f.orderId && f.sent,
      'PARTIAL_FIXTURE_REQUIRES_MANUAL_CLEANUP',
    );

    await finishOrder(f);
  }

  await verifyNoActiveTickets();

  const contained = (await listTables())
    .filter(row => row.area_id === area.id);

  if (area.id) {
    check(
      contained.every(row =>
        fixtures.some(f => f.tableId === row.id)
      ),
      'FOREIGN_TABLE_IN_QA_AREA',
    );
  }

  for (const f of fixtures) {
    if (!f.tableId || f.inactive) continue;

    let table = await ownedTable(f);

    if (table.status === 'CLEANING' && f.closed) {
      await post(
        `MARK_CLEAN_${f.label}`,
        `/api/v1/tables/${f.tableId}/mark-clean`,
      );

      table = await ownedTable(f);
    }

    check(
      table.status === 'AVAILABLE' &&
      table.current_session_id === null &&
      table.ordered_items === 0 &&
      table.ready_items === 0,
      'TABLE_NOT_SAFE_TO_DEACTIVATE',
    );

    await patch(
      `DEACTIVATE_TABLE_${f.label}`,
      `/api/v1/tables/${f.tableId}`,
      { is_active: false },
    );

    check(
      !(await listTables()).some(
        row => row.id === f.tableId,
      ),
      'TABLE_DEACTIVATION_FAILED',
    );

    f.inactive = true;
    save();
  }

  if (area.id) {
    check(
      (await ownedArea()).table_count === 0 &&
      !(await listTables()).some(
        row => row.area_id === area.id,
      ),
      'AREA_NOT_EMPTY',
    );

    await patch(
      'DEACTIVATE_AREA',
      `/api/v1/areas/${area.id}`,
      { is_active: false },
    );

    check(
      (await ownedArea()).is_active === false,
      'AREA_DEACTIVATION_FAILED',
    );

    area.inactive = true;
    save();
  }

  for (const m of menus) {
    if (!m.id || m.inactive) continue;

    await ownedMenu(m);

    await patch(
      `DEACTIVATE_MENU_${m.initial}`,
      `/api/v1/menu/${m.id}`,
      { is_available: false },
    );

    check(
      (await ownedMenu(m)).is_available === false,
      'MENU_DEACTIVATION_FAILED',
    );

    m.inactive = true;
    save();
  }

  if (station.id) {
    await ownedStation();

    check(
      !(await listMenu()).some(row =>
        row.station_id === station.id &&
        (
          !menus.some(m => m.id === row.id) ||
          row.is_available === true
        )
      ),
      'STATION_HAS_UNAPPROVED_OR_ACTIVE_MENU',
    );

    await patch(
      'DEACTIVATE_STATION',
      `/api/v1/kitchen/stations/${station.id}`,
      { is_active: false },
    );

    check(
      (await ownedStation()).is_active === false,
      'STATION_DEACTIVATION_FAILED',
    );

    station.inactive = true;
    save();
  }

  report.cleanup = 'PASS';

  log('CLEANUP_PASS');
}

// ============================================================
// MAIN EXECUTION
// ============================================================

try {
  stage('PREFLIGHT');

  check(
    process.env.LDK_KDS_WRITE_APPROVED === 'true' &&
    process.env.LDK_QA_USERNAME === 'qa3_admin' &&
    process.env.LDK_QA_PASSWORD,
    'BLOCKED_APPROVAL_OR_CREDENTIALS',
  );

  api = await request.newContext({
    baseURL: BASE,
    timeout: 20000,
  });

  report.build_before = await verifyBuild();

  check(
    (await get('/health', false)).status === 'ok',
    'BLOCKED_STAGING_HEALTH',
  );

  const login = await http(
    'POST',
    '/api/v1/auth/login',
    {
      username: process.env.LDK_QA_USERNAME,
      password: process.env.LDK_QA_PASSWORD,
    },
    false,
  );

  check(
    login.status() === 200,
    `LOGIN_HTTP_${login.status()}`,
  );

  auth = await login.json();
  token = auth.access_token;

  check(
    typeof token === 'string' &&
    token.length > 0 &&
    Number.isFinite(auth.expires_in_minutes) &&
    auth.expires_in_minutes > 0,
    'INVALID_AUTH_RESPONSE',
  );

  profile = await get('/api/v1/auth/me');

  check(
    profile.username === 'qa3_admin' &&
    profile.id === STAFF &&
    profile.outlet_id === OUTLET &&
    profile.role === 'SUPERVISOR' &&
    auth.staff?.id === STAFF &&
    Array.isArray(profile.permissions),
    'BLOCKED_ROLE_OR_OUTLET',
  );

  for (const permission of [
    'MENU_WRITE',
    'AUDIT_READ',
    'TABLE_LAYOUT_MANAGE',
    'TABLE_OPEN',
    'ORDER_WRITE',
    'SEND_TO_KITCHEN',
    'VIEW_KDS',
    'KITCHEN_ACTION',
    'SERVE_FOOD',
    'REQUEST_BILLING',
    'PROCESS_PAYMENT',
    'TABLE_MARK_CLEAN',
  ]) {
    check(
      profile.permissions.includes(permission),
      `BLOCKED_PERMISSION_${permission}`,
    );
  }

  baseline = await foreignSnapshot();
  report.foreign_snapshot_before = baseline;

  const allAreas = await listAreas();

  check(
    !allAreas.some(row => row.name === area.name) &&
    !(await listStations()).some(
      row => row.name === station.name,
    ) &&
    !(await listMenu()).some(row =>
      menus.some(m => m.name === row.name)
    ) &&
    !(await listTables()).some(row =>
      fixtures.some(f => f.code === row.code)
    ),
    'BLOCKED_FIXTURE_COLLISION',
  );

  const sortOrder = Math.max(
    -1,
    ...allAreas.map(row => Number(row.sort_order)),
  ) + 1;

  check(
    Number.isInteger(sortOrder) && sortOrder <= 10000,
    'BLOCKED_AREA_SORT_ORDER',
  );

  // Browser readiness before any fixture writes.
  browser = await chromium.launch({ headless: false });

  const menuContext = await newContext('MENU');
  const menuPage = await menuContext.newPage();

  await menuPage.goto(`${BASE}/admin/menu/new`);

  await expect(menuPage.locator('#nova-item-form'))
    .toBeVisible({ timeout: 15000 });

  check(
    report.unexpected_writes_blocked === 0,
    'BLOCKED_BROWSER_PREFLIGHT_WRITE',
  );

  log('PREFLIGHT_PASS');

  // ----------------------------------------------------------
  // Create exactly one station and two menu items.
  // ----------------------------------------------------------

  stage('CREATE_STATION_AND_MENU');

  await post(
    'CREATE_STATION',
    '/api/v1/kitchen/stations',
    { name: station.name, is_active: true },
    201,
    value => {
      check(validId(value.id), 'STATION_ID_NOT_CONFIRMED');

      station.id = value.id;
      save();

      check(
        value.name === station.name &&
        value.is_active === true,
        'STATION_CREATE_MISMATCH',
      );
    },
  );

  await ownedStation();

  await createMenuUI(menuPage, menus[0]);
  await createMenuUI(menuPage, menus[1]);

  // ----------------------------------------------------------
  // QA-KDS-002: rejected PATCH must not change owned menu.
  // No invalid POST create calls are allowed.
  // ----------------------------------------------------------

  stage('KDS_002_VALIDATION');

  const roll = menus[1];
  const originalMenu = await ownedMenu(roll);

  const invalidAuditBefore = await audit(
    'menu_item',
    roll.id,
    'MENU_ITEM_UPDATED',
  );

  for (const [index, bad] of INVALID.entries()) {
    await patch(
      `INVALID_PREP_${index}`,
      `/api/v1/menu/${roll.id}`,
      { prep_minutes: bad },
      422,
    );

    check(
      same(await ownedMenu(roll), originalMenu),
      'INVALID_PATCH_CHANGED_MENU',
    );
  }

  const invalidAuditAfter = await audit(
    'menu_item',
    roll.id,
    'MENU_ITEM_UPDATED',
  );

  check(
    auditDelta(
      invalidAuditBefore,
      invalidAuditAfter,
    ).length === 0,
    'INVALID_PATCH_CREATED_AUDIT',
  );

  await editMenuUI(menuPage, roll, 1, 'BOUNDARY_1');
  await editMenuUI(menuPage, roll, 240, 'BOUNDARY_240');

  await screenshot(
    menuPage.locator('#nova-item-form'),
    'KDS002_BOUNDARY_240',
  );

  await editMenuUI(menuPage, roll, 15, 'RESTORE_15');

  check(
    same(await ownedMenu(roll), originalMenu),
    'PREP_VALIDATION_RESTORE_FAILED',
  );

  const validDelta = auditDelta(
    invalidAuditAfter,
    await audit(
      'menu_item',
      roll.id,
      'MENU_ITEM_UPDATED',
    ),
  );

  check(validDelta.length === 3, 'BOUNDARY_AUDIT_COUNT');

  for (const row of validDelta) verifyActor(row);

  const transitions = validDelta.map(row => [
    String(row.payload.before.prep_minutes),
    String(row.payload.after.prep_minutes),
  ]);

  check(
    [['15', '1'], ['1', '240'], ['240', '15']]
      .every(pair =>
        transitions.some(value => same(value, pair))
      ),
    'BOUNDARY_AUDIT_PAYLOAD_MISMATCH',
  );

  record('QA-KDS-002', 'PASS_CANDIDATE', {
    invalid_patch_rejections: 6,
    valid_boundary_saves: 2,
    restored_minutes: 15,
    invalid_audits: 0,
    valid_audits: 3,
  });

  // ----------------------------------------------------------
  // Area and two isolated tables.
  // ----------------------------------------------------------

  stage('CREATE_AREA_AND_TABLES');

  await post(
    'CREATE_AREA',
    '/api/v1/areas',
    { name: area.name, sort_order: sortOrder },
    201,
    value => {
      check(validId(value.id), 'AREA_ID_NOT_CONFIRMED');

      area.id = value.id;
      save();

      check(
        value.name === area.name,
        'AREA_CREATE_MISMATCH',
      );
    },
  );

  const owned = await ownedArea();

  check(
    owned.is_active === true &&
    owned.table_count === 0 &&
    owned.cols >= 8 &&
    owned.rows >= 4,
    'AREA_GRID_NOT_SUITABLE',
  );

  for (const f of fixtures) {
    await createTable(f);
  }

  const [a, b] = fixtures;

  // ----------------------------------------------------------
  // QA-KDS-001: order A with 34/15 snapshots.
  // ----------------------------------------------------------

  stage('KDS_001_CONFIGURATION');

  await sendOrder(a);

  const first = await queue();

  check(first.length === 2, 'FIRST_QUEUE_COUNT');

  const oldPho = queueRow(first, a, a.items[0]);
  const oldRoll = queueRow(first, a, a.items[1]);

  verifyPrep(oldPho, 34);
  verifyPrep(oldRoll, 15);
  verifySort(first);

  const kdsContext1 = await newContext('KDS');
  const kds1 = await kdsContext1.newPage();

  await openKds(kds1);
  await verifyKds(kds1, first);

  await screenshot(
    kds1.locator('.nova-kds-board'),
    'KDS001_34_15',
  );

  report.initial_queue = queueEvidence(first);

  record('QA-KDS-001', 'PASS_CANDIDATE', {
    menu_minutes: [34, 15],
    queue_minutes: [34, 15],
    ui_matched: true,
  });

  // ----------------------------------------------------------
  // QA-KDS-003: change Pho 34 -> 30, order B.
  // ----------------------------------------------------------

  stage('KDS_003_SNAPSHOT');

  const pho = menus[0];

  const beforeEdit = await audit(
    'menu_item',
    pho.id,
    'MENU_ITEM_UPDATED',
  );

  await editMenuUI(menuPage, pho, 30, 'MENU_34_TO_30');

  await screenshot(
    menuPage.locator('#nova-item-form'),
    'KDS003_MENU_30',
  );

  const changes = auditDelta(
    beforeEdit,
    await audit(
      'menu_item',
      pho.id,
      'MENU_ITEM_UPDATED',
    ),
  );

  check(changes.length === 1, 'MENU_EDIT_AUDIT_COUNT');

  verifyActor(changes[0]);

  check(
    String(changes[0].payload.before.prep_minutes) === '34' &&
    String(changes[0].payload.after.prep_minutes) === '30',
    'MENU_EDIT_AUDIT_PAYLOAD',
  );

  let data = await queue();

  verifyPrep(queueRow(data, a, a.items[0]), 34);

  await delay(350);
  await sendOrder(b);

  data = await queue();

  check(data.length === 3, 'FINAL_QUEUE_COUNT');

  const retainedPho = queueRow(data, a, a.items[0]);
  const retainedRoll = queueRow(data, a, a.items[1]);
  const newPho = queueRow(data, b, b.items[0]);

  verifyPrep(retainedPho, 34);
  verifyPrep(retainedRoll, 15);
  verifyPrep(newPho, 30);

  check(
    retainedPho.id === oldPho.id &&
    retainedRoll.id === oldRoll.id &&
    newPho.id !== retainedPho.id &&
    newPho.order_item_id !== retainedPho.order_item_id,
    'SNAPSHOT_IDENTITY_CHANGED',
  );

  const versionsA = await rows(
    `${orderPath(a)}/versions`,
  );

  const versionsB = await rows(
    `${orderPath(b)}/versions`,
  );

  check(
    versionsA.length > 0 && versionsB.length > 0,
    'ORDER_VERSION_HISTORY_MISSING',
  );

  report.version_evidence = {
    order_a_current_version: (await detail(a)).current_version,
    order_b_current_version: (await detail(b)).current_version,
    order_a_snapshot_count: versionsA.length,
    order_b_snapshot_count: versionsB.length,
  };

  await reloadKds(kds1);
  await verifyKds(kds1, data);

  const kdsContext2 = await newContext('KDS');
  const kds2 = await kdsContext2.newPage();

  await openKds(kds2);
  await verifyKds(kds2, data);

  await screenshot(
    kds1.locator('.nova-kds-board'),
    'KDS003_OLD34_NEW30',
  );

  report.snapshot_queue = queueEvidence(data);

  record('QA-KDS-003', 'PASS_CANDIDATE', {
    old_minutes: 34,
    new_minutes: 30,
    control_minutes: 15,
    audit_delta: 1,
    browser_contexts: 2,
  });

  // ----------------------------------------------------------
  // QA-KDS-009: branch-only sort/reload stability.
  // Equal deadline policy is not invented.
  // ----------------------------------------------------------

  stage('KDS_009_SORT_BASELINE');

  verifySort(data);

  check(
    data.every(row => row.priority === 'NORMAL'),
    'NORMAL_PRIORITY_BASELINE_MISMATCH',
  );

  const initialOrder = data.map(row => row.id);

  const repeated = [];

  for (let i = 0; i < 3; i++) {
    await reloadKds(kds1);

    const current = await queue();

    verifySort(current);

    check(
      same(current.map(row => row.id), initialOrder),
      'QUEUE_ORDER_CHANGED_AFTER_RELOAD',
    );

    await verifyKds(kds1, current);

    repeated.push(current.map(row => row.id));
  }

  const tie = {
    same_priority:
      retainedPho.priority === newPho.priority,

    same_suggested_start:
      timestamp(retainedPho.suggested_start_at) ===
      timestamp(newPho.suggested_start_at),

    same_eta:
      timestamp(retainedPho.eta_at) ===
      timestamp(newPho.eta_at),

    distinct_queued_at:
      timestamp(retainedPho.queued_at) !==
      timestamp(newPho.queued_at),
  };

  report.tie_break_evidence = {
    ...tie,
    reloads: repeated,
    contract_status: 'RFI_LDK_09_OPEN',
  };

  await screenshot(
    kds1.locator('.nova-kds-board'),
    'KDS009_RELOAD_STABLE',
  );

  record('QA-KDS-009', 'PASSED_BRANCH_ONLY', {
    reloads: 3,
    sort_matched: true,
    ...tie,
  });

  // ----------------------------------------------------------
  // QA-KDS-006: priority override and two-context polling.
  // ----------------------------------------------------------

  stage('KDS_006_PRIORITY');

  const beforePriority = await queue();
  const target = queueRow(beforePriority, b, b.items[0]);

  check(
    target.priority === 'NORMAL',
    'PRIORITY_BASELINE_NOT_NORMAL',
  );

  const priorityAuditBefore = await audit(
    'order_item',
    b.items[0].id,
    'ORDER_ITEM_PRIORITY_CHANGED',
  );

  const changedAt = Date.now();

  await patch(
    'PRIORITY_NORMAL_TO_RUSH',
    `${itemPath(b, b.items[0])}/priority`,
    { priority: 'RUSH' },
  );

  const changed = await queue();

  verifySort(changed);

  const rush = queueRow(changed, b, b.items[0]);

  check(
    changed.length === 3 &&
    changed[0].id === rush.id &&
    rush.id === target.id &&
    rush.priority === 'RUSH' &&
    rush.prep_minutes === 30 &&
    timestamp(rush.queued_at) === timestamp(target.queued_at),
    'PRIORITY_OVERRIDE_MISMATCH',
  );

  for (const previous of beforePriority) {
    const current = changed.find(
      row => row.id === previous.id,
    );

    check(
      current &&
      current.prep_minutes === previous.prep_minutes &&
      timestamp(current.suggested_start_at) ===
        timestamp(previous.suggested_start_at) &&
      current.priority === (
        previous.id === target.id ? 'RUSH' : previous.priority
      ),
      'PRIORITY_CHANGED_UNRELATED_PLAN',
    );

    verifyPrep(current, previous.prep_minutes);
  }

  const updatedOrder = await detail(b);

  check(
    updatedOrder.items.find(
      item => item.id === b.items[0].id,
    )?.priority === 'RUSH',
    'PRIORITY_NOT_PERSISTED',
  );

  const priorityDelta = auditDelta(
    priorityAuditBefore,
    await audit(
      'order_item',
      b.items[0].id,
      'ORDER_ITEM_PRIORITY_CHANGED',
    ),
  );

  check(
    priorityDelta.length === 1,
    'PRIORITY_AUDIT_COUNT',
  );

  verifyActor(priorityDelta[0]);

  check(
    same(priorityDelta[0].payload.priority, {
      before: 'NORMAL',
      after: 'RUSH',
    }),
    'PRIORITY_AUDIT_PAYLOAD',
  );

  // Observe automatic polling in two already-open contexts.
  // Do not reload before measuring convergence.
  const sync = await Promise.all(
    [kds1, kds2].map(async (page, index) => {
      await verifyKds(page, changed);

      return {
        context: index + 1,
        observed_ms: Date.now() - changedAt,
        mechanism: 'POLLING',
      };
    }),
  );

  report.priority_evidence = {
    before: queueEvidence(beforePriority),
    after: queueEvidence(changed),
    audit_delta: 1,
    synchronization: sync,
    websocket_delivery_tested: false,
    deadline_override_policy: 'RFI_LDK_09_OPEN',
  };

  await screenshot(
    kds1.locator('.nova-kds-board'),
    'KDS006_RUSH_CONTEXT1',
  );

  await screenshot(
    kds2.locator('.nova-kds-board'),
    'KDS006_RUSH_CONTEXT2',
  );

  record('QA-KDS-006', 'PASS_CANDIDATE', {
    priority: 'RUSH',
    audit_delta: 1,
    contexts: 2,
    synchronization: sync,
  });

} catch (error) {
  report.failure_stage = report.stage;
  report.failure_reason = safeError(error);

  log('EXECUTION_STOPPED', {
    stage: report.failure_stage,
    reason: report.failure_reason,
  });

} finally {
  // Stop browsers before performing business cleanup.
  for (const context of contexts) {
    try {
      await context.close();
    } catch {
      report.browser_cleanup_warning = true;
    }
  }

  if (browser) {
    try {
      await browser.close();
    } catch {
      report.browser_cleanup_warning = true;
    }
  }

  if (api && profile && report.business_requests > 0) {
    try {
      await cleanup();

    } catch (error) {
      report.cleanup = 'PENDING_MANUAL';
      report.cleanup_error = safeError(error);

      log('MANUAL_CLEANUP_REQUIRED', {
        reason: report.cleanup_error,
        uncertain_mutation: report.uncertain_mutation,
        last_mutation: report.last_mutation,
        fixtures: fixtures.map(f => ({
          label: f.label,
          table_id: f.tableId || null,
          session_id: f.sessionId || null,
          order_id: f.orderId || null,
          payment_id: f.paymentId || null,
          closed: Boolean(f.closed),
          inactive: Boolean(f.inactive),
        })),
      });
    }
  }

  if (api) {
    try {
      report.build_after = await verifyBuild();

      report.build_stable =
        report.build_before === SHA &&
        report.build_after === SHA;

      if (baseline && profile) {
        report.foreign_snapshot_after =
          await foreignSnapshot();

        report.foreign_resources_unchanged =
          report.foreign_snapshot_after === baseline;
      }

    } catch (error) {
      report.final_verification_error = safeError(error);
    }

    await api.dispose().catch(() => {});
  }

  report.full_case_candidates =
    Object.values(report.results)
      .filter(value => value === 'PASS_CANDIDATE').length;

  report.branch_only_passed =
    Object.values(report.results)
      .filter(value => value === 'PASSED_BRANCH_ONLY').length;

  report.deactivated_tables =
    fixtures.filter(f => f.inactive).length;

  report.deactivated_areas = area.inactive ? 1 : 0;

  report.deactivated_menu_items =
    menus.filter(m => m.inactive).length;

  report.deactivated_stations = station.inactive ? 1 : 0;

  report.full_case_candidate_ids =
    Object.entries(report.results)
      .filter(([, verdict]) =>
        verdict === 'PASS_CANDIDATE',
      )
      .map(([id]) => id);

  report.partial_case_ids =
    Object.entries(report.results)
      .filter(([, verdict]) =>
        verdict === 'PASSED_BRANCH_ONLY',
      )
      .map(([id]) => id);

  report.partial_cases = [...report.partial_case_ids];

  report.screenshot_manifest_verified =
    Array.isArray(report.screenshots) &&
    report.screenshots.length === 9 &&
    new Set(report.screenshots).size === 9 &&
    report.screenshots.every(name => {
      try {
        return (
          typeof name === 'string' &&
          name.startsWith(`${prefix}_`) &&
          /^[A-Za-z0-9_.-]+\.png$/.test(name) &&
          readFileSync(resolve(DIR, name))
            .subarray(0, 8)
            .toString('hex') === '89504e470d0a1a0a'
        );
      } catch {
        return false;
      }
    });

  if (!report.screenshot_manifest_verified) {
    report.final_verification_error ||=
      'SCREENSHOT_MANIFEST_INVALID';
  }

  if (report.external_bank_requests !== 0) {
    report.final_verification_error ||=
      'UNEXPECTED_EXTERNAL_BANK_REQUEST';
  }

  Object.assign(
    report,
    evaluateAcceptance(report),
  );

  save();

  const persisted =
    JSON.parse(
      readFileSync(output, 'utf8'),
    );

  assertFinalAcceptance(persisted);

  console.log(
    'Acceptance gates:',
    report.acceptance_gate_count,
  );

  console.log(
    'Acceptance gates passed:',
    report.acceptance_gate_passed,
  );

  console.log(
    'Acceptance gates failed:',
    report.acceptance_gate_failed,
  );

  console.log(
    'Failed gates:',
    JSON.stringify(report.failed_gates),
  );

  console.log(
    'Computed accepted:',
    report.computed_accepted,
  );

  console.log(
    'Persisted accepted:',
    persisted.accepted,
  );

  console.log(
    'Evidence round-trip verified: true',
  );

  console.log(
    'Runner SHA256:',
    report.runner_sha256,
  );

  console.log(
    'Helper SHA256:',
    report.helper_sha256,
  );

  console.log('');
  console.log('===== LDK-02E KDS STAGING FUNCTIONAL RESULT =====');

  for (const [id, verdict] of Object.entries(report.results)) {
    console.log(`${id}: ${verdict}`);
  }

  console.log('Full-case candidates:', `${report.full_case_candidates}/4`);
  console.log('Branch-only passed:', `${report.branch_only_passed}/1`);

  console.log('Validation rejections:', report.expected_validation_rejections);
  console.log('Browser mutations forwarded:', report.browser_mutations_forwarded);
  console.log('Business requests:', report.business_requests);
  console.log('Successful business requests:', report.successful_business_requests);

  console.log('Orders created:', report.orders_created);
  console.log('Items created:', report.items_created);
  console.log('CASH payments:', report.payments_created);

  console.log('Unexpected writes blocked:', report.unexpected_writes_blocked);
  console.log('External bank requests:', report.external_bank_requests);
  console.log('Uncertain mutation:', report.uncertain_mutation);

  console.log('Active owned tickets:', report.active_owned_tickets);
  console.log('Foreign resources unchanged:', report.foreign_resources_unchanged);

  console.log('Deactivated tables:', report.deactivated_tables);
  console.log('Deactivated areas:', report.deactivated_areas);
  console.log('Deactivated menu items:', report.deactivated_menu_items);
  console.log('Deactivated stations:', report.deactivated_stations);

  console.log('Screenshots:', report.screenshots.length);
  console.log('Build stable:', report.build_stable);
  console.log('Cleanup:', report.cleanup);
  console.log('Cleanup error:', report.cleanup_error || 'NONE');
  console.log('Failure stage:', report.failure_stage || 'NONE');
  console.log('Failure reason:', report.failure_reason || 'NONE');

  console.log('Accepted:', report.accepted);
  console.log('Evidence:', output);

  process.exitCode = report.accepted ? 0 : 1;
}
