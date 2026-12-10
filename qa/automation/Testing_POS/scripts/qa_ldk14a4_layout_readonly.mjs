import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';

const BASE = 'https://staging.novapos.io.vn';
const BUILD = '9aedf44e5e74bae513e1ff87cd7f7715adfce75f';
const BASELINE = '5f60615a98ce2620a09b99edeef3ad752f282f2e';

const git = (...args) =>
  execFileSync('git', args, {
    encoding: 'utf8'
  }).trim();

const root = git('rev-parse', '--show-toplevel');

const require = createRequire(
  resolve(root, 'qa/automation/Testing_POS/package.json')
);

const { chromium, expect } = require('@playwright/test');

const dir = resolve(root, 'evidence/AFG_POS');
mkdirSync(dir, { recursive: true });

const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const prefix = `LDK14A4_LAYOUT_READONLY_${stamp}`;
const output = resolve(dir, `${prefix}.json`);

const report = {
  suite: 'LDK-14A.4 Remaining Layout - read only',
  qa_sha: null,
  expected_build: BUILD,
  build_before: null,
  build_after: null,
  build_stable: false,
  checks: {},
  outlets: {},
  screenshots: [],
  read_requests: 0,
  login_attempts: 0,
  business_write_attempts: 0,
  blocked_browser_writes: 0,
  successful_business_writes: 0,
  errors: [],
  accepted: false,
  full_case_kpi_increment: 0,
  limitations: [
    'Read-only checks do not prove mutation validation.',
    'Historical QA-LAY-009 and QA-LAY-015 findings not reproduced.',
    'Formal acceptance and RFI remain subject to review.',
    'Physical device and visual screenshot sign-off not covered.'
  ]
};

const roles = {
  qa2: '24dbd1db-2419-4d53-9826-8a386a363c93',
  qa3: 'bf3373d1-afba-406a-8b5c-edbe5b076a67'
};

const auth = {};

const allowed = {
  RECT: [2, 4, 6, 8, 10, 12],
  ROUND: [2, 4, 6, 8, 10, 12],
  BOOTH: [2, 4, 6],
  STOOL: [1]
};

function check(ok, code) {
  if (!ok) throw new Error(code);
}

function pass(name) {
  report.checks[name] = 'PASS';
  console.log(`[PASS] ${name}`);
  save();
}

function save() {
  writeFileSync(
    output,
    JSON.stringify(report, null, 2) + '\n'
  );
}

function sorted(rows) {
  check(Array.isArray(rows), 'EXPECTED_ARRAY');

  return [...rows].sort(
    (a, b) => String(a.id).localeCompare(String(b.id))
  );
}

const ids = rows => rows.map(r => r.id).sort();

async function get(path, role) {
  report.read_requests++;

  const url = new URL(path, BASE);

  check(url.origin === BASE, 'FOREIGN_ORIGIN');

  const r = await fetch(url, {
    method: 'GET',
    redirect: 'error',
    signal: AbortSignal.timeout(20000),
    headers: {
      Accept: 'application/json',
      ...(role ? {
        Authorization: `Bearer ${auth[role].accessToken}`
      } : {})
    }
  });

  check(r.status === 200, `GET_HTTP_${r.status}`);

  return {
    body: await r.json(),
    total: r.headers.get('X-Total-Count')
  };
}

async function version() {
  const v = (await get('/version')).body;

  check(
    v.environment === 'staging' &&
    v.commit === BUILD,
    'BUILD_CHANGED'
  );

  return v.commit;
}

async function login(role) {
  const password =
    process.env[`LDK14A2_${role.toUpperCase()}_PASSWORD`];

  check(password, 'PASSWORD_MISSING');

  report.login_attempts++;

  const r = await fetch(`${BASE}/api/v1/auth/login`, {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(20000),
    headers: {
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      username: `${role}_admin`,
      password
    })
  });

  check(r.status === 200, `LOGIN_HTTP_${r.status}`);

  const d = await r.json();

  check(
    d.access_token &&
    d.staff &&
    Number(d.expires_in_minutes) > 0,
    'LOGIN_SCHEMA_INVALID'
  );

  auth[role] = {
    accessToken: d.access_token,
    expiresAt:
      Date.now() + Number(d.expires_in_minutes) * 60000,
    staff: d.staff
  };

  const me = (await get('/api/v1/auth/me', role)).body;

  check(
    me.role === 'SUPERVISOR' &&
    me.outlet_id === roles[role] &&
    me.permissions?.includes('TABLE_LAYOUT_MANAGE') &&
    me.permissions?.includes('AUDIT_READ'),
    'ROLE_SCOPE_MISMATCH'
  );

  auth[role].permissions = me.permissions;

  console.log(`[LOGIN] ${role}: OK`);
}

