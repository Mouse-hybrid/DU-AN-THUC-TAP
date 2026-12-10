import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';

const require = createRequire(
  resolve('qa/automation/Testing_POS/package.json')
);

const { chromium, expect } = require('@playwright/test');

const BASE = 'https://staging.novapos.io.vn';
const BUILD = '9aedf44e5e74bae513e1ff87cd7f7715adfce75f';
const QA_SHA = '72e05a73390c6973889d0f96f1e6c0906a594954';

const OUTLETS = {
  qa2: '24dbd1db-2419-4d53-9826-8a386a363c93',
  qa3: 'bf3373d1-afba-406a-8b5c-edbe5b076a67',
};

const DIR = resolve('evidence/AFG_POS');

mkdirSync(DIR, { recursive: true });

const stamp = new Date().toISOString()
  .replace(/[:.]/g, '-');

const prefix = `LDK14A2V2_LAYOUT_ACCEPTANCE_${stamp}`;
const output = resolve(DIR, `${prefix}.json`);

const report = {
  suite: 'LDK-14A.2 V2 Fixture and UI Isolation',
  qa_sha: QA_SHA,
  expected_sha: BUILD,
  build_before: null,
  build_after: null,
  build_stable: false,
  cases: {
    'QA-LAY-014': 'BLOCKED',
    'QA-LAY-016': 'BLOCKED',
    'QA-LAY-017': 'BLOCKED',
  },
  evidence_review: {},
  ui_isolation: {},
  screenshots: [],
  errors: [],
  limitations: [
    'Historical approval references require independent verification.',
    'QA-LAY-016 covers browser network recovery, not PWA outbox.',
    'QA-LAY-017 uses CDP touch emulation, not physical devices.',
  ],
  login_attempts: 0,
  read_requests: 0,
  unexpected_browser_writes: 0,
  successful_business_writes: 0,
  snapshots_unchanged: false,
  browser_cleanup: false,
  accepted: false,
  full_case_kpi_increment: 0,
};

const auth = {};
let browser;
let baseline;

const files = {
  rbacRead:
    'LDK07B1_RBAC_READONLY_2026-12-09T13-49-54-232Z.json',

  rbacWrite:
    'LDK07B2_RBAC_UI_WRITE_DENIAL_2026-12-09T14-01-37-395Z.json',

  recovery:
    'LDK07C2_LAYOUT_NETWORK_RECOVERY_2026-12-09T14-19-51-257Z.json',

  responsive:
    'LDK07C3_LAYOUT_TOUCH_RESPONSIVE_2026-12-09T14-32-43-494Z.json',
};

function check(ok, reason) {
  if (!ok) throw new Error(reason);
}

function save() {
  writeFileSync(output, JSON.stringify(report, null, 2));
}

function hash(data) {
  return createHash('sha256')
    .update(JSON.stringify(data))
    .digest('hex');
}

function sorted(rows) {
  check(Array.isArray(rows), 'EXPECTED_ARRAY');
  return [...rows].sort(
    (a, b) => String(a.id).localeCompare(String(b.id))
  );
}

function git(args) {
  return execFileSync('git', args, {
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  }).trim();
}

function safeError(e) {
  const msg = String(e?.message || '');

  return /^[A-Z0-9_:-]+$/.test(msg)
    ? msg
    : 'UI_OR_EXECUTION_ASSERTION_FAILED';
}

