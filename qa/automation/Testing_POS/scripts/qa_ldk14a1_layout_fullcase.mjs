import { execFileSync } from 'node:child_process';
import {
  readFileSync,
  writeFileSync,
  mkdirSync,
} from 'node:fs';

import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { createInterface } from 'node:readline/promises';

const require = createRequire(
  resolve('qa/automation/Testing_POS/package.json'),
);

const { chromium, expect } =
  require('@playwright/test');

const BASE = 'https://staging.novapos.io.vn';

const SHA =
  '9aedf44e5e74bae513e1ff87cd7f7715adfce75f';

const QA_SHA =
  '09156de173d91782737a4336ecb9fdabd75015e7';

const OUTLET =
  'bf3373d1-afba-406a-8b5c-edbe5b076a67';

const TABLE =
  '119754b9-eaeb-4407-a578-081fd1c50ff1';

const CODE = 'Q3-3';
const CELL = 48;

const DIR = resolve('evidence/AFG_POS');

mkdirSync(DIR, { recursive: true });

const stamp = new Date().toISOString()
  .replace(/[:.]/g, '-');

const output = resolve(
  DIR,
  `LDK14A1_LAYOUT_FULLCASE_${stamp}.json`,
);

const report = {
  suite: 'LDK-14A.1 Layout Full-case Acceptance',

  qa_sha: QA_SHA,
  expected_sha: SHA,
  outlet_id: OUTLET,

  status: 'PREPARING',

  checks: {},
  observations: {},
  errors: [],
  screenshots: [],
  writes: [],

  login_attempts: 0,
  read_requests: 0,

  browser_patch_attempts: 0,
  unexpected_browser_writes: 0,

  build_before: null,
  build_after: null,
  build_stable: false,

  layout_restored: false,
  snapshots_unchanged: false,
  audit_verified: false,
  browser_cleanup: false,

  operator_attested_approval: false,
  approval_reference: null,

  full_case_passed: false,
  accepted: false,
};

for (let i = 1; i <= 8; i++) {
  report.checks[`LC-${String(i).padStart(3, '0')}`] =
    'BLOCKED';
}

report.target_testcases = [
  'QA-LAY-004',
  'QA-LAY-005',
];

report.business_reconciliation = {
  baseline: null,
  after_move: null,
  after_restore: null,
  unchanged_after_move: false,
  unchanged_after_restore: false,
  accepted: false,
  errors: [],
};

const historicalOrders = [
  '5b644154-b32b-4ed0-b39f-25712f21c455',
  'b0132c9d-6ac8-410c-b16b-c368606cd03f',
];

const businessActions = [
  'TABLE_SESSION_OPENED',
  'TABLE_SESSION_CANCELLED',
  'TABLE_TRANSFERRED',
  'TABLE_MERGED',
  'TABLE_CLEANED',
  'TABLE_SESSION_UPDATED',
  'ORDER_CREATED',
  'ORDER_ITEMS_ADDED',
  'ORDER_ITEM_UPDATED',
  'ORDER_ITEM_REMOVED_BEFORE_SEND',
  'ORDER_SENT_TO_KITCHEN',
  'ORDER_BILLING_REQUESTED',
  'ORDER_PAID',
  'ORDER_CLOSED',
  'ORDER_MERGED',
  'ORDER_SPLIT',
  'ORDER_CUSTOMER_CHANGED',
  'ORDER_REWARD_OVERRIDDEN',
  'ORDER_REWARD_REMOVED',
  'ORDER_ITEM_VOIDED',
  'ORDER_ITEM_REFIRED',
  'ORDER_ITEM_START_COOKING',
  'ORDER_ITEM_MARKED_READY',
  'ORDER_ITEM_PICKED_UP',
  'ORDER_ITEM_SERVED',
  'ORDER_ITEM_PRIORITY_CHANGED',
  'ORDER_ITEM_RECALLED',
  'PAYMENT_LINK_CREATED',
  'PAYMENT_RECORDED',
  'PAYMENT_CANCELLED',
  'PAYMENT_REFUNDED',
  'PAYMENT_AMOUNT_MISMATCH',
  'PAYMENT_LATE_SUCCESS',
];

const moneyFields = [
  'outstanding_total',
  'collected_today',
  'refunded_today',
  'net_collected_today',
  'cash_expected',
];

