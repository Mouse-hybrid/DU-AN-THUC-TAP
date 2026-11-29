import { test, expect, type Page, type BrowserContext, type Locator } from '@playwright/test';
import { randomInt, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const { createUiVideo, redactUiPath } = require('../scripts/lib/uat_ui_video.cjs');
const { parseCsv } = require('../scripts/lib/uat_csv.cjs') as { parseCsv: (text: string) => string[][] };
const { classifyVnpayReturn } = require('../scripts/lib/uat_vnpay_return.cjs') as {
  classifyVnpayReturn: (expected: 'CANCEL' | 'SUCCESS', text: string) => { observed: string; outcome: string } };

test.use({ video: 'off', trace: 'off', screenshot: 'off' });
test('UAT-POS-001..016 | one continuous UI flow with private video', async ({ browser, request }, testInfo) => {
  test.setTimeout(20 * 60_000);
  const base = 'http://160.191.47.17';
  const pin = process.env.S2_STAGING_PIN;
  const expected = process.env.POS_EXPECTED_COMMIT;
  const run = `UAT_FULL_VIDEO_${new Date().toISOString().replace(/\D/g, '')}`;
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
  const report: any = { run_id: run, test_refs: Array.from({length:16}, (_,i) => 'UAT-POS-' + String(i+1).padStart(3,'0')),
    checked_at: new Date().toISOString(), result: 'INCONCLUSIVE', checks: {}, screenshots: [], csv_files: [],
    case_results: Object.fromEntries(Array.from({length:16},(_,i)=>String(i+1).padStart(3,'0')).map(n => ['UAT-POS-' + n, 'NOT_EXECUTED'])),
    secrets_recorded: false, token_recorded: false, phone_recorded: false, card_recorded: false,
    signed_url_recorded: false, cleanup_pass: false, fixture_setup_is_uat_execution: false,
    scope: 'One continuous main UI session/order through UAT-001..016; UI open/menu/KDS/transfer/merge/QR/billing/reward/payment/close/clean, API-owned customer/reward, assisted VNPay, masked continuous video',
    acceptance: 'QAQC functional/assisted evidence; no business sign-off',
    cleanup_scope: 'Only owned sessions/orders/links/customer/reward. Cleanup CASH, if needed after a failure, does not count as UAT payment or points evidence.' };
  let recorder: any, activeUi: Page | undefined;
  const focus = async (p: Page) => { if (new URL(p.url()).origin === 'https://sandbox.vnpayment.vn' || new URL(p.url()).pathname.startsWith('/api/')) return; activeUi = p; await recorder?.focus(p, (report.current_case || 'PREP') + ' | ' + (Object.entries(pages).find(([,page])=>page===p)?.[0] || 'UI') + ' | ' + report.current_stage); };
  const stage = (name: string) => { report.current_stage = name; recorder?.setLabel((report.current_case || 'PREP') + ' | ' + name); console.log('[UAT-FULL-VIDEO] stage=' + name); };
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
    // Native fetch keeps private public-QR URLs out of Playwright's API request step titles.
    if (path.startsWith('/api/v1/public/qr/')) {
      const response = await fetch(base + path, { method, signal: AbortSignal.timeout(15_000),
        headers: { ...(tokens[role] ? { Authorization: `Bearer ${tokens[role]}` } : {}),
          ...(method === 'GET' ? {} : { 'Idempotency-Key': randomUUID() }),
          ...(data === undefined ? {} : { 'Content-Type': 'application/json' }) },
        ...(data === undefined ? {} : { body: JSON.stringify(data) }) });
      expect(response.status, method + ' ' + redactUiPath(path)).toBe(status);
      return status === 204 ? null : await response.json();
    }
    const response = await request.fetch(base + path, { method, timeout: 15_000,
      headers: { ...(tokens[role] ? { Authorization: `Bearer ${tokens[role]}` } : {}),
        ...(method === 'GET' ? {} : { 'Idempotency-Key': randomUUID() }) },
      ...(data === undefined ? {} : { data }) });
    expect(response.status(), `${method} ${path.replace(/\/public\/qr\/[^/?]+/, '/public/qr/<TOKEN>').replace(/([?&]phone=)[^&]+/g, '$1<PHONE>')}`).toBe(status);
    return status === 204 ? null : await response.json();
  }
  const version = () => api('GET', '/version', 200);
  async function login(role: string, username: string) {
    if (pages[role] && !pages[role].isClosed()) { await focus(pages[role]); await pages[role].bringToFront(); return pages[role]; }
    const context = await browser.newContext({ baseURL: base, viewport: { width: 1366, height: 768 } });
    contexts.push(context);
    const p = await context.newPage(); pages[role] = p;
    p.setDefaultTimeout(15_000); p.setDefaultNavigationTimeout(30_000);
    await focus(p);
    await p.addInitScript(() => {
      const probe: any = { sockets: {}, targetItem: '', readyEvents: 0, oscillatorStarts: 0, audioContexts: [] };
      (window as any).__uat45 = probe;
      const Native = window.WebSocket;
      // Keep the real socket and native methods; record only connection counts and owned event counts.
      (window as any).WebSocket = class extends Native {
        constructor(url: string | URL, protocols?: string | string[]) {
          super(url, protocols);
          const channel = new URL(String(url), location.href).searchParams.get('channel') || 'other';
          let opened = false;
          this.addEventListener('open', () => { opened = true; probe.sockets[channel] = (probe.sockets[channel] || 0) + 1; });
          this.addEventListener('close', () => { if (opened) probe.sockets[channel] = Math.max(0, (probe.sockets[channel] || 0) - 1); });
          this.addEventListener('message', event => {
            try {
              const data = JSON.parse(String(event.data));
              if (channel === 'tables' && data.type === 'ORDER_UPDATED' && data.data?.reason === 'ITEM_READY' &&
                  data.data.item_id === probe.targetItem) probe.readyEvents++;
            } catch { /* Ignore non-JSON messages without retaining payloads or socket URLs. */ }
          });
        }
      };
      const Audio = window.AudioContext;
      if (Audio) {
        const realCreate = Audio.prototype.createOscillator;
        Audio.prototype.createOscillator = function () {
          const osc = realCreate.call(this);
          if (!probe.audioContexts.includes(this)) probe.audioContexts.push(this);
          const realStart = osc.start.bind(osc);
          osc.start = (when?: number) => { realStart(when); probe.oscillatorStarts++; };
          return osc;
        };
      }
    });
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
    await focus(p); await recorder?.flush();
    const filename = `${run}_${name}.png`; const path = join(dir, filename);
    await (region || p.locator('main')).screenshot({ path, mask: [p.getByTestId('qr-box'), p.getByTestId('qr-link'), p.locator('input[type=tel], input[type=password], input[inputmode=tel]'), p.getByTestId('customer-card'), p.getByTestId('pending-member'), p.getByTestId('vnpay-waiting').locator('svg, canvas, img, a'), p.locator('.nova-member-phone'), p.getByTestId('customer-found')] });
    await testInfo.attach(name, { path, contentType: 'image/png' });
    report.screenshots.push(join('evidence', 'UAT_UI', filename));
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
      if (activeUi) await focus(activeUi);
      const checkpoint: any = { id, started_at: new Date().toISOString() }; (report.timeline ||= []).push(checkpoint);
      try { await action(); report.case_results[id] = 'PASSED_AUTOMATED_CHECKS'; if (activeUi) await recorder?.flush(); checkpoint.finished_at = new Date().toISOString(); if (own[0]?.order_id) { const bill = await order(own[0].order_id); checkpoint.main_session_id = own[0].session_id; checkpoint.main_order_id = bill.id; checkpoint.item_ids = bill.items.map((i:any)=>i.id); } }
      catch (error) {
        const message = safe(error);
        report.case_results[id] = message.includes('ASSISTED_SEQUENCE:') ? 'INCONCLUSIVE_ASSISTED_SEQUENCE'
          : message.includes('BLOCKED_SANDBOX:') ? 'BLOCKED_SANDBOX' : 'FAILED_AUTOMATED_CHECKS';
        throw new Error(message);
      }
    });
  }
  async function uiWrite(p: Page, button: Locator, method: string, path: string, status: number, clickCount = 1) {
    await focus(p); await p.bringToFront(); await button.click({ trial: true, timeout: 30_000 });
    const [response] = await Promise.all([
      p.waitForResponse(r => r.request().method() === method && new URL(r.url()).pathname === path, { timeout: 30_000 }),
      button.click({ clickCount }),
    ]);
    expect(response.status(), method + ' ' + redactUiPath(path)).toBe(status);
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
    await focus(admin); await admin.bringToFront();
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
      ? '[UAT-FULL-VIDEO] VNPAY LAN 1 - CHI HUY THANH TOAN. KHONG NHAP THE, KHONG NHAP OTP. Bam Huy thanh toan, xac nhan huy, cho quay ve POS.'
      : '[UAT-FULL-VIDEO] VNPAY LAN 2 - THANH TOAN THANH CONG. Bay gio moi nhap the/OTP NCB SANDBOX. Test data: https://sandbox.vnpayment.vn/apis/vnpay-demo/ . Khong dung the that.');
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
  async function anonymousUi(name: string, url: string) {
    const context = await browser.newContext({ baseURL: base, viewport: { width: 1366, height: 768 } }); contexts.push(context);
    const p = await context.newPage(); pages[name] = p; p.setDefaultTimeout(20_000); p.setDefaultNavigationTimeout(30_000);
    p.on('request', r => { const path = new URL(r.url()).pathname;
      if (['POST','PATCH','DELETE'].includes(r.method()) && path.startsWith('/api/v1/')) uiWrites.push({ role: name,
        operation: r.method() + ' ' + path.replace(/\/public\/qr\/[^/]+/, '/public/qr/<TOKEN>') }); });
    await focus(p);
    // Private navigation arguments avoid placing the QR token in a page.goto step title.
    await Promise.all([
      p.waitForURL(value => value.origin === base && value.pathname.startsWith('/qr/'), { waitUntil: 'domcontentloaded' }),
      p.evaluate(value => { location.assign(value); }, url),
    ]);
    return p;
  }
  async function openUi(name: string, code: string, guests: number) {
    const p = await login('waiter', 'qa3_waiter'), t = tablesByCode[code];
    expect((await table(t.id)).status).toBe('AVAILABLE');
    await p.goto(base + '/tables', { waitUntil: 'domcontentloaded' });
    await p.getByRole('button', { name: `B\u00e0n ${code}, Tr\u1ed1ng`, exact: true }).click();
    await p.getByLabel('S\u1ed1 kh\u00e1ch', { exact: true }).fill(String(guests));
    if (guests > t.seats) { await expect(p.getByTestId('over-capacity-warning')).toBeVisible(); await shot(p, name + '_capacity_warning'); }
    openedAttempts.push(code);
    const response = await uiWrite(p, p.getByRole('button', { name: 'M\u1edf b\u00e0n', exact: true }), 'POST', `/api/v1/tables/${t.id}/open-session`, 201);
    const body = await response.json();
    const f: any = { name, original_table_id: t.id, original_table_code: code, current_code: code,
      session_id: body.id, guest_count: guests, item_ids: [], cleaned: false, note: `QA ${run} ${name}` };
    own.push(f); expect(body.guest_count).toBe(guests);
    await expect(p).toHaveURL(/\/tables$/); await shot(p, name + '_session_open'); return f;
  }
  async function addUi(f: any, item: any, quantity: number, selected: any[] = []) {
    const p = await login('waiter', 'qa3_waiter'), t = tablesByCode[f.current_code];
    await p.goto(base + `/tables/${t.id}`, { waitUntil: 'domcontentloaded' });
    await p.getByRole('link', { name: `G\u1ecdi m\u00f3n cho b\u00e0n ${t.code}`, exact: true }).click();
    const add = p.getByRole('button', { name: `Th\u00eam ${item.name} v\u00e0o \u0111\u01a1n`, exact: true });
    let response;
    if (item.has_modifiers) {
      await add.click(); const dialog = p.getByRole('dialog', { name: `T\u00f9y ch\u1ecdn cho ${item.name}`, exact: true });
      for (const option of selected) await dialog.getByLabel(option.name, { exact: true }).check();
      await shot(p, f.name + '_modifier_selection', dialog);
      const [r] = await Promise.all([p.waitForResponse(r => r.request().method() === 'POST' && /\/api\/v1\/orders\/[^/]+\/items$/.test(new URL(r.url()).pathname)),
        dialog.getByRole('button', { name: 'Th\u00eam v\u00e0o \u0111\u01a1n', exact: true }).click()]); response = r;
    } else {
      const [r] = await Promise.all([p.waitForResponse(r => r.request().method() === 'POST' && /\/api\/v1\/orders\/[^/]+\/items$/.test(new URL(r.url()).pathname)), add.click()]); response = r;
    }
    const body = await response.json(); if (response.status() === 201) { f.order_id = body.id; f.item_ids = body.items.map((i:any)=>i.id); }
    expect(response.status()).toBe(201); expect(body.table_session_id).toBe(f.session_id);
    const line = p.locator('.nova-order-line').filter({ has: p.getByRole('heading', { name: item.name, exact: true }) });
    await expect(line).toHaveCount(1);
    for (let n = 1; n < quantity; n++) await line.getByRole('button', { name: `T\u0103ng s\u1ed1 l\u01b0\u1ee3ng ${item.name}`, exact: true }).click();
    await line.getByLabel('Ghi ch\u00fa', { exact: true }).fill(f.note);
    const id = f.item_ids[0];
    await uiWrite(p, line.getByRole('button', { name: `C\u1eadp nh\u1eadt ${item.name}`, exact: true }), 'PATCH', `/api/v1/orders/${f.order_id}/items/${id}`, 200);
    const updated = (await order(f.order_id)).items.find((i:any)=>i.id===id);
    expect(updated.note).toBe(f.note); expect(updated.quantity).toBe(quantity);
    expect(updated.modifiers.map((m:any)=>m.option_name).sort()).toEqual(selected.map(o=>o.name).sort());
    f.menu_name = item.name; f.menu_id = item.id;
    await shot(p, f.name + '_note_quantity_price');
    const sendPath = `/api/v1/orders/${f.order_id}/send-to-kitchen`;
    await uiWrite(p, p.getByRole('button', { name: 'G\u1eedi c\u00e1c m\u00f3n m\u1edbi xu\u1ed1ng b\u1ebfp', exact: true }), 'POST', sendPath, 200, 2);
    const ticket = (await queue()).filter((q:any)=>q.order_item_id===id); expect(ticket).toHaveLength(1); f.ticket_id=ticket[0].id;
    expect(uiWrites.filter(w=>w.operation==='POST '+sendPath)).toHaveLength(1);
    await shot(p, f.name + '_sent_once'); return id;
  }
  const lineFor = (p: Page, note: string) => p.locator('.nova-order-line').filter({ has: p.getByText(`Ghi ch\u00fa: ${note}`, { exact: true }) });
  async function kitchenUi(orderId: string, itemId: string, item: any, code: string, onlyStart = false) {
    const p = await login('kitchen','qa3_kitchen'); await p.goto(base + '/kitchen', { waitUntil: 'domcontentloaded' });
    await p.getByLabel('Tr\u1ea1m b\u1ebfp', { exact: true }).selectOption(item.station_id);
    const ticket = p.locator('.nova-kds-ticket').filter({ has: p.locator(`a[href="/kitchen/orders/${orderId}/items/${itemId}"]`) });
    await expect(ticket).toHaveCount(1); await expect(ticket.locator('.nova-kds-table')).toContainText(code);
    await shot(p, 'kds_' + itemId.slice(0,8) + '_queued');
    await uiWrite(p, ticket.getByRole('button', { name: `B\u1eaft \u0111\u1ea7u n\u1ea5u ${item.name} b\u00e0n ${code}`, exact: true }), 'POST', `/api/v1/orders/${orderId}/items/${itemId}/start-cooking`, 200);
    await p.getByRole('tab', { name: '\u0110ang ch\u1ebf bi\u1ebfn', exact: true }).click();
    await expect(ticket).toHaveCount(1); await shot(p, 'kds_' + itemId.slice(0,8) + '_preparing');
    if (!onlyStart) await uiWrite(p, ticket.getByRole('button', { name: `M\u00f3n xong ${item.name} b\u00e0n ${code}`, exact: true }), 'POST', `/api/v1/orders/${orderId}/items/${itemId}/mark-ready`, 200);
    return { page: p, ticket };
  }
  async function pickupUi(orderId: string, itemId: string, item: any, code: string, note: string) {
    const p = await login('waiter','qa3_waiter'); await p.goto(base + `/tables/${tablesByCode[code].id}`, { waitUntil: 'domcontentloaded' });
    const line = lineFor(p,note); await expect(line).toHaveCount(1);
    await expect(line.locator('.nova-status-badge')).toHaveText('S\u1eb5n s\u00e0ng');
    await uiWrite(p,line.getByRole('button',{name:`L\u1ea5y m\u00f3n ${item.name}`,exact:true}),'POST',`/api/v1/orders/${orderId}/items/${itemId}/pickup`,200);
    await expect(line.locator('.nova-status-badge')).toHaveText('\u0110\u00e3 l\u1ea5y m\u00f3n'); await shot(p,'pickup_'+itemId.slice(0,8));
    await uiWrite(p,line.getByRole('button',{name:`\u0110\u00e3 mang ra ${item.name}`,exact:true}),'POST',`/api/v1/orders/${orderId}/items/${itemId}/served`,200);
    await expect(line.locator('.nova-status-badge')).toHaveText('\u0110\u00e3 ph\u1ee5c v\u1ee5'); await shot(p,'served_'+itemId.slice(0,8));
  }
  async function moveUi(mode: 'transfer'|'merge', from: string, to: string, submit: boolean, escape = false) {
    const p=await login('waiter','qa3_waiter');
    await p.goto(base+`/tables/${tablesByCode[from].id}`,{waitUntil:'domcontentloaded'});
    const title=mode==='transfer'?`Chuy\u1ec3n b\u00e0n ${from} sang b\u00e0n kh\u00e1c`:`G\u1ed9p b\u00e0n v\u00e0o b\u00e0n ${from}`;
    await p.getByRole('button',{name:mode==='transfer'?`Chuy\u1ec3n b\u00e0n ${from}`:`G\u1ed9p b\u00e0n v\u00e0o b\u00e0n ${from}`,exact:true}).click();
    const dialog=p.getByRole('dialog',{name:title,exact:true});
    const confirm=dialog.getByRole('button',{name:mode==='transfer'?'Chuy\u1ec3n b\u00e0n':'G\u1ed9p b\u00e0n',exact:true});
    await expect(confirm).toBeDisabled();
    await dialog.getByRole(mode==='transfer'?'radio':'checkbox',{name:new RegExp(`^B\u00e0n ${to}\\b`)}).check();
    await expect(confirm).toBeEnabled(); await shot(p,mode+(submit?'_confirm':escape?'_escape':'_cancel'),dialog);
    if(submit) return (await uiWrite(p,confirm,'POST',`/api/v1/tables/${tablesByCode[from].id}/${mode}`,200)).json();
    if(escape) await p.keyboard.press('Escape'); else await dialog.getByRole('button',{name:'H\u1ee7y thao t\u00e1c',exact:true}).click();
    await expect(dialog).toHaveCount(0);
  }
  async function copyQr(p: Page, dialog: Locator, expectedLink: string) {
    const button=dialog.getByRole('button',{name:'Sao ch\u00e9p \u0111\u01b0\u1eddng d\u1eabn QR',exact:true}); await button.click(); await expect(button).toHaveText('\u0110\u00e3 ch\u00e9p');
    await p.evaluate(()=>{const area=document.createElement('textarea');area.id='uat-clipboard-check';area.style.opacity='0';document.body.appendChild(area);area.focus();});
    try {const pasted=p.locator('#uat-clipboard-check'); await pasted.press('Control+V');expect((await pasted.inputValue())===expectedLink).toBe(true);}
    finally {await p.locator('#uat-clipboard-check').evaluate(e=>e.remove());}
  }
  async function uiCleanTables() {
    const p=await login('waiter','qa3_waiter'); await p.goto(base+'/tables',{waitUntil:'domcontentloaded'});
    for(const code of ['Q3-2','Q3-3']) {
      const t=await table(tablesByCode[code].id); expect(t.current_session).toBeFalsy(); expect(t.merged_into_table_id).toBeFalsy();
      expect(t.status).toBe('CLEANING'); await shot(p,code+'_before_clean');
      await uiWrite(p,p.getByRole('button',{name:`D\u1ecdn xong b\u00e0n ${code}`,exact:true}),'POST',`/api/v1/tables/${t.id}/mark-clean`,200);
      await expect(p.getByRole('button',{name:`B\u00e0n ${code}, Tr\u1ed1ng`,exact:true})).toBeVisible();
    }
    await shot(p,'all_tables_clean_UI'); report.checks.tables_cleaned_via_UI=true;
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
    report.physical_scan_scope = 'This video replays browser ordering; physical camera/phone acceptance is supplied by same-build prior assisted evidence, not re-executed.';
    recorder = await createUiVideo(browser, { base, directory: dir, run });
    report.video_method = 'Continuous masked live UI stream, target 4 source frames/sec, no audio; gateway forms excluded';
    const waiter = await login('waiter','qa3_waiter');
    let main: any, secondary: any, currentQr: any, customerPage: Page, qrItem: any;
    await step('001',async()=>{
      stage('TABLE_MAP_FILTERS_AND_COUNTERS');
      await expect(waiter.getByRole('heading',{name:'S\u01a1 \u0111\u1ed3 b\u00e0n',exact:true})).toBeVisible();
      const cards=waiter.locator('button.nova-table-card-select');
      const codes=async()=>(await cards.locator('.nova-table-code').allTextContents()).map(x=>x.trim()).sort();
      await expect.poll(codes).toEqual(rows.map((t:any)=>t.code).sort());
      for(const [tone,statuses] of [['available',['AVAILABLE']],['occupied',['OCCUPIED','DELAYED']],['billing',['BILLING']],['cleaning',['CLEANING']]] as const)
        await expect(waiter.locator(`.nova-table-stat--${tone} > strong`)).toHaveText(String(rows.filter((t:any)=>(statuses as readonly string[]).includes(t.status)).length));
      const area=waiter.getByLabel('Khu v\u1ef1c',{exact:true});
      for(const label of ['T\u1ea7ng 1','S\u00e2n v\u01b0\u1eddn']) {await area.selectOption({label}); await expect.poll(codes).toEqual(rows.filter((t:any)=>t.area_name===label).map((t:any)=>t.code).sort());}
      await area.selectOption('ALL'); const status=waiter.getByLabel('Tr\u1ea1ng th\u00e1i',{exact:true});
      for(const value of ['AVAILABLE','OCCUPIED','BILLING','CLEANING']) {await status.selectOption(value);await expect.poll(codes).toEqual(rows.filter((t:any)=>t.status===value).map((t:any)=>t.code).sort());}
      await status.selectOption('ALL'); await shot(waiter,'001_table_filters_counters');
      report.checks.table_filters_counters=true;
    });
    await step('002',async()=>{
      stage('CAPACITY_WARNING_BACK_AND_OWNED_MAIN_OPEN');
      await waiter.getByRole('button',{name:'B\u00e0n Q3-1, Tr\u1ed1ng',exact:true}).click();
      await waiter.getByLabel('S\u1ed1 kh\u00e1ch',{exact:true}).fill('5'); await expect(waiter.getByTestId('over-capacity-warning')).toBeVisible();
      await shot(waiter,'002_warning_back'); const writes=uiWrites.length;
      await waiter.getByRole('link',{name:'Quay l\u1ea1i s\u01a1 \u0111\u1ed3 b\u00e0n',exact:true}).click();
      expect((await table(source.id)).current_session).toBeFalsy(); expect(uiWrites.length).toBe(writes);
      const warn=await openUi('F_WARN',source.code,5);
      stage('AUXILIARY_F_WARN_API_CLEANUP_BEFORE_MAIN'); await cleanup();
      report.auxiliary_warning_fixture={...warn,cleanup_method:'API-owned fixture cleanup, excluded from main payment/points evidence'};
      own.splice(0,own.length); openedAttempts.splice(0,openedAttempts.length); report.cleanup_pass=false;
      await waiter.goto(base+'/tables',{waitUntil:'domcontentloaded'}); await shot(waiter,'002_warning_fixture_cleaned');
      main=await openUi('F_MAIN',source.code,3);
      expect((await table(source.id)).orders).toHaveLength(0); report.checks.warning_back_open5_cleanup_main3=true;
    });
    let mainItemId: string, mainTicket: any;
    await step('003',async()=>{
      stage('POS_MODIFIER_NOTE_QUANTITY_AND_SEND');
      mainItemId=await addUi(main,coffee,2,options);
      const bill=await order(main.order_id); expect(bill.items).toHaveLength(1);expect(Number(bill.subtotal)).toBe(unit*2);
      expect(bill.items[0].status).toBe('SENT');
      expect((await orderAudit()).filter((a:any)=>a.action==='ORDER_SENT_TO_KITCHEN')).toHaveLength(1);
      await waiter.goto(base+'/tables',{waitUntil:'domcontentloaded'}); report.checks.pos_modifier_note_price_once=true;
    });
    await step('004',async()=>{
      stage('KDS_OWNED_TICKET_AND_START');
      const item=(await order(main.order_id)).items[0]; expect(item.id).toBe(mainItemId);
      const tickets=(await queue()).filter((q:any)=>q.order_item_id===mainItemId); expect(tickets).toHaveLength(1);mainTicket=tickets[0];
      expect(mainTicket.station_id).toBe(coffee.station_id); expect(mainTicket.note).toBe(main.note);
      const result=await kitchenUi(main.order_id,mainItemId,coffee,source.code,true);
      for(const o of options) await expect(result.ticket.locator('.nova-kds-modifiers')).toContainText(o.name);
      expect((await order(main.order_id)).items[0].status).toBe('PREPARING');report.checks.kds_routing_modifier_note=true;
    });
    await step('005',async()=>{
      stage('READY_NOTICE_PICKUP_SERVED');
      await focus(waiter); await waiter.bringToFront();
      await expect.poll(()=>waiter.evaluate(()=>(window as any).__uat45?.sockets.tables||0)).toBeGreaterThan(0);
      await waiter.evaluate(id=>{(window as any).__uat45.targetItem=id;},mainItemId);
      const audioBefore=await waiter.evaluate(()=>(window as any).__uat45.oscillatorStarts);
      const kitchen=pages.kitchen, ticket=kitchen.locator('.nova-kds-ticket').filter({has:kitchen.locator(`a[href="/kitchen/orders/${main.order_id}/items/${mainItemId}"]`)});
      await uiWrite(kitchen,ticket.getByRole('button',{name:`M\u00f3n xong ${coffee.name} b\u00e0n ${source.code}`,exact:true}),'POST',`/api/v1/orders/${main.order_id}/items/${mainItemId}/mark-ready`,200);
      await focus(waiter);await waiter.bringToFront();
      const notice=waiter.getByTestId('ready-notices').locator('.nova-ready-toast').filter({hasText:coffee.name}).filter({hasText:`B\u00e0n ${source.code}`});
      await expect(notice).toHaveCount(1); await shot(waiter,'005_live_ready_notice',notice);
      await expect(waiter.getByRole('button',{name:new RegExp(`^B\u00e0n ${source.code},`)}).getByTestId('ready-badge')).toContainText('2 m\u00f3n s\u1eb5n s\u00e0ng');
      const audio=await waiter.evaluate(()=>({starts:(window as any).__uat45.oscillatorStarts,events:(window as any).__uat45.readyEvents}));
      expect(audio.events).toBeGreaterThan(0);expect(audio.starts).toBeGreaterThanOrEqual(audioBefore+2);
      report.audio_observation={...audio,physical_audibility_verified:false,video_has_audio:false};
      await pickupUi(main.order_id,mainItemId,coffee,source.code,main.note);report.checks.ready_notification_and_UI_service=true;
    });
    await step('006',async()=>{
      stage('UI_TRANSFER_CANCEL_ESCAPE_AND_CONFIRM');
      const before=await order(main.order_id), count=uiWrites.length;
      await moveUi('transfer',source.code,target.code,false); await moveUi('transfer',source.code,target.code,false,true);
      expect(uiWrites.length).toBe(count);expect(await order(main.order_id)).toEqual(before);
      const moved=await moveUi('transfer',source.code,target.code,true);expect(moved.table_session_id).toBe(main.session_id);
      main.current_code=target.code;main.release_table_id=target.id;
      expect((await table(source.id)).status).toBe('AVAILABLE');expect((await table(target.id)).current_session.id).toBe(main.session_id);
      const after=await order(main.order_id);expect(after.items.map((i:any)=>i.id)).toEqual(before.items.map((i:any)=>i.id));expect(after.subtotal).toBe(before.subtotal);
      const done=await api('GET','/api/v1/kitchen/queue?status=DONE',200,'kitchen');
      const retained=done.find((q:any)=>q.order_item_id===mainItemId);expect(retained.id).toBe(mainTicket.id);expect(retained.table_code).toBe(target.code);
      await shot(waiter,'006_transferred_same_bill');report.checks.transfer_cancel_escape_identity_money=true;
    });
    await step('007',async()=>{
      stage('UI_SIDE_ORDER_AND_MERGE');
      secondary=await openUi('F_SIDE',side.code,1);await addUi(secondary,sideMenu,1);
      const sideId=secondary.item_ids[0], beforeMain=await order(main.order_id),beforeSide=await order(secondary.order_id), count=uiWrites.length;
      await moveUi('merge',target.code,side.code,false);await moveUi('merge',target.code,side.code,false,true);
      expect(uiWrites.length).toBe(count);expect(await order(main.order_id)).toEqual(beforeMain);expect(await order(secondary.order_id)).toEqual(beforeSide);
      const merged=await moveUi('merge',target.code,side.code,true);expect(merged.order_id).toBe(main.order_id);secondary.release_table_id=side.id;
      const bill=await order(main.order_id);expect(bill.items.map((i:any)=>i.id).sort()).toEqual([mainItemId,sideId].sort());
      expect(Number(bill.subtotal)).toBe(Number(beforeMain.subtotal)+Number(beforeSide.subtotal));
      expect((await table(target.id)).current_session.guest_count).toBe(4);expect((await table(side.id)).status).toBe('MERGED');
      expect((await order(secondary.order_id)).status).toBe('CLOSED');
      await kitchenUi(main.order_id,sideId,sideMenu,target.code);await pickupUi(main.order_id,sideId,sideMenu,target.code,secondary.note);
      report.checks.merge_cancel_escape_bill_guests_tickets=true;
    });
    await step('008',async()=>{
      stage('UI_QR_ISSUE_COPY_REVOKE_REISSUE');
      await focus(waiter);await waiter.goto(base+`/tables/${target.id}`,{waitUntil:'domcontentloaded'});
      await waiter.getByRole('button',{name:`M\u00e3 QR g\u1ecdi m\u00f3n b\u00e0n ${target.code}`,exact:true}).click();
      const dialog=waiter.getByRole('dialog',{name:`M\u00e3 QR g\u1ecdi m\u00f3n \u00b7 B\u00e0n ${target.code}`,exact:true});
      const issue=async()=>{
        const response=await uiWrite(waiter,dialog.getByRole('button',{name:'C\u1ea5p m\u00e3 QR',exact:true}),'POST',`/api/v1/tables/${target.id}/qr-session`,201);
        const qr=await response.json();privateQr.push(qr);expect(qr.table_session_id).toBe(main.session_id);await copyQr(waiter,dialog,base+qr.path);return qr;
      };
      const before=await order(main.order_id),first=await issue();await shot(waiter,'008_QR_A_copied',dialog);
      const a=await anonymousUi('customer_A',base+first.path);await expect(a.getByTestId('qr-table')).toContainText(target.code);
      await uiWrite(waiter,dialog.getByRole('button',{name:'Thu h\u1ed3i m\u00e3 QR',exact:true}),'DELETE',`/api/v1/tables/${target.id}/qr-session`,204);
      for(const suffix of ['', '/menu','/order']) await api('GET',`/api/v1/public/qr/${first.token}${suffix}`,401,'');
      await focus(a);await a.reload({waitUntil:'domcontentloaded'});await expect(a.getByText('M\u00e3 QR kh\u00f4ng c\u00f2n hi\u1ec7u l\u1ef1c',{exact:false})).toBeVisible();await shot(a,'008_revoked_denied');
      currentQr=await issue();expect(currentQr.token!==first.token).toBe(true);await shot(waiter,'008_QR_B_copied',dialog);
      await dialog.getByRole('button',{name:'\u0110\u00f3ng m\u00e3 QR',exact:true}).click();
      customerPage=await anonymousUi('customer',base+currentQr.path);await expect(customerPage.getByTestId('qr-table')).toContainText(target.code);
      expect((await api('GET',`/api/v1/public/qr/${currentQr.token}`,200,'')).send_mode).toBe('DIRECT');
      expect(await order(main.order_id)).toEqual(before);report.checks.qr_lifecycle_copied_scoped_no_order_write=true;
    });
    await step('009',async()=>{
      stage('ANONYMOUS_CUSTOMER_UI_SUBMIT');await focus(customerPage);
      await customerPage.getByRole('button',{name:`Th\u00eam ${qrMenu.name}`,exact:true}).click();
      await customerPage.getByRole('button',{name:`T\u0103ng ${qrMenu.name}`,exact:true}).click();
      main.phone_note='QA QR '+run;
      await customerPage.getByRole('textbox',{name:`Ghi ch\u00fa cho ${qrMenu.name}`,exact:true}).fill(main.phone_note);
      await customerPage.getByRole('button',{name:'G\u1eedi m\u00f3n v\u00e0o b\u1ebfp',exact:true}).click();
      await uiWrite(customerPage,customerPage.getByRole('button',{name:`\u0110\u00fang, b\u00e0n ${target.code}`,exact:true}),'POST',`/api/v1/public/qr/${currentQr.token}/orders`,201);
      const bill=await order(main.order_id),qrRows=bill.items.filter((i:any)=>i.source==='QR');
      for(const item of qrRows) if(!main.item_ids.includes(item.id)) main.item_ids.push(item.id);
      expect(qrRows).toHaveLength(1);qrItem=qrRows[0];expect(qrItem.quantity).toBe(2);expect(qrItem.note).toBe(main.phone_note);expect(qrItem.menu_item_id).toBe(qrMenu.id);
      await expect(customerPage.getByTestId('qr-placed')).toContainText(main.phone_note);await shot(customerPage,'009_customer_receipt');
      report.physical_scan_evidence={run_id:'UAT_008_011_20261129050057384',build:expected,physical_scan_confirmed:true,rerun:false};
      report.checks.anonymous_QR_submit_same_bill=true;
    });
    await step('010',async()=>{
      stage('QR_SERVICE_MEMBER_AND_BILL_REQUEST');
      await kitchenUi(main.order_id,qrItem.id,qrMenu,target.code);await pickupUi(main.order_id,qrItem.id,qrMenu,target.code,main.phone_note);
      customerPhone=`09${String(randomInt(0,100_000_000)).padStart(8,'0')}`;
      const created=await api('POST','/api/v1/customers',201,'cashier',{phone:customerPhone,full_name:'QA '+run,consent:true});customerId=created.id;report.customer_id=customerId;
      baselinePoints={balance:(await customer()).points_balance,entries:(await points()).length};expect(baselinePoints).toEqual({balance:0,entries:0});report.points_before_payment=baselinePoints;
      await focus(customerPage);await customerPage.reload({waitUntil:'domcontentloaded'});
      await privateInput(customerPage.getByRole('textbox',{name:'S\u1ed1 \u0111i\u1ec7n tho\u1ea1i',exact:true}),customerPhone);
      const response=await uiWrite(customerPage,customerPage.getByRole('button',{name:'G\u1eedi s\u1ed1 \u0111i\u1ec7n tho\u1ea1i t\u00edch \u0111i\u1ec3m',exact:true}),'POST',`/api/v1/public/qr/${currentQr.token}/member`,200);
      expect(JSON.stringify(await response.json()).includes(customerPhone)).toBe(false);
      await expect(customerPage.getByTestId('qr-member').getByRole('status')).toContainText('\u0110\u00e3 nh\u1eadn s\u1ed1');await shot(customerPage,'010_member_confirmed');
      const cashCustomer=await api('GET',`/api/v1/customers/${customerId}`,200,'cashier');expect(cashCustomer.phone!==customerPhone && cashCustomer.phone.includes('*')).toBe(true);
      for(const role of ['waiter','kitchen']) await api('GET',`/api/v1/customers/${customerId}`,403,role);
      expect((await order(main.order_id)).items.every((i:any)=>i.status==='SERVED')).toBe(true);
      await uiWrite(customerPage,customerPage.getByRole('button',{name:'Y\u00eau c\u1ea7u thanh to\u00e1n',exact:true}),'POST',`/api/v1/public/qr/${currentQr.token}/request-bill`,200);
      await expect(customerPage.getByRole('button',{name:`Th\u00eam ${qrMenu.name}`,exact:true})).toBeDisabled();await shot(customerPage,'010_requested_bill_locked');
      const locked=await order(main.order_id);expect(locked.status).toBe('BILLING');
      await api('POST',`/api/v1/public/qr/${currentQr.token}/orders`,409,'',{items:[{menu_item_id:qrMenu.id,quantity:1,note:'QA denial '+run}]});
      expect(await order(main.order_id)).toEqual(locked);expect((await ledger()).payments).toHaveLength(0);await noEarn('BEFORE_PAYMENT');
      report.checks.qr_member_roles_bill_lock_without_payment=true;
    });
    const cashier=await login('cashier','qa3_cashier');
    await cashier.goto(base+`/tables/${target.id}/summary`,{waitUntil:'domcontentloaded'});
    await step('011',async()=>{
      stage('CASHIER_SHARED_POS_QR_BILL');const bill=await order(main.order_id);
      expect(bill.items).toHaveLength(3);expect(Number(bill.subtotal)).toBe(subtotal);expect(Number(bill.service_charge)).toBe(0);expect(Number(bill.tax_total)).toBe(0);
      expect(bill.table_session_id).toBe(main.session_id);expect(bill.customer_id).toBe(customerId);
      await expect(cashier.locator('.nova-order-line')).toHaveCount(3);
      for(const item of bill.items) {const line=lineFor(cashier,item.note);await expect(line).toHaveCount(1);await expect(line).toContainText(item.menu_item_name);await expect(line).toContainText('S\u1ed1 l\u01b0\u1ee3ng: '+item.quantity);await expect(line.locator('.nova-order-line-total')).toHaveText(formatted(item.line_total));}
      await assertUiMoney(cashier,subtotal,subtotal,0);await shot(cashier,'011_one_shared_bill');report.checks.one_session_shared_bill_exact_total=true;
    });
    await memberUi(0,'011_member_points_baseline');
    rewardName='QA UAT 10 percent '+run;const reward=await api('POST','/api/v1/rewards',201,'admin',{name:rewardName,reward_type:'PERCENT',value:'10.00',min_order_amount:'0'});rewardId=reward.id;report.reward_id=rewardId;
    // Refresh this still-BILLING page to load the newly created owned reward.
    await focus(cashier);await cashier.reload({waitUntil:'domcontentloaded'});
    const discounted=subtotal*0.9,cashAmount=Math.floor(discounted/2),remainder=discounted-cashAmount;
    expect(Number.isInteger(discounted)&&Number.isInteger(remainder)).toBe(true);
    report.expected_money={before:subtotal,discounted,cash:cashAmount,vnpay:remainder};
    await step('012', async () => {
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
    await step('013', async () => {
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
    let successfulReturn: Page;
    await step('014', async () => {
      const cancelled = await openSandbox(cashier, cashier.context());
      await sandbox(cancelled, 'CANCEL');
      const failed = await ledger(), old = failed.payments.find((p: any) => p.id === failedId);
      expect(['FAILED','CANCELLED'].includes(old.status)).toBe(true);
      expect(Number(failed.summary.paid)).toBe(cashAmount); expect(Number(failed.summary.remaining)).toBe(remainder);
      expect((await order(main.order_id)).status).toBe('BILLING'); await noEarn('SIGNED_FAILED_RETURN');
      await cancelled.close();
      stage('UI_VNPAY_RETRY'); await focus(cashier); await cashier.bringToFront();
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
      await focus(cashier); await cashier.bringToFront();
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
      await focus(cashier); await cashier.bringToFront();
      await cashier.getByRole('button', { name: 'L\u00e0m m\u1edbi t\u00f3m t\u1eaft \u0111\u01a1n', exact: true }).click();
      expect(await financialSnapshot()).toEqual(before);
      await memberUi(baselinePoints.balance + expectedEarn, '10b_member_points_after_return_replay');
      const paidAudit = (await orderAudit()).filter((a: any) => a.action === 'ORDER_PAID'); expect(paidAudit).toHaveLength(1);
      report.expected_earned_points = expectedEarn; report.earned_entry_id = earned[0].id; earnedSnapshot = (await points()).map((e: any) => e.id);
      report.checks.one_earn_correct_delta_rule_and_no_replay_duplicate = true;
    });
    await step('016', async () => {
      stage('CLOSE_AND_CLEANUP_OWNED_FIXTURE');
      await focus(cashier); await cashier.bringToFront();
      await cashier.getByRole('button', { name: '\u0110\u00f3ng \u0111\u01a1n \u0111\u00e3 thanh to\u00e1n', exact: true }).click();
      await uiWrite(cashier, cashier.getByRole('dialog', { name: '\u0110\u00f3ng \u0111\u01a1n?', exact: true }).getByRole('button', { name: '\u0110\u00f3ng \u0111\u01a1n', exact: true }),
        'POST', `/api/v1/orders/${main.order_id}/close`, 200);
      await uiCleanTables();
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
    if (recorder) {
      try {
        if (activeUi) await recorder.flush();
        const name = run + '_FULL_UI.webm';
        report.video = { file: join('evidence','UAT_UI',name), ...await recorder.close(join(dir,name)) };
        expect(report.video.frames, 'Continuous video must contain UI frames').toBeGreaterThan(16);
        await testInfo.attach('continuous_masked_UI_video', { path: join(dir,name), contentType: 'video/webm' });
      } catch (error) { failure ||= error; report.video_error = safe(error); }
    }
    report.result = !failure && !cleanupError && report.cleanup_pass && report.build_stable
      ? 'PASSED_AUTOMATED_AND_ASSISTED_CHECKS'
      : cleanupError || !report.build_stable || report.error?.includes('BLOCKED_SANDBOX:') || report.error?.includes('ASSISTED_SEQUENCE:') ? 'INCONCLUSIVE' : 'FAILED_AUTOMATED_CHECKS';
    report.one_continuous_main_session = (report.timeline || []).filter((x:any)=>x.main_order_id).every((x:any)=>x.main_order_id === own[0]?.order_id && x.main_session_id === own[0]?.session_id);
    if (!report.one_continuous_main_session) { report.result = 'FAILED_AUTOMATED_CHECKS'; failure ||= new Error('Main session/order changed across the recorded flow'); }
    const evidence = JSON.stringify(report, null, 2); writeFileSync(join(dir, run + '.json'), evidence);
    await testInfo.attach('UAT_FULL_VIDEO_evidence', { body: evidence, contentType: 'application/json' });
    console.log('[UAT-FULL-VIDEO] ' + evidence.replace(/\n\s*/g, ''));
    for (const context of contexts) await context.close().catch(() => {});
  }
  if (cleanupError) throw new Error(safe(cleanupError));
  if (failure) throw new Error(safe(failure));
  expect(report.result).toBe('PASSED_AUTOMATED_AND_ASSISTED_CHECKS');
});
