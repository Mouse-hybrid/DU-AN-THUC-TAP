import { chromium, request } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const BASE = 'https://staging.novapos.io.vn';
const SHA = '55ee116d203d9738048d9078721115c3ddf353c7';
const OUTLET = 'bf3373d1-afba-406a-8b5c-edbe5b076a67';
const STAFF = '250ddb13-ee22-4f92-8546-70980e17ac29';

const runId = randomUUID().slice(0, 8);
const stamp = new Date().toISOString().replace(/[:.]/g, '-');

const DIR = 'D:/POS_SYSTEM_QA/evidence/AFG_POS';

mkdirSync(DIR, { recursive: true });

const PREFIX = `LDK_LAYOUT_FUNCTIONAL_${stamp}`;
const OUTPUT = resolve(DIR, `${PREFIX}.json`);

const areas = [
  { label: 'A', name: `QA-LDK-A-${runId}` },
  { label: 'B', name: `QA-LDK-B-${runId}` },
];

const tables = [
  { label: 'T1', code: `LDK-T1-${runId}`, x: 2, y: 2 },
  { label: 'T2', code: `LDK-T2-${runId}`, x: 6, y: 4 },
];

const [A, B] = areas;
const [T1, T2] = tables;

const report = {
  suite: 'LDK-01 Layout Functional',
  runner_version: 'V1',
  expected_sha: SHA,
  environment: 'STAGING',
  outlet_id: OUTLET,
  areas,
  tables,

  results: {
    'QA-LAY-002': 'BLOCKED',
    'QA-LAY-007': 'BLOCKED',
    'QA-LAY-008': 'BLOCKED',
    'QA-LAY-011': 'BLOCKED',
    'QA-LAY-018': 'BLOCKED',
  },

  stage: 'INITIALIZATION',
  screenshots: [],
  timeline: [],
  business_mutations: 0,
  browser_patch_requests: 0,
  unexpected_writes_blocked: 0,

  session_requests: 0,
  order_requests: 0,
  payment_requests: 0,

  snapshot_restored: false,
  control_table_unchanged: false,
  foreign_layout_unchanged: false,
  build_stable: false,
  cleanup: 'NOT_REQUIRED',
  uncertain_mutation: false,
  accepted: false,
};

let api;
let token;
let auth;
let profile;
let browser;
let context;
let page;
let baseline;
let initialT1;
let initialT2;
let arm = null;
let uncertain = false;

const validId = value =>
  typeof value === 'string' &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
    .test(value);

const sleep = ms =>
  new Promise(resolve => setTimeout(resolve, ms));

function check(ok, reason) {
  if (!ok) throw new Error(reason);
}

function save() {
  writeFileSync(
    OUTPUT,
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

  console.log(`[LDK] ${event} ${JSON.stringify(fields)}`);
  save();
}

function stage(name) {
  report.stage = name;
  log('STAGE', { name });
}

function result(id, value) {
  report.results[id] = value;
  log('CHECKPOINT', { id, result: value });
}

function markUncertain() {
  uncertain = true;
  report.uncertain_mutation = true;
  save();
}

async function http(
  method,
  path,
  data,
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
      ...(token
        ? { Authorization: `Bearer ${token}` }
        : {}),
      ...(method !== 'GET'
        ? { 'Idempotency-Key': key }
        : {}),
    },
    ...(data === undefined ? {} : { data }),
    maxRedirects: 0,
    maxRetries: 0,
    failOnStatusCode: false,
    timeout: 20000,
  });
}

async function get(path) {
  const r = await http('GET', path);

  check(
    r.status() === 200,
    `GET_HTTP_${r.status()}`,
  );

  return r.json();
}

async function list(path) {
  const rows = await get(path);
  check(Array.isArray(rows), 'INVALID_LIST_RESPONSE');
  return rows;
}

const allAreas = () => list('/api/v1/areas');
const allTables = () => list('/api/v1/tables');

async function verifyBuild() {
  const v = await get('/version');

  check(
    v.commit === SHA &&
    v.environment === 'staging',
    'BLOCKED_BUILD_CHANGED',
  );

  return v.commit;
}

function tablePath(t) {
  check(
    tables.includes(t) && validId(t.id),
    'OWNED_TABLE_REQUIRED',
  );

  return `/api/v1/tables/${t.id}`;
}

function areaPath(a) {
  check(
    areas.includes(a) && validId(a.id),
    'OWNED_AREA_REQUIRED',
  );

  return `/api/v1/areas/${a.id}`;
}

