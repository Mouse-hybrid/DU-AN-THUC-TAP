import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import {
  mkdirSync,
  writeFileSync,
  readFileSync
} from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';

const BASE = 'https://staging.novapos.io.vn';
const BUILD = '9aedf44e5e74bae513e1ff87cd7f7715adfce75f';
const QA = 'b02e17b9ba2a6371b49514df5cc480bb9d8d77d9';

const QA2 = '24dbd1db-2419-4d53-9826-8a386a363c93';
const QA3 = 'bf3373d1-afba-406a-8b5c-edbe5b076a67';

const git = (...args) => execFileSync('git', args, {
  encoding: 'utf8',
  maxBuffer: 32 * 1024 * 1024
}).trim();

const require = createRequire(resolve(
  'qa/automation/Testing_POS/package.json'
));

const { chromium, expect } = require('@playwright/test');

const DIR = resolve('evidence/AFG_POS');
mkdirSync(DIR, { recursive: true });

const stamp = process.env.LDK14C_RUN_ID;
if (!/^[A-Za-z0-9-]+$/.test(stamp || '')) {
  throw new Error('INVALID_RUN_ID');
}

const prefix = `LDK14C_KDS_READONLY_${stamp}`;
const output = resolve(DIR, `${prefix}.json`);

const report = {
  suite: 'LDK-14C KDS Core',
  qa_sha: QA,
  expected_build: BUILD,
  build_before: null,
  build_after: null,
  build_stable: false,
  checks: {},
  historical_evidence: [],
  historical_checks_reused: 0,
  screenshots: [],
  observations: {},
  errors: [],
  login_attempts: 0,
  read_requests: 0,
  business_write_attempts: 0,
  successful_business_writes: 0,
  blocked_browser_writes: 0,
  snapshots_unchanged: false,
  browser_cleanup: false,
  full_case_kpi_increment: 0,
  accepted: false,
  limitations: [
    'Historical checks include overlapping test coverage.',
    'Older backend XML is supplementary evidence.',
    'Local mock UI is not equivalent to live staging.',
    'Empty live queue cannot prove nonempty lifecycle behavior.',
    'Priority header contract review remains open.',
    'Timer rounding and client clock review remain open.',
    'QA-KDS-009 and QA-KDS-020 remain partial.',
    'No physical device or visual screenshot sign-off.',
    'Formal KPI requires workbook reconciliation.'
  ]
};

const auth = {};

function check(ok, reason) {
  if (!ok) throw new Error(reason);
}

function save() {
  writeFileSync(output, JSON.stringify(report, null, 2) + '\n');
}

function pass(name) {
  report.checks[name] = 'PASS';
  console.log(`[PASS] ${name}`);
  save();
}

function historical(name) {
  const raw = execFileSync(
    'git',
    ['show', `${QA}:evidence/AFG_POS/${name}`],
    { maxBuffer: 32 * 1024 * 1024 }
  );

  let data;

  if (raw[0] === 255 && raw[1] === 254) {
    data = raw.toString('utf16le');
  } else {
    data = raw.toString('utf8');
  }

  return {
    data: data.replace(/^\uFEFF/, ''),
    sha256: createHash('sha256').update(raw).digest('hex')
  };
}

