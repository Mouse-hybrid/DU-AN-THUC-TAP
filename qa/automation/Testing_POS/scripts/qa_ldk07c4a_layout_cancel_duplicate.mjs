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
  '14e092a6d2371027522b27e5581bbbc0b653664c';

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
  `LDK07C4A_LAYOUT_CANCEL_DUPLICATE_${stamp}.json`,
);

const report = {
  suite: 'LDK-07C.4A Cancel and Duplicate Save',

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
  report.checks[`LE-${String(i).padStart(3, '0')}`] =
    'BLOCKED';
}

let auth;
let browser;
let baseline;
let original;
let area;
let target;
let active = 'LE-001';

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
  active = `LE-${String(n).padStart(3, '0')}`;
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
      report.browser_patch_attempts < 2 &&
      Object.keys(body).length === 1 &&
      Object.hasOwn(body, 'seats') &&
      body.seats === arm.seats &&
      [2, 4].includes(body.seats);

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

      if (
        entry.checkpoint === 'LE-004' &&
        entry.status === 200
      ) {
        entry.response_delay_ms = 2000;

        save();

        await sleep(2000);
      }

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
  const name = `LDK07C4A_${stamp}_${suffix}.png`;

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

async function verifySeatsSnapshot(seats) {
  const actual = await snapshot();

  check(
    cleanTables(actual),
    'TABLE_STATUS_OR_SESSION_CHANGED',
  );

  const expected = structuredClone(baseline);

  selected(expected).seats = seats;

  check(
    hash(actual) === hash(expected),
    'UNEXPECTED_SEAT_SNAPSHOT_CHANGE',
  );

  await assertNoSession();
}

async function verifySeatsUI(state, seats) {
  await expect(table(state)).toHaveCount(1);

  await expect(
    table(state),
  ).toHaveAttribute(
    'aria-label',
    new RegExp(` ${CODE}, ${seats} ch`),
  );

  await verifyUI(
    state,
    position(original),
  );
}

async function editDialog(state, expectedSeats) {
  await verifySeatsUI(state, expectedSeats);

  await table(state).dblclick({
    delay: 40,
  });

  const dialog = state.page.getByRole('dialog');

  await expect(dialog).toBeVisible();

  await expect(
    dialog.locator('#nova-layout-code'),
  ).toHaveValue(CODE);

  await expect(
    seatRadio(dialog, expectedSeats),
  ).toHaveAttribute(
    'aria-checked',
    'true',
  );

  return dialog;
}

function seatRadio(dialog, seats) {
  return dialog.getByRole('radio', {
    name: `${seats} ng\u01b0\u1eddi`,
    exact: true,
  });
}

async function setDraftSeats(dialog, seats) {
  const radio = seatRadio(dialog, seats);

  await radio.click();

  await expect(radio).toHaveAttribute(
    'aria-checked',
    'true',
  );
}

async function assertSeatAudit(
  baseCount,
  delta,
  from,
  to,
) {
  const result = await audit();

  check(
    result.count === baseCount + delta,
    'SEAT_AUDIT_COUNT_MISMATCH',
  );

  const entry = result.last;

  check(
    entry?.action === 'TABLE_UPDATED' &&
    entry.entity_id === TABLE &&
    entry.staff_username === 'qa3_admin' &&
    entry.payload?.seats?.before === from &&
    entry.payload?.seats?.after === to &&
    Object.keys(entry.payload).length === 1,
    'SEAT_AUDIT_PAYLOAD_MISMATCH',
  );

  return result;
}