function layout(row) {
  return {
    id: row.id,
    code: row.code,
    area_id: row.area_id,
    seats: row.seats,
    shape: row.shape,
    rotated: row.rotated,
    pos_x: row.pos_x,
    pos_y: row.pos_y,
    merged_into_table_id: row.merged_into_table_id,
  };
}

const equal = (a, b) =>
  JSON.stringify(a) === JSON.stringify(b);

async function ownedArea(a) {
  const row = (await allAreas()).find(
    x => x.id === a.id,
  );

  check(
    row?.name === a.name,
    'AREA_IDENTITY_MISMATCH',
  );

  return row;
}

async function ownedTable(t) {
  const rows = (await allTables()).filter(
    x => x.id === t.id || x.code === t.code,
  );

  check(
    rows.length === 1 &&
    rows[0].id === t.id &&
    rows[0].code === t.code &&
    rows[0].seats === 2 &&
    rows[0].shape === 'RECT' &&
    rows[0].rotated === false &&
    rows[0].merged_into_table_id === null,
    'TABLE_IDENTITY_MISMATCH',
  );

  const row = rows[0];

  check(
    row.area_id === null ||
    areas.some(a => a.id === row.area_id),
    'TABLE_OUTSIDE_APPROVED_AREAS',
  );

  check(
    row.status === 'AVAILABLE' &&
    row.current_session_id === null &&
    row.ready_items === 0 &&
    row.ordered_items === 0,
    'OWNED_TABLE_NOT_EMPTY',
  );

  const detail = await get(tablePath(t));

  check(
    detail.id === t.id &&
    detail.current_session === null &&
    Array.isArray(detail.orders) &&
    detail.orders.length === 0,
    'UNEXPECTED_TABLE_BUSINESS_STATE',
  );

  return row;
}

async function foreignSnapshot() {
  return JSON.stringify({
    tables: (await allTables())
      .filter(row => !tables.some(t => t.id === row.id))
      .map(layout)
      .sort((a, b) => a.id.localeCompare(b.id)),

    areas: (await allAreas())
      .filter(row => !areas.some(a => a.id === row.id))
      .map(row => ({
        id: row.id,
        name: row.name,
        sort_order: row.sort_order,
        cols: row.cols,
        rows: row.rows,
        is_active: row.is_active,
        decor: row.decor,
      }))
      .sort((a, b) => a.id.localeCompare(b.id)),
  });
}

async function audit(t, action) {
  const rows = await list(
    '/api/v1/audit-logs?' +
    `entity_type=table&entity_id=${t.id}` +
    `&action=${action}&limit=500&offset=0`,
  );

  check(
    rows.every(row =>
      row.entity_id === t.id &&
      row.entity_type === 'table' &&
      row.action === action
    ),
    'AUDIT_SCOPE_MISMATCH',
  );

  return rows;
}

async function auditSnapshot(t) {
  const update = await audit(t, 'TABLE_UPDATED');
  const area = await audit(t, 'TABLE_AREA_CHANGED');

  return [...update, ...area];
}

async function auditDelta(t, before) {
  const after = await auditSnapshot(t);
  const known = new Set(before.map(row => row.id));

  const delta = after.filter(
    row => !known.has(row.id),
  );

  check(
    before.every(row =>
      after.some(x => x.id === row.id)
    ),
    'AUDIT_HISTORY_CHANGED',
  );

  check(
    delta.every(row =>
      row.staff_id === STAFF &&
      row.staff_role === 'SUPERVISOR'
    ),
    'AUDIT_ACTOR_MISMATCH',
  );

  return delta;
}

// ============================================================
// API WRITE GUARD
// ============================================================

function allowedApiWrite(method, path, data) {
  if (method === 'POST' && path === '/api/v1/areas') {
    return areas.some(a =>
      !a.id &&
      a.name === data?.name
    );
  }

  if (method === 'POST' && path === '/api/v1/tables') {
    return tables.some((t, i) =>
      !t.id &&
      t.code === data?.code &&
      data.area_id === areas[i].id &&
      data.seats === 2 &&
      data.shape === 'RECT' &&
      data.rotated === false &&
      data.pos_x === t.x &&
      data.pos_y === t.y
    );
  }

  if (method !== 'PATCH') return false;

  if (
    areas.some(a =>
      validId(a.id) &&
      path === `/api/v1/areas/${a.id}`
    )
  ) {
    return data?.is_active === false &&
      Object.keys(data).length === 1;
  }

  const t = tables.find(t =>
    validId(t.id) &&
    path === `/api/v1/tables/${t.id}`
  );

  if (!t) return false;

  if (
    data?.is_active === false &&
    Object.keys(data).length === 1
  ) {
    return true;
  }

  // T2 is only created and deactivated.
  if (t !== T1) return false;

  const keys = Object.keys(data ?? {}).sort().join(',');

  if (keys === 'area_id') {
    return data.area_id === null;
  }

  // Exact no-op replay of the already confirmed position.
  if (keys === 'pos_x,pos_y') {
    return report.replay_target &&
      equal(data, report.replay_target);
  }

  return false;
}

