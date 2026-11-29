import { test, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// Run on the QA workstation. PNGs support QAQC acceptance, not business sign-off.
test.use({ video: 'off', trace: 'off', screenshot: 'off', viewport: { width: 1366, height: 768 } });
test('UAT-POS-002 + 003 | capacity, open session, modifier, note and one kitchen send', async ({ page, request }, testInfo) => {
  test.setTimeout(240_000);
  page.setDefaultTimeout(15_000);
  page.setDefaultNavigationTimeout(30_000);
  const base = 'http://160.191.47.17';
  const pin = process.env.S2_STAGING_PIN;
  const expected = process.env.POS_EXPECTED_COMMIT;
  const run = `UAT_002_003_${new Date().toISOString().replace(/\D/g, '')}`;
  const dir = join(process.cwd(), 'evidence', 'UAT_UI');
  mkdirSync(dir, { recursive: true });
  const tokens: Record<string, string> = {};
  const own: any[] = [];
  const uiWrites: string[] = [];
  const report: any = { run_id: run, test_refs: ['UAT-POS-002', 'UAT-POS-003'],
    checked_at: new Date().toISOString(), result: 'INCONCLUSIVE', checks: {}, screenshots: [],
    case_results: { 'UAT-POS-002': 'NOT_EXECUTED', 'UAT-POS-003': 'NOT_EXECUTED' },
    secrets_recorded: false, token_recorded: false, cleanup_pass: false,
    scope: 'UI open F_WARN=5, owned cleanup, open F_MAIN=3; UI modifier/note/double-click send; API reconciliation and owned cleanup',
    acceptance: 'Automated functional evidence for QAQC review; no business sign-off',
    cleanup_scope: 'Only sessions created by this run; QA CASH may be used to close owned fixtures. Cleanup payments are not UAT payment evidence.' };
  let source: any, menu: any[] = [], initialOthers: any, failure: unknown, cleanupError: unknown;
  let openPostCount = 0, uiAuthenticated = false;
  const stage = (name: string) => { report.current_stage = name; console.log('[UAT-002-003] stage=' + name); };
  const safe = (error: unknown) => {
    let text = String(error instanceof Error ? error.message : error);
    for (const secret of [pin, ...Object.values(tokens)]) if (secret) text = text.replaceAll(secret, '<REDACTED>');
    return text;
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
  const table = () => api('GET', `/api/v1/tables/${source.id}`, 200);
  const order = (id: string) => api('GET', `/api/v1/orders/${id}`, 200, 'cashier');
  const cents = (value: unknown) => Math.round(Number(value) * 100);
  const others = (rows: any[]) => rows.filter(t => ['Q3-2', 'Q3-3'].includes(t.code))
    .map(t => ({ id: t.id, code: t.code, status: t.status, current_session_id: t.current_session_id,
      guest_count: t.guest_count })).sort((a, b) => a.code.localeCompare(b.code));
  async function shot(name: string) {
    const filename = `${run}_${name}.png`;
    const path = join(dir, filename);
    await page.locator('main').screenshot({ path });
    await testInfo.attach(name, { path, contentType: 'image/png' });
    report.screenshots.push(join('evidence', 'UAT_UI', filename));
  }
  async function clean(fixture: any) {
    if (fixture.cleaned) return;
    stage('CLEANUP_' + fixture.name);
    let t = await table();
    // Do not close a session belonging to another tester or guess ownership after a failed POST.
    expect(t.current_session?.id, 'CLEANUP_REQUIRED: owned session changed').toBe(fixture.session_id);
    let orders = (t.orders || []).filter((o: any) => o.table_session_id === fixture.session_id);
    expect(orders.length, 'CLEANUP_REQUIRED: ambiguous order ownership').toBeLessThanOrEqual(1);
    if (!orders.length) orders = [await api('POST', '/api/v1/orders', 201, 'waiter',
      { table_session_id: fixture.session_id })];
    if (fixture.order_id) expect(orders[0].id).toBe(fixture.order_id);
    fixture.order_id = orders[0].id;
    let current = await order(fixture.order_id);
    if (current.status === 'NEW' && !current.items.length) {
      const item = menu.find(m => m.is_available && m.station_id && !m.has_modifiers);
      expect(item, 'CLEANUP_REQUIRED: plain mapped item unavailable').toBeTruthy();
      await api('POST', `/api/v1/orders/${current.id}/items`, 201, 'waiter',
        { items: [{ menu_item_id: item.id, quantity: 1, note: `QA owned cleanup ${run}` }] });
    }
    current = await order(fixture.order_id);
    if (current.status === 'NEW') await api('POST', `/api/v1/orders/${current.id}/send-to-kitchen`, 200);
    current = await order(fixture.order_id);
    for (const row of current.items) {
      for (const [from, action, role] of [ ['SENT', 'start-cooking', 'kitchen'],
        ['PREPARING', 'mark-ready', 'kitchen'], ['READY', 'pickup', 'waiter'],
        ['PICKED_UP', 'served', 'waiter'] ]) {
        const fresh = await order(fixture.order_id);
        const item = fresh.items.find((i: any) => i.id === row.id);
        expect(item, 'CLEANUP_REQUIRED: item ownership changed').toBeTruthy();
        if (item.status === from) await api('POST',
          `/api/v1/orders/${fresh.id}/items/${item.id}/${action}`, 200, role);
      }
    }
    current = await order(fixture.order_id);
    if (['SENT', 'SERVED'].includes(current.status))
      await api('POST', `/api/v1/orders/${current.id}/request-billing`, 200);
    current = await order(fixture.order_id);
    if (current.status === 'BILLING' && Number(current.amount_due) > 0) {
      const amount = Number(current.amount_due).toFixed(2);
      await api('POST', `/api/v1/orders/${current.id}/payments`, 201, 'cashier',
        { method: 'CASH', amount, cash_received: amount });
    }
    current = await order(fixture.order_id);
    if (current.status === 'PAID') await api('POST', `/api/v1/orders/${current.id}/close`, 200, 'cashier');
    expect((await order(fixture.order_id)).status).toBe('CLOSED');
    t = await table();
    expect(t.current_session?.id == null || t.current_session.id === fixture.session_id,
      'CLEANUP_REQUIRED: foreign session must not be marked clean').toBe(true);
    if (t.status === 'CLEANING') await api('POST', `/api/v1/tables/${source.id}/mark-clean`, 200);
    t = await table();
    expect(t.status).toBe('AVAILABLE'); expect(t.current_session).toBeFalsy();
    const queue = await api('GET', '/api/v1/kitchen/queue', 200, 'kitchen');
    expect(queue.filter((q: any) => q.order_id === fixture.order_id &&
      !['DONE', 'SERVED', 'VOIDED'].includes(q.status))).toHaveLength(0);
    fixture.cleaned = true;
  }
  async function open(name: string, count: number) {
    stage('OPEN_' + name);
    expect((await table()).status, 'Fixture must be AVAILABLE').toBe('AVAILABLE');
    await page.goto(base + '/tables', { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'B\u00e0n Q3-1, Tr\u1ed1ng', exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/tables/${source.id}/open$`));
    await page.getByLabel('S\u1ed1 kh\u00e1ch', { exact: true }).fill(String(count));
    if (count > source.seats) {
      await expect(page.getByTestId('over-capacity-warning')).toContainText('V\u1eabn m\u1edf \u0111\u01b0\u1ee3c');
      await shot('02_warning_5_guests');
    } else await expect(page.getByTestId('over-capacity-warning')).toHaveCount(0);
    const path = `/api/v1/tables/${source.id}/open-session`;
    const [response] = await Promise.all([
      page.waitForResponse(r => r.request().method() === 'POST' && new URL(r.url()).pathname === path),
      page.getByRole('button', { name: 'M\u1edf b\u00e0n', exact: true }).click(),
    ]);
    // Record successful ownership before any assertions that can fail.
    const body = await response.json();
    if (response.status() === 201 && body.id) own.push({ name, session_id: body.id, guest_count: count, cleaned: false });
    expect(response.status()).toBe(201);
    const fixture = own.find(f => f.session_id === body.id);
    expect(fixture).toBeTruthy(); expect(body.guest_count).toBe(count);
    await expect(page).toHaveURL(/\/tables$/);
    const card = page.getByRole('button', { name: 'B\u00e0n Q3-1, \u0110ang ph\u1ee5c v\u1ee5', exact: true });
    await expect(card).toContainText(`${count} kh\u00e1ch`);
    const observed = await table();
    expect(observed.status).toBe('OCCUPIED'); expect(observed.current_session.id).toBe(body.id);
    expect(observed.current_session.guest_count).toBe(count);
    await shot(name === 'F_WARN' ? '03_warn_session_open' : '05_main_session_open');
    return fixture;
  }
  try {
    stage('PIN_BUILD_AND_FIXTURES');
    expect(pin, 'Set S2_STAGING_PIN privately').toBeTruthy();
    expect(expected).toBe('18105a871ee5ce7ec03741621a4cc6c53d13938b');
    const before = await version(); report.build_before = before.commit;
    expect(before.environment).toBe('staging'); expect(before.commit).toBe(expected);
    for (const [role, username, expectedRole] of [ ['waiter', 'qa3_waiter', 'WAITER'],
      ['cashier', 'qa3_cashier', 'CASHIER'], ['kitchen', 'qa3_kitchen', 'KITCHEN'],
      ['admin', 'qa3_admin', 'SUPERVISOR'] ]) {
      const auth = await api('POST', '/api/v1/auth/login', 200, role, { username, password: pin });
      tokens[role] = auth.access_token; expect(auth.staff.role).toBe(expectedRole);
      expect(auth.staff.outlet_id).toBe('bf3373d1-afba-406a-8b5c-edbe5b076a67');
    }
    const tables = await api('GET', '/api/v1/tables', 200);
    source = tables.find((t: any) => t.code === 'Q3-1');
    expect(source?.seats).toBe(4); expect(source.status).toBe('AVAILABLE');
    initialOthers = others(tables); expect(initialOthers).toHaveLength(2);
    expect((await table()).current_session).toBeFalsy();
    menu = await api('GET', '/api/v1/menu?available_only=true', 200);
    expect(menu.some(m => m.is_available && m.station_id && !m.has_modifiers)).toBe(true);
    const item = menu.find(m => m.name === 'C\u00e0 ph\u00ea s\u1eefa \u0111\u00e1' && m.is_available && m.has_modifiers && m.station_id);
    expect(item, 'PENDING_FIXTURE: mapped coffee with modifiers required').toBeTruthy();
    const groups = await api('GET', `/api/v1/menu/${item.id}/modifiers?active_only=true`, 200);
    const active = groups.filter((g: any) => g.is_active);
    const selected = active.flatMap((g: any) => {
      const choices = g.options.filter((o: any) => o.is_available);
      const wanted = choices.find((o: any) => o.name === '\u00cdt \u0111\u01b0\u1eddng');
      const count = Math.max(g.min_select, wanted ? 1 : 0);
      expect(choices.length).toBeGreaterThanOrEqual(count);
      return (wanted ? [wanted, ...choices.filter((o: any) => o.id !== wanted.id)] : choices).slice(0, count);
    });
    expect(selected.length, 'PENDING_FIXTURE: selectable modifier required').toBeGreaterThan(0);
    report.price_snapshot = { menu_item_id: item.id, menu_name: item.name, base_price: item.price,
      station_id: item.station_id, modifiers: selected.map((o: any) => ({ id: o.id, name: o.name, price_delta: o.price_delta })),
      expected_unit_cents: cents(item.price) + selected.reduce((s: number, o: any) => s + cents(o.price_delta), 0) };
    stage('UI_LOGIN');
    page.on('request', r => {
      const p = new URL(r.url()).pathname;
      if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(r.method()) && p.startsWith('/api/v1/') && !p.startsWith('/api/v1/auth/')) {
        uiWrites.push(r.method() + ' ' + p);
        if (p === `/api/v1/tables/${source.id}/open-session`) openPostCount++;
      }
    });
    await page.goto(base + '/login', { waitUntil: 'domcontentloaded' });
    await page.getByLabel('T\u00ean \u0111\u0103ng nh\u1eadp', { exact: true }).fill('qa3_waiter');
    await page.getByLabel('M\u1eadt kh\u1ea9u', { exact: true }).fill(pin!);
    await page.getByRole('button', { name: '\u0110\u0103ng nh\u1eadp', exact: true }).click();
    await expect(page).toHaveURL(/\/tables$/); uiAuthenticated = true;
    await test.step('UAT-POS-002 isolated warning and main sessions', async () => {
      // Previous run proved Back/cancel without writing; keep that evidence and do not rerun UAT-001.
      report.prior_evidence = { run_id: 'UAT_UI_20261129035820153', commit: expected,
        coverage: 'Warning and Back sent no business write; supplied by QAQC' };
      const warn = await open('F_WARN', 5);
      report.checks.over_capacity_open_5 = true;
      await clean(warn);
      await page.goto(base + '/tables', { waitUntil: 'domcontentloaded' });
      await expect(page.getByRole('button', { name: 'B\u00e0n Q3-1, Tr\u1ed1ng', exact: true })).toBeVisible();
      await shot('04_warn_cleaned'); report.checks.warn_cleanup_before_main = true;
      const main = await open('F_MAIN', 3);
      expect(main.session_id).not.toBe(warn.session_id);
      expect((await table()).orders.filter((o: any) => o.table_session_id === main.session_id)).toHaveLength(0);
      report.checks.main_open_3_no_items = true;
      report.case_results['UAT-POS-002'] = 'PASSED_AUTOMATED_CHECKS_WITH_PRIOR_BACK_EVIDENCE';
    });
    await test.step('UAT-POS-003 modifier, note, price and one send from UI', async () => {
      const main = own.find(f => f.name === 'F_MAIN'); stage('UI_ADD_MODIFIER');
      await page.getByRole('button', { name: 'B\u00e0n Q3-1, \u0110ang ph\u1ee5c v\u1ee5', exact: true }).click();
      await page.getByRole('link', { name: 'G\u1ecdi m\u00f3n cho b\u00e0n Q3-1', exact: true }).click();
      await page.getByRole('button', { name: `Th\u00eam ${item.name} v\u00e0o \u0111\u01a1n`, exact: true }).click();
      const dialog = page.getByRole('dialog', { name: `T\u00f9y ch\u1ecdn cho ${item.name}` });
      await expect(dialog).toBeVisible();
      for (const option of selected) await dialog.getByLabel(option.name, { exact: true }).check();
      const dialogPath = join(dir, `${run}_06_modifier_selection.png`);
      await dialog.screenshot({ path: dialogPath });
      await testInfo.attach('modifier_selection', { path: dialogPath, contentType: 'image/png' });
      report.screenshots.push(join('evidence', 'UAT_UI', `${run}_06_modifier_selection.png`));
      const [added] = await Promise.all([
        page.waitForResponse(r => r.request().method() === 'POST' && /\/api\/v1\/orders\/[^/]+\/items$/.test(new URL(r.url()).pathname)),
        dialog.getByRole('button', { name: 'Th\u00eam v\u00e0o \u0111\u01a1n', exact: true }).click(),
      ]);
      const addedBody = await added.json(); if (added.status() === 201) main.order_id = addedBody.id;
      expect(added.status()).toBe(201); expect(addedBody.table_session_id).toBe(main.session_id);
      const line = page.locator('.nova-order-line').filter({ has: page.getByRole('heading', { name: item.name, exact: true }) });
      await expect(line).toHaveCount(1);
      for (const option of selected) await expect(line.getByTestId('line-modifiers')).toContainText(option.name);
      const note = `QA UAT ${run} - it ngot`; main.note = note;
      stage('UI_NOTE'); await line.getByLabel('Ghi ch\u00fa', { exact: true }).fill(note);
      const [updated] = await Promise.all([
        page.waitForResponse(r => r.request().method() === 'PATCH' && /\/items\/[^/]+$/.test(new URL(r.url()).pathname)),
        line.getByRole('button', { name: `C\u1eadp nh\u1eadt ${item.name}`, exact: true }).click(),
      ]);
      expect(updated.status()).toBe(200);
      await expect(line.getByRole('button', { name: `C\u1eadp nh\u1eadt ${item.name}`, exact: true })).toBeDisabled();
      let current = await order(main.order_id); expect(current.items).toHaveLength(1);
      expect(current.items[0].note).toBe(note); expect(current.items[0].quantity).toBe(1);
      expect(cents(current.items[0].unit_price)).toBe(report.price_snapshot.expected_unit_cents);
      expect(cents(current.subtotal)).toBe(report.price_snapshot.expected_unit_cents);
      expect(current.items[0].modifiers.map((m: any) => m.option_name).sort()).toEqual(selected.map((o: any) => o.name).sort());
      await expect(line.locator('.nova-order-line-total')).toHaveText(new Intl.NumberFormat('vi-VN',
        { style: 'currency', currency: 'VND', maximumFractionDigits: 0 }).format(Number(current.items[0].line_total)));
      await shot('07_note_and_price_before_send'); report.checks.modifier_note_price = true;
      stage('UI_DOUBLE_CLICK_SEND');
      const sendPath = `/api/v1/orders/${main.order_id}/send-to-kitchen`;
      const [sent] = await Promise.all([
        page.waitForResponse(r => r.request().method() === 'POST' && new URL(r.url()).pathname === sendPath),
        page.getByRole('button', { name: 'G\u1eedi c\u00e1c m\u00f3n m\u1edbi xu\u1ed1ng b\u1ebfp', exact: true }).click({ clickCount: 2 }),
      ]);
      expect(sent.status()).toBe(200);
      await expect(line).toContainText(note);
      await expect(line.getByLabel('Ghi ch\u00fa', { exact: true })).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'G\u1eedi c\u00e1c m\u00f3n m\u1edbi xu\u1ed1ng b\u1ebfp', exact: true })).toHaveCount(0);
      current = await order(main.order_id);
      expect(current.status).toBe('SENT'); expect(current.items).toHaveLength(1); expect(current.items[0].status).toBe('SENT');
      expect(current.items[0].note).toBe(note);
      const queue = await api('GET', '/api/v1/kitchen/queue?status=QUEUED', 200, 'kitchen');
      const tickets = queue.filter((q: any) => q.order_id === main.order_id);
      expect(tickets).toHaveLength(1); expect(tickets[0].station_id).toBe(item.station_id); expect(tickets[0].note).toBe(note);
      const audit = await api('GET', `/api/v1/audit-logs?order_id=${main.order_id}&limit=100`, 200, 'admin');
      expect(audit.filter((a: any) => a.action === 'ORDER_SENT_TO_KITCHEN')).toHaveLength(1);
      expect(uiWrites.filter(p => p === 'POST ' + sendPath)).toHaveLength(1);
      expect(uiWrites.filter(p => p === 'POST /api/v1/orders')).toHaveLength(1);
      expect(openPostCount).toBe(2);
      report.checks.one_order_item_ticket_and_send = true;
      await shot('08_sent_item_receipt');
      await page.getByRole('link', { name: 'T\u00f3m t\u1eaft \u0111\u01a1n b\u00e0n Q3-1', exact: true }).click();
      await expect(page).toHaveURL(new RegExp(`/tables/${source.id}/summary$`));
      await expect(page.locator('main')).toContainText(item.name);
      const receipt = page.locator('.nova-order-line');
      await expect(receipt).toHaveCount(1); await expect(receipt).toContainText(note);
      for (const option of selected) await expect(receipt.getByTestId('line-modifiers')).toContainText(option.name);
      await expect(page.getByRole('region', { name: 'T\u00f3m t\u1eaft \u0111\u01a1n', exact: true }).locator('.nova-order-total > strong'))
        .toHaveText(new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND', maximumFractionDigits: 0 })
          .format(report.price_snapshot.expected_unit_cents / 100));
      report.checks.receipt_bill_total = true;
      await shot('09_bill_summary');
      report.case_results['UAT-POS-003'] = 'PASSED_AUTOMATED_CHECKS';
    });
  } catch (error) {
    failure = error; report.error = safe(error);
    const pending = report.current_stage?.includes('MODIFIER') ? 'UAT-POS-003' :
      report.case_results['UAT-POS-002'] === 'NOT_EXECUTED' ? 'UAT-POS-002' : 'UAT-POS-003';
    report.case_results[pending] = 'FAILED_AUTOMATED_CHECKS';
    if (uiAuthenticated && !new URL(page.url()).pathname.includes('/login'))
      await shot('failure').catch(() => {});
  } finally {
    testInfo.setTimeout(testInfo.timeout + 120_000);
    for (const fixture of own.filter(f => !f.cleaned)) {
      try { await clean(fixture); } catch (error) { cleanupError = error; fixture.cleanup_error = safe(error); }
    }
    // A POST without a confirmed response must be reviewed rather than closing an unknown session.
    if (openPostCount !== own.length) cleanupError ||= new Error('CLEANUP_REQUIRED: open POST has no confirmed owned session');
    report.fixtures = own; report.ui_writes = uiWrites;
    report.cleanup_pass = own.every(f => f.cleaned) && !cleanupError;
    if (cleanupError) report.cleanup_error = safe(cleanupError);
    try {
      if (uiAuthenticated && own.length && report.cleanup_pass) {
        await page.goto(base + '/tables', { waitUntil: 'domcontentloaded' });
        await expect(page.getByRole('button', { name: 'B\u00e0n Q3-1, Tr\u1ed1ng', exact: true })).toBeVisible();
        await shot('10_final_cleanup_table_available');
      }
      if (source && initialOthers) {
        expect(others(await api('GET', '/api/v1/tables', 200))).toEqual(initialOthers);
        report.checks.other_tables_unchanged = true;
      }
      report.build_after = (await version()).commit;
    } catch (error) { failure ||= error; report.final_error = safe(error); }
    report.build_stable = report.build_before === expected && report.build_after === expected;
    report.result = !failure && report.cleanup_pass && report.build_stable ? 'PASSED_AUTOMATED_CHECKS' :
      cleanupError || !report.build_stable ? 'INCONCLUSIVE' : 'FAILED_AUTOMATED_CHECKS';
    const evidence = JSON.stringify(report, null, 2);
    writeFileSync(join(dir, run + '.json'), evidence);
    await testInfo.attach('UAT_002_003_evidence', { body: evidence, contentType: 'application/json' });
    console.log('[UAT-002-003] ' + evidence.replace(/\n\s*/g, ''));
  }
  if (cleanupError) throw new Error(safe(cleanupError));
  if (failure) throw new Error(safe(failure));
  expect(report.result).toBe('PASSED_AUTOMATED_CHECKS');
});
