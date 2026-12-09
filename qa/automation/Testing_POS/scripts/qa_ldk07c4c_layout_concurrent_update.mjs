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
  'ccb26c96a124e39a105ec5a41f09f74c624eb47a';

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
  `LDK07C4C_LAYOUT_CONCURRENT_UPDATE_${stamp}.json`,
);

const report = {
  suite: 'LDK-07C.4C Concurrent Update',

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
  report.checks[`CU-${String(i).padStart(3, '0')}`] =
    'BLOCKED';
}

let auth;
let browser;
let baseline;
let original;
let area;
let target;
let active = 'CU-001';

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
  active = `CU-${String(n).padStart(3, '0')}`;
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
  const name = `LDK07C4C_${stamp}_${suffix}.png`;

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
      'Type APPLY_LDK07C4C for approved QA3 layout changes, or Enter for preflight only: ',
    );

    if (answer !== 'APPLY_LDK07C4C') return false;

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
report.scenarios = {};

report.full_case_candidates = [];
report.full_case_passed = false;

report.independent_identities = false;
report.ui_stale_save_tested = false;
report.service_worker_enabled = false;

let initialAudit;
let expectedAudit;
let clientA;
let clientB;

const previousFile =
  'LDK07C4B_LAYOUT_BOUNDARY_COLLISION_2026-12-09T14-51-51-305Z.json';

function markFinding(details) {
  report.checks[active] = 'FINDING';

  report.observations[active] = details;

  report.findings.push({
    checkpoint: active,
    ...details,
  });

  console.log(`${active}: FINDING`);

  save();
}

async function assertState(pos) {
  assertExpectedSnapshot(await snapshot(), pos);

  await assertNoSession();
}

async function assertAuditBaseline() {
  check(
    (await audit()).count === expectedAudit,
    'AUDIT_BASELINE_CHANGED',
  );
}

async function readClient(state) {
  const response = await state.context.request.get(
    `${BASE}/api/v1/tables`,
    {
      headers: {
        Authorization: `Bearer ${auth.accessToken}`,
      },

      maxRedirects: 0,
      timeout: 20000,
    },
  );

  try {
    check(
      response.status() === 200,
      'CLIENT_READ_FAILED',
    );

    const rows = sorted(await response.json());

    check(
      hash(rows) === hash(baseline.tables),
      'CLIENT_BASELINE_MISMATCH',
    );

    return position(
      rows.find(t => t.id === TABLE),
    );

  } finally {
    await response.dispose();
  }
}

function validPosition(pos) {
  const size = footprint(original);

  if (
    !Number.isInteger(pos.x) ||
    !Number.isInteger(pos.y) ||
    pos.x < 0 ||
    pos.y < 0 ||
    pos.x + size.w > area.cols ||
    pos.y + size.h > area.rows
  ) {
    return false;
  }

  const rect = {
    ...pos,
    ...size,
  };

  return !(area.decor || []).some(
    d => intersects(rect, d),
  );
}

function choosePositions() {
  const from = position(original);
  const size = footprint(original);

  for (
    let x1 = 3;
    x1 <= area.cols - size.w;
    x1++
  ) {
    for (
      let x2 = x1 + 2;
      x2 <= area.cols - size.w;
      x2++
    ) {
      for (
        let y = 3;
        y <= area.rows - size.h;
        y++
      ) {
        const candidates = [
          { x: x1, y: from.y },
          { x: x2, y: from.y },
          { x: from.x, y },
          { x: x1, y },
        ];

        if (candidates.every(validPosition)) {
          return { x1, x2, y };
        }
      }
    }
  }

  throw new Error('NO_SAFE_CONCURRENT_TARGETS');
}

function applyPayload(pos, payload) {
  return {
    x: payload.pos_x ?? pos.x,
    y: payload.pos_y ?? pos.y,
  };
}

// ============================================================
// Controlled API PATCH transport
// ============================================================

