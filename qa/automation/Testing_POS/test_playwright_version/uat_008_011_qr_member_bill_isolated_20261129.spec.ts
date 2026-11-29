import { test, expect, type Page, type BrowserContext, type Locator, type Request, type Response } from '@playwright/test';
import { randomInt, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const { inspectPhoneOrder } = require('../scripts/lib/uat_phone_progress.cjs') as {
  inspectPhoneOrder: (order: any, expected: { menuId: string; note: string }) => {
    state: 'WAITING' | 'READY' | 'OUT_OF_ORDER' | 'WRONG_ITEM'; order_status: string; qr_line_count: number;
  };
};

test.use({ video: 'off', trace: 'off', screenshot: 'off' });
test('UAT-POS-008..011 | QR lifecycle, customer order, member and shared bill', async ({ browser, request }, testInfo) => {
  test.setTimeout(420_000);
  const base = 'http://160.191.47.17';
  const pin = process.env.S2_STAGING_PIN;
  const expected = process.env.POS_EXPECTED_COMMIT;
  const phoneMode = process.env.UAT_QR_MODE === 'PHONE';
  const resumeFromPhone = process.env.UAT_RESUME_FROM === '009';
  const resumeFromMember = process.env.UAT_RESUME_FROM === '010';
  const successResult = resumeFromMember ? 'PASSED_AUTOMATED_CHECKS_WITH_PRIOR_008_009' :
    phoneMode ? 'PASSED_ASSISTED_AND_AUTOMATED_CHECKS' : 'PASSED_AUTOMATED_CHECKS_PHYSICAL_SCAN_PENDING';
  const run = `UAT_008_011_${new Date().toISOString().replace(/\D/g, '')}`;
  const dir = join(process.cwd(), 'evidence', 'UAT_UI'); mkdirSync(dir, { recursive: true });
  const tokens: Record<string, string> = {};
  const own: any[] = [], contexts: BrowserContext[] = [];
  const pages: Record<string, Page> = {};
  const uiWrites: { role: string; operation: string }[] = [];
  const openedAttempts: string[] = [];
  const privateQr: any[] = [];
  let customerId = '', customerPhone = '';
  let tablesByCode: Record<string, any> = {}, menu: any[] = [], failure: unknown, cleanupError: unknown;
  const report: any = { run_id: run, test_refs: ['UAT-POS-008','UAT-POS-009','UAT-POS-010','UAT-POS-011'],
    checked_at: new Date().toISOString(), result: 'INCONCLUSIVE', checks: {}, screenshots: [],
    case_results: { 'UAT-POS-008': 'NOT_EXECUTED', 'UAT-POS-009': 'NOT_EXECUTED', 'UAT-POS-010': 'NOT_EXECUTED', 'UAT-POS-011': 'NOT_EXECUTED' },
    secrets_recorded: false, token_recorded: false, phone_recorded: false, cleanup_pass: false,
    qr_input_mode: phoneMode ? 'ASSISTED_PHONE' : 'ANONYMOUS_BROWSER',
    physical_scan_confirmed: false,
    scope: 'API-owned transferred/merged session; UI QR issue/copy/revoke/reissue, one customer item, QR member/bill and Cashier shared bill; owned cleanup',
    acceptance: 'Automated functional checks; UAT-009 camera scan and phone receipt require QAQC confirmation; no business sign-off',
    fixture_setup_is_uat_execution: false,
    cleanup_scope: 'Only owned fixtures. QA CASH closes bills and may earn fixture points; this cleanup is not evidence for UAT-013/014/015.' };
  const stage = (name: string) => { report.current_stage = name; console.log('[UAT-008-011] stage=' + name); };
  const safe = (error: unknown) => {
    let text = String(error instanceof Error ? error.message : error);
    for (const secret of [pin, customerPhone, ...Object.values(tokens), ...privateQr.map(q => q.token)])
      if (secret) text = text.replaceAll(secret, '<REDACTED>');
    return text.replace(/\/qr\/[^\s/'"?<>]+/g, '/qr/<TOKEN>').replace(/([?&]phone=)[^\s&'"<>]+/g, '$1<PHONE>');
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
    expect((await auth.json()).staff.role).toBe(role === 'kitchen' ? 'KITCHEN' : role === 'cashier' ? 'CASHIER' : 'WAITER');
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
    await (region || p.locator('main')).screenshot({ path, mask: [p.getByTestId('qr-box'), p.getByTestId('qr-link'), p.locator('input[type=tel], input[type=password]'), p.getByTestId('customer-card'), p.getByTestId('pending-member')] });
    await testInfo.attach(name, { path, contentType: 'image/png' });
    report.screenshots.push(join('evidence', 'UAT_UI', filename));
  }
  async function fixture(name: string, code: string, guests: number, item: any, optionIds: string[] = []) {
    const t = tablesByCode[code];
    const before = await table(t.id); expect(before.status).toBe('AVAILABLE'); expect(before.current_session).toBeFalsy();
    openedAttempts.push(code);
    const opened = await api('POST', `/api/v1/tables/${t.id}/open-session`, 201, 'waiter', { guest_count: guests });
    const f: any = { name, original_table_id: t.id, original_table_code: code, session_id: opened.id,
      guest_count: guests, item_ids: [], cleaned: false, note: `QA UAT ${run} ${name}` };
    own.push(f);
    const created = await api('POST', '/api/v1/orders', 201, 'waiter', { table_session_id: opened.id }); f.order_id = created.id;
    const added = await api('POST', `/api/v1/orders/${created.id}/items`, 201, 'waiter',
      { items: [{ menu_item_id: item.id, quantity: 1, note: f.note, modifier_option_ids: optionIds }] });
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
  async function guarded(id: string, action: () => Promise<void>) {
    await test.step(id, async () => {
      try { await action(); }
      catch (error) {
        const message = safe(error);
        report.case_results[id] = message.includes('ASSISTED_SEQUENCE:') ? 'INCONCLUSIVE_ASSISTED_SEQUENCE' : 'FAILED_AUTOMATED_CHECKS';
        if (message.includes('ASSISTED_SEQUENCE:')) report.failure_category = 'ASSISTED_SEQUENCE';
        throw new Error(message);
      }
    });
  }
  async function anonymous(name: string, url: string) {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } }); contexts.push(context);
    const p = await context.newPage(); pages[name] = p; p.setDefaultTimeout(15_000); p.setDefaultNavigationTimeout(30_000);
    p.on('request', r => {
      const path = new URL(r.url()).pathname;
      if (['POST','PATCH','PUT','DELETE'].includes(r.method()) && path.startsWith('/api/v1/'))
        uiWrites.push({ role: name, operation: r.method() + ' ' + path.replace(/\/public\/qr\/[^/]+/, '/public/qr/<TOKEN>') });
    });
    await p.goto(url, { waitUntil: 'domcontentloaded' }); return p;
  }
  async function copyLink(p: Page, dialog: Locator, link: string) {
    await dialog.getByRole('button', { name: 'Sao ch\u00e9p \u0111\u01b0\u1eddng d\u1eabn QR', exact: true }).click();
    await expect(dialog.getByRole('button', { name: 'Sao ch\u00e9p \u0111\u01b0\u1eddng d\u1eabn QR', exact: true })).toHaveText('\u0110\u00e3 ch\u00e9p');
    // Paste the real system clipboard; do not grant insecure-origin permissions or mock clipboard APIs.
    await p.evaluate(() => {
      const area = document.createElement('textarea'); area.id = 'uat-clipboard-check';
      area.setAttribute('aria-label', 'UAT private clipboard check'); document.body.appendChild(area); area.focus();
    });
    try {
      const paste = p.locator('#uat-clipboard-check'); await paste.press('Control+V');
      expect((await paste.inputValue()) === link, 'Copied link must equal the issued QR link').toBe(true);
    } finally { await p.locator('#uat-clipboard-check').evaluate(el => el.remove()).catch(() => {}); }
  }
  async function clickItem(p: Page, button: Locator, orderId: string, itemId: string, action: string) {
    const path = `/api/v1/orders/${orderId}/items/${itemId}/${action}`;
    stage('UI_ITEM_' + action.toUpperCase().replaceAll('-', '_'));
    await p.bringToFront();
    // Actionability/load time must not consume the HTTP response budget.
    await button.click({ trial: true, timeout: 30_000 });
    const started = performance.now();
    const probe: any = { action, order_id: orderId, item_id: itemId,
      response_budget_ms: 30_000, requests: [], outcome: 'RUNNING' };
    (report.action_probes ||= []).push(probe);
    const records = new Map<Request, any>(); let firstKey: string | undefined;
    const matches = (r: Request) => r.method() === 'POST' && new URL(r.url()).pathname === path;
    const onRequest = (r: Request) => {
      if (!matches(r)) return;
      const key = r.headers()['idempotency-key'];
      const row: any = { started_ms: Math.round(performance.now() - started),
        retry_same_key: records.size ? Boolean(firstKey && key === firstKey) : null };
      firstKey ||= key; records.set(r, row); probe.requests.push(row);
    };
    const onResponse = (r: Response) => {
      const row = records.get(r.request());
      if (row) { row.http = r.status(); row.response_ms = Math.round(performance.now() - started); }
    };
    const onFailed = (r: Request) => {
      const row = records.get(r);
      if (row) { row.failure = safe(r.failure()?.errorText || 'requestfailed'); row.failed_ms = Math.round(performance.now() - started); }
    };
    const onFinished = (r: Request) => { const row = records.get(r); if (row) row.finished_ms = Math.round(performance.now() - started); };
    p.on('request', onRequest); p.on('response', onResponse);
    p.on('requestfailed', onFailed); p.on('requestfinished', onFinished);
    try {
      // FE allows two 12-second attempts with the same key. This observer covers that contract.
      const [response] = await Promise.all([
        p.waitForResponse(r => matches(r.request()), { timeout: 30_000 }), button.click(),
      ]);
      expect(response.status(), action + ' UI response').toBe(200);
      probe.outcome = 'HTTP_200';
    } catch (error) {
      probe.outcome = 'FAILED'; probe.error = safe(error);
      throw new Error(action + ': ' + safe(error));
    } finally {
      probe.elapsed_ms = Math.round(performance.now() - started);
      p.off('request', onRequest); p.off('response', onResponse);
      p.off('requestfailed', onFailed); p.off('requestfinished', onFinished);
    }
  }
  try {
    stage('PIN_BUILD_AND_FIXTURES'); expect(pin, 'Set S2_STAGING_PIN privately').toBeTruthy(); expect(expected).toMatch(/^[a-f0-9]{40}$/);
    if (resumeFromPhone || resumeFromMember) {
      if (resumeFromPhone) expect(phoneMode, 'Resume 009 requires PHONE mode').toBe(true);
      const priorRun = resumeFromMember ? 'UAT_008_011_20261129050057384' : 'UAT_008_011_20261129044151145';
      const evidencePath = process.env.UAT_PRIOR_EVIDENCE || join(dir, priorRun + '.json');
      const prior = JSON.parse(readFileSync(evidencePath, 'utf8'));
      expect(prior.run_id).toBe(priorRun);
      if (resumeFromMember) {
        expect(prior.case_results?.['UAT-POS-009']).toBe('PASSED_ASSISTED_CHECKS');
        expect(prior.physical_scan_confirmed).toBe(true);
        expect(prior.prior_evidence?.run_id).toBe('UAT_008_011_20261129044151145');
        expect(prior.prior_evidence?.build).toBe(expected);
        report.case_results['UAT-POS-009'] = 'PASSED_PRIOR_ASSISTED_EVIDENCE_NOT_RERUN';
        report.prior_physical_scan_confirmed = true;
        report.physical_scan_scope = 'Prior run only; current QR item is API fixture setup for UAT-010/011';
      } else expect(prior.case_results?.['UAT-POS-008']).toBe('PASSED_AUTOMATED_CHECKS');
      expect(prior.build_before).toBe(expected); expect(prior.build_after).toBe(expected);
      expect(prior.build_stable && prior.cleanup_pass).toBe(true);
      report.prior_evidence = { run_id: prior.run_id, build: prior.build_after, reused_case: 'UAT-POS-008' };
      report.case_results['UAT-POS-008'] = 'PASSED_PRIOR_EVIDENCE_NOT_RERUN';
      report.scope = 'Resume UAT-009..011 with same-build prior UAT-008 evidence; fresh API-owned transferred/merged session and QR; phone submission, UI member/bill and Cashier reconciliation; owned cleanup';
      if (resumeFromMember) {
        report.prior_evidence.reused_cases = ['UAT-POS-008','UAT-POS-009'];
        report.scope = 'Resume UAT-010/011 with prior same-build UAT-008/009 evidence; fresh API-owned POS/QR fixture, UI QR-item service/member/request-bill and Cashier bill; owned cleanup';
        report.qr_input_mode = 'API_FIXTURE_FOR_010_NO_PHYSICAL_RETEST';
      }
    }
    const before = await version(); report.build_before = before.commit;
    expect(before.environment).toBe('staging'); expect(before.commit).toBe(expected);
    for (const [role, username, expectedRole] of [ ['waiter','qa3_waiter','WAITER'], ['cashier','qa3_cashier','CASHIER'],
      ['kitchen','qa3_kitchen','KITCHEN'], ['admin','qa3_admin','SUPERVISOR'] ]) {
      const auth = await api('POST', '/api/v1/auth/login', 200, role, { username, password: pin });
      tokens[role] = auth.access_token; expect(auth.staff.role).toBe(expectedRole);
      expect(auth.staff.outlet_id).toBe('bf3373d1-afba-406a-8b5c-edbe5b076a67');
    }
    const tables = await api('GET', '/api/v1/tables', 200);
    for (const code of ['Q3-1','Q3-2','Q3-3']) {
      const t = tables.find((x: any) => x.code === code); expect(t?.status, 'PENDING_FIXTURE: ' + code).toBe('AVAILABLE');
      expect(t.current_session_id).toBeFalsy(); expect(t.merged_into_table_id).toBeFalsy(); tablesByCode[code] = t;
    }
    const source = tablesByCode['Q3-1'], target = tablesByCode['Q3-2'], side = tablesByCode['Q3-3'];
    expect(target.seats).toBeGreaterThanOrEqual(4);
    menu = await api('GET', '/api/v1/menu?available_only=true', 200);
    const plain = menu.filter(m => m.is_available && m.station_id && !m.has_modifiers && Number(m.price) > 0);
    expect(plain.length).toBeGreaterThanOrEqual(3);
    const coffee = menu.find(m => m.name === 'C\u00e0 ph\u00ea s\u1eefa \u0111\u00e1' && m.is_available && m.station_id && m.has_modifiers);
    expect(coffee, 'PENDING_FIXTURE: POS item with a modifier').toBeTruthy();
    const groups = await api('GET', `/api/v1/menu/${coffee.id}/modifiers?active_only=true`, 200);
    const options = groups.filter((g: any) => g.is_active).flatMap((g: any) => {
      const available = g.options.filter((o: any) => o.is_available);
      const first = available.find((o: any) => o.name === '\u00cdt \u0111\u01b0\u1eddng');
      const count = Math.max(g.min_select, first ? 1 : 0);
      expect(available.length).toBeGreaterThanOrEqual(count);
      return (first ? [first, ...available.filter((o: any) => o.id !== first.id)] : available).slice(0, count);
    });
    expect(options.length).toBeGreaterThan(0);
    stage('SETUP_TRANSFERRED_MERGED_SESSION');
    const main = await fixture('F_MAIN', source.code, 3, coffee, options.map((o: any) => o.id));
    await api('POST', `/api/v1/tables/${source.id}/transfer`, 200, 'waiter', { target_table_id: target.id });
    const secondary = await fixture('F_SIDE', side.code, 1, plain[1]);
    await api('POST', `/api/v1/tables/${target.id}/merge`, 200, 'waiter', { table_ids: [side.id] });
    const posOrder = await order(main.order_id); expect(posOrder.items).toHaveLength(2);
    const posIds = posOrder.items.map((i: any) => i.id);
    for (const id of posIds) await serveItem(main.order_id, id);
    const waiter = await login('waiter', 'qa3_waiter');
    await waiter.getByRole('button', { name: new RegExp(`^B\u00e0n ${target.code},`) }).click();
    await expect(waiter).toHaveURL(new RegExp(`/tables/${target.id}$`));
    let currentQr: any, customer: Page | undefined;
    const qrDialog = waiter.getByRole('dialog', { name: `M\u00e3 QR g\u1ecdi m\u00f3n \u00b7 B\u00e0n ${target.code}`, exact: true });
    if (resumeFromPhone || resumeFromMember) {
      stage(resumeFromMember ? 'SETUP_QR_FOR_010' : 'SETUP_NEW_QR_FOR_009');
      currentQr = await api('POST', `/api/v1/tables/${target.id}/qr-session`, 201);
      privateQr.push(currentQr); report.qr_B_expires_at = currentQr.expires_at;
      expect(currentQr.table_session_id).toBe(main.session_id);
      if (!resumeFromMember) {
        await waiter.getByRole('button', { name: `M\u00e3 QR g\u1ecdi m\u00f3n b\u00e0n ${target.code}`, exact: true }).click();
        await expect(qrDialog.getByTestId('qr-box')).toBeVisible();
        await shot(waiter, '04_resume_009_new_QR_masked', qrDialog);
      }
    } else await guarded('UAT-POS-008', async () => {
      stage('UI_ISSUE_COPY_QR_A');
      const beforeOrder = await order(main.order_id), beforeQueue = await queue();
      await waiter.getByRole('button', { name: `M\u00e3 QR g\u1ecdi m\u00f3n b\u00e0n ${target.code}`, exact: true }).click();
      await expect(qrDialog.getByTestId('qr-none')).toBeVisible();
      const issue = async () => {
        const [response] = await Promise.all([
          waiter.waitForResponse(r => r.request().method() === 'POST' && new URL(r.url()).pathname === `/api/v1/tables/${target.id}/qr-session`),
          qrDialog.getByRole('button', { name: 'C\u1ea5p m\u00e3 QR', exact: true }).click(),
        ]);
        const body = await response.json(); if (body.token) privateQr.push(body);
        expect(response.status()).toBe(201); expect(body.table_session_id).toBe(main.session_id);
        expect(body.path === '/qr/' + body.token).toBe(true);
        expect(Date.parse(body.expires_at)).toBeGreaterThan(Date.now());
        await expect(qrDialog.getByTestId('qr-box')).toBeVisible();
        await copyLink(waiter, qrDialog, base + body.path); return body;
      };
      const first = await issue(); report.qr_A_expires_at = first.expires_at;
      await shot(waiter, '01_qr_A_copied_masked', qrDialog);
      const anonymousA = await anonymous('customer_A', base + first.path);
      await expect(anonymousA.getByTestId('qr-table')).toContainText(target.code);
      const infoA = await api('GET', `/api/v1/public/qr/${first.token}`, 200, '');
      expect(infoA.send_mode).toBe('DIRECT'); expect(infoA.table_code).toBe(target.code);
      await shot(anonymousA, '02_anonymous_QR_A_correct_table');
      stage('UI_REVOKE_QR_A'); await waiter.bringToFront();
      const [revoked] = await Promise.all([
        waiter.waitForResponse(r => r.request().method() === 'DELETE' && new URL(r.url()).pathname === `/api/v1/tables/${target.id}/qr-session`),
        qrDialog.getByRole('button', { name: 'Thu h\u1ed3i m\u00e3 QR', exact: true }).click(),
      ]);
      expect(revoked.status()).toBe(204); await expect(qrDialog.getByTestId('qr-none')).toBeVisible();
      for (const suffix of ['', '/menu', '/order']) await api('GET', `/api/v1/public/qr/${first.token}${suffix}`, 401, '');
      await anonymousA.reload({ waitUntil: 'domcontentloaded' });
      await expect(anonymousA.getByText('M\u00e3 QR kh\u00f4ng c\u00f2n hi\u1ec7u l\u1ef1c', { exact: false })).toBeVisible();
      await shot(anonymousA, '03_QR_A_revoked_denial');
      stage('UI_ISSUE_COPY_QR_B'); currentQr = await issue(); report.qr_B_expires_at = currentQr.expires_at;
      expect(currentQr.token !== first.token).toBe(true);
      await shot(waiter, '04_QR_B_copied_masked', qrDialog);
      customer = await anonymous('customer', base + currentQr.path);
      await expect(customer.getByTestId('qr-table')).toContainText(target.code);
      const info = await api('GET', `/api/v1/public/qr/${currentQr.token}`, 200, '');
      expect(info.send_mode).toBe('DIRECT'); expect(info.table_code).toBe(target.code);
      expect(await order(main.order_id)).toEqual(beforeOrder);
      expect((await queue()).map(q => q.id).sort()).toEqual(beforeQueue.map(q => q.id).sort());
      expect((await api('GET', `/api/v1/orders/${main.order_id}/payments`, 200, 'cashier')).payments).toHaveLength(0);
      report.checks.issue_copy_revoke_reissue_same_session = true;
      report.checks.qr_management_no_order_item_payment_write = true;
      report.case_results['UAT-POS-008'] = 'PASSED_AUTOMATED_CHECKS';
    });
    let qrItem: any; const qrMenuItem = plain[2];
    // Session/order IDs already isolate this run. Keep the human-entered note short; still require an exact match.
    main.phone_note = resumeFromMember ? `QA UAT ${run}` : 'QA TEST';
    if (resumeFromMember) {
      stage('SETUP_QR_ITEM_FOR_010');
      await api('POST', `/api/v1/public/qr/${currentQr.token}/orders`, 201, '', {
        items: [{ menu_item_id: qrMenuItem.id, quantity: 1, note: main.phone_note }],
      });
      const current = await order(main.order_id);
      const rows = current.items.filter((i: any) => i.source === 'QR');
      for (const row of rows) if (!main.item_ids.includes(row.id)) main.item_ids.push(row.id);
      expect(rows).toHaveLength(1); qrItem = rows[0];
      expect(qrItem.status).toBe('SENT'); expect(qrItem.note).toBe(main.phone_note);
      expect(qrItem.menu_item_id).toBe(qrMenuItem.id); expect(qrItem.quantity).toBe(1);
      customer = await anonymous('customer', base + currentQr.path);
      await expect(customer.getByTestId('qr-placed')).toContainText(main.phone_note);
      report.qr_item_id = qrItem.id;
    } else await guarded('UAT-POS-009', async () => {
      if (phoneMode) {
        // Observer pages are not the phone. Close them during the human handoff to avoid accidental bill/reissue clicks.
        for (const name of ['customer_A', 'customer']) {
          if (pages[name]) { await pages[name].close(); delete pages[name]; }
        }
        customer = undefined;
        stage('PHONE_SCAN_AND_SEND_ONE_ITEM'); await waiter.bringToFront();
        await waiter.evaluate(({ menuName, note, tableCode }) => {
          const guide = document.createElement('aside'); guide.id = 'uat-phone-guide';
          guide.textContent = `QA - B\u01af\u1edaC 009: D\u00f9ng \u0110I\u1ec6N THO\u1ea0I qu\u00e9t QR b\u00ean c\u1ea1nh. Ch\u1ecdn 1 ${menuName}, s\u1ed1 l\u01b0\u1ee3ng 1, ghi ch\u00fa ${note}. G\u1eedi m\u00f3n v\u00e0 x\u00e1c nh\u1eadn ${tableCode}. Gi\u1eef receipt tr\u00ean \u0111i\u1ec7n tho\u1ea1i. \u0110\u1ec3 nguy\u00ean QR tr\u00ean PC; script s\u1ebd y\u00eau c\u1ea7u h\u00f3a \u0111\u01a1n \u1edf b\u01b0\u1edbc 010.`;
          Object.assign(guide.style, { position: 'fixed', right: '12px', top: '12px', width: '280px',
            padding: '14px', background: '#fff8d6', color: '#152b36', border: '2px solid #b27100',
            borderRadius: '8px', font: '16px/1.5 sans-serif', zIndex: '10000', pointerEvents: 'none' });
          document.body.appendChild(guide);
        }, { menuName: qrMenuItem.name, note: main.phone_note, tableCode: target.code });
        console.log(`[UAT-008-011] PHONE: scan the visible QR with camera, open customer page without staff login, add exactly ONE ${qrMenuItem.name}, quantity 1, note ${main.phone_note}, send and confirm table ${target.code}.`);
        console.log('[UAT-008-011] After submission, keep the phone receipt open. Playwright Inspector will ask you to click Resume after reviewing it.');
        console.log('[UAT-008-011] PHONE ONLY: leave the PC QR unchanged; request bill is a later automated step.');
        const writesBeforePhone = uiWrites.length, deadline = Date.now() + 180_000;
        let phoneReady = false;
        // Condition polling, with terminal state checks on each read; do not wait out an impossible BILLING state.
        while (Date.now() < deadline) {
          const current = await order(main.order_id);
          // Register all new QR IDs in this owned session before checking phone input, so failed input can still be cleaned.
          const rows = current.items.filter((i: any) => i.source === 'QR');
          for (const i of rows) if (!main.item_ids.includes(i.id)) main.item_ids.push(i.id);
          const progress = inspectPhoneOrder(current, { menuId: qrMenuItem.id, note: main.phone_note });
          report.phone_diagnostics = progress;
          if (progress.state === 'OUT_OF_ORDER') throw new Error('ASSISTED_SEQUENCE: table entered BILLING/PAID/CLOSED before the phone receipt check; request-bill belongs to step 010.');
          if (progress.state === 'WRONG_ITEM') throw new Error('ASSISTED_SEQUENCE: phone item/menu/note/quantity differs from the printed instruction; see phone_diagnostics.');
          if (uiWrites.length !== writesBeforePhone) throw new Error('ASSISTED_SEQUENCE: a PC window sent a business request during phone handoff; leave the staff QR unchanged.');
          const liveQr = await api('GET', `/api/v1/tables/${target.id}/qr-session`, 200);
          if (liveQr.token !== currentQr.token) throw new Error('ASSISTED_SEQUENCE: the displayed QR was changed while waiting; use the single QR issued for this run.');
          if (progress.state === 'READY') { phoneReady = true; break; }
          await new Promise(resolve => setTimeout(resolve, 1000));
        }
        if (!phoneReady) throw new Error('ASSISTED_SEQUENCE: no matching phone item within 3 minutes; see phone_diagnostics.');
        console.log('[UAT-008-011] PHONE RECEIPT CHECK: verify camera scan, correct table/item/price/note and no staff login on phone. Click Resume in Playwright Inspector only after these checks.');
        await waiter.pause();
        await waiter.locator('#uat-phone-guide').evaluate(el => el.remove()).catch(() => {});
        report.physical_scan_confirmed = true;
        report.physical_scan_confirmation_source = 'QAQC instructed camera/receipt review, then manual Playwright Inspector Resume; server QR item reconciled';
      } else {
        stage('ANONYMOUS_BROWSER_SEND');
        await customer!.getByRole('button', { name: `Th\u00eam ${qrMenuItem.name}`, exact: true }).click();
        await customer!.getByRole('textbox', { name: `Ghi ch\u00fa cho ${qrMenuItem.name}`, exact: true }).fill(main.phone_note);
        await customer!.getByRole('button', { name: 'G\u1eedi m\u00f3n v\u00e0o b\u1ebfp', exact: true }).click();
        const [sent] = await Promise.all([
          customer!.waitForResponse(r => r.request().method() === 'POST' && new URL(r.url()).pathname === `/api/v1/public/qr/${currentQr.token}/orders`),
          customer!.getByRole('button', { name: `\u0110\u00fang, b\u00e0n ${target.code}`, exact: true }).click(),
        ]);
        const current = await order(main.order_id);
        for (const i of current.items.filter((i: any) => i.source === 'QR')) if (!main.item_ids.includes(i.id)) main.item_ids.push(i.id);
        expect(sent.status()).toBe(201);
      }
      const current = await order(main.order_id); const qrRows = current.items.filter((i: any) => i.source === 'QR');
      expect(qrRows).toHaveLength(1); qrItem = qrRows[0];
      if (!main.item_ids.includes(qrItem.id)) main.item_ids.push(qrItem.id);
      expect(qrItem.menu_item_id).toBe(qrMenuItem.id); expect(qrItem.quantity).toBe(1); expect(qrItem.note).toBe(main.phone_note);
      expect(qrItem.status).toBe('SENT'); expect(cents(qrItem.unit_price)).toBe(cents(qrMenuItem.price));
      expect(current.items).toHaveLength(3); expect(current.table_session_id).toBe(main.session_id);
      const queued = (await queue()).filter(q => q.order_item_id === qrItem.id);
      expect(queued).toHaveLength(1); expect(queued[0].order_id).toBe(main.order_id); expect(queued[0].table_code).toBe(target.code);
      const audit = await api('GET', `/api/v1/audit-logs?order_id=${main.order_id}&limit=100`, 200, 'admin');
      report.qr_audit_counts = {};
      for (const action of ['ORDER_ITEMS_ADDED','ORDER_SENT_TO_KITCHEN']) {
        const count = audit.filter((a: any) => a.action === action && a.payload?.source === 'QR').length;
        expect(count, action + ' QR once').toBe(1); report.qr_audit_counts[action] = count;
      }
      report.qr_item_id = qrItem.id; report.qr_ticket_id = queued[0].id;
      if (!customer) customer = await anonymous('customer', base + currentQr.path);
      else await customer.reload({ waitUntil: 'domcontentloaded' });
      const receipt = customer!.getByTestId('qr-placed'); await expect(receipt).toContainText(qrMenuItem.name); await expect(receipt).toContainText(main.phone_note);
      await shot(customer!, '05_customer_receipt_QR_item');
      await waiter.bringToFront(); await qrDialog.getByRole('button', { name: '\u0110\u00f3ng m\u00e3 QR', exact: true }).click();
      report.checks.one_customer_QR_item_same_bill = true;
      report.case_results['UAT-POS-009'] = phoneMode ? 'PASSED_ASSISTED_CHECKS' : 'PASSED_BROWSER_BRANCH_ONLY_PHYSICAL_SCAN_PENDING';
    });
    await guarded('UAT-POS-010', async () => {
      stage('QR_ITEM_KITCHEN_AND_WAITER_UI');
      const kitchen = await login('kitchen', 'qa3_kitchen');
      await kitchen.getByLabel('Tr\u1ea1m b\u1ebfp', { exact: true }).selectOption(qrMenuItem.station_id);
      const ticket = kitchen.locator('.nova-kds-ticket').filter({
        has: kitchen.locator(`a[href="/kitchen/orders/${main.order_id}/items/${qrItem.id}"]`),
      });
      await expect(ticket).toHaveCount(1); await shot(kitchen, '06_QR_ticket_in_kitchen');
      await clickItem(kitchen, ticket.getByRole('button', { name: `B\u1eaft \u0111\u1ea7u n\u1ea5u ${qrMenuItem.name} b\u00e0n ${target.code}`, exact: true }), main.order_id, qrItem.id, 'start-cooking');
      await kitchen.getByRole('tab', { name: '\u0110ang ch\u1ebf bi\u1ebfn', exact: true }).click();
      await clickItem(kitchen, ticket.getByRole('button', { name: `M\u00f3n xong ${qrMenuItem.name} b\u00e0n ${target.code}`, exact: true }), main.order_id, qrItem.id, 'mark-ready');
      await waiter.goto(base + `/tables/${target.id}`, { waitUntil: 'domcontentloaded' });
      // POS notes share the run prefix. Select the QR source and the complete read-only note, not a substring.
      const line = waiter.locator('.nova-order-line')
        .filter({ has: waiter.getByTestId('qr-badge') })
        .filter({ has: waiter.getByText(`Ghi ch\u00fa: ${main.phone_note}`, { exact: true }) });
      await expect(line, 'Exactly one owned QR line must match').toHaveCount(1);
      await expect(line.locator('.nova-status-badge')).toHaveText('S\u1eb5n s\u00e0ng', { timeout: 30_000 });
      await clickItem(waiter, line.getByRole('button', { name: `L\u1ea5y m\u00f3n ${qrMenuItem.name}`, exact: true }), main.order_id, qrItem.id, 'pickup');
      await expect(line.locator('.nova-status-badge')).toHaveText('\u0110\u00e3 l\u1ea5y m\u00f3n', { timeout: 30_000 });
      await clickItem(waiter, line.getByRole('button', { name: `\u0110\u00e3 mang ra ${qrMenuItem.name}`, exact: true }), main.order_id, qrItem.id, 'served');
      await expect(line.locator('.nova-status-badge')).toHaveText('\u0110\u00e3 ph\u1ee5c v\u1ee5');
      expect((await order(main.order_id)).items.every((i: any) => i.status === 'SERVED')).toBe(true);
      const itemAudit = await api('GET', `/api/v1/audit-logs?entity_id=${qrItem.id}&entity_type=order_item&limit=100`, 200, 'admin');
      report.qr_service_audit_counts = {};
      for (const action of ['ORDER_ITEM_START_COOKING','ORDER_ITEM_MARKED_READY','ORDER_ITEM_PICKED_UP','ORDER_ITEM_SERVED']) {
        const count = itemAudit.filter((a: any) => a.action === action).length;
        expect(count, action + ' once for the QR item').toBe(1); report.qr_service_audit_counts[action] = count;
      }
      await shot(waiter, '07_QR_item_served_on_shared_bill');
      stage('OWNED_CUSTOMER_POINTS_BASELINE');
      customerPhone = `09${String(randomInt(0,100_000_000)).padStart(8,'0')}`;
      // Creation is atomic and rejects an existing phone; never reuse or update an existing customer.
      // Keeping phone out of query URLs also keeps it out of Playwright request step titles.
      const created = await api('POST', '/api/v1/customers', 201, 'cashier', { phone: customerPhone, full_name: `QA ${run}`, consent: true });
      customerId = created.id; expect(customerId).toBeTruthy(); report.customer_id = customerId;
      const baseline = await api('GET', `/api/v1/customers/${customerId}`, 200, 'admin');
      const pointsBefore = await api('GET', `/api/v1/customers/${customerId}/points?limit=100`, 200, 'admin');
      expect(baseline.points_balance).toBe(0); expect(pointsBefore).toHaveLength(0);
      report.points_before_payment = { balance: baseline.points_balance, ledger_count: pointsBefore.length };
      stage('CUSTOMER_MEMBER_UI'); await customer!.reload({ waitUntil: 'domcontentloaded' });
      await privateInput(customer!.getByRole('textbox', { name: 'S\u1ed1 \u0111i\u1ec7n tho\u1ea1i', exact: true }), customerPhone);
      const [member] = await Promise.all([
        customer!.waitForResponse(r => r.request().method() === 'POST' && new URL(r.url()).pathname === `/api/v1/public/qr/${currentQr.token}/member`),
        customer!.getByRole('button', { name: 'G\u1eedi s\u1ed1 \u0111i\u1ec7n tho\u1ea1i t\u00edch \u0111i\u1ec3m', exact: true }).click(),
      ]);
      expect(member.status()).toBe(200); const memberBody = await member.json();
      expect(String(memberBody.phone_masked).includes('*')).toBe(true);
      expect(JSON.stringify(memberBody).includes(customerPhone)).toBe(false);
      await expect(customer!.getByTestId('qr-member').getByRole('status')).toContainText('\u0110\u00e3 nh\u1eadn s\u1ed1');
      expect((await order(main.order_id)).customer_id).toBe(customerId);
      const admin = await api('GET', `/api/v1/customers/${customerId}`, 200, 'admin');
      const cashierCustomer = await api('GET', `/api/v1/customers/${customerId}`, 200, 'cashier');
      expect(admin.phone === customerPhone).toBe(true); expect(cashierCustomer.phone !== customerPhone && cashierCustomer.phone.includes('*')).toBe(true);
      for (const role of ['waiter','kitchen']) {
        const denied = await api('GET', `/api/v1/customers/${customerId}`, 403, role);
        expect(JSON.stringify(denied).includes(customerPhone)).toBe(false);
      }
      await shot(customer!, '08_QR_member_confirmation_masked');
      stage('CUSTOMER_REQUEST_BILL_UI');
      const [bill] = await Promise.all([
        customer!.waitForResponse(r => r.request().method() === 'POST' && new URL(r.url()).pathname === `/api/v1/public/qr/${currentQr.token}/request-bill`),
        customer!.getByRole('button', { name: 'Y\u00eau c\u1ea7u thanh to\u00e1n', exact: true }).click(),
      ]);
      expect(bill.status()).toBe(200);
      await expect(customer!.getByTestId('qr-placed')).toContainText('\u0110\u00e3 y\u00eau c\u1ea7u thanh to\u00e1n');
      await expect(customer!.getByRole('button', { name: `Th\u00eam ${qrMenuItem.name}`, exact: true })).toBeDisabled();
      await shot(customer!, '09_QR_bill_requested_ordering_locked');
      const lockedBefore = await order(main.order_id);
      expect(lockedBefore.status).toBe('BILLING'); expect((await table(target.id)).status).toBe('BILLING');
      const ticketsBefore = (await api('GET', '/api/v1/kitchen/queue?status=DONE', 200, 'kitchen')).filter((q: any) => lockedBefore.items.some((i: any) => i.id === q.order_item_id));
      await api('POST', `/api/v1/public/qr/${currentQr.token}/orders`, 409, '',
        { items: [{ menu_item_id: qrMenuItem.id, quantity: 1, note: 'QA post-bill denial ' + run }] });
      expect(await order(main.order_id)).toEqual(lockedBefore);
      const ticketsAfter = (await api('GET', '/api/v1/kitchen/queue?status=DONE', 200, 'kitchen')).filter((q: any) => lockedBefore.items.some((i: any) => i.id === q.order_item_id));
      expect(ticketsAfter.map((q: any) => q.id).sort()).toEqual(ticketsBefore.map((q: any) => q.id).sort());
      expect((await api('GET', `/api/v1/orders/${main.order_id}/payments`, 200, 'cashier')).payments).toHaveLength(0);
      expect((await api('GET', `/api/v1/customers/${customerId}/points?limit=100`, 200, 'admin')).length).toBe(0);
      report.checks.QR_item_served_by_UI_before_bill = true; report.checks.member_role_PII_and_no_early_points = true;
      report.checks.customer_bill_UI_locks_order_without_payment = true;
      report.case_results['UAT-POS-010'] = 'PASSED_AUTOMATED_CHECKS';
    });
    await guarded('UAT-POS-011', async () => {
      stage('CASHIER_SHARED_BILL_UI');
      const cashier = await login('cashier', 'qa3_cashier');
      await cashier.goto(base + `/tables/${target.id}/summary`, { waitUntil: 'domcontentloaded' });
      const current = await order(main.order_id); const detail = await table(target.id);
      expect(detail.current_session.id).toBe(main.session_id); expect(detail.current_session.guest_count).toBe(4);
      expect(detail.orders.filter((o: any) => !['CLOSED','PAID'].includes(o.status))).toHaveLength(1);
      expect(current.items).toHaveLength(3); expect(current.items.filter((i: any) => i.source === 'QR')).toHaveLength(1);
      const expectedSubtotal = current.items.reduce((sum: number, i: any) => sum + cents(i.unit_price) * i.quantity, 0);
      expect(cents(current.subtotal)).toBe(expectedSubtotal);
      expect(cents(current.total)).toBe(expectedSubtotal - cents(current.discount_total) + cents(current.service_charge) + cents(current.tax_total));
      await expect(cashier.getByRole('heading', { name: `B\u00e0n ${target.code}`, exact: true })).toBeVisible();
      const lines = cashier.locator('.nova-order-line'); await expect(lines).toHaveCount(3);
      for (const item of current.items) {
        const line = lines
          .filter({ has: cashier.getByRole('heading', { name: item.menu_item_name, exact: true }) })
          .filter({ has: cashier.getByText(`Ghi ch\u00fa: ${item.note}`, { exact: true }) });
        await expect(line).toHaveCount(1);
        await expect(line).toContainText(item.menu_item_name); await expect(line).toContainText('S\u1ed1 l\u01b0\u1ee3ng: 1');
        await expect(line.locator('.nova-order-line-total')).toHaveText(formatted(item.line_total));
        for (const option of item.modifiers || []) await expect(line.getByTestId('line-modifiers')).toContainText(option.option_name);
      }
      const qrBillLine = lines.filter({ has: cashier.getByTestId('qr-badge') })
        .filter({ has: cashier.getByText(`Ghi ch\u00fa: ${main.phone_note}`, { exact: true }) });
      await expect(qrBillLine).toHaveCount(1);
      await expect(qrBillLine.getByTestId('qr-badge')).toBeVisible();
      await expect(cashier.getByRole('region', { name: 'T\u00f3m t\u1eaft \u0111\u01a1n', exact: true }).locator('.nova-order-total > strong').first()).toHaveText(formatted(current.subtotal));
      await expect(cashier.getByTestId('pay-total')).toHaveText(formatted(current.total));
      await expect(cashier.getByTestId('pay-remaining')).toHaveText(formatted(current.amount_due));
      await expect(cashier.getByTestId('pay-paid')).toHaveText(formatted(0));
      expect((await cashier.locator('main').innerText()).includes(customerPhone)).toBe(false);
      await shot(cashier, '10_cashier_shared_POS_QR_bill_masked_customer');
      report.bill_snapshot = { order_id: current.id, item_count: current.items.length, subtotal: current.subtotal, total: current.total, amount_due: current.amount_due };
      report.checks.one_bill_POS_QR_after_transfer_merge_UI = true;
      report.case_results['UAT-POS-011'] = 'PASSED_AUTOMATED_CHECKS';
    });
  } catch (error) { failure = error; report.error = safe(error); report.failed_stage = report.current_stage; }
  finally {
    testInfo.setTimeout(testInfo.timeout + 120_000);
    // Read-only diagnostics before cleanup changes statuses or creates cleanup payments.
    if (failure && own[0]?.order_id) {
      try {
        const current = await order(own[0].order_id);
        report.before_cleanup = { order_id: current.id, order_status: current.status, items: current.items.map((i: any) =>
          ({ id: i.id, status: i.status, source: i.source, quantity: i.quantity })) };
        report.before_cleanup_audit = (await api('GET', `/api/v1/audit-logs?order_id=${current.id}&limit=100`, 200, 'admin'))
          .map((a: any) => ({ action: a.action, entity_id: a.entity_id, staff_role: a.staff_role, created_at: a.created_at }));
      } catch (error) { report.diagnostic_error = safe(error); }
    }
    // Capture a masked UI failure before cleanup, without bearer URLs or phone input values.
    if (failure) for (const [name,p] of Object.entries(pages))
      if (!new URL(p.url()).pathname.includes('/login')) await shot(p, 'failure_' + name).catch(() => {});
    try {
      if (own.length) {
        const main = own[0]; const rows = await api('GET', '/api/v1/tables', 200);
        const location = rows.find((t: any) => t.current_session_id === main.session_id);
        if (location && privateQr.length) await api('DELETE', `/api/v1/tables/${location.id}/qr-session`, 204);
      }
      if (own.length || openedAttempts.length) await cleanup(); else report.cleanup_pass = true;
    } catch (error) { cleanupError = error; report.cleanup_error = safe(error); }
    if (customerId) {
      try {
        await api('PATCH', `/api/v1/customers/${customerId}`, 200, 'admin', { is_active: false });
        report.customer_inactive = (await api('GET', `/api/v1/customers/${customerId}`, 200, 'admin')).is_active === false;
        expect(report.customer_inactive).toBe(true);
      } catch (error) { cleanupError ||= error; report.customer_cleanup_error = safe(error); }
    }
    try {
      if (pages.waiter && report.cleanup_pass && own.length) {
        await pages.waiter.goto(base + '/tables', { waitUntil: 'domcontentloaded' });
        for (const code of ['Q3-1','Q3-2','Q3-3']) await expect(pages.waiter.getByRole('button', { name: `B\u00e0n ${code}, Tr\u1ed1ng`, exact: true })).toBeVisible();
        await shot(pages.waiter, '11_final_cleanup_tables_available');
      }
      report.build_after = (await version()).commit;
    } catch (error) { failure ||= error; report.final_error = safe(error); }
    report.fixtures = own; report.ui_writes = uiWrites;
    report.cleanup_pass = report.cleanup_pass && !cleanupError;
    report.build_stable = report.build_before === expected && report.build_after === expected;
    report.result = !failure && !cleanupError && report.cleanup_pass && report.build_stable ?
      successResult :
      cleanupError || !report.build_stable || report.failure_category === 'ASSISTED_SEQUENCE' ? 'INCONCLUSIVE' : 'FAILED_AUTOMATED_CHECKS';
    const evidence = JSON.stringify(report, null, 2); writeFileSync(join(dir, run + '.json'), evidence);
    await testInfo.attach('UAT_008_011_evidence', { body: evidence, contentType: 'application/json' });
    console.log('[UAT-008-011] ' + evidence.replace(/\n\s*/g, ''));
    for (const context of contexts) await context.close().catch(() => {});
  }
  if (cleanupError) throw new Error(safe(cleanupError));
  if (failure) throw new Error(safe(failure));
  expect(report.result).toBe(successResult);
});
