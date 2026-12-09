import test from 'node:test';
import assert from 'node:assert/strict';

import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  evaluateAcceptance,
  assertFinalAcceptance,
} from '../ldk_kds_acceptance_v2.mjs';

const SHA = 'a'.repeat(40);

const REPO = fileURLToPath(
  new URL('../../../../../', import.meta.url),
);

const HISTORICAL_COMMIT =
  'df8b9fdb869122350f90e6c9061447074307f5dc';

const HISTORICAL_EVIDENCE =
  'evidence/AFG_POS/' +
  'LDK_KDS_STAGING_FUNCTIONAL_' +
  '2026-12-09T03-34-39-626Z.json';

function goodReport() {
  return {
    results: {
      'QA-KDS-001': 'PASS_CANDIDATE',
      'QA-KDS-002': 'PASS_CANDIDATE',
      'QA-KDS-003': 'PASS_CANDIDATE',
      'QA-KDS-006': 'PASS_CANDIDATE',
      'QA-KDS-009': 'PASSED_BRANCH_ONLY',
    },

    full_case_candidates: 4,
    branch_only_passed: 1,

    failure_reason: null,
    uncertain_mutation: false,
    browser_cleanup_warning: false,
    final_verification_error: null,

    orders_created: 2,
    items_created: 3,
    payments_created: 2,

    expected_validation_rejections: 6,
    browser_mutations_forwarded: 6,
    unexpected_writes_blocked: 0,
    business_requests: 48,

    foreign_resources_unchanged: true,
    active_owned_tickets: 0,

    deactivated_tables: 2,
    deactivated_areas: 1,
    deactivated_menu_items: 2,
    deactivated_stations: 1,

    fixtures: [
      { paid: true, closed: true },
      { paid: true, closed: true },
    ],

    expected_sha: SHA,
    build_before: SHA,
    build_after: SHA,
    build_stable: true,

    cleanup: 'PASS',

    screenshots: Array.from(
      { length: 9 },
      (_, i) => `test_${i}.png`,
    ),
  };
}

// Positive baseline.

test('all 23 acceptance gates pass', () => {
  const r = evaluateAcceptance(goodReport());

  assert.equal(r.acceptance_gate_count, 23);
  assert.equal(r.acceptance_gate_passed, 23);
  assert.equal(r.acceptance_gate_failed, 0);

  assert.deepEqual(r.failed_gates, []);

  assert.equal(r.computed_accepted, true);
  assert.equal(r.accepted, true);
});

// One independent negative test for each gate.

const mutations = {

  CandidateCount:
    r => { r.full_case_candidates = 3; },

  BranchOnlyCount:
    r => { r.branch_only_passed = 0; },

  NoFailure:
    r => { r.failure_reason = 'TEST_FAILURE'; },

  NoUncertainMutation:
    r => { r.uncertain_mutation = true; },

  NoBrowserWarning:
    r => { r.browser_cleanup_warning = true; },

  NoFinalError:
    r => { r.final_verification_error = 'ERROR'; },

  OrdersCreated:
    r => { r.orders_created = 1; },

  ItemsCreated:
    r => { r.items_created = 2; },

  PaymentsCreated:
    r => { r.payments_created = 1; },

  ValidationRejections:
    r => { r.expected_validation_rejections = 5; },

  BrowserMutations:
    r => { r.browser_mutations_forwarded = 7; },

  UnexpectedWrites:
    r => { r.unexpected_writes_blocked = 1; },

  BusinessRequests:
    r => { r.business_requests = 49; },

  ForeignResources:
    r => { r.foreign_resources_unchanged = false; },

  ActiveOwnedTickets:
    r => { r.active_owned_tickets = 1; },

  DeactivatedTables:
    r => { r.deactivated_tables = 1; },

  DeactivatedAreas:
    r => { r.deactivated_areas = 0; },

  DeactivatedMenus:
    r => { r.deactivated_menu_items = 1; },

  DeactivatedStations:
    r => { r.deactivated_stations = 0; },

  FixturesClosed:
    r => { r.fixtures[0].closed = false; },

  BuildStable:
    r => { r.build_after = 'b'.repeat(40); },

  Cleanup:
    r => { r.cleanup = 'PENDING_MANUAL'; },

  Screenshots:
    r => { r.screenshots.pop(); },
};