function reuse() {
  const json = [
    ['LDK_KDS_STAGING_FUNCTIONAL_V2_2026-12-09T15-44-17-517Z.json', 23, 'staging'],
    ['LDK_KDS_GROUP_REGRESSION_2026-12-09T15-47-48-457Z.json', 8, 'mock'],
    ['LDK_KDS_TIMER_REGRESSION_2026-12-09T15-47-54-901Z.json', 13, 'mock'],
    ['LDK12B4V2_KDS_RESPONSIVE_ALLERGY_2026-12-09T16-37-28-392Z.json', 9, 'mock']
  ];

  for (const [name, count, scope] of json) {
    const raw = historical(name);
    const j = JSON.parse(raw.data);

    check(j.accepted === true, 'HISTORICAL_NOT_ACCEPTED');

    if (scope === 'staging') {
      check(
        j.build_before === BUILD &&
        j.build_after === BUILD &&
        j.build_stable === true &&
        j.cleanup === 'PASS' &&
        j.acceptance_gate_passed === count &&
        j.acceptance_gate_failed === 0 &&
        j.computed_accepted === true &&
        Object.keys(j.acceptance_gates).length === count &&
        Object.values(j.acceptance_gates).every(v => v === true),
        'STAGING_HISTORY_INVALID'
      );
    } else {
      check(
        j.source_sha === BUILD &&
        j.source_stable === true &&
        j.cleanup === true &&
        j.staging_mutations === 0 &&
        j.passed === count &&
        j.failed === 0 &&
        j.blocked === 0 &&
        Object.keys(j.results).length === count &&
        Object.values(j.results).every(v => v === 'PASS'),
        'MOCK_HISTORY_INVALID'
      );
    }

    report.historical_evidence.push({
      file: name,
      sha256: raw.sha256,
      checks: count,
      scope
    });

    report.historical_checks_reused += count;
  }

  const xml = [
    ['LDK12B2_KDS_PRIORITY_2026-12-09T16-27-04-638Z.xml', 13],
    ['LDK11B_KDS_PLAN_2026-12-09T16-10-35-998Z.xml', 26],
    ['LDK_KDS_RECOVERY_RBAC_20261209-105342.xml', 6],
    ['LDK_KDS_SLA_BACKEND_20261209-104134.xml', 35],
    ['LDK_KDS_ETA_BACKEND_20261209-100731.xml', 38],
    ['LDK_KDS_PREP_SUPPLEMENT_20261209-101201.xml', 10]
  ];

  for (const [name, count] of xml) {
    const raw = historical(name);
    const tag = raw.data.match(/<testsuite\s[^>]+>/)?.[0];

    check(tag, 'XML_SUITE_MISSING');

    function attr(key) {
      return Number(tag.match(
        new RegExp(`\\b${key}="(\\d+)"`)
      )?.[1]);
    }

    check(
      attr('tests') === count &&
      attr('failures') === 0 &&
      attr('errors') === 0 &&
      attr('skipped') === 0 &&
      [...raw.data.matchAll(/<testcase\s/g)].length === count &&
      !/<(?:failure|error|skipped)(?:\s|>)/.test(raw.data),
      'BACKEND_HISTORY_INVALID'
    );

    report.historical_evidence.push({
      file: name,
      sha256: raw.sha256,
      checks: count,
      scope: 'historical_backend_supplementary'
    });

    report.historical_checks_reused += count;
  }

  check(
    report.historical_checks_reused === 181,
    'HISTORICAL_COUNT_MISMATCH'
  );
}

async function get(path, role, expected = 200) {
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

  check(
    r.status === expected,
    `GET_EXPECTED_${expected}_ACTUAL_${r.status}`
  );

  return expected === 200 ? r.json() : null;
}

async function version() {
  const v = await get('/version');

  check(
    v.environment === 'staging' && v.commit === BUILD,
    'STAGING_BUILD_CHANGED'
  );

  return v.commit;
}

const accounts = {
  kitchen: ['qa3_kitchen', QA3, 'KITCHEN'],
  waiter: ['qa3_waiter', QA3, 'WAITER'],
  cashier: ['qa3_cashier', QA3, 'CASHIER'],
  qa2: ['qa2_admin', QA2, 'SUPERVISOR']
};

async function login(role) {
  const [username, outlet, expectedRole] = accounts[role];

  const password = role === 'qa2'
    ? process.env.LDK14A2_QA2_PASSWORD
    : process.env.DES05_SEED_PASSWORD;

  check(password, 'PASSWORD_MISSING');

  report.login_attempts++;

  const r = await fetch(`${BASE}/api/v1/auth/login`, {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(20000),
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password })
  });

  check(r.status === 200, `LOGIN_${role}_FAILED`);

  const d = await r.json();

  check(
    d.access_token &&
    d.staff &&
    Number(d.expires_in_minutes) > 0,
    'LOGIN_SCHEMA_INVALID'
  );

  auth[role] = {
    accessToken: d.access_token,
    expiresAt: Date.now() + Number(d.expires_in_minutes) * 60000,
    staff: d.staff
  };

  const me = await get('/api/v1/auth/me', role);

  check(
    me.role === expectedRole &&
    me.outlet_id === outlet &&
    Array.isArray(me.permissions),
    'ROLE_SCOPE_MISMATCH'
  );

  auth[role].permissions = me.permissions;

  const shouldView = ['kitchen', 'qa2'].includes(role);

  check(
    me.permissions.includes('VIEW_KDS') === shouldView,
    'KDS_PERMISSION_MISMATCH'
  );

  console.log(`[LOGIN] ${role}: OK`);
}

function rows(data) {
  check(Array.isArray(data), 'EXPECTED_ARRAY');
  return data;
}