async function patch(state, payload, operation) {
  check(
    report.operator_attested_approval &&
    report.api_patch_attempts < 9 &&
    [clientA, clientB].includes(state) &&
    Object.keys(payload).length >= 1 &&
    Object.keys(payload).length <= 2 &&
    Object.keys(payload).every(
      key =>
        ['pos_x', 'pos_y'].includes(key) &&
        Number.isInteger(payload[key]),
    ),
    'API_WRITE_GUARD_BLOCKED',
  );

  const entry = {
    checkpoint: active,
    operation,
    client: state === clientA ? 'A' : 'B',
    table_id: TABLE,
    payload,
    status: null,
    outcome: 'ATTEMPTING',
    started_at: new Date().toISOString(),
  };

  report.api_patch_attempts++;

  report.api_probes.push(entry);

  save();

  let response;

  try {
    response = await state.context.request.patch(
      `${BASE}/api/v1/tables/${TABLE}`,
      {
        headers: {
          Authorization: `Bearer ${auth.accessToken}`,
          'Content-Type': 'application/json',
        },

        data: payload,

        maxRetries: 0,
        maxRedirects: 0,
        timeout: 20000,
      },
    );

    entry.status = response.status();

    entry.outcome = 'HTTP_RESPONSE_RECEIVED';

    entry.completed_at =
      new Date().toISOString();

    check(
      [200, 409, 412].includes(entry.status),
      'UNEXPECTED_PATCH_STATUS',
    );

    return entry;

  } catch {
    entry.outcome = 'RECONCILIATION_REQUIRED';

    throw new Error(
      'PATCH_RECONCILIATION_REQUIRED',
    );

  } finally {
    if (response) {
      await response.dispose();
    }

    save();
  }
}

// ============================================================
// Snapshot and audit reconciliation
// ============================================================

async function reconcile(
  from,
  results,
  concurrent = false,
) {
  const successful = results.filter(
    r => r.status === 200,
  );

  const count = successful.length;

  const params = new URLSearchParams({
    entity_id: TABLE,
    action: 'TABLE_UPDATED',
    sort: 'desc',
    limit: '10',
  });

  const history = await get(
    `/api/v1/audit-logs?${params}`,
  );

  check(
    history.total !== null &&
    Number(history.total) ===
      expectedAudit + count,
    'UNEXPECTED_AUDIT_DELTA',
  );

  check(
    Array.isArray(history.body) &&
    history.body.length >= count,
    'AUDIT_HISTORY_MISSING',
  );

  const logs = history.body.slice(0, count);

  const orders = [successful];

  if (concurrent && count === 2) {
    orders.push([...successful].reverse());
  }

  const logOrders = [
    [...logs].reverse(),
    logs,
  ];

  const current = await snapshot();

  await assertNoSession();

  let verified = null;

  for (const order of orders) {
    for (const auditOrder of logOrders) {
      let pos = { ...from };

      try {
        for (let i = 0; i < order.length; i++) {
          const next = applyPayload(
            pos,
            order[i].payload,
          );

          check(
            validPosition(next),
            'UNSAFE_POSITION',
          );

          assertAuditTransition(
            auditOrder[i],
            pos,
            next,
          );

          const keys = ['x', 'y']
            .filter(k => pos[k] !== next[k])
            .map(k => `pos_${k}`)
            .sort();

          check(
            hash(
              Object.keys(
                auditOrder[i].payload,
              ).sort(),
            ) === hash(keys),
            'UNEXPECTED_AUDIT_FIELDS',
          );

          pos = next;
        }

        assertExpectedSnapshot(current, pos);

        verified = {
          position: pos,

          order: order.map(r => r.client),

          audit_delta: count,
        };

        break;

      } catch {
        // Try another valid serialization order.
      }
    }

    if (verified) break;
  }

  check(
    verified,
    'AUDIT_OR_SNAPSHOT_RECONCILIATION_FAILED',
  );

  expectedAudit += count;

  for (const entry of results) {
    entry.outcome =
      entry.status === 200
        ? 'MUTATION_RECONCILED'
        : 'REJECTION_RECONCILED';
  }

  save();

  return verified;
}

async function restore(pos) {
  const from = position(original);

  await version();

  await assertState(pos);

  await assertAuditBaseline();

  if (hash(pos) === hash(from)) {
    return;
  }

  const result = await patch(
    clientA,
    {
      pos_x: from.x,
      pos_y: from.y,
    },

    'RESTORE_CONFIRMED_POSITION',
  );

  check(
    result.status === 200,
    'RESTORE_NOT_CONFIRMED',
  );

  await reconcile(pos, [result]);

  await assertState(from);

  result.outcome = 'BASELINE_RESTORED';

  save();
}

