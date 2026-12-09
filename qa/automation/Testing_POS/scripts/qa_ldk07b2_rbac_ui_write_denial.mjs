import {
  readFileSync,
  writeFileSync,
  mkdirSync,
} from 'node:fs';

import { resolve } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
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
  'b24a9507704591501de6fa230cbe74f0a5cae1f1';

const outlets = {
  2: '24dbd1db-2419-4d53-9826-8a386a363c93',
  3: 'bf3373d1-afba-406a-8b5c-edbe5b076a67',
};

const accounts = [
  ['qa3_admin', 'SUPERVISOR', 3],
  ['qa3_waiter', 'WAITER', 3],
  ['qa3_kitchen', 'KITCHEN', 3],
  ['qa3_cashier', 'CASHIER', 3],
  ['qa2_admin', 'SUPERVISOR', 2],
  ['qa2_cashier', 'CASHIER', 2],
];

const labels = {
  waiter: 'Ph\u1ee5c v\u1ee5',
  kitchen: 'B\u1ebfp',
  cashier: 'Thu ng\u00e2n',
};

const dashboardPermissions = {
  waiter: 'SERVE_FOOD',
  kitchen: 'VIEW_KDS',
  cashier: 'PROCESS_PAYMENT',
};

const homes = {
  SUPERVISOR: '/tables',
  WAITER: '/tables',
  KITCHEN: '/kitchen',
  CASHIER: '/cashier',
};

const DIR = resolve('evidence/AFG_POS');

mkdirSync(DIR, { recursive: true });

const stamp = new Date().toISOString()
  .replace(/[:.]/g, '-');

const output = resolve(
  DIR,
  `LDK07B2_RBAC_UI_WRITE_DENIAL_${stamp}.json`,
);

const report = {
  suite: 'LDK-07B.2 RBAC UI and Write Denial',

  qa_sha: QA_SHA,
  expected_sha: SHA,

  status: 'PREPARING',

  checks: {},
  observations: {},
  errors: [],
  screenshots: [],
  negative_requests: [],

  login_attempts: 0,
  read_requests: 0,
  negative_write_attempts: 0,
  successful_unexpected_writes: 0,
  unexpected_browser_writes: 0,

  build_before: null,
  build_after: null,
  build_stable: false,

  snapshots_unchanged: false,
  audit_unchanged: false,
  browser_cleanup: false,

  operator_attested_approval: false,
  approval_reference: null,

  rfi_04_independently_verified: false,

  full_case_passed: false,
  accepted: false,
};

for (let i = 1; i <= 10; i++) {
  report.checks[`RW-${String(i).padStart(3, '0')}`] =
    'BLOCKED';
}

const auth = {};
const fixtures = {};

let browser;
let baseline;
let active = 'RW-001';

function check(value, reason) {
  if (!value) throw new Error(reason);
}

function save() {
  writeFileSync(output, JSON.stringify(report, null, 2));
}

