import { test, expect, type Page, type BrowserContext, type Locator } from '@playwright/test';
import { randomInt, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const { parseCsv } = require('../scripts/lib/uat_csv.cjs') as { parseCsv: (text: string) => string[][] };
const { classifyVnpayReturn } = require('../scripts/lib/uat_vnpay_return.cjs') as {
  classifyVnpayReturn: (expected: 'CANCEL' | 'SUCCESS', text: string) => { observed: string; outcome: string } };

test.use({ video: 'off', trace: 'off', screenshot: 'off' });
test('UAT-POS-012..016 | live reward totals, CASH/VNPay, points and audit export', async ({ browser, request }, testInfo) => {
  test.setTimeout(12 * 60_000);
  const base = 'http://160.191.47.17';
  const pin = process.env.S2_STAGING_PIN;
  const expected = process.env.POS_EXPECTED_COMMIT;
  const resumeFrom = process.env.UAT_RESUME_FROM;
  const run = `UAT_012_016_${new Date().toISOString().replace(/\D/g, '')}`;
  const dir = join(process.cwd(), 'evidence', 'UAT_UI'); mkdirSync(dir, { recursive: true });
  const tokens: Record<string, string> = {};
  const own: any[] = [], contexts: BrowserContext[] = [];
  const pages: Record<string, Page> = {};
  const uiWrites: { role: string; operation: string }[] = [];
  const openedAttempts: string[] = [];
  const privateQr: any[] = [], privatePaymentUrls: string[] = [], privateReturns: string[] = [];
  let tablesByCode: Record<string, any> = {}, menu: any[] = [], failure: unknown, cleanupError: unknown;
  let customerId = '', customerPhone = '', rewardId = '', rewardName = '', serverStarted = '';
  let cashId = '', failedId = '', successId = '', rule: any, baselinePoints: any, earnedSnapshot: any;
  const report: any = { run_id: run, test_refs: ['UAT-POS-012','UAT-POS-013','UAT-POS-014','UAT-POS-015','UAT-POS-016'],
    checked_at: new Date().toISOString(), result: 'INCONCLUSIVE', checks: {}, screenshots: [], csv_files: [],
    case_results: Object.fromEntries(['012','013','014','015','016'].map(n => ['UAT-POS-' + n, 'NOT_EXECUTED'])),
    secrets_recorded: false, token_recorded: false, phone_recorded: false, card_recorded: false,
    signed_url_recorded: false, cleanup_pass: false, fixture_setup_is_uat_execution: false,
    scope: 'Fresh QA3 POS+QR/member BILLING fixture; UI reward apply/remove/reapply, partial CASH and VNPay links; manual sandbox cancel/success Return; points, audit CSV and owned cleanup',
    acceptance: 'QAQC functional/assisted evidence; no business sign-off',
    cleanup_scope: 'Only owned sessions/orders/links/customer/reward. Cleanup CASH, if needed after a failure, does not count as UAT payment or points evidence.' };
  const stage = (name: string) => { report.current_stage = name; console.log('[UAT-012-016] stage=' + name); };
  const safe = (error: unknown) => {
    let text = String(error instanceof Error ? error.message : error);
    for (const secret of [pin, customerPhone, ...Object.values(tokens), ...privateQr.map(q => q.token), ...privatePaymentUrls, ...privateReturns])
      if (secret) text = text.replaceAll(secret, '<REDACTED>');
    return text.replace(/https?:\/\/[^\s'"<>]*vnp_[^\s'"<>]*/gi, '<SIGNED_URL>')
      .replace(/\/qr\/[^\s/'"?<>]+/g, '/qr/<TOKEN>');
  };
  async function privateInput(input: Locator, value: string) {
    // Keep private values out of Playwright action titles; use the native setter and real input event.
    await input.evaluate((element, text) => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(element, text); element.dispatchEvent(new Event('input', { bubbles: true }));
    }, value);
  }
  async function api(method: string, path: string, status: number, role = 'waiter', data?: unknown) {
    const response = await request.fetch(base + path, { method, timeout: 15_000,
      headers: { ...(tokens[role] ? { Authorization: `Bearer ${tokens[role]}` } : {}),
        ...(method === 'GET' ? {} : { 'Idempotency-Key': randomUUID() }) },
      ...(data === undefined ? {} : { data }) });
    expect(response.status(), `${method} ${path.replace(/\/public\/qr\/[^/?]+/, '/public/qr/<TOKEN>').replace(/([?&]phone=)[^&]+/g, '$1<PHONE>')}`).toBe(status);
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
          !path.startsWith('/api/v1/auth/')) uiWrites.push({ role, operation: r.method() + ' ' + path.replace(/\/public\/qr\/[^/]+/, '/public/qr/<TOKEN>') });
    });
    await p.goto('/login', { waitUntil: 'domcontentloaded' });
    await p.getByLabel('T\u00ean \u0111\u0103ng nh\u1eadp', { exact: true }).fill(username);
    await privateInput(p.getByLabel('M\u1eadt kh\u1ea9u', { exact: true }), pin!);
    const [auth] = await Promise.all([
      p.waitForResponse(r => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/v1/auth/login'),
      p.getByRole('button', { name: '\u0110\u0103ng nh\u1eadp', exact: true }).click(),
    ]);
    expect(auth.status()).toBe(200);
    expect((await auth.json()).staff.role).toBe(role === 'kitchen' ? 'KITCHEN' : role === 'cashier' ? 'CASHIER' : role === 'admin' ? 'SUPERVISOR' : 'WAITER');
    await expect(p).toHaveURL(role === 'kitchen' ? /\/kitchen$/ : /\/tables$/);
    return p;
  }
  const table = (id: string) => api('GET', `/api/v1/tables/${id}`, 200);
  const order = (id: string) => api('GET', `/api/v1/orders/${id}`, 200, 'cashier');
  const queue = () => api('GET', '/api/v1/kitchen/queue', 200, 'kitchen') as Promise<any[]>;
  const cents = (v: unknown) => Math.round(Number(v) * 100);
  const formatted = (v: unknown) => new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND', maximumFractionDigits: 0 }).format(Number(v));
  async function shot(p: Page, name: string, region?: Locator) {
    const filename = `${run}_${name}.png`; const path = join(dir, filename);
    await (region || p.locator('main')).screenshot({ path, mask: [p.getByTestId('qr-box'), p.getByTestId('qr-link'), p.locator('input[type=tel], input[type=password], input[inputmode=tel]'), p.getByTestId('customer-card'), p.getByTestId('pending-member'), p.getByTestId('vnpay-waiting').locator('svg, canvas, img, a'), p.locator('.nova-member-phone'), p.getByTestId('customer-found')] });
    await testInfo.attach(name, { path, contentType: 'image/png' });
    report.screenshots.push(join('evidence', 'UAT_UI', filename));
  }
  async function fixture(name: string, code: string, guests: number, item: any, optionIds: string[] = [], quantity = 1) {
    const t = tablesByCode[code];
    const before = await table(t.id); expect(before.status).toBe('AVAILABLE'); expect(before.current_session).toBeFalsy();
    openedAttempts.push(code);
    const opened = await api('POST', `/api/v1/tables/${t.id}/open-session`, 201, 'waiter', { guest_count: guests });
    const f: any = { name, original_table_id: t.id, original_table_code: code, session_id: opened.id,
      guest_count: guests, item_ids: [], cleaned: false, note: `QA UAT ${run} ${name}` };
    own.push(f);
    const created = await api('POST', '/api/v1/orders', 201, 'waiter', { table_session_id: opened.id }); f.order_id = created.id;
    const added = await api('POST', `/api/v1/orders/${created.id}/items`, 201, 'waiter',
      { items: [{ menu_item_id: item.id, quantity, note: f.note, modifier_option_ids: optionIds }] });
    f.item_ids = added.items.map((i: any) => i.id); expect(f.item_ids).toHaveLength(1);
    f.menu_name = item.name; f.menu_id = item.id;
    await api('POST', `/api/v1/orders/${f.order_id}/send-to-kitchen`, 200);
    const tickets = (await queue()).filter(q => q.order_id === f.order_id);
    expect(tickets).toHaveLength(1); f.ticket_id = tickets[0].id;
    return f;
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
        if (closed.status === 'PAID') await api('POST', `/api/v1/orders/${f.order_id}/close`, 200, 'cashier');
        expect((await order(f.order_id)).status, 'CLEANUP_REQUIRED: session missing but order not CLOSED').toBe('CLOSED');
        if (f.release_table_id) {
          const released = await table(f.release_table_id);
          expect(released.current_session).toBeFalsy(); expect(released.merged_into_table_id).toBeFalsy();
          if (released.status === 'CLEANING') releasable.add(released.id);
          else expect(released.status).toBe('AVAILABLE');
        }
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
  const ledger = () => api('GET', `/api/v1/orders/${own[0].order_id}/payments`, 200, 'cashier');
  const points = () => api('GET', `/api/v1/customers/${customerId}/points?limit=200`, 200, 'admin');
  const customer = () => api('GET', `/api/v1/customers/${customerId}`, 200, 'admin');
  const orderAudit = () => api('GET', `/api/v1/audit-logs?order_id=${own[0].order_id}&limit=500`, 200, 'admin');
  async function step(n: string, action: () => Promise<void>) {
    const id = 'UAT-POS-' + n;
    await test.step(id, async () => {
      report.current_case = id;
      try { await action(); report.case_results[id] = 'PASSED_AUTOMATED_CHECKS'; }
      catch (error) {
        const message = safe(error);
        report.case_results[id] = message.includes('ASSISTED_SEQUENCE:') ? 'INCONCLUSIVE_ASSISTED_SEQUENCE'
          : message.includes('BLOCKED_SANDBOX:') ? 'BLOCKED_SANDBOX' : 'FAILED_AUTOMATED_CHECKS';
        throw new Error(message);
      }
    });
  }
  async function uiWrite(p: Page, button: Locator, method: string, path: string, status: number) {
    await p.bringToFront(); await button.click({ trial: true, timeout: 30_000 });
    const [response] = await Promise.all([
      p.waitForResponse(r => r.request().method() === method && new URL(r.url()).pathname === path, { timeout: 30_000 }),
      button.click(),
    ]);
    expect(response.status(), method + ' ' + path).toBe(status);
    return response;
  }
  async function assertUiMoney(p: Page, total: number, remaining: number, paid: number) {
    await expect(p.getByTestId('pay-total')).toHaveText(formatted(total), { timeout: 10_000 });
    await expect(p.getByTestId('pay-remaining')).toHaveText(formatted(remaining), { timeout: 10_000 });
    await expect(p.getByTestId('pay-paid')).toHaveText(formatted(paid), { timeout: 10_000 });
  }
  async function noEarn(label: string) {
    const entries = await points(), member = await customer();
    expect(entries).toHaveLength(0); expect(member.points_balance).toBe(baselinePoints.balance);
    (report.no_early_points ||= []).push({ stage: label, balance: member.points_balance, entries: entries.length });
  }
  async function memberUi(balance: number, screenshot: string) {
    const admin = pages.admin || await login('admin', 'qa3_admin');
    await admin.goto(base + '/admin/members', { waitUntil: 'domcontentloaded' });
    const search = admin.getByRole('searchbox', { name: 'T\u00ecm h\u1ed9i vi\u00ean theo s\u1ed1 \u0111i\u1ec7n tho\u1ea1i', exact: true });
    await expect(search).toBeVisible(); await privateInput(search, customerPhone);
    const [response] = await Promise.all([
      admin.waitForResponse(r => r.request().method() === 'GET' && new URL(r.url()).pathname === '/api/v1/customers' && new URL(r.url()).searchParams.get('phone') === customerPhone),
      admin.getByRole('button', { name: 'T\u00ecm h\u1ed9i vi\u00ean', exact: true }).click(),
    ]);
    expect(response.status()).toBe(200);
    const row = admin.getByTestId('member-row').filter({ has: admin.getByText('QA ' + run, { exact: true }) });
    await expect(row).toHaveCount(1);
    await expect(row.getByRole('cell').nth(2)).toHaveText(balance.toLocaleString('vi-VN'));
    await shot(admin, screenshot, row);
  }
  const financialSnapshot = async () => {
    const bill = await order(own[0].order_id), book = await ledger(), member = await customer(), entries = await points();
    return { order_status: bill.status, paid: book.summary.paid, remaining: book.summary.remaining,
      payments: book.payments.map((p: any) => ({ id: p.id, method: p.method, status: p.status, amount: p.amount, refunded_amount: p.refunded_amount }))
        .sort((a: any, b: any) => a.id.localeCompare(b.id)),
      balance: member.points_balance, points: entries.map((e: any) => ({ id: e.id, points: e.points, balance_after: e.balance_after, order_id: e.order_id, entry_type: e.entry_type, rule_version: e.rule_version })) };
  };
  async function sandbox(p: Page, kind: 'CANCEL' | 'SUCCESS') {
    const wait = kind === 'CANCEL' ? 180_000 : 300_000;
    stage('VNPAY_' + kind + '_MANUAL');
    console.log(kind === 'CANCEL'
      ? '[UAT-012-016] VNPAY LAN 1 - CHI HUY THANH TOAN. KHONG NHAP THE, KHONG NHAP OTP. Bam Huy thanh toan, xac nhan huy, cho quay ve POS.'
      : '[UAT-012-016] VNPAY LAN 2 - THANH TOAN THANH CONG. Bay gio moi nhap the/OTP NCB SANDBOX. Test data: https://sandbox.vnpayment.vn/apis/vnpay-demo/ . Khong dung the that.');
    // No screenshots, trace, video, field values or full URLs are collected on the gateway.
    p.on('dialog', async dialog => {
      if (dialog.type() === 'confirm' && /h\u1ee7y|hu\u1ef7|cancel/i.test(dialog.message())) await dialog.accept();
      else await dialog.dismiss();
    });
    try {
      await p.waitForURL(url => url.origin === 'https://sandbox.vnpayment.vn', { waitUntil: 'commit', timeout: 60_000 });
      await p.bringToFront();
      await p.waitForURL(url => url.origin === base && url.pathname === '/api/v1/payments/vnpay/return',
        { waitUntil: 'domcontentloaded', timeout: wait });
    } catch (error) { throw new Error('BLOCKED_SANDBOX: ' + kind + ' did not reach a signed Return within the operator window. ' + safe(error)); }
    const url = new URL(p.url()); privateReturns.push(url.toString());
    expect(url.searchParams.has('vnp_SecureHash'), 'Provider Return must carry a signature').toBe(true);
    const text = await p.locator('body').innerText();
    const result = classifyVnpayReturn(kind, text);
    const code = (name: string) => { const value = url.searchParams.get(name); return value && /^[a-z0-9]{1,4}$/i.test(value) ? value : null; };
    const paymentId = kind === 'CANCEL' ? failedId : successId;
    const payment = (await ledger()).payments.find((p: any) => p.id === paymentId);
    const confirmations = (await orderAudit()).filter((a: any) => a.action === 'PAYMENT_CONFIRMED' && a.payload?.payment_id === paymentId);
    (report.gateway_returns ||= []).push({ expected_branch: kind, ...result,
      provider_code: code('vnp_ResponseCode'), transaction_status: code('vnp_TransactionStatus'),
      payment_id: paymentId, ledger_status: payment?.status,
      confirmations: confirmations.map((a: any) => ({ source: a.payload.source, status: a.payload.status })) });
    await shot(p, 'return_' + kind.toLowerCase(), p.locator('body'));
    if (result.outcome === 'ASSISTED_SEQUENCE') throw new Error('ASSISTED_SEQUENCE: expected ' + kind + ' but provider returned ' + result.observed + '. The required branch was not exercised; review gateway_returns and the operator action before attributing a product defect.');
    expect(result.outcome, 'Signed Return result ' + kind).toBe('MATCH');
    report['signed_return_' + kind.toLowerCase()] = true;
  }
  async function openSandbox(cashier: Page, context: BrowserContext) {
    const link = cashier.getByRole('link', { name: 'M\u1edf trang thanh to\u00e1n VNPay', exact: true });
    const href = await link.getAttribute('href');
    expect(Boolean(href && new URL(href).origin === 'https://sandbox.vnpayment.vn')).toBe(true);
    privatePaymentUrls.push(href!);
    const [popup] = await Promise.all([context.waitForEvent('page', { timeout: 30_000 }), link.click()]);
    pages['gateway_' + Object.keys(pages).length] = popup;
    return popup;
  }
  function ensurePrivateExport(bytes: Buffer) {
    expect(bytes.subarray(0, 3).toString('hex'), 'CSV must start with UTF-8 BOM').toBe('efbbbf');
    const text = bytes.toString('utf8');
    for (const secret of [customerPhone, ...Object.values(tokens), ...privateQr.map(q => q.token), ...privatePaymentUrls, ...privateReturns])
      if (secret) expect(text.includes(secret), 'Export must omit private credential/phone/URL').toBe(false);
    expect(/password|access_token|qr_session_token|vnp_securehash/i.test(text), 'Export must omit credential/signature fields').toBe(false);
    return parseCsv(text);
  }
  try {
    stage('PIN_BUILD_AND_FIXTURES'); expect(pin, 'Set S2_STAGING_PIN privately').toBeTruthy(); expect(expected).toMatch(/^[a-f0-9]{40}$/);
    expect(resumeFrom === undefined || resumeFrom === '014', 'Only UAT_RESUME_FROM=014 is supported').toBe(true);
    if (resumeFrom) {
      const path = process.env.UAT_PRIOR_EVIDENCE; expect(path, 'Set UAT_PRIOR_EVIDENCE to the prior JSON report').toBeTruthy();
      const prior = JSON.parse(readFileSync(path!, 'utf8').replace(/^\uFEFF/, ''));
      expect(prior.build_before).toBe(expected); expect(prior.build_after).toBe(expected);
      expect(prior.build_stable).toBe(true); expect(prior.cleanup_pass).toBe(true);
      for (const id of ['UAT-POS-012','UAT-POS-013']) {
        expect(prior.case_results?.[id], id + ' requires prior automated evidence').toBe('PASSED_AUTOMATED_CHECKS');
        report.case_results[id] = 'PASSED_PRIOR_EVIDENCE_NOT_RERUN';
      }
      expect(prior.checks?.reward_apply_remove_reapply_without_reload).toBe(true);
      expect(prior.checks?.partial_cash_and_one_pending_vnpay_UI).toBe(true);
      report.prior_evidence = { run_id: prior.run_id, build: expected, reused_cases: ['UAT-POS-012','UAT-POS-013'] };
      report.scope = 'Resume UAT-014..016; prior same-build 012/013 not rerun. Fresh API-owned discounted/partial-CASH/VNPay fixture, UI cancel/retry and signed Return, points, audit CSV and owned cleanup.';
    }
    const v = await request.get(base + '/version', { timeout: 15_000 }); expect(v.status()).toBe(200);
    const ver = await v.json(); report.build_before = ver.commit;
    expect(ver.environment).toBe('staging'); expect(ver.commit).toBe(expected);
    serverStarted = new Date(v.headers()['date']).toISOString(); report.server_started_at = serverStarted;
    for (const [role, username, expectedRole] of [ ['waiter','qa3_waiter','WAITER'], ['cashier','qa3_cashier','CASHIER'],
      ['kitchen','qa3_kitchen','KITCHEN'], ['admin','qa3_admin','SUPERVISOR'] ]) {
      const auth = await api('POST', '/api/v1/auth/login', 200, role, { username, password: pin });
      tokens[role] = auth.access_token; expect(auth.staff.role).toBe(expectedRole);
      expect(auth.staff.outlet_id).toBe('bf3373d1-afba-406a-8b5c-edbe5b076a67');
    }
    const rows = await api('GET', '/api/v1/tables', 200);
    for (const code of ['Q3-1','Q3-2','Q3-3']) {
      const t = rows.find((x: any) => x.code === code); expect(t?.status, 'PENDING_FIXTURE: ' + code).toBe('AVAILABLE');
      expect(t.current_session_id).toBeFalsy(); expect(t.merged_into_table_id).toBeFalsy(); tablesByCode[code] = t;
    }
    const source = tablesByCode['Q3-1'], target = tablesByCode['Q3-2'], side = tablesByCode['Q3-3'];
    expect(target.seats).toBeGreaterThanOrEqual(4);
    menu = await api('GET', '/api/v1/menu?available_only=true', 200);
    const coffee = menu.find(m => m.name === 'C\u00e0 ph\u00ea s\u1eefa \u0111\u00e1' && m.is_available && m.station_id && m.has_modifiers);
    const sideMenu = menu.find(m => m.name === 'Ch\u1ea3 gi\u00f2' && m.is_available && m.station_id && !m.has_modifiers);
    const qrMenu = menu.find(m => m.name === 'C\u01a1m t\u1ea5m s\u01b0\u1eddn' && m.is_available && m.station_id && !m.has_modifiers);
    expect(coffee && sideMenu && qrMenu, 'PENDING_FIXTURE: expected POS/QR menu').toBeTruthy();
    const groups = await api('GET', `/api/v1/menu/${coffee.id}/modifiers?active_only=true`, 200);
    const options = groups.filter((g: any) => g.is_active).flatMap((g: any) => {
      const choices = g.options.filter((o: any) => o.is_available), preferred = choices.find((o: any) => o.name === '\u00cdt \u0111\u01b0\u1eddng');
      const count = Math.max(g.min_select, preferred ? 1 : 0); expect(choices.length).toBeGreaterThanOrEqual(count);
      return (preferred ? [preferred, ...choices.filter((o: any) => o.id !== preferred.id)] : choices).slice(0, count);
    });
    const unit = Number(coffee.price) + options.reduce((sum: number, o: any) => sum + Number(o.price_delta), 0);
    const subtotal = unit * 2 + Number(sideMenu.price) + Number(qrMenu.price) * 2;
    expect(Number.isInteger(subtotal)).toBe(true);
    report.price_snapshot = { coffee_unit: unit, coffee_qty: 2, side_unit: sideMenu.price, side_qty: 1, qr_unit: qrMenu.price, qr_qty: 2, expected_subtotal: subtotal };
    const rules = await api('GET', '/api/v1/loyalty-rules', 200, 'admin');
    expect(rules.length).toBeGreaterThan(0); rule = rules[0]; expect(Number(rule.earn_amount_per_point)).toBeGreaterThan(0);
    report.rule_snapshot = { version: rule.version, earn_amount_per_point: rule.earn_amount_per_point };
    stage('SETUP_OWNED_POS_QR_BILL');
    const main = await fixture('F_MAIN', source.code, 3, coffee, options.map((o: any) => o.id), 2);
    await api('POST', `/api/v1/tables/${source.id}/transfer`, 200, 'waiter', { target_table_id: target.id });
    const secondary = await fixture('F_SIDE', side.code, 1, sideMenu);
    await api('POST', `/api/v1/tables/${target.id}/merge`, 200, 'waiter', { table_ids: [side.id] });
    main.release_table_id = target.id; secondary.release_table_id = side.id;
    const issued = await api('POST', `/api/v1/tables/${target.id}/qr-session`, 201); privateQr.push(issued);
    await api('POST', `/api/v1/public/qr/${issued.token}/orders`, 201, '', { items: [{ menu_item_id: qrMenu.id, quantity: 2, note: 'QA QR ' + run }] });
    let current = await order(main.order_id);
    for (const i of current.items.filter((i: any) => i.source === 'QR')) if (!main.item_ids.includes(i.id)) main.item_ids.push(i.id);
    expect(current.items).toHaveLength(3); expect(Number(current.subtotal)).toBe(subtotal);
    for (const item of current.items) await serveItem(main.order_id, item.id);
    customerPhone = `09${String(randomInt(0,100_000_000)).padStart(8,'0')}`;
    const created = await api('POST', '/api/v1/customers', 201, 'cashier', { phone: customerPhone, full_name: 'QA ' + run, consent: true });
    customerId = created.id; report.customer_id = customerId;
    await api('POST', `/api/v1/public/qr/${issued.token}/member`, 200, '', { phone: customerPhone });
    await api('POST', `/api/v1/public/qr/${issued.token}/request-bill`, 200, '');
    current = await order(main.order_id); expect(current.customer_id).toBe(customerId); expect(current.status).toBe('BILLING');
    expect(Number(current.service_charge)).toBe(0); expect(Number(current.tax_total)).toBe(0); expect(Number(current.total)).toBe(subtotal);
    baselinePoints = { balance: (await customer()).points_balance, entries: (await points()).length };
    expect(baselinePoints).toEqual({ balance: 0, entries: 0 }); report.points_before_payment = baselinePoints;
    await memberUi(0, '00_supervisor_member_points_before_payment');
    rewardName = 'QA UAT 10 percent ' + run;
    const reward = await api('POST', '/api/v1/rewards', 201, 'admin', { name: rewardName, reward_type: 'PERCENT', value: '10.00', min_order_amount: '0' });
    rewardId = reward.id; report.reward_id = rewardId;
    const cashier = await login('cashier', 'qa3_cashier');
    await cashier.goto(base + `/tables/${target.id}/summary`, { waitUntil: 'domcontentloaded' });
    await expect(cashier.getByTestId('customer-points')).toHaveText('0 \u0111i\u1ec3m');
    const discounted = subtotal * 0.9, cashAmount = Math.floor(discounted / 2), remainder = discounted - cashAmount;
    expect(Number.isInteger(discounted) && cashAmount > 0 && Number.isInteger(remainder)).toBe(true);
    report.expected_money = { before: subtotal, discounted, cash: cashAmount, vnpay: remainder };
    if (!resumeFrom) await step('012', async () => {
      stage('UI_REWARD_APPLY_REMOVE_REAPPLY');
      await assertUiMoney(cashier, subtotal, subtotal, 0); await shot(cashier, '01_bill_before_reward');
      const apply = async () => {
        const row = cashier.getByTestId('reward-row').filter({ has: cashier.getByText(rewardName, { exact: true }) });
        await uiWrite(cashier, row.getByRole('button', { name: `\u00c1p d\u1ee5ng ${rewardName}`, exact: true }),
          'POST', `/api/v1/orders/${main.order_id}/rewards`, 201);
        await assertUiMoney(cashier, discounted, discounted, 0);
        expect(Number((await order(main.order_id)).amount_due)).toBe(discounted);
      };
      await apply(); await shot(cashier, '02_reward_applied_live_totals');
      const appliedId = (await order(main.order_id)).applied_reward.id;
      await uiWrite(cashier, cashier.getByRole('button', { name: 'G\u1ee1 \u01b0u \u0111\u00e3i', exact: true }),
        'DELETE', `/api/v1/orders/${main.order_id}/rewards/${appliedId}`, 200);
      await assertUiMoney(cashier, subtotal, subtotal, 0); await shot(cashier, '03_reward_removed_live_totals');
      await apply(); await shot(cashier, '04_reward_reapplied_live_totals');
      expect((await ledger()).payments).toHaveLength(0); await noEarn('REWARD_APPLIED');
      report.checks.reward_apply_remove_reapply_without_reload = true;
    });
    if (!resumeFrom) await step('013', async () => {
      stage('UI_PARTIAL_CASH');
      const panel = cashier.getByRole('region', { name: 'Thanh to\u00e1n', exact: true });
      await expect(panel.getByRole('radio', { name: 'Ti\u1ec1n m\u1eb7t', exact: true })).toBeChecked();
      await panel.getByLabel(/^S\u1ed1 ti\u1ec1n thu/).fill(String(cashAmount));
      await panel.getByLabel(/^Kh\u00e1ch \u0111\u01b0a/).fill(String(cashAmount));
      const response = await uiWrite(cashier, panel.getByRole('button', { name: 'Ghi nh\u1eadn thanh to\u00e1n', exact: true }),
        'POST', `/api/v1/orders/${main.order_id}/payments`, 201);
      const body = await response.json(); cashId = body.payment.id; report.cash_payment_id = cashId;
      expect(body.payment.method).toBe('CASH'); expect(body.payment.status).toBe('SUCCEEDED'); expect(Number(body.payment.amount)).toBe(cashAmount);
      await assertUiMoney(cashier, discounted, remainder, cashAmount); await shot(cashier, '05_partial_cash_remaining');
      await noEarn('PARTIAL_CASH');
      stage('UI_FIRST_VNPAY_LINK');
      await panel.getByText('VNPay', { exact: true }).click();
      await expect(panel.getByRole('radio', { name: 'VNPay', exact: true })).toBeChecked();
      await panel.getByLabel(/^S\u1ed1 ti\u1ec1n thu/).fill(String(remainder));
      const linked = await uiWrite(cashier, panel.getByRole('button', { name: 'T\u1ea1o link VNPay', exact: true }),
        'POST', `/api/v1/orders/${main.order_id}/payments`, 201);
      const createdLink = await linked.json(); failedId = createdLink.payment.id; report.first_vnpay_payment_id = failedId;
      privatePaymentUrls.push(createdLink.payment.payment_url);
      expect(createdLink.payment.status).toBe('PENDING'); expect(Number(createdLink.payment.amount)).toBe(remainder);
      expect((await order(main.order_id)).status).toBe('BILLING');
      const book = await ledger(); expect(book.payments).toHaveLength(2);
      expect(Number(book.summary.paid)).toBe(cashAmount); expect(Number(book.summary.pending)).toBe(remainder);
      await expect(cashier.getByTestId('vnpay-waiting')).toBeVisible(); await shot(cashier, '06_vnpay_pending_masked_link');
      await noEarn('FIRST_VNPAY_PENDING'); report.checks.partial_cash_and_one_pending_vnpay_UI = true;
    });
    if (resumeFrom) {
      stage('SETUP_API_DISCOUNT_PARTIAL_CASH_AND_PENDING_FOR_014');
      await api('POST', `/api/v1/orders/${main.order_id}/rewards`, 201, 'cashier', { reward_id: rewardId });
      const cash = await api('POST', `/api/v1/orders/${main.order_id}/payments`, 201, 'cashier',
        { method: 'CASH', amount: String(cashAmount), cash_received: String(cashAmount) });
      cashId = cash.payment.id; report.cash_payment_id = cashId;
      expect(cash.payment.status).toBe('SUCCEEDED'); expect(Number(cash.payment.amount)).toBe(cashAmount);
      const link = await api('POST', `/api/v1/orders/${main.order_id}/payments`, 201, 'cashier', { method: 'VNPAY', amount: String(remainder) });
      failedId = link.payment.id; report.first_vnpay_payment_id = failedId; privatePaymentUrls.push(link.payment.payment_url);
      expect(link.payment.status).toBe('PENDING'); expect(Number(link.payment.amount)).toBe(remainder);
      expect((await ledger()).payments).toHaveLength(2); expect((await order(main.order_id)).status).toBe('BILLING');
      await noEarn('API_RESUME_FIXTURE_PENDING');
      await cashier.reload({ waitUntil: 'domcontentloaded' });
      await assertUiMoney(cashier, discounted, remainder, cashAmount);
      await expect(cashier.getByTestId('vnpay-waiting')).toBeVisible();
      await shot(cashier, '06_resume_014_API_fixture_pending_masked');
      report.resume_fixture = 'API setup only; no new UAT-012/013 result';
    }
    let successfulReturn: Page;
    await step('014', async () => {
      const cancelled = await openSandbox(cashier, cashier.context());
      await sandbox(cancelled, 'CANCEL');
      const failed = await ledger(), old = failed.payments.find((p: any) => p.id === failedId);
      expect(['FAILED','CANCELLED'].includes(old.status)).toBe(true);
      expect(Number(failed.summary.paid)).toBe(cashAmount); expect(Number(failed.summary.remaining)).toBe(remainder);
      expect((await order(main.order_id)).status).toBe('BILLING'); await noEarn('SIGNED_FAILED_RETURN');
      await cancelled.close();
      stage('UI_VNPAY_RETRY'); await cashier.bringToFront();
      await expect(cashier.getByTestId('vnpay-waiting')).toHaveCount(0, { timeout: 15_000 });
      await expect(cashier.getByTestId('payment-row').filter({ hasText: 'VNPay' }).locator('.nova-payment-status')).toHaveText(old.status === 'FAILED' ? 'Kh\u00f4ng th\u00e0nh c\u00f4ng' : '\u0110\u00e3 h\u1ee7y');
      await shot(cashier, '07_cancelled_vnpay_bill_unpaid');
      const panel = cashier.getByRole('region', { name: 'Thanh to\u00e1n', exact: true });
      await panel.getByText('VNPay', { exact: true }).click();
      await panel.getByLabel(/^S\u1ed1 ti\u1ec1n thu/).fill(String(remainder));
      const retry = await uiWrite(cashier, panel.getByRole('button', { name: 'T\u1ea1o link VNPay', exact: true }),
        'POST', `/api/v1/orders/${main.order_id}/payments`, 201);
      const retried = await retry.json(); successId = retried.payment.id; report.retry_payment_id = successId;
      privatePaymentUrls.push(retried.payment.payment_url);
      expect(successId).not.toBe(failedId); expect(retried.payment.status).toBe('PENDING'); expect(Number(retried.payment.amount)).toBe(remainder);
      report.retry_control = 'T\u1ea1o link VNPay after failed link ended'; await noEarn('RETRY_PENDING');
      await shot(cashier, '08_retry_pending_new_link_masked');
      successfulReturn = await openSandbox(cashier, cashier.context()); await sandbox(successfulReturn, 'SUCCESS');
      const paid = await ledger(); expect(paid.payments).toHaveLength(3);
      expect(paid.payments.filter((p: any) => p.status === 'SUCCEEDED').map((p: any) => p.id).sort()).toEqual([cashId, successId].sort());
      expect(Number(paid.summary.paid)).toBe(discounted); expect(Number(paid.summary.remaining)).toBe(0);
      expect((await order(main.order_id)).status).toBe('PAID');
      const confirmed = (await orderAudit()).filter((a: any) => a.action === 'PAYMENT_CONFIRMED' && a.payload?.payment_id === successId);
      expect(confirmed).toHaveLength(1);
      // Return verifies the signature first; QueryDR is preferred, signed params are its documented fallback.
      expect(['return', 'return_signed']).toContain(confirmed[0].payload.source);
      expect(confirmed[0].payload.status).toBe('SUCCEEDED');
      report.vnpay_confirmation_source = confirmed[0].payload.source;
      const snapshot = await financialSnapshot();
      await successfulReturn.reload({ waitUntil: 'domcontentloaded' });
      await cashier.bringToFront();
      await cashier.getByRole('button', { name: 'L\u00e0m m\u1edbi t\u00f3m t\u1eaft \u0111\u01a1n', exact: true }).click();
      await assertUiMoney(cashier, discounted, 0, discounted);
      expect(await financialSnapshot()).toEqual(snapshot);
      await shot(cashier, '09_paid_cash_plus_vnpay_bill');
      report.checks.failed_return_keeps_cash_and_bill_unpaid = true;
      report.checks.retry_UI_new_id_signed_return_settles_once = true;
    });
    await step('015', async () => {
      stage('UI_AND_LEDGER_POINTS_ONCE');
      const expectedEarn = Math.floor(cents(discounted) / cents(rule.earn_amount_per_point));
      expect(expectedEarn).toBeGreaterThan(0);
      const earned = (await points()).filter((e: any) => e.order_id === main.order_id && e.entry_type === 'EARN');
      expect(earned).toHaveLength(1); expect(earned[0].points).toBe(expectedEarn); expect(earned[0].rule_version).toBe(rule.version);
      expect((await customer()).points_balance).toBe(baselinePoints.balance + expectedEarn);
      // Supervisor member UI reloads its own customer data; the existing Cashier card caches its initial balance.
      await memberUi(baselinePoints.balance + expectedEarn, '10_supervisor_member_points_after_full_payment');
      report.points_UI_role = 'SUPERVISOR';
      const before = await financialSnapshot();
      await successfulReturn.reload({ waitUntil: 'domcontentloaded' });
      await cashier.bringToFront();
      await cashier.getByRole('button', { name: 'L\u00e0m m\u1edbi t\u00f3m t\u1eaft \u0111\u01a1n', exact: true }).click();
      expect(await financialSnapshot()).toEqual(before);
      await memberUi(baselinePoints.balance + expectedEarn, '10b_member_points_after_return_replay');
      const paidAudit = (await orderAudit()).filter((a: any) => a.action === 'ORDER_PAID'); expect(paidAudit).toHaveLength(1);
      report.expected_earned_points = expectedEarn; report.earned_entry_id = earned[0].id; earnedSnapshot = (await points()).map((e: any) => e.id);
      report.checks.one_earn_correct_delta_rule_and_no_replay_duplicate = true;
    });
    await step('016', async () => {
      stage('CLOSE_AND_CLEANUP_OWNED_FIXTURE');
      await cashier.bringToFront();
      await cashier.getByRole('button', { name: '\u0110\u00f3ng \u0111\u01a1n \u0111\u00e3 thanh to\u00e1n', exact: true }).click();
      await uiWrite(cashier, cashier.getByRole('dialog', { name: '\u0110\u00f3ng \u0111\u01a1n?', exact: true }).getByRole('button', { name: '\u0110\u00f3ng \u0111\u01a1n', exact: true }),
        'POST', `/api/v1/orders/${main.order_id}/close`, 200);
      await cleanup(); expect(report.cleanup_pass).toBe(true);
      expect((await points()).map((e: any) => e.id)).toEqual(earnedSnapshot);
      stage('SUPERVISOR_AUDIT_AND_CSV');
      const admin = pages.admin || await login('admin', 'qa3_admin');
      await admin.goto(base + `/admin/audit-logs?order=${main.order_id}`, { waitUntil: 'domcontentloaded' });
      await expect(admin.getByRole('heading', { name: 'Nh\u1eadt k\u00fd h\u1ec7 th\u1ed1ng', exact: true })).toBeVisible();
      await expect(admin.getByRole('table', { name: 'Nh\u1eadt k\u00fd thao t\u00e1c', exact: true }).locator('tbody tr').first()).toBeVisible();
      await shot(admin, '11_supervisor_order_audit');
      const mainLogs = await orderAudit();
      const allowedOrderEntities = new Set([main.order_id, ...(await order(main.order_id)).items.map((i: any) => i.id)]);
      expect(mainLogs.length).toBeGreaterThan(0);
      expect(mainLogs.every((a: any) => allowedOrderEntities.has(a.entity_id))).toBe(true);
      const [download] = await Promise.all([
        admin.waitForEvent('download', { timeout: 30_000 }),
        admin.getByRole('button', { name: 'Xu\u1ea5t nh\u1eadt k\u00fd ra file CSV', exact: true }).click(),
      ]);
      const file = await download.path(); expect(file).toBeTruthy();
      const bytes = readFileSync(file!), csv = ensurePrivateExport(bytes), header = csv[0];
      const entityColumn = header.indexOf('M\u00e3 \u0111\u1ed1i t\u01b0\u1ee3ng'); expect(entityColumn).toBeGreaterThanOrEqual(0);
      expect(csv.length - 1).toBe(mainLogs.length); expect(csv.slice(1).every(row => allowedOrderEntities.has(row[entityColumn]))).toBe(true);
      const uiCsvName = run + '_audit_order_UI.csv'; writeFileSync(join(dir, uiCsvName), bytes);
      await testInfo.attach('filtered_UI_audit_CSV', { path: join(dir, uiCsvName), contentType: 'text/csv' }); report.csv_files.push(join('evidence','UAT_UI',uiCsvName));
      const entityIds = [...new Set([main.order_id, secondary.order_id, main.session_id, secondary.session_id, customerId, rewardId,
        ...Object.values(tablesByCode).map((t: any) => t.id), ...(await order(main.order_id)).items.map((i: any) => i.id)])];
      const params = new URLSearchParams({ created_from: serverStarted }); for (const id of entityIds) params.append('entity_id', id);
      const logs = await api('GET', '/api/v1/audit-logs?' + params.toString() + '&limit=500', 200, 'admin');
      const required = [ ['TABLE_SESSION_OPENED',main.session_id], ['TABLE_TRANSFERRED',main.session_id], ['TABLE_MERGED',main.session_id],
        ['ORDER_MERGED',secondary.order_id], ['ORDER_PAID',main.order_id], ['ORDER_CLOSED',main.order_id] ];
      for (const [action,id] of required) {
        const found = logs.filter((a: any) => a.action === action && a.entity_id === id); expect(found, action + ' once').toHaveLength(1);
        if (action === 'ORDER_PAID') {
          // Signed Return runs as SYSTEM (staff_id/username null), correlated with PAYMENT_CONFIRMED.
          expect(found[0].staff_id).toBeNull(); expect(found[0].staff_username).toBeNull();
          expect(found[0].payload.payment_id).toBe(successId);
        } else expect(found[0].staff_username, action + ' actor').toBeTruthy();
        expect(Number.isFinite(Date.parse(found[0].created_at))).toBe(true);
      }
      expect(logs.every((a: any) => entityIds.includes(a.entity_id) && a.action && Number.isFinite(Date.parse(a.created_at)))).toBe(true);
      const exported = await request.get(base + '/api/v1/audit-logs/export?' + params.toString(),
        { headers: { Authorization: `Bearer ${tokens.admin}` }, timeout: 30_000 });
      expect(exported.status()).toBe(200); expect(exported.headers()['content-type']).toMatch(/csv/i);
      expect(exported.headers()['x-truncated'] || 'false').toBe('false');
      const exportBytes = await exported.body(), rowsCsv = ensurePrivateExport(exportBytes), columns = rowsCsv[0];
      const index = (key: string) => { const i = columns.indexOf(key); expect(i, key + ' CSV column').toBeGreaterThanOrEqual(0); return i; };
      const e = index('entity_id'), a = index('action'), time = index('created_at'), actor = index('staff_username');
      expect(rowsCsv.length - 1).toBe(logs.length); expect(rowsCsv.slice(1).every(row => entityIds.includes(row[e]))).toBe(true);
      const actual = rowsCsv.slice(1).map(row => JSON.stringify([row[e],row[a],Date.parse(row[time]),row[actor]])).sort();
      const expectedRows = logs.map((row: any) => JSON.stringify([row.entity_id,row.action,Date.parse(row.created_at),row.staff_username || ''])).sort();
      expect(actual).toEqual(expectedRows);
      const serverName = run + '_audit_fixture_API.csv'; writeFileSync(join(dir, serverName), exportBytes);
      await testInfo.attach('owned_fixture_API_audit_CSV', { path: join(dir, serverName), contentType: 'text/csv' }); report.csv_files.push(join('evidence','UAT_UI',serverName));
      report.audit_export = { UI_rows: csv.length - 1, API_rows: rowsCsv.length - 1, utf8_bom: true, fixture_only: true, limit: 10000 };
      report.checks.audit_actor_time_entities_CSV_and_cleanup = true;
    });
  } catch (error) { failure = error; report.error = safe(error); report.failed_stage = report.current_stage; }
  finally {
    testInfo.setTimeout(testInfo.timeout + 120_000);
    // Close gateway windows before cancelling links or settling a failed fixture.
    for (const [name,p] of Object.entries(pages)) if (name.startsWith('gateway_')) await p.close().catch(() => {});
    if (failure && own[0]?.order_id) {
      try { report.before_cleanup = await financialSnapshot(); } catch (error) { report.diagnostic_error = safe(error); }
      for (const [name,p] of Object.entries(pages)) if (!name.startsWith('gateway_') && !new URL(p.url()).pathname.includes('/login')) await shot(p, 'failure_' + name).catch(() => {});
    }
    try {
      if (own[0]?.order_id) {
        const book = await ledger();
        for (const payment of book.payments.filter((p: any) => ['PENDING','UNKNOWN'].includes(p.status)))
          await api('POST', `/api/v1/payments/${payment.id}/cancel`, 200, 'cashier', { reason: 'QA owned cleanup ' + run });
      }
      if (own.length && !report.cleanup_pass) await cleanup();
      else if (!own.length) report.cleanup_pass = openedAttempts.length === 0;
      if (rewardId) { await api('PATCH', `/api/v1/rewards/${rewardId}`, 200, 'admin', { is_active: false }); report.reward_inactive = true; }
      if (customerId) { await api('PATCH', `/api/v1/customers/${customerId}`, 200, 'admin', { is_active: false }); report.customer_inactive = (await customer()).is_active === false; expect(report.customer_inactive).toBe(true); }
      if (earnedSnapshot) {
        expect((await points()).map((e: any) => e.id)).toEqual(earnedSnapshot);
        expect((await customer()).points_balance).toBe(baselinePoints.balance + report.expected_earned_points);
        report.cleanup_points_unchanged = true;
      }
      if (pages.cashier && own.length && report.cleanup_pass) {
        await pages.cashier.goto(base + '/tables', { waitUntil: 'domcontentloaded' });
        for (const code of ['Q3-1','Q3-2','Q3-3']) await expect(pages.cashier.getByRole('button', { name: `B\u00e0n ${code}, Tr\u1ed1ng`, exact: true })).toBeVisible();
        await shot(pages.cashier, '12_final_cleanup_three_tables_available');
      }
    } catch (error) { cleanupError = error; report.cleanup_error = safe(error); }
    try { report.build_after = (await version()).commit; } catch { report.build_after = null; }
    report.build_stable = report.build_before === expected && report.build_after === expected;
    report.cleanup_pass = report.cleanup_pass && !cleanupError; report.fixtures = own; report.ui_writes = uiWrites;
    report.result = !failure && !cleanupError && report.cleanup_pass && report.build_stable
      ? resumeFrom ? 'PASSED_AUTOMATED_AND_ASSISTED_CHECKS_WITH_PRIOR_012_013' : 'PASSED_AUTOMATED_AND_ASSISTED_CHECKS'
      : cleanupError || !report.build_stable || report.error?.includes('BLOCKED_SANDBOX:') || report.error?.includes('ASSISTED_SEQUENCE:') ? 'INCONCLUSIVE' : 'FAILED_AUTOMATED_CHECKS';
    const evidence = JSON.stringify(report, null, 2); writeFileSync(join(dir, run + '.json'), evidence);
    await testInfo.attach('UAT_012_016_evidence', { body: evidence, contentType: 'application/json' });
    console.log('[UAT-012-016] ' + evidence.replace(/\n\s*/g, ''));
    for (const context of contexts) await context.close().catch(() => {});
  }
  if (cleanupError) throw new Error(safe(cleanupError));
  if (failure) throw new Error(safe(failure));
  expect(report.result).toBe(resumeFrom ? 'PASSED_AUTOMATED_AND_ASSISTED_CHECKS_WITH_PRIOR_012_013' : 'PASSED_AUTOMATED_AND_ASSISTED_CHECKS');
});