async function testCancel(state, method, baseAudit) {
  await verifySeatsSnapshot(2);

  const countBefore = report.writes.length;
  const dialog = await editDialog(state, 2);

  // Two actual changes in the draft.
  // Neither must reach staging.

  await dialog.locator(
    '#nova-layout-code',
  ).fill('Q3-3-QA-DRAFT');

  await setDraftSeats(dialog, 4);

  await shot(
    state,
    `LE_${method}_DRAFT`,
  );

  if (method === 'CANCEL_BUTTON') {
    await dialog.getByRole('button', {
      name: 'H\u1ee7y thao t\u00e1c',
      exact: true,
    }).click();

  } else {
    await state.page.keyboard.press('Escape');
  }

  await expect(dialog).toHaveCount(0);

  await sleep(700);

  check(
    report.writes.length === countBefore &&
    report.unexpected_browser_writes === 0,
    'CANCEL_TRIGGERED_WRITE',
  );

  await verifySeatsSnapshot(2);

  check(
    (await audit()).count === baseAudit,
    'CANCEL_CREATED_AUDIT',
  );

  await openLayout(state, true);

  await verifySeatsUI(state, 2);

  // Reopen the dialog to ensure draft values were discarded.

  const reopened = await editDialog(state, 2);

  await expect(
    reopened.locator('#nova-layout-code'),
  ).toHaveValue(CODE);

  await reopened.getByRole('button', {
    name: 'H\u1ee7y thao t\u00e1c',
    exact: true,
  }).click();

  await expect(reopened).toHaveCount(0);

  return {
    cancel_method: method,
    changed_draft_fields: ['code', 'seats'],
    request_delta: 0,
    audit_delta: 0,
    original_values_preserved: true,
    draft_discarded_after_reopen: true,
    reload_verified: true,
  };
}

async function saveSeats(
  state,
  from,
  to,
  duplicateClick = false,
) {
  await version();

  await verifySeatsSnapshot(from);

  const dialog = await editDialog(state, from);

  await setDraftSeats(dialog, to);

  const saveButton = dialog.getByRole('button', {
    name: 'L\u01b0u',
    exact: true,
  });

  await expect(saveButton).toBeEnabled();

  const countBefore = report.writes.length;

  const bounds = await saveButton.boundingBox();

  check(bounds, 'SAVE_BUTTON_GEOMETRY_MISSING');

  state.arm = {
    seats: to,
  };

  if (duplicateClick) {
    const x = bounds.x + bounds.width / 2;
    const y = bounds.y + bounds.height / 2;

    // Two actual browser clicks at the same position.

    await state.page.mouse.dblclick(x, y, {
      delay: 40,
    });

    await expect(saveButton).toBeDisabled({
      timeout: 1500,
    });

    await expect(saveButton).toHaveAttribute(
      'aria-busy',
      'true',
    );

    report.busy_guard_verified = true;

    save();

  } else {
    await saveButton.click();
  }

  const entry = await waitFor(() => {
    if (report.unexpected_browser_writes > 0) {
      throw new Error('DUPLICATE_WRITE_ATTEMPT_BLOCKED');
    }

    const next = report.writes[countBefore];

    return next &&
      next.outcome !== 'ATTEMPTING'
      ? next
      : null;

  }, 'SEAT_PATCH_NOT_OBSERVED', 25000);

  check(
    entry.status === 200 &&
    entry.outcome === 'HTTP_200',
    'SEAT_PATCH_NOT_CONFIRMED',
  );

  state.arm = null;

  await expect(dialog).toHaveCount(0, {
    timeout: 15000,
  });

  await sleep(1000);

  check(
    report.writes.length === countBefore + 1 &&
    report.unexpected_browser_writes === 0,
    'DUPLICATE_SAVE_REQUEST_DETECTED',
  );

  await verifySeatsSnapshot(to);
  await verifySeatsUI(state, to);

  entry.expected_seats = to;
  entry.duplicate_click = duplicateClick;

  save();

  return entry;
}

