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
  'ba612f44bea72aeaccddb63e1433177c4115f641';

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
  `LDK07C4B_LAYOUT_BOUNDARY_COLLISION_${stamp}.json`,
);

const report = {
  suite: 'LDK-07C.4B Boundary and Collision',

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

for (let i = 1; i <= 10; i++) {
  report.checks[`LB-${String(i).padStart(3, '0')}`] =
    'BLOCKED';
}

let auth;
let browser;
let baseline;
let original;
let area;
let target;
let active = 'LB-001';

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
  active = `LB-${String(n).padStart(3, '0')}`;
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
      width: 1920,
      height: 1600,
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
  const name = `LDK07C4B_${stamp}_${suffix}.png`;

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
      'Type APPLY_LDK07C4B for approved QA3 layout changes, or Enter for preflight only: ',
    );

    if (answer !== 'APPLY_LDK07C4B') return false;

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


report.api_patch_attempts = 0;
report.api_probes = [];
report.findings = [];
report.ui_boundary_results = [];

report.rfi_03_independently_verified = false;
report.physical_merge_tested = false;
report.service_worker_enabled = false;
report.full_case_candidates = [];
report.partial_cases = [
  'QA-LAY-009',
  'QA-LAY-010',
];

let auditBase;
let expectedAuditDelta = 0;
let collisionTable;
let collisionArea;

const previousFile =
  'LDK07C4A_LAYOUT_CANCEL_DUPLICATE_2026-12-09T14-42-48-001Z.json';

function finding(id, details) {
  report.findings.push({
    id,
    ...details,
  });

  save();
}

function checkBaseline(s) {
  check(
    hash(s) === hash(baseline),
    'BASELINE_CHANGED',
  );
}

async function assertBaseline() {
  checkBaseline(await snapshot());
  await assertNoSession();
}

async function assertAuditCount(delta) {
  const a = await audit();

  check(
    a.count === auditBase + delta,
    'AUDIT_COUNT_MISMATCH',
  );

  return a;
}

function patchedSnapshot(payload) {
  const expected = structuredClone(baseline);
  const row = selected(expected);

  Object.assign(row, payload);

  if (Object.hasOwn(payload, 'area_id')) {
    const nextArea = expected.areas.find(
      a => a.id === payload.area_id,
    );

    check(nextArea, 'UNKNOWN_TARGET_AREA');

    row.area_name = nextArea.name;
  }

  return expected;
}

// ------------------------------------------------------------
// UI: drop outside every valid drop target.
// All browser business writes remain blocked.
// ------------------------------------------------------------

