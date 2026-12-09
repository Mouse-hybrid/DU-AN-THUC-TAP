import {
  readFileSync,
  writeFileSync,
  mkdirSync,
} from 'node:fs';

import { resolve } from 'node:path';
import { createHash } from 'node:crypto';

const BASE = 'https://staging.novapos.io.vn';

const SHA = '9aedf44e5e74bae513e1ff87cd7f7715adfce75f';
const QA_SHA = 'ba19dc8e182022e4f0879e03e15c0ac749f2ccc2';

const QA3 = 'bf3373d1-afba-406a-8b5c-edbe5b076a67';

const DIR = resolve('evidence/AFG_POS');
mkdirSync(DIR, { recursive: true });

const stamp = new Date().toISOString().replace(/[:.]/g, '-');

const output = resolve(
  DIR,
  `LDK07B1_RBAC_READONLY_${stamp}.json`,
);

const accounts = [
  ['qa3_admin', 'SUPERVISOR', 3],
  ['qa3_waiter', 'WAITER', 3],
  ['qa3_kitchen', 'KITCHEN', 3],
  ['qa3_cashier', 'CASHIER', 3],
  ['qa2_admin', 'SUPERVISOR', 2],
  ['qa2_cashier', 'CASHIER', 2],
];

const viewPermissions = {
  waiter: 'SERVE_FOOD',
  kitchen: 'VIEW_KDS',
  cashier: 'PROCESS_PAYMENT',
};

const rolesDefault = {
  SUPERVISOR: [
    'SERVE_FOOD',
    'VIEW_KDS',
    'PROCESS_PAYMENT',
    'TABLE_LAYOUT_MANAGE',
    'MENU_WRITE',
  ],

  WAITER: ['SERVE_FOOD'],
  KITCHEN: ['VIEW_KDS'],
  CASHIER: ['PROCESS_PAYMENT'],
};

const relevantPermissions = [
  ...Object.values(viewPermissions),
  'TABLE_LAYOUT_MANAGE',
  'MENU_WRITE',
];

const report = {
  suite: 'LDK-07B.1 RBAC Read-only Audit',
  qa_sha: QA_SHA,
  expected_sha: SHA,

  status: 'PREPARING',

  checks: {},
  observations: {},
  errors: [],
  findings: [],
  dashboard_matrix: [],

  login_attempts: 0,
  read_requests: 0,
  business_write_attempts: 0,

  build_before: null,
  build_after: null,
  build_stable: false,

  snapshots_unchanged: false,
  permission_defaults_matched: false,

  actual_write_denial_tested: false,
  ui_guard_tested: false,
  full_case_passed: false,
  accepted: false,
};

for (let i = 1; i <= 10; i++) {
  report.checks[`RB-${String(i).padStart(3, '0')}`] =
    'BLOCKED';
}

const auth = {};
const own = {};
let active = 'RB-001';
let before;
let qa2Outlet;

function check(value, reason) {
  if (!value) throw new Error(reason);
}

function save() {
  writeFileSync(output, JSON.stringify(report, null, 2));
}