async function approve() {
  const rl = createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  try {
    const answer = await rl.question(
      'Type APPLY_LDK07C4A for approved QA3 layout changes, or Enter for preflight only: ',
    );

    if (answer !== 'APPLY_LDK07C4A') return false;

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

try {
  gate(1);

  report.build_before = await version();

  const previous = JSON.parse(readFileSync(
    resolve(
      DIR,
      'LDK07C3_LAYOUT_TOUCH_RESPONSIVE_2026-12-09T14-32-43-494Z.json',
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
    original.shape === 'RECT' &&
    original.seats === 2 &&
    original.pos_x === 0 &&
    original.pos_y === 0 &&
    original.area_id ===
      '14acb482-b015-4306-a1b5-b064c636a7e4',
    'FIXTURE_BASELINE_CHANGED',
  );

  report.changed_data_duplicate_save_tested = false;
  report.cancel_button_verified = false;
  report.escape_cancel_verified = false;

  report.rfi_03_independently_verified = false;

  report.position_autosave_has_save_button = false;
  report.service_worker_enabled = false;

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

  const first = await createPage();

  await openLayout(first);

  await verifySeatsUI(first, 2);

  await shot(
    first,
    'LE_BASELINE',
  );

  // LE-002: Cancel button.

  gate(2);

  const cancel = await testCancel(
    first,
    'CANCEL_BUTTON',
    auditBefore.count,
  );

  report.cancel_button_verified = true;

  pass(cancel);

  // LE-003: Escape key.

  gate(3);

  const escape = await testCancel(
    first,
    'ESCAPE',
    auditBefore.count,
  );

  report.escape_cancel_verified = true;

  pass(escape);

  check(
    report.browser_patch_attempts === 0 &&
    report.unexpected_browser_writes === 0,
    'READONLY_CANCEL_PREFLIGHT_FAILED',
  );

  console.log('\n===== CANCEL DUPLICATE WRITE PLAN =====');
  console.log('Fixture:', CODE);
  console.log('Area:', area.name);
  console.log('Original seats: 2');
  console.log('Temporary seats: 4');
  console.log('Approved PATCH attempts: 2 maximum');
  console.log('Cancel button: PASS');
  console.log('Escape cancel: PASS');
  console.log('Writes during cancel tests: 0');
  console.log('Position, table ID, code and area preserved');

  if (await approve()) {

    // LE-004: Save changed data with actual double-click.

    gate(4);

    const changed = await saveSeats(
      first,
      2,
      4,
      true,
    );

    check(
      changed.response_delay_ms === 2000 &&
      report.busy_guard_verified === true,
      'BUSY_GUARD_NOT_VERIFIED',
    );

    report.changed_data_duplicate_save_tested = true;

    await shot(
      first,
      'LE-004_DOUBLE_SAVE',
    );

    pass({
      original_seats: 2,
      saved_seats: 4,
      real_double_click: true,
      response_delay_ms: 2000,
      busy_guard_verified: true,
      patch_delta: 1,
      duplicate_write_attempts: 0,
      duplicate_table_records: 0,
    });

    // LE-005: Reload and independent context.

    gate(5);

    await openLayout(first, true);
    await verifySeatsUI(first, 4);

    const second = await createPage();

    await openLayout(second);
    await verifySeatsUI(second, 4);

    await verifySeatsSnapshot(4);

    await shot(
      second,
      'LE-005_INDEPENDENT',
    );

    pass({
      reload_persisted: true,
      independent_context: true,
      table_id_preserved: true,
      table_count_preserved: true,
      saved_seats: 4,
    });

    // LE-006: Exactly one business update.

    gate(6);

    await assertSeatAudit(
      auditBefore.count,
      1,
      2,
      4,
    );

    check(
      report.browser_patch_attempts === 1 &&
      report.unexpected_browser_writes === 0,
      'DUPLICATE_SAVE_AUDIT_FAILED',
    );

    pass({
      audit_delta: 1,
      patch_attempts: 1,
      duplicate_business_updates: 0,
    });

    // LE-007: Restore via the real UI.

    gate(7);

    await saveSeats(
      second,
      4,
      2,
      false,
    );

    await assertSeatAudit(
      auditBefore.count,
      2,
      4,
      2,
    );

    await shot(
      second,
      'LE-007_RESTORED',
    );

    report.layout_restored =
      hash(await snapshot()) === hash(baseline);

    check(
      report.layout_restored,
      'RESTORE_SNAPSHOT_MISMATCH',
    );

    pass({
      original_seats_restored: true,
      actual_ui_restore: true,
      cumulative_patch_count: 2,
      audit_delta: 2,
    });

    // LE-008: Final verification.

    gate(8);

    await openLayout(first, true);

    await verifySeatsUI(first, 2);

    await verifySeatsSnapshot(2);

    await assertSeatAudit(
      auditBefore.count,
      2,
      4,
      2,
    );

    await shot(
      first,
      'LE-008_FINAL',
    );

    report.audit_verified = true;

    report.snapshots_unchanged =
      hash(await snapshot()) === hash(baseline);

    report.build_after = await version();

    report.build_stable =
      report.build_before === SHA &&
      report.build_after === SHA;

    report.screenshot_manifest_verified =
      report.screenshots.length === 7 &&
      new Set(report.screenshots).size === 7 &&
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
      report.audit_verified &&
      report.build_stable &&
      report.screenshot_manifest_verified &&
      report.cancel_button_verified &&
      report.escape_cancel_verified &&
      report.changed_data_duplicate_save_tested &&
      report.busy_guard_verified &&
      report.browser_patch_attempts === 2 &&
      report.unexpected_browser_writes === 0,
      'FINAL_GATE_FAILED',
    );

    pass({
      cancel_scenarios: 2,
      changed_data_double_save_verified: true,
      audit_delta: 2,
      screenshots: 7,
      original_seats: 2,
      layout_restored: true,
      browser_cleanup: true,
    });

    report.status =
      'LAYOUT_CANCEL_DUPLICATE_COMPLETED';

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

  report.passed = Object.values(report.checks)
    .filter(v => v === 'PASS').length;

  report.failed = Object.values(report.checks)
    .filter(v => v === 'FAIL').length;

  report.blocked = Object.values(report.checks)
    .filter(v => v === 'BLOCKED').length;

  report.accepted =
    report.status === 'LAYOUT_CANCEL_DUPLICATE_COMPLETED' &&
    report.passed === 8 &&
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
    report.cancel_button_verified &&
    report.escape_cancel_verified &&
    report.changed_data_duplicate_save_tested &&
    report.busy_guard_verified &&
    report.browser_patch_attempts === 2 &&
    report.unexpected_browser_writes === 0;

  report.coverage = report.accepted
    ? 'STAGING_LAYOUT_CANCEL_DUPLICATE_SAVE'
    : 'NOT_FULLY_ACCEPTED';

  report.full_case_candidates = [];

  report.partial_cases = [
    'QA-LAY-006',
    'QA-LAY-008',
  ];

  report.coverage_limitations = [
    'CANCEL_POLICY_RFI_LDK_03_NOT_VERIFIED',
    'DOUBLE_SAVE_VERIFIED_ON_TABLE_EDIT_DIALOG',
    'POSITION_DRAG_USES_AUTOSAVE',
    'POSITION_SAVE_WORKFLOW_MAPPING_NOT_APPROVED',
    'SERVICE_WORKER_BLOCKED',
  ];

  auth = null;

  save();

  console.log('\n===== LDK-07C4A LAYOUT CANCEL DUPLICATE RESULT =====');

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

  console.log(
    'Cancel button verified:',
    report.cancel_button_verified,
  );

  console.log(
    'Escape cancel verified:',
    report.escape_cancel_verified,
  );

  console.log(
    'Changed-data double save tested:',
    report.changed_data_duplicate_save_tested,
  );

  console.log(
    'Busy guard verified:',
    report.busy_guard_verified === true,
  );

  console.log(
    'Write outcomes:',
    JSON.stringify(report.writes, null, 2),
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