async function businessSnapshot() {
  check(
    auth.permissions.includes('PROCESS_PAYMENT'),
    'PAYMENT_READ_PERMISSION_MISSING'
  );

  const ledgers = {};

  for (const orderId of historicalOrders) {
    const ledger = (
      await get(`/api/v1/orders/${orderId}/payments`)
    ).body;

    check(
      ledger.order_id === orderId &&
      ledger.order_status === 'CLOSED' &&
      Array.isArray(ledger.payments) &&
      ledger.payments.length === 1,
      'HISTORICAL_LEDGER_INVALID'
    );

    // Store hashes, not raw payment payloads.

    ledgers[orderId] = {
      hash: hash(ledger),
      payment_count: ledger.payments.length,
      order_status: ledger.order_status,
    };
  }

  const dashboard = (
    await get('/api/v1/dashboard?view=cashier')
  ).body;

  check(
    dashboard.view === 'cashier' &&
    dashboard.cashier &&
    dashboard.day_start,
    'CASHIER_DASHBOARD_INVALID'
  );

  const money = {};

  for (const field of moneyFields) {
    const value = dashboard.cashier[field];

    check(
      value !== null &&
      value !== undefined &&
      /^-?\d+(?:\.\d+)?$/.test(String(value)),
      'INVALID_DASHBOARD_MONEY'
    );

    money[field] = String(value);
  }

  const params = new URLSearchParams({
    sort: 'desc',
    limit: '1',
  });

  for (const action of businessActions) {
    params.append('action', action);
  }

  const auditResult = await get(
    `/api/v1/audit-logs?${params}`
  );

  check(
    auditResult.total !== null &&
    Number.isInteger(Number(auditResult.total)),
    'BUSINESS_AUDIT_COUNT_INVALID'
  );

  return {
    day_start: dashboard.day_start,
    ledgers,
    money,
    business_audit_count: Number(auditResult.total),
    latest_business_audit_id:
      auditResult.body[0]?.id ?? null,
  };
}

async function reconcileBusiness(phase) {
  const state = report.business_reconciliation;

  try {
    state[phase] = await businessSnapshot();

    const unchanged =
      hash(state[phase]) === hash(state.baseline);

    if (phase === 'after_move') {
      state.unchanged_after_move = unchanged;
    }

    if (phase === 'after_restore') {
      state.unchanged_after_restore = unchanged;
    }

    if (!unchanged) {
      state.errors.push({
        phase,
        reason: 'BUSINESS_SNAPSHOT_CHANGED',
      });
    }

  } catch {
    state.errors.push({
      phase,
      reason: 'BUSINESS_READ_OR_ASSERTION_FAILED',
    });
  }

  // Preserve evidence and allow the existing
  // guarded restore to continue after read drift.

  save();
}

let auth;
let browser;
let baseline;
let original;
let area;
let target;
let active = 'LC-001';

function check(value, reason) {
  if (!value) throw new Error(reason);
}

function save() {
  writeFileSync(
    output,
    JSON.stringify(report, null, 2),
  );
}

function gate(n) {
  active = `LC-${String(n).padStart(3, '0')}`;
}

function pass(details = {}) {
  report.checks[active] = 'PASS';
  report.observations[active] = details;

  console.log(`${active}: PASS`);

  save();
}

function hash(data) {
  return createHash('sha256')
    .update(JSON.stringify(data))
    .digest('hex');
}

const sleep = ms =>
  new Promise(r => setTimeout(r, ms));

async function waitFor(fn, reason, timeout = 15000) {
  const end = Date.now() + timeout;

  while (Date.now() < end) {
    const value = await fn();

    if (value) return value;

    await sleep(150);
  }

  throw new Error(reason);
}

// ============================================================
// READ-ONLY NODE TRANSPORT
// ============================================================

async function get(path, authenticated = true) {
  report.read_requests++;

  const r = await fetch(`${BASE}${path}`, {
    method: 'GET',
    redirect: 'error',
    signal: AbortSignal.timeout(20000),

    headers: {
      Accept: 'application/json',

      ...(authenticated ? {
        Authorization: `Bearer ${auth.accessToken}`,
      } : {}),
    },
  });

  check(
    r.status === 200,
    `GET_HTTP_${r.status}`,
  );

  return {
    body: await r.json(),
    total: r.headers.get('X-Total-Count'),
  };
}

async function version() {
  const v = (await get('/version', false)).body;

  check(
    v.environment === 'staging' &&
    v.commit === SHA,
    'BUILD_CHANGED',
  );

  return v.commit;
}