async function reloadBoth(pos, suffix = null) {
  await Promise.all([
    openLayout(clientA, true),
    openLayout(clientB, true),
  ]);

  await Promise.all([
    verifyUI(clientA, pos),
    verifyUI(clientB, pos),
  ]);

  if (suffix) {
    await shot(clientA, `${suffix}_A`);

    await shot(clientB, `${suffix}_B`);
  }
}

async function parallelPatch(a, b, name) {
  await version();

  const from = position(original);

  await assertState(from);

  const positions = [
    applyPayload(from, a),
    applyPayload(from, b),

    applyPayload(
      applyPayload(from, a),
      b,
    ),

    applyPayload(
      applyPayload(from, b),
      a,
    ),
  ];

  check(
    positions.every(validPosition),
    'INVALID_PARALLEL_TARGET',
  );

  await assertAuditBaseline();

  const results = await Promise.allSettled([
    patch(clientA, a, `${name}_A`),

    patch(clientB, b, `${name}_B`),
  ]);

  check(
    results.every(
      r => r.status === 'fulfilled',
    ),
    'PARALLEL_OUTCOME_UNKNOWN',
  );

  return results.map(r => r.value);
}

// ============================================================
// Main execution
// ============================================================

try {

  // CU-001: Preflight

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
    previous.layout_restored === true &&
    previous.snapshots_unchanged === true &&
    previous.audit_verified === true,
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
    'FIXTURE_CHANGED',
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

  const from = position(original);

  const targets = choosePositions();

  check(
    validPosition(from),
    'BASELINE_POSITION_INVALID',
  );

  await assertNoSession();

  initialAudit = (await audit()).count;

  expectedAudit = initialAudit;

  report.fixture = {
    table_id: TABLE,
    code: CODE,
    area_id: original.area_id,
    original: from,
    targets,
    cols: area.cols,
    rows: area.rows,
    footprint: footprint(original),
  };

  pass({
    baseline_hash: hash(baseline),
    audit_count: initialAudit,
    safe_targets: targets,
  });

  // CU-002: Independent browser contexts

  gate(2);

  browser = await chromium.launch({
    headless: true,
  });

  clientA = await createPage();

  clientB = await createPage();

  check(
    clientA.context !== clientB.context,
    'CONTEXT_ISOLATION_FAILED',
  );

  await Promise.all([
    openLayout(clientA),
    openLayout(clientB),
  ]);

  pass({
    independent_browser_contexts: true,
    independent_identities: false,
  });

  // CU-003: Shared baseline

  gate(3);

  const reads = await Promise.all([
    readClient(clientA),

    readClient(clientB),

    verifyUI(clientA, from),

    verifyUI(clientB, from),
  ]);

  check(
    hash(reads[0]) === hash(from) &&
    hash(reads[1]) === hash(from),
    'BASELINE_READ_MISMATCH',
  );

  await shot(clientA, 'CU_BASELINE_A');

  await shot(clientB, 'CU_BASELINE_B');

  pass({
    both_clients_read_baseline: true,
    position: from,
  });

  // Separate approval gate

  active = 'APPROVAL';

  console.log(
    '\n===== CONCURRENT UPDATE WRITE PLAN =====',
  );

  console.log('Fixture:', CODE);

  console.log(
    'Safe targets:',
    JSON.stringify(targets),
  );

  console.log('API PATCH maximum: 9');
  console.log('Browser UI writes: BLOCKED');
  console.log('Same authenticated QA3 account');
  console.log('Exclusive fixture access required');
  console.log('Physical merge: NOT ALLOWED');
  console.log('Order/session/payment creation: NOT ALLOWED');

  if (await approve()) {

    // CU-004: Client A updates first

    gate(4);

    await version();

    await assertState(from);

    await assertAuditBaseline();

    const a = await patch(
      clientA,
      {
        pos_x: targets.x1,
      },

      'STALE_FIRST_A',
    );

    check(
      a.status === 200,
      'FIRST_UPDATE_FAILED',
    );

    const aState = await reconcile(
      from,
      [a],
    );

    pass({
      http_status: a.status,
      position: aState.position,
    });

    // CU-005: Client B submits stale intent

    gate(5);

    await version();

    await assertState(aState.position);

    await assertAuditBaseline();

    const b = await patch(
      clientB,
      {
        pos_x: targets.x2,
      },

      'STALE_SECOND_B',
    );

    const stale = await reconcile(
      aState.position,
      [b],
    );

    report.scenarios.stale = {
      first_http: a.status,
      second_http: b.status,

      final_position: stale.position,

      classification:
        b.status === 200
          ? 'STALE_INTENT_ACCEPTED_LAST_WRITE_WINS'
          : 'SECOND_UPDATE_REJECTED',

      policy_confirmed: false,
    };

    await restore(stale.position);

    if (b.status === 200) {
      markFinding(report.scenarios.stale);

    } else {
      pass(report.scenarios.stale);
    }

    // CU-006: Concurrent same-field PATCH

    gate(6);

    const same = await parallelPatch(
      { pos_x: targets.x1 },

      { pos_x: targets.x2 },

      'SAME_FIELD',
    );

    const sameState = await reconcile(
      from,
      same,
      true,
    );

    report.scenarios.same_field = {
      statuses: same.map(r => r.status),

      final_position: sameState.position,

      audit_order: sameState.order,

      classification:
        same.every(r => r.status === 200)
          ? 'SERIALIZED_LAST_WRITE_WINS'
          : 'ONE_OR_MORE_UPDATES_REJECTED',

      policy_confirmed: false,
    };

    await restore(sameState.position);

    if (same.every(r => r.status === 200)) {
      markFinding(
        report.scenarios.same_field,
      );

    } else if (
      same.some(r => r.status === 200)
    ) {
      pass(report.scenarios.same_field);

    } else {
      markFinding(
        report.scenarios.same_field,
      );
    }

    // CU-007: Concurrent different-field PATCH

    gate(7);

    const different = await parallelPatch(
      { pos_x: targets.x1 },

      { pos_y: targets.y },

      'DIFFERENT_FIELDS',
    );

    const differentState = await reconcile(
      from,
      different,
      true,
    );

    const bothAccepted = different.every(
      r => r.status === 200,
    );

    if (bothAccepted) {
      check(
        differentState.position.x === targets.x1 &&
        differentState.position.y === targets.y,
        'DIFFERENT_FIELD_LOST_UPDATE',
      );
    }

    report.scenarios.different_fields = {
      statuses: different.map(r => r.status),

      final_position:
        differentState.position,

      both_updates_preserved:
        bothAccepted,

      audit_order: differentState.order,
    };

    // Capture the reconciled final state before restore.
    // Restore is attempted even if UI verification fails.

    try {
      await reloadBoth(
        differentState.position,
        'CU_DIFFERENT_FIELDS',
      );

    } finally {
      await restore(differentState.position);
    }

    if (bothAccepted) {
      pass(
        report.scenarios.different_fields,
      );

    } else {
      markFinding(
        report.scenarios.different_fields,
      );
    }

    // CU-008: Audit reconciliation

    gate(8);

    await assertState(from);

    await assertAuditBaseline();

    check(
      report.api_probes.every(
        r => [
          'MUTATION_RECONCILED',
          'REJECTION_RECONCILED',
          'BASELINE_RESTORED',
        ].includes(r.outcome),
      ),
      'UNRECONCILED_REQUEST',
    );

    report.audit_verified = true;

    pass({
      all_api_outcomes_reconciled: true,

      audit_delta:
        expectedAudit - initialAudit,
    });

    // CU-009: Independent UI reload

    gate(9);

    await reloadBoth(
      from,
      'CU_FINAL',
    );

    await assertState(from);

    pass({
      both_contexts_reloaded: true,

      both_positions_restored: true,
    });

    // CU-010: Final gates and cleanup

    gate(10);

    report.build_after = await version();

    report.build_stable =
      report.build_before === SHA &&
      report.build_after === SHA;

    report.screenshot_manifest_verified =
      report.screenshots.length === 6 &&
      new Set(report.screenshots).size === 6 &&
      report.screenshots.every(
        name =>
          readFileSync(resolve(DIR, name))
            .subarray(0, 8)
            .toString('hex') ===
              '89504e470d0a1a0a',
      );

    check(
      report.build_stable &&
      report.screenshot_manifest_verified &&
      report.browser_patch_attempts === 0 &&
      report.unexpected_browser_writes === 0 &&
      report.api_patch_attempts <= 9,
      'FINAL_GATE_FAILED',
    );

    await browser.close();

    browser = null;

    report.browser_cleanup = true;

    pass({
      screenshots: 6,
      browser_cleanup: true,
    });

    report.status =
      report.findings.length
        ? 'CONCURRENT_UPDATE_COMPLETED_WITH_FINDINGS'
        : 'CONCURRENT_UPDATE_COMPLETED';

  } else {

    report.status = 'PREFLIGHT_ONLY';
  }

} catch (error) {

  if (Object.hasOwn(report.checks, active)) {
    report.checks[active] = 'FAIL';
  }

  report.status =
    report.api_patch_attempts > 0
      ? 'STOPPED_RECONCILIATION_REQUIRED'
      : 'STOPPED_BEFORE_WRITE';

  const reason = String(error.message || '');

  report.errors.push({
    checkpoint: active,

    reason:
      /^[A-Z0-9_]+$/.test(reason)
        ? reason
        : 'EXECUTION_OR_ASSERTION_FAILED',
  });

} finally {

  // Browser cleanup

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
  // Never retry an uncertain write.

  if (auth && baseline && original) {
    try {
      const current = await snapshot();

      report.layout_restored =
        hash(current) === hash(baseline);

      report.snapshots_unchanged =
        report.layout_restored;

      report.final_position =
        position(selected(current));

      await assertNoSession();

      if (Number.isInteger(expectedAudit)) {
        report.final_audit_count =
          (await audit()).count;

        check(
          report.final_audit_count === expectedAudit,
          'FINAL_AUDIT_COUNT_MISMATCH',
        );
      }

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

  report.passed =
    checks.filter(s => s === 'PASS').length;

  report.failed =
    checks.filter(s => s === 'FAIL').length;

  report.blocked =
    checks.filter(s => s === 'BLOCKED').length;

  report.finding_checkpoints =
    checks.filter(s => s === 'FINDING').length;

  report.audit_delta =
    Number.isInteger(expectedAudit) &&
    Number.isInteger(initialAudit)
      ? expectedAudit - initialAudit
      : null;

  report.accepted =
    [
      'CONCURRENT_UPDATE_COMPLETED',
      'CONCURRENT_UPDATE_COMPLETED_WITH_FINDINGS',
    ].includes(report.status) &&

    report.passed +
      report.finding_checkpoints === 10 &&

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

  report.coverage =
    report.accepted
      ? 'STAGING_CONCURRENT_API_UPDATE_CHARACTERIZATION'
      : 'NOT_FULLY_ACCEPTED';

  auth = null;

  save();

  console.log(
    '\n===== LDK-07C4C CONCURRENT UPDATE RESULT =====',
  );

  console.log('Status:', report.status);
  console.log('QA SHA:', QA_SHA);
  console.log('Build before:', report.build_before);
  console.log('Build after:', report.build_after);
  console.log('Build stable:', report.build_stable);

  for (
    const [id, result] of
    Object.entries(report.checks)
  ) {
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
    'API PATCH attempts:',
    report.api_patch_attempts,
  );

  console.log(
    'Scenarios:',
    JSON.stringify(report.scenarios, null, 2),
  );

  console.log(
    'API probes:',
    JSON.stringify(report.api_probes, null, 2),
  );

  console.log(
    'Findings:',
    JSON.stringify(report.findings, null, 2),
  );

  console.log('Audit delta:', report.audit_delta);

  console.log(
    'Audit verified:',
    report.audit_verified,
  );

  console.log(
    'Layout restored:',
    report.layout_restored,
  );

  console.log(
    'Snapshots unchanged:',
    report.snapshots_unchanged,
  );

  console.log(
    'Final position:',
    JSON.stringify(report.final_position || null),
  );

  console.log(
    'Browser cleanup:',
    report.browser_cleanup,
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
    'Screenshots:',
    report.screenshots.length,
  );

  console.log(
    'Screenshot manifest:',
    report.screenshot_manifest_verified,
  );

  console.log('Full-case passed: false');
  console.log('Coverage:', report.coverage);

  console.log(
    'Errors:',
    JSON.stringify(report.errors),
  );

  console.log('Evidence:', output);
  console.log('Accepted:', report.accepted);

  process.exitCode =
    report.accepted ||
    (
      report.status === 'PREFLIGHT_ONLY' &&
      report.errors.length === 0 &&
      report.build_stable &&
      report.layout_restored
    )
      ? 0
      : 1;
}
