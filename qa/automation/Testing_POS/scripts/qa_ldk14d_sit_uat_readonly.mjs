import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';

const BASE = 'https://staging.novapos.io.vn';
const QA = '21c02120b110e35b23855ee84800e0b06543509b';
const BUILD = '9aedf44e5e74bae513e1ff87cd7f7715adfce75f';
const OUTLET = 'bf3373d1-afba-406a-8b5c-edbe5b076a67';

const git = (...args) => execFileSync('git', args, {
  encoding: 'utf8',
  maxBuffer: 32 * 1024 * 1024
}).trim();

const DIR = resolve('evidence/AFG_POS');
mkdirSync(DIR, { recursive: true });

const stamp = process.env.LDK14D_RUN_ID;

if (!/^[A-Za-z0-9-]+$/.test(stamp || '')) {
  throw new Error('INVALID_RUN_ID');
}

const prefix = `LDK14D_SIT_UAT_READONLY_${stamp}`;
const output = resolve(DIR, `${prefix}.json`);

const report = {
  suite: 'LDK-14D SIT Technical Review and UAT Readiness',
  qa_sha: QA,
  expected_build: BUILD,
  build_before: null,
  build_after: null,
  build_stable: false,
  checks: {},
  historical_evidence: [],
  historical_passed: 0,
  historical_failed: 0,
  historical_blocked: 0,
  prior_failed_attempt: null,
  observations: {},
  sit_cases: {},
  uat_readiness: {},
  errors: [],
  read_requests: 0,
  login_attempts: 0,
  business_write_attempts: 0,
  successful_business_writes: 0,
  snapshots_unchanged: false,
  uat_signoff: false,
  full_case_kpi_increment: 0,
  accepted: false,
  limitations: [
    'Historical checkpoints are not unique testcases.',
    'No new business lifecycle executed.',
    'No new browser or WebSocket regression executed.',
    'Historical approval references are not independently verified.',
    'POS2 recovery retains four blocked checkpoints.',
    'Prior failed POS2 attempt remains recorded.',
    'Full UI business lifecycle is not certified.',
    'VNPay sandbox and live discount scope remain deferred.',
    'UAT requires real users and authorized sign-off.',
    'Official KPI requires workbook reconciliation.'
  ]
};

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

function committed(path) {
  const raw = execFileSync(
    'git',
    ['show', `${QA}:${path}`],
    { maxBuffer: 32 * 1024 * 1024 }
  );

  return {
    content: raw.toString('utf8').replace(/^\uFEFF/, ''),
    sha256: createHash('sha256').update(raw).digest('hex')
  };
}

const previous = {};

function reuse() {
  const sources = [
    ['sit001',
      'LDK06_SIT001_LIFECYCLE_2026-12-09T12-19-05-066Z.json',
      16, 0],

    ['audit',
      'LDK06D1_POST_LIFECYCLE_AUDIT_2026-12-09T12-29-42-082Z.json',
      7, 0],

    ['realtime',
      'LDK06D2_REALTIME_LIFECYCLE_2026-12-09T12-43-38-787Z.json',
      16, 0],

    ['transfer',
      'LDK06E_SIT002_TRANSFER_MERGE_2026-12-09T13-00-09-328Z.json',
      12, 0],

    ['network',
      'LDK06E_SIT003_NETWORK_RECOVERY_2026-12-09T13-14-00-209Z.json',
      12, 0],

    ['b1a',
      'LDK14B1A_DASH_SIT_LIFECYCLE_2026-12-10T02-11-13-970Z.json',
      16, 0],

    ['b1b',
      'LDK14B1B_DASH_SIT002_2026-12-10T02-40-57-067Z.json',
      12, 0],

    ['posRecovery',
      'LDK14B1C_POS2_RECOVERY_DASH_SIT_LIFECYCLE_2026-12-10T04-00-43-232Z.json',
      12, 4],

    ['qr13',
      'LDK14B1C_QR13_DASH_SIT_LIFECYCLE_2026-12-10T04-17-17-051Z.json',
      16, 0],

    ['financial',
      'LDK14B2_FINANCIAL_EXECUTE_2026-12-10T04-46-17-217Z.json',
      12, 0]
  ];

  for (const [key, name, expectedPass, expectedBlocked] of sources) {
    const raw = committed(`evidence/AFG_POS/${name}`);
    const j = JSON.parse(raw.content);

    check(
      j.accepted === true &&
      j.build_before === BUILD &&
      j.build_after === BUILD &&
      j.build_stable === true &&
      j.passed === expectedPass &&
      j.failed === 0 &&
      j.blocked === expectedBlocked &&
      Array.isArray(j.errors) &&
      j.errors.length === 0,
      `INVALID_HISTORY_${key}`
    );

    const values = Object.values(j.checkpoints || j.checks || {});

    check(
      values.length === expectedPass + expectedBlocked &&
      values.filter(v => v === 'PASS').length === expectedPass &&
      values.filter(v => v === 'BLOCKED').length === expectedBlocked,
      `CHECKPOINT_COUNT_MISMATCH_${key}`
    );

    if (key !== 'audit') {
      check(
        j.cleanup_verified === true,
        `CLEANUP_NOT_VERIFIED_${key}`
      );
    }

    previous[key] = j;

    report.historical_evidence.push({
      file: name,
      sha256: raw.sha256,
      passed: expectedPass,
      failed: 0,
      blocked: expectedBlocked,
      full_case_passed: j.full_case_passed === true
    });

    report.historical_passed += expectedPass;
    report.historical_blocked += expectedBlocked;

    console.log(
      `[REUSE] ${key}: ${expectedPass} PASS, ` +
      `${expectedBlocked} BLOCKED`
    );
  }

  check(
    report.historical_passed === 131 &&
    report.historical_blocked === 4 &&
    report.historical_evidence.length === 10,
    'HISTORICAL_TOTAL_MISMATCH'
  );

  const oldName =
    'LDK14B1C_POS2_DASH_SIT_LIFECYCLE_2026-12-10T03-08-03-959Z.json';

  const oldRaw = committed(`evidence/AFG_POS/${oldName}`);
  const old = JSON.parse(oldRaw.content);

  check(
    old.accepted === false &&
    old.passed === 5 &&
    old.failed === 1 &&
    old.blocked === 10 &&
    old.errors.some(e => e.reason === 'QR_MENU_ITEM_MISSING'),
    'PREVIOUS_FAILURE_MISMATCH'
  );

  report.prior_failed_attempt = {
    file: oldName,
    sha256: oldRaw.sha256,
    passed: old.passed,
    failed: old.failed,
    blocked: old.blocked,
    reason: 'QR_MENU_ITEM_MISSING',
    original_cleanup_verified: old.cleanup_verified,
    subsequent_recovery_verified:
      previous.posRecovery.cleanup_verified === true,
    included_in_accepted_history_total: false
  };
}