async function mutate(
  method,
  path,
  data,
  expected,
  key = randomUUID(),
) {
  check(
    process.env.LDK_LAYOUT_WRITE_APPROVED === 'true' &&
    profile?.id === STAFF &&
    profile?.outlet_id === OUTLET &&
    !uncertain,
    'BLOCKED_WRITE_APPROVAL_OR_SCOPE',
  );

  await verifyBuild();

  if (!allowedApiWrite(method, path, data)) {
    report.unexpected_writes_blocked++;
    throw new Error('BLOCKED_API_MUTATION_SCOPE');
  }

  report.last_mutation = { method, path };
  report.business_mutations++;
  save();

  try {
    const response = await http(
      method, path, data, key,
    );

    log('API_MUTATION', {
      method,
      path,
      status: response.status(),
    });

    check(
      response.status() === expected,
      `MUTATION_HTTP_${response.status()}`,
    );

    return await response.json();

  } catch (error) {
    markUncertain();
    throw error;
  }
}

// ============================================================
// BROWSER HELPERS
// ============================================================

function namedTable(t, root = page) {
  return root.getByRole('button', {
    name: `Bàn vuông / chữ nhật ${t.code}, 2 chỗ`,
    exact: true,
  });
}

const canvas = () =>
  page.locator('[data-drop="canvas"]');

const tray = () =>
  page.getByRole('region', {
    name: 'Bàn chưa xếp chỗ',
    exact: true,
  });

function tab(a) {
  return page.locator(
    `[data-drop="area:${a.id}"]`,
  );
}

async function waitFor(fn, reason, timeout = 12000) {
  const end = Date.now() + timeout;

  while (Date.now() < end) {
    if (await fn()) return;
    await sleep(150);
  }

  throw new Error(reason);
}

async function selectArea(a) {
  const target = tab(a);

  await target.waitFor({ state: 'visible' });

  if (await target.getAttribute('aria-selected') !== 'true') {
    await target.click();
  }

  await waitFor(
    async () =>
      await target.getAttribute('aria-selected') === 'true' &&
      await canvas().getAttribute('aria-label') ===
        `Mặt bằng ${a.name}`,
    'AREA_UI_SELECTION_FAILED',
  );
}

async function positionOnUI(t) {
  const button = namedTable(t, canvas());

  if (await button.count() !== 1) return null;

  return button.evaluate(el => ({
    pos_x: parseFloat(el.style.left) / 48,
    pos_y: parseFloat(el.style.top) / 48,
  }));
}

async function checkUIPosition(t, a, x, y) {
  await selectArea(a);

  await waitFor(
    async () => equal(
      await positionOnUI(t),
      { pos_x: x, pos_y: y },
    ),
    'UI_POSITION_MISMATCH',
  );

  const row = await ownedTable(t);

  check(
    row.area_id === a.id &&
    row.pos_x === x &&
    row.pos_y === y,
    'SERVER_POSITION_MISMATCH',
  );
}

async function screenshot(name, locator = canvas()) {
  const filename = `${PREFIX}_${name}.png`;

  await locator.screenshot({
    path: resolve(DIR, filename),
    animations: 'disabled',
  });

  report.screenshots.push(filename);
  save();
}

async function center(locator) {
  await locator.scrollIntoViewIfNeeded();

  const box = await locator.boundingBox();

  check(box, 'BLOCKED_ELEMENT_NOT_VISIBLE');

  return {
    x: box.x + box.width / 2,
    y: box.y + box.height / 2,
  };
}

async function realDrag(from, to) {
  check(
    Number.isFinite(from.x) &&
    Number.isFinite(from.y) &&
    Number.isFinite(to.x) &&
    Number.isFinite(to.y),
    'INVALID_DRAG_COORDINATES',
  );

  const view = page.viewportSize();

  check(
    [from, to].every(p =>
      p.x >= 0 &&
      p.y >= 0 &&
      p.x < view.width &&
      p.y < view.height
    ),
    'BLOCKED_DRAG_OUTSIDE_VIEWPORT',
  );

  await page.mouse.move(from.x, from.y);
  await page.mouse.down();

  try {
    await page.mouse.move(
      to.x,
      to.y,
      { steps: 28 },
    );

    await sleep(180);

  } finally {
    await page.mouse.up();
  }
}