async function login() {
  const password =
    process.env.DES05_SUPERVISOR_PASSWORD ||
    process.env.DES05_SEED_PASSWORD;

  check(password, 'SUPERVISOR_PASSWORD_MISSING');

  report.login_attempts++;

  const r = await fetch(`${BASE}/api/v1/auth/login`, {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(20000),

    headers: {
      'Content-Type': 'application/json',
    },

    body: JSON.stringify({
      username: 'qa3_admin',
      password,
    }),
  });

  check(r.status === 200, 'LOGIN_FAILED');

  const result = await r.json();

  auth = {
    accessToken: result.access_token,
    staff: result.staff,

    expiresAt:
      Date.now() +
      Number(result.expires_in_minutes) * 60000,
  };

  const me = (await get('/api/v1/auth/me')).body;

  check(
    me.outlet_id === OUTLET &&
    me.role === 'SUPERVISOR' &&
    me.permissions.includes('TABLE_LAYOUT_MANAGE') &&
    me.permissions.includes('AUDIT_READ'),
    'SUPERVISOR_SCOPE_MISMATCH',
  );

  auth.permissions = me.permissions;
}

function sorted(rows) {
  check(Array.isArray(rows), 'EXPECTED_ARRAY');

  return [...rows].sort((a, b) =>
    String(a.id).localeCompare(String(b.id)),
  );
}

async function snapshot() {
  return {
    tables: sorted(
      (await get('/api/v1/tables')).body,
    ),

    areas: sorted(
      (await get('/api/v1/areas')).body,
    ),
  };
}

function selected(s) {
  const row = s.tables.find(t => t.id === TABLE);

  check(row, 'FIXTURE_TABLE_MISSING');

  return row;
}

function cleanTables(s) {
  return s.tables.length === 3 &&
    s.tables.every(t =>
      t.status === 'AVAILABLE' &&
      t.current_session_id === null &&
      t.merged_into_table_id === null &&
      t.ordered_items === 0 &&
      t.ready_items === 0
    );
}

function at(row, pos) {
  return row.area_id === original.area_id &&
    row.pos_x === pos.x &&
    row.pos_y === pos.y;
}

function position(row) {
  return {
    x: row.pos_x,
    y: row.pos_y,
  };
}

function assertExpectedSnapshot(s, pos) {
  check(cleanTables(s), 'TABLE_SESSION_OR_STATUS_CHANGED');

  const expected = structuredClone(baseline);

  const row = selected(expected);

  row.pos_x = pos.x;
  row.pos_y = pos.y;

  check(
    hash(s) === hash(expected),
    'UNEXPECTED_LAYOUT_SNAPSHOT_CHANGE',
  );
}

async function assertNoSession() {
  const detail = (
    await get(`/api/v1/tables/${TABLE}`)
  ).body;

  check(
    detail.current_session === null &&
    Array.isArray(detail.orders) &&
    detail.orders.length === 0,
    'UNEXPECTED_ACTIVE_SESSION_OR_ORDER',
  );
}

async function audit() {
  const params = new URLSearchParams({
    entity_id: TABLE,
    action: 'TABLE_UPDATED',
    sort: 'desc',
    limit: '1',
  });

  const r = await get(
    `/api/v1/audit-logs?${params}`,
  );

  check(
    r.total !== null &&
    Number.isInteger(Number(r.total)),
    'AUDIT_COUNT_MISSING',
  );

  return {
    count: Number(r.total),
    last: r.body[0] || null,
  };
}

function assertAuditTransition(
  entry, from, to,
) {
  check(
    entry?.action === 'TABLE_UPDATED' &&
    entry.entity_id === TABLE &&
    entry.staff_username === 'qa3_admin',
    'AUDIT_ACTOR_OR_ENTITY_MISMATCH',
  );

  for (const key of ['x', 'y']) {
    if (from[key] === to[key]) continue;

    const diff = entry.payload?.[`pos_${key}`];

    check(
      diff?.before === from[key] &&
      diff?.after === to[key],
      'AUDIT_POSITION_MISMATCH',
    );
  }
}

// ============================================================
// REAL ADMIN LAYOUT UI
// ============================================================