function historical(key, expectedCount) {
  const path = `evidence/AFG_POS/${files[key]}`;

  // Review immutable committed evidence.

  const raw = git(['show', `${QA_SHA}:${path}`]);
  const j = JSON.parse(raw);

  check(
    j.accepted === true &&
    j.build_before === BUILD &&
    j.build_after === BUILD &&
    j.build_stable === true &&
    j.passed === expectedCount &&
    j.failed === 0 &&
    j.blocked === 0 &&
    j.errors.length === 0 &&
    Object.keys(j.checks).length === expectedCount &&
    Object.values(j.checks).every(x => x === 'PASS'),
    `HISTORICAL_EVIDENCE_INVALID_${key.toUpperCase()}`
  );

  const manifest = j.screenshots || [];

  if (manifest.length) {
    check(
      j.screenshot_manifest_verified === true &&
      new Set(manifest).size === manifest.length,
      'HISTORICAL_SCREENSHOT_MANIFEST_INVALID'
    );

    for (const name of manifest) {
      check(
        /^[A-Za-z0-9_.-]+\.png$/.test(name),
        'HISTORICAL_SCREENSHOT_NAME_INVALID'
      );

      const img = resolve(DIR, name);

      check(existsSync(img), 'HISTORICAL_SCREENSHOT_MISSING');

      check(
        readFileSync(img).subarray(0, 8).toString('hex') ===
          '89504e470d0a1a0a',
        'HISTORICAL_SCREENSHOT_NOT_PNG'
      );

      execFileSync('git', [
        'cat-file',
        '-e',
        `${QA_SHA}:evidence/AFG_POS/${name}`,
      ]);
    }
  }

  report.evidence_review[key] = {
    file: path,
    sha256: createHash('sha256').update(raw).digest('hex'),
    checkpoints: expectedCount,
    screenshots: manifest.length,
    build: j.build_after,
    approval_independently_verified: false,
  };

  return j;
}

async function get(path, role = null, expected = 200) {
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
        Authorization: `Bearer ${auth[role].accessToken}`,
      } : {}),
    },
  });

  check(r.status === expected, `GET_HTTP_${r.status}`);

  return {
    body: expected === 200 ? await r.json() : null,
    total: r.headers.get('X-Total-Count'),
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
  const password = process.env[
    `LDK14A2_${role.toUpperCase()}_PASSWORD`
  ];

  check(password, 'PASSWORD_MISSING');

  report.login_attempts++;

  const r = await fetch(`${BASE}/api/v1/auth/login`, {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(20000),
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      username: `${role}_admin`,
      password,
    }),
  });

  check(r.status === 200, `LOGIN_FAILED_${role}`);

  const data = await r.json();

  check(
    data.access_token &&
    data.staff &&
    Number(data.expires_in_minutes) > 0,
    'LOGIN_SCHEMA_INVALID'
  );

  auth[role] = {
    accessToken: data.access_token,
    expiresAt:
      Date.now() + Number(data.expires_in_minutes) * 60000,
    staff: data.staff,
  };

  const me = (await get('/api/v1/auth/me', role)).body;

  check(
    me.role === 'SUPERVISOR' &&
    me.outlet_id === OUTLETS[role] &&
    me.permissions.includes('TABLE_LAYOUT_MANAGE') &&
    me.permissions.includes('AUDIT_READ'),
    'SUPERVISOR_SCOPE_MISMATCH'
  );

  auth[role].permissions = me.permissions;
}

async function inventory(role) {
  const tables = sorted(
    (await get('/api/v1/tables', role)).body
  );

  const areas = sorted(
    (await get('/api/v1/areas?active_only=true', role)).body
  );

  const allAreas = sorted(
    (await get('/api/v1/areas?active_only=false', role)).body
  );

  check(
    hash(areas.map(a => a.id)) ===
    hash(allAreas.filter(a => a.is_active).map(a => a.id)),
    'ACTIVE_AREA_FILTER_MISMATCH'
  );

  const params = new URLSearchParams({
    action: 'TABLE_UPDATED',
    limit: '1',
  });

  const audit = await get(
    `/api/v1/audit-logs?${params}`,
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
    all_areas: allAreas,
    audit_count: Number(audit.total),
  };
}

async function snapshot() {
  return {
    qa2: await inventory('qa2'),
    qa3: await inventory('qa3'),
  };
}

async function shot(page, label) {
  const filename = `${prefix}_${label}.png`;

  await page.screenshot({
    path: resolve(DIR, filename),
    fullPage: true,
    animations: 'disabled',
  });

  report.screenshots.push(filename);
  save();
}