async function snapshot(role) {
  const tables = sorted(
    (await get('/api/v1/tables', role)).body
  );

  const areas = sorted(
    (await get('/api/v1/areas?active_only=true', role)).body
  );

  const all = sorted(
    (await get('/api/v1/areas?active_only=false', role)).body
  );

  const audit = await get(
    '/api/v1/audit-logs?action=TABLE_UPDATED&limit=1',
    role
  );

  check(
    audit.total !== null &&
    Number.isInteger(Number(audit.total)),
    'AUDIT_COUNT_INVALID'
  );

  return {
    tables,
    areas,
    all,
    audit_count: Number(audit.total)
  };
}

function verifyInventory(s) {
  const { tables, areas, all } = s;

  for (const rows of [tables, areas, all]) {
    check(
      rows.every(
        r => typeof r.id === 'string' && r.id.length > 0
      ),
      'MISSING_ID'
    );

    check(
      new Set(ids(rows)).size === rows.length,
      'DUPLICATE_ID'
    );
  }

  check(
    tables.every(
      t => typeof t.code === 'string' && t.code.length > 0
    ),
    'MISSING_CODE'
  );

  check(
    new Set(tables.map(t => t.code)).size === tables.length,
    'DUPLICATE_CODE'
  );

  assert.deepEqual(
    ids(areas),
    ids(all.filter(a => a.is_active)),
    'ACTIVE_AREA_FILTER_MISMATCH'
  );

  check(
    tables.every(
      t => !t.area_id || areas.some(a => a.id === t.area_id)
    ),
    'AREA_REFERENCE_MISSING'
  );

  check(
    tables.every(
      t => (t.pos_x == null) === (t.pos_y == null)
    ),
    'PARTIAL_COORDINATE'
  );

  check(
    tables.every(
      t => allowed[t.shape]?.includes(t.seats)
    ),
    'INVALID_SHAPE_CAPACITY'
  );

  return {
    table_count: tables.length,
    area_count: areas.length,
    unplaced_count: tables.filter(
      t => !t.area_id || t.pos_x == null || t.pos_y == null
    ).length,
    capacity_checked: tables.length,
    duplicate_ids: 0,
    duplicate_codes: 0,
    missing_ids: 0
  };
}

async function shot(page, label) {
  const name = `${prefix}_${label}.png`;

  await page.screenshot({
    path: resolve(dir, name),
    fullPage: true,
    animations: 'disabled'
  });

  report.screenshots.push(name);
  save();
}

async function ui(browser, role, s) {
  const a = auth[role];

  const context = await browser.newContext({
    viewport: {
      width: 1366,
      height: 900
    },
    timezoneId: 'Asia/Ho_Chi_Minh',
    serviceWorkers: 'block'
  });

  try {
    await context.addInitScript(
      ({ origin, stored, permissions }) => {
        if (location.origin !== origin) return;

        localStorage.setItem(
          'pos_auth',
          JSON.stringify(stored)
        );

        localStorage.setItem(
          'pos_permissions',
          JSON.stringify({
            token: stored.accessToken,
            permissions
          })
        );
      },
      {
        origin: BASE,
        stored: {
          accessToken: a.accessToken,
          expiresAt: a.expiresAt,
          staff: a.staff
        },
        permissions: a.permissions
      }
    );

    // Hard guard: block all browser write requests.
    await context.route('**/*', route => {
      const req = route.request();

      if (!['GET', 'HEAD'].includes(req.method())) {
        report.blocked_browser_writes++;
        return route.abort();
      }

      if (new URL(req.url()).origin !== BASE) {
        return route.abort();
      }

      return route.continue();
    });

    const page = await context.newPage();

    await page.goto(`${BASE}/admin/layout`, {
      waitUntil: 'domcontentloaded'
    });

    await expect(
      page.getByRole('heading', {
        name: 'Sơ đồ nhà hàng',
        exact: true
      })
    ).toBeVisible({ timeout: 15000 });

    await expect(
      page.locator('.nova-layout-workspace')
    ).toBeVisible({ timeout: 15000 });

    const tabs = page.locator(
      '[role="tab"][data-drop^="area:"]'
    );

    await expect(tabs).toHaveCount(s.areas.length);

    assert.deepEqual(
      await tabs.evaluateAll(
        ns => ns.map(
          n => n.getAttribute('data-drop').slice(5)
        ).sort()
      ),
      ids(s.areas),
      'UI_AREA_ID_MISMATCH'
    );

    async function verifyCodes(locator, rows) {
      await expect(locator).toHaveCount(rows.length);

      const labels = await locator.evaluateAll(
        ns => ns.map(
          n => n.getAttribute('aria-label') || ''
        )
      );

      for (const t of rows) {
        check(
          labels.filter(
            l => l.includes(` ${t.code},`)
          ).length === 1,
          'UI_TABLE_CODE_MISMATCH'
        );
      }
    }

    const unplaced = s.tables.filter(
      t => !t.area_id || t.pos_x == null || t.pos_y == null
    );

    await verifyCodes(
      page.getByRole('region', {
        name: 'Bàn chưa xếp chỗ'
      }).locator('button.nova-layout-table'),
      unplaced
    );

    let count = unplaced.length;
    let index = 0;

    if (s.areas.length === 0) {
      await expect(
        page.locator('.nova-layout-canvas')
      ).toHaveCount(0);

      await shot(page, `${role}_EMPTY_AREAS`);
    }

    for (const area of s.areas) {
      const tab = page.locator(
        `[role="tab"][data-drop="area:${area.id}"]`
      );

      if (await tab.getAttribute('aria-selected') !== 'true') {
        await tab.click();
      }

      await expect(tab).toHaveAttribute(
        'aria-selected',
        'true'
      );

      const rows = s.tables.filter(
        t =>
          t.area_id === area.id &&
          t.pos_x != null &&
          t.pos_y != null
      );

      const canvas = page.locator(
        '.nova-layout-canvas[data-drop="canvas"]'
      );

      await expect(canvas).toBeVisible();

      await verifyCodes(
        canvas.locator('.nova-layout-table--placed'),
        rows
      );

      count += rows.length;

      await shot(page, `${role}_AREA_${++index}`);
    }

    check(
      count === s.tables.length,
      'UI_INVENTORY_INCOMPLETE'
    );

    await shot(page, `${role}_FINAL`);

    console.log(`[UI] ${role}: ${count} tables verified`);

    return count;
  }
  finally {
    await context.close();
  }
}