async function createPage() {
  const context = await browser.newContext({
    viewport: {
      width: 1366,
      height: 900,
    },

    timezoneId: 'Asia/Ho_Chi_Minh',
    serviceWorkers: 'block',
  });

  const state = {
    context,
    arm: null,
  };

  await context.addInitScript(
    ({ origin, stored, permissions }) => {
      if (location.origin !== origin) return;

      localStorage.setItem(
        'pos_auth',
        JSON.stringify(stored),
      );

      localStorage.setItem(
        'pos_permissions',
        JSON.stringify({
          token: stored.accessToken,
          permissions,
        }),
      );
    },

    {
      origin: BASE,

      stored: {
        accessToken: auth.accessToken,
        expiresAt: auth.expiresAt,
        staff: auth.staff,
      },

      permissions: auth.permissions,
    },
  );

  await context.route('**/*', async route => {
    const req = route.request();
    const url = new URL(req.url());

    if (url.origin !== BASE) {
      return route.abort();
    }

    if (['GET', 'HEAD'].includes(req.method())) {
      return route.continue();
    }

    let body;

    try {
      body = req.postDataJSON();
    } catch {}

    const arm = state.arm;

    const allowed =
      report.operator_attested_approval &&
      arm &&
      req.method() === 'PATCH' &&
      url.pathname === `/api/v1/tables/${TABLE}` &&
      url.search === '' &&
      body &&
      Object.keys(body).length === 3 &&
      body.area_id === original.area_id &&
      body.pos_x === arm.x &&
      body.pos_y === arm.y;

    if (!allowed) {
      report.unexpected_browser_writes++;
      save();

      return route.abort();
    }

    // One allowed write per armed drag.
    state.arm = null;

    const entry = {
      checkpoint: active,
      table_id: TABLE,
      payload: body,
      status: null,
      outcome: 'ATTEMPTING',
    };

    report.writes.push(entry);
    report.browser_patch_attempts++;

    save();

    let upstream;

    try {
      upstream = await route.fetch({
        maxRetries: 0,
        maxRedirects: 0,
        timeout: 20000,
      });

      entry.status = upstream.status();

      entry.outcome =
        entry.status === 200
          ? 'HTTP_200'
          : 'UNEXPECTED_HTTP';

      save();

      await route.fulfill({
        response: upstream,
      });

    } catch {
      entry.outcome = 'RECONCILIATION_REQUIRED';

      save();

      await route.abort().catch(() => {});

    } finally {
      if (upstream) {
        await upstream.dispose().catch(() => {});
      }
    }
  });

  state.page = await context.newPage();

  return state;
}

function canvas(state) {
  return state.page.locator(
    '.nova-layout-canvas[data-drop="canvas"]',
  );
}

function table(state) {
  return canvas(state).locator(
    `.nova-layout-table--placed[aria-label*=" ${CODE},"]`,
  );
}

async function selectArea(state) {
  const tab = state.page.locator(
    `[role="tab"][data-drop="area:${original.area_id}"]`,
  );

  await expect(tab).toBeVisible({
    timeout: 15000,
  });

  // Clicking the active tab opens its edit dialog.
  if ((await tab.getAttribute('aria-selected')) !== 'true') {
    await tab.click();
  }

  await expect(tab).toHaveAttribute(
    'aria-selected',
    'true',
  );

  await expect(canvas(state)).toBeVisible();

  await expect(
    canvas(state).locator('.nova-layout-table--placed'),
  ).toHaveCount(1);

  await expect(table(state)).toHaveCount(1);
  await expect(table(state)).toBeVisible();
}

async function openLayout(state, reload = false) {
  if (reload) {
    await state.page.reload({
      waitUntil: 'domcontentloaded',
    });
  } else {
    await state.page.goto(`${BASE}/admin/layout`, {
      waitUntil: 'domcontentloaded',
    });
  }

  await expect(
    state.page.getByRole('heading', {
      name: 'S\u01a1 \u0111\u1ed3 nh\u00e0 h\u00e0ng',
      exact: true,
    }),
  ).toBeVisible({
    timeout: 15000,
  });

  await selectArea(state);
}

async function verifyUI(state, pos) {
  await expect.poll(
    () => table(state).evaluate(el => ({
      x: parseFloat(el.style.left) / 48,
      y: parseFloat(el.style.top) / 48,
    })),

    { timeout: 15000 },
  ).toEqual(pos);
}

async function shot(state, suffix) {
  const name = `LDK07C1_${stamp}_${suffix}.png`;

  await state.page.screenshot({
    path: resolve(DIR, name),
    fullPage: true,
    animations: 'disabled',
  });

  report.screenshots.push(name);
  save();
}

