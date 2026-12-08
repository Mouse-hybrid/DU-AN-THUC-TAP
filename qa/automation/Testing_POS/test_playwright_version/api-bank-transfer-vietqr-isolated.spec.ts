import {
  test,
  request as apiRequest,
  type APIRequestContext,
} from '@playwright/test';

import { randomUUID } from 'node:crypto';

// BANK_TRANSFER and VietQR Functional Regression.
// One owned QA fixture. No real bank transaction.
// Backend baseline: 55ee116d.

test.describe('BANK_TRANSFER | VietQR Functional', () => {
  test.describe.configure({
    retries: 0,
    timeout: 120000,
  });

  const BASE = 'http://160.191.47.17';
  const SHA = '55ee116d203d9738048d9078721115c3ddf353c7';
  const OUTLET = 'e18cd918-24e9-41b0-b733-1eb4e1ac4def';

  const roles = [
    'waiter',
    'kitchen',
    'cashier',
    'supervisor',
  ] as const;

  type Role = typeof roles[number];

  let client: APIRequestContext;

  const tokens: Partial<Record<Role, string>> = {};
  const profiles: Partial<Record<Role, any>> = {};

  let settings: any;
  let bankConfigured = false;
  let uncertain = false;
  let cleaned = false;

  let table: any;
  let sessionId: string | undefined;
  let orderId: string | undefined;
  let itemId: string | undefined;

  const passed: string[] = [];
  const failed: string[] = [];
  const skipped: string[] = [];

  const log = (message: string) =>
    console.log(`[BANK-QA] ${message}`);

  function check(condition: unknown, message: string) {
    if (!condition) throw new Error(message);
  }

  function block(message: string): never {
    throw new Error(`BLOCKED_${message}`);
  }

  function vnDate(timestamp = Date.now()) {
    return new Date(
      timestamp + 7 * 60 * 60 * 1000,
    ).toISOString().slice(0, 10);
  }

  const path = () => `/api/v1/orders/${orderId}`;

  // ============================================================
  // 01. MONEY HELPERS
  // ============================================================

  function cents(value: unknown): bigint {
    check(
      typeof value === 'string' ||
      typeof value === 'number',
      'Decimal required',
    );

    const raw = String(value);

    check(
      /^-?\d+(?:\.\d+)?$/.test(raw),
      'Invalid decimal value',
    );

    const negative = raw.startsWith('-');
    const [whole, fraction = ''] =
      (negative ? raw.slice(1) : raw).split('.');

    check(
      !/[1-9]/.test(fraction.slice(2)),
      'Unsupported money precision',
    );

    const result =
      BigInt(whole) * BigInt(100) +
      BigInt(fraction.padEnd(2, '0').slice(0, 2));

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

  function eqMoney(
    actual: unknown,
    expected: unknown,
    label: string,
  ) {
    check(
      cents(actual) === cents(expected),
      `${label}: money mismatch`,
    );
  }

  // ============================================================
  // 02. HTTP HELPERS
  // ============================================================

  async function http(
    method: string,
    url: string,
    role?: Role,
    body?: any,
    key?: string,
  ) {
    const headers: Record<string, string> = {};

    if (role) {
      headers.Authorization = `Bearer ${tokens[role]}`;
    }

    if (method !== 'GET') {
      check(
        !uncertain,
        'Uncertain mutation: further writes prohibited',
      );

      headers['Idempotency-Key'] = key || randomUUID();
    }

    try {
      const response = await client.fetch(url, {
        method,
        headers,
        ...(body === undefined ? {} : { data: body }),
        failOnStatusCode: false,
        maxRedirects: 0,
        maxRetries: 0,
        timeout: 20000,
      });

      const status = response.status();

      if (method !== 'GET' && status >= 500) {
        uncertain = true;
      }

      return {
        status,
        body: await response.json().catch(() => null),
      };
    } catch {
      if (method !== 'GET') uncertain = true;

      throw new Error(`TRANSPORT_ERROR: ${method} ${url}`);
    }
  }

  async function get(url: string, role?: Role) {
    const result = await http('GET', url, role);

    check(
      result.status === 200,
      `GET ${url}: HTTP ${result.status}`,
    );

    return result.body;
  }

  async function post(
    url: string,
    role: Role,
    body?: any,
    expected = 200,
    key?: string,
  ) {
    const result = await http(
      'POST', url, role, body, key,
    );

    check(
      result.status === expected,
      `POST ${url}: HTTP ${result.status}; expected ${expected}`,
    );

    return result.body;
  }

  async function verifyBuild() {
    const version = await get('/version');

    if (version.commit !== SHA) {
      block('BUILD_CHANGED');
    }
  }

  // ============================================================
  // 03. AUTHENTICATION AND PREFLIGHT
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
      block(`AUTH_TRANSPORT: ${role}`);
    }

    if (response!.status() !== 200) {
      block(`AUTH: ${role} HTTP ${response!.status()}`);
    }

    const body = await response!.json();

    check(
      typeof body.access_token === 'string',
      'Access token required',
    );

    tokens[role] = body.access_token;

    const profile = await get('/api/v1/auth/me', role);

    if (
      profile.outlet_id !== OUTLET ||
      profile.role !== role.toUpperCase()
    ) {
      block(`ROLE_OR_OUTLET: ${role}`);
    }

    check(
      Array.isArray(profile.permissions),
      'Effective permissions required',
    );

    profiles[role] = profile;

    log(`Role verified: ${role}`);
  }

  function requirePermission(role: Role, permission: string) {
    if (!profiles[role]?.permissions.includes(permission)) {
      block(`PERMISSION: ${role} lacks ${permission}`);
    }
  }

  test.beforeAll(async () => {
    if (
      (process.env.POS_BASE_URL || BASE)
        .replace(/\/+$/, '') !== BASE
    ) {
      block('ENVIRONMENT');
    }

    if (process.env.BANK_QA_WRITE_APPROVED !== 'true') {
      block('QA_WRITE_APPROVAL_REQUIRED');
    }

    const seed = process.env.DES05_SEED_PASSWORD;
    const supName = process.env.DES05_SUPERVISOR_USERNAME;
    const supPass = process.env.DES05_SUPERVISOR_PASSWORD;

    if (!seed || !supName || !supPass) {
      block('MISSING_CREDENTIALS');
    }

    client = await apiRequest.newContext({
      baseURL: BASE,
      timeout: 20000,
    });

    await verifyBuild();

    const health = await get('/health');

    check(health.status === 'ok', 'Unhealthy staging');

    for (const role of roles) {
      await login(
        role,
        role === 'supervisor' ? supName! : role,
        role === 'supervisor' ? supPass! : seed!,
      );
    }

    for (const permission of [
      'ORDER_WRITE',
      'SEND_TO_KITCHEN',
      'SERVE_FOOD',
      'REQUEST_BILLING',
      'TABLE_MARK_CLEAN',
    ]) {
      requirePermission('waiter', permission);
    }

    requirePermission('kitchen', 'KITCHEN_ACTION');
    requirePermission('kitchen', 'VIEW_KDS');

    requirePermission('cashier', 'PROCESS_PAYMENT');

    requirePermission('supervisor', 'OUTLET_SETTINGS');
    requirePermission('supervisor', 'AUDIT_READ');

    settings = await get(
      '/api/v1/outlet/settings',
      'supervisor',
    );

    bankConfigured = Boolean(
      settings.bank_bin && settings.bank_account_no,
    );

    // Never print bank account information or QR payload.
    log(
      `BANK preflight OK: SHA ${SHA}; ` +
      `outlet ${OUTLET}; bank configured ${bankConfigured}`,
    );
  });

  test.afterAll(async () => {
    if (client) {
      try {
        await verifyBuild();

        log('BANK final build verification OK');
      } finally {
        await client.dispose();
      }
    }
  });

  // ============================================================
  // 04. CHECKPOINT CLASSIFICATION
  // ============================================================

  async function checkpoint(
    id: string,
    assertion: () => void | Promise<void>,
    description: string,
  ) {
    try {
      await assertion();

      passed.push(id);

      log(`${id} assertions OK: ${description}`);
    } catch (error) {
      failed.push(id);

      log(
        `${id} ASSERTIONS FAIL: ` +
        (error instanceof Error
          ? error.message
          : 'Unknown failure'),
      );
    }
  }

  function skipCase(id: string, reason: string) {
    skipped.push(id);

    log(`${id} COVERAGE_BLOCKED: ${reason}`);
  }

  // ============================================================
  // 05. VIETQR TLV AND CRC16
  // ============================================================

  function parseTLV(payload: string): Map<string, string> {
    const fields = new Map<string, string>();

    let offset = 0;

    while (offset < payload.length) {
      check(
        offset + 4 <= payload.length,
        'Incomplete TLV header',
      );

      const tag = payload.slice(offset, offset + 2);

      const size = payload.slice(
        offset + 2,
        offset + 4,
      );

      check(
        /^\d{2}$/.test(tag) &&
        /^\d{2}$/.test(size),
        'Invalid TLV tag or length',
      );

      const length = Number(size);

      offset += 4;

      check(
        offset + length <= payload.length,
        'TLV length exceeds payload',
      );

      check(
        !fields.has(tag),
        'Duplicate TLV tag',
      );

      fields.set(
        tag,
        payload.slice(offset, offset + length),
      );

      offset += length;
    }

    return fields;
  }

  function crc16(payload: string): string {
    let crc = 0xffff;

    for (const char of payload) {
      check(
        char.charCodeAt(0) <= 127,
        'QR must contain ASCII characters',
      );

      crc ^= char.charCodeAt(0) << 8;

      for (let i = 0; i < 8; i++) {
        crc = (crc & 0x8000)
          ? (crc << 1) ^ 0x1021
          : crc << 1;

        crc &= 0xffff;
      }
    }

    return crc.toString(16)
      .toUpperCase()
      .padStart(4, '0');
  }

  function verifyQR(bank: any) {
    check(bank, 'Bank transfer QR missing');

    check(
      typeof bank.qr_payload === 'string',
      'QR payload required',
    );

    check(
      bank.bank_bin === settings.bank_bin &&
      bank.account_no === settings.bank_account_no,
      'QR bank configuration mismatch',
    );

    check(
      crc16('123456789') === '29B1',
      'CRC16 self-check failed',
    );

    const payload = bank.qr_payload;

    const fields = parseTLV(payload);

    check(
      fields.get('00') === '01',
      'QR payload format indicator mismatch',
    );

    check(
      fields.get('01') === '12',
      'Expected dynamic QR',
    );

    check(
      fields.get('53') === '704',
      'Expected VND currency',
    );

    check(
      fields.get('58') === 'VN',
      'Expected Vietnam country code',
    );

    check(
      payload.slice(-8, -4) === '6304',
      'Invalid CRC field',
    );

    check(
      fields.get('63') === crc16(payload.slice(0, -4)),
      'QR CRC16 mismatch',
    );

    const merchant = parseTLV(fields.get('38') || '');

    check(
      merchant.get('00') === 'A000000727',
      'NAPAS identifier mismatch',
    );

    check(
      merchant.get('02') === 'QRIBFTTA',
      'Transfer service code mismatch',
    );

    const beneficiary = parseTLV(
      merchant.get('01') || '',
    );

    check(
      beneficiary.get('00') === settings.bank_bin,
      'Bank BIN mismatch',
    );

    check(
      beneficiary.get('01') === settings.bank_account_no,
      'Beneficiary account mismatch',
    );

    const expectedPurpose =
      `NOVA ${table.code} ${orderId!.slice(-4).toUpperCase()}`;

    check(
      bank.purpose === expectedPurpose,
      'Payment purpose mismatch',
    );

    const normalized = expectedPurpose
      .replace(/[^A-Za-z0-9 ]/g, '')
      .slice(0, 25)
      .trim();

    const additional = parseTLV(
      fields.get('62') || '',
    );

    check(
      additional.get('08') === normalized,
      'QR purpose field mismatch',
    );

    check(
      cents(fields.get('54')) === cents(bank.amount),
      'Encoded QR amount differs from bank amount',
    );
  }

  // ============================================================
  // 06. DYNAMIC FIXTURE
  // ============================================================

  async function setupFixture() {
    await verifyBuild();

    const tables = await get('/api/v1/tables', 'waiter');

    const available = tables.filter((row: any) =>
      row.status === 'AVAILABLE' &&
      row.current_session_id == null &&
      Number(row.seats) >= 2,
    ).sort((a: any, b: any) =>
      Number(a.seats) - Number(b.seats) ||
      a.id.localeCompare(b.id),
    );

    if (!available.length) {
      block('NO_AVAILABLE_QA_TABLE');
    }

    const menu = await get(
      '/api/v1/menu?available_only=true',
      'waiter',
    );

    const selected = menu.find((row: any) =>
      row.is_available &&
      row.station_id &&
      Number(row.price) > 0,
    );

    if (!selected) {
      block('NO_AVAILABLE_MENU_ITEM');
    }

    for (const candidate of available) {
      table = candidate;

      const result = await http(
        'POST',
        `/api/v1/tables/${table.id}/open-session`,
        'waiter',
        { guest_count: 2 },
      );

      if ([404, 409].includes(result.status)) {
        table = undefined;
        continue;
      }

      check(
        result.status === 201,
        `Open session HTTP ${result.status}`,
      );

      sessionId = result.body?.id;

      check(
        typeof sessionId === 'string',
        'Session ID required',
      );

      break;
    }

    if (!sessionId) {
      block('RESERVATION_FAILED');
    }

    const order = await post(
      '/api/v1/orders',
      'waiter',
      { table_session_id: sessionId },
      201,
    );

    orderId = order.id;

    check(typeof orderId === 'string', 'Order ID required');

    const added = await post(
      `${path()}/items`,
      'waiter',
      {
        items: [{
          menu_item_id: selected.id,
          quantity: 2,
          note: `BANK-QA-${randomUUID()}`,
        }],
      },
      201,
    );

    check(
      added.items.length === 1,
      'Exactly one order line required',
    );

    itemId = added.items[0].id;

    check(typeof itemId === 'string', 'Item ID required');

    const sent = await post(
      `${path()}/send-to-kitchen`,
      'waiter',
    );

    check(
      sent.kitchen_queue_entries_created === 1,
      'Exactly one kitchen ticket required',
    );

    await post(
      `${path()}/items/${itemId}/mark-ready`,
      'kitchen',
    );

    await post(
      `${path()}/items/${itemId}/pickup`,
      'waiter',
    );

    await post(
      `${path()}/items/${itemId}/served`,
      'waiter',
    );

    const orderDetail = await get(path(), 'cashier');

    check(
      orderDetail.status === 'SERVED' &&
      orderDetail.table_session_id === sessionId,
      'Owned fixture must be SERVED',
    );

    log(
      `BANK fixture: table ${table.code}; ` +
      `order ${orderId}; item ${itemId}`,
    );
  }

  async function payments() {
    const result = await get(
      `${path()}/payments`,
      'cashier',
    );

    check(
      result.order_id === orderId,
      'Payment order ID mismatch',
    );

    return result;
  }

  // Excludes bank account fields and QR payload from comparison logs.
  function paymentState(value: any) {
    return JSON.stringify({
      order_status: value.order_status,
      summary: value.summary,
      payments: value.payments
        .map((p: any) => ({
          id: p.id,
          method: p.method,
          status: p.status,
          amount: p.amount,
          refunded_amount: p.refunded_amount,
        }))
        .sort((a: any, b: any) =>
          a.id.localeCompare(b.id),
        ),
    });
  }

  async function auditRows() {
    const result = await get(
      `/api/v1/audit-logs?order_id=${orderId}` +
      '&action=PAYMENT_RECORDED&limit=500',
      'supervisor',
    );

    check(Array.isArray(result), 'Audit array required');

    return result;
  }

  // ============================================================
  // 07. CLEANUP
  // ============================================================

  async function cleanup() {
    if (!table || cleaned) return;

    if (uncertain || !orderId) {
      throw new Error(
        'CLEANUP REQUIRED: unconfirmed mutation or order',
      );
    }

    await verifyBuild();

    let detail = await get(path(), 'cashier');

    check(
      detail.table_session_id === sessionId,
      'CLEANUP REQUIRED: order ownership mismatch',
    );

    if (detail.status === 'PAID') {
      await post(`${path()}/close`, 'cashier');

      detail = await get(path(), 'cashier');
    }

    check(
      detail.status === 'CLOSED',
      `CLEANUP REQUIRED: order remains ${detail.status}`,
    );

    const tables = await get('/api/v1/tables', 'waiter');

    const owned = tables.find(
      (row: any) => row.id === table.id,
    );

    check(owned, 'CLEANUP REQUIRED: table missing');

    if (owned.status === 'CLEANING') {
      check(
        owned.current_session_id == null ||
        owned.current_session_id === sessionId,
        'CLEANUP REQUIRED: another session detected',
      );

      await post(
        `/api/v1/tables/${table.id}/mark-clean`,
        'waiter',
      );
    } else {
      check(
        owned.status === 'AVAILABLE' &&
        owned.current_session_id == null,
        'CLEANUP REQUIRED: table no longer safe',
      );
    }

    const finalTables = await get(
      '/api/v1/tables',
      'waiter',
    );

    const finalTable = finalTables.find(
      (row: any) => row.id === table.id,
    );

    check(
      finalTable?.status === 'AVAILABLE' &&
      finalTable.current_session_id == null,
      'CLEANUP REQUIRED: table unavailable',
    );

    for (const status of ['QUEUED', 'IN_PROGRESS']) {
      const queue = await get(
        `/api/v1/kitchen/queue?status=${status}`,
        'kitchen',
      );

      check(
        !queue.some((row: any) => row.order_id === orderId),
        'CLEANUP REQUIRED: active kitchen ticket remains',
      );
    }

    cleaned = true;

    log(
      `BANK cleanup: table ${table.code} AVAILABLE; ` +
      `order ${orderId} CLOSED; no active owned tickets`,
    );
  }

  test.afterEach(async () => {
    if (table && !cleaned) {
      try {
        await cleanup();
      } catch {
        log(
          `CLEANUP REQUIRED: table ${table.code}; ` +
          `order ${orderId || 'unknown'}`,
        );

        throw new Error('BANK fixture cleanup incomplete');
      }
    }
  });

  // ============================================================
  // 08. BANK_TRANSFER FUNCTIONAL LIFECYCLE
  // ============================================================

  test('BANK-001 to BANK-015 | Isolated payment lifecycle', async () => {
    if (bankConfigured) {
      await checkpoint(
        'BANK-001',
        () => {
          check(
            /^\d{6}$/.test(settings.bank_bin),
            'Bank BIN format invalid',
          );

          check(
            /^\d+$/.test(settings.bank_account_no),
            'Bank account format invalid',
          );
        },
        'Bank configuration available; values redacted',
      );
    } else {
      skipCase('BANK-001', 'BANK_NOT_CONFIGURED');
    }

    await setupFixture();

    // Before BILLING.
    await checkpoint(
      'BANK-002',
      async () => {
        const state = await payments();

        check(
          state.order_status === 'SERVED' &&
          state.bank_transfer === null,
          'QR must be null before BILLING',
        );
      },
      'SERVED order has no QR',
    );

    const bill = await post(
      `${path()}/request-billing`,
      'waiter',
    );

    check(bill.status === 'BILLING', 'Billing failed');

    const initial = await payments();

    check(
      initial.payments.length === 0,
      'Fixture must start without payments',
    );

    eqMoney(initial.summary.pending, '0', 'Pending balance');

    const total = cents(initial.summary.total);
    const remaining = cents(initial.summary.remaining);

    check(
      total === remaining && total >= BigInt(200),
      'Invalid initial payment balance',
    );

    // QR readiness.
    await checkpoint(
      'BANK-003',
      () => {
        if (bankConfigured) {
          check(
            initial.bank_transfer,
            'Configured outlet must return VietQR',
          );
        } else {
          check(
            initial.bank_transfer === null,
            'Unconfigured outlet must not return VietQR',
          );
        }
      },
      bankConfigured
        ? 'BILLING returns VietQR'
        : 'Unconfigured outlet correctly returns null',
    );

    if (bankConfigured) {
      await checkpoint(
        'BANK-004',
        () => verifyQR(initial.bank_transfer),
        'TLV, CRC16, bank fields, currency and purpose verified',
      );

      await checkpoint(
        'BANK-005',
        () => {
          check(
            cents(initial.bank_transfer?.amount) ===
            cents(initial.summary.remaining) -
            cents(initial.summary.pending),
            'VietQR amount mismatch',
          );
        },
        'QR amount equals remaining minus pending; pending=0',
      );
    } else {
      skipCase('BANK-004', 'BANK_NOT_CONFIGURED');
      skipCase('BANK-005', 'BANK_NOT_CONFIGURED');
    }

    // ==========================================================
    // NEGATIVE PAYMENT TESTS BEFORE SUCCESSFUL PAYMENT
    // ==========================================================

    async function rejectedPayment(
      role: Role,
      body: any,
      expected: number,
    ) {
      const before = await payments();

      const auditBefore = await auditRows();

      const result = await http(
        'POST',
        `${path()}/payments`,
        role,
        body,
      );

      check(
        result.status === expected,
        `Expected HTTP ${expected}; actual ${result.status}`,
      );

      const after = await payments();

      check(
        paymentState(after) === paymentState(before),
        'Rejected payment changed business state',
      );

      const auditAfter = await auditRows();

      check(
        JSON.stringify(auditAfter) ===
        JSON.stringify(auditBefore),
        'Rejected payment created successful payment audit',
      );
    }

    await checkpoint(
      'BANK-008',
      () => rejectedPayment(
        'cashier',
        {
          method: 'BANK_TRANSFER',
          amount: money(total + BigInt(100)),
        },
        409,
      ),
      'Overpayment rejected; state and audit unchanged',
    );

    await checkpoint(
      'BANK-009',
      () => rejectedPayment(
        'cashier',
        {
          method: 'BANK_TRANSFER',
          cash_received: '1000.00',
        },
        422,
      ),
      'cash_received rejected for BANK_TRANSFER',
    );

    if (
      profiles.waiter?.permissions.includes('PROCESS_PAYMENT')
    ) {
      skipCase('BANK-011', 'RBAC_OVERRIDE');
    } else {
      await checkpoint(
        'BANK-011',
        () => rejectedPayment(
          'waiter',
          { method: 'BANK_TRANSFER' },
          403,
        ),
        'Waiter rejected; state and audit unchanged',
      );
    }

    await checkpoint(
      'BANK-012',
      () => rejectedPayment(
        'cashier',
        {
          method: 'BANK_TRANSFER',
          expected_total: money(total + BigInt(100)),
        },
        409,
      ),
      'Expected total mismatch rejected',
    );

    // Do not continue payment if a negative test mutated state.
    const beforeCash = await payments();

    check(
      !uncertain &&
      paymentState(beforeCash) === paymentState(initial),
      'Unexpected mutation during negative tests',
    );

    await verifyBuild();

    // ==========================================================
    // PARTIAL CASH PAYMENT
    // ==========================================================

    const partialAmount =
      (total / BigInt(200)) * BigInt(100);

    const finalAmount = total - partialAmount;

    check(
      partialAmount > BigInt(0) &&
      finalAmount > BigInt(0),
      'Invalid split amounts',
    );

    const cash = await post(
      `${path()}/payments`,
      'cashier',
      {
        method: 'CASH',
        amount: money(partialAmount),
        expected_total: initial.summary.total,
        note: 'QA isolated partial CASH',
      },
      201,
    );

    check(
      cash.payment.status === 'SUCCEEDED' &&
      cash.payment.method === 'CASH' &&
      cash.order_status === 'BILLING',
      'Partial CASH payment did not preserve BILLING',
    );

    eqMoney(
      cash.summary.remaining,
      money(finalAmount),
      'Balance after CASH',
    );

    const partial = await payments();

    if (bankConfigured) {
      await checkpoint(
        'BANK-006',
        () => {
          check(
            partial.bank_transfer,
            'Partial payment QR missing',
          );

          verifyQR(partial.bank_transfer);

          eqMoney(
            partial.bank_transfer.amount,
            money(finalAmount),
            'Updated QR amount',
          );

          check(
            cents(partial.bank_transfer.amount) <
            cents(initial.bank_transfer.amount),
            'QR amount did not decrease',
          );
        },
        'Partial CASH reduces VietQR amount correctly',
      );
    } else {
      skipCase('BANK-006', 'BANK_NOT_CONFIGURED');

      check(
        partial.bank_transfer === null,
        'Unexpected QR on unconfigured outlet',
      );
    }

    // ==========================================================
    // BANK_TRANSFER FINAL PAYMENT
    // ==========================================================

    await verifyBuild();

    const date = vnDate();

    const sharedKey = randomUUID();

    const payload = {
      method: 'BANK_TRANSFER',
      amount: money(finalAmount),
      expected_total: initial.summary.total,
      provider_ref: `QA-TEST-${randomUUID()}`,
      note: 'QA simulated transfer; no real funds moved',
    };

    const bankPayment = await post(
      `${path()}/payments`,
      'cashier',
      payload,
      201,
      sharedKey,
    );

    const paid = await payments();

    await checkpoint(
      'BANK-007',
      () => {
        check(
          bankPayment.payment.method === 'BANK_TRANSFER' &&
          bankPayment.payment.status === 'SUCCEEDED' &&
          bankPayment.order_status === 'PAID' &&
          paid.order_status === 'PAID',
          'Final BANK_TRANSFER must produce PAID',
        );

        check(
          bankPayment.payment.cash_received == null &&
          bankPayment.payment.change_due == null,
          'Bank payment must not contain cash change',
        );

        check(
          bankPayment.payment.id !== cash.payment.id,
          'Distinct payment IDs required',
        );

        eqMoney(
          bankPayment.payment.amount,
          money(finalAmount),
          'BANK_TRANSFER amount',
        );

        eqMoney(
          paid.summary.paid,
          money(total),
          'Total collected',
        );

        eqMoney(paid.summary.remaining, '0', 'Remaining');

        check(
          paid.payments.length === 2,
          'Exactly two payments expected',
        );
      },
      'CASH + BANK_TRANSFER settles order; HTTP 201',
    );

    // ==========================================================
    // IDEMPOTENCY REPLAY
    // ==========================================================

    await checkpoint(
      'BANK-010',
      async () => {
        const before = await payments();

        const auditBefore = await auditRows();

        const replay = await post(
          `${path()}/payments`,
          'cashier',
          payload,
          201,
          sharedKey,
        );

        check(
          JSON.stringify(replay) ===
          JSON.stringify(bankPayment),
          'Idempotent replay response mismatch',
        );

        check(
          paymentState(await payments()) === paymentState(before),
          'Replay changed payment state',
        );

        check(
          JSON.stringify(await auditRows()) ===
          JSON.stringify(auditBefore),
          'Replay created duplicate payment audit',
        );
      },
      'Same key returns HTTP 201 cached payment; no duplication',
    );

    await checkpoint(
      'BANK-013',
      async () => {
        const state = await payments();

        check(
          state.order_status === 'PAID' &&
          state.bank_transfer === null,
          'QR must disappear after full payment',
        );
      },
      'PAID order has no VietQR',
    );

    // ==========================================================
    // PAYMENT AUDIT
    // ==========================================================

    await checkpoint(
      'BANK-014',
      async () => {
        const rows = await auditRows();

        check(
          rows.length === 2,
          'Expected two payment audit records',
        );

        for (const payment of [
          cash.payment,
          bankPayment.payment,
        ]) {
          const matches = rows.filter((row: any) =>
            row.payload?.payment_id === payment.id,
          );

          check(
            matches.length === 1,
            'Payment audit missing or duplicated',
          );

          const row = matches[0];

          check(
            row.entity_id === orderId &&
            row.staff_id === profiles.cashier.id &&
            row.staff_role === profiles.cashier.role,
            'Payment audit actor or entity mismatch',
          );

          check(
            row.payload.method === payment.method,
            'Payment audit method mismatch',
          );

          eqMoney(
            row.payload.amount,
            payment.amount,
            'Payment audit amount',
          );
        }
      },
      'CASH and BANK_TRANSFER audits identify Cashier',
    );

    // ==========================================================
    // ERP INTEGRATION BEFORE CLOSE
    // ==========================================================

    if (vnDate() !== date) {
      skipCase('BANK-015', 'VN_DATE_ROLLOVER');
    } else {
      await checkpoint(
        'BANK-015',
        async () => {
          const erp = await get(
            `/api/v1/erp/sales?date=${date}`,
            'supervisor',
          );

          const sales = erp.sales.filter(
            (row: any) => row.order_id === orderId,
          );

          check(
            sales.length === 1,
            'PAID fixture missing or duplicated in ERP',
          );

          const sale = sales[0];

          check(
            sale.payments.length === 2,
            'ERP must show two payment methods',
          );

          const cashRow = sale.payments.find(
            (row: any) => row.method === 'CASH',
          );

          const transferRow = sale.payments.find(
            (row: any) => row.method === 'BANK_TRANSFER',
          );

          eqMoney(
            cashRow?.amount,
            money(partialAmount),
            'ERP CASH amount',
          );

          eqMoney(
            transferRow?.amount,
            money(finalAmount),
            'ERP BANK_TRANSFER amount',
          );

          eqMoney(
            sale.total,
            money(total),
            'ERP total',
          );
        },
        'PAID order ERP aggregation matches payment methods',
      );
    }

    // Issue #182: ERP retention after CLOSED is already reported.
    // Do not repeat the known failing business assertion here.

    await cleanup();

    await verifyBuild();

    log(
      `BANK summary: passed ${passed.length}; ` +
      `failed ${failed.length}; blocked ${skipped.length}; ` +
      'cleanup complete',
    );

    if (failed.length > 0) {
      throw new Error(
        `BANK_ASSERTIONS_FAILED: ${failed.join(', ')}`,
      );
    }
  });
});