function gate(n) {
  active = `RW-${String(n).padStart(3, '0')}`;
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

function sorted(rows) {
  check(Array.isArray(rows), 'ARRAY_REQUIRED');

  return [...rows].sort((a, b) =>
    String(a.id).localeCompare(String(b.id)),
  );
}

// ============================================================
// API TRANSPORT
// ============================================================

async function request(
  path,
  account = null,
  {
    method = 'GET',
    body,
    expected = 200,
    key,
    operation,
  } = {},
) {
  check(
    path.startsWith('/') &&
    !path.startsWith('//'),
    'INVALID_PATH',
  );

  const login = path === '/api/v1/auth/login';

  const negativeWrite =
    !login && method !== 'GET';

  let entry;

  if (negativeWrite) {
    check(
      report.operator_attested_approval,
      'NEGATIVE_WRITE_NOT_APPROVED',
    );

    check(
      method === 'PATCH' &&
      [403, 404].includes(expected),
      'WRITE_SCOPE_NOT_ALLOWED',
    );

    entry = {
      checkpoint: active,
      operation,
      account,
      expected_http: expected,
      actual_http: null,
      outcome: 'ATTEMPTING',
    };

    report.negative_requests.push(entry);
    report.negative_write_attempts++;

    save();

  } else if (login) {
    report.login_attempts++;

  } else {
    report.read_requests++;
  }

  let r;

  try {
    r = await fetch(`${BASE}${path}`, {
      method,
      redirect: 'error',
      signal: AbortSignal.timeout(20000),

      headers: {
        Accept: 'application/json',

        ...(account ? {
          Authorization:
            `Bearer ${auth[account].stored.accessToken}`,
        } : {}),

        ...(body !== undefined ? {
          'Content-Type': 'application/json',
        } : {}),

        ...(key ? {
          'Idempotency-Key': key,
        } : {}),
      },

      ...(body !== undefined ? {
        body: JSON.stringify(body),
      } : {}),
    });

  } catch {
    if (entry) {
      entry.outcome = 'TRANSPORT_OUTCOME_UNKNOWN';
      save();
    }

    throw new Error('TRANSPORT_ERROR');
  }

  if (entry) {
    entry.actual_http = r.status;

    entry.outcome = r.status === expected
      ? 'EXPECTED_DENIAL'
      : 'UNEXPECTED_RESPONSE';

    if (r.status >= 200 && r.status < 300) {
      report.successful_unexpected_writes++;
    }

    save();
  }

  check(
    r.status === expected,
    `HTTP_${r.status}_EXPECTED_${expected}`,
  );

  return {
    status: r.status,
    total: r.headers.get('X-Total-Count'),

    // Never save denied response bodies.
    body: expected === 200
      ? await r.json()
      : null,
  };
}

const get = async (path, account = null) =>
  (await request(path, account)).body;

async function version() {
  const v = await get('/version');

  check(
    v.environment === 'staging' &&
    v.commit === SHA,
    'BUILD_CHANGED',
  );

  return v.commit;
}

async function login(name, role, outlet) {
  const seed = process.env.DES05_SEED_PASSWORD;

  const password = name === 'qa3_admin'
    ? process.env.DES05_SUPERVISOR_PASSWORD || seed
    : name === 'qa2_admin'
      ? process.env.QA2_ADMIN_PASSWORD || seed
      : name === 'qa2_cashier'
        ? process.env.QA2_CASHIER_PASSWORD || seed
        : seed;

  check(password, `PASSWORD_MISSING_${name}`);

  const r = (await request(
    '/api/v1/auth/login',
    null,
    {
      method: 'POST',
      body: { username: name, password },
    },
  )).body;

  check(
    r.access_token &&
    r.staff &&
    Number(r.expires_in_minutes) > 0,
    `LOGIN_SCHEMA_MISMATCH_${name}`,
  );

  auth[name] = {
    role,
    outlet,

    stored: {
      accessToken: r.access_token,
      staff: r.staff,

      expiresAt: Date.now() +
        Number(r.expires_in_minutes) * 60000,
    },
  };

  const me = await get('/api/v1/auth/me', name);

  check(
    me.role === role &&
    me.outlet_id === outlets[outlet] &&
    Array.isArray(me.permissions),
    `ACCOUNT_SCOPE_MISMATCH_${name}`,
  );

  auth[name].permissions = me.permissions;
}

function can(account, permission) {
  return auth[account].permissions.includes(permission);
}

// ============================================================
// SNAPSHOTS AND AUDIT
// ============================================================

async function inventory(outlet) {
  const account = `qa${outlet}_admin`;

  return {
    tables: sorted(await get(
      '/api/v1/tables', account,
    )),

    areas: sorted(await get(
      '/api/v1/areas', account,
    )),

    menu: sorted(await get(
      '/api/v1/menu', account,
    )),

    categories: sorted(await get(
      '/api/v1/menu/categories', account,
    )),

    stations: sorted(await get(
      '/api/v1/kitchen/stations', account,
    )),
  };
}

async function auditCount(account, ids) {
  const params = new URLSearchParams({
    limit: '1',
  });

  for (const id of ids) {
    params.append('entity_id', id);
  }

  const r = await request(
    `/api/v1/audit-logs?${params}`,
    account,
  );

  check(
    r.total !== null &&
    Number.isInteger(Number(r.total)),
    'AUDIT_COUNT_MISSING',
  );

  return Number(r.total);
}

async function snapshot() {
  const q2 = await inventory(2);
  const q3 = await inventory(3);

  const order = await get(
    `/api/v1/orders/${fixtures.order_id}`,
    'qa3_admin',
  );

  return {
    inventory: {
      qa2: hash(q2),
      qa3: hash(q3),
      historical_order: hash(order),
    },

    audit: {
      qa2: await auditCount(
        'qa2_admin',
        [fixtures.qa2_table.id],
      ),

      qa3: await auditCount(
        'qa3_admin',
        [
          fixtures.qa3_table.id,
          fixtures.menu.id,
          fixtures.order_id,
          fixtures.item_id,
        ],
      ),
    },
  };
}

async function verifyUnchanged() {
  if (!baseline) return;

  const after = await snapshot();

  report.snapshots_unchanged =
    hash(after.inventory) ===
    hash(baseline.inventory);

  report.audit_unchanged =
    hash(after.audit) ===
    hash(baseline.audit);

  report.observations.reconciliation = {
    before: baseline,
    after,
    snapshots_unchanged: report.snapshots_unchanged,
    audit_unchanged: report.audit_unchanged,
  };

  save();
}

// ============================================================
// UI ROUTE GUARDS
// ============================================================

async function openPage(account) {
  const a = auth[account];

  const context = await browser.newContext({
    viewport: {
      width: 1366,
      height: 768,
    },

    timezoneId: 'Asia/Ho_Chi_Minh',
    serviceWorkers: 'block',
  });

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
      stored: a.stored,
      permissions: a.permissions,
    },
  );

  await context.route('**/*', route => {
    const req = route.request();
    const url = new URL(req.url());

    if (url.origin !== BASE) {
      return route.abort();
    }

    if (!['GET', 'HEAD'].includes(req.method())) {
      report.unexpected_browser_writes++;
      return route.abort();
    }

    return route.continue();
  });

  const page = await context.newPage();

  return { context, page };
}