// ============================================================
// SAFE TARGET SELECTION
// ============================================================

function footprint(t) {
  if (t.shape === 'STOOL') {
    return { w: 1, h: 1 };
  }

  if (t.shape === 'ROUND') {
    const side =
      t.seats <= 4 ? 2 :
      t.seats <= 8 ? 3 : 4;

    return { w: side, h: side };
  }

  const w =
    t.seats <= 4 ? 2 :
    t.seats <= 8 ? 4 : 6;

  return t.rotated
    ? { w: 2, h: w }
    : { w, h: 2 };
}

function intersects(a, b) {
  return a.x < b.x + b.w &&
    b.x < a.x + a.w &&
    a.y < b.y + b.h &&
    b.y < a.y + a.h;
}

async function dragGeometry(state, from, to) {
  const loc = table(state);

  await loc.scrollIntoViewIfNeeded();

  return loc.evaluate((el, args) => {
    const canvas = el.closest('[data-drop="canvas"]');

    if (!canvas) return null;

    const room = canvas.getBoundingClientRect();
    const rect = el.getBoundingClientRect();

    const unit = room.width / args.cols;

    const sx = rect.left + rect.width / 2;
    const sy = rect.top + rect.height / 2;

    const tx = sx +
      (args.to.x - args.from.x) * unit;

    const ty = sy +
      (args.to.y - args.from.y) * unit;

    const hit = document.elementFromPoint(tx, ty);
    const startHit = document.elementFromPoint(sx, sy);

    if (
      !hit ||
      !startHit ||
      hit.closest('[data-drop]') !== canvas ||
      !el.contains(startHit) ||
      tx < 0 ||
      ty < 0 ||
      tx >= innerWidth ||
      ty >= innerHeight
    ) return null;

    return { sx, sy, tx, ty, unit };

  }, {
    from,
    to,
    cols: area.cols,
  });
}

async function chooseTarget(state) {
  const size = footprint(original);
  const from = position(original);

  const candidates = [];

  for (let y = 0; y <= area.rows - size.h; y++) {
    for (let x = 0; x <= area.cols - size.w; x++) {
      const rect = { x, y, ...size };

      if (
        Math.abs(x - from.x) +
        Math.abs(y - from.y) < 3
      ) continue;

      if ((area.decor || []).some(
        d => intersects(rect, d),
      )) continue;

      candidates.push({ x, y });
    }
  }

  candidates.sort((a, b) =>
    Math.hypot(a.x - from.x, a.y - from.y) -
    Math.hypot(b.x - from.x, b.y - from.y),
  );

  for (const candidate of candidates) {
    if (await dragGeometry(
      state,
      from,
      candidate,
    )) {
      return candidate;
    }
  }

  throw new Error('NO_SAFE_VISIBLE_DROP_TARGET');
}

async function drag(state, from, to) {
  await version();

  const before = await snapshot();

  assertExpectedSnapshot(before, from);

  await assertNoSession();
  await verifyUI(state, from);

  const g = await dragGeometry(state, from, to);

  check(g, 'SAFE_DRAG_GEOMETRY_NOT_AVAILABLE');

  const count = report.writes.length;

  state.arm = { ...to };

  await state.page.mouse.move(g.sx, g.sy);

  await state.page.mouse.down();

  await state.page.mouse.move(g.tx, g.ty, {
    steps: 20,
  });

  await state.page.mouse.up();

  const entry = await waitFor(() => {
    if (report.unexpected_browser_writes > 0) {
      throw new Error('UNEXPECTED_UI_WRITE_BLOCKED');
    }

    const next = report.writes[count];

    return next &&
      next.outcome !== 'ATTEMPTING'
      ? next
      : null;

  }, 'LAYOUT_PATCH_NOT_OBSERVED', 25000);

  check(
    entry.outcome === 'HTTP_200' &&
    entry.status === 200,
    'LAYOUT_PATCH_NOT_CONFIRMED',
  );

  state.arm = null;

  const saved = await snapshot();

  assertExpectedSnapshot(saved, to);

  await assertNoSession();
  await verifyUI(state, to);

  check(
    report.writes.length === count + 1 &&
    report.unexpected_browser_writes === 0,
    'LAYOUT_WRITE_COUNT_MISMATCH',
  );
}