function gate(n) {
  active = `RB-${String(n).padStart(3, '0')}`;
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

// Only login POST is allowed. All other requests are GET.

async function request(
  path,
  account = null,
  expected = 200,
  loginBody = undefined,
) {
  const login = path === '/api/v1/auth/login';

  check(
    path.startsWith('/') && !path.startsWith('//'),
    'INVALID_PATH',
  );

  check(
    loginBody === undefined || login,
    'NON_LOGIN_WRITE_FORBIDDEN',
  );

  if (login) {
    check(loginBody, 'LOGIN_BODY_REQUIRED');
    report.login_attempts++;
  } else {
    report.read_requests++;
  }

  const r = await fetch(`${BASE}${path}`, {
    method: login ? 'POST' : 'GET',
    redirect: 'error',
    signal: AbortSignal.timeout(20000),

    headers: {
      Accept: 'application/json',

      ...(account ? {
        Authorization: `Bearer ${auth[account].token}`,
      } : {}),

      ...(login ? {
        'Content-Type': 'application/json',
      } : {}),
    },

    ...(login ? {
      body: JSON.stringify(loginBody),
    } : {}),
  });

  check(
    r.status === expected,
    `HTTP_${r.status}_EXPECTED_${expected}`,
  );

  // Do not retain denied response bodies.
  if (expected !== 200) {
    return { status: r.status };
  }

  return r.json();
}

async function version() {
  const v = await request('/version');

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

  const result = await request(
    '/api/v1/auth/login',
    null,
    200,
    { username: name, password },
  );

  check(
    result.access_token,
    `TOKEN_MISSING_${name}`,
  );

  auth[name] = { token: result.access_token };

  const me = await request('/api/v1/auth/me', name);

  check(
    me.role === role &&
    Array.isArray(me.permissions) &&
    typeof me.outlet_id === 'string',
    `ACCOUNT_SCHEMA_MISMATCH_${name}`,
  );

  if (outlet === 3) {
    check(me.outlet_id === QA3, 'QA3_SCOPE_MISMATCH');
  } else {
    if (!qa2Outlet) qa2Outlet = me.outlet_id;

    check(
      me.outlet_id === '24dbd1db-2419-4d53-9826-8a386a363c93' &&
      me.outlet_id !== QA3 &&
      me.outlet_id === qa2Outlet,
      'QA2_SCOPE_MISMATCH',
    );
  }

  auth[name].role = role;
  auth[name].outlet = me.outlet_id;
  auth[name].permissions = me.permissions;

  return {
    account: name,
    role,
    outlet_id: me.outlet_id,

    relevant_permissions:
      relevantPermissions.filter(p =>
        me.permissions.includes(p),
      ),
  };
}

function sorted(rows) {
  check(Array.isArray(rows), 'EXPECTED_ARRAY');

  return [...rows].sort((a, b) =>
    String(a.id).localeCompare(String(b.id)),
  );
}

async function snapshot(account) {
  const tables = sorted(await request(
    '/api/v1/tables', account,
  ));

  const areas = sorted(await request(
    '/api/v1/areas', account,
  ));

  const menu = sorted(await request(
    '/api/v1/menu', account,
  ));

  const categories = sorted(await request(
    '/api/v1/menu/categories', account,
  ));

  const stations = sorted(await request(
    '/api/v1/kitchen/stations', account,
  ));

  return { tables, areas, menu, categories, stations };
}

function findForeignReferences(data, foreign) {
  const hits = [];

  function visit(value) {
    if (!value || typeof value !== 'object') return;

    if (Array.isArray(value)) {
      value.forEach(visit);
      return;
    }

    for (const [key, val] of Object.entries(value)) {
      if (key === 'table_id' && foreign.ids.has(val)) {
        hits.push('FOREIGN_TABLE_ID');
      }

      if (
        key === 'table_code' &&
        foreign.codes.has(val)
      ) {
        hits.push('FOREIGN_TABLE_CODE');
      }

      if (
        key === 'table_codes' &&
        Array.isArray(val) &&
        val.some(code => foreign.codes.has(code))
      ) {
        hits.push('FOREIGN_TABLE_CODES');
      }

      visit(val);
    }
  }

  visit(data);

  return hits;
}

function validateDashboard(data, view) {
  check(data.view === view, 'WRONG_DASHBOARD_VIEW');

  for (const v of Object.keys(viewPermissions)) {
    check(
      v === view
        ? data[v] !== null && typeof data[v] === 'object'
        : data[v] === null,
      'UNAUTHORIZED_DASHBOARD_BLOCK',
    );
  }
}

function stableCounters(data) {
  if (data.view === 'cashier') {
    const c = data.cashier;

    return [
      data.day_start,
      c.collected_today,
      c.refunded_today,
      c.net_collected_today,
      c.cash_expected,
      c.billing_waiting.orders,
      c.billing_waiting.amount,
      c.outstanding_total,
    ];
  }

  if (data.view === 'waiter') {
    const w = data.waiter;

    return [
      w.tables_serving,
      w.tables_seated,
      w.ready_items,
      w.billing_tables,
      w.qr_pending_items,
      w.cleaning_tables,
    ];
  }

  const k = data.kitchen;

  return [
    data.day_start,
    k.queued,
    k.in_progress,
    k.workload,
    k.done_today,
  ];
}

try {
  // RB-001: Baseline evidence and build.

  gate(1);

  report.build_before = await version();

  const previous = JSON.parse(readFileSync(
    resolve(
      DIR,
      'LDK07A_DASHBOARD_RECOVERY_2026-12-09T13-33-48-419Z.json',
    ),
    'utf8',
  ));

  check(
    previous.accepted === true &&
    previous.build_after === SHA &&
    previous.fixture_unchanged === true,
    'PREVIOUS_EVIDENCE_NOT_ACCEPTED',
  );

  pass({
    build_verified: true,
    read_only: true,
  });

  // RB-002: Six authorized staff accounts.

  gate(2);

  const identities = [];

  for (const args of accounts) {
    identities.push(await login(...args));
  }

  pass({
    accounts_verified: identities.length,
    qa2_outlet_id: qa2Outlet,
    qa3_outlet_id: QA3,
    identities,
  });

  // RB-003: Effective permissions versus defaults.

  gate(3);

  for (const [name, role] of accounts) {
    const actual = relevantPermissions
      .filter(p => auth[name].permissions.includes(p))
      .sort();

    const expected = [...rolesDefault[role]].sort();

    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      report.findings.push({
        type: 'EFFECTIVE_PERMISSION_OVERRIDE',
        account: name,
        actual,
        expected,
        product_defect_confirmed: false,
      });
    }
  }

  report.permission_defaults_matched =
    report.findings.length === 0;

  pass({
    effective_permissions_verified: 6,
    defaults_matched: report.permission_defaults_matched,
    overrides_observed: report.findings.length,
    role_configuration_modified: false,
  });

  // RB-004: Outlet inventory isolation.

  gate(4);

  own[2] = await snapshot('qa2_admin');
  own[3] = await snapshot('qa3_admin');

  check(
    own[2].tables.length > 0 &&
    own[2].tables.some(t => t.code === 'Q2-1') &&
    own[3].tables.length === 3 &&
    own[3].tables.every(t =>
      ['Q3-1', 'Q3-2', 'Q3-3'].includes(t.code),
    ),
    'QA_OUTLET_FIXTURE_MISMATCH',
  );

  const menuDiagnostic = {
    qa2_menu_count: own[2].menu.length,
    qa3_menu_count: own[3].menu.length,
    qa2_category_count: own[2].categories.length,
    qa3_category_count: own[3].categories.length,
    qa2_station_count: own[2].stations.length,
    qa3_station_count: own[3].stations.length,
    shared_menu_ids: 0,
    shared_category_ids: 0,
    shared_station_ids: 0,
    invalid_menu_references: 0,
  };

  for (const [collection, field] of [
    ['menu', 'shared_menu_ids'],
    ['categories', 'shared_category_ids'],
    ['stations', 'shared_station_ids'],
  ]) {
    const qa2Ids = new Set(
      own[2][collection].map(x => x.id),
    );

    menuDiagnostic[field] = own[3][collection]
      .filter(x => qa2Ids.has(x.id)).length;
  }

  for (const outlet of [2, 3]) {
    const categories = new Set(
      own[outlet].categories.map(x => x.id),
    );

    const stations = new Set(
      own[outlet].stations.map(x => x.id),
    );

    for (const item of own[outlet].menu) {
      if (
        (item.category_id != null &&
          !categories.has(item.category_id)) ||
        (item.station_id != null &&
          !stations.has(item.station_id))
      ) {
        menuDiagnostic.invalid_menu_references++;
      }
    }
  }

  const knownQA3Menu =
    '4e190566-e761-410d-9a3f-1a995ce2ddde';

  menuDiagnostic.known_qa3_menu_in_qa2 =
    own[2].menu.some(x => x.id === knownQA3Menu);

  menuDiagnostic.known_qa3_menu_present =
    own[3].menu.some(x => x.id === knownQA3Menu);

  report.observations.menu_scope_diagnostic =
    menuDiagnostic;

  save();

  console.log('\n===== RB-004 MENU DIAGNOSTIC =====');
  console.log(JSON.stringify(menuDiagnostic, null, 2));

  check(
    menuDiagnostic.shared_menu_ids === 0 &&
    menuDiagnostic.shared_category_ids === 0 &&
    menuDiagnostic.shared_station_ids === 0 &&
    !menuDiagnostic.known_qa3_menu_in_qa2,
    'CROSS_OUTLET_MENU_REFERENCE_DETECTED',
  );

  check(
    menuDiagnostic.invalid_menu_references === 0,
    'MENU_RELATIONSHIP_SCOPE_REVIEW_REQUIRED',
  );

  check(
    menuDiagnostic.known_qa3_menu_present,
    'QA3_MENU_FIXTURE_MISSING',
  );

  if (own[2].menu.length !== 0) {
    report.findings.push({
      type: 'QA2_MENU_FIXTURE_DRIFT',
      expected_seed_menu_count: 0,
      actual_menu_count: own[2].menu.length,
      shared_menu_ids: 0,
      isolation_checks_passed: true,
      product_defect_confirmed: false,
      empty_menu_seed_test_passed: false,
      separate_fixture_review_required: true,
    });
  }

  report.qa2_empty_menu_seed_verified =
    own[2].menu.length === 0;

  report.menu_isolation_verified = true;

  save();

  const aIds = new Set(own[2].tables.map(t => t.id));

  check(
    own[3].tables.every(t => !aIds.has(t.id)),
    'TABLE_IDS_LEAK_ACROSS_OUTLETS',
  );

  const aAreas = new Set(own[2].areas.map(a => a.id));

  check(
    own[3].areas.every(a => !aAreas.has(a.id)),
    'AREA_IDS_LEAK_ACROSS_OUTLETS',
  );

  before = {
    qa2: hash(own[2]),
    qa3: hash(own[3]),
  };

  pass({
    qa2_tables: own[2].tables.length,
    qa3_tables: own[3].tables.length,
    qa2_menu_items: own[2].menu.length,
    qa3_menu_items: own[3].menu.length,
    shared_table_ids: 0,
    shared_area_ids: 0,
    snapshot_hashes: before,
  });

  // RB-005: All 18 dashboard role/view combinations.

  gate(5);

  for (const [name, role, outlet] of accounts) {
    const foreignRows = own[outlet === 2 ? 3 : 2].tables;

    const foreign = {
      ids: new Set(foreignRows.map(t => t.id)),
      codes: new Set(foreignRows.map(t => t.code)),
    };

    for (const [view, permission] of
      Object.entries(viewPermissions)) {

      const allowed =
        auth[name].permissions.includes(permission);

      const expected = allowed ? 200 : 403;

      const r = await request(
        `/api/v1/dashboard?view=${view}`,
        name,
        expected,
      );

      if (allowed) {
        validateDashboard(r, view);

        check(
          findForeignReferences(r, foreign).length === 0,
          'FOREIGN_DASHBOARD_REFERENCE',
        );
      }

      report.dashboard_matrix.push({
        account: name,
        role,
        outlet: `QA${outlet}`,
        view,
        permission,
        expected_http: expected,
        actual_http: expected,
        verdict: 'PASS',
      });
    }
  }

  pass({
    matrix_checks: report.dashboard_matrix.length,

    allowed: report.dashboard_matrix
      .filter(r => r.actual_http === 200).length,

    denied: report.dashboard_matrix
      .filter(r => r.actual_http === 403).length,

    foreign_dashboard_references: 0,
  });

  // RB-006: Default dashboard view respects permissions.

  gate(6);

  const defaults = [];

  for (const [name] of accounts) {
    const allowed = Object.entries(viewPermissions)
      .filter(([, p]) => auth[name].permissions.includes(p))
      .map(([v]) => v);

    if (allowed.length === 0) {
      await request('/api/v1/dashboard', name, 403);
    } else {
      const data = await request(
        '/api/v1/dashboard',
        name,
      );

      check(
        allowed.includes(data.view),
        'DEFAULT_VIEW_NOT_AUTHORIZED',
      );

      validateDashboard(data, data.view);

      defaults.push({
        account: name,
        view: data.view,
      });
    }
  }

  pass({
    account_checks: accounts.length,
    selected_views: defaults,
  });

  // RB-007: Foreign table detail must return 404.

  gate(7);

  let deniedDetails = 0;
  let allowedDetails = 0;

  for (const [name, , outlet] of accounts) {
    const target = own[outlet].tables[0];

    await request(`/api/v1/tables/${target.id}`, name);

    allowedDetails++;

    for (const foreign of own[outlet === 2 ? 3 : 2].tables) {
      await request(
        `/api/v1/tables/${foreign.id}`,
        name,
        404,
      );

      deniedDetails++;
    }
  }

  pass({
    allowed_own_table_details: allowedDetails,
    denied_foreign_table_details: deniedDetails,
    both_outlet_directions_tested: true,
  });

  // RB-008: Foreign area filter.

  gate(8);

  let filtered = 0;

  for (const [name, , outlet] of accounts) {
    const other = outlet === 2 ? 3 : 2;

    for (const area of own[other].areas) {
      const result = await request(
        `/api/v1/tables?area_id=${area.id}`,
        name,
      );

      check(
        Array.isArray(result) &&
        result.length === 0,
        'FOREIGN_AREA_TABLE_LEAK',
      );

      filtered++;
    }
  }

  check(filtered > 0, 'NO_FOREIGN_AREA_TEST_DATA');

  pass({
    foreign_area_filters: filtered,
    foreign_tables_returned: 0,
    qa2_has_areas: own[2].areas.length > 0,
  });

  // RB-009: Client-supplied outlet query cannot switch scope.

  gate(9);

  const tamper = [];

  for (const [name, , outlet] of accounts) {
    const foreignOutlet = outlet === 2 ? QA3 : qa2Outlet;

    for (const [view, permission] of
      Object.entries(viewPermissions)) {

      if (!auth[name].permissions.includes(permission)) {
        continue;
      }

      const base = `/api/v1/dashboard?view=${view}`;

      const first = await request(base, name);

      const altered = await request(
        `${base}&outlet_id=${foreignOutlet}`,
        name,
      );

      const last = await request(base, name);

      validateDashboard(altered, view);

      check(
        JSON.stringify(stableCounters(first)) ===
        JSON.stringify(stableCounters(last)),
        'CONCURRENT_ACTIVITY_RECHECK_REQUIRED',
      );

      check(
        JSON.stringify(stableCounters(first)) ===
        JSON.stringify(stableCounters(altered)),
        'OUTLET_QUERY_SCOPE_CHANGED',
      );

      const foreignRows =
        own[outlet === 2 ? 3 : 2].tables;

      check(
        findForeignReferences(altered, {
          ids: new Set(foreignRows.map(t => t.id)),
          codes: new Set(foreignRows.map(t => t.code)),
        }).length === 0,
        'FOREIGN_DATA_AFTER_QUERY_OVERRIDE',
      );

      tamper.push({
        account: name,
        view,
        foreign_outlet_query_ignored: true,
        own_counters_preserved: true,
      });
    }
  }

  check(tamper.length > 0, 'NO_AUTHORIZED_DASHBOARD_VIEW');

  pass({
    query_scope_checks: tamper.length,
    results: tamper,
    scope_changed: false,
  });

  // RB-010: Final snapshot verification.

  gate(10);

  const after = {
    qa2: hash(await snapshot('qa2_admin')),
    qa3: hash(await snapshot('qa3_admin')),
  };

  report.snapshots_unchanged =
    before.qa2 === after.qa2 &&
    before.qa3 === after.qa3;

  check(
    report.snapshots_unchanged,
    'OUTLET_SNAPSHOT_CHANGED',
  );

  pass({
    qa2_snapshot_unchanged: true,
    qa3_snapshot_unchanged: true,
    before,
    after,
    business_writes: 0,
  });

  report.status = 'RBAC_READONLY_COMPLETED';

} catch (e) {
  report.checks[active] = 'FAIL';
  report.status = 'STOPPED';

  const message = String(e.message || '');

  report.errors.push({
    checkpoint: active,

    reason: /^[A-Z0-9_]+$/.test(message)
      ? message
      : 'READONLY_EXECUTION_FAILED',
  });

  console.log(`${active}: FAIL`);

} finally {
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
    report.status === 'RBAC_READONLY_COMPLETED' &&
    report.passed === 10 &&
    report.failed === 0 &&
    report.blocked === 0 &&
    report.errors.length === 0 &&
    report.build_stable &&
    report.snapshots_unchanged &&
    report.menu_isolation_verified === true &&
    report.dashboard_matrix.length === 18 &&
    report.business_write_attempts === 0;

  report.coverage = report.accepted
    ? 'STAGING_RBAC_CROSS_OUTLET_READONLY'
    : 'NOT_ACCEPTED';

  report.full_case_candidates = [];

  for (const name of Object.keys(auth)) {
    delete auth[name];
  }

  save();

  console.log('\n===== LDK-07B1 RBAC READONLY RESULT =====');

  console.log('Status:', report.status);
  console.log('QA SHA:', QA_SHA);
  console.log('Build before:', report.build_before);
  console.log('Build after:', report.build_after);
  console.log('Build stable:', report.build_stable);

  for (const [id, value] of Object.entries(report.checks)) {
    console.log(`${id}: ${value}`);
  }

  console.log('Passed:', report.passed);
  console.log('Failed:', report.failed);
  console.log('Blocked:', report.blocked);

  console.log('Login attempts:', report.login_attempts);
  console.log('Read requests:', report.read_requests);

  console.log(
    'Dashboard matrix:',
    report.dashboard_matrix.length,
  );

  console.log(
    'Permission defaults matched:',
    report.permission_defaults_matched,
  );

  console.log(
    'Total findings:',
    report.findings.length,
  );

  console.table(report.dashboard_matrix);

  console.log(
    'QA2 outlet ID:',
    qa2Outlet || null,
  );

  console.log(
    'Snapshots unchanged:',
    report.snapshots_unchanged,
  );

  console.log(
    'Menu isolation verified:',
    report.menu_isolation_verified === true,
  );

  console.log(
    'QA2 empty menu seed verified:',
    report.qa2_empty_menu_seed_verified === true,
  );

  console.log('Business writes: 0');
  console.log('Full-case passed: false');
  console.log('Coverage:', report.coverage);
  console.log('Evidence:', output);
  console.log('Accepted:', report.accepted);

  if (report.findings.length) {
    console.log(JSON.stringify(report.findings, null, 2));
  }

  if (report.errors.length) {
    console.log(JSON.stringify(report.errors, null, 2));
  }

  process.exitCode = report.accepted ? 0 : 1;
}