async function dragToCell(source, a, x, y) {
  await canvas().scrollIntoViewIfNeeded();
  await source.scrollIntoViewIfNeeded();

  const from = await center(source);

  const sourceBox = await source.boundingBox();
  const canvasBox = await canvas().boundingBox();
  const area = await ownedArea(a);

  check(
    sourceBox && canvasBox,
    'BLOCKED_DRAG_GEOMETRY',
  );

  const unit = canvasBox.width / area.cols;

  check(
    Number.isFinite(unit) && unit > 0,
    'INVALID_CANVAS_SCALE',
  );

  const target = {
    x: canvasBox.x + x * unit + sourceBox.width / 2,
    y: canvasBox.y + y * unit + sourceBox.height / 2,
  };

  await realDrag(from, target);
}

async function dragToArea(source, destination) {
  const target = await center(tab(destination));
  const from = await center(source);

  await realDrag(from, target);
}

// Exactly one browser PATCH may be forwarded per action.
async function armedAction(name, expected, action) {
  check(
    arm === null &&
    !uncertain &&
    report.unexpected_writes_blocked === 0,
    'BLOCKED_BROWSER_ARM_STATE',
  );

  await verifyBuild();

  const before = await auditSnapshot(T1);

  arm = {
    name,
    expected,
    count: 0,
    sent: false,
    done: false,
    status: null,
  };

  try {
    await action();

    await waitFor(
      async () => arm.done,
      'BLOCKED_EXPECTED_PATCH_NOT_COMPLETED',
      15000,
    );

    check(
      arm.count === 1 &&
      arm.status === 200 &&
      !uncertain &&
      report.unexpected_writes_blocked === 0,
      'BROWSER_PATCH_NOT_ACCEPTED',
    );

    const row = await ownedTable(T1);

    check(
      row.area_id === expected.area_id &&
      row.pos_x === expected.pos_x &&
      row.pos_y === expected.pos_y,
      'BROWSER_PATCH_NOT_PERSISTED',
    );

    const delta = await auditDelta(T1, before);

    log('BROWSER_ACTION_COMPLETE', {
      name,
      expected,
      patch_count: arm.count,
      audit_delta: delta.map(row => ({
        action: row.action,
        actor: row.staff_role,
        payload: row.payload,
      })),
    });

    return delta;

  } finally {
    if (arm?.sent && !arm.done) {
      markUncertain();
    }

    arm = null;
  }
}

function areaAuditMatches(delta, from, to) {
  const rows = delta.filter(
    row => row.action === 'TABLE_AREA_CHANGED',
  );

  return rows.length === 1 &&
    rows[0].payload?.from === from &&
    rows[0].payload?.to === to;
}

function positionAuditMatches(delta, from, to) {
  const rows = delta.filter(
    row => row.action === 'TABLE_UPDATED',
  );

  return rows.length === 1 &&
    rows[0].payload?.pos_x?.before === from &&
    rows[0].payload?.pos_x?.after === to;
}

// ============================================================
// MAIN
// ============================================================

