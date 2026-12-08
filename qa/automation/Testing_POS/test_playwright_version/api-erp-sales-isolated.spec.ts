import {
  test,
  request as apiRequest,
  type APIRequestContext,
} from '@playwright/test';

import { randomUUID } from 'node:crypto';

// ERP Functional Lifecycle Regression
// Backend baseline: 55ee116d
// One isolated QA order, six business checkpoints.
// No external bank transaction or shared configuration changes.

test.describe('ERP Sales | Functional Lifecycle', () => {
  test.describe.configure({
    mode: 'default',
    retries: 0,
    timeout: 120000,
  });

  const approvedBase = 'http://160.191.47.17';

  const expectedSHA =
    '55ee116d203d9738048d9078721115c3ddf353c7';

  const approvedOutlet =
    'e18cd918-24e9-41b0-b733-1eb4e1ac4def';

  const base = (
    process.env.POS_BASE_URL || approvedBase
  ).replace(/\/+$/, '');

  const roles = [
    'waiter',
    'kitchen',
    'cashier',
    'supervisor',
  ] as const;

  type Role = typeof roles[number];

  type Result = {
    status: number;
    body: any;
  };

  type Fixture = {
    tableId: string;
    tableCode: string;
    sessionId?: string;
    orderId?: string;
    menuItemId: string;
    itemIds: string[];
    voidedItemId?: string;
  };

  let client: APIRequestContext;

  let fixture: Fixture | null = null;
  let uncertainMutation = false;
  let cleanupCompleted = false;

  const tokens: Partial<Record<Role, string>> = {};
  const profiles: Partial<Record<Role, any>> = {};

  const passed: string[] = [];
  const failed: string[] = [];

  const log = (message: string) =>
    console.log(`[ERP-QA] ${message}`);

  function check(condition: unknown, message: string) {
    if (!condition) {
      throw new Error(message);
    }
  }

  function blocked(message: string): never {
    throw new Error(`BLOCKED_${message}`);
  }

  function vnDate(timestamp = Date.now()) {
    return new Date(
      timestamp + 7 * 60 * 60 * 1000,
    ).toISOString().slice(0, 10);
  }

  function orderPath() {
    check(fixture?.orderId, 'Order fixture required');

    return `/api/v1/orders/${fixture!.orderId}`;
  }

  // ============================================================
  // 01. EXACT MONEY HELPERS
  // ============================================================

  function cents(value: unknown): bigint {
    check(
      typeof value === 'string' ||
      typeof value === 'number',
      'Decimal money value required',
    );

    const raw = String(value);

    check(
      /^-?\d+(?:\.\d+)?$/.test(raw),
      'Invalid decimal money format',
    );

    const negative = raw.startsWith('-');
    const unsigned = negative ? raw.slice(1) : raw;

    const [whole, fraction = ''] = unsigned.split('.');

    check(
      !/[1-9]/.test(fraction.slice(2)),
      'Money exceeds supported two decimal places',
    );

    const padded = fraction.padEnd(2, '0').slice(0, 2);

    const result =
      BigInt(whole) * BigInt(100) + BigInt(padded);

    return negative ? -result : result;
  }

  function money(value: bigint): string {
    const negative = value < BigInt(0);

    const absolute = negative ? -value : value;

    return (
      (negative ? '-' : '') +
      String(absolute / BigInt(100)) +
      '.' +
      String(absolute % BigInt(100)).padStart(2, '0')
    );
  }

  function equalMoney(
    actual: unknown,
    expected: unknown,
    label: string,
  ) {
    check(
      cents(actual) === cents(expected),
      `${label}: amount mismatch`,
    );
  }

  // ============================================================
  // 02. HTTP HELPERS
  // ============================================================

  async function http(
    method: string,
    path: string,
    role?: Role,
    body?: any,
  ): Promise<Result> {
    const headers: Record<string, string> = {};

    if (role) {
      headers.Authorization = `Bearer ${tokens[role]}`;
    }

    if (method !== 'GET') {
      headers['Idempotency-Key'] = randomUUID();
    }

    try {
      const response = await client.fetch(path, {
        method,
        headers,
        ...(body === undefined ? {} : { data: body }),
        failOnStatusCode: false,
        maxRedirects: 0,
        maxRetries: 0,
        timeout: 20000,
      });

      return {
        status: response.status(),
        body: await response.json().catch(() => null),
      };
    } catch {
      if (method !== 'GET') {
        uncertainMutation = true;
      }

      throw new Error(
        `TRANSPORT_ERROR: ${method} ${path}`,
      );
    }
  }

  async function get(
    path: string,
    role: Role = 'supervisor',
  ) {
    const result = await http('GET', path, role);

    check(
      result.status === 200,
      `GET ${path}: HTTP ${result.status}`,
    );

    return result.body;
  }

  async function write(
    method: string,
    path: string,
    role: Role,
    expected: number,
    body?: any,
  ) {
    const result = await http(method, path, role, body);

    check(
      result.status === expected,
      `${method} ${path}: HTTP ${result.status}; expected ${expected}`,
    );

    return result.body;
  }

  async function post(
    path: string,
    role: Role,
    body?: any,
    expected = 200,
  ) {
    return write('POST', path, role, expected, body);
  }

  async function verifyBuild() {
    const version = await http('GET', '/version');

    if (
      version.status !== 200 ||
      version.body?.commit !== expectedSHA
    ) {
      blocked('BUILD_CHANGED: staging SHA mismatch');
    }
  }

  // ============================================================
  // 03. AUTHENTICATION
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
      blocked(`AUTH: ${role} HTTP ${response!.status()}`);
    }

    const body = await response!.json();

    check(
      typeof body.access_token === 'string' &&
      body.access_token.length > 0,
      'Access token required',
    );

    tokens[role] = body.access_token;

    const profile = await get('/api/v1/auth/me', role);

    if (profile.role !== role.toUpperCase()) {
      blocked(`ROLE: unexpected role for ${role}`);
    }

    if (profile.outlet_id !== approvedOutlet) {
      blocked(`OUTLET: unexpected outlet for ${role}`);
    }

    check(
      Array.isArray(profile.permissions),
      'Effective permissions required',
    );

    profiles[role] = profile;

    log(`ERP role verified: ${role}`);
  }

  function requirePermission(role: Role, permission: string) {
    if (!profiles[role]?.permissions.includes(permission)) {
      blocked(`PERMISSION: ${role} lacks ${permission}`);
    }
  }

  test.beforeAll(async () => {
    if (base !== approvedBase) {
      blocked('ENVIRONMENT: unexpected staging');
    }

    if (
      String(process.env.ERP_WRITE_APPROVED)
        .toLowerCase() !== 'true'
    ) {
      blocked('FIXTURE: explicit QA write approval required');
    }

    const seedPassword =
      process.env.DES05_SEED_PASSWORD;

    const supervisorName =
      process.env.DES05_SUPERVISOR_USERNAME;

    const supervisorPassword =
      process.env.DES05_SUPERVISOR_PASSWORD;

    if (
      !seedPassword ||
      !supervisorName ||
      !supervisorPassword
    ) {
      blocked('AUTH: required credentials absent');
    }

    client = await apiRequest.newContext({
      baseURL: base,
      timeout: 20000,
    });

    await verifyBuild();

    const health = await http('GET', '/health');

    check(
      health.status === 200 &&
      health.body?.status === 'ok',
      'Staging healthcheck failed',
    );

    for (const role of roles) {
      await login(
        role,
        role === 'supervisor'
          ? supervisorName!
          : role,
        role === 'supervisor'
          ? supervisorPassword!
          : seedPassword!,
      );
    }

    requirePermission('waiter', 'ORDER_WRITE');
    requirePermission('waiter', 'SEND_TO_KITCHEN');
    requirePermission('waiter', 'SERVE_FOOD');
    requirePermission('waiter', 'REQUEST_BILLING');
    requirePermission('waiter', 'TABLE_MARK_CLEAN');

    requirePermission('kitchen', 'KITCHEN_ACTION');
    requirePermission('kitchen', 'VIEW_KDS');

    requirePermission('cashier', 'PROCESS_PAYMENT');
    requirePermission('supervisor', 'AUDIT_READ');

    await get(
      `/api/v1/erp/sales?date=${vnDate()}`,
      'supervisor',
    );

    log(
      `ERP FUNCTIONAL preflight OK: SHA ${expectedSHA}; ` +
      `outlet ${approvedOutlet}; all roles verified`,
    );
  });

  // ============================================================
  // 04. DYNAMIC ISOLATED FIXTURE
  // ============================================================

  async function setupFixture() {
    await verifyBuild();

    const tables = await get('/api/v1/tables', 'waiter');

    check(Array.isArray(tables), 'Tables array required');

    const available = tables.filter((table: any) =>
      typeof table.id === 'string' &&
      table.status === 'AVAILABLE' &&
      table.current_session_id == null &&
      Number(table.seats) >= 2,
    ).sort((a: any, b: any) =>
      Number(a.seats) - Number(b.seats) ||
      a.id.localeCompare(b.id),
    );

    if (!available.length) {
      blocked('FIXTURE: no AVAILABLE QA table');
    }

    const menu = await get(
      '/api/v1/menu?available_only=true',
      'waiter',
    );

    const selected = menu.find(
      (item: any) =>
        item.is_available &&
        item.station_id &&
        Number(item.price) > 0,
    );

    if (!selected) {
      blocked('FIXTURE: no positive-price mapped item');
    }

    for (const table of available) {
      fixture = {
        tableId: table.id,
        tableCode: table.code,
        menuItemId: selected.id,
        itemIds: [],
      };

      const opened = await http(
        'POST',
        `/api/v1/tables/${table.id}/open-session`,
        'waiter',
        { guest_count: 2 },
      );

      if ([404, 409].includes(opened.status)) {
        fixture = null;
        continue;
      }

      check(
        opened.status === 201,
        `Open session HTTP ${opened.status}`,
      );

      fixture.sessionId = opened.body?.id;

      check(
        typeof fixture.sessionId === 'string',
        'Session ID required',
      );

      break;
    }

    if (!fixture?.sessionId) {
      blocked('FIXTURE: reservation failed');
    }

    log(
      `ERP reserved: table ${fixture.tableCode}; ` +
      `session ${fixture.sessionId}`,
    );

    const order = await post(
      '/api/v1/orders',
      'waiter',
      { table_session_id: fixture.sessionId },
      201,
    );

    fixture.orderId = order.id;

    check(
      typeof fixture.orderId === 'string',
      'Order ID required',
    );

    const tag = `ERP-QA-${randomUUID()}`;

    const added = await post(
      `${orderPath()}/items`,
      'waiter',
      {
        items: [
          {
            menu_item_id: fixture.menuItemId,
            quantity: 2,
            note: `${tag}-A`,
          },
          {
            menu_item_id: fixture.menuItemId,
            quantity: 1,
            note: `${tag}-B`,
          },
          {
            menu_item_id: fixture.menuItemId,
            quantity: 1,
            note: `${tag}-VOID`,
          },
        ],
      },
      201,
    );

    check(
      added.items.length === 3,
      'Expected three separate order lines',
    );

    const activeA = added.items.find(
      (item: any) => item.note === `${tag}-A`,
    );

    const activeB = added.items.find(
      (item: any) => item.note === `${tag}-B`,
    );

    const toVoid = added.items.find(
      (item: any) => item.note === `${tag}-VOID`,
    );

    check(
      activeA && activeB && toVoid,
      'Isolated item notes must match fixture',
    );

    fixture.itemIds = [activeA.id, activeB.id];

    fixture.voidedItemId = toVoid.id;

    // Remove a CREATED item before sending to kitchen.
    // Backend preserves it in order history as VOIDED.
    const removed = await write(
      'DELETE',
      `${orderPath()}/items/${toVoid.id}`,
      'waiter',
      200,
    );

    check(
      removed.items.find(
        (item: any) => item.id === toVoid.id,
      )?.status === 'VOIDED',
      'Removed item must be VOIDED',
    );

    const sent = await post(
      `${orderPath()}/send-to-kitchen`,
      'waiter',
    );

    check(
      sent.kitchen_queue_entries_created === 2,
      'Only active items may create kitchen tickets',
    );

    // Finish owned KDS tickets before payment.
    for (const id of fixture.itemIds) {
      await post(
        `${orderPath()}/items/${id}/mark-ready`,
        'kitchen',
      );

      await post(
        `${orderPath()}/items/${id}/pickup`,
        'waiter',
      );

      await post(
        `${orderPath()}/items/${id}/served`,
        'waiter',
      );
    }

    const served = await get(orderPath(), 'waiter');

    check(
      served.status === 'SERVED',
      'Order must be SERVED before billing',
    );

    const bill = await post(
      `${orderPath()}/request-billing`,
      'waiter',
    );

    check(
      bill.status === 'BILLING',
      'Order must enter BILLING',
    );

    log(
      `ERP fixture: table ${fixture.tableCode}; ` +
      `order ${fixture.orderId}; ` +
      'two active lines, one VOIDED line; BILLING',
    );
  }

  // ============================================================
  // 05. ERP AND PAYMENT HELPERS
  // ============================================================

  async function ownSale(date: string) {
    const body = await get(
      `/api/v1/erp/sales?date=${date}`,
      'supervisor',
    );

    check(
      body.date === date &&
      Array.isArray(body.sales),
      'ERP response date or schema invalid',
    );

    const matches = body.sales.filter(
      (sale: any) => sale.order_id === fixture!.orderId,
    );

    check(
      matches.length <= 1,
      'Duplicate ERP sale for isolated order',
    );

    return matches[0] ?? null;
  }

  async function orderDetail() {
    const order = await get(orderPath(), 'cashier');

    check(
      order.id === fixture!.orderId &&
      order.table_session_id === fixture!.sessionId,
      'Order ownership mismatch',
    );

    return order;
  }

  async function paymentSummary() {
    const result = await get(
      `${orderPath()}/payments`,
      'cashier',
    );

    check(
      result.order_id === fixture!.orderId,
      'Payment order ID mismatch',
    );

    return result;
  }

  function pass(caseId: string, details: string) {
    passed.push(caseId);

    log(
      `${caseId} assertions OK: ` +
      `order ${fixture!.orderId}; ${details}`,
    );
  }

  async function checkpoint(
    caseId: string,
    assertion: () => void | Promise<void>,
    details: string,
  ) {
    try {
      await assertion();

      pass(caseId, details);
    } catch (error) {
      failed.push(caseId);

      const message = error instanceof Error
        ? error.message
        : 'Unknown assertion failure';

      log(
        `${caseId} ASSERTIONS FAIL: ` +
        `order ${fixture!.orderId}; ${message}`,
      );
    }
  }

  // ============================================================
  // 06. CLEANUP
  // ============================================================

  async function cleanup() {
    if (!fixture || cleanupCompleted) return;

    if (uncertainMutation) {
      log(
        `CLEANUP REQUIRED: uncertain mutation; ` +
        `table ${fixture.tableCode}; ` +
        `order ${fixture.orderId || 'unknown'}`,
      );

      throw new Error(
        'Verify server state before retrying any mutation',
      );
    }

    if (!fixture.orderId) {
      log(
        `CLEANUP REQUIRED: table ${fixture.tableCode}; ` +
        `session ${fixture.sessionId || 'unknown'}`,
      );

      throw new Error('Fixture without confirmed order');
    }

    await verifyBuild();

    let order = await orderDetail();

    if (order.status === 'PAID') {
      await post(`${orderPath()}/close`, 'cashier');

      order = await orderDetail();
    }

    if (order.status !== 'CLOSED') {
      // Do not force a payment merely to hide a failed test.
      log(
        `CLEANUP REQUIRED: table ${fixture.tableCode}; ` +
        `order ${fixture.orderId}; state ${order.status}`,
      );

      throw new Error('Unpaid fixture requires reconciliation');
    }

    const tables = await get(
      '/api/v1/tables',
      'waiter',
    );

    const table = tables.find(
      (row: any) => row.id === fixture!.tableId,
    );

    check(table, 'Owned table not found');

    if (table.status === 'CLEANING') {
      const cleaned = await post(
        `/api/v1/tables/${fixture.tableId}/mark-clean`,
        'waiter',
      );

      check(
        cleaned.status === 'AVAILABLE',
        'Table mark-clean failed',
      );
    } else {
      check(
        table.status === 'AVAILABLE' &&
        table.current_session_id == null,
        'Owned table not safe for cleanup',
      );
    }

    const finalTables = await get(
      '/api/v1/tables',
      'waiter',
    );

    const finalTable = finalTables.find(
      (row: any) => row.id === fixture!.tableId,
    );

    check(
      finalTable?.status === 'AVAILABLE' &&
      finalTable.current_session_id == null,
      'Table not restored to AVAILABLE',
    );

    check(
      (await orderDetail()).status === 'CLOSED',
      'Final order must be CLOSED',
    );

    // Ensure no owned active kitchen tickets remain.
    for (const status of ['QUEUED', 'IN_PROGRESS']) {
      const queue = await get(
        `/api/v1/kitchen/queue?status=${status}`,
        'kitchen',
      );

      check(
        !queue.some(
          (row: any) => row.order_id === fixture!.orderId,
        ),
        'Owned active kitchen tickets remain',
      );
    }

    cleanupCompleted = true;

    log(
      `ERP cleanup: ${fixture.tableCode} AVAILABLE; ` +
      `order ${fixture.orderId} CLOSED; ` +
      'no active owned kitchen tickets',
    );
  }

  test.afterEach(async () => {
    if (fixture && !cleanupCompleted) {
      try {
        await cleanup();
      } catch {
        log(
          `CLEANUP REQUIRED: table ${fixture.tableCode}; ` +
          `order ${fixture.orderId || 'unknown'}`,
        );

        throw new Error('ERP fixture cleanup incomplete');
      }
    }
  });

  test.afterAll(async () => {
    if (client) {
      try {
        await verifyBuild();

        log('ERP final build verification OK');
      } finally {
        await client.dispose();
      }
    }
  });

  // ============================================================
  // 07. FUNCTIONAL LIFECYCLE
  // ============================================================

  test(
    'ERP Functional | Six checkpoints through PAID and CLOSED',
    async () => {
      await setupFixture();

      const date = vnDate();

      const beforeBilling = await orderDetail();

      check(
        beforeBilling.status === 'BILLING',
        'Expected BILLING order',
      );

      // ERP-009: unpaid order must be absent.
      await checkpoint(
        'ERP-009',
        async () => {
          check(
            (await ownSale(date)) === null,
            'Unpaid BILLING order unexpectedly included in ERP',
          );
        },
        'BILLING order excluded from ERP',
      );

      // ========================================================
      // 08. SPLIT CASH PAYMENT
      // ========================================================

      const initial = await paymentSummary();

      check(
        initial.order_status === 'BILLING',
        'Payment order must be BILLING',
      );

      check(
        initial.payments.length === 0,
        'Fixture must not have existing payments',
      );

      equalMoney(
        initial.summary.pending,
        '0',
        'No pending provider reservation',
      );

      const total = cents(initial.summary.remaining);

      if (total < BigInt(2)) {
        blocked('FIXTURE: insufficient amount for split payment');
      }

      const firstAmount = total / BigInt(2);
      const secondAmount = total - firstAmount;

      const first = await post(
        `${orderPath()}/payments`,
        'cashier',
        {
          method: 'CASH',
          amount: money(firstAmount),
          expected_total: initial.summary.total,
          note: 'ERP QA isolated partial payment',
        },
        201,
      );

      check(
        first.payment.status === 'SUCCEEDED' &&
        first.order_status === 'BILLING',
        'Partial payment must remain BILLING',
      );

      equalMoney(
        first.summary.remaining,
        money(secondAmount),
        'Remaining after first payment',
      );

      await checkpoint(
        'ERP-009-PARTIAL',
        async () => {
          check(
            (await ownSale(date)) === null,
            'Partially paid order unexpectedly included in ERP',
          );
        },
        'Partially paid BILLING order excluded',
      );

      // Finish payment with the exact remaining amount.
      await verifyBuild();

      const second = await post(
        `${orderPath()}/payments`,
        'cashier',
        {
          method: 'CASH',
          amount: money(secondAmount),
          expected_total: initial.summary.total,
          note: 'ERP QA isolated final payment',
        },
        201,
      );

      check(
        second.payment.status === 'SUCCEEDED' &&
        second.order_status === 'PAID',
        'Final payment must produce PAID order',
      );

      check(
        first.payment.id !== second.payment.id,
        'Payment IDs must be distinct',
      );

      equalMoney(
        second.summary.remaining,
        '0',
        'No remaining balance',
      );

      if (vnDate() !== date) {
        blocked('DATE_ROLLOVER: Vietnam date changed during payment');
      }

      const paidOrder = await orderDetail();
      const paidSummary = await paymentSummary();

      check(
        paidOrder.status === 'PAID',
        'Order detail must be PAID',
      );

      check(
        paidSummary.payments.length === 2,
        'Exactly two owned payments required',
      );

      const sale = await ownSale(date);

      log(
        `ERP paid checkpoint: order ${fixture!.orderId}; ` +
        `date ${date}; status PAID; ` +
        `sale present ${Boolean(sale)}; ` +
        `fixture total ${money(total)}`,
      );

      // ========================================================
      // 09. ERP-010 - PAID SALE
      // ========================================================

      await checkpoint(
        'ERP-010',
        () => {
          check(sale, 'PAID order missing from ERP');

          check(
            sale.order_id === fixture!.orderId &&
            sale.table_code === fixture!.tableCode,
            'ERP sale identity mismatch',
          );

          check(
            Number.isFinite(Date.parse(sale.paid_at)) &&
            vnDate(Date.parse(sale.paid_at)) === date,
            'ERP paid_at outside expected Vietnam date',
          );

          equalMoney(
            sale.total,
            paidOrder.total,
            'PAID sale total',
          );
        },
        'PAID sale present with correct identity and total',
      );

      // ========================================================
      // 10. ERP-014 - PAYMENT AGGREGATION
      // ========================================================

      await checkpoint(
        'ERP-014',
        () => {
          check(sale, 'PAID sale required for aggregation');

          check(
            Array.isArray(sale.payments) &&
            sale.payments.length === 1,
            'Two CASH payments must aggregate into one method',
          );

          check(
            sale.payments[0].method === 'CASH',
            'ERP payment method mismatch',
          );

          let collected = BigInt(0);

          for (const payment of paidSummary.payments) {
            check(
              payment.status === 'SUCCEEDED' &&
              payment.method === 'CASH',
              'Unexpected payment status or method',
            );

            collected +=
              cents(payment.amount) -
              cents(payment.refunded_amount);
          }

          check(
            collected === total,
            'Collected fixture amount mismatch',
          );

          check(
            cents(sale.payments[0].amount) === collected,
            'ERP collected amount mismatch',
          );
        },
        'two CASH payments aggregated correctly',
      );

      // ========================================================
      // 11. ERP-015 - VOIDED ITEMS EXCLUDED
      // ========================================================

      await checkpoint(
        'ERP-015',
        () => {
          check(sale, 'PAID sale required for line checks');

          const voided = paidOrder.items.find(
            (item: any) =>
              item.id === fixture!.voidedItemId,
          );

          check(
            voided?.status === 'VOIDED',
            'VOIDED history must be preserved',
          );

          const active = paidOrder.items.filter(
            (item: any) => item.status !== 'VOIDED',
          );

          check(
            active.length === 2,
            'Expected two active item lines',
          );

          const expectedQty = active.reduce(
            (sum: number, item: any) =>
              sum + item.quantity,
            0,
          );

          check(
            expectedQty === 3,
            'Expected active quantity equals three',
          );

          let expectedAmount = BigInt(0);

          for (const item of active) {
            expectedAmount +=
              cents(item.unit_price) *
              BigInt(item.quantity);
          }

          check(
            Array.isArray(sale.lines) &&
            sale.lines.length === 1,
            'Same menu item must aggregate into one ERP line',
          );

          const line = sale.lines[0];

          check(
            line.menu_item_id === fixture!.menuItemId &&
            line.quantity === expectedQty,
            'ERP line quantity includes incorrect items',
          );

          check(
            cents(line.amount) === expectedAmount,
            'VOIDED amount must not contribute to ERP line',
          );

          check(
            cents(sale.subtotal) === expectedAmount,
            'VOIDED amount must not contribute to subtotal',
          );
        },
        'VOIDED line excluded; active item quantity and amount correct',
      );

      // ========================================================
      // 12. ERP-016 - ORDER DETAIL RECONCILIATION
      // ========================================================

      await checkpoint(
        'ERP-016',
        () => {
          check(sale, 'PAID sale required for reconciliation');

          const fields = [
            ['subtotal', 'subtotal'],
            ['discount', 'discount_total'],
            ['service_charge', 'service_charge'],
            ['tax_total', 'tax_total'],
            ['total', 'total'],
          ];

          for (const [erpField, orderField] of fields) {
            equalMoney(
              sale[erpField],
              paidOrder[orderField],
              `ERP versus Order Detail ${erpField}`,
            );
          }

          equalMoney(
            sale.total,
            paidSummary.summary.total,
            'ERP versus Payment Summary total',
          );

          equalMoney(
            paidSummary.summary.remaining,
            '0',
            'Final remaining balance',
          );
        },
        'subtotal, discount, service charge, tax and total match Order Detail',
      );

      // ========================================================
      // 13. ERP-011 - PAID TO CLOSED
      // ========================================================

      await verifyBuild();

      const closed = await post(
        `${orderPath()}/close`,
        'cashier',
      );

      check(
        closed.status === 'CLOSED',
        'Close order must produce CLOSED status',
      );

      const closedDetail = await orderDetail();

      check(
        closedDetail.status === 'CLOSED',
        'Order detail must confirm CLOSED',
      );

      const closedPayments = await paymentSummary();

      check(
        closedPayments.payments.length === 2,
        'Closing order must preserve both payment records',
      );

      equalMoney(
        closedPayments.summary.paid,
        paidSummary.summary.paid,
        'Paid amount must remain unchanged after close',
      );

      equalMoney(
        closedDetail.total,
        paidOrder.total,
        'Order total must remain unchanged after close',
      );

      const afterClose = await ownSale(date);

      log(
        `ERP closed checkpoint: order ${fixture!.orderId}; ` +
        `date ${date}; status CLOSED; ` +
        `sale before close ${Boolean(sale)}; ` +
        `sale after close ${Boolean(afterClose)}; ` +
        'payment records preserved',
      );

      await checkpoint(
        'ERP-011',
        () => {
          check(
            sale,
            'Missing PAID baseline; retention cannot be verified',
          );

          check(
            afterClose,
            'ERP_REVENUE_RETENTION: paid sale disappeared after CLOSED',
          );

          equalMoney(
            afterClose.total,
            sale.total,
            'ERP revenue retained after close',
          );

          check(
            JSON.stringify(afterClose.payments) ===
            JSON.stringify(sale.payments),
            'ERP payment aggregation changed after close',
          );
        },
        'ERP retains collected revenue after CLOSED',
      );

      // Cleanup before reporting the overall result.
      await cleanup();

      await verifyBuild();

      log(
        `ERP functional summary: ` +
        `passed ${passed.length}; failed ${failed.length}; ` +
        'cleanup complete',
      );

      if (failed.length > 0) {
        throw new Error(
          `ERP_FUNCTIONAL_ASSERTIONS_FAILED: ${failed.join(', ')}`,
        );
      }
    },
  );

  // ============================================================
  // 14. ERP-013 - CROSS-OUTLET ISOLATION
  // ============================================================

  test.skip(
    'ERP-013 | Cross-outlet Isolation - BLOCKED_NO_SECOND_OUTLET',
    async () => {
      // Requires a separately authorized QA outlet account.
      // No new outlet, staff or permissions are created.
    },
  );
});