async function shot(page, suffix) {
  const name = `LDK07B2_${stamp}_${suffix}.png`;

  await page.screenshot({
    path: resolve(DIR, name),
    fullPage: true,
    animations: 'disabled',
  });

  report.screenshots.push(name);
  save();
}

async function routeGuard(
  account, path, permission, heading, suffix,
) {
  const { page, context } = await openPage(account);

  try {
    const allowed = can(account, permission);

    await page.goto(`${BASE}${path}`, {
      waitUntil: 'domcontentloaded',
    });

    if (allowed) {
      await expect(page).toHaveURL(
        `${BASE}${path}`,
        { timeout: 15000 },
      );

      await expect(
        page.getByRole('heading', {
          name: heading,
          exact: true,
        }),
      ).toBeVisible({ timeout: 15000 });

    } else {
      const expectedHome = homes[auth[account].role];

      await expect(page).toHaveURL(
        `${BASE}${expectedHome}`,
        { timeout: 15000 },
      );

      await expect(
        page.getByRole('heading', {
          name: heading,
          exact: true,
        }),
      ).toHaveCount(0);

      await expect(
        page.locator('main'),
      ).toBeVisible();
    }

    await shot(page, suffix);

    return {
      account,
      permission,
      allowed,
      requested_path: path,
      final_path: new URL(page.url()).pathname,
      verdict: 'PASS',
    };

  } finally {
    await context.close();
  }
}