try {
  stage('PREFLIGHT');

  check(
    process.env.LDK_LAYOUT_WRITE_APPROVED === 'true',
    'BLOCKED_APPROVAL_REQUIRED',
  );

  check(
    process.env.LDK_QA_USERNAME === 'qa3_admin' &&
    process.env.LDK_QA_PASSWORD,
    'BLOCKED_CREDENTIALS',
  );

  api = await request.newContext({
    baseURL: BASE,
    timeout: 20000,
  });

  report.build_before = await verifyBuild();

  check(
    (await get('/health')).status === 'ok',
    'BLOCKED_HEALTH',
  );

  const login = await http(
    'POST',
    '/api/v1/auth/login',
    {
      username: process.env.LDK_QA_USERNAME,
      password: process.env.LDK_QA_PASSWORD,
    },
  );

  check(
    login.status() === 200,
    `BLOCKED_LOGIN_HTTP_${login.status()}`,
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
    profile.id === STAFF &&
    profile.outlet_id === OUTLET &&
    profile.role === 'SUPERVISOR' &&
    profile.username === 'qa3_admin' &&
    auth.staff?.id === STAFF &&
    Array.isArray(profile.permissions) &&
    profile.permissions.includes('TABLE_LAYOUT_MANAGE') &&
    profile.permissions.includes('AUDIT_READ'),
    'BLOCKED_AUTH_SCOPE',
  );

  baseline = await foreignSnapshot();

  const existingAreas = await allAreas();
  const existingTables = await allTables();

  check(
    !existingAreas.some(x =>
      areas.some(a => a.name === x.name)
    ) &&
    !existingTables.some(x =>
      tables.some(t => t.code === x.code)
    ),
    'BLOCKED_FIXTURE_COLLISION',
  );

  const sortOrder = Math.max(
    -1,
    ...existingAreas.map(x => Number(x.sort_order)),
  ) + 1;

  check(
    Number.isInteger(sortOrder) &&
    sortOrder + 1 <= 10000,
    'BLOCKED_SORT_ORDER',
  );

  log('PREFLIGHT_PASS');

  // ----------------------------------------------------------
  // CREATE EXACTLY TWO AREAS AND TWO TABLES
  // ----------------------------------------------------------

  stage('CREATE_FIXTURES');

  for (const [i, a] of areas.entries()) {
    a.attempted = true;
    report.cleanup = 'PENDING_MANUAL';
    save();

    const created = await mutate(
      'POST',
      '/api/v1/areas',
      {
        name: a.name,
        sort_order: sortOrder + i,
      },
      201,
    );

    check(
      validId(created.id) &&
      created.name === a.name,
      'AREA_CREATION_MISMATCH',
    );

    a.id = created.id;
    save();

    const row = await ownedArea(a);

    check(
      row.is_active === true &&
      row.table_count === 0 &&
      row.cols >= 8 &&
      row.rows >= 6 &&
      Array.isArray(row.decor) &&
      row.decor.length === 0,
      'BLOCKED_AREA_NOT_SUITABLE',
    );
  }

  for (const [i, t] of tables.entries()) {
    t.attempted = true;
    save();

    const created = await mutate(
      'POST',
      '/api/v1/tables',
      {
        code: t.code,
        area_id: areas[i].id,
        seats: 2,
        shape: 'RECT',
        rotated: false,
        pos_x: t.x,
        pos_y: t.y,
      },
      201,
    );

    check(
      validId(created.id) &&
      created.code === t.code &&
      created.area_id === areas[i].id,
      'TABLE_CREATION_MISMATCH',
    );

    t.id = created.id;
    save();

    await ownedTable(t);
  }

  initialT1 = layout(await ownedTable(T1));
  initialT2 = layout(await ownedTable(T2));

  report.initial_t1 = initialT1;
  report.initial_t2 = initialT2;
  save();

  // ----------------------------------------------------------
  // QA-LAY-007: API BRANCH ONLY
  // ----------------------------------------------------------

  stage('LAY007_API_UNPLACE');

  const beforeUnplace = await auditSnapshot(T1);

  await mutate(
    'PATCH',
    tablePath(T1),
    { area_id: null },
    200,
  );

  check(
    (await ownedTable(T1)).area_id === null,
    'UNPLACE_NOT_PERSISTED',
  );

  const unplaceAudit = await auditDelta(
    T1,
    beforeUnplace,
  );

  check(
    unplaceAudit.length === 1 &&
    areaAuditMatches(unplaceAudit, A.id, null),
    'UNPLACE_AUDIT_MISMATCH',
  );

  // ----------------------------------------------------------
  // REAL BROWSER WITH STRICT WRITE GUARD
  // ----------------------------------------------------------

  stage('START_BROWSER');

  browser = await chromium.launch({
    headless: false,
  });

  context = await browser.newContext({
    serviceWorkers: 'block',
    viewport: { width: 1920, height: 1080 },
  });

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

    if (['GET', 'HEAD', 'OPTIONS'].includes(method)) {
      if (url.origin === BASE) {
        return route.continue();
      }

      return route.abort();
    }

    const currentArm = arm;

    let body;

    try {
      body = req.postDataJSON();
    } catch {
      body = null;
    }

    const allowed =
      url.origin === BASE &&
      method === 'PATCH' &&
      url.pathname === tablePath(T1) &&
      currentArm !== null &&
      currentArm.count === 0 &&
      body !== null &&
      body.area_id === currentArm.expected.area_id &&
      body.pos_x === currentArm.expected.pos_x &&
      body.pos_y === currentArm.expected.pos_y &&
      Object.keys(body).every(key =>
        ['area_id', 'pos_x', 'pos_y'].includes(key)
      );

    if (!allowed) {
      report.unexpected_writes_blocked++;

      log('BROWSER_WRITE_BLOCKED', {
        method,
        owned_target: url.pathname === tablePath(T1),
      });

      return route.abort();
    }

    currentArm.count++;
    report.browser_patch_requests++;

    try {
      await verifyBuild();

      currentArm.sent = true;

      report.business_mutations++;
      report.last_mutation = {
        method,
        path: tablePath(T1),
        action: currentArm.name,
      };

      save();

      const response = await route.fetch({
        maxRetries: 0,
        maxRedirects: 0,
        timeout: 20000,
      });

      currentArm.status = response.status();

      await route.fulfill({ response });

      currentArm.done = true;

      log('BROWSER_PATCH', {
        action: currentArm.name,
        status: currentArm.status,
      });

    } catch {
      if (currentArm.sent) markUncertain();

      currentArm.done = true;

      await route.abort().catch(() => {});
    }
  });

  page = await context.newPage();

  await page.goto(
    `${BASE}/admin/layout`,
    { waitUntil: 'domcontentloaded' },
  );

  await selectArea(A);

  const unplaced = namedTable(T1, tray());

  await unplaced.waitFor({ state: 'visible' });

  check(
    await unplaced.count() === 1 &&
    await namedTable(T1, canvas()).count() === 0,
    'UNPLACED_UI_MISMATCH',
  );

  await screenshot('LAY007_API_TRAY', unplaced);

  result(
    'QA-LAY-007',
    'PASSED_BRANCH_ONLY',
  );

  // ----------------------------------------------------------
  // QA-LAY-002: DRAG FROM TRAY TO AREA
  // ----------------------------------------------------------

  stage('LAY002_DRAG_FROM_TRAY');

  const placed = {
    area_id: A.id,
    pos_x: 3,
    pos_y: 2,
  };

  const placementAudits = await armedAction(
    'PLACE_FROM_TRAY',
    placed,
    () => dragToCell(unplaced, A, 3, 2),
  );

  check(
    placementAudits.length === 2 &&
    areaAuditMatches(
      placementAudits, null, A.id,
    ) &&
    positionAuditMatches(
      placementAudits, 2, 3,
    ),
    'PLACEMENT_AUDIT_MISMATCH',
  );

  await checkUIPosition(T1, A, 3, 2);

  check(
    await namedTable(T1, tray()).count() === 0,
    'TRAY_OBJECT_NOT_REMOVED',
  );

  await page.reload({
    waitUntil: 'domcontentloaded',
  });

  await checkUIPosition(T1, A, 3, 2);

  check(
    await namedTable(T1, tray()).count() === 0,
    'TRAY_DUPLICATE_AFTER_RELOAD',
  );

  await screenshot('LAY002_PLACED');

  result(
    'QA-LAY-002',
    'PASS_CANDIDATE',
  );

  // ----------------------------------------------------------
  // QA-LAY-008: SEMANTIC REPLAY
  // ----------------------------------------------------------

  stage('LAY008_API_REPLAY');

  const replayBefore = await auditSnapshot(T1);
  const replayLayout = layout(await ownedTable(T1));

  const body = { pos_x: 3, pos_y: 2 };

  report.replay_target = body;

  const replayKey = randomUUID();

  for (const key of [
    replayKey,
    replayKey,
    randomUUID(),
  ]) {
    await mutate(
      'PATCH',
      tablePath(T1),
      body,
      200,
      key,
    );
  }

  const replayDelta = await auditDelta(
    T1,
    replayBefore,
  );

  check(
    replayDelta.length === 0 &&
    equal(
      layout(await ownedTable(T1)),
      replayLayout,
    ),
    'REPLAY_CREATED_EXTRA_WRITE',
  );

  delete report.replay_target;

  await page.reload({
    waitUntil: 'domcontentloaded',
  });

  await checkUIPosition(T1, A, 3, 2);

  await screenshot('LAY008_REPLAY');

  log('REPLAY_VERIFIED', {
    requests: 3,
    additional_audits: 0,
  });

  result(
    'QA-LAY-008',
    'PASSED_BRANCH_ONLY',
  );

  // ----------------------------------------------------------
  // QA-LAY-011: CROSS-AREA DRAG
  // ----------------------------------------------------------

  stage('LAY011_CROSS_AREA');

  const moveAudit = await armedAction(
    'MOVE_A_TO_B',
    {
      area_id: B.id,
      pos_x: 3,
      pos_y: 2,
    },
    () => dragToArea(
      namedTable(T1, canvas()),
      B,
    ),
  );

  check(
    moveAudit.length === 1 &&
    areaAuditMatches(moveAudit, A.id, B.id),
    'CROSS_AREA_AUDIT_MISMATCH',
  );

  await selectArea(A);

  check(
    await namedTable(T1, canvas()).count() === 0,
    'TABLE_REMAINS_IN_SOURCE_AREA',
  );

  await checkUIPosition(T1, B, 3, 2);

  check(
    equal(
      layout(await ownedTable(T2)),
      initialT2,
    ),
    'CONTROL_TABLE_CHANGED',
  );

  await screenshot('LAY011_TARGET_AREA');

  await page.reload({
    waitUntil: 'domcontentloaded',
  });

  await checkUIPosition(T1, B, 3, 2);

  result(
    'QA-LAY-011',
    'PASS_CANDIDATE',
  );

  // ----------------------------------------------------------
  // QA-LAY-018: RESTORE ORIGINAL SNAPSHOT
  // ----------------------------------------------------------

  stage('LAY018_RESTORE_SNAPSHOT');

  const restoreAreaAudit = await armedAction(
    'RESTORE_B_TO_A',
    {
      area_id: A.id,
      pos_x: 3,
      pos_y: 2,
    },
    () => dragToArea(
      namedTable(T1, canvas()),
      A,
    ),
  );

  check(
    restoreAreaAudit.length === 1 &&
    areaAuditMatches(
      restoreAreaAudit, B.id, A.id,
    ),
    'RESTORE_AREA_AUDIT_MISMATCH',
  );

  await checkUIPosition(T1, A, 3, 2);

  const restorePositionAudit = await armedAction(
    'RESTORE_ORIGINAL_POSITION',
    {
      area_id: A.id,
      pos_x: 2,
      pos_y: 2,
    },
    () => dragToCell(
      namedTable(T1, canvas()),
      A,
      2,
      2,
    ),
  );

  check(
    restorePositionAudit.length === 1 &&
    positionAuditMatches(
      restorePositionAudit, 3, 2,
    ),
    'RESTORE_POSITION_AUDIT_MISMATCH',
  );

  await page.reload({
    waitUntil: 'domcontentloaded',
  });

  await checkUIPosition(T1, A, 2, 2);

  report.snapshot_restored = equal(
    layout(await ownedTable(T1)),
    initialT1,
  );

  report.control_table_unchanged = equal(
    layout(await ownedTable(T2)),
    initialT2,
  );

  check(
    report.snapshot_restored &&
    report.control_table_unchanged &&
    await foreignSnapshot() === baseline,
    'FINAL_SNAPSHOT_MISMATCH',
  );

  await screenshot('LAY018_RESTORED');

  result(
    'QA-LAY-018',
    'PASS_CANDIDATE',
  );

  report.functional_checks_completed = true;

} catch (error) {
  const reason = String(error.message || '');

  report.failure_stage = report.stage;

  report.failure_reason =
    /^[A-Z0-9_]+$/.test(reason)
      ? reason
      : 'RUNNER_OR_ENVIRONMENT_ERROR';

  log('EXECUTION_STOPPED', {
    stage: report.failure_stage,
    reason: report.failure_reason,
  });

} finally {

  // Close browser before starting cleanup.
  if (context) {
    try {
      await context.close();
    } catch {
      report.browser_close_failed = true;
    }
  }

  if (browser) {
    try {
      await browser.close();
    } catch {
      report.browser_close_failed = true;
    }
  }

  if (api && profile && areas.some(a => a.attempted)) {
    try {
      stage('CLEANUP');

      check(
        !uncertain &&
        !report.browser_close_failed &&
        areas.every(a =>
          !a.attempted || validId(a.id)
        ) &&
        tables.every(t =>
          !t.attempted || validId(t.id)
        ),
        'MANUAL_RECONCILIATION_REQUIRED',
      );

      // Inspect owned areas before any cleanup mutation.
      const activeTables = await allTables();

      check(
        activeTables
          .filter(row =>
            areas.some(a => a.id === row.area_id)
          )
          .every(row =>
            tables.some(t =>
              t.id === row.id &&
              t.code === row.code
            )
          ),
        'FOREIGN_TABLE_PREVENTS_CLEANUP',
      );

      for (const t of tables) {
        if (!t.id) continue;

        await ownedTable(t);

        const before = await audit(
          t,
          'TABLE_DEACTIVATED',
        );

        await mutate(
          'PATCH',
          tablePath(t),
          { is_active: false },
          200,
        );

        check(
          !(await allTables()).some(
            row => row.id === t.id,
          ),
          'TABLE_CLEANUP_FAILED',
        );

        const after = await audit(
          t,
          'TABLE_DEACTIVATED',
        );

        const delta = after.filter(row =>
          !before.some(x => x.id === row.id)
        );

        check(
          delta.length === 1 &&
          delta[0].staff_id === STAFF,
          'CLEANUP_AUDIT_MISMATCH',
        );

        t.inactive = true;
        save();
      }

      for (const a of areas) {
        if (!a.id) continue;

        check(
          (await ownedArea(a)).table_count === 0 &&
          !(await allTables()).some(
            row => row.area_id === a.id,
          ),
          'AREA_NOT_EMPTY',
        );

        await mutate(
          'PATCH',
          areaPath(a),
          { is_active: false },
          200,
        );

        check(
          (await ownedArea(a)).is_active === false,
          'AREA_CLEANUP_FAILED',
        );

        a.inactive = true;
        save();
      }

      report.cleanup = 'PASS';

      log('CLEANUP_PASS');

    } catch (error) {
      report.cleanup = 'PENDING_MANUAL';

      log('MANUAL_CLEANUP_REQUIRED', {
        last_mutation: report.last_mutation,
        uncertain,
      });
    }
  }

  if (api) {
    try {
      report.build_after = await verifyBuild();

      report.build_stable =
        report.build_before === SHA &&
        report.build_after === SHA;

      if (baseline) {
        report.foreign_layout_unchanged =
          await foreignSnapshot() === baseline;
      }

    } catch {
      report.build_stable = false;
    }

    await api.dispose().catch(() => {});
  }

  report.deactivated_tables = tables.filter(
    t => t.inactive,
  ).length;

  report.deactivated_areas = areas.filter(
    a => a.inactive,
  ).length;

  report.candidates = Object.values(
    report.results,
  ).filter(
    value => value === 'PASS_CANDIDATE',
  ).length;

  report.branch_passed = Object.values(
    report.results,
  ).filter(
    value => value === 'PASSED_BRANCH_ONLY',
  ).length;

  report.accepted =
    report.candidates === 3 &&
    report.branch_passed === 2 &&
    report.functional_checks_completed === true &&
    !report.failure_reason &&
    report.snapshot_restored &&
    report.control_table_unchanged &&
    report.foreign_layout_unchanged &&
    report.build_stable &&
    report.browser_patch_requests === 4 &&
    report.unexpected_writes_blocked === 0 &&
    report.deactivated_tables === 2 &&
    report.deactivated_areas === 2 &&
    report.cleanup === 'PASS' &&
    !uncertain;

  save();

  console.log('');
  console.log('===== LDK-01 LAYOUT FUNCTIONAL RESULT =====');

  for (const [id, value] of Object.entries(
    report.results,
  )) {
    console.log(`${id}: ${value}`);
  }

  console.log(
    'Failure stage:',
    report.failure_stage || 'NONE',
  );

  console.log(
    'Failure reason:',
    report.failure_reason || 'NONE',
  );

  console.log(
    'Full-case candidates:',
    `${report.candidates}/3`,
  );

  console.log(
    'Branch-only passed:',
    `${report.branch_passed}/2`,
  );

  console.log(
    'Browser PATCH requests:',
    report.browser_patch_requests,
  );

  console.log(
    'Business mutations:',
    report.business_mutations,
  );

  console.log(
    'Unexpected writes blocked:',
    report.unexpected_writes_blocked,
  );

  console.log(
    'Session requests:',
    report.session_requests,
  );

  console.log(
    'Order requests:',
    report.order_requests,
  );

  console.log(
    'Payment requests:',
    report.payment_requests,
  );

  console.log(
    'Snapshot restored:',
    report.snapshot_restored,
  );

  console.log(
    'Control table unchanged:',
    report.control_table_unchanged,
  );

  console.log(
    'Foreign layout unchanged:',
    report.foreign_layout_unchanged,
  );

  console.log(
    'Deactivated tables:',
    report.deactivated_tables,
  );

  console.log(
    'Deactivated areas:',
    report.deactivated_areas,
  );

  console.log(
    'Screenshots:',
    report.screenshots.length,
  );

  console.log('Build stable:', report.build_stable);
  console.log('Cleanup:', report.cleanup);
  console.log('Accepted:', report.accepted);
  console.log('Evidence:', OUTPUT);

  process.exitCode = report.accepted ? 0 : 1;
}
