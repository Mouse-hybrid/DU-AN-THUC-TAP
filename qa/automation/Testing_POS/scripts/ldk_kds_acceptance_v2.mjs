import { isDeepStrictEqual } from 'node:util';

export const ACCEPTANCE_GATE_VERSION = '2.0';

export const EXPECTED_CANDIDATES = Object.freeze([
  'QA-KDS-001',
  'QA-KDS-002',
  'QA-KDS-003',
  'QA-KDS-006',
]);

export const EXPECTED_BRANCH_ONLY = 'QA-KDS-009';

export function evaluateAcceptance(report) {
  const r =
    report && typeof report === 'object'
      ? report
      : {};

  const results = r.results || {};

  const gates = {

    CandidateCount:
      r.full_case_candidates === 4 &&
      EXPECTED_CANDIDATES.every(
        id => results[id] === 'PASS_CANDIDATE',
      ) &&
      Object.values(results).filter(
        value => value === 'PASS_CANDIDATE',
      ).length === 4,

    BranchOnlyCount:
      r.branch_only_passed === 1 &&
      results[EXPECTED_BRANCH_ONLY] ===
        'PASSED_BRANCH_ONLY' &&
      Object.values(results).filter(
        value => value === 'PASSED_BRANCH_ONLY',
      ).length === 1,

    NoFailure:
      !r.failure_reason,

    NoUncertainMutation:
      r.uncertain_mutation === false,

    NoBrowserWarning:
      !r.browser_cleanup_warning,

    NoFinalError:
      !r.final_verification_error,

    OrdersCreated:
      r.orders_created === 2,

    ItemsCreated:
      r.items_created === 3,

    PaymentsCreated:
      r.payments_created === 2,

    ValidationRejections:
      r.expected_validation_rejections === 6,

    BrowserMutations:
      r.browser_mutations_forwarded === 6,

    UnexpectedWrites:
      r.unexpected_writes_blocked === 0,

    BusinessRequests:
      Number.isInteger(r.business_requests) &&
      r.business_requests >= 0 &&
      r.business_requests <= 48,

    ForeignResources:
      r.foreign_resources_unchanged === true,

    ActiveOwnedTickets:
      r.active_owned_tickets === 0,

    DeactivatedTables:
      r.deactivated_tables === 2,

    DeactivatedAreas:
      r.deactivated_areas === 1,

    DeactivatedMenus:
      r.deactivated_menu_items === 2,

    DeactivatedStations:
      r.deactivated_stations === 1,

    FixturesClosed:
      Array.isArray(r.fixtures) &&
      r.fixtures.length === 2 &&
      r.fixtures.every(
        f => f?.paid === true &&
             f?.closed === true,
      ),

    BuildStable:
      r.build_stable === true &&
      typeof r.expected_sha === 'string' &&
      /^[0-9a-f]{40}$/i.test(r.expected_sha) &&
      r.build_before === r.expected_sha &&
      r.build_after === r.expected_sha,

    Cleanup:
      r.cleanup === 'PASS',

    Screenshots:
      Array.isArray(r.screenshots) &&
      r.screenshots.length === 9 &&
      new Set(r.screenshots).size === 9 &&
      r.screenshots.every(
        name =>
          typeof name === 'string' &&
          /\.png$/i.test(name),
      ),
  };

  const acceptanceGates =
    Object.fromEntries(
      Object.entries(gates).map(
        ([name, value]) => [name, value === true],
      ),
    );

  const failedGates =
    Object.entries(acceptanceGates)
      .filter(([, passed]) => !passed)
      .map(([name]) => name);

  const count =
    Object.keys(acceptanceGates).length;

  const accepted = failedGates.length === 0;

  return {
    acceptance_gate_version:
      ACCEPTANCE_GATE_VERSION,

    acceptance_gate_count:
      count,

    acceptance_gate_passed:
      count - failedGates.length,

    acceptance_gate_failed:
      failedGates.length,

    acceptance_gates:
      acceptanceGates,

    failed_gates:
      failedGates,

    computed_accepted:
      accepted,

    accepted,
  };
}

export function assertFinalAcceptance(report) {
  const recomputed =
    evaluateAcceptance(report);

  for (const [key, value] of
    Object.entries(recomputed)) {

    if (!isDeepStrictEqual(report[key], value)) {
      throw new Error(
        `EVIDENCE_ACCEPTANCE_MISMATCH:${key}`,
      );
    }
  }

  return true;
}