const KDS = '/api/v1/kitchen';

async function queue(path = '', role = 'kitchen') {
  return rows(await get(`${KDS}/queue${path}`, role));
}

function verifyRows(data) {
  check(
    new Set(data.map(x => x.id)).size === data.length,
    'DUPLICATE_QUEUE_ID'
  );

  for (const row of data) {
    check(
      [row.id, row.order_id, row.order_item_id, row.station_id]
        .every(x => typeof x === 'string' && x.length > 0),
      'QUEUE_ID_MISSING'
    );

    check(
      Number.isInteger(row.quantity) && row.quantity > 0 &&
      Number.isInteger(row.prep_minutes) && row.prep_minutes >= 1 &&
      row.prep_minutes <= 240,
      'QUEUE_QUANTITY_OR_PREP_INVALID'
    );

    check(
      ['NORMAL','WARNING','DELAYED','CRITICAL'].includes(row.sla_status),
      'QUEUE_SLA_INVALID'
    );

    check(
      ['NORMAL','ALLERGY','VIP','RUSH'].includes(row.priority),
      'QUEUE_PRIORITY_INVALID'
    );

    check(
      Number.isFinite(Date.parse(row.queued_at)),
      'QUEUE_TIMESTAMP_INVALID'
    );
  }
}

function stableRows(data) {
  return data.map(r => ({
    id: r.id,
    order_id: r.order_id,
    order_item_id: r.order_item_id,
    station_id: r.station_id,
    status: r.status,
    item_status: r.item_status,
    priority: r.priority,
    quantity: r.quantity,
    prep_minutes: r.prep_minutes
  })).sort((a, b) => a.id.localeCompare(b.id));
}

async function snapshot() {
  const stations = rows(await get(`${KDS}/stations`, 'kitchen'));

  const foreignStations = rows(
    await get(`${KDS}/stations`, 'qa2')
  );

  const tables = rows(await get('/api/v1/tables', 'waiter'));

  const active = await queue();
  const ready = await queue('?item_status=READY');

  return {
    stations: stations.sort((a,b) => a.id.localeCompare(b.id)),
    foreignStations: foreignStations.sort((a,b) => a.id.localeCompare(b.id)),
    tables: tables.map(t => ({
      id: t.id,
      code: t.code,
      status: t.status,
      current_session_id: t.current_session_id,
      ordered_items: t.ordered_items,
      ready_items: t.ready_items
    })).sort((a,b) => a.id.localeCompare(b.id)),
    active: stableRows(active),
    ready: stableRows(ready)
  };
}

async function shot(page, label) {
  const name = `${prefix}_${label}.png`;

  await page.screenshot({
    path: resolve(DIR, name),
    fullPage: true,
    animations: 'disabled'
  });

  report.screenshots.push(name);
  save();
}