// ============================================================
// APPROVAL
// ============================================================

async function approve() {
  const rl = createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  try {
    const answer = await rl.question(
      'Type APPLY_LDK14A1 for approved QA3 layout changes, or Enter for preflight only: ',
    );

    if (answer !== 'APPLY_LDK14A1') return false;

    const ref = (
      await rl.question(
        'Actual approval reference (no secrets): ',
      )
    ).trim();

    check(
      /^[A-Za-z0-9][A-Za-z0-9._/#-]{2,99}$/.test(ref),
      'APPROVAL_REFERENCE_REQUIRED',
    );

    report.operator_attested_approval = true;
    report.approval_reference = ref;

    save();

    return true;

  } finally {
    rl.close();
  }
}

// ============================================================
// MAIN EXECUTION
// ============================================================

check(
  process.env.LDK14_LAYOUT_RUN === 'EXECUTE_APPROVED_LAYOUT',
  'EXECUTION_NOT_ARMED'
);

check(
  execFileSync(
    'git', ['branch', '--show-current'],
    { encoding: 'utf8' }
  ).trim() === 'ONLY_TESTING',
  'WRONG_BRANCH'
);

check(
  execFileSync(
    'git', ['rev-parse', 'HEAD'],
    { encoding: 'utf8' }
  ).trim() === QA_SHA,
  'QA_HEAD_CHANGED'
);

try {
  gate(1);

  report.build_before = await version();

  const previous = JSON.parse(readFileSync(
    resolve(
      DIR,
      'LDK07B2_RBAC_UI_WRITE_DENIAL_2026-12-09T14-01-37-395Z.json',
    ),
    'utf8',
  ));

  check(
    previous.accepted === true &&
    previous.build_after === SHA &&
    previous.snapshots_unchanged === true,
    'PREVIOUS_EVIDENCE_NOT_ACCEPTED',
  );

  await login();

  baseline = await snapshot();

  check(cleanTables(baseline), 'QA3_NOT_CLEAN');

  original = selected(baseline);

  check(
    original.code === CODE &&
    Number.isInteger(original.pos_x) &&
    Number.isInteger(original.pos_y),
    'LAYOUT_FIXTURE_NOT_PLACED',
  );

  area = baseline.areas.find(
    a => a.id === original.area_id,
  );

  check(
    area &&
    Number.isInteger(area.cols) &&
    Number.isInteger(area.rows) &&
    baseline.tables.filter(
      t => t.area_id === original.area_id,
    ).length === 1,
    'ISOLATED_AREA_REQUIRED',
  );

  await assertNoSession();

  const auditBefore = await audit();

  report.fixture = {
    table_id: TABLE,
    table_code: CODE,
    area_id: area.id,
    area_name: area.name,
    original: position(original),
    seats: original.seats,
    shape: original.shape,
  };

  pass({
    table_available: true,
    isolated_area: true,
    baseline_hash: hash(baseline),
    audit_count: auditBefore.count,
  });

  browser = await chromium.launch({
    headless: true,
  });

  // LC-002: Original UI and safe drop target.

  gate(2);

  const first = await createPage();

  await openLayout(first);

  await verifyUI(
    first,
    position(original),
  );

  target = await chooseTarget(first);

  report.fixture.target = target;

  await shot(first, 'LC-002_BASELINE');

  pass({
    original: position(original),
    target,
    target_non_overlapping: true,
    actual_ui_loaded: true,
  });

  console.log('\n===== LAYOUT WRITE PLAN =====');
  console.log('Table:', CODE);
  console.log('Area:', area.name);
  console.log('Original:', JSON.stringify(position(original)));
  console.log('Target:', JSON.stringify(target));
  console.log('Allowed PATCH attempts: 2');
  console.log('Other business writes allowed: 0');
  console.log('Restore method: actual UI drag');

  if (await approve()) {

    // Independent business baseline before layout writes.

    report.business_reconciliation.baseline =
      await businessSnapshot();

    save();

    // LC-003: Real pointer drag and autosave.

    gate(3);

    await drag(
      first,
      position(original),
      target,
    );

    await shot(first, 'LC-003_MOVED');

    await reconcileBusiness('after_move');

    pass({
      real_pointer_drag: true,
      autosave_http: 200,
      id_preserved: true,
      api_ui_consistent: true,
      writes: 1,
    });

    // LC-004: Reload persistence.

    gate(4);

    await openLayout(first, true);
    await verifyUI(first, target);

    assertExpectedSnapshot(
      await snapshot(),
      target,
    );

    await shot(first, 'LC-004_RELOADED');

    pass({
      reload_verified: true,
      position_persisted: true,
    });

    // LC-005: Independent browser context.

    gate(5);

    const second = await createPage();

    await openLayout(second);

    await verifyUI(second, target);

    await shot(second, 'LC-005_CONTEXT_2');

    pass({
      independent_context: true,
      position_persisted: true,
      same_table_identity: true,
    });

    // LC-006: Exact audit of the first drag.

    gate(6);

    const movedAudit = await audit();

    check(
      movedAudit.count === auditBefore.count + 1,
      'FIRST_DRAG_AUDIT_COUNT_MISMATCH',
    );

    assertAuditTransition(
      movedAudit.last,
      position(original),
      target,
    );

    pass({
      audit_delta: 1,
      actor: 'qa3_admin',
      position_transition_verified: true,
    });

    // LC-007: Restore from the independent context.

    gate(7);

    await drag(
      second,
      target,
      position(original),
    );

    await shot(second, 'LC-007_RESTORED');

    await reconcileBusiness('after_restore');

    const restored = await snapshot();

    report.layout_restored =
      hash(restored) === hash(baseline);

    check(
      report.layout_restored,
      'LAYOUT_RESTORE_MISMATCH',
    );

    pass({
      restore_method: 'REAL_UI_DRAG',
      original_restored: true,
      all_tables_preserved: true,
      total_writes: 2,
    });

    // LC-008: Final persistence, audit and cleanup.

    gate(8);

    await openLayout(first, true);

    await verifyUI(
      first,
      position(original),
    );

    await shot(first, 'LC-008_FINAL_RELOAD');

    const finalAudit = await audit();

    check(
      finalAudit.count === auditBefore.count + 2,
      'FINAL_AUDIT_COUNT_MISMATCH',
    );

    assertAuditTransition(
      finalAudit.last,
      target,
      position(original),
    );

    await assertNoSession();

    report.audit_verified = true;

    const br = report.business_reconciliation;

    br.accepted = Boolean(
      br.baseline &&
      br.after_move &&
      br.after_restore &&
      br.unchanged_after_move &&
      br.unchanged_after_restore &&
      br.errors.length === 0
    );

    check(
      br.accepted,
      'BUSINESS_RECONCILIATION_NOT_ACCEPTED'
    );

    report.snapshots_unchanged =
      hash(await snapshot()) === hash(baseline);

    report.build_after = await version();

    report.build_stable =
      report.build_before === SHA &&
      report.build_after === SHA;

    report.screenshot_manifest_verified =
      report.screenshots.length === 6 &&
      new Set(report.screenshots).size === 6 &&
      report.screenshots.every(name => {
        try {
          return readFileSync(resolve(DIR, name))
            .subarray(0, 8).toString('hex') ===
              '89504e470d0a1a0a';
        } catch {
          return false;
        }
      });

    await browser.close();

    browser = null;
    report.browser_cleanup = true;

    check(
      report.layout_restored &&
      report.snapshots_unchanged &&
      report.build_stable &&
      report.audit_verified &&
      report.screenshot_manifest_verified &&
      report.browser_patch_attempts === 2 &&
      report.unexpected_browser_writes === 0,
      'FINAL_GATE_FAILED',
    );

    pass({
      original_position_verified_after_reload: true,
      audit_delta: 2,
      snapshot_restored: true,
      screenshots: 6,
      browser_cleanup: true,
    });

    report.status = 'LAYOUT_UI_PERSISTENCE_COMPLETED';

  } else {
    report.status = 'PREFLIGHT_ONLY';
  }

} catch (e) {
  report.checks[active] = 'FAIL';

  report.status = report.browser_patch_attempts > 0
    ? 'STOPPED_RECONCILIATION_REQUIRED'
    : 'STOPPED_BEFORE_WRITE';

  const message = String(e.message || '');

  report.errors.push({
    checkpoint: active,

    reason: /^[A-Z0-9_]+$/.test(message)
      ? message
      : 'UI_ASSERTION_OR_EXECUTION_FAILED',
  });

} finally {
  if (browser) {
    try {
      await browser.close();
      report.browser_cleanup = true;
    } catch {
      report.errors.push({
        reason: 'BROWSER_CLEANUP_FAILED',
      });
    }
  }

  // Read-only reconciliation. Never retry an unknown write.

  if (auth && baseline && original) {
    try {
      const final = await snapshot();
      const row = selected(final);

      report.layout_restored =
        hash(final) === hash(baseline);

      report.snapshots_unchanged =
        report.layout_restored;

      report.reconciliation = {
        original: position(original),
        current: position(row),
        table_status: row.status,
        current_session_id: row.current_session_id,
        layout_restored: report.layout_restored,
      };

    } catch {
      report.errors.push({
        reason: 'FINAL_RECONCILIATION_FAILED',
      });
    }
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

  report.passed = Object.values(report.checks)
    .filter(v => v === 'PASS').length;

  report.failed = Object.values(report.checks)
    .filter(v => v === 'FAIL').length;

  report.blocked = Object.values(report.checks)
    .filter(v => v === 'BLOCKED').length;

  report.accepted =
    report.status === 'LAYOUT_UI_PERSISTENCE_COMPLETED' &&
    report.passed === 8 &&
    report.failed === 0 &&
    report.blocked === 0 &&
    report.errors.length === 0 &&
    report.build_stable &&
    report.layout_restored &&
    report.snapshots_unchanged &&
    report.audit_verified &&
    report.business_reconciliation.accepted &&
    report.browser_cleanup &&
    report.screenshot_manifest_verified &&
    report.operator_attested_approval &&
    report.browser_patch_attempts === 2 &&
    report.unexpected_browser_writes === 0;

  report.coverage = report.accepted
    ? 'STAGING_LAYOUT_DIRECT_UI_PERSISTENCE'
    : 'NOT_FULLY_ACCEPTED';

  report.full_case_candidates = report.accepted
    ? [
      'QA-LAY-004',
      'QA-LAY-005',
      // QA-LAY-018 remains dependent on RFI-LDK-05.
    ]
    : [];

  auth = null;

  save();

  console.log('\n===== LDK-14A.1 LAYOUT FULLCASE RESULT =====');

  console.log('Status:', report.status);
  console.log('QA SHA:', QA_SHA);
  console.log('Build before:', report.build_before);
  console.log('Build after:', report.build_after);
  console.log('Build stable:', report.build_stable);

  for (const [id, result] of Object.entries(report.checks)) {
    console.log(`${id}: ${result}`);
  }

  console.log('Passed:', report.passed);
  console.log('Failed:', report.failed);
  console.log('Blocked:', report.blocked);

  console.log(
    'Fixture:',
    JSON.stringify(report.fixture || null),
  );

  console.log(
    'Browser PATCH attempts:',
    report.browser_patch_attempts,
  );

  console.log(
    'Unexpected browser writes:',
    report.unexpected_browser_writes,
  );

  console.log('Layout restored:', report.layout_restored);
  console.log('Snapshots unchanged:', report.snapshots_unchanged);
  console.log('Audit verified:', report.audit_verified);
  console.log('Browser cleanup:', report.browser_cleanup);

  console.log('Screenshots:', report.screenshots.length);

  console.log(
    'Screenshot manifest:',
    report.screenshot_manifest_verified,
  );

  console.log(
    'Reconciliation:',
    JSON.stringify(report.reconciliation || null),
  );

  console.log(
    'Full-case candidates:',
    JSON.stringify(report.full_case_candidates),
  );

  console.log(
    'Business reconciliation:',
    JSON.stringify(
      report.business_reconciliation,
      null,
      2
    )
  );

  console.log(
    'Business acceptance:',
    report.business_reconciliation.accepted
  );

  console.log(
    'Ledger unchanged after move:',
    report.business_reconciliation.unchanged_after_move
  );

  console.log(
    'Ledger unchanged after restore:',
    report.business_reconciliation.unchanged_after_restore
  );

  console.log('Full-case target: QA-LAY-004 / QA-LAY-005');

  console.log('Formal acceptance requires evidence review');

  console.log('Full-case passed: false');
  console.log('Coverage:', report.coverage);
  console.log('Evidence:', output);
  console.log('Accepted:', report.accepted);

  if (report.errors.length) {
    console.log(JSON.stringify(report.errors, null, 2));
  }

  process.exitCode =
    report.accepted ||
    (
      report.status === 'PREFLIGHT_ONLY' &&
      report.errors.length === 0 &&
      report.build_stable &&
      report.snapshots_unchanged
    ) ? 0 : 1;
}