let browser;
let before;

try {
  report.qa_sha = git('rev-parse', 'HEAD');

  check(
    report.qa_sha === BASELINE &&
    git('branch', '--show-current') === 'ONLY_TESTING',
    'QA_BASELINE_MISMATCH'
  );

  pass('baseline');

  report.build_before = await version();
  pass('build_before');

  for (const role of Object.keys(roles)) {
    await login(role);
  }

  pass('scope');

  before = {};

  for (const role of Object.keys(roles)) {
    before[role] = await snapshot(role);

    report.outlets[role] =
      verifyInventory(before[role]);

    console.log(
      `[INVENTORY] ${role}: ` +
      `${report.outlets[role].table_count} tables, ` +
      `${report.outlets[role].area_count} areas`
    );
  }

  check(
    before.qa3.tables.length > 0,
    'QA3_FIXTURE_EMPTY'
  );

  check(
    !before.qa2.tables.some(
      t => before.qa3.tables.some(u => u.id === t.id)
    ),
    'CROSS_OUTLET_TABLE_ID'
  );

  check(
    !before.qa2.areas.some(
      a => before.qa3.areas.some(b => b.id === a.id)
    ),
    'CROSS_OUTLET_AREA_ID'
  );

  pass('inventory');
  pass('capacity');

  browser = await chromium.launch({
    headless: true
  });

  for (const role of Object.keys(roles)) {
    report.outlets[role].ui_tables_verified =
      await ui(browser, role, before[role]);
  }

  pass('ui_mapping');

  for (const role of Object.keys(roles)) {
    assert.deepEqual(
      await snapshot(role),
      before[role],
      'SNAPSHOT_CHANGED'
    );
  }

  report.snapshots_unchanged = true;

  pass('snapshot');

  report.build_after = await version();

  report.build_stable =
    report.build_before === report.build_after;

  check(report.build_stable, 'BUILD_CHANGED');

  pass('build_after');

  check(
    report.blocked_browser_writes === 0,
    'UNEXPECTED_BROWSER_WRITE_BLOCKED'
  );

  pass('write_guard');

  report.accepted = true;
}
catch (e) {
  report.errors.push(
    /^[A-Z0-9_:-]+$/.test(String(e.message))
      ? e.message
      : 'ASSERTION_OR_EXECUTION_FAILED'
  );

  report.accepted = false;
  process.exitCode = 1;
}
finally {
  if (browser) {
    try {
      await browser.close();
      report.browser_cleanup = true;
    }
    catch {
      report.browser_cleanup = false;
      report.accepted = false;
      report.errors.push('BROWSER_CLEANUP_FAILED');
      process.exitCode = 1;
    }
  }

  save();

  console.log('\n===== LDK-14A.4 EXECUTE RESULT =====');

  console.log(JSON.stringify({
    status: report.accepted
      ? 'READONLY_COMPLETED'
      : 'READONLY_REVIEW_REQUIRED',
    qa_sha: report.qa_sha,
    build_before: report.build_before,
    build_after: report.build_after,
    build_stable: report.build_stable,
    checkpoints_passed: Object.values(report.checks)
      .filter(v => v === 'PASS').length,
    checkpoints_expected: 9,
    checks: report.checks,
    outlets: report.outlets,
    screenshots: report.screenshots.length,
    read_requests: report.read_requests,
    login_attempts: report.login_attempts,
    snapshots_unchanged: report.snapshots_unchanged ?? false,
    browser_cleanup: report.browser_cleanup ?? false,
    errors: report.errors,
    accepted: report.accepted,
    business_writes: 0,
    blocked_browser_writes: report.blocked_browser_writes,
    full_case_kpi_increment: 0,
    evidence: output
  }, null, 2));
}