async function outsideDrop(state, direction) {
  await assertBaseline();

  await verifyUI(state, position(original));

  const loc = table(state);

  await loc.scrollIntoViewIfNeeded();

  const geometry = await loc.evaluate(
    (el, direction) => {
      const room = el.closest('[data-drop="canvas"]');

      if (!room) return null;

      const r = room.getBoundingClientRect();
      const t = el.getBoundingClientRect();

      const start = {
        x: t.left + t.width / 2,
        y: t.top + t.height / 2,
      };

      const candidates = [];

      function allowed(x, y) {
        if (
          x < 4 ||
          y < 4 ||
          x >= innerWidth - 4 ||
          y >= innerHeight - 4
        ) return false;

        const hit = document.elementFromPoint(x, y);

        return hit &&
          !hit.closest('[data-drop]') &&
          !hit.closest(
            'button,input,textarea,select,a,[role="dialog"]',
          );
      }

      for (const d of [6, 10, 16, 24, 32, 48, 64]) {
        for (const offset of [
          0, 20, -20, 50, -50, 90, -90,
        ]) {
          let x = start.x;
          let y = start.y;

          if (direction === 'LEFT') {
            x = r.left - d;
            y += offset;
          }

          if (direction === 'RIGHT') {
            x = r.right + d;
            y += offset;
          }

          if (direction === 'TOP') {
            y = r.top - d;
            x += offset;
          }

          if (direction === 'BOTTOM') {
            y = r.bottom + d;
            x += offset;
          }

          if (
            allowed(x, y) &&
            Math.hypot(
              x - start.x,
              y - start.y,
            ) > 10
          ) {
            candidates.push({ x, y });
          }
        }
      }

      const hit = document.elementFromPoint(
        start.x,
        start.y,
      );

      if (!hit || !el.contains(hit)) {
        return null;
      }

      return {
        start,
        end: candidates[0] || null,
        canvas: {
          left: r.left,
          right: r.right,
          top: r.top,
          bottom: r.bottom,
        },
      };

    },
    direction,
  );

  check(
    geometry?.end,
    `NO_SAFE_OUTSIDE_TARGET_${direction}`,
  );

  const before = report.browser_patch_attempts;
  const { start, end } = geometry;

  await state.page.mouse.move(start.x, start.y);
  await state.page.mouse.down();

  await state.page.mouse.move(
    end.x,
    end.y,
    { steps: 24 },
  );

  // Dragging can render the trash zone.
  // Recheck the actual target before releasing.

  const safe = await state.page.evaluate(
    ({ x, y }) => {
      const hit = document.elementFromPoint(x, y);

      return !!hit &&
        !hit.closest('[data-drop]') &&
        !hit.closest(
          'button,input,textarea,select,a,[role="dialog"]',
        );
    },
    end,
  );

  if (!safe) {
    await state.page.mouse.move(
      start.x,
      start.y,
      { steps: 12 },
    );

    await state.page.mouse.up();

    throw new Error('DROP_TARGET_CHANGED_DURING_DRAG');
  }

  await state.page.mouse.up();

  await sleep(700);

  await expect(
    state.page.getByRole('dialog'),
  ).toHaveCount(0);

  check(
    report.browser_patch_attempts === before &&
    report.unexpected_browser_writes === 0,
    'OUTSIDE_DROP_TRIGGERED_WRITE',
  );

  await assertBaseline();

  await verifyUI(
    state,
    position(original),
  );

  await assertAuditCount(0);

  const result = {
    direction,
    geometry,
    outside_drop_verified: true,
    browser_write_delta: 0,
    audit_delta: 0,
    original_position_preserved: true,
  };

  report.ui_boundary_results.push(result);

  await shot(
    state,
    `LB_${direction}_OUTSIDE`,
  );

  return result;
}

// ------------------------------------------------------------
// API: controlled negative requests.
// Never create, deactivate or merge a table.
// ------------------------------------------------------------