function verifyIntegration() {
  check(
    previous.realtime.websocket_verified === true &&
    previous.b1a.websocket_verified === true &&
    previous.b1a.dashboard_step_accepted === true,
    'LIFECYCLE_REALTIME_EVIDENCE_INVALID'
  );

  check(
    previous.transfer.websocket_verified === true &&
    previous.b1b.websocket_verified === true &&
    previous.b1b.dashboard_accepted === true &&
    previous.b1b.dashboard_passed === 7 &&
    previous.b1b.dashboard_failed === 0,
    'TRANSFER_MERGE_EVIDENCE_INVALID'
  );

  const rec = previous.network.observations['REC-010'];

  check(
    rec.reconnected_roles === 3 &&
    rec.rest_resync_verified === true &&
    rec.missed_mutation_recovered === true &&
    rec.manual_page_reload === false &&
    rec.mocked_websocket === false &&
    previous.network.layout_restored === true &&
    previous.network.browser_cleanup === true,
    'NETWORK_RECOVERY_EVIDENCE_INVALID'
  );

  check(
    previous.posRecovery.recovery_journal_verified === true &&
    previous.posRecovery.recovery_websocket_verified === true &&
    previous.posRecovery.blocked === 4 &&
    previous.posRecovery.station_accepted === true,
    'POS_RECOVERY_EVIDENCE_INVALID'
  );

  check(
    previous.qr13.websocket_verified === true &&
    previous.qr13.station_accepted === true &&
    previous.qr13.dashboard_step_accepted === true &&
    previous.qr13.billing_checks.accepted === true &&
    previous.qr13.billing_checks.repeat_request_verified === true,
    'QR_INTEGRATION_EVIDENCE_INVALID'
  );

  check(
    previous.financial.core_cash_accepted === true &&
    previous.financial.refund_accepted === true &&
    previous.financial.cashier_ui_accepted === true,
    'FINANCIAL_EVIDENCE_INVALID'
  );

  report.sit_cases = {
    'QA-SIT-001': {
      status: 'TECHNICAL_PASS_CANDIDATE',
      api_checkpoints: 16,
      websocket: true,
      dashboard_ui: true,
      full_ui_lifecycle: false
    },
    'QA-SIT-002': {
      status: 'TECHNICAL_PASS_CANDIDATE',
      api_checkpoints: 12,
      dashboard_checkpoints: 7,
      websocket: true,
      rfi_11_pending: true
    },
    'QA-SIT-003': {
      status: 'TECHNICAL_PASS_CANDIDATE',
      checkpoints: 12,
      reconnected_roles: 3,
      rest_resync: true,
      rfi_12_pending: true
    }
  };

  report.observations.integration = {
    dashboard_lifecycle: true,
    transfer_merge: true,
    network_recovery: true,
    quantity_station_billing: true,
    qr_billing_replay: true,
    partial_payment: true,
    payment_replay: true,
    refund: true,
    pos_recovery_blocked: 4
  };
}

