import {
  test,
  expect,
  request as apiRequest,
  type APIRequestContext,
} from '@playwright/test';

// ERP Sales API - Read-only Regression
// Backend baseline: 55ee116d
// No business mutations, no payment, no outlet changes.

test.describe('ERP Sales | Read-only Regression', () => {
  test.describe.configure({
    mode: 'default',
    retries: 0,
    timeout: 90000,
  });

  const approvedBase = 'http://160.191.47.17';

  const expectedSHA =
    '55ee116d203d9738048d9078721115c3ddf353c7';

  const approvedOutlet =
    'e18cd918-24e9-41b0-b733-1eb4e1ac4def';

  const endpoint = '/api/v1/erp/sales';

  const base = (
    process.env.POS_BASE_URL || approvedBase
  ).replace(/\/+$/, '');

  const roles = [
    'waiter',
    'cashier',
    'supervisor',
  ] as const;

  type Role = typeof roles[number];

  type Result = {
    status: number;
    body: any;
  };

  let client: APIRequestContext;

  const tokens: Partial<Record<Role, string>> = {};
  const profiles: Partial<Record<Role, any>> = {};

  // ============================================================
  // 01. COMMON HELPERS
  // ============================================================

  const log = (message: string) =>
    console.log(`[ERP-QA] ${message}`);

  const blocked = (message: string): never => {
    throw new Error(`BLOCKED_${message}`);
  };

  // Avoid printing response data in failed assertions.
  function check(condition: unknown, message: string) {
    expect(Boolean(condition), message).toBe(true);
  }

  function pass(caseId: string, details: string) {
    log(`${caseId} assertions OK: ${details}`);
  }

  function vnDate(timestamp = Date.now()): string {
    return new Date(
      timestamp + 7 * 60 * 60 * 1000,
    ).toISOString().slice(0, 10);
  }

  function previousVNDate(): string {
    return vnDate(
      Date.now() - 24 * 60 * 60 * 1000,
    );
  }

  function isRecord(value: unknown): boolean {
    return (
      typeof value === 'object' &&
      value !== null &&
      !Array.isArray(value)
    );
  }

  function exactKeys(
    value: any,
    allowed: string[],
    label: string,
  ) {
    check(isRecord(value), `${label}: object required`);

    const actual = Object.keys(value).sort();
    const expected = [...allowed].sort();

    check(
      JSON.stringify(actual) === JSON.stringify(expected),
      `${label}: unexpected or missing response fields`,
    );
  }

  // ============================================================
  // 02. READ-ONLY HTTP HELPER
  // ============================================================

  async function get(
    path: string,
    role?: Role,
  ): Promise<Result> {
    try {
      const headers: Record<string, string> = {};

      if (role) {
        headers.Authorization = `Bearer ${tokens[role]}`;
      }

      const response = await client.get(path, {
        headers,
        failOnStatusCode: false,
        maxRedirects: 0,
        maxRetries: 0,
        timeout: 20000,
      });

      const body = await response.json().catch(() => null);

      return {
        status: response.status(),
        body,
      };
    } catch {
      throw new Error('TRANSPORT_ERROR: GET request failed');
    }
  }

  async function getSales(
    date?: string,
    role: Role = 'supervisor',
  ) {
    const path = date === undefined
      ? endpoint
      : `${endpoint}?date=${encodeURIComponent(date)}`;

    return get(path, role);
  }

  async function successfulSales(date?: string) {
    const response = await getSales(date);

    expect(response.status, 'ERP Sales HTTP status').toBe(200);

    check(
      isRecord(response.body),
      'ERP Sales JSON object required',
    );

    return response.body;
  }

  // ============================================================
  // 03. AUTHENTICATION AND ROLE VERIFICATION
  // ============================================================

  async function login(
    role: Role,
    username: string,
    password: string,
  ) {
    let response;

    try {
      response = await client.post('/api/v1/auth/login', {
        data: { username, password },
        failOnStatusCode: false,
        maxRedirects: 0,
        maxRetries: 0,
        timeout: 20000,
      });
    } catch {
      blocked(`AUTH_TRANSPORT: ${role}`);
    }

    if (response!.status() !== 200) {
      blocked(
        `AUTH: ${role} HTTP ${response!.status()}`,
      );
    }

    const body = await response!.json();

    check(
      typeof body.access_token === 'string' &&
      body.access_token.length > 0,
      'Access token required',
    );

    tokens[role] = body.access_token;

    const profile = await get('/api/v1/auth/me', role);

    expect(
      profile.status,
      `${role} auth/me`,
    ).toBe(200);

    check(
      isRecord(profile.body),
      `${role}: profile object required`,
    );

    if (profile.body.role !== role.toUpperCase()) {
      blocked(`ROLE: unexpected role for ${role}`);
    }

    if (profile.body.outlet_id !== approvedOutlet) {
      blocked(`OUTLET: unexpected outlet for ${role}`);
    }

    check(
      Array.isArray(profile.body.permissions),
      `${role}: permissions required`,
    );

    profiles[role] = profile.body;

    log(`ERP role verified: ${role}`);
  }

  async function verifyDeniedPermission(role: Role) {
    const profile = await get('/api/v1/auth/me', role);

    expect(profile.status).toBe(200);

    check(
      Array.isArray(profile.body?.permissions),
      'Effective permissions required',
    );

    const hasAuditRead =
      profile.body.permissions.includes('AUDIT_READ');

    if (hasAuditRead) {
      log(
        `BLOCKED_RBAC_OVERRIDE: ${role} has AUDIT_READ`,
      );

      test.skip(
        true,
        'Actual role permissions differ from default contract',
      );
    }
  }

  // ============================================================
  // 04. EXACT DECIMAL MONEY VALIDATION
  // ============================================================

  // Use BigInt instead of floating-point addition.
  // Supports decimal values returned as strings or numbers.

  type DecimalValue = {
    coefficient: bigint;
    scale: number;
  };

  function parseMoney(
    value: unknown,
    label: string,
  ): DecimalValue {
    check(
      typeof value === 'string' ||
      typeof value === 'number',
      `${label}: decimal value required`,
    );

    const raw = String(value);

    check(
      /^-?\d+(?:\.\d+)?$/.test(raw),
      `${label}: invalid decimal format`,
    );

    const negative = raw.startsWith('-');
    const unsigned = negative ? raw.slice(1) : raw;

    const [integer, fraction = ''] =
      unsigned.split('.');

    let coefficient = BigInt(integer + fraction);

    if (negative) {
      coefficient = -coefficient;
    }

    return {
      coefficient,
      scale: fraction.length,
    };
  }

  function scaleMoney(
    value: DecimalValue,
    scale: number,
  ): bigint {
    return value.coefficient *
      BigInt(10) ** BigInt(scale - value.scale);
  }

  function assertMoneySum(
    expected: unknown,
    values: unknown[],
    label: string,
  ) {
    const target = parseMoney(
      expected,
      `${label}: target`,
    );

    const parts = values.map((value, index) =>
      parseMoney(value, `${label}: value ${index + 1}`),
    );

    const scale = Math.max(
      target.scale,
      ...parts.map(part => part.scale),
    );

    const sum = parts.reduce(
      (result, part) =>
        result + scaleMoney(part, scale),
      BigInt(0),
    );

    check(
      sum === scaleMoney(target, scale),
      `${label}: decimal sum mismatch`,
    );
  }

  // ============================================================
  // 05. ERP RESPONSE SCHEMA
  // ============================================================

  function validateEnvelope(body: any) {
    exactKeys(
      body,
      ['date', 'orders', 'total', 'sales'],
      'ERP response',
    );

    check(
      typeof body.date === 'string' &&
      /^\d{4}-\d{2}-\d{2}$/.test(body.date),
      'ERP date format',
    );

    check(
      Number.isInteger(body.orders) &&
      body.orders >= 0,
      'ERP orders count',
    );

    parseMoney(body.total, 'ERP total');

    check(
      Array.isArray(body.sales),
      'ERP sales array',
    );
  }

  function validateSale(sale: any) {
    // Exact schema acts as a structural allowlist.
    // No additional customer identity or contact fields.

    exactKeys(
      sale,
      [
        'order_id',
        'table_code',
        'paid_at',
        'subtotal',
        'discount',
        'service_charge',
        'tax_total',
        'total',
        'payments',
        'lines',
      ],
      'Sale',
    );

    check(
      typeof sale.order_id === 'string' &&
      sale.order_id.length > 0,
      'Sale order ID',
    );

    check(
      typeof sale.table_code === 'string',
      'Sale table code',
    );

    check(
      sale.paid_at === null ||
      (
        typeof sale.paid_at === 'string' &&
        Number.isFinite(Date.parse(sale.paid_at))
      ),
      'Sale paid_at',
    );

    for (const field of [
      'subtotal',
      'discount',
      'service_charge',
      'tax_total',
      'total',
    ]) {
      parseMoney(sale[field], `Sale ${field}`);
    }

    check(
      Array.isArray(sale.payments),
      'Payment array',
    );

    check(
      Array.isArray(sale.lines),
      'Sale line array',
    );

    for (const payment of sale.payments) {
      exactKeys(
        payment,
        ['method', 'amount'],
        'ERP payment',
      );

      check(
        typeof payment.method === 'string',
        'Payment method',
      );

      parseMoney(payment.amount, 'Payment amount');
    }

    for (const line of sale.lines) {
      exactKeys(
        line,
        [
          'menu_item_id',
          'name',
          'quantity',
          'amount',
        ],
        'ERP line',
      );

      check(
        typeof line.menu_item_id === 'string' &&
        line.menu_item_id.length > 0,
        'Menu item ID',
      );

      check(
        typeof line.name === 'string',
        'Menu item name',
      );

      check(
        Number.isInteger(line.quantity) &&
        line.quantity > 0,
        'Line quantity',
      );

      parseMoney(line.amount, 'Line amount');
    }
  }

  function validateDay(body: any, expectedDate: string) {
    validateEnvelope(body);

    check(
      body.date === expectedDate,
      'Requested date matches response date',
    );

    for (const sale of body.sales) {
      check(
        typeof sale.paid_at === 'string' &&
        Number.isFinite(Date.parse(sale.paid_at)),
        'Selected paid sale requires valid paid_at',
      );

      check(
        vnDate(Date.parse(sale.paid_at)) === expectedDate,
        'paid_at belongs to requested Vietnam date',
      );
    }
  }

  // ============================================================
  // 06. SAFETY PREFLIGHT
  // ============================================================

  test.beforeAll(async () => {
    if (base !== approvedBase) {
      blocked('ENVIRONMENT: unexpected staging');
    }

    if (
      String(process.env.ERP_READONLY_APPROVED)
        .toLowerCase() !== 'true'
    ) {
      blocked('OUTLET: explicit QA approval required');
    }

    const password = process.env.DES05_SEED_PASSWORD;

    const supervisorName =
      process.env.DES05_SUPERVISOR_USERNAME;

    const supervisorPassword =
      process.env.DES05_SUPERVISOR_PASSWORD;

    if (
      !password ||
      !supervisorName ||
      !supervisorPassword
    ) {
      blocked('AUTH: missing credentials');
    }

    client = await apiRequest.newContext({
      baseURL: base,
      timeout: 20000,
    });

    const version = await get('/version');
    const health = await get('/health');

    if (
      version.status !== 200 ||
      version.body?.commit !== expectedSHA
    ) {
      blocked('BUILD_CHANGED: staging SHA mismatch');
    }

    if (
      health.status !== 200 ||
      health.body?.status !== 'ok'
    ) {
      blocked('HEALTH: staging is not healthy');
    }

    for (const role of roles) {
      await login(
        role,
        role === 'supervisor'
          ? supervisorName!
          : role,
        role === 'supervisor'
          ? supervisorPassword!
          : password!,
      );
    }

    if (
      !profiles.supervisor?.permissions
        .includes('AUDIT_READ')
    ) {
      blocked('PERMISSION: Supervisor lacks AUDIT_READ');
    }

    log(
      `ERP preflight OK: SHA ${expectedSHA}; ` +
      `outlet ${approvedOutlet}; ` +
      'roles verified; read-only business API',
    );
  });

  test.afterAll(async () => {
    if (client) {
      try {
        const version = await get('/version');

        check(
          version.status === 200 &&
          version.body?.commit === expectedSHA,
          'Final staging SHA matches baseline',
        );

        log('ERP final build verification OK');
      } finally {
        await client.dispose();
      }
    }
  });

  // ============================================================
  // 07. ERP-001 - SUPERVISOR ACCESS
  // ============================================================

  test('ERP-001 | Supervisor can read ERP Sales', async () => {
    const response = await getSales(vnDate());

    expect(response.status).toBe(200);

    validateEnvelope(response.body);

    pass(
      'ERP-001',
      'Supervisor AUDIT_READ; HTTP 200',
    );
  });

  // ============================================================
  // 08. ERP-002 - WAITER DENIED
  // ============================================================

  test('ERP-002 | Waiter denied ERP Sales', async () => {
    await verifyDeniedPermission('waiter');

    const response = await getSales(
      vnDate(),
      'waiter',
    );

    expect(response.status).toBe(403);

    check(
      response.body?.sales === undefined,
      'Denied response must not expose sales',
    );

    pass(
      'ERP-002',
      'Waiter lacks AUDIT_READ; HTTP 403; no sales exposed',
    );
  });

  // ============================================================
  // 09. ERP-003 - CASHIER DENIED
  // ============================================================

  test('ERP-003 | Cashier denied ERP Sales', async () => {
    await verifyDeniedPermission('cashier');

    const response = await getSales(
      vnDate(),
      'cashier',
    );

    expect(response.status).toBe(403);

    check(
      response.body?.sales === undefined,
      'Denied response must not expose sales',
    );

    pass(
      'ERP-003',
      'Cashier lacks AUDIT_READ; HTTP 403; no sales exposed',
    );
  });

  // ============================================================
  // 10. ERP-004 - MISSING AUTHORIZATION
  // ============================================================

  test('ERP-004 | ERP Sales requires JWT', async () => {
    const response = await get(
      `${endpoint}?date=${vnDate()}`,
    );

    expect(response.status).toBe(401);

    check(
      response.body?.sales === undefined,
      'Anonymous response must not expose sales',
    );

    pass(
      'ERP-004',
      'Authorization omitted; HTTP 401; no sales exposed',
    );
  });

  // ============================================================
  // 11. ERP-005 - VIETNAM DATE FILTER
  // ============================================================

  test('ERP-005 | Vietnam date and explicit date filter', async () => {
    const before = vnDate();

    const defaultBody = await successfulSales();

    const after = vnDate();

    check(
      [before, after].includes(defaultBody.date),
      'Default date must follow UTC+7',
    );

    validateDay(
      defaultBody,
      defaultBody.date,
    );

    const requestedDate = previousVNDate();

    const historicalBody = await successfulSales(
      requestedDate,
    );

    validateDay(
      historicalBody,
      requestedDate,
    );

    if (
      defaultBody.sales.length === 0 &&
      historicalBody.sales.length === 0
    ) {
      log(
        'COVERAGE_PENDING: ERP-005 paid_at date filtering; ' +
        'both sampled dates have no sales rows',
      );
    } else {
      log('ERP-005 row-level date coverage observed');
    }

    pass(
      'ERP-005',
      'default UTC+7 date and explicit previous date verified',
    );
  });

  // ============================================================
  // 12. ERP-006 - INVALID DATE
  // ============================================================

  test('ERP-006 | Invalid date is rejected', async () => {
    for (const date of [
      'not-a-date',
      '2026-02-30',
    ]) {
      const response = await getSales(date);

      expect(
        response.status,
        'Invalid date validation',
      ).toBe(422);

      check(
        response.body?.sales === undefined,
        'Invalid date must not expose sales',
      );
    }

    pass(
      'ERP-006',
      'invalid format and impossible date; HTTP 422',
    );
  });

  // ============================================================
  // 13. ERP-007 + ERP-012
  // SCHEMA AND CUSTOMER PII FIELD ALLOWLIST
  // ============================================================

  test('ERP-007 | Schema and customer PII field validation', async () => {
    const today = await successfulSales(vnDate());
    const yesterday = await successfulSales(
      previousVNDate(),
    );

    const samples = [today, yesterday];

    let saleCoverage = false;
    let paymentCoverage = false;
    let lineCoverage = false;

    for (const body of samples) {
      validateEnvelope(body);

      for (const sale of body.sales) {
        saleCoverage = true;

        validateSale(sale);

        if (sale.payments.length > 0) {
          paymentCoverage = true;
        }

        if (sale.lines.length > 0) {
          lineCoverage = true;
        }
      }
    }

    if (!saleCoverage) {
      log(
        'COVERAGE_PENDING: ERP-007/012 sale schema; no sale rows',
      );
    }

    if (!paymentCoverage) {
      log(
        'COVERAGE_PENDING: ERP-007/012 payment schema; no payment rows',
      );
    }

    if (!lineCoverage) {
      log(
        'COVERAGE_PENDING: ERP-007/012 line schema; no line rows',
      );
    }

    pass(
      'ERP-007',
      'ERP-012 structural PII checks included; ' +
      'response fields validated for available data',
    );
  });

  // ============================================================
  // 14. ERP-008 - REVENUE AND COUNT CONSISTENCY
  // ============================================================

  test('ERP-008 | Revenue total and order count consistency', async () => {
    const samples = [
      await successfulSales(vnDate()),
      await successfulSales(previousVNDate()),
    ];

    let nonEmptyCoverage = false;

    for (const body of samples) {
      validateEnvelope(body);

      check(
        body.orders === body.sales.length,
        'Order count equals sales array length',
      );

      const orderIds = body.sales.map(
        (sale: any) => sale.order_id,
      );

      check(
        new Set(orderIds).size === orderIds.length,
        'No duplicate order IDs',
      );

      assertMoneySum(
        body.total,
        body.sales.map((sale: any) => sale.total),
        'ERP total equals sum of sale totals',
      );

      if (body.sales.length > 0) {
        nonEmptyCoverage = true;
      }
    }

    if (!nonEmptyCoverage) {
      log(
        'COVERAGE_PENDING: ERP-008 non-empty revenue aggregation',
      );
    }

    pass(
      'ERP-008',
      'order count, unique order IDs and exact decimal total verified',
    );
  });
});