async function verifyLayout(role, own) {
  const a = auth[role];

  const context = await browser.newContext({
    viewport: {
      width: 1366,
      height: 900,
    },
    timezoneId: 'Asia/Ho_Chi_Minh',
    serviceWorkers: 'block',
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
            permissions,
          })
        );
      },
      {
        origin: BASE,
        stored: {
          accessToken: a.accessToken,
          expiresAt: a.expiresAt,
          staff: a.staff,
        },
        permissions: a.permissions,
      }
    );

    await context.route('**/*', async route => {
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

    await page.goto(`${BASE}/admin/layout`, {
      waitUntil: 'domcontentloaded',
    });

    await expect(page.getByRole('heading', {
      name: 'S\u01a1 \u0111\u1ed3 nh\u00e0 h\u00e0ng',
      exact: true,
    })).toBeVisible({ timeout: 15000 });

    await expect(
      page.locator('.nova-layout-workspace')
    ).toBeVisible({ timeout: 15000 });

    const tabs = page.locator(
      '[role="tab"][data-drop^="area:"]'
    );

    await expect(tabs).toHaveCount(own.areas.length);

    const actualIds = await tabs.evaluateAll(
      nodes => nodes.map(
        node => node.getAttribute('data-drop').slice(5)
      ).sort()
    );

    const expectedIds = own.areas
      .map(area => area.id).sort();

    check(
      hash(actualIds) === hash(expectedIds),
      'UI_AREA_SCOPE_MISMATCH'
    );

    const unplaced = own.tables.filter(
      t => !t.area_id || t.pos_x == null || t.pos_y == null
    );

    const tray = page.getByRole('region', {
      name: 'B\u00e0n ch\u01b0a x\u1ebfp ch\u1ed7',
    });

    const trayTables = tray.locator(
      'button.nova-layout-table'
    );

    await expect(trayTables).toHaveCount(unplaced.length);

    async function verifyCodes(locator, expected) {
      await expect(locator).toHaveCount(expected.length);

      const labels = await locator.evaluateAll(
        nodes => nodes.map(
          n => n.getAttribute('aria-label') || ''
        )
      );

      for (const row of expected) {
        check(
          labels.filter(
            label => label.includes(` ${row.code},`)
          ).length === 1,
          'UI_TABLE_CODE_MISMATCH'
        );
      }
    }

    await verifyCodes(trayTables, unplaced);

    if (own.areas.length === 0) {
      await expect(
        page.locator('.nova-layout-scroll')
          .locator('.nova-readonly-note')
      ).toContainText(
        'Ch\u01b0a c\u00f3 t\u1ea7ng n\u00e0o'
      );

      await expect(
        page.locator('.nova-layout-canvas')
      ).toHaveCount(0);

      await shot(page, `${role}_EMPTY_AREAS`);
    }

    let areasChecked = 0;
    let placedTablesChecked = 0;

    for (const area of own.areas) {
      const placed = own.tables.filter(
        t =>
          t.area_id === area.id &&
          t.pos_x != null &&
          t.pos_y != null
      );

      // Only visit areas containing tables.
      // All area IDs were already checked above.

      // Verify every active area, including empty areas.

      const tab = page.locator(
        `[role="tab"][data-drop="area:${area.id}"]`
      );

      if (
        await tab.getAttribute('aria-selected') !== 'true'
      ) {
        await tab.click();
      }

      await expect(tab).toHaveAttribute(
        'aria-selected', 'true'
      );

      const canvas = page.locator(
        '.nova-layout-canvas[data-drop="canvas"]'
      );

      await expect(canvas).toBeVisible();

      await verifyCodes(
        canvas.locator('.nova-layout-table--placed'),
        placed
      );

      areasChecked++;
      placedTablesChecked += placed.length;

      await shot(
        page,
        `${role}_AREA_${areasChecked}`
      );
    }

    check(
      placedTablesChecked + unplaced.length === own.tables.length,
      'UI_INVENTORY_INCOMPLETE'
    );

    await shot(page, `${role}_FINAL`);

    return {
      area_ids_verified: actualIds.length,
      areas_checked: areasChecked,
      placed_tables_verified: placedTablesChecked,
      unplaced_tables_verified: unplaced.length,
      empty_area_state_verified: own.areas.length === 0,
      foreign_inventory_visible: false,
      ui_inventory_matches_api: true,
    };

  } finally {
    await context.close();
  }
}