function reviewUAT() {
  const path =
    'qa/automation/Testing_POS/docs/S4_UAT_HANDOFF_20261116.md';

  const raw = committed(path);

  const scenarios = [
    'S4-UAT-01',
    'S4-UAT-02',
    'S4-UAT-03',
    'S4-UAT-04',
    'S4-UAT-05',
    'S4-UAT-06',
    'S4-UAT-07'
  ];

  check(
    scenarios.every(id => raw.content.includes(id)),
    'UAT_HANDOFF_INCOMPLETE'
  );

  report.uat_readiness = {
    handoff_file: path,
    sha256: raw.sha256,
    scenarios_reviewed: scenarios.length,
    handoff_build_is_historical: true,
    new_uat_execution: false,
    actual_user_signoff: false,
    scenarios: {
      'S4-UAT-01': 'QA_EVIDENCE_AVAILABLE',
      'S4-UAT-02': 'QA_EVIDENCE_AVAILABLE',
      'S4-UAT-03': 'QA_EVIDENCE_AVAILABLE',
      'S4-UAT-04': 'DISCOUNT_SCOPE_REVIEW_REQUIRED',
      'S4-UAT-05': 'QA_CASH_EVIDENCE_AVAILABLE',
      'S4-UAT-06': 'QA_EVIDENCE_REVIEW_REQUIRED',
      'S4-UAT-07': 'QA_EVIDENCE_REVIEW_REQUIRED'
    },
    status: 'HANDOFF_REVIEWED_UAT_NOT_SIGNED'
  };
}

const auth = {};

const accounts = {
  supervisor: ['qa3_admin', 'SUPERVISOR'],
  waiter: ['qa3_waiter', 'WAITER'],
  kitchen: ['qa3_kitchen', 'KITCHEN'],
  cashier: ['qa3_cashier', 'CASHIER']
};

const permissions = {
  waiter: 'SERVE_FOOD',
  kitchen: 'VIEW_KDS',
  cashier: 'PROCESS_PAYMENT'
};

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
        Authorization: `Bearer ${auth[role]}`
      } : {})
    }
  });

  check(
    r.status === expected,
    `HTTP_EXPECTED_${expected}_ACTUAL_${r.status}`
  );

  return expected === 200 ? r.json() : null;
}

async function version() {
  const v = await get('/version');

  check(
    v.environment === 'staging' &&
    v.commit === BUILD,
    'STAGING_BUILD_CHANGED'
  );

  return v.commit;
}

async function login(role) {
  const [username, expectedRole] = accounts[role];

  const password = role === 'supervisor'
    ? process.env.DES05_SUPERVISOR_PASSWORD
    : process.env.DES05_SEED_PASSWORD;

  check(password, 'PASSWORD_MISSING');

  report.login_attempts++;

  const r = await fetch(`${BASE}/api/v1/auth/login`, {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(20000),
    headers: {
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ username, password })
  });

  check(r.status === 200, `LOGIN_FAILED_${role}`);

  const d = await r.json();

  check(d.access_token, 'TOKEN_MISSING');

  auth[role] = d.access_token;

  const me = await get('/api/v1/auth/me', role);

  check(
    me.role === expectedRole &&
    me.outlet_id === OUTLET &&
    Array.isArray(me.permissions),
    'ROLE_SCOPE_MISMATCH'
  );

  for (const view of Object.keys(permissions)) {
    check(
      me.permissions.includes(permissions[view]) ===
        (role === 'supervisor' || role === view),
      'PERMISSION_SCOPE_MISMATCH'
    );
  }

  console.log(`[LOGIN] ${role}: OK`);
}

function dayStart(timestamp) {
  const t = Date.parse(timestamp);

  check(Number.isFinite(t), 'INVALID_TIMESTAMP');

  const d = new Date(t + 7 * 3600000);
  d.setUTCHours(0, 0, 0, 0);

  return d.getTime() - 7 * 3600000;
}

async function dashboard(view, role = view) {
  const d = await get(`/api/v1/dashboard?view=${view}`, role);

  check(
    d.view === view &&
    d[view] &&
    Object.keys(permissions)
      .filter(x => x !== view)
      .every(x => d[x] == null),
    'DASHBOARD_VIEW_SCOPE_MISMATCH'
  );

  check(
    Date.parse(d.day_start) === dayStart(d.generated_at),
    'DASHBOARD_TIMEZONE_MISMATCH'
  );

  return d;
}