async function ui(browser, stations) {
  const a = auth.kitchen;

  const profiles = [
    { name: 'desktop', width: 1366, height: 900 },
    { name: 'mobile', width: 375, height: 812 }
  ];

  for (const profile of profiles) {
    const context = await browser.newContext({
      viewport: {
        width: profile.width,
        height: profile.height
      },
      timezoneId: 'Asia/Ho_Chi_Minh',
      serviceWorkers: 'block'
    });

    try {
      await context.addInitScript(
        ({ origin, stored, permissions }) => {
          if (location.origin !== origin) return;

          localStorage.setItem('pos_auth', JSON.stringify(stored));

          localStorage.setItem('pos_permissions', JSON.stringify({
            token: stored.accessToken,
            permissions
          }));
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

      function queueResponse(predicate) {
        return page.waitForResponse(r => {
          const u = new URL(r.url());

          return u.origin === BASE &&
            u.pathname === `${KDS}/queue` &&
            r.request().method() === 'GET' &&
            r.status() === 200 &&
            predicate(u.searchParams);
        }, { timeout: 20000 });
      }

      async function verifyBoard(response) {
        const data = rows(await response.json());
        verifyRows(data);

        if (data.length === 0) {
          await expect(
            page.getByText('Chưa có món', { exact: true })
          ).toBeVisible();
        } else {
          await expect(
            page.locator('.nova-kds-board')
          ).toBeVisible();

          for (const row of data) {
            const href =
              `/kitchen/orders/${row.order_id}/items/${row.order_item_id}`;

            await expect(
              page.locator(`a[href="${href}"]`).first()
            ).toBeVisible();
          }
        }

        return data.length;
      }

      const initial = queueResponse(p => [...p].length === 0);

      await page.goto(`${BASE}/kitchen`, {
        waitUntil: 'domcontentloaded'
      });

      await expect(
        page.getByRole('heading', { name: 'Cần làm', exact: true })
      ).toBeVisible();

      await verifyBoard(await initial);

      const select = page.locator('#nova-station-filter');

      await expect(select.locator('option')).toHaveCount(
        stations.length + 1
      );

      const optionIds = await select.locator('option').evaluateAll(
        ns => ns.map(n => n.value).filter(Boolean).sort()
      );

      assert.deepEqual(
        optionIds,
        stations.map(s => s.id).sort(),
        'UI_STATION_OPTIONS_MISMATCH'
      );

      await shot(page, `${profile.name}_TODO`);

      const late = queueResponse(
        p => p.get('delayed_only') === 'true'
      );

      await page.getByRole('tab', { name: 'Món trễ', exact: true }).click();
      await verifyBoard(await late);

      await expect(
        page.getByRole('tab', { name: 'Món trễ', exact: true })
      ).toHaveAttribute('aria-selected', 'true');

      await shot(page, `${profile.name}_LATE`);

      const ready = queueResponse(
        p => p.getAll('item_status').includes('READY')
      );

      await page.getByRole('tab', { name: 'Sẵn sàng', exact: true }).click();
      await verifyBoard(await ready);

      await expect(
        page.getByRole('tab', { name: 'Sẵn sàng', exact: true })
      ).toHaveAttribute('aria-selected', 'true');

      await shot(page, `${profile.name}_READY`);

      const selected = stations[0];

      const filtered = queueResponse(p =>
        p.get('station_id') === selected.id &&
        p.getAll('item_status').includes('READY')
      );

      await select.selectOption(selected.id);

      const filteredResponse = await filtered;
      const data = rows(await filteredResponse.json());

      check(
        data.every(r => r.station_id === selected.id),
        'UI_STATION_FILTER_LEAK'
      );

      await verifyBoard(filteredResponse);

      await shot(page, `${profile.name}_STATION`);

      const refresh = queueResponse(p =>
        p.get('station_id') === selected.id &&
        p.getAll('item_status').includes('READY')
      );

      await page.getByRole('button', {
        name: 'Làm mới hàng đợi bếp'
      }).click();

      await verifyBoard(await refresh);

      await shot(page, `${profile.name}_REFRESH`);

      const overflow = await page.evaluate(() =>
        document.documentElement.scrollWidth > innerWidth + 2
      );

      check(!overflow, 'DOCUMENT_HORIZONTAL_OVERFLOW');

      report.observations[profile.name] = {
        width: profile.width,
        tabs_verified: 3,
        station_filter_verified: true,
        refresh_verified: true,
        horizontal_overflow: overflow
      };

      console.log(`[UI] ${profile.name}: PASS`);
    }
    finally {
      await context.close();
    }
  }
}

let browser;
let before;

try {
  check(
    git('rev-parse', 'HEAD') === QA &&
    git('branch', '--show-current') === 'ONLY_TESTING',
    'QA_BASELINE_CHANGED'
  );

  pass('baseline');

  reuse();
  pass('historical_evidence');

  report.build_before = await version();
  pass('build_before');

  for (const role of Object.keys(accounts)) {
    await login(role);
  }

  pass('role_scope');

  before = await snapshot();

  check(
    before.tables.length > 0 &&
    before.tables.every(t =>
      t.status === 'AVAILABLE' &&
      t.current_session_id === null &&
      t.ordered_items === 0 &&
      t.ready_items === 0
    ) &&
    before.active.length === 0,
    'QA3_FIXTURE_NOT_CLEAN'
  );

  const stations = before.stations.filter(s => s.is_active);

  check(stations.length > 0, 'NO_ACTIVE_STATIONS');

  check(
    before.foreignStations.length > 0,
    'QA2_STATION_FIXTURE_MISSING'
  );

  for (const list of [before.stations, before.foreignStations]) {
    check(
      list.every(s => typeof s.id === 'string' && s.id.length > 0) &&
      new Set(list.map(s => s.id)).size === list.length,
      'STATION_ID_INVALID'
    );
  }

  report.observations.inventory = {
    qa3_tables: before.tables.length,
    qa3_active_stations: stations.length,
    qa2_stations: before.foreignStations.length,
    active_queue: before.active.length,
    ready_queue: before.ready.length
  };

  pass('fixture_inventory');

  const active = await queue();
  const queued = await queue('?status=QUEUED');
  const preparing = await queue('?status=IN_PROGRESS');
  const delayed = await queue('?delayed_only=true');
  const ready = await queue('?item_status=READY');

  for (const list of [active, queued, preparing, delayed, ready]) {
    verifyRows(list);
  }

  check(
    active.every(r => ['QUEUED','IN_PROGRESS'].includes(r.status)) &&
    queued.every(r => r.status === 'QUEUED') &&
    preparing.every(r => r.status === 'IN_PROGRESS') &&
    delayed.every(r => ['DELAYED','CRITICAL'].includes(r.sla_status)) &&
    ready.every(r => r.item_status === 'READY'),
    'QUEUE_FILTER_MISMATCH'
  );

  assert.deepEqual(
    stableRows(active),
    stableRows([...queued, ...preparing]),
    'QUEUE_PARTITION_MISMATCH'
  );

  pass('queue_filters');

  await get(`${KDS}/queue?status=INVALID_QA`, 'kitchen', 422);
  await get(`${KDS}/queue?item_status=INVALID_QA`, 'kitchen', 422);
  await get(`${KDS}/queue?station_id=invalid-uuid`, 'kitchen', 422);

  pass('query_validation');

  await get(`${KDS}/queue`, 'waiter', 403);
  await get(`${KDS}/queue`, 'cashier', 403);

  pass('rbac_read_denial');

  const foreignIds = new Set(before.foreignStations.map(s => s.id));

  check(
    before.stations.every(s => !foreignIds.has(s.id)),
    'CROSS_OUTLET_STATION_ID'
  );

  const ownStation = stations[0];
  const foreignStation = before.foreignStations[0];

  const ownFiltered = await queue(
    `?station_id=${ownStation.id}`
  );

  check(
    ownFiltered.every(r => r.station_id === ownStation.id),
    'OWN_STATION_FILTER_MISMATCH'
  );

  check(
    (await queue(`?station_id=${foreignStation.id}`)).length === 0,
    'QA2_QUEUE_LEAK'
  );

  check(
    (await queue(`?station_id=${ownStation.id}`, 'qa2')).length === 0,
    'QA3_QUEUE_LEAK'
  );

  pass('station_isolation');

  browser = await chromium.launch({ headless: true });

  await ui(browser, stations);

  pass('ui_tabs_filters_refresh');
  pass('responsive_geometry');

  assert.deepEqual(
    await snapshot(),
    before,
    'SNAPSHOT_CHANGED'
  );

  report.snapshots_unchanged = true;
  pass('snapshot');

  report.build_after = await version();

  report.build_stable =
    report.build_before === report.build_after;

  check(report.build_stable, 'BUILD_CHANGED');

  pass('build_after');

  check(
    report.blocked_browser_writes === 0 &&
    report.business_write_attempts === 0 &&
    report.successful_business_writes === 0,
    'UNEXPECTED_WRITE'
  );

  pass('write_guard');

  report.accepted = true;
}
catch (e) {
  const message = String(e?.message || '');

  report.errors.push(
    /^[A-Za-z0-9_:-]+$/.test(message)
      ? message
      : 'ASSERTION_OR_EXECUTION_FAILED'
  );

  report.accepted = false;
  process.exitCode = 1;

  console.error('[FAIL]', report.errors.at(-1));
}
finally {
  if (browser) {
    try {
      await browser.close();
      report.browser_cleanup = true;
    }
    catch {
      report.accepted = false;
      report.errors.push('BROWSER_CLEANUP_FAILED');
      process.exitCode = 1;
    }
  }

  save();

  console.log('\n===== LDK-14C EXECUTE RESULT =====');

  console.log(JSON.stringify({
    status: report.accepted
      ? 'READY_FOR_EVIDENCE_REVIEW'
      : 'REVIEW_REQUIRED',
    checkpoints_passed: Object.values(report.checks)
      .filter(v => v === 'PASS').length,
    checkpoints_expected: 14,
    historical_checks_reused: report.historical_checks_reused,
    observations: report.observations,
    build_stable: report.build_stable,
    snapshots_unchanged: report.snapshots_unchanged,
    screenshots: report.screenshots.length,
    business_writes: report.successful_business_writes,
    blocked_browser_writes: report.blocked_browser_writes,
    accepted: report.accepted,
    errors: report.errors,
    evidence: output
  }, null, 2));
}