async function dashboardGuard(account) {
  const { page, context } = await openPage(account);

  try {
    const allowed = Object.entries(dashboardPermissions)
      .filter(([, p]) => can(account, p))
      .map(([view]) => view);

    check(allowed.length > 0, 'NO_DASHBOARD_PERMISSION');

    const initial = page.waitForResponse(r => {
      const url = new URL(r.url());

      return url.origin === BASE &&
        url.pathname === '/api/v1/dashboard' &&
        r.status() === 200;
    });

    await page.goto(`${BASE}/dashboard`, {
      waitUntil: 'domcontentloaded',
    });

    const first = await (await initial).json();

    check(
      allowed.includes(first.view),
      'UNAUTHORIZED_INITIAL_VIEW',
    );

    await expect(
      page.getByRole('heading', {
        name: labels[first.view],
        exact: true,
      }),
    ).toBeVisible();

    const viewTabs = page.getByRole('tablist', {
      name: 'Ch\u1ecdn view',
      exact: true,
    });

    const viewsVerified = [];

    if (allowed.length === 1) {
      await expect(viewTabs).toHaveCount(0);

      viewsVerified.push(first.view);

    } else {
      await expect(
        viewTabs.getByRole('tab'),
      ).toHaveCount(allowed.length);

      for (const view of allowed) {
        if (view !== first.view) {
          const response = page.waitForResponse(r => {
            const url = new URL(r.url());

            return url.origin === BASE &&
              url.pathname === '/api/v1/dashboard' &&
              url.searchParams.get('view') === view &&
              r.status() === 200;
          });

          await viewTabs.getByRole('tab', {
            name: labels[view],
            exact: true,
          }).click();

          const data = await (await response).json();

          check(
            data.view === view,
            'DASHBOARD_TAB_WRONG_VIEW',
          );
        }

        await expect(
          page.getByRole('heading', {
            name: labels[view],
            exact: true,
          }),
        ).toBeVisible();

        viewsVerified.push(view);
      }
    }

    await expect(
      page.locator('.nova-dash-kpis'),
    ).toBeVisible();

    await shot(
      page,
      `RW-004_${account}`,
    );

    return {
      account,
      allowed_views: allowed,
      verified_views: viewsVerified,
      unauthorized_tabs_visible: false,
    };

  } finally {
    await context.close();
  }
}

// ============================================================
// APPROVAL AND NEGATIVE WRITES
// ============================================================