async function runCase(id, fn) {
  try {
    await fn();
    report.cases[id] = 'TECHNICAL_PASS';
  } catch (e) {
    report.cases[id] = 'REVIEW_REQUIRED';

    report.errors.push({
      testcase: id,
      reason: safeError(e),
    });
  }

  console.log(`${id}: ${report.cases[id]}`);
  save();
}

try {
  check(
    git(['branch', '--show-current']) === 'ONLY_TESTING' &&
    git(['rev-parse', 'HEAD']) === QA_SHA,
    'QA_SOURCE_CHANGED'
  );

  report.build_before = await version();

  // ======================================================
  // QA-LAY-016: review full network recovery evidence.
  // ======================================================

  await runCase('QA-LAY-016', async () => {
    const j = historical('recovery', 8);
    const o = j.observations;

    check(
      o['LR-003'].request_forwarded === false &&
      o['LR-003'].warning_verified === true &&
      o['LR-003'].automatic_get_verified === true &&
      o['LR-003'].original_position_preserved === true &&
      o['LR-003'].audit_delta === 0 &&
      o['LR-003'].blind_retry_observed === false,
      'BEFORE_UPSTREAM_RECOVERY_INVALID'
    );

    check(
      o['LR-004'].upstream_http === 200 &&
      o['LR-004'].client_received_response === false &&
      o['LR-004'].warning_verified === true &&
      o['LR-004'].automatic_get_verified === true &&
      o['LR-004'].server_position_preserved === true &&
      o['LR-004'].ui_api_consistent === true &&
      o['LR-004'].manual_reload === false &&
      o['LR-004'].blind_retry_observed === false,
      'AFTER_UPSTREAM_RECOVERY_INVALID'
    );

    check(
      o['LR-005'].duplicate_table_records === 0 &&
      o['LR-006'].independent_context === true &&
      o['LR-008'].audit_delta === 2 &&
      j.layout_restored === true &&
      j.snapshots_unchanged === true &&
      j.browser_cleanup === true &&
      j.unexpected_browser_writes === 0,
      'RECOVERY_CLEANUP_INVALID'
    );

    report.evidence_review.recovery.full_expected_review = true;
  });

  // ======================================================
  // QA-LAY-017: review full responsive evidence.
  // ======================================================

  await runCase('QA-LAY-017', async () => {
    const j = historical('responsive', 10);
    const o = j.observations;

    const mobile = o['LT-002'];
    const tablet = o['LT-005'];

    check(
      mobile.viewport.width === 375 &&
      mobile.viewport.height === 812 &&
      mobile.selection.selected === true &&
      mobile.selection.accidental_edit_dialog === false &&
      mobile.scrolling.actual_scroll_verified === true &&
      mobile.scrolling.trusted_touch_verified === true &&
      mobile.scrolling.unintended_write === false,
      'MOBILE_TOUCH_INVALID'
    );

    check(
      tablet.viewport.width === 768 &&
      tablet.viewport.height === 1024 &&
      tablet.selection.selected === true &&
      tablet.selection.accidental_edit_dialog === false &&
      tablet.scrolling.actual_scroll_verified === true &&
      tablet.scrolling.trusted_touch_verified === true &&
      tablet.scrolling.unintended_write === false,
      'TABLET_TOUCH_INVALID'
    );

    check(
      o['LT-003'].trusted_pointer === true &&
      o['LT-003'].reload_persisted === true &&
      o['LT-006'].trusted_pointer === true &&
      o['LT-006'].reload_persisted === true &&
      o['LT-008'].profile === 'desktop' &&
      o['LT-008'].original_restored === true &&
      o['LT-009'].coordinate_conversions === 6 &&
      o['LT-009'].touch_drags === 4 &&
      o['LT-009'].mouse_drags === 2 &&
      o['LT-010'].successful_layout_patches === 6 &&
      o['LT-010'].audit_delta === 6 &&
      j.layout_restored === true &&
      j.snapshots_unchanged === true &&
      j.browser_cleanup === true &&
      j.unexpected_browser_writes === 0,
      'RESPONSIVE_ACCEPTANCE_INVALID'
    );

    report.evidence_review.responsive.full_expected_review = true;
  });

  // ======================================================
  // QA-LAY-014: historical API denials + fresh UI isolation.
  // ======================================================

  await runCase('QA-LAY-014', async () => {
    const read = historical('rbacRead', 10);
    const write = historical('rbacWrite', 10);

    check(
      read.observations['RB-007']
        .both_outlet_directions_tested === true &&
      read.observations['RB-007']
        .denied_foreign_table_details === 10 &&
      read.observations['RB-008']
        .foreign_tables_returned === 0 &&
      read.snapshots_unchanged === true &&
      write.observations['RW-006']
        .both_directions_tested === true &&
      write.observations['RW-006'].actual_404 === 2 &&
      write.successful_unexpected_writes === 0 &&
      write.snapshots_unchanged === true &&
      write.audit_unchanged === true,
      'HISTORICAL_ISOLATION_INVALID'
    );

    await login('qa2');
    await login('qa3');

    baseline = await snapshot();

    report.fixture_diagnostics = {};
    report.fresh_foreign_read_denials = {
      qa2_to_qa3: 0,
      qa3_to_qa2: 0,
    };

    for (const role of ['qa2', 'qa3']) {
      const own = baseline[role];

      report.fixture_diagnostics[role] = {
        outlet_id: OUTLETS[role],
        tables: own.tables.length,
        active_areas: own.areas.length,
        all_areas: own.all_areas.length,
        inactive_areas: own.all_areas.filter(
          a => !a.is_active
        ).length,
        placed_tables: own.tables.filter(t =>
          t.area_id && t.pos_x != null && t.pos_y != null
        ).length,
        unplaced_tables: own.tables.filter(t =>
          !t.area_id || t.pos_x == null || t.pos_y == null
        ).length,
        tables_without_active_area: own.tables.filter(t =>
          t.area_id &&
          t.pos_x != null &&
          t.pos_y != null &&
          !own.areas.some(a => a.id === t.area_id)
        ).length,
        available_tables: own.tables.filter(
          t => t.status === 'AVAILABLE'
        ).length,
      };
    }

    console.log(
      'Fixture diagnostics:',
      JSON.stringify(report.fixture_diagnostics, null, 2)
    );

    save();

    for (const role of ['qa2', 'qa3']) {
      const own = baseline[role];
      const other = baseline[
        role === 'qa2' ? 'qa3' : 'qa2'
      ];

      // An empty outlet is a supported UI state.
      // Fixture sufficiency is evaluated after UI checks.
      check(
        Array.isArray(own.tables) &&
        Array.isArray(own.areas),
        'QA_INVENTORY_SCHEMA_INVALID'
      );

      check(
        own.tables.every(t =>
          !other.tables.some(f => f.id === t.id)
        ) &&
        own.areas.every(a =>
          !other.areas.some(f => f.id === a.id)
        ),
        'CROSS_OUTLET_ID_LEAK'
      );

      // Fresh read denial in both directions.

      for (const foreign of other.tables) {
        await get(
          `/api/v1/tables/${foreign.id}`,
          role,
          404
        );

        const direction = role === 'qa2'
          ? 'qa2_to_qa3'
          : 'qa3_to_qa2';

        report.fresh_foreign_read_denials[direction]++;
      }
    }

    browser = await chromium.launch({
      headless: true,
    });

    for (const role of ['qa2', 'qa3']) {
      report.ui_isolation[role] = await verifyLayout(
        role,
        baseline[role]
      );
    }

    const after = await snapshot();

    report.snapshots_unchanged =
      hash(after) === hash(baseline);

    check(
      report.snapshots_unchanged &&
      report.unexpected_browser_writes === 0,
      'ISOLATION_SNAPSHOT_CHANGED'
    );

    const d = report.fresh_foreign_read_denials;

    report.two_direction_fixture_sufficient =
      baseline.qa2.tables.length > 0 &&
      baseline.qa3.tables.length > 0 &&
      d.qa2_to_qa3 > 0 &&
      d.qa3_to_qa2 > 0;

    // Empty-state coverage alone cannot replace
    // a two-direction cross-outlet object test.

    check(
      report.two_direction_fixture_sufficient,
      'BLOCKED_CROSS_OUTLET_FIXTURE_INSUFFICIENT'
    );
  });

} catch (e) {
  report.errors.push({
    reason: safeError(e),
  });

} finally {
  try {
    if (browser) await browser.close();
    report.browser_cleanup = true;
  } catch {
    report.errors.push({
      reason: 'BROWSER_CLEANUP_FAILED',
    });
  }

  if (baseline) {
    try {
      report.snapshots_unchanged =
        hash(await snapshot()) === hash(baseline);
    } catch {
      report.errors.push({
        reason: 'FINAL_RECONCILIATION_FAILED',
      });
    }
  }

  try {
    report.build_after = await version();

    report.build_stable =
      report.build_before === BUILD &&
      report.build_after === BUILD;
  } catch {
    report.errors.push({
      reason: 'FINAL_BUILD_CHECK_FAILED',
    });
  }

  report.screenshot_manifest_verified =
    report.screenshots.length >= 2 &&
    new Set(report.screenshots).size ===
      report.screenshots.length &&
    report.screenshots.every(name =>
      readFileSync(resolve(DIR, name))
        .subarray(0, 8).toString('hex') ===
          '89504e470d0a1a0a'
    );

  report.technical_passed = Object.values(report.cases)
    .filter(x => x === 'TECHNICAL_PASS').length;

  report.accepted =
    report.technical_passed === 3 &&
    report.errors.length === 0 &&
    report.build_stable &&
    report.browser_cleanup &&
    report.snapshots_unchanged &&
    report.screenshot_manifest_verified &&
    report.unexpected_browser_writes === 0 &&
    report.successful_business_writes === 0;

  report.formal_approval = 'REVIEW_REQUIRED';

  for (const key of Object.keys(auth)) {
    delete auth[key];
  }

  save();

  console.log('\n===== LDK-14A.2 V2 LAYOUT ACCEPTANCE RESULT =====');

  console.log('QA SHA:', QA_SHA);
  console.log('Build stable:', report.build_stable);

  console.log(
    'Case results:',
    JSON.stringify(report.cases, null, 2)
  );

  console.log(
    'Technical passed:',
    `${report.technical_passed}/3`
  );

  console.log(
    'UI isolation:',
    JSON.stringify(report.ui_isolation, null, 2)
  );

  console.log(
    'Historical evidence:',
    JSON.stringify(report.evidence_review, null, 2)
  );

  console.log('Snapshots unchanged:', report.snapshots_unchanged);
  console.log('Browser cleanup:', report.browser_cleanup);
  console.log('Screenshots:', report.screenshots.length);
  console.log('Unexpected browser writes:', report.unexpected_browser_writes);
  console.log('Successful business writes: 0');
  console.log('Formal approval:', report.formal_approval);
  console.log(
    'Fixture diagnostics:',
    JSON.stringify(report.fixture_diagnostics || {}, null, 2)
  );

  console.log(
    'Fresh foreign read denials:',
    JSON.stringify(report.fresh_foreign_read_denials || {})
  );

  console.log(
    'Two-direction fixture sufficient:',
    report.two_direction_fixture_sufficient === true
  );

  console.log('Full-case KPI increment: 0');
  console.log('Accepted:', report.accepted);
  console.log('Errors:', JSON.stringify(report.errors, null, 2));
  console.log('Evidence:', output);

  process.exitCode = report.accepted ? 0 : 1;
}