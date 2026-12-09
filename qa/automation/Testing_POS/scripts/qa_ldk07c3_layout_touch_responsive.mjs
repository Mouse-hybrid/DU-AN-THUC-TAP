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
  'cb34a4ed02a8aff4aa65a2aa412a7e11f2d880e8';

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
  `LDK07C3_LAYOUT_TOUCH_RESPONSIVE_${stamp}.json`,
);

const report = {
  suite: 'LDK-07C.3 Layout Touch Responsive',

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
  report.checks[`LT-${String(i).padStart(3, '0')}`] =
    'BLOCKED';
}

let auth;
let browser;
let baseline;
let original;
let area;
let target;
let active = 'LT-001';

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
  active = `LT-${String(n).padStart(3, '0')}`;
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

async function createPage(profile) {
  const context = await browser.newContext({
    viewport: {
      width: profile.width,
      height: profile.height,
    },

    hasTouch: profile.touch,
    isMobile: profile.touch,
    deviceScaleFactor: 1,

    timezoneId: 'Asia/Ho_Chi_Minh',
    serviceWorkers: 'block',
  });

  const state = {
    context,
    profile,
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

  await context.addInitScript(() => {
    window.__qaPointerEvents = [];

    for (const type of [
      'pointerdown',
      'pointermove',
      'pointerup',
      'pointercancel',
    ]) {
      document.addEventListener(type, event => {
        if (!event.isTrusted) return;

        if (window.__qaPointerEvents.length >= 1000) {
          return;
        }

        window.__qaPointerEvents.push({
          type: event.type,
          pointerType: event.pointerType,

          table: !!event.target?.closest?.(
            '.nova-layout-table--placed',
          ),
        });
      }, true);
    }
  });

  state.page = await context.newPage();

  if (profile.touch) {
    state.cdp = await context.newCDPSession(
      state.page,
    );
  }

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
  const name = `LDK07C3_${stamp}_${suffix}.png`;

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

  await state.page.evaluate(() => {
    window.__qaPointerEvents = [];
  });

  if (state.profile.touch) {
    const touch = (type, x, y) =>
      state.cdp.send('Input.dispatchTouchEvent', {
        type,

        touchPoints: type === 'touchEnd'
          ? []
          : [{
            x,
            y,
            id: 1,
            radiusX: 1,
            radiusY: 1,
          }],
      });

    await touch('touchStart', g.sx, g.sy);

    for (let i = 1; i <= 20; i++) {
      await touch(
        'touchMove',
        g.sx + (g.tx - g.sx) * i / 20,
        g.sy + (g.ty - g.sy) * i / 20,
      );

      await sleep(16);
    }

    await touch('touchEnd', g.tx, g.ty);

  } else {
    await state.page.mouse.move(g.sx, g.sy);
    await state.page.mouse.down();

    await state.page.mouse.move(g.tx, g.ty, {
      steps: 20,
    });

    await state.page.mouse.up();
  }

  const events = await state.page.evaluate(() =>
    window.__qaPointerEvents,
  );

  const expectedType =
    state.profile.touch ? 'touch' : 'mouse';

  check(
    events.some(e =>
      e.type === 'pointerdown' &&
      e.pointerType === expectedType &&
      e.table
    ) &&
    events.some(e =>
      e.type === 'pointermove' &&
      e.pointerType === expectedType
    ) &&
    events.some(e =>
      e.type === 'pointerup' &&
      e.pointerType === expectedType
    ) &&
    !events.some(e =>
      e.type === 'pointercancel'
    ),
    'POINTER_SEQUENCE_NOT_VERIFIED',
  );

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

  await expect(
    state.page.locator('#nova-layout-code'),
  ).toHaveCount(0);

  await sleep(500);

  check(
    report.writes.length === count + 1 &&
    report.unexpected_browser_writes === 0,
    'LAYOUT_WRITE_COUNT_MISMATCH',
  );

  const calculated = {
    x: Math.round(
      from.x + (g.tx - g.sx) / g.unit,
    ),

    y: Math.round(
      from.y + (g.ty - g.sy) / g.unit,
    ),
  };

  check(
    calculated.x === to.x &&
    calculated.y === to.y,
    'COORDINATE_CONVERSION_MISMATCH',
  );

  entry.viewport = {
    width: state.profile.width,
    height: state.profile.height,
  };

  entry.pointer_type = expectedType;
  entry.trusted_pointer_verified = true;
  entry.scale = g.unit / CELL;
  entry.calculated_position = calculated;
  entry.persisted_position = to;

  entry.scroll_offset = await state.page.evaluate(() => {
    const wrapper = document.querySelector(
      '.nova-layout-scroll',
    );

    return {
      page_x: window.scrollX,
      page_y: window.scrollY,
      layout_x: wrapper?.scrollLeft || 0,
      layout_y: wrapper?.scrollTop || 0,
    };
  });

  save();

  return entry;
}

// ============================================================
// APPROVAL
// ============================================================

async function selectTableByInput(state) {
  const loc = table(state);

  await loc.scrollIntoViewIfNeeded();

  const box = await loc.boundingBox();

  check(
    box && box.width > 0 && box.height > 0,
    'TABLE_SELECTION_GEOMETRY_MISSING',
  );

  await state.page.evaluate(() => {
    window.__qaPointerEvents = [];
  });

  if (state.profile.touch) {
    await state.page.touchscreen.tap(
      box.x + box.width / 2,
      box.y + box.height / 2,
    );

  } else {
    await loc.click();
  }

  await expect(loc).toHaveAttribute(
    'aria-pressed',
    'true',
  );

  await expect(
    state.page.locator('#nova-layout-code'),
  ).toHaveCount(0);

  const expectedType =
    state.profile.touch ? 'touch' : 'mouse';

  const events = await state.page.evaluate(() =>
    window.__qaPointerEvents,
  );

  check(
    events.some(e =>
      e.type === 'pointerdown' &&
      e.table &&
      e.pointerType === expectedType
    ) &&
    events.some(e =>
      e.type === 'pointerup' &&
      e.pointerType === expectedType
    ),
    'TABLE_SELECTION_POINTER_MISMATCH',
  );

  return {
    selected: true,
    pointer_type: expectedType,
    accidental_edit_dialog: false,
  };
}

async function inspectViewport(state) {
  const data = await state.page.evaluate(() => {
    const wrapper = document.querySelector(
      '.nova-layout-scroll',
    );

    const room = document.querySelector(
      '.nova-layout-canvas',
    );

    if (!wrapper || !room) return null;

    return {
      width: innerWidth,
      height: innerHeight,
      touch_points: navigator.maxTouchPoints,

      room_width:
        room.getBoundingClientRect().width,

      layout_horizontal_range:
        wrapper.scrollWidth - wrapper.clientWidth,

      page_vertical_range:
        document.documentElement.scrollHeight -
        innerHeight,
    };
  });

  check(
    data &&
    data.width === state.profile.width &&
    data.height === state.profile.height &&
    data.room_width > 0,
    'VIEWPORT_GEOMETRY_MISMATCH',
  );

  if (state.profile.touch) {
    check(
      data.touch_points > 0,
      'TOUCH_DEVICE_NOT_EMULATED',
    );
  }

  return data;
}

async function scrollTest(state) {
  const page = state.page;

  const writesBefore = report.writes.length;

  async function offsets() {
    return page.evaluate(() => {
      const wrapper = document.querySelector(
        '.nova-layout-scroll',
      );

      return {
        layout_x: wrapper.scrollLeft,
        layout_y: wrapper.scrollTop,
        page_x: window.scrollX,
        page_y: window.scrollY,
      };
    });
  }

  const diagnostic = await page.evaluate(() => {
    const wrapper = document.querySelector(
      '.nova-layout-scroll',
    );

    const room = document.querySelector(
      '.nova-layout-canvas',
    );

    if (!wrapper || !room) return null;

    const style = getComputedStyle(wrapper);
    const roomStyle = getComputedStyle(room);

    const root = document.scrollingElement;

    return {
      viewport: {
        width: innerWidth,
        height: innerHeight,
      },

      horizontal_range:
        wrapper.scrollWidth - wrapper.clientWidth,

      vertical_range:
        root.scrollHeight - root.clientHeight,

      wrapper_overflow_x: style.overflowX,
      wrapper_overflow_y: style.overflowY,
      wrapper_touch_action: style.touchAction,

      canvas_touch_action: roomStyle.touchAction,
      canvas_transform: roomStyle.transform,

      touch_points: navigator.maxTouchPoints,
    };
  });

  check(
    diagnostic &&
    diagnostic.touch_points > 0,
    'SCROLL_DIAGNOSTIC_MISSING',
  );

  const record = {
    profile: state.profile.name,
    checkpoint: active,
    diagnostic,
    attempts: [],
    status: 'RUNNING',
  };

  report.scroll_diagnostics ??= [];
  report.scroll_diagnostics.push(record);

  save();

  const axis =
    diagnostic.horizontal_range > 8
      ? 'horizontal'
      : diagnostic.vertical_range > 8
        ? 'vertical'
        : null;

  if (!axis) {
    record.status = 'NO_SCROLL_RANGE';

    save();

    return {
      required: false,
      status: 'NO_SCROLL_RANGE',
      actual_scroll_verified: false,
      ...diagnostic,
    };
  }

  // Generate paths inside the visible blank canvas.
  // The start and end remain inside the viewport.

  async function findPlans() {
    return page.evaluate(axis => {
      const wrapper = document.querySelector(
        '.nova-layout-scroll',
      );

      const room = document.querySelector(
        '.nova-layout-canvas',
      );

      const wr = wrapper.getBoundingClientRect();
      const rr = room.getBoundingClientRect();

      const left = Math.max(wr.left, rr.left, 0) + 12;
      const right = Math.min(
        wr.right,
        rr.right,
        innerWidth,
      ) - 12;

      const top = Math.max(wr.top, rr.top, 0) + 12;
      const bottom = Math.min(
        wr.bottom,
        rr.bottom,
        innerHeight,
      ) - 12;

      const root = document.scrollingElement;

      const current = axis === 'horizontal'
        ? wrapper.scrollLeft
        : window.scrollY;

      const range = axis === 'horizontal'
        ? wrapper.scrollWidth - wrapper.clientWidth
        : root.scrollHeight - root.clientHeight;

      // Finger moves opposite to the scroll direction.

      const sign = current < range / 2 ? -1 : 1;

      const available = axis === 'horizontal'
        ? right - left
        : bottom - top;

      const distance = Math.min(
        130,
        available - 8,
      );

      if (distance < 35) return [];

      const plans = [];

      function blank(x, y) {
        const hit = document.elementFromPoint(x, y);

        if (hit !== room) return false;

        let element = hit;

        while (element) {
          const action = getComputedStyle(
            element,
          ).touchAction;

          if (action === 'none') return false;

          if (
            axis === 'horizontal' &&
            element === wrapper
          ) break;

          element = element.parentElement;
        }

        return true;
      }

      for (
        let y = top;
        y <= bottom;
        y += 16
      ) {
        for (
          let x = left;
          x <= right;
          x += 16
        ) {
          const endX = axis === 'horizontal'
            ? x + sign * distance
            : x;

          const endY = axis === 'vertical'
            ? y + sign * distance
            : y;

          if (
            endX < left ||
            endX > right ||
            endY < top ||
            endY > bottom
          ) continue;

          // Verify the whole gesture path is blank.

          let safe = true;

          for (let i = 0; i <= 6; i++) {
            if (!blank(
              x + (endX - x) * i / 6,
              y + (endY - y) * i / 6,
            )) {
              safe = false;
              break;
            }
          }

          if (!safe) continue;

          plans.push({
            axis,
            start: { x, y },
            end: {
              x: endX,
              y: endY,
            },
          });

          if (plans.length >= 12) {
            return plans;
          }
        }
      }

      return plans;
    }, axis);
  }

  // Two real finger-swipe attempts at most.
  // No JS scrollLeft assignment or scrollTo fallback.

  for (let attempt = 0; attempt < 2; attempt++) {
    const plans = await findPlans();

    if (plans.length === 0) {
      record.attempts.push({
        outcome: 'NO_SAFE_GESTURE_PATH',
      });

      save();

      break;
    }

    const plan = plans[
      attempt === 0
        ? 0
        : plans.length - 1
    ];

    const before = await offsets();

    await page.evaluate(() => {
      window.__qaPointerEvents = [];
    });

    const send = (type, x, y) =>
      state.cdp.send(
        'Input.dispatchTouchEvent',
        {
          type,

          touchPoints: type === 'touchEnd'
            ? []
            : [{
              x,
              y,
              id: 1,
              radiusX: 2,
              radiusY: 2,
            }],
        },
      );

    let started = false;

    try {
      await send(
        'touchStart',
        plan.start.x,
        plan.start.y,
      );

      started = true;

      await sleep(60);

      for (let i = 1; i <= 16; i++) {
        await send(
          'touchMove',

          plan.start.x +
            (plan.end.x - plan.start.x) * i / 16,

          plan.start.y +
            (plan.end.y - plan.start.y) * i / 16,
        );

        await sleep(25);
      }

    } finally {
      if (started) {
        await send(
          'touchEnd',
          plan.end.x,
          plan.end.y,
        );
      }
    }

    // Allow the browser to finish native scrolling.

    await sleep(500);

    const after = await offsets();

    const delta = axis === 'horizontal'
      ? after.layout_x - before.layout_x
      : after.page_y - before.page_y;

    const events = await page.evaluate(() =>
      window.__qaPointerEvents,
    );

    const nativeTouch = events.some(e =>
      e.type === 'pointerdown' &&
      e.pointerType === 'touch' &&
      !e.table
    );

    record.attempts.push({
      attempt: attempt + 1,
      plan,
      before,
      after,
      delta,
      trusted_touch_start: nativeTouch,
      pointer_events: events.length,
    });

    save();

    check(
      report.writes.length === writesBefore &&
      report.unexpected_browser_writes === 0,
      'SCROLL_TRIGGERED_BUSINESS_WRITE',
    );

    await expect(
      page.locator('#nova-layout-code'),
    ).toHaveCount(0);

    if (Math.abs(delta) > 4 && nativeTouch) {
      record.status = 'PASS';

      save();

      console.log(
        'TOUCH_SCROLL_DIAGNOSTIC:',
        JSON.stringify(record),
      );

      return {
        required: true,
        status: 'PASS',
        actual_scroll_verified: true,

        axis,

        before: axis === 'horizontal'
          ? before.layout_x
          : before.page_y,

        after: axis === 'horizontal'
          ? after.layout_x
          : after.page_y,

        delta,
        trusted_touch_verified: true,
        unintended_write: false,
        method: 'NATIVE_CDP_TOUCH_SEQUENCE',
      };
    }
  }

  record.status = 'FAIL';

  save();

  await shot(
    state,
    `LT_${state.profile.name}_SCROLL_FAILED`,
  );

  console.log(
    'TOUCH_SCROLL_DIAGNOSTIC:',
    JSON.stringify(record, null, 2),
  );

  throw new Error('NATIVE_TOUCH_SCROLL_DID_NOT_MOVE');
}

async function verifyAuditStep(
  auditBase,
  expectedDelta,
  from,
  to,
) {
  const current = await audit();

  check(
    current.count === auditBase + expectedDelta,
    'AUDIT_STEP_COUNT_MISMATCH',
  );

  assertAuditTransition(
    current.last,
    from,
    to,
  );
}

async function approve() {
  const rl = createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  try {
    const answer = await rl.question(
      'Type APPLY_LDK07C3 for approved QA3 layout changes, or Enter for preflight only: ',
    );

    if (answer !== 'APPLY_LDK07C3') return false;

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
      'LDK07C2_LAYOUT_NETWORK_RECOVERY_2026-12-09T14-19-51-257Z.json',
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
    original.pos_x === 0 &&
    original.pos_y === 0 &&
    original.area_id ===
      '14acb482-b015-4306-a1b5-b064c636a7e4',
    'FIXTURE_BASELINE_CHANGED',
  );

  report.viewport_results = [];
  report.physical_device_tested = false;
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

  const profiles = [
    {
      name: 'mobile',
      width: 375,
      height: 812,
      touch: true,
      gates: [2, 3, 4],
    },

    {
      name: 'tablet',
      width: 768,
      height: 1024,
      touch: true,
      gates: [5, 6, 7],
    },

    {
      name: 'desktop',
      width: 1366,
      height: 768,
      touch: false,
      gates: [8, 8, 8],
    },
  ];

  report.runner_revision = 'V2_NATIVE_TOUCH_SCROLL';
  report.touch_scroll_preflight = [];

  console.log('\n===== READONLY TOUCH SCROLL PREFLIGHT =====');

  for (const profile of profiles.filter(p => p.touch)) {
    gate(profile.gates[0]);

    const state = await createPage(profile);

    try {
      await openLayout(state);

      await verifyUI(
        state,
        position(original),
      );

      const geometry = await inspectViewport(state);

      const selection =
        await selectTableByInput(state);

      const scrolling =
        await scrollTest(state);

      const destination =
        await chooseTarget(state);

      assertExpectedSnapshot(
        await snapshot(),
        position(original),
      );

      report.touch_scroll_preflight.push({
        profile: profile.name,
        geometry,
        selection,
        scrolling,
        safe_drag_target: destination,
      });

      save();

      console.log(
        `Touch preflight ${profile.name}: PASS`,
      );

    } finally {
      await state.context.close();
    }
  }

  check(
    report.touch_scroll_preflight.length === 2 &&
    report.touch_scroll_preflight.some(
      p => p.scrolling.actual_scroll_verified,
    ) &&
    report.browser_patch_attempts === 0 &&
    report.unexpected_browser_writes === 0,
    'READONLY_TOUCH_PREFLIGHT_FAILED',
  );

  report.touch_scroll_preflight_passed = true;

  save();

  console.log('Read-only touch preflight: PASS');
  console.log('Business writes: 0');

  console.log('\n===== TOUCH RESPONSIVE WRITE PLAN =====');
  console.log('Fixture:', CODE);
  console.log('Area:', area.name);
  console.log('Original:', JSON.stringify(position(original)));
  console.log('Viewports: 375x812, 768x1024, 1366x768');
  console.log('Maximum PATCH attempts: 6');
  console.log('Restore after each viewport: REQUIRED');
  console.log('Other business writes allowed: 0');

  if (await approve()) {
    let auditDelta = 0;

    for (const profile of profiles) {
      const state = await createPage(profile);

      const [selectionGate, moveGate, restoreGate] =
        profile.gates;

      try {
        gate(selectionGate);

        await openLayout(state);

        await verifyUI(
          state,
          position(original),
        );

        assertExpectedSnapshot(
          await snapshot(),
          position(original),
        );

        const geometry = await inspectViewport(state);

        const selection =
          await selectTableByInput(state);

        const scrolling = profile.touch
          ? await scrollTest(state)
          : {
            required: false,
            status: 'DESKTOP_POINTER_PROFILE',
            actual_scroll_verified: false,
          };

        // Verify geometry after actual scrolling.
        // chooseTarget also checks hit testing and viewport bounds.

        const destination = await chooseTarget(state);

        const viewResult = {
          profile: profile.name,
          viewport: geometry,
          selection,
          scrolling,

          original: position(original),
          target: destination,

          moved: false,
          restored: false,
        };

        report.viewport_results.push(viewResult);

        await shot(
          state,
          `LT_${profile.name}_BASELINE`,
        );

        if (profile.touch) {
          pass({
            profile: profile.name,
            selection,
            scrolling,
            viewport: geometry,
          });
        }

        gate(moveGate);

        const move = await drag(
          state,
          position(original),
          destination,
        );

        auditDelta++;

        await verifyAuditStep(
          auditBefore.count,
          auditDelta,
          position(original),
          destination,
        );

        // Verify persistence in the same viewport after reload.

        await openLayout(state, true);
        await verifyUI(state, destination);

        assertExpectedSnapshot(
          await snapshot(),
          destination,
        );

        viewResult.moved = true;
        viewResult.move_scale = move.scale;
        viewResult.move_pointer_type = move.pointer_type;
        viewResult.reload_persisted = true;

        await shot(
          state,
          `LT_${profile.name}_MOVED`,
        );

        if (profile.touch) {
          pass({
            profile: profile.name,
            trusted_pointer: true,
            pointer_type: move.pointer_type,
            scale: move.scale,
            saved_position: destination,
            reload_persisted: true,
          });
        }

        gate(restoreGate);

        const restored = await drag(
          state,
          destination,
          position(original),
        );

        auditDelta++;

        await verifyAuditStep(
          auditBefore.count,
          auditDelta,
          destination,
          position(original),
        );

        check(
          hash(await snapshot()) === hash(baseline),
          'VIEWPORT_RESTORE_MISMATCH',
        );

        await openLayout(state, true);

        await verifyUI(
          state,
          position(original),
        );

        viewResult.restored = true;
        viewResult.restore_scale = restored.scale;
        viewResult.restore_pointer_type =
          restored.pointer_type;

        await shot(
          state,
          `LT_${profile.name}_RESTORED`,
        );

        pass({
          profile: profile.name,
          real_pointer_type: restored.pointer_type,
          original_restored: true,
          persisted_after_reload: true,
          audit_delta_cumulative: auditDelta,
        });

        save();

      } finally {
        await state.context.close();
      }
    }

    // LT-009: All viewport results and coordinate conversions.

    gate(9);

    const results = report.viewport_results;

    const touchScrollVerified = results.some(
      v => v.scrolling.actual_scroll_verified === true,
    );

    check(
      results.length === 3 &&
      results.every(v =>
        v.moved &&
        v.restored &&
        v.reload_persisted
      ) &&
      report.writes.length === 6 &&
      report.writes.filter(
        w => w.pointer_type === 'touch',
      ).length === 4 &&
      report.writes.filter(
        w => w.pointer_type === 'mouse',
      ).length === 2 &&
      report.writes.every(w =>
        w.status === 200 &&
        w.trusted_pointer_verified === true &&
        w.scale > 0 &&
        w.calculated_position.x ===
          w.persisted_position.x &&
        w.calculated_position.y ===
          w.persisted_position.y
      ),
      'RESPONSIVE_COORDINATE_GATE_FAILED',
    );

    report.touch_scroll_verified = touchScrollVerified;

    check(
      touchScrollVerified,
      'TOUCH_SCROLL_COVERAGE_MISSING',
    );

    pass({
      viewport_profiles: 3,
      touch_drags: 4,
      mouse_drags: 2,
      coordinate_conversions: 6,
      actual_touch_scroll_verified: true,
    });

    // LT-010: Final independent verification.

    gate(10);

    const final = await createPage(profiles[2]);

    await openLayout(final);

    await verifyUI(
      final,
      position(original),
    );

    await shot(
      final,
      'LT_FINAL_INDEPENDENT',
    );

    await assertNoSession();

    const finalAudit = await audit();

    check(
      finalAudit.count === auditBefore.count + 6,
      'FINAL_AUDIT_COUNT_MISMATCH',
    );

    report.audit_verified = true;

    report.layout_restored =
      hash(await snapshot()) === hash(baseline);

    report.snapshots_unchanged =
      report.layout_restored;

    report.build_after = await version();

    report.build_stable =
      report.build_before === SHA &&
      report.build_after === SHA;

    report.screenshot_manifest_verified =
      report.screenshots.length === 10 &&
      new Set(report.screenshots).size === 10 &&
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
      report.browser_patch_attempts === 6 &&
      report.unexpected_browser_writes === 0,
      'FINAL_GATE_FAILED',
    );

    pass({
      viewport_profiles: 3,
      successful_layout_patches: 6,
      audit_delta: 6,
      screenshots: 10,
      layout_restored: true,
      independent_context_verified: true,
      browser_cleanup: true,
    });

    report.status =
      'LAYOUT_TOUCH_RESPONSIVE_COMPLETED';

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
    report.status === 'LAYOUT_TOUCH_RESPONSIVE_COMPLETED' &&
    report.passed === 10 &&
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
    report.touch_scroll_preflight_passed === true &&
    report.touch_scroll_verified === true &&
    report.browser_patch_attempts === 6 &&
    report.unexpected_browser_writes === 0;

  report.coverage = report.accepted
    ? 'STAGING_LAYOUT_TOUCH_RESPONSIVE'
    : 'NOT_FULLY_ACCEPTED';

  report.full_case_candidates = report.accepted
    ? ['QA-LAY-017']
    : [];

  report.touch_drag_count = report.writes.filter(
    w => w.pointer_type === 'touch',
  ).length;

  report.mouse_drag_count = report.writes.filter(
    w => w.pointer_type === 'mouse',
  ).length;

  report.coverage_limitations = [
    'CHROMIUM_TOUCH_EMULATION_ONLY',
    'NO_PHYSICAL_MOBILE_DEVICE',
    'SERVICE_WORKER_BLOCKED',
  ];

  auth = null;

  save();

  console.log('\n===== LDK-07C3 LAYOUT TOUCH RESPONSIVE RESULT =====');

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

  console.log('Touch drags:', report.touch_drag_count);
  console.log('Mouse drags:', report.mouse_drag_count);
  console.log(
    'Actual touch scroll verified:',
    report.touch_scroll_verified === true,
  );

  console.log(
    'Viewport results:',
    JSON.stringify(report.viewport_results || [], null, 2),
  );

  console.log(
    'Touch preflight passed:',
    report.touch_scroll_preflight_passed === true,
  );

  console.log(
    'Scroll diagnostics:',
    JSON.stringify(report.scroll_diagnostics || [], null, 2),
  );

  console.log('Physical device tested: false');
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