async function approve() {
  const rl = createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  try {
    const mode = await rl.question(
      'Type APPLY_LDK07B2 for approved negative PATCH tests, or Enter for UI only: ',
    );

    if (mode !== 'APPLY_LDK07B2') return false;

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

async function deny(
  path, account, body, expected, operation,
  key = undefined,
) {
  await version();

  await request(path, account, {
    method: 'PATCH',
    body,
    expected,
    operation,
    key,
  });
}

// ============================================================
// EXECUTION
// ============================================================

try {
  gate(1);

  report.build_before = await version();

  const previous = JSON.parse(readFileSync(
    resolve(
      DIR,
      'LDK07B1_RBAC_READONLY_2026-12-09T13-49-54-232Z.json',
    ),
    'utf8',
  ));

  check(
    previous.accepted === true &&
    previous.build_after === SHA &&
    previous.snapshots_unchanged === true &&
    previous.permission_defaults_matched === true &&
    previous.dashboard_matrix.length === 18,
    'PREVIOUS_RBAC_EVIDENCE_INVALID',
  );

  for (const args of accounts) {
    await login(...args);
  }

  for (const [name, role] of accounts) {
    const supervisor = role === 'SUPERVISOR';

    check(
      can(name, 'TABLE_LAYOUT_MANAGE') === supervisor &&
      can(name, 'MENU_WRITE') === supervisor,
      'PERMISSION_BASELINE_CHANGED',
    );

    for (const [view, permission] of
      Object.entries(dashboardPermissions)) {

      check(
        can(name, permission) === (
          supervisor || role === view.toUpperCase()
        ),
        'DASHBOARD_PERMISSION_CHANGED',
      );
    }
  }

  check(
    !can('qa3_kitchen', 'ORDER_WRITE'),
    'KITCHEN_ORDER_PERMISSION_CHANGED',
  );

  const q2 = await inventory(2);
  const q3 = await inventory(3);

  fixtures.qa2_table = q2.tables.find(
    t => t.code === 'Q2-1',
  );

  fixtures.qa3_table = q3.tables.find(
    t => t.id ===
      '57badca1-710d-4fd0-9abe-8dfe8a8e490b',
  );

  fixtures.menu = q3.menu.find(
    m => m.id ===
      '4e190566-e761-410d-9a3f-1a995ce2ddde',
  );

  check(
    fixtures.qa2_table &&
    fixtures.qa3_table?.code === 'Q3-1' &&
    fixtures.qa3_table.status === 'AVAILABLE' &&
    fixtures.qa3_table.current_session_id === null &&
    Number.isInteger(fixtures.qa3_table.pos_x) &&
    fixtures.menu &&
    Number.isInteger(fixtures.menu.prep_minutes),
    'FIXTURE_NOT_READY',
  );

  // Reuse the CLOSED order from accepted SIT-003.
  // This does not establish active-order priority denial.

  fixtures.order_id =
    '07c465e0-c832-47f3-b0df-4438cffe1061';

  fixtures.item_id =
    'ec09d6fa-4deb-4f0f-a500-1c009a693d07';

  const order = await get(
    `/api/v1/orders/${fixtures.order_id}`,
    'qa3_admin',
  );

  const item = order.items.find(
    i => i.id === fixtures.item_id,
  );

  check(
    order.status === 'CLOSED' &&
    item?.status === 'SERVED' &&
    typeof item.priority === 'string',
    'HISTORICAL_ORDER_FIXTURE_MISMATCH',
  );

  fixtures.priority = item.priority;

  report.fixture = {
    qa2_table_id: fixtures.qa2_table.id,
    qa3_table_id: fixtures.qa3_table.id,
    menu_id: fixtures.menu.id,
    historical_order_id: fixtures.order_id,
    historical_item_id: fixtures.item_id,
    historical_order_status: order.status,
  };

  baseline = await snapshot();

  pass({
    verified_accounts: accounts.length,
    fixture_owned_by_qa_outlets: true,
    prior_rbac_evidence_verified: true,
    active_priority_fixture: false,
  });

  browser = await chromium.launch({
    headless: true,
  });

  // RW-002: Layout UI guards.

  gate(2);

  const layoutResults = [];

  for (const [account] of accounts) {
    layoutResults.push(await routeGuard(
      account,
      '/admin/layout',
      'TABLE_LAYOUT_MANAGE',
      'S\u01a1 \u0111\u1ed3 nh\u00e0 h\u00e0ng',
      `RW-002_${account}`,
    ));
  }

  pass({
    combinations: layoutResults.length,
    results: layoutResults,
  });

  // RW-003: Menu UI guards.

  gate(3);

  const menuResults = [];

  for (const [account, , outlet] of accounts) {
    if (outlet !== 3) continue;

    menuResults.push(await routeGuard(
      account,
      `/admin/menu/${fixtures.menu.id}/edit`,
      'MENU_WRITE',
      fixtures.menu.name,
      `RW-003_${account}`,
    ));
  }

  pass({
    combinations: menuResults.length,
    results: menuResults,
  });

  // RW-004: Dashboard UI guards.

  gate(4);

  const dashboardResults = [];

  for (const [account] of accounts) {
    dashboardResults.push(
      await dashboardGuard(account),
    );
  }

  pass({
    accounts: dashboardResults.length,

    views_verified: dashboardResults.reduce(
      (sum, r) => sum + r.verified_views.length,
      0,
    ),

    results: dashboardResults,
  });

  console.log('\n===== NEGATIVE WRITE PLAN =====');
  console.log('QA2 table:', fixtures.qa2_table.code);
  console.log('QA3 table:', fixtures.qa3_table.code);
  console.log('QA3 menu:', fixtures.menu.name);
  console.log('Expected PATCH denials: 9');
  console.log('New orders/payments required: 0');
  console.log('Payloads: existing values only');
  console.log('Priority fixture: CLOSED historical order');
  console.log('RFI-LDK-04: not independently verified');

  if (await approve()) {
    await verifyUnchanged();

    check(
      report.snapshots_unchanged &&
      report.audit_unchanged,
      'BASELINE_CHANGED_BEFORE_NEGATIVE_TESTS',
    );

    const q3Path =
      `/api/v1/tables/${fixtures.qa3_table.id}`;

    const q2Path =
      `/api/v1/tables/${fixtures.qa2_table.id}`;

    // RW-005: Role denied layout writes.

    gate(5);

    for (const account of [
      'qa3_waiter',
      'qa3_kitchen',
      'qa3_cashier',
    ]) {
      check(
        !can(account, 'TABLE_LAYOUT_MANAGE'),
        'LAYOUT_WRITE_PERMISSION_CHANGED',
      );

      await deny(
        q3Path,
        account,
        { pos_x: fixtures.qa3_table.pos_x },
        403,
        'LAYOUT_ROLE_DENIAL',
      );
    }

    pass({
      expected_403: 3,
      actual_403: 3,
    });

    // RW-006: Supervisor cannot write foreign tables.

    gate(6);

    await deny(
      q3Path,
      'qa2_admin',
      { seats: fixtures.qa3_table.seats },
      404,
      'QA2_TO_QA3_LAYOUT_DENIAL',
    );

    await deny(
      q2Path,
      'qa3_admin',
      { seats: fixtures.qa2_table.seats },
      404,
      'QA3_TO_QA2_LAYOUT_DENIAL',
    );

    pass({
      both_directions_tested: true,
      expected_404: 2,
      actual_404: 2,
    });

    // RW-007: Unauthorized menu duration changes.

    gate(7);

    for (const account of [
      'qa3_waiter',
      'qa3_kitchen',
      'qa3_cashier',
    ]) {
      check(
        !can(account, 'MENU_WRITE'),
        'MENU_PERMISSION_CHANGED',
      );

      await deny(
        `/api/v1/menu/${fixtures.menu.id}`,
        account,
        { prep_minutes: fixtures.menu.prep_minutes },
        403,
        'MENU_DURATION_ROLE_DENIAL',
      );
    }

    pass({
      expected_403: 3,
      actual_403: 3,
      prep_minutes_payload: fixtures.menu.prep_minutes,
    });

    // RW-008: Kitchen priority authorization.
    // Closed order only: state-independent guard coverage.

    gate(8);

    await deny(
      `/api/v1/orders/${fixtures.order_id}/items/${fixtures.item_id}/priority`,
      'qa3_kitchen',
      { priority: fixtures.priority },
      403,
      'KITCHEN_PRIORITY_DENIAL',
      randomUUID(),
    );

    pass({
      expected_http: 403,
      actual_http: 403,
      required_permission: 'ORDER_WRITE',
      historical_order_only: true,
      active_order_priority_tested: false,
      deadline_write_tested: false,
    });

    // RW-009: Audit and snapshot integrity.

    gate(9);

    await verifyUnchanged();

    check(
      report.snapshots_unchanged &&
      report.audit_unchanged &&
      report.successful_unexpected_writes === 0,
      'NEGATIVE_REQUESTS_CHANGED_DATA',
    );

    pass({
      snapshots_unchanged: true,
      audit_unchanged: true,
      denied_requests: report.negative_requests.length,
      successful_business_writes: 0,
    });

    // RW-010: Evidence and cleanup.

    gate(10);

    await browser.close();

    browser = null;
    report.browser_cleanup = true;

    report.build_after = await version();

    report.build_stable =
      report.build_before === SHA &&
      report.build_after === SHA;

    report.screenshot_manifest_verified =
      report.screenshots.length === 16 &&
      new Set(report.screenshots).size === 16 &&
      report.screenshots.every(name => {
        try {
          return readFileSync(resolve(DIR, name))
            .subarray(0, 8).toString('hex') ===
              '89504e470d0a1a0a';
        } catch {
          return false;
        }
      });

    check(
      report.build_stable &&
      report.screenshot_manifest_verified &&
      report.unexpected_browser_writes === 0 &&
      report.negative_requests.length === 9 &&
      report.negative_requests.every(
        r => r.outcome === 'EXPECTED_DENIAL',
      ),
      'FINAL_GATE_FAILED',
    );

    pass({
      screenshots: 16,
      negative_requests: 9,
      browser_cleanup: true,
      build_stable: true,
    });

    report.status = 'RBAC_UI_WRITE_DENIAL_COMPLETED';

  } else {
    report.status = 'UI_ONLY_COMPLETED';
  }

} catch (e) {
  report.checks[active] = 'FAIL';

  report.status = report.negative_write_attempts > 0
    ? 'STOPPED_RECONCILIATION_REQUIRED'
    : 'STOPPED_BEFORE_NEGATIVE_WRITES';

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

  try {
    await verifyUnchanged();

  } catch {
    report.errors.push({
      reason: 'FINAL_RECONCILIATION_FAILED',
    });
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
    report.status === 'RBAC_UI_WRITE_DENIAL_COMPLETED' &&
    report.passed === 10 &&
    report.failed === 0 &&
    report.blocked === 0 &&
    report.errors.length === 0 &&
    report.build_stable &&
    report.snapshots_unchanged &&
    report.audit_unchanged &&
    report.browser_cleanup &&
    report.screenshot_manifest_verified &&
    report.operator_attested_approval &&
    report.negative_write_attempts === 9 &&
    report.successful_unexpected_writes === 0 &&
    report.unexpected_browser_writes === 0;

  report.coverage = report.accepted
    ? 'STAGING_RBAC_UI_AND_WRITE_DENIAL'
    : report.status === 'UI_ONLY_COMPLETED'
      ? 'UI_ONLY'
      : 'NOT_ACCEPTED';

  report.full_case_candidates = report.accepted
    ? [
      'QA-LAY-013',
      'QA-LAY-014',
      'QA-DASH-016',
    ]
    : [];

  report.partial_cases = ['QA-KDS-017'];

  for (const account of Object.keys(auth)) {
    delete auth[account];
  }

  save();

  console.log(
    '\n===== LDK-07B2 RBAC UI WRITE DENIAL RESULT =====',
  );

  console.log('Status:', report.status);
  console.log('QA SHA:', QA_SHA);
  console.log('Build before:', report.build_before);
  console.log('Build after:', report.build_after);
  console.log('Build stable:', report.build_stable);

  for (const [id, status] of Object.entries(report.checks)) {
    console.log(`${id}: ${status}`);
  }

  console.log('Passed:', report.passed);
  console.log('Failed:', report.failed);
  console.log('Blocked:', report.blocked);

  console.log('Negative write attempts:', report.negative_write_attempts);

  console.log(
    'Expected HTTP 403:',
    report.negative_requests.filter(
      r => r.actual_http === 403,
    ).length,
  );

  console.log(
    'Expected HTTP 404:',
    report.negative_requests.filter(
      r => r.actual_http === 404,
    ).length,
  );

  console.log(
    'Unexpected successful writes:',
    report.successful_unexpected_writes,
  );

  console.log(
    'Unexpected browser writes:',
    report.unexpected_browser_writes,
  );

  console.log('Snapshots unchanged:', report.snapshots_unchanged);
  console.log('Audit unchanged:', report.audit_unchanged);
  console.log('Browser cleanup:', report.browser_cleanup);
  console.log('Screenshots:', report.screenshots.length);
  console.log('Screenshot manifest:', report.screenshot_manifest_verified);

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
      report.status === 'UI_ONLY_COMPLETED' &&
      report.errors.length === 0 &&
      report.build_stable &&
      report.snapshots_unchanged &&
      report.audit_unchanged
    ) ? 0 : 1;
}