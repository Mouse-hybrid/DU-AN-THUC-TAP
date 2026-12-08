import {
  test,
  request as apiRequest,
  type APIRequestContext,
} from '@playwright/test';

import { randomUUID } from 'node:crypto';

// QA-LAY-016 API Regression.
// Owned empty area and table only.
// No session, order or payment mutations.

test.describe('QA-LAY-016 | Isolated Layout API', () => {
  test.describe.configure({
    retries: 0,
    timeout: 120000,
  });

  const BASE = 'http://160.191.47.17';

  const SHA =
    '55ee116d203d9738048d9078721115c3ddf353c7';

  const OUTLET =
    'e18cd918-24e9-41b0-b733-1eb4e1ac4def';

  const runId = randomUUID();

  const areaName = `QA-LAY-016-${runId}`;
  const tableCode = `QA16-${runId.slice(0, 12)}`;

  const areaCreateKey = randomUUID();
  const tableCreateKey = randomUUID();

  let writer: APIRequestContext;
  let reader: APIRequestContext;

  let token: string;
  let staffId: string;

  let areaId: string | undefined;
  let tableId: string | undefined;

  let areaAttempted = false;
  let tableAttempted = false;

  let uncertain = false;
  let cleaned = false;

  let foreignBaseline: string | undefined;

  const passed: string[] = [];
  const failed: string[] = [];

  const log = (message: string) =>
    console.log(`[LAYOUT-QA] ${message}`);

  function check(condition: unknown, message: string) {
    if (!condition) throw new Error(message);
  }

  function block(message: string): never {
    throw new Error(`BLOCKED_${message}`);
  }

  // ============================================================
  // 01. HTTP AND SAFETY HELPERS
  // ============================================================

  async function http(
    context: APIRequestContext,
    method: string,
    path: string,
    body?: any,
    key?: string,
    authenticated = true,
  ) {
    const headers: Record<string, string> = {};

    if (authenticated) {
      headers.Authorization = `Bearer ${token}`;
    }

    if (method !== 'GET') {
      check(
        !uncertain,
        'Unconfirmed mutation: further writes prohibited',
      );

      headers['Idempotency-Key'] =
        key || randomUUID();
    }

    try {
      const response = await context.fetch(path, {
        method,
        headers,
        ...(body === undefined ? {} : { data: body }),
        failOnStatusCode: false,
        maxRedirects: 0,
        maxRetries: 0,
        timeout: 20000,
      });

      const status = response.status();

      const result = await response.json()
        .catch(() => null);

      if (
        method !== 'GET' &&
        (
          status >= 500 ||
          (status >= 200 && status < 300 && result === null)
        )
      ) {
        uncertain = true;
      }

      return {
        status,
        body: result,
      };
    } catch {
      if (method !== 'GET') {
        uncertain = true;
      }

      throw new Error(
        `TRANSPORT_ERROR: ${method} ${path}`,
      );
    }
  }

  async function get(
    path: string,
    context = reader,
    authenticated = true,
  ) {
    const result = await http(
      context,
      'GET',
      path,
      undefined,
      undefined,
      authenticated,
    );

    check(
      result.status === 200,
      `GET ${path}: HTTP ${result.status}`,
    );

    return result.body;
  }

  async function mutate(
    method: 'POST' | 'PATCH',
    path: string,
    body: any,
    expectedStatus: number,
    key?: string,
  ) {
    // Only permit writes to layout resources
    // created by this specific test run.
    const allowed =
      (
        method === 'POST' &&
        path === '/api/v1/areas' &&
        body.name === areaName
      ) ||
      (
        method === 'POST' &&
        path === '/api/v1/tables' &&
        body.area_id === areaId &&
        body.code === tableCode
      ) ||
      (
        method === 'PATCH' &&
        tableId &&
        path === `/api/v1/tables/${tableId}` &&
        (
          (
            Object.keys(body).sort().join(',') ===
            'pos_x,pos_y'
          ) ||
          (
            Object.keys(body).length === 1 &&
            body.is_active === false
          )
        )
      ) ||
      (
        method === 'PATCH' &&
        areaId &&
        path === `/api/v1/areas/${areaId}` &&
        Object.keys(body).length === 1 &&
        body.is_active === false
      );

    check(allowed, 'FORBIDDEN_LAYOUT_WRITE');

    const result = await http(
      writer,
      method,
      path,
      body,
      key,
    );

    check(
      result.status === expectedStatus,
      `${method} ${path}: HTTP ${result.status}; ` +
      `expected ${expectedStatus}`,
    );

    return result.body;
  }

  async function verifyBuild() {
    const version = await get(
      '/version',
      reader,
      false,
    );

    if (version.commit !== SHA) {
      block('BUILD_CHANGED');
    }
  }

  // ============================================================
  // 02. INVENTORY AND OWNERSHIP
  // ============================================================

  async function tables() {
    const result = await get('/api/v1/tables');

    check(Array.isArray(result), 'Tables array required');

    return result;
  }

  async function areas() {
    const result = await get('/api/v1/areas');

    check(Array.isArray(result), 'Areas array required');

    return result;
  }

  function layoutFields(row: any) {
    return {
      id: row.id,
      code: row.code,
      area_id: row.area_id,
      pos_x: row.pos_x,
      pos_y: row.pos_y,
      seats: row.seats,
      rotated: row.rotated,
      shape: row.shape,
      merged_into_table_id: row.merged_into_table_id,
    };
  }

  // Compare layout only, not live customer occupancy
  // or unrelated operational status changes.
  async function foreignSnapshot() {
    const tableRows = (await tables())
      .filter((row: any) => row.id !== tableId)
      .map(layoutFields)
      .sort((a: any, b: any) =>
        a.id.localeCompare(b.id),
      );

    const areaRows = (await areas())
      .filter((row: any) => row.id !== areaId)
      .map((row: any) => ({
        id: row.id,
        name: row.name,
        sort_order: row.sort_order,
        is_active: row.is_active,
        cols: row.cols,
        rows: row.rows,
        decor: row.decor,
      }))
      .sort((a: any, b: any) =>
        a.id.localeCompare(b.id),
      );

    return JSON.stringify({
      tables: tableRows,
      areas: areaRows,
    });
  }

  async function ownedArea() {
    const matches = (await areas()).filter(
      (row: any) => row.id === areaId,
    );

    check(
      matches.length === 1 &&
      matches[0].name === areaName,
      'Owned area identity mismatch',
    );

    return matches[0];
  }

  async function ownedTable() {
    const matches = (await tables()).filter(
      (row: any) => row.id === tableId,
    );

    check(
      matches.length === 1 &&
      matches[0].code === tableCode &&
      matches[0].area_id === areaId,
      'Owned table identity mismatch',
    );

    return matches[0];
  }

  async function verifyEmpty() {
    const table = await ownedTable();

    check(
      table.status === 'AVAILABLE' &&
      table.current_session_id === null &&
      table.merged_into_table_id === null &&
      table.ready_items === 0 &&
      table.ordered_items === 0,
      'Owned table is not empty and AVAILABLE',
    );

    const detail = await get(
      `/api/v1/tables/${tableId}`,
    );

    check(
      detail.id === tableId &&
      detail.code === tableCode &&
      detail.area_id === areaId &&
      detail.status === 'AVAILABLE',
      'Owned table detail identity mismatch',
    );

    check(
      detail.current_session === null &&
      Array.isArray(detail.orders) &&
      detail.orders.length === 0,
      'Unexpected session or order on fixture',
    );

    return table;
  }

  async function verifyPosition(x: number, y: number) {
    const table = await verifyEmpty();

    // GET tables list is the authoritative
    // source for position coordinates.
    check(
      table.pos_x === x &&
      table.pos_y === y,
      'Persisted position mismatch',
    );

    return table;
  }

  async function tableAudit() {
    const rows = await get(
      '/api/v1/audit-logs?' +
      `entity_type=table&entity_id=${tableId}` +
      '&limit=500&offset=0',
    );

    check(Array.isArray(rows), 'Audit array required');

    check(
      rows.every((row: any) =>
        row.entity_id === tableId &&
        row.entity_type === 'table',
      ),
      'Audit scope mismatch',
    );

    return rows;
  }

  async function updatedAudit() {
    return (await tableAudit())
      .filter((row: any) =>
        row.action === 'TABLE_UPDATED',
      );
  }

  // ============================================================
  // 03. PREFLIGHT AND AUTHENTICATION
  // ============================================================

  test.beforeAll(async () => {
    if (
      (process.env.POS_BASE_URL || BASE)
        .replace(/\/+$/, '') !== BASE
    ) {
      block('ENVIRONMENT');
    }

    if (process.env.LAYOUT_QA_WRITE_APPROVED !== 'true') {
      block('QA_WRITE_APPROVAL_REQUIRED');
    }

    const username =
      process.env.DES05_SUPERVISOR_USERNAME;

    const password =
      process.env.DES05_SUPERVISOR_PASSWORD;

    if (!username || !password) {
      block('MISSING_CREDENTIALS');
    }

    writer = await apiRequest.newContext({
      baseURL: BASE,
      timeout: 20000,
    });

    reader = await apiRequest.newContext({
      baseURL: BASE,
      timeout: 20000,
    });

    await verifyBuild();

    const health = await get(
      '/health',
      reader,
      false,
    );

    check(health.status === 'ok', 'Staging unhealthy');

    let login;

    try {
      login = await writer.post(
        '/api/v1/auth/login',
        {
          data: { username, password },
          failOnStatusCode: false,
          maxRedirects: 0,
          maxRetries: 0,
          timeout: 20000,
        },
      );
    } catch {
      block('AUTH_TRANSPORT');
    }

    if (login!.status() !== 200) {
      block(`AUTH_HTTP_${login!.status()}`);
    }

    const body = await login!.json();

    check(
      typeof body.access_token === 'string' &&
      body.access_token.length > 0,
      'Access token missing',
    );

    token = body.access_token;

    const profile = await get('/api/v1/auth/me');

    if (
      profile.role !== 'SUPERVISOR' ||
      profile.outlet_id !== OUTLET
    ) {
      block('ROLE_OR_OUTLET_MISMATCH');
    }

    for (const permission of [
      'TABLE_LAYOUT_MANAGE',
      'AUDIT_READ',
    ]) {
      if (!profile.permissions?.includes(permission)) {
        block(`PERMISSION_${permission}`);
      }
    }

    staffId = profile.id;

    check(
      typeof staffId === 'string',
      'Staff identity missing',
    );

    foreignBaseline = await foreignSnapshot();

    log(
      `LAYOUT preflight OK: SHA ${SHA}; ` +
      `outlet ${OUTLET}; Supervisor verified`,
    );

    log(`LAYOUT run ID: ${runId}`);
  });

  // ============================================================
  // 04. CREATE OWNED FIXTURE
  // ============================================================

  async function setupFixture() {
    await verifyBuild();

    const allAreas = await areas();
    const allTables = await tables();

    check(
      !allAreas.some((row: any) =>
        row.name === areaName,
      ) &&
      !allTables.some((row: any) =>
        row.code === tableCode,
      ),
      'Fixture name or code collision',
    );

    const sortOrder = Math.max(
      -1,
      ...allAreas.map((row: any) =>
        Number(row.sort_order),
      ),
    ) + 1;

    if (sortOrder > 10000) {
      block('AREA_SORT_ORDER_LIMIT');
    }

    log(
      `LAYOUT fixture planned: area ${areaName}; ` +
      `table ${tableCode}`,
    );

    areaAttempted = true;

    const area = await mutate(
      'POST',
      '/api/v1/areas',
      {
        name: areaName,
        sort_order: sortOrder,
      },
      201,
      areaCreateKey,
    );

    check(
      typeof area?.id === 'string' &&
      area.name === areaName,
      'Created area identity mismatch',
    );

    areaId = area.id;

    const confirmedArea = await ownedArea();

    check(
      confirmedArea.is_active === true &&
      confirmedArea.table_count === 0 &&
      confirmedArea.cols >= 8 &&
      confirmedArea.rows >= 6,
      'Owned area is not suitable for fixture',
    );

    log(`LAYOUT area created: ${areaId}`);

    tableAttempted = true;

    const table = await mutate(
      'POST',
      '/api/v1/tables',
      {
        code: tableCode,
        area_id: areaId,
        seats: 2,
        shape: 'RECT',
        rotated: false,
        pos_x: 2,
        pos_y: 2,
      },
      201,
      tableCreateKey,
    );

    check(
      typeof table?.id === 'string' &&
      table.code === tableCode &&
      table.area_id === areaId,
      'Created table identity mismatch',
    );

    tableId = table.id;

    await verifyPosition(2, 2);

    check(
      (await ownedArea()).table_count === 1,
      'Owned area must contain exactly one table',
    );

    log(
      `LAYOUT fixture created: table ${tableCode}; ` +
      `table ID ${tableId}; area ID ${areaId}; ` +
      'position (2,2)',
    );
  }

  // ============================================================
  // 05. CHECKPOINT CLASSIFICATION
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
          : 'Unknown assertion failure'),
      );
    }
  }

  // ============================================================
  // 06. SAFE CLEANUP
  // ============================================================

  async function cleanup() {
    if (cleaned || !areaAttempted) return;

    await verifyBuild();

    // Never guess ownership or blindly replay mutations
    // after an unknown transport/server outcome.
    if (
      uncertain ||
      !areaId ||
      (tableAttempted && !tableId)
    ) {
      throw new Error(
        'CLEANUP REQUIRED: unconfirmed fixture mutation',
      );
    }

    const area = await ownedArea();

    check(
      area.is_active === true,
      'Owned area no longer active',
    );

    const inArea = (await tables()).filter(
      (row: any) => row.area_id === areaId,
    );

    check(
      inArea.every((row: any) =>
        row.id === tableId &&
        row.code === tableCode,
      ),
      'CLEANUP REQUIRED: foreign table in owned area',
    );

    if (tableId) {
      await verifyEmpty();

      const auditBefore = await tableAudit();

      const beforeCount = auditBefore.filter(
        (row: any) =>
          row.action === 'TABLE_DEACTIVATED',
      ).length;

      await mutate(
        'PATCH',
        `/api/v1/tables/${tableId}`,
        { is_active: false },
        200,
      );

      check(
        !(await tables()).some(
          (row: any) => row.id === tableId,
        ),
        'Soft-deleted table still in active inventory',
      );

      const auditAfter = await tableAudit();

      check(
        auditAfter.filter((row: any) =>
          row.action === 'TABLE_DEACTIVATED',
        ).length === beforeCount + 1,
        'Table deactivation audit missing',
      );

      log(
        `LAYOUT table cleanup verified: ${tableId}`,
      );
    }

    check(
      (await ownedArea()).table_count === 0 &&
      !(await tables()).some(
        (row: any) => row.area_id === areaId,
      ),
      'Area still contains active tables',
    );

    const disabled = await mutate(
      'PATCH',
      `/api/v1/areas/${areaId}`,
      { is_active: false },
      200,
    );

    check(
      disabled.id === areaId &&
      disabled.is_active === false,
      'Area deactivation failed',
    );

    check(
      (await ownedArea()).is_active === false,
      'Area inactive state not persisted',
    );

    const activeAreas = await get(
      '/api/v1/areas?active_only=true',
    );

    check(
      !activeAreas.some(
        (row: any) => row.id === areaId,
      ),
      'Inactive area still in active inventory',
    );

    // Mark fixture cleanup complete separately
    // from foreign layout comparison.
    cleaned = true;

    log(
      `LAYOUT cleanup: table ${tableCode} inactive; ` +
      `area ${areaName} inactive; owned fixture removed`,
    );

    check(
      await foreignSnapshot() === foreignBaseline,
      'FOREIGN_LAYOUT_CHANGED: attribution requires review',
    );

    log('LAYOUT foreign inventory unchanged');
  }

  test.afterEach(async () => {
    if (areaAttempted && !cleaned) {
      try {
        await cleanup();
      } catch {
        log(
          `CLEANUP REQUIRED: run ${runId}; ` +
          `area ${areaName}; area ID ${areaId || 'unknown'}; ` +
          `table ${tableCode}; table ID ${tableId || 'unknown'}`,
        );

        throw new Error(
          'Fixture cleanup requires manual reconciliation',
        );
      }
    }
  });

  test.afterAll(async () => {
    try {
      if (reader) {
        await verifyBuild();

        log('LAYOUT final build verification OK');
      }
    } finally {
      if (writer) await writer.dispose();
      if (reader) await reader.dispose();
    }
  });

  // ============================================================
  // 07. LAYOUT API FUNCTIONAL REGRESSION
  // ============================================================

  test(
    'LAY-016-API-001 to 003 | Position and state integrity',
    async () => {
      await setupFixture();

      const initial = await verifyPosition(2, 2);

      const baselineLayout = layoutFields(initial);

      const auditBefore = await updatedAudit();

      const key = randomUUID();

      const target = {
        pos_x: 3,
        pos_y: 2,
      };

      // --------------------------------------------------------
      // API-001: Position Persistence
      // --------------------------------------------------------

      await checkpoint(
        'LAY-016-API-001',
        async () => {
          const updated = await mutate(
            'PATCH',
            `/api/v1/tables/${tableId}`,
            target,
            200,
            key,
          );

          check(
            updated.id === tableId &&
            updated.area_id === areaId &&
            updated.pos_x === 3 &&
            updated.pos_y === 2,
            'PATCH response position mismatch',
          );

          const persisted = await verifyPosition(3, 2);

          check(
            JSON.stringify(layoutFields(persisted)) ===
            JSON.stringify({
              ...baselineLayout,
              pos_x: 3,
              pos_y: 2,
            }),
            'Position update changed unrelated table fields',
          );

          const auditAfter = await updatedAudit();

          check(
            auditAfter.length === auditBefore.length + 1,
            'Expected exactly one TABLE_UPDATED audit',
          );

          const newRows = auditAfter.filter(
            (row: any) =>
              !auditBefore.some(
                (old: any) => old.id === row.id,
              ),
          );

          check(
            newRows.length === 1 &&
            newRows[0].staff_id === staffId &&
            newRows[0].staff_role === 'SUPERVISOR',
            'Position audit actor mismatch',
          );

          const change = newRows[0].payload?.pos_x;

          check(
            change?.before === 2 &&
            change?.after === 3,
            'Position audit before/after mismatch',
          );

          log(
            `LAYOUT persistence: table ${tableId}; ` +
            '(2,2) -> (3,2); independent GET verified',
          );
        },
        'PATCH 200; independent GET and audit verified',
      );

      // Do not continue with dependent writes
      // if the initial update was unsuccessful.
      if (failed.includes('LAY-016-API-001')) {
        throw new Error(
          'LAYOUT_PREREQUISITE_FAILED: API-001',
        );
      }

      // --------------------------------------------------------
      // API-002: Semantic Idempotency
      // --------------------------------------------------------

      await checkpoint(
        'LAY-016-API-002',
        async () => {
          await verifyBuild();

          await verifyPosition(3, 2);

          const before = await updatedAudit();

          for (const replayKey of [
            key,
            randomUUID(),
          ]) {
            const result = await mutate(
              'PATCH',
              `/api/v1/tables/${tableId}`,
              target,
              200,
              replayKey,
            );

            check(
              result.id === tableId &&
              result.pos_x === 3 &&
              result.pos_y === 2,
              'Repeated PATCH response mismatch',
            );

            await verifyPosition(3, 2);

            const after = await updatedAudit();

            const ids = (rows: any[]) =>
              rows.map(row => row.id).sort();

            check(
              JSON.stringify(ids(after)) ===
              JSON.stringify(ids(before)),
              'Repeated PATCH created duplicate update audit',
            );
          }

          log(
            'LAYOUT semantic idempotency: ' +
            'same key and new key; same coordinates; ' +
            'zero additional update audits',
          );
        },
        'Two repeated PATCH requests are no-op updates',
      );

      // --------------------------------------------------------
      // API-003: Business State Integrity
      // --------------------------------------------------------

      await checkpoint(
        'LAY-016-API-003',
        async () => {
          const finalTable = await verifyPosition(3, 2);

          check(
            finalTable.id === tableId &&
            finalTable.code === tableCode &&
            finalTable.area_id === areaId &&
            finalTable.seats === initial.seats &&
            finalTable.shape === initial.shape &&
            finalTable.rotated === initial.rotated,
            'Unrelated table properties changed',
          );

          const audit = await tableAudit();

          const allowedActions = new Set([
            'TABLE_CREATED',
            'TABLE_UPDATED',
          ]);

          check(
            audit.every((row: any) =>
              allowedActions.has(row.action),
            ),
            'Unexpected business event on fixture table',
          );

          check(
            (await ownedArea()).table_count === 1,
            'Unexpected table count in owned area',
          );

          check(
            await foreignSnapshot() === foreignBaseline,
            'FOREIGN_LAYOUT_CHANGED: attribution requires review',
          );

          log(
            'LAYOUT integrity: AVAILABLE; ' +
            'no open session; no current orders; ' +
            'existing layouts unchanged',
          );
        },
        'Table identity and empty business state preserved',
      );

      await cleanup();

      await verifyBuild();

      log(
        `LAYOUT summary: passed ${passed.length}; ` +
        `failed ${failed.length}; cleanup complete`,
      );

      if (failed.length > 0) {
        throw new Error(
          `LAYOUT_ASSERTIONS_FAILED: ${failed.join(', ')}`,
        );
      }
    },
  );
});