async function apiPatch(payload, operation) {
  check(
    report.operator_attested_approval &&
    report.api_patch_attempts < 8 &&
    Object.keys(payload).length === 3 &&
    Object.hasOwn(payload, 'area_id') &&
    Object.hasOwn(payload, 'pos_x') &&
    Object.hasOwn(payload, 'pos_y') &&
    [original.area_id, collisionArea.id]
      .includes(payload.area_id) &&
    Number.isInteger(payload.pos_x) &&
    Number.isInteger(payload.pos_y),
    'API_WRITE_GUARD_BLOCKED',
  );

  await version();

  const entry = {
    checkpoint: active,
    operation,
    table_id: TABLE,
    payload,
    status: null,
    outcome: 'ATTEMPTING',
  };

  report.api_patch_attempts++;
  report.api_probes.push(entry);

  save();

  let response;

  try {
    response = await fetch(
      `${BASE}/api/v1/tables/${TABLE}`,
      {
        method: 'PATCH',
        redirect: 'error',

        signal: AbortSignal.timeout(20000),

        headers: {
          Authorization: `Bearer ${auth.accessToken}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },

        body: JSON.stringify(payload),
      },
    );

  } catch {
    entry.outcome = 'TRANSPORT_OUTCOME_UNKNOWN';

    save();

    throw new Error('API_RECONCILIATION_REQUIRED');
  }

  entry.status = response.status;
  entry.outcome = 'HTTP_RESPONSE_RECEIVED';

  // Do not persist raw API bodies.

  await response.arrayBuffer();

  save();

  return entry;
}

async function restoreConfirmed(payload) {
  // Restore only after exact comparison with the
  // snapshot expected from our own accepted request.

  const current = await snapshot();

  check(
    hash(current) === hash(
      patchedSnapshot(payload),
    ),
    'RESTORE_OWNERSHIP_NOT_CONFIRMED',
  );

  await assertNoSession();

  const restored = await apiPatch(
    {
      area_id: original.area_id,
      pos_x: original.pos_x,
      pos_y: original.pos_y,
    },

    'RESTORE_CONFIRMED_MUTATION',
  );

  check(
    restored.status === 200,
    'RESTORE_HTTP_NOT_200',
  );

  await assertBaseline();

  restored.outcome = 'BASELINE_RESTORED';

  save();
}

async function probe(
  name,
  payload,
  allowedDenials,
  characterizeOverflow = false,
) {
  await assertBaseline();

  const before = await audit();

  check(
    before.count ===
      auditBase + expectedAuditDelta,
    'PROBE_AUDIT_BASELINE_CHANGED',
  );

  const entry = await apiPatch(
    payload,
    name,
  );

  if (allowedDenials.includes(entry.status)) {
    await assertBaseline();

    const after = await audit();

    check(
      after.count === before.count,
      'REJECTED_REQUEST_CREATED_AUDIT',
    );

    entry.outcome = 'EXPECTED_REJECTION';
    entry.snapshot_unchanged = true;
    entry.audit_delta = 0;

    save();

    return entry;
  }

  if (entry.status === 200) {
    // Check actual server data before attempting restore.

    const changed = await snapshot();

    check(
      hash(changed) === hash(
        patchedSnapshot(payload),
      ),
      'UNEXPECTED_SUCCESS_SNAPSHOT_MISMATCH',
    );

    entry.outcome = 'UNEXPECTED_ACCEPTANCE';
    entry.server_mutation_confirmed = true;

    finding(
      characterizeOverflow
        ? 'LAYOUT_API_OUTSIDE_AREA_ACCEPTED'
        : 'LAYOUT_API_INVALID_MUTATION_ACCEPTED',
      {
        operation: name,
        http_status: entry.status,
        payload,
        server_mutation_confirmed: true,
        policy_status: 'RFI_LDK_03_PENDING',
      },
    );

    if (characterizeOverflow) {
      const movedAudit = await audit();

      check(
        movedAudit.count === before.count + 1,
        'OUTSIDE_AREA_AUDIT_MISMATCH',
      );

      assertAuditTransition(
        movedAudit.last,
        position(original),
        {
          x: payload.pos_x,
          y: payload.pos_y,
        },
      );
    }

    await restoreConfirmed(payload);

    entry.restored = true;

    if (!characterizeOverflow) {
      save();

      throw new Error(
        'INVALID_MUTATION_ACCEPTED_AND_RESTORED',
      );
    }

    expectedAuditDelta += 2;

    const restoredAudit = await assertAuditCount(
      expectedAuditDelta,
    );

    assertAuditTransition(
      restoredAudit.last,
      {
        x: payload.pos_x,
        y: payload.pos_y,
      },
      position(original),
    );

    entry.outcome =
      'OUTSIDE_AREA_ACCEPTED_AND_RESTORED';

    entry.audit_delta = 2;

    save();

    return entry;
  }

  // Unknown or unexpected status:
  // Stop and reconcile; do not blindly retry.

  entry.outcome = 'UNEXPECTED_HTTP_STATUS';

  save();

  throw new Error(
    `UNEXPECTED_API_HTTP_${entry.status}`,
  );
}

// ------------------------------------------------------------
// Main
// ------------------------------------------------------------

try {
  gate(1);

  report.build_before = await version();

  const previous = JSON.parse(
    readFileSync(
      resolve(DIR, previousFile),
      'utf8',
    ),
  );

  check(
    previous.accepted === true &&
    previous.build_after === SHA &&
    previous.snapshots_unchanged === true,
    'PREVIOUS_EVIDENCE_NOT_ACCEPTED',
  );

  await login();

  baseline = await snapshot();

  check(
    cleanTables(baseline),
    'QA3_NOT_CLEAN',
  );

  original = selected(baseline);

  check(
    original.code === CODE &&
    original.shape === 'RECT' &&
    original.seats === 2 &&
    original.pos_x === 0 &&
    original.pos_y === 0 &&
    original.area_id ===
      '14acb482-b015-4306-a1b5-b064c636a7e4',
    'FIXTURE_BASELINE_CHANGED',
  );

  area = baseline.areas.find(
    a => a.id === original.area_id,
  );

  check(
    area &&
    Number.isInteger(area.cols) &&
    Number.isInteger(area.rows) &&
    area.cols >= 4 &&
    area.rows >= 4 &&
    area.cols < 1000 &&
    area.rows < 1000 &&
    baseline.tables.filter(
      t => t.area_id === original.area_id,
    ).length === 1,
    'ISOLATED_AREA_REQUIRED',
  );

  collisionTable = baseline.tables.find(
    t => t.id ===
      '57badca1-710d-4fd0-9abe-8dfe8a8e490b',
  );

  check(
    collisionTable &&
    collisionTable.code === 'Q3-1' &&
    collisionTable.status === 'AVAILABLE' &&
    collisionTable.current_session_id === null &&
    collisionTable.shape === 'RECT' &&
    Number.isInteger(collisionTable.pos_x) &&
    Number.isInteger(collisionTable.pos_y) &&
    footprint(collisionTable).w >= 2 &&
    collisionTable.area_id !== original.area_id,
    'COLLISION_FIXTURE_NOT_READY',
  );

  collisionArea = baseline.areas.find(
    a => a.id === collisionTable.area_id,
  );

  check(
    collisionArea,
    'COLLISION_AREA_NOT_FOUND',
  );

  await assertNoSession();

  auditBase = (await audit()).count;

  report.fixture = {
    table_id: TABLE,
    table_code: CODE,
    area_id: area.id,
    area_name: area.name,
    original: position(original),
    cols: area.cols,
    rows: area.rows,
    footprint: footprint(original),

    collision_reference: {
      table_id: collisionTable.id,
      table_code: collisionTable.code,
      area_id: collisionArea.id,
      position: position(collisionTable),
      footprint: footprint(collisionTable),
    },
  };

  pass({
    all_qa3_tables_available: true,
    isolated_area: true,
    baseline_hash: hash(baseline),
    audit_count: auditBase,
  });

  browser = await chromium.launch({
    headless: true,
  });

  const first = await createPage();

  await openLayout(first);

  await verifyUI(first, position(original));

  await shot(first, 'LB_BASELINE');

  // UI outside-drop scenarios.
  // The browser write gate is never armed.

  const directions = [
    'LEFT',
    'RIGHT',
    'TOP',
    'BOTTOM',
  ];

  for (let i = 0; i < directions.length; i++) {
    gate(i + 2);

    const result = await outsideDrop(
      first,
      directions[i],
    );

    pass(result);
  }

  // Approval gate is independent of completed UI checks.

  active = 'APPROVAL';

  console.log('\n===== BOUNDARY COLLISION WRITE PLAN =====');

  console.log('Fixture:', CODE);

  console.log(
    'Room dimensions:',
    `${area.cols}x${area.rows}`,
  );

  console.log('UI outside drops: 4/4');
  console.log('Browser writes allowed: 0');
  console.log('API negative probes: 6');
  console.log('Maximum API PATCH attempts: 8');
  console.log('Physical merge: NOT ALLOWED');
  console.log('Only Q3-3 may be updated');
  console.log('Confirmed accepted overflow will be restored');

  if (await approve()) {

    // LB-006: negative X and Y.

    gate(6);

    const negativeX = await probe(
      'NEGATIVE_X',
      {
        area_id: original.area_id,
        pos_x: -1,
        pos_y: original.pos_y,
      },
      [422],
    );

    const negativeY = await probe(
      'NEGATIVE_Y',
      {
        area_id: original.area_id,
        pos_x: original.pos_x,
        pos_y: -1,
      },
      [422],
    );

    pass({
      negative_x_http: negativeX.status,
      negative_y_http: negativeY.status,
      snapshots_unchanged: true,
    });

    // LB-007: positive coordinates beyond room.
    // HTTP 200 is a finding, not a functional PASS.

    gate(7);

    const overflowX = await probe(
      'OUTSIDE_AREA_X',
      {
        area_id: original.area_id,
        pos_x: area.cols,
        pos_y: original.pos_y,
      },
      [400, 409, 422],
      true,
    );

    const overflowY = await probe(
      'OUTSIDE_AREA_Y',
      {
        area_id: original.area_id,
        pos_x: original.pos_x,
        pos_y: area.rows,
      },
      [400, 409, 422],
      true,
    );

    report.observations[active] = {
      outside_x_http: overflowX.status,
      outside_y_http: overflowY.status,
      outside_x_outcome: overflowX.outcome,
      outside_y_outcome: overflowY.outcome,
      snapshots_restored: true,
    };

    if (
      overflowX.status === 200 ||
      overflowY.status === 200
    ) {
      report.checks[active] = 'FINDING';

      console.log(
        `${active}: FINDING - API accepted outside-area coordinates`,
      );

      save();

    } else {
      pass(
        report.observations[active],
      );
    }

    // LB-008: overlapping another owned QA table.
    // No physical merge request is sent.

    gate(8);

    const exact = await probe(
      'COLLISION_EXACT',
      {
        area_id: collisionArea.id,
        pos_x: collisionTable.pos_x,
        pos_y: collisionTable.pos_y,
      },
      [409],
    );

    const partial = await probe(
      'COLLISION_ONE_COLUMN',
      {
        area_id: collisionArea.id,

        pos_x: collisionTable.pos_x +
          footprint(collisionTable).w - 1,

        pos_y: collisionTable.pos_y,
      },
      [409],
    );

    pass({
      exact_overlap_http: exact.status,
      partial_overlap_http: partial.status,
      both_rejected: true,
      physical_merge_tested: false,
      snapshots_unchanged: true,
    });

    // LB-009: coverage and finding classification.

    gate(9);

    report.boundary_api_rejected_all =
      overflowX.status !== 200 &&
      overflowY.status !== 200;

    report.collision_api_rejected_all =
      exact.status === 409 &&
      partial.status === 409;

    await assertBaseline();

    pass({
      technical_characterization_completed: true,
      outside_area_rejected_all:
        report.boundary_api_rejected_all,

      collision_rejected_all:
        report.collision_api_rejected_all,

      findings: report.findings.length,
      rfi_03_independently_verified: false,
      touching_edge_tested: false,
      ui_merge_policy_tested: false,
    });

    // LB-010: independent UI and final cleanup.

    gate(10);

    const final = await createPage();

    await openLayout(final);

    await verifyUI(
      final,
      position(original),
    );

    await shot(
      final,
      'LB_FINAL_INDEPENDENT',
    );

    await assertBaseline();
    await assertAuditCount(expectedAuditDelta);

    report.audit_verified = true;
    report.layout_restored = true;
    report.snapshots_unchanged = true;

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
            .subarray(0, 8)
            .toString('hex') ===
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
      report.audit_verified &&
      report.build_stable &&
      report.screenshot_manifest_verified &&
      report.ui_boundary_results.length === 4 &&
      report.browser_patch_attempts === 0 &&
      report.unexpected_browser_writes === 0 &&
      report.api_patch_attempts ===
        6 + expectedAuditDelta / 2,
      'FINAL_GATE_FAILED',
    );

    pass({
      final_snapshot_restored: true,
      independent_context_verified: true,
      audit_delta: expectedAuditDelta,
      screenshots: 6,
      browser_cleanup: true,
    });

    report.status = report.findings.length
      ? 'LAYOUT_BOUNDARY_COMPLETED_WITH_FINDINGS'
      : 'LAYOUT_BOUNDARY_COLLISION_COMPLETED';

  } else {
    report.status = 'PREFLIGHT_ONLY';
  }

} catch (e) {

  if (Object.hasOwn(report.checks, active)) {
    report.checks[active] = 'FAIL';
  }

  report.status = report.api_patch_attempts > 0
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

  // Read-only final reconciliation.
  // Never retry an unknown write outcome.

  if (auth && baseline && original) {
    try {
      const current = await snapshot();
      const row = selected(current);

      report.layout_restored =
        hash(current) === hash(baseline);

      report.snapshots_unchanged =
        report.layout_restored;

      report.reconciliation = {
        original: position(original),
        current: position(row),

        original_area_id: original.area_id,
        current_area_id: row.area_id,

        original_seats: original.seats,
        current_seats: row.seats,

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

  const checks = Object.values(report.checks);

  report.passed = checks.filter(
    s => s === 'PASS',
  ).length;

  report.failed = checks.filter(
    s => s === 'FAIL',
  ).length;

  report.blocked = checks.filter(
    s => s === 'BLOCKED',
  ).length;

  report.finding_checkpoints = checks.filter(
    s => s === 'FINDING',
  ).length;

  report.audit_delta = expectedAuditDelta;

  report.accepted =
    [
      'LAYOUT_BOUNDARY_COLLISION_COMPLETED',
      'LAYOUT_BOUNDARY_COMPLETED_WITH_FINDINGS',
    ].includes(report.status) &&
    report.passed + report.finding_checkpoints === 10 &&
    report.failed === 0 &&
    report.blocked === 0 &&
    report.errors.length === 0 &&
    report.build_stable &&
    report.layout_restored &&
    report.snapshots_unchanged &&
    report.audit_verified &&
    report.browser_cleanup &&
    report.screenshot_manifest_verified &&
    report.operator_attested_approval &&
    report.browser_patch_attempts === 0 &&
    report.unexpected_browser_writes === 0;

  report.coverage = report.accepted
    ? 'STAGING_LAYOUT_BOUNDARY_COLLISION_CHARACTERIZATION'
    : 'NOT_FULLY_ACCEPTED';

  report.full_case_passed = false;

  auth = null;

  save();

  console.log('\n===== LDK-07C4B LAYOUT BOUNDARY COLLISION RESULT =====');

  console.log('Status:', report.status);
  console.log('QA SHA:', QA_SHA);
  console.log('Build before:', report.build_before);
  console.log('Build after:', report.build_after);
  console.log('Build stable:', report.build_stable);

  for (const [id, result] of Object.entries(
    report.checks,
  )) {
    console.log(`${id}: ${result}`);
  }

  console.log('Passed:', report.passed);
  console.log('Failed:', report.failed);
  console.log('Blocked:', report.blocked);

  console.log(
    'Finding checkpoints:',
    report.finding_checkpoints,
  );

  console.log(
    'Fixture:',
    JSON.stringify(report.fixture || null),
  );

  console.log(
    'UI outside drops:',
    report.ui_boundary_results.length,
  );

  console.log(
    'Browser PATCH attempts:',
    report.browser_patch_attempts,
  );

  console.log(
    'Unexpected browser writes:',
    report.unexpected_browser_writes,
  );

  console.log(
    'API PATCH attempts:',
    report.api_patch_attempts,
  );

  console.log(
    'API probes:',
    JSON.stringify(report.api_probes, null, 2),
  );

  console.log(
    'Findings:',
    JSON.stringify(report.findings, null, 2),
  );

  console.log(
    'Audit delta:',
    report.audit_delta,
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

  console.log('Physical merge tested: false');
  console.log('Full-case candidates: []');
  console.log('Full-case passed: false');
  console.log('Coverage:', report.coverage);
  console.log('Evidence:', output);
  console.log('Accepted:', report.accepted);

  if (report.errors.length) {
    console.log(
      JSON.stringify(report.errors, null, 2),
    );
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