async function verifyRoles() {
  let allowed = 0;
  let denied = 0;

  for (const role of Object.keys(accounts)) {
    for (const view of Object.keys(permissions)) {
      if (role === 'supervisor' || role === view) {
        await dashboard(view, role);
        allowed++;
      } else {
        await get(`/api/v1/dashboard?view=${view}`, role, 403);
        denied++;
      }
    }
  }

  check(allowed === 6 && denied === 6, 'RBAC_MATRIX_INVALID');

  report.observations.rbac = {
    allowed,
    denied,
    total: allowed + denied
  };
}

async function snapshot() {
  const tables = await get('/api/v1/tables', 'waiter');
  const queue = await get('/api/v1/kitchen/queue', 'kitchen');
  const ready = await get(
    '/api/v1/kitchen/queue?item_status=READY',
    'kitchen'
  );

  const w = await dashboard('waiter');
  const k = await dashboard('kitchen');
  const c = await dashboard('cashier');

  check(
    Array.isArray(tables) &&
    tables.length > 0 &&
    tables.every(t =>
      t.status === 'AVAILABLE' &&
      t.current_session_id === null &&
      t.ordered_items === 0 &&
      t.ready_items === 0
    ),
    'QA3_TABLES_NOT_CLEAN'
  );

  check(
    Array.isArray(queue) && queue.length === 0 &&
    Array.isArray(ready) && ready.length === 0,
    'QA3_KDS_NOT_CLEAN'
  );

  check(
    new Set([w.day_start, k.day_start, c.day_start]).size === 1,
    'REPORTING_PERIOD_MISMATCH'
  );

  return {
    tables: tables.map(t => ({
      id: t.id,
      code: t.code,
      status: t.status,
      area_id: t.area_id,
      x: t.pos_x,
      y: t.pos_y,
      session: t.current_session_id,
      ordered_items: t.ordered_items,
      ready_items: t.ready_items
    })).sort((a,b) => a.id.localeCompare(b.id)),

    active_queue: queue.length,
    ready_queue: ready.length,

    day_start: c.day_start,

    waiter: {
      serving: w.waiter.tables_serving,
      ready: w.waiter.ready_items,
      billing: w.waiter.billing_tables
    },

    kitchen: {
      queued: k.kitchen.queued,
      preparing: k.kitchen.in_progress,
      done: k.kitchen.done_today,
      late: k.kitchen.late_in_progress
    },

    cashier: {
      gross: c.cashier.collected_today,
      refunded: c.cashier.refunded_today,
      net: c.cashier.net_collected_today,
      cash: c.cashier.cash_expected,
      outstanding: c.cashier.outstanding_total
    }
  };
}

try {
  check(
    git('rev-parse', 'HEAD') === QA &&
    git('branch', '--show-current') === 'ONLY_TESTING',
    'QA_BASELINE_MISMATCH'
  );

  pass('baseline');

  reuse();
  pass('historical_evidence');

  verifyIntegration();
  pass('integration_evidence');

  reviewUAT();
  pass('uat_handoff');

  report.build_before = await version();

  const health = await get('/health');
  const readiness = await get('/ready');

  check(
    health.status === 'ok' &&
    readiness.status === 'ready' &&
    readiness.database === 'connected',
    'STAGING_NOT_READY'
  );

  pass('staging_ready');

  for (const role of Object.keys(accounts)) {
    await login(role);
  }

  pass('role_scope');

  const before = await snapshot();

  report.observations.fixture = {
    table_count: before.tables.length,
    all_available: true,
    active_queue: before.active_queue,
    ready_queue: before.ready_queue
  };

  pass('fixture_clean');

  await verifyRoles();
  pass('dashboard_scope');

  const after = await snapshot();

  assert.deepEqual(after, before, 'SNAPSHOT_CHANGED');

  report.snapshots_unchanged = true;

  report.observations.financial = after.cashier;

  pass('snapshot');

  report.build_after = await version();

  report.build_stable =
    report.build_before === report.build_after;

  check(report.build_stable, 'BUILD_CHANGED');

  pass('build_after');

  check(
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
  save();

  console.log('\n===== LDK-14D EXECUTE RESULT =====');

  console.log(JSON.stringify({
    status: report.accepted
      ? 'READY_FOR_EVIDENCE_REVIEW'
      : 'REVIEW_REQUIRED',
    checkpoints_passed: Object.values(report.checks)
      .filter(v => v === 'PASS').length,
    checkpoints_expected: 11,
    historical_passed: report.historical_passed,
    historical_blocked: report.historical_blocked,
    prior_failed_attempt: report.prior_failed_attempt,
    sit_cases: report.sit_cases,
    uat_readiness: report.uat_readiness,
    observations: report.observations,
    build_stable: report.build_stable,
    snapshots_unchanged: report.snapshots_unchanged,
    business_writes: report.successful_business_writes,
    accepted: report.accepted,
    errors: report.errors,
    evidence: output
  }, null, 2));
}