for (const [name, mutate] of
  Object.entries(mutations)) {

  test(`reject exactly one failed gate: ${name}`, () => {
    const input = goodReport();

    mutate(input);

    const result = evaluateAcceptance(input);

    assert.equal(result.accepted, false);

    assert.equal(
      result.acceptance_gate_passed,
      22,
    );

    assert.equal(
      result.acceptance_gate_failed,
      1,
    );

    assert.deepEqual(
      result.failed_gates,
      [name],
    );
  });
}

// Reject incomplete evidence.

test('missing evidence cannot pass', () => {
  const result = evaluateAcceptance({});

  assert.equal(result.accepted, false);

  assert.ok(result.failed_gates.length > 0);
});

test('empty fixture list cannot pass', () => {
  const input = goodReport();

  input.fixtures = [];

  assert.equal(
    evaluateAcceptance(input).acceptance_gates
      .FixturesClosed,
    false,
  );
});

test('duplicate screenshot names cannot pass', () => {
  const input = goodReport();

  input.screenshots[8] = input.screenshots[0];

  assert.equal(
    evaluateAcceptance(input).acceptance_gates
      .Screenshots,
    false,
  );
});

test('missing uncertainty flag cannot pass', () => {
  const input = goodReport();

  delete input.uncertain_mutation;

  assert.equal(
    evaluateAcceptance(input).acceptance_gates
      .NoUncertainMutation,
    false,
  );
});

test('negative business request count cannot pass', () => {
  const input = goodReport();

  input.business_requests = -1;

  assert.equal(
    evaluateAcceptance(input).acceptance_gates
      .BusinessRequests,
    false,
  );
});

// Serialization consistency.

test('positive JSON round-trip stays consistent', () => {
  const input = goodReport();

  Object.assign(
    input,
    evaluateAcceptance(input),
  );

  const saved =
    JSON.parse(JSON.stringify(input));

  assert.equal(
    assertFinalAcceptance(saved),
    true,
  );
});

test('negative JSON round-trip stays consistent', () => {
  const input = goodReport();

  input.cleanup = 'PENDING_MANUAL';

  Object.assign(
    input,
    evaluateAcceptance(input),
  );

  const saved =
    JSON.parse(JSON.stringify(input));

  assert.equal(saved.accepted, false);

  assert.equal(
    assertFinalAcceptance(saved),
    true,
  );
});

test('tampered accepted flag is detected', () => {
  const input = goodReport();

  Object.assign(
    input,
    evaluateAcceptance(input),
  );

  input.accepted = false;

  assert.throws(
    () => assertFinalAcceptance(input),
    /EVIDENCE_ACCEPTANCE_MISMATCH:accepted/,
  );
});

test('tampered gate result is detected', () => {
  const input = goodReport();

  Object.assign(
    input,
    evaluateAcceptance(input),
  );

  input.acceptance_gates.Cleanup = false;

  assert.throws(
    () => assertFinalAcceptance(input),
    /EVIDENCE_ACCEPTANCE_MISMATCH/,
  );
});

// Reconcile immutable historical evidence.
// No modification of original evidence.

test('V1 historical verdict mismatch is reproduced offline', () => {
  const raw = execFileSync(
    'git',
    [
      'show',
      `${HISTORICAL_COMMIT}:${HISTORICAL_EVIDENCE}`,
    ],
    {
      cwd: REPO,
      encoding: 'utf8',
      maxBuffer: 16 * 1024 * 1024,
    },
  );

  const historical = JSON.parse(raw);

  const result = evaluateAcceptance(historical);

  assert.equal(historical.accepted, false);
  assert.equal(result.accepted, true);
  assert.equal(result.acceptance_gate_count, 23);
  assert.equal(result.acceptance_gate_failed, 0);

  console.log(
    'HISTORICAL_RECORDED_ACCEPTED:',
    historical.accepted,
  );

  console.log(
    'HISTORICAL_RECOMPUTED_ACCEPTED:',
    result.accepted,
  );

  console.log(
    'HISTORICAL_VERDICT_MISMATCH:',
    historical.accepted !== result.accepted,
  );

  // Historical report is not rewritten.
  assert.equal(historical.accepted, false);
});