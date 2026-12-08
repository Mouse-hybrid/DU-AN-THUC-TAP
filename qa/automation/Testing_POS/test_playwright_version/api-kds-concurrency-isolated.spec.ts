import {
  test,
  expect,
  request as apiRequest,
  type APIRequestContext,
} from '@playwright/test';

import { randomUUID } from 'node:crypto';

// DES-QA-05 - Concurrent Idempotency Regression
// Backend SHA: 55ee116d
// API-only, isolated QA fixtures.

test.describe('DES-QA-05 | Concurrent Idempotency', () => {
  test.describe.configure({
    mode: 'serial',
    retries: 0,
    timeout: 90000,
  });

  const approvedOutlet =
    'e18cd918-24e9-41b0-b733-1eb4e1ac4def';

  const approvedBase = 'http://160.191.47.17';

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
    headers: Record<string, string>;
  };

  type Fixture = {
    tableId: string;
    tableCode: string;
    sessionId: string;
    orderId?: string;
    itemId?: string;
    menuItemId: string;
    stationId: string;
  };

  let clientA: APIRequestContext;
  let clientB: APIRequestContext;

  let fixture: Fixture | null = null;
  let uncertainMutation = false;

  const tokens: Partial<Record<Role, string>> = {};
  const profiles: Partial<Record<Role, any>> = {};

  const log = (message: string) =>
    console.log(`[DES-QA-05] ${message}`);

  const blocked = (message: string): never => {
    throw new Error(`BLOCKED_${message}`);
  };

  const orderPath = () =>
    `/api/v1/orders/${fixture!.orderId}`;

  const actionPath = (action: string) =>
    `${orderPath()}/items/${fixture!.itemId}/${action}`;

  // ============================================================
  // 01. HTTP REQUEST HELPERS
  // ============================================================

  async function http(
    method: string,
    path: string,
    role: Role,
    options: {
      client?: APIRequestContext;
      key?: string;
      body?: any;
    } = {},
  ): Promise<Result> {
    const client = options.client || clientA;

    const headers: Record<string, string> = {
      Authorization: `Bearer ${tokens[role]}`,
    };

    if (method !== 'GET') {
      headers['Idempotency-Key'] =
        options.key || randomUUID();
    }

    try {
      const response = await client.fetch(path, {
        method,
        headers,
        ...(options.body === undefined
          ? {}
          : { data: options.body }),
        failOnStatusCode: false,
        maxRedirects: 0,
        maxRetries: 0,
        timeout: 20000,
      });

      const body = await response.json().catch(() => null);

      return {
        status: response.status(),
        body,
        headers: response.headers(),
      };
    } catch {
      if (method !== 'GET') {
        uncertainMutation = true;
      }

      // Do not print request headers or credentials.
      throw new Error(
        `TRANSPORT_ERROR: ${method} ${path}`,
      );
    }
  }

  async function get(
    path: string,
    role: Role = 'kitchen',
  ) {
    const result = await http('GET', path, role);

    expect(result.status, `GET ${path}`).toBe(200);

    return result.body;
  }

  async function post(
    path: string,
    role: Role,
    body?: any,
    expected = 200,
  ) {
    const result = await http('POST', path, role, { body });

    expect(result.status, `POST ${path}`).toBe(expected);

    return result.body;
  }

  // ============================================================
  // 02. AUTHENTICATION AND SAFETY PREFLIGHT
  // ============================================================

  async function login(
    role: Role,
    username: string,
    password: string,
  ) {
    let response;

    try {
      response = await clientA.post('/api/v1/auth/login', {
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

    expect(typeof body.access_token).toBe('string');

    tokens[role] = body.access_token;

    const profile = await get('/api/v1/auth/me', role);

    if (profile.outlet_id !== approvedOutlet) {
      blocked(`OUTLET: ${role} unexpected outlet`);
    }

    if (profile.role !== role.toUpperCase()) {
      blocked(`ROLE: ${role} actual ${profile.role}`);
    }

    expect(Array.isArray(profile.permissions)).toBe(true);

    profiles[role] = profile;

    log(`CONCURRENCY role verified: ${role}; staff ${profile.id}`);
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
      String(process.env.DES05_ALLOW_DYNAMIC_TABLES)
        .toLowerCase() !== 'true'
    ) {
      blocked('OUTLET: explicit QA approval required');
    }

    const password = process.env.DES05_SEED_PASSWORD;
    const supervisorName = process.env.DES05_SUPERVISOR_USERNAME;
    const supervisorPassword = process.env.DES05_SUPERVISOR_PASSWORD;

    if (!password || !supervisorName || !supervisorPassword) {
      blocked('AUTH: required credentials absent');
    }

    // Separate client contexts for concurrent requests.
    clientA = await apiRequest.newContext({
      baseURL: base,
      timeout: 20000,
    });

    clientB = await apiRequest.newContext({
      baseURL: base,
      timeout: 20000,
    });

    for (const role of roles) {
      await login(
        role,
        role === 'supervisor' ? supervisorName! : role,
        role === 'supervisor' ? supervisorPassword! : password!,
      );
    }

    requirePermission('waiter', 'ORDER_WRITE');
    requirePermission('waiter', 'SEND_TO_KITCHEN');
    requirePermission('waiter', 'REQUEST_BILLING');
    requirePermission('waiter', 'TABLE_MARK_CLEAN');
    requirePermission('kitchen', 'VIEW_KDS');
    requirePermission('kitchen', 'KITCHEN_ACTION');
    requirePermission('supervisor', 'AUDIT_READ');

    await get('/api/v1/audit-logs?limit=1', 'supervisor');

    log(
      `CONCURRENCY preflight OK: outlet ${approvedOutlet}; ` +
      'all roles verified; two independent API contexts',
    );
  });

  test.beforeEach(() => {
    fixture = null;
    uncertainMutation = false;
  });

  // ============================================================
  // 03. ISOLATED DYNAMIC FIXTURE
  // ============================================================

  async function setupFixture(sendToKitchen = true) {
    const tables = await get('/api/v1/tables', 'waiter');

    expect(Array.isArray(tables)).toBe(true);

    const available = tables.filter((table: any) =>
      typeof table.id === 'string' &&
      table.id.trim().length > 0 &&
      table.status === 'AVAILABLE' &&
      table.current_session_id == null &&
      Number.isFinite(Number(table.seats)) &&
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
      (item: any) => item.is_available && item.station_id,
    );

    if (!selected) {
      blocked('FIXTURE: no mapped menu item');
    }

    for (const table of available) {
      const result = await http(
        'POST',
        `/api/v1/tables/${table.id}/open-session`,
        'waiter',
        { body: { guest_count: 2 } },
      );

      if ([404, 409].includes(result.status)) continue;

      expect(result.status, 'open session').toBe(201);

      fixture = {
        tableId: table.id,
        tableCode: table.code,
        sessionId: result.body?.id,
        menuItemId: selected.id,
        stationId: selected.station_id,
      };

      expect(typeof fixture.sessionId).toBe('string');

      log(
        `CONCURRENCY reserved: ${fixture.tableCode}; ` +
        `session ${fixture.sessionId}`,
      );

      break;
    }

    if (!fixture) {
      blocked('FIXTURE: reservation failed');
    }

    const order = await post(
      '/api/v1/orders',
      'waiter',
      { table_session_id: fixture!.sessionId },
      201,
    );

    fixture!.orderId = order.id;

    expect(typeof fixture!.orderId).toBe('string');
    expect(order.current_version).toBe(1);

    const added = await post(
      `${orderPath()}/items`,
      'waiter',
      {
        items: [{
          menu_item_id: fixture!.menuItemId,
          quantity: 1,
          note: 'DES05 concurrent isolated',
        }],
      },
      201,
    );

    expect(added.items).toHaveLength(1);
    expect(added.current_version).toBe(2);

    fixture!.itemId = added.items[0].id;

    expect(typeof fixture!.itemId).toBe('string');

    if (sendToKitchen) {
      const sent = await post(
        `${orderPath()}/send-to-kitchen`,
        'waiter',
      );

      expect(sent.kitchen_queue_entries_created).toBe(1);
    }

    log(
      `CONCURRENCY fixture: table ${fixture!.tableCode}; ` +
      `order ${fixture!.orderId}; item ${fixture!.itemId}`,
    );
  }

  // ============================================================
  // 04. ORDER, QUEUE, AUDIT AND VERSION HELPERS
  // ============================================================

  async function getOrder() {
    const order = await get(orderPath());

    expect(order.id).toBe(fixture!.orderId);

    return order;
  }

  async function verifyItem(status: string) {
    const order = await getOrder();

    const item = order.items.find(
      (entry: any) => entry.id === fixture!.itemId,
    );

    expect(item?.status).toBe(status);

    return item;
  }

  async function queueSnapshot() {
    const found: any[] = [];

    for (const status of [
      'QUEUED',
      'IN_PROGRESS',
      'DONE',
      'CANCELLED',
    ]) {
      const rows = await get(
        `/api/v1/kitchen/queue?status=${status}`,
      );

      found.push(
        ...rows.filter((row: any) =>
          row.order_id === fixture!.orderId,
        ).map((row: any) => ({
          id: row.id,
          order_item_id: row.order_item_id,
          status: row.status,
          item_status: row.item_status,
          station_id: row.station_id,
          queued_at: row.queued_at,
          started_at: row.started_at,
          done_at: row.done_at,
        })),
      );
    }

    return found.sort((a, b) => a.id.localeCompare(b.id));
  }

  async function oneTicket(expected: string) {
    const queue = await queueSnapshot();

    expect(queue, 'exactly one ticket').toHaveLength(1);

    const ticket = queue[0];

    expect(ticket.status).toBe(expected);
    expect(ticket.order_item_id).toBe(fixture!.itemId);
    expect(ticket.station_id).toBe(fixture!.stationId);

    return ticket;
  }

  async function auditRows(action: string) {
    const result = await http(
      'GET',
      `/api/v1/audit-logs?order_id=${fixture!.orderId}` +
      `&action=${encodeURIComponent(action)}&limit=500`,
      'supervisor',
    );

    expect(result.status).toBe(200);
    expect(Array.isArray(result.body)).toBe(true);

    expect(Number(result.headers['x-total-count']))
      .toBe(result.body.length);

    return result.body;
  }

  async function verifyAudit(
    action: string,
    role: Role,
    entityId: string,
    count = 1,
  ) {
    const rows = await auditRows(action);

    expect(rows, `${action} audit count`).toHaveLength(count);

    for (const row of rows) {
      expect(row.entity_id).toBe(entityId);
      expect(row.staff_id).toBe(profiles[role].id);
      expect(row.staff_role).toBe(profiles[role].role);
      expect(Number.isFinite(Date.parse(row.created_at))).toBe(true);
    }

    return rows;
  }

  async function versions() {
    return get(`${orderPath()}/versions`, 'supervisor');
  }

  function pass(caseId: string, details: string) {
    log(
      `${caseId} assertions OK: table ${fixture!.tableCode}; ` +
      `order ${fixture!.orderId}; item ${fixture!.itemId}; ` +
      `${details}; cleanup follows`,
    );
  }

  // ============================================================
  // 05. CONCURRENT REQUEST EXECUTION
  // ============================================================

  async function concurrentPair(
    path: string,
    role: Role,
    keyA: string,
    keyB: string,
    bodyA?: any,
    bodyB?: any,
  ): Promise<[Result, Result]> {
    // Dispatch both requests before awaiting either result.
    const started = performance.now();

    const pair = await Promise.allSettled([
      http('POST', path, role, {
        client: clientA,
        key: keyA,
        body: bodyA,
      }),
      http('POST', path, role, {
        client: clientB,
        key: keyB,
        body: bodyB,
      }),
    ]);

    if (
      pair[0].status !== 'fulfilled' ||
      pair[1].status !== 'fulfilled'
    ) {
      uncertainMutation = true;

      throw new Error(
        'CONCURRENT_TRANSPORT_ERROR: verify fixture before retry',
      );
    }

    const first = pair[0].value;
    const second = pair[1].value;

    log(
      `CONCURRENCY pair: HTTP ${first.status} + ${second.status}; ` +
      `same key ${keyA === keyB}; ` +
      `elapsed ${Math.round(performance.now() - started)} ms`,
    );

    return [first, second];
  }

  async function verifyReadyResult(
    originalTicket: any,
    originalVersion: number,
    originalSnapshots: any[],
  ) {
    await verifyItem('READY');

    const ticket = await oneTicket('DONE');

    expect(ticket.id).toBe(originalTicket.id);
    expect(ticket.started_at).toBe(originalTicket.queued_at);

    expect(Number.isFinite(Date.parse(ticket.done_at)))
      .toBe(true);

    expect(Date.parse(ticket.done_at))
      .toBeGreaterThanOrEqual(Date.parse(ticket.started_at));

    const order = await getOrder();

    expect(order.current_version).toBe(originalVersion);
    expect(order.items).toHaveLength(1);

    expect(await versions()).toEqual(originalSnapshots);

    await verifyAudit(
      'ORDER_ITEM_MARKED_READY',
      'kitchen',
      fixture!.itemId!,
    );
  }

  // ============================================================
  // 06. CLEANUP
  // ============================================================

  test.afterEach(async () => {
    if (uncertainMutation) {
      throw new Error(
        `CLEANUP REQUIRED: uncertain request outcome; ` +
        `table ${fixture?.tableCode || 'unknown'}; ` +
        `order ${fixture?.orderId || 'unknown'}; ` +
        'verify server state before any retry',
      );
    }

    if (!fixture) return;

    if (!fixture.orderId) {
      throw new Error(
        `CLEANUP REQUIRED: ${fixture.tableCode}; session without order`,
      );
    }

    async function cleanupPost(path: string, role: Role) {
      const result = await http('POST', path, role);

      if (result.status !== 200) {
        throw new Error(
          `CLEANUP REQUIRED: ${fixture!.tableCode}; ` +
          `order ${fixture!.orderId}; HTTP ${result.status}`,
        );
      }

      return result.body;
    }

    // If Send to Kitchen failed or Add Items created a new item,
    // send only CREATED items belonging to this isolated order.
    const order = await getOrder();

    const pendingItems = order.items.filter(
      (item: any) => item.status === 'CREATED',
    );

    if (pendingItems.length > 0) {
      const sent = await cleanupPost(
        `${orderPath()}/send-to-kitchen`,
        'waiter',
      );

      expect(sent.kitchen_queue_entries_created)
        .toBe(pendingItems.length);
    }

    await cleanupPost(
      `${orderPath()}/request-billing`,
      'waiter',
    );

    await cleanupPost(`${orderPath()}/pay`, 'cashier');

    await cleanupPost(`${orderPath()}/close`, 'cashier');

    const cleaned = await cleanupPost(
      `/api/v1/tables/${fixture.tableId}/mark-clean`,
      'waiter',
    );

    expect(cleaned.status).toBe('AVAILABLE');

    const closed = await getOrder();

    expect(closed.status).toBe('CLOSED');

    log(
      `CONCURRENCY cleanup: ${fixture.tableCode} AVAILABLE; ` +
      `order ${fixture.orderId} CLOSED`,
    );
  });

  test.afterAll(async () => {
    if (clientA) await clientA.dispose();
    if (clientB) await clientB.dispose();
  });

  // ============================================================
  // 07. KDS-CON-001
  // SAME KEY + CONCURRENT MARK READY
  // ============================================================

  test('KDS-CON-001 | Concurrent mark-ready with same key', async () => {
    await setupFixture();

    await verifyItem('SENT');

    const ticket = await oneTicket('QUEUED');
    const order = await getOrder();
    const originalSnapshots = await versions();

    expect(await auditRows('ORDER_ITEM_MARKED_READY'))
      .toHaveLength(0);

    const sharedKey = randomUUID();

    const [first, second] = await concurrentPair(
      actionPath('mark-ready'),
      'kitchen',
      sharedKey,
      sharedKey,
    );

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);

    expect(second.body).toEqual(first.body);

    await verifyReadyResult(
      ticket,
      order.current_version,
      originalSnapshots,
    );

    pass(
      'KDS-CON-001',
      'HTTP 200 + 200; same response; one ticket; one audit',
    );
  });

  // ============================================================
  // 08. KDS-CON-002
  // DIFFERENT KEYS + CONCURRENT MARK READY
  // ============================================================

  test('KDS-CON-002 | Concurrent mark-ready with different keys', async () => {
    await setupFixture();

    await verifyItem('SENT');

    const ticket = await oneTicket('QUEUED');
    const order = await getOrder();
    const originalSnapshots = await versions();

    const results = await concurrentPair(
      actionPath('mark-ready'),
      'kitchen',
      randomUUID(),
      randomUUID(),
    );

    expect(
      results.map(result => result.status).sort((a, b) => a - b),
    ).toEqual([200, 409]);

    const rejected = results.find(result => result.status === 409);

    expect(String(rejected?.body?.detail)).toContain('READY');

    await verifyReadyResult(
      ticket,
      order.current_version,
      originalSnapshots,
    );

    pass(
      'KDS-CON-002',
      'HTTP 200 + 409; one successful transition; one audit',
    );
  });

  // ============================================================
  // 09. KDS-CON-003
  // SAME KEY + CONCURRENT SEND TO KITCHEN
  // ============================================================

  test('KDS-CON-003 | Concurrent Send to Kitchen with same key', async () => {
    // Item remains CREATED before concurrent dispatch.
    await setupFixture(false);

    await verifyItem('CREATED');

    expect(await queueSnapshot()).toHaveLength(0);
    expect(await versions()).toHaveLength(0);
    expect(await auditRows('ORDER_SENT_TO_KITCHEN')).toHaveLength(0);

    const original = await getOrder();

    const sharedKey = randomUUID();

    const [first, second] = await concurrentPair(
      `${orderPath()}/send-to-kitchen`,
      'waiter',
      sharedKey,
      sharedKey,
    );

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(second.body).toEqual(first.body);

    expect(first.body.kitchen_queue_entries_created).toBe(1);

    await verifyItem('SENT');
    await oneTicket('QUEUED');

    const order = await getOrder();

    expect(order.items).toHaveLength(1);
    expect(order.current_version).toBe(original.current_version + 1);

    const snapshots = await versions();

    expect(snapshots).toHaveLength(1);
    expect(snapshots[0].version_number).toBe(order.current_version);
    expect(snapshots[0].created_by_staff_id).toBe(profiles.waiter.id);
    expect(snapshots[0].snapshot.order_id).toBe(fixture!.orderId);
    expect(snapshots[0].snapshot.items).toHaveLength(1);
    expect(snapshots[0].snapshot.items[0].status).toBe('SENT');

    await verifyAudit(
      'ORDER_SENT_TO_KITCHEN',
      'waiter',
      fixture!.orderId!,
    );

    pass(
      'KDS-CON-003',
      'HTTP 200 + 200; one ticket; one audit; one version increment',
    );
  });

  // ============================================================
  // 10. KDS-CON-004
  // SAME KEY + DIFFERENT REQUEST BODY
  // ============================================================

  test('KDS-CON-004 | Concurrent Add Items with different bodies', async () => {
    await setupFixture();

    const original = await getOrder();
    const originalQueue = await queueSnapshot();
    const originalSnapshots = await versions();

    const originalAudits = await auditRows('ORDER_ITEMS_ADDED');

    expect(originalAudits).toHaveLength(1);

    const bodyA = {
      items: [{
        menu_item_id: fixture!.menuItemId,
        quantity: 1,
        note: 'DES05 concurrent A',
      }],
    };

    const bodyB = {
      items: [{
        menu_item_id: fixture!.menuItemId,
        quantity: 2,
        note: 'DES05 concurrent B',
      }],
    };

    const sharedKey = randomUUID();

    const [first, second] = await concurrentPair(
      `${orderPath()}/items`,
      'waiter',
      sharedKey,
      sharedKey,
      bodyA,
      bodyB,
    );

    expect(
      [first.status, second.status].sort((a, b) => a - b),
    ).toEqual([201, 409]);

    // Either request may win the race.
    const winner = first.status === 201 ? first : second;
    const loser = first.status === 409 ? first : second;

    const expectedItem =
      first.status === 201 ? bodyA.items[0] : bodyB.items[0];

    expect(String(loser.body?.detail)).toContain('Idempotency-Key');

    const order = await getOrder();

    expect(order.items).toHaveLength(2);
    expect(order.current_version).toBe(original.current_version + 1);
    expect(winner.body.current_version).toBe(order.current_version);

    const originalItem = order.items.find(
      (item: any) => item.id === fixture!.itemId,
    );

    expect(originalItem.status).toBe('SENT');
    expect(originalItem.quantity).toBe(1);

    const newItems = order.items.filter(
      (item: any) => item.id !== fixture!.itemId,
    );

    expect(newItems).toHaveLength(1);
    expect(newItems[0].status).toBe('CREATED');
    expect(newItems[0].quantity).toBe(expectedItem.quantity);
    expect(newItems[0].note).toBe(expectedItem.note);

    // Adding an item must not enqueue it automatically.
    expect(await queueSnapshot()).toEqual(originalQueue);

    // Add Items increments current_version without a new snapshot.
    expect(await versions()).toEqual(originalSnapshots);

    const finalAudits = await verifyAudit(
      'ORDER_ITEMS_ADDED',
      'waiter',
      fixture!.orderId!,
      2,
    );

    expect(
      finalAudits.find(
        (row: any) => row.id === originalAudits[0].id,
      ),
    ).toEqual(originalAudits[0]);

    pass(
      'KDS-CON-004',
      'HTTP 201 + 409; one added item; one version increment; ' +
      `winning quantity ${expectedItem.quantity}; no duplicate audit or ticket`,
    );
  });
});
