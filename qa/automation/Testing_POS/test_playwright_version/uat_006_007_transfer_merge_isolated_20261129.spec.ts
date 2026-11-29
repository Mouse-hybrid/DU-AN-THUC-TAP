import { test, expect, type Page, type BrowserContext, type Locator } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// QA staging only. UI transfer/merge are under test; API fixture and cleanup are separate.
test.use({ video: 'off', trace: 'off', screenshot: 'off' });
test('UAT-POS-006 + 007 | UI cancel/Escape, transfer and merge preserve owned bills', async ({ browser, request }, testInfo) => {
  test.setTimeout(240_000);
  const base = 'http://160.191.47.17';
  const pin = process.env.S2_STAGING_PIN;
  const expected = process.env.POS_EXPECTED_COMMIT;
  const run = `UAT_006_007_${new Date().toISOString().replace(/\D/g, '')}`;
  const dir = join(process.cwd(), 'evidence', 'UAT_UI');
  mkdirSync(dir, { recursive: true });
  const tokens: Record<string, string> = {};
  const own: any[] = [];
  const contexts: BrowserContext[] = [];
  const pages: Record<string, Page> = {};
  const uiWrites: { role: string; operation: string }[] = [];
  const openedAttempts: string[] = [];
  const report: any = { run_id: run, test_refs: ['UAT-POS-006', 'UAT-POS-007'],
    checked_at: new Date().toISOString(), result: 'INCONCLUSIVE', checks: {}, screenshots: [],
    case_results: { 'UAT-POS-006': 'NOT_EXECUTED', 'UAT-POS-007': 'NOT_EXECUTED' },
    secrets_recorded: false, token_recorded: false, cleanup_pass: false,
    scope: 'Two API-owned SENT fixtures; UI transfer Q3-1 -> Q3-2, UI merge Q3-3 into Q3-2, Cancel and Escape without writes, KDS/bill reconciliation; owned cleanup',
    fixture_setup_is_uat_execution: false,
    acceptance: 'Automated functional evidence for QAQC review; no business sign-off',
    cleanup_scope: 'Only owned sessions/orders/items; QA CASH closes fixtures and releases merged tables, not UAT payment evidence' };
  let tablesByCode: Record<string, any> = {}, menu: any[] = [], failure: unknown, cleanupError: unknown;
  const stage = (name: string) => { report.current_stage = name; console.log('[UAT-006-007] stage=' + name); };
  const safe = (error: unknown) => {
    let text = String(error instanceof Error ? error.message : error);
    for (const secret of [pin, ...Object.values(tokens)]) if (secret) text = text.replaceAll(secret, '<REDACTED>');
    return text.replace(/([?&]token=)[^\s&'"<>]+/g, '$1<REDACTED>');
  };
  async function api(method: string, path: string, status: number, role = 'waiter', data?: unknown) {
    const response = await request.fetch(base + path, { method, timeout: 15_000,
      headers: { ...(tokens[role] ? { Authorization: `Bearer ${tokens[role]}` } : {}),
        ...(method === 'GET' ? {} : { 'Idempotency-Key': randomUUID() }) },
      ...(data === undefined ? {} : { data }) });
    expect(response.status(), `${method} ${path}`).toBe(status);
    return status === 204 ? null : await response.json();
  }
  const version = () => api('GET', '/version', 200);
  async function login(role: string, username: string) {
    const context = await browser.newContext({ baseURL: base, viewport: { width: 1366, height: 768 } });
    contexts.push(context);
    const p = await context.newPage(); pages[role] = p;
    p.setDefaultTimeout(15_000); p.setDefaultNavigationTimeout(30_000);
    p.on('request', r => {
      const path = new URL(r.url()).pathname;
      if (['POST', 'PATCH', 'PUT', 'DELETE'].includes(r.method()) && path.startsWith('/api/v1/') &&
          !path.startsWith('/api/v1/auth/')) uiWrites.push({ role, operation: r.method() + ' ' + path });
    });
    await p.goto('/login', { waitUntil: 'domcontentloaded' });
    await p.getByLabel('T\u00ean \u0111\u0103ng nh\u1eadp', { exact: true }).fill(username);
    await p.getByLabel('M\u1eadt kh\u1ea9u', { exact: true }).fill(pin!);
    const [auth] = await Promise.all([
      p.waitForResponse(r => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/v1/auth/login'),
      p.getByRole('button', { name: '\u0110\u0103ng nh\u1eadp', exact: true }).click(),
    ]);
    expect(auth.status()).toBe(200);
    expect((await auth.json()).staff.role).toBe(role === 'kitchen' ? 'KITCHEN' : 'WAITER');
    await expect(p).toHaveURL(role === 'kitchen' ? /\/kitchen$/ : /\/tables$/);
    return p;
  }
  const table = (id: string) => api('GET', `/api/v1/tables/${id}`, 200);
  const order = (id: string) => api('GET', `/api/v1/orders/${id}`, 200, 'cashier');
  const queue = () => api('GET', '/api/v1/kitchen/queue', 200, 'kitchen') as Promise<any[]>;
  const cents = (v: unknown) => Math.round(Number(v) * 100);
  const formatted = (v: unknown) => new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND', maximumFractionDigits: 0 }).format(Number(v));
  const sessionAudit = (id: string) => api('GET', `/api/v1/audit-logs?entity_id=${id}&entity_type=table_session&limit=100`, 200, 'admin');
  async function shot(p: Page, name: string, region?: Locator) {
    const filename = `${run}_${name}.png`; const path = join(dir, filename);
    await (region || p.locator('main')).screenshot({ path });
    await testInfo.attach(name, { path, contentType: 'image/png' });
    report.screenshots.push(join('evidence', 'UAT_UI', filename));
  }
  async function fixture(name: string, code: string, guests: number, item: any) {
    const t = tablesByCode[code];
    const before = await table(t.id); expect(before.status).toBe('AVAILABLE'); expect(before.current_session).toBeFalsy();
    openedAttempts.push(code);
    const opened = await api('POST', `/api/v1/tables/${t.id}/open-session`, 201, 'waiter', { guest_count: guests });
    const f: any = { name, original_table_id: t.id, original_table_code: code, session_id: opened.id,
      guest_count: guests, item_ids: [], cleaned: false, note: `QA UAT ${run} ${name}` };
    own.push(f);
    const created = await api('POST', '/api/v1/orders', 201, 'waiter', { table_session_id: opened.id }); f.order_id = created.id;
    const added = await api('POST', `/api/v1/orders/${created.id}/items`, 201, 'waiter',
      { items: [{ menu_item_id: item.id, quantity: 1, note: f.note }] });
    f.item_ids = added.items.map((i: any) => i.id); expect(f.item_ids).toHaveLength(1);
    f.menu_name = item.name; f.menu_id = item.id;
    await api('POST', `/api/v1/orders/${f.order_id}/send-to-kitchen`, 200);
    const tickets = (await queue()).filter(q => q.order_id === f.order_id);
    expect(tickets).toHaveLength(1); f.ticket_id = tickets[0].id;
    return f;
  }
  async function snapshot() {
    const [rows, orders, tickets, logs, ledgers] = await Promise.all([
      api('GET', '/api/v1/tables', 200), Promise.all(own.map(f => order(f.order_id))), queue(),
      Promise.all(own.map(f => sessionAudit(f.session_id))),
      Promise.all(own.map(f => api('GET', `/api/v1/orders/${f.order_id}/payments`, 200, 'cashier'))),
    ]);
    return {
      tables: rows.filter((t: any) => Object.values(tablesByCode).some((o: any) => o.id === t.id)).map((t: any) =>
        ({ id: t.id, status: t.status, current_session_id: t.current_session_id,
          guest_count: t.guest_count, merged_into_table_id: t.merged_into_table_id })).sort((a: any, b: any) => a.id.localeCompare(b.id)),
      orders: orders.map((o: any) => ({ id: o.id, status: o.status, session: o.table_session_id, version: o.current_version,
        subtotal: o.subtotal, total: o.total, amount_due: o.amount_due, items: o.items.map((i: any) =>
          ({ id: i.id, status: i.status, menu_id: i.menu_item_id, quantity: i.quantity, unit_price: i.unit_price, note: i.note })) })),
      tickets: tickets.filter(q => own.some(f => f.item_ids.includes(q.order_item_id))).map(q => ({ id: q.id,
        order_id: q.order_id, item_id: q.order_item_id, table_code: q.table_code, status: q.status,
        item_status: q.item_status, station_id: q.station_id })).sort((a, b) => a.id.localeCompare(b.id)),
      audit_ids: logs.flatMap((x: any[]) => x.map(a => a.id)).sort(), ledgers,
    };
  }
  async function openMove(p: Page, mode: 'transfer' | 'merge', currentCode: string, chosenCode: string) {
    await p.getByRole('button', { name: mode === 'transfer' ? `Chuy\u1ec3n b\u00e0n ${currentCode}` : `G\u1ed9p b\u00e0n v\u00e0o b\u00e0n ${currentCode}`, exact: true }).click();
    const dialog = p.getByRole('dialog', { name: mode === 'transfer' ? `Chuy\u1ec3n b\u00e0n ${currentCode} sang b\u00e0n kh\u00e1c` : `G\u1ed9p b\u00e0n v\u00e0o b\u00e0n ${currentCode}`, exact: true });
    await expect(dialog).toBeVisible();
    const submit = dialog.getByRole('button', { name: mode === 'transfer' ? 'Chuy\u1ec3n b\u00e0n' : 'G\u1ed9p b\u00e0n', exact: true });
    await expect(submit).toBeDisabled();
    await dialog.getByRole(mode === 'transfer' ? 'radio' : 'checkbox', { name: new RegExp(`^B\u00e0n ${chosenCode}\\b`) }).check();
    await expect(submit).toBeEnabled();
    return { dialog, submit };
  }
  async function cancelChecks(p: Page, mode: 'transfer' | 'merge', currentCode: string, chosenCode: string) {
    const before = await snapshot(); const writes = uiWrites.length;
    for (const action of ['cancel', 'escape']) {
      const { dialog } = await openMove(p, mode, currentCode, chosenCode);
      await shot(p, `${mode}_${action}_selected`, dialog);
      if (action === 'cancel') await dialog.getByRole('button', { name: 'H\u1ee7y thao t\u00e1c', exact: true }).click();
      else await p.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);
      expect(uiWrites.length, mode + ' cancel/Escape sends no business POST').toBe(writes);
      expect(await snapshot(), mode + ' cancel/Escape preserves tables/orders/tickets/audit/ledger').toEqual(before);
    }
    report.checks[mode + '_cancel_escape_no_write_unchanged'] = true;
  }
  async function serveItem(orderId: string, itemId: string) {
    for (const [from, action, role] of [ ['SENT', 'start-cooking', 'kitchen'], ['PREPARING', 'mark-ready', 'kitchen'],
      ['READY', 'pickup', 'waiter'], ['PICKED_UP', 'served', 'waiter'] ]) {
      const current = await order(orderId); const item = current.items.find((i: any) => i.id === itemId);
      expect(item, 'CLEANUP_REQUIRED: item ownership changed').toBeTruthy();
      if (item.status === from) await api('POST', `/api/v1/orders/${orderId}/items/${itemId}/${action}`, 200, role);
    }
    expect((await order(orderId)).items.find((i: any) => i.id === itemId).status).toBe('SERVED');
  }
  async function cleanup() {
    stage('CLEANUP_OWNED_SESSIONS');
    const releasable = new Set<string>();
    for (const f of own) {
      let rows = await api('GET', '/api/v1/tables', 200);
      const locations = rows.filter((t: any) => t.current_session_id === f.session_id);
      expect(locations.length, 'CLEANUP_REQUIRED: ambiguous owned session').toBeLessThanOrEqual(1);
      if (!locations.length) {
        expect(f.order_id, 'CLEANUP_REQUIRED: owned session disappeared').toBeTruthy();
        const closed = await order(f.order_id);
        expect(closed.status, 'CLEANUP_REQUIRED: session missing but order not CLOSED').toBe('CLOSED');
        // A successfully merged secondary order is empty and CLOSED. Its table is released by the main payment.
        f.cleaned = true; continue;
      }
      const t = locations[0];
      expect(Object.values(tablesByCode).some((x: any) => x.id === t.id)).toBe(true);
      const detail = await table(t.id);
      const sessionOrders = detail.orders.filter((o: any) => o.table_session_id === f.session_id);
      expect(sessionOrders.length).toBeLessThanOrEqual(1);
      if (!sessionOrders.length) f.order_id = (await api('POST', '/api/v1/orders', 201, 'waiter', { table_session_id: f.session_id })).id;
      else {
        if (f.order_id) expect(sessionOrders[0].id).toBe(f.order_id);
        f.order_id = sessionOrders[0].id;
      }
      let current = await order(f.order_id);
      if (!current.items.length && current.status === 'NEW') {
        const starter = menu.find(m => m.is_available && m.station_id && !m.has_modifiers);
        expect(starter).toBeTruthy();
        const added = await api('POST', `/api/v1/orders/${f.order_id}/items`, 201, 'waiter',
          { items: [{ menu_item_id: starter.id, quantity: 1, note: `QA owned cleanup ${run}` }] });
        f.item_ids.push(...added.items.map((i: any) => i.id));
      }
      current = await order(f.order_id);
      const knownItemIds = own.flatMap(o => o.item_ids);
      expect(current.items.every((i: any) => knownItemIds.includes(i.id)), 'CLEANUP_REQUIRED: unknown item in owned bill').toBe(true);
      for (const linked of rows.filter((x: any) => x.merged_into_table_id === t.id)) {
        const secondary = own.find(o => o.original_table_id === linked.id && o.session_id !== f.session_id);
        expect(secondary, 'CLEANUP_REQUIRED: foreign table merged into owned session').toBeTruthy();
        expect((await order(secondary.order_id)).status).toBe('CLOSED');
        expect(secondary.item_ids.every((id: string) => current.items.some((i: any) => i.id === id))).toBe(true);
        releasable.add(linked.id);
      }
      if (current.status === 'NEW') await api('POST', `/api/v1/orders/${f.order_id}/send-to-kitchen`, 200);
      current = await order(f.order_id);
      for (const item of current.items) await serveItem(f.order_id, item.id);
      current = await order(f.order_id);
      if (['SENT', 'SERVED'].includes(current.status)) await api('POST', `/api/v1/orders/${f.order_id}/request-billing`, 200);
      current = await order(f.order_id);
      if (current.status === 'BILLING' && Number(current.amount_due) > 0) {
        const amount = Number(current.amount_due).toFixed(2);
        await api('POST', `/api/v1/orders/${f.order_id}/payments`, 201, 'cashier', { method: 'CASH', amount, cash_received: amount });
      }
      current = await order(f.order_id);
      if (current.status === 'PAID') await api('POST', `/api/v1/orders/${f.order_id}/close`, 200, 'cashier');
      expect((await order(f.order_id)).status).toBe('CLOSED');
      releasable.add(t.id); f.cleaned = true;
    }
    for (const id of releasable) {
      const detail = await table(id);
      expect(detail.current_session, 'CLEANUP_REQUIRED: foreign session must not be marked clean').toBeFalsy();
      expect(detail.merged_into_table_id).toBeFalsy();
      if (detail.status === 'CLEANING') await api('POST', `/api/v1/tables/${id}/mark-clean`, 200);
      expect((await table(id)).status).toBe('AVAILABLE');
    }
    if (openedAttempts.length !== own.length) throw new Error('CLEANUP_REQUIRED: setup open has no confirmed owned session');
    const finalRows = await api('GET', '/api/v1/tables', 200);
    report.cleanup_tables = finalRows.filter((t: any) => Object.values(tablesByCode).some((x: any) => x.id === t.id))
      .map((t: any) => ({ code: t.code, status: t.status, current_session_id: t.current_session_id, merged_into_table_id: t.merged_into_table_id }));
    expect(report.cleanup_tables.every((t: any) => t.status === 'AVAILABLE' && !t.current_session_id && !t.merged_into_table_id)).toBe(true);
    const activeTickets = await queue();
    expect(activeTickets.filter(q => own.some(f => f.item_ids.includes(q.order_item_id)))).toHaveLength(0);
    report.cleanup_pass = own.every(f => f.cleaned);
  }
  try {
    stage('PIN_BUILD_AND_FIXTURES'); expect(pin, 'Set S2_STAGING_PIN privately').toBeTruthy();
    expect(expected).toMatch(/^[a-f0-9]{40}$/);
    const before = await version(); report.build_before = before.commit;
    expect(before.environment).toBe('staging'); expect(before.commit).toBe(expected);
    for (const [role, username, expectedRole] of [ ['waiter', 'qa3_waiter', 'WAITER'], ['cashier', 'qa3_cashier', 'CASHIER'],
      ['kitchen', 'qa3_kitchen', 'KITCHEN'], ['admin', 'qa3_admin', 'SUPERVISOR'] ]) {
      const auth = await api('POST', '/api/v1/auth/login', 200, role, { username, password: pin });
      tokens[role] = auth.access_token; expect(auth.staff.role).toBe(expectedRole);
      expect(auth.staff.outlet_id).toBe('bf3373d1-afba-406a-8b5c-edbe5b076a67');
    }
    const rows = await api('GET', '/api/v1/tables', 200);
    for (const code of ['Q3-1', 'Q3-2', 'Q3-3']) {
      const t = rows.find((x: any) => x.code === code);
      expect(t?.status, 'PENDING_FIXTURE: ' + code + ' must be AVAILABLE').toBe('AVAILABLE');
      expect(t.current_session_id).toBeFalsy(); expect(t.merged_into_table_id).toBeFalsy(); tablesByCode[code] = t;
    }
    const source = tablesByCode['Q3-1'], target = tablesByCode['Q3-2'], side = tablesByCode['Q3-3'];
    expect(source.seats).toBeGreaterThanOrEqual(3); expect(target.seats).toBeGreaterThanOrEqual(4); expect(side.seats).toBeGreaterThanOrEqual(1);
    menu = await api('GET', '/api/v1/menu?available_only=true', 200);
    const plain = menu.filter(m => m.is_available && m.station_id && !m.has_modifiers && Number(m.price) > 0);
    expect(plain.length).toBeGreaterThanOrEqual(2);
    stage('SETUP_OWNED_MAIN'); const main = await fixture('F_MAIN', source.code, 3, plain[0]);
    const beforeTransferOrder = await order(main.order_id);
    const beforeTransferTickets = (await queue()).filter(q => q.order_id === main.order_id);
    const waiter = await login('waiter', 'qa3_waiter'); const kitchen = await login('kitchen', 'qa3_kitchen');
    const mainTicket = kitchen.locator('.nova-kds-ticket').filter({ hasText: main.note });
    await expect(mainTicket).toHaveCount(1); await expect(mainTicket.locator('.nova-kds-table')).toContainText(source.code);
    await waiter.getByRole('button', { name: new RegExp(`^B\u00e0n ${source.code},`) }).click();
    await expect(waiter).toHaveURL(new RegExp(`/tables/${source.id}$`));
    await test.step('UAT-POS-006 cancel/Escape and one UI transfer', async () => {
      stage('TRANSFER_CANCEL_ESCAPE'); await cancelChecks(waiter, 'transfer', source.code, target.code);
      stage('UI_TRANSFER'); const { dialog, submit } = await openMove(waiter, 'transfer', source.code, target.code);
      await shot(waiter, '03_transfer_confirm_selection', dialog);
      const path = `/api/v1/tables/${source.id}/transfer`;
      const [response] = await Promise.all([
        waiter.waitForResponse(r => r.request().method() === 'POST' && new URL(r.url()).pathname === path), submit.click(),
      ]);
      expect(response.status()).toBe(200); const moved = await response.json();
      expect(moved.table_session_id).toBe(main.session_id); expect(moved.to_table.id).toBe(target.id);
      await expect(waiter).toHaveURL(new RegExp(`/tables/${target.id}$`));
      await expect(waiter.getByRole('heading', { name: `B\u00e0n ${target.code}`, exact: true })).toBeVisible();
      await expect(waiter.locator('.nova-order-line').filter({ hasText: main.note })).toHaveCount(1);
      const src = await table(source.id), dst = await table(target.id), third = await table(side.id);
      expect(src.status).toBe('AVAILABLE'); expect(src.current_session).toBeFalsy();
      expect(dst.status).toBe('OCCUPIED'); expect(dst.current_session.id).toBe(main.session_id); expect(dst.current_session.guest_count).toBe(3);
      expect(dst.orders).toHaveLength(1); expect(dst.orders[0].id).toBe(main.order_id); expect(third.status).toBe('AVAILABLE');
      const transferredOrder = await order(main.order_id);
      expect(transferredOrder.table_id).toBe(target.id); expect(transferredOrder.table_code).toBe(target.code);
      // Table metadata changes during transfer; the bill and its ownership/version must remain unchanged.
      const { table_id: beforeTableId, table_code: beforeTableCode, ...beforeBill } = beforeTransferOrder;
      const { table_id: afterTableId, table_code: afterTableCode, ...afterBill } = transferredOrder;
      expect(beforeTableId).toBe(source.id); expect(beforeTableCode).toBe(source.code);
      expect(afterTableId).toBe(target.id); expect(afterTableCode).toBe(target.code);
      expect(afterBill).toEqual(beforeBill);
      const transferredTickets = (await queue()).filter(q => q.order_id === main.order_id);
      expect(transferredTickets).toHaveLength(1); expect(transferredTickets[0].id).toBe(beforeTransferTickets[0].id);
      expect(transferredTickets[0].table_code).toBe(target.code);
      const logs = (await sessionAudit(main.session_id)).filter((a: any) => a.action === 'TABLE_TRANSFERRED');
      expect(logs).toHaveLength(1); expect(logs[0].staff_username).toBe('qa3_waiter'); expect(logs[0].staff_role).toBe('WAITER');
      expect(Number.isFinite(Date.parse(logs[0].created_at))).toBe(true);
      expect(uiWrites).toEqual([{ role: 'waiter', operation: 'POST ' + path }]);
      await shot(waiter, '04_transferred_table_detail');
      await kitchen.bringToFront(); await expect(mainTicket.locator('.nova-kds-table')).toContainText(target.code, { timeout: 15_000 });
      await expect(mainTicket.getByRole('link', { name: `Chi ti\u1ebft ${main.menu_name} b\u00e0n ${target.code}`, exact: true }))
        .toHaveAttribute('href', `/kitchen/orders/${main.order_id}/items/${main.item_ids[0]}`);
      await shot(kitchen, '05_kds_transferred_same_ticket');
      await waiter.getByRole('link', { name: `T\u00f3m t\u1eaft \u0111\u01a1n b\u00e0n ${target.code}`, exact: true }).click();
      await expect(waiter.getByRole('region', { name: 'T\u00f3m t\u1eaft \u0111\u01a1n', exact: true }).locator('.nova-order-total > strong'))
        .toHaveText(formatted(beforeTransferOrder.subtotal));
      await shot(waiter, '06_transferred_bill_same_total');
      report.checks.transfer_same_session_order_item_ticket_money = true;
      report.checks.transfer_audit_once = true; report.checks.kds_transfer_table_label = true;
      report.case_results['UAT-POS-006'] = 'PASSED_AUTOMATED_CHECKS';
    });
    await test.step('UAT-POS-007 cancel/Escape and one UI merge', async () => {
      stage('SETUP_OWNED_SECONDARY'); const secondary = await fixture('F_SIDE', side.code, 1, plain[1]);
      const [mainBefore, sideBefore] = await Promise.all([order(main.order_id), order(secondary.order_id)]);
      const expectedItems = [...mainBefore.items, ...sideBefore.items].map((i: any) => i.id).sort();
      const totalCents = cents(mainBefore.subtotal) + cents(sideBefore.subtotal);
      report.before_merge = { main_order_id: main.order_id, side_order_id: secondary.order_id, main_subtotal: mainBefore.subtotal,
        side_subtotal: sideBefore.subtotal, expected_subtotal_cents: totalCents, expected_guests: 4 };
      const ticketsBefore = (await queue()).filter(q => expectedItems.includes(q.order_item_id));
      expect(ticketsBefore).toHaveLength(2);
      await waiter.goto(base + `/tables/${target.id}`, { waitUntil: 'domcontentloaded' });
      await expect(waiter.getByRole('heading', { name: `B\u00e0n ${target.code}`, exact: true })).toBeVisible();
      stage('MERGE_CANCEL_ESCAPE'); await cancelChecks(waiter, 'merge', target.code, side.code);
      stage('UI_MERGE'); const { dialog, submit } = await openMove(waiter, 'merge', target.code, side.code);
      await shot(waiter, '09_merge_confirm_selection', dialog);
      const path = `/api/v1/tables/${target.id}/merge`;
      const [response] = await Promise.all([
        waiter.waitForResponse(r => r.request().method() === 'POST' && new URL(r.url()).pathname === path), submit.click(),
      ]);
      expect(response.status()).toBe(200); const merged = await response.json();
      expect(merged.table_session_id).toBe(main.session_id); expect(merged.order_id).toBe(main.order_id);
      expect(merged.table.id).toBe(target.id); expect(merged.merged_tables.map((t: any) => t.id)).toEqual([side.id]);
      await expect(dialog).toHaveCount(0);
      const lines = waiter.locator('.nova-order-line'); await expect(lines).toHaveCount(2);
      await expect(lines.filter({ hasText: main.note })).toHaveCount(1); await expect(lines.filter({ hasText: secondary.note })).toHaveCount(1);
      await expect(waiter.locator('.nova-table-detail-header')).toContainText('4 kh\u00e1ch');
      const dst = await table(target.id), sideTable = await table(side.id);
      expect(dst.current_session.id).toBe(main.session_id); expect(dst.current_session.guest_count).toBe(4);
      expect(sideTable.status).toBe('MERGED'); expect(sideTable.merged_into_table_id).toBe(target.id); expect(sideTable.current_session).toBeFalsy();
      const after = await order(main.order_id), oldSide = await order(secondary.order_id);
      expect(after.items.map((i: any) => i.id).sort()).toEqual(expectedItems); expect(cents(after.subtotal)).toBe(totalCents);
      expect(after.current_version).toBe(mainBefore.current_version + 1);
      expect(oldSide.status).toBe('CLOSED'); expect(oldSide.items).toHaveLength(0);
      for (const before of [...mainBefore.items, ...sideBefore.items]) {
        const line = after.items.find((i: any) => i.id === before.id);
        for (const key of ['menu_item_id', 'quantity', 'unit_price', 'line_total', 'note', 'status']) expect(line[key]).toBe(before[key]);
      }
      const ticketsAfter = (await queue()).filter(q => expectedItems.includes(q.order_item_id));
      expect(ticketsAfter.map(q => q.id).sort()).toEqual(ticketsBefore.map(q => q.id).sort());
      expect(ticketsAfter.every(q => q.order_id === main.order_id && q.table_code === target.code)).toBe(true);
      for (const f of [main, secondary]) expect((await api('GET', `/api/v1/orders/${f.order_id}/payments`, 200, 'cashier')).payments).toHaveLength(0);
      const mergedLogs = (await sessionAudit(main.session_id)).filter((a: any) => a.action === 'TABLE_MERGED');
      expect(mergedLogs).toHaveLength(1); expect(mergedLogs[0].staff_username).toBe('qa3_waiter');
      expect(mergedLogs[0].payload.merged_table_codes).toEqual([side.code]);
      await shot(waiter, '10_merged_table_two_owned_items');
      await kitchen.bringToFront();
      for (const f of [main, secondary]) {
        const ticket = kitchen.locator('.nova-kds-ticket').filter({ hasText: f.note });
        await expect(ticket).toHaveCount(1); await expect(ticket.locator('.nova-kds-table')).toContainText(target.code, { timeout: 15_000 });
        await expect(ticket.getByRole('link', { name: `Chi ti\u1ebft ${f.menu_name} b\u00e0n ${target.code}`, exact: true }))
          .toHaveAttribute('href', `/kitchen/orders/${main.order_id}/items/${f.item_ids[0]}`);
      }
      await shot(kitchen, '11_kds_merged_two_same_tickets');
      await waiter.getByRole('link', { name: `T\u00f3m t\u1eaft \u0111\u01a1n b\u00e0n ${target.code}`, exact: true }).click();
      await expect(waiter.getByRole('region', { name: 'T\u00f3m t\u1eaft \u0111\u01a1n', exact: true }).locator('.nova-order-total > strong')).toHaveText(formatted(totalCents / 100));
      await expect(waiter.locator('.nova-order-line')).toHaveCount(2);
      await shot(waiter, '12_merged_bill_sum_preserved');
      expect(uiWrites).toEqual([{ role: 'waiter', operation: `POST /api/v1/tables/${source.id}/transfer` }, { role: 'waiter', operation: 'POST ' + path }]);
      // Finish the secondary item before any billing, using its new main order ownership.
      stage('SERVE_OWNED_SECONDARY_BEFORE_BILLING'); await serveItem(main.order_id, secondary.item_ids[0]);
      expect(['SENT', 'SERVED'].includes((await order(main.order_id)).status)).toBe(true);
      report.checks.secondary_served_before_billing_api = true;
      report.checks.merge_total_items_guests_preserved = true; report.checks.merge_ticket_ids_follow_items = true;
      report.checks.no_payment_and_one_merge_audit = true;
      report.case_results['UAT-POS-007'] = 'PASSED_AUTOMATED_CHECKS';
    });
  } catch (error) {
    failure = error; report.error = safe(error);
    const id = report.case_results['UAT-POS-006'] === 'NOT_EXECUTED' ? 'UAT-POS-006' : 'UAT-POS-007';
    report.case_results[id] = 'FAILED_AUTOMATED_CHECKS';
    for (const [role, p] of Object.entries(pages)) if (!new URL(p.url()).pathname.includes('/login')) await shot(p, 'failure_' + role).catch(() => {});
  } finally {
    testInfo.setTimeout(testInfo.timeout + 120_000);
    if (own.length || openedAttempts.length) {
      try { await cleanup(); } catch (error) { cleanupError = error; report.cleanup_error = safe(error); }
    } else report.cleanup_pass = true;
    try {
      if (pages.waiter && report.cleanup_pass && own.length) {
        await pages.waiter.goto(base + '/tables', { waitUntil: 'domcontentloaded' });
        for (const code of ['Q3-1', 'Q3-2', 'Q3-3']) await expect(pages.waiter.getByRole('button', { name: `B\u00e0n ${code}, Tr\u1ed1ng`, exact: true })).toBeVisible();
        await shot(pages.waiter, '13_final_cleanup_three_tables_available');
      }
      report.build_after = (await version()).commit;
    } catch (error) { failure ||= error; report.final_error = safe(error); }
    report.fixtures = own; report.ui_writes = uiWrites;
    report.build_stable = report.build_before === expected && report.build_after === expected;
    report.result = !failure && !cleanupError && report.cleanup_pass && report.build_stable ? 'PASSED_AUTOMATED_CHECKS' :
      cleanupError || !report.build_stable ? 'INCONCLUSIVE' : 'FAILED_AUTOMATED_CHECKS';
    const evidence = JSON.stringify(report, null, 2); writeFileSync(join(dir, run + '.json'), evidence);
    await testInfo.attach('UAT_006_007_evidence', { body: evidence, contentType: 'application/json' });
    console.log('[UAT-006-007] ' + evidence.replace(/\n\s*/g, ''));
    for (const context of contexts) await context.close().catch(() => {});
  }
  if (cleanupError) throw new Error(safe(cleanupError));
  if (failure) throw new Error(safe(failure));
  expect(report.result).toBe('PASSED_AUTOMATED_CHECKS');
});
