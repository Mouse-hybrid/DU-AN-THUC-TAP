import { test, expect, type Page, type BrowserContext } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// Observations of real WebSocket/audio calls do not simulate events or replace backend responses.
test.use({ video: 'off', trace: 'off', screenshot: 'off' });
test('UAT-POS-004 + 005 | owned KDS ticket, ready notice and UI pickup/serve', async ({ browser, request }, testInfo) => {
  test.setTimeout(240_000);
  const base = 'http://160.191.47.17';
  const pin = process.env.S2_STAGING_PIN;
  const expected = process.env.POS_EXPECTED_COMMIT;
  const run = `UAT_004_005_${new Date().toISOString().replace(/\D/g, '')}`;
  const dir = join(process.cwd(), 'evidence', 'UAT_UI');
  mkdirSync(dir, { recursive: true });
  const tokens: Record<string, string> = {};
  const own: any[] = [];
  const contexts: BrowserContext[] = [];
  const pages: Record<string, Page> = {};
  const uiWrites: { role: string; operation: string }[] = [];
  const report: any = { run_id: run, test_refs: ['UAT-POS-004', 'UAT-POS-005'],
    checked_at: new Date().toISOString(), result: 'INCONCLUSIVE', checks: {}, screenshots: [],
    case_results: { 'UAT-POS-004': 'NOT_EXECUTED', 'UAT-POS-005': 'NOT_EXECUTED' },
    secrets_recorded: false, token_recorded: false, cleanup_pass: false,
    scope: 'API-owned SENT fixture, Kitchen UI start/ready, Waiter live notice/counter and UI pickup/served; owned cleanup',
    fixture_setup_is_uat_execution: false,
    network_conditions: 'QA workstation network, no artificial throttle, two isolated Chromium contexts',
    acceptance: 'Automated functional evidence for QAQC review; no business sign-off',
    audio_coverage: 'Real Web Audio oscillator starts and running context observed; physical speaker audibility is not asserted',
    cleanup_scope: 'Only the session created by this run; QA CASH closes fixture, not UAT payment evidence' };
  let source: any, menu: any[] = [], initialOthers: any, failure: unknown, cleanupError: unknown;
  let openAttempted = false;
  const stage = (name: string) => { report.current_stage = name; console.log('[UAT-004-005] stage=' + name); };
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
  const table = () => api('GET', `/api/v1/tables/${source.id}`, 200);
  const order = (id: string) => api('GET', `/api/v1/orders/${id}`, 200, 'cashier');
  const cents = (value: unknown) => Math.round(Number(value) * 100);
  const others = (rows: any[]) => rows.filter(t => ['Q3-2', 'Q3-3'].includes(t.code))
    .map(t => ({ id: t.id, code: t.code, status: t.status, current_session_id: t.current_session_id,
      guest_count: t.guest_count })).sort((a, b) => a.code.localeCompare(b.code));
  async function shot(target: Page, name: string) {
    const filename = `${run}_${name}.png`;
    const path = join(dir, filename);
    await target.locator('main').screenshot({ path });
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
  async function login(role: string, username: string) {
    const context = await browser.newContext({ baseURL: base, viewport: { width: 1366, height: 768 } });
    contexts.push(context);
    const p = await context.newPage(); pages[role] = p;
    p.setDefaultTimeout(15_000); p.setDefaultNavigationTimeout(30_000);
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
    await expect.poll(() => p.evaluate(channel => (window as any).__uat45.sockets[channel] || 0,
      role === 'kitchen' ? 'kitchen' : 'tables'), { message: 'Real application WebSocket must be connected', timeout: 15_000 })
      .toBeGreaterThan(0);
    return p;
  }
  async function clickAction(p: Page, button: ReturnType<Page['getByRole']>, action: string, double = false) {
    const fixture = own[0]; const path = `/api/v1/orders/${fixture.order_id}/items/${fixture.item_id}/${action}`;
    const [response] = await Promise.all([
      p.waitForResponse(r => r.request().method() === 'POST' && new URL(r.url()).pathname === path),
      button.click({ clickCount: double ? 2 : 1 }),
    ]);
    expect(response.status(), action + ' UI response').toBe(200);
    return path;
  }
  const briefTickets = (rows: any[]) => rows.map(q => ({ id: q.id, order_id: q.order_id,
    order_item_id: q.order_item_id, status: q.status, item_status: q.item_status })).sort((a, b) => a.id.localeCompare(b.id));
  try {
    stage('PIN_BUILD_AND_FIXTURES');
    expect(pin, 'Set S2_STAGING_PIN privately').toBeTruthy(); expect(expected).toMatch(/^[a-f0-9]{40}$/);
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
    expect(source?.status).toBe('AVAILABLE'); expect(source.seats).toBeGreaterThanOrEqual(3);
    expect((await table()).current_session).toBeFalsy();
    initialOthers = others(tables); expect(initialOthers).toHaveLength(2);
    menu = await api('GET', '/api/v1/menu?available_only=true', 200);
    expect(menu.some(m => m.is_available && m.station_id && !m.has_modifiers)).toBe(true);
    const item = menu.find(m => m.name === 'C\u00e0 ph\u00ea s\u1eefa \u0111\u00e1' && m.is_available && m.station_id && m.has_modifiers);
    expect(item, 'PENDING_FIXTURE: mapped modifier item').toBeTruthy();
    const stations = await api('GET', '/api/v1/kitchen/stations', 200, 'kitchen');
    const station = stations.find((s: any) => s.id === item.station_id && s.is_active !== false);
    expect(station, 'PENDING_FIXTURE: active kitchen station').toBeTruthy();
    const groups = await api('GET', `/api/v1/menu/${item.id}/modifiers?active_only=true`, 200);
    const selected = groups.filter((g: any) => g.is_active).flatMap((g: any) => {
      const choices = g.options.filter((o: any) => o.is_available);
      const preferred = choices.find((o: any) => o.name === '\u00cdt \u0111\u01b0\u1eddng');
      const count = Math.max(g.min_select, preferred ? 1 : 0);
      expect(choices.length).toBeGreaterThanOrEqual(count);
      return (preferred ? [preferred, ...choices.filter((o: any) => o.id !== preferred.id)] : choices).slice(0, count);
    });
    expect(selected.length).toBeGreaterThan(0);
    stage('SETUP_OWNED_SENT_ITEM'); openAttempted = true;
    const opened = await api('POST', `/api/v1/tables/${source.id}/open-session`, 201, 'waiter', { guest_count: 3 });
    const fixture: any = { name: 'F_MAIN', session_id: opened.id, cleaned: false, guest_count: 3 };
    own.push(fixture);
    const created = await api('POST', '/api/v1/orders', 201, 'waiter', { table_session_id: fixture.session_id });
    fixture.order_id = created.id; fixture.note = `QA UAT ${run} - it ngot`;
    const added = await api('POST', `/api/v1/orders/${fixture.order_id}/items`, 201, 'waiter',
      { items: [{ menu_item_id: item.id, quantity: 1, modifier_option_ids: selected.map((o: any) => o.id), note: fixture.note }] });
    fixture.item_id = added.items[0]?.id; expect(fixture.item_id).toBeTruthy();
    await api('POST', `/api/v1/orders/${fixture.order_id}/send-to-kitchen`, 200);
    const initialOrder = await order(fixture.order_id);
    report.fixture_snapshot = { table_code: source.code, menu_name: item.name, station_id: station.id,
      station_name: station.name, modifiers: selected.map((o: any) => o.name), subtotal: initialOrder.subtotal };
    const allQueue = await api('GET', '/api/v1/kitchen/queue', 200, 'kitchen');
    const mine = allQueue.filter((q: any) => q.order_id === fixture.order_id);
    expect(mine).toHaveLength(1); expect(mine[0].order_item_id).toBe(fixture.item_id);
    fixture.ticket_id = mine[0].id;
    const otherTickets = briefTickets(allQueue.filter((q: any) => q.order_id !== fixture.order_id));
    stage('LOGIN_WAITER_AND_KITCHEN');
    const waiter = await login('waiter', 'qa3_waiter');
    await waiter.evaluate(id => { (window as any).__uat45.targetItem = id; }, fixture.item_id);
    const sound = waiter.getByRole('button', { name: /^\u00c2m b\u00e1o m\u00f3n:/ });
    if (await sound.getAttribute('aria-pressed') === 'true') await sound.click();
    await sound.click(); await expect(sound).toHaveAttribute('aria-pressed', 'true');
    const audioBefore = await waiter.evaluate(() => (window as any).__uat45.oscillatorStarts);
    const kitchen = await login('kitchen', 'qa3_kitchen');
    await kitchen.getByLabel('Tr\u1ea1m b\u1ebfp', { exact: true }).selectOption(station.id);
    const ticket = kitchen.locator('.nova-kds-ticket').filter({ hasText: fixture.note });
    await test.step('UAT-POS-004 exact ticket and double-click start', async () => {
      stage('KDS_EXACT_TICKET');
      await expect(ticket).toHaveCount(1); await expect(ticket).toBeVisible();
      await expect(ticket.locator('.nova-kds-table')).toContainText(source.code);
      await expect(ticket.locator('.nova-kds-item h2')).toContainText(item.name);
      await expect(ticket.locator('.nova-kds-station')).toContainText(station.name);
      await expect(ticket.getByRole('link', { name: `Chi ti\u1ebft ${item.name} b\u00e0n ${source.code}`, exact: true }))
        .toHaveAttribute('href', `/kitchen/orders/${fixture.order_id}/items/${fixture.item_id}`);
      for (const option of selected) await expect(ticket.locator('.nova-kds-modifiers')).toContainText(option.name);
      await shot(kitchen, '01_kds_owned_ticket_modifiers_note');
      stage('UI_START_COOKING');
      const path = await clickAction(kitchen, ticket.getByRole('button',
        { name: `B\u1eaft \u0111\u1ea7u n\u1ea5u ${item.name} b\u00e0n ${source.code}`, exact: true }), 'start-cooking', true);
      await kitchen.getByRole('tab', { name: '\u0110ang ch\u1ebf bi\u1ebfn', exact: true }).click();
      await expect(ticket).toHaveCount(1);
      await expect(ticket.getByRole('button', { name: `M\u00f3n xong ${item.name} b\u00e0n ${source.code}`, exact: true })).toBeVisible();
      expect((await order(fixture.order_id)).items[0].status).toBe('PREPARING');
      const queue = await api('GET', '/api/v1/kitchen/queue', 200, 'kitchen');
      const ownTickets = queue.filter((q: any) => q.order_id === fixture.order_id);
      expect(ownTickets).toHaveLength(1); expect(ownTickets[0].id).toBe(fixture.ticket_id);
      expect(ownTickets[0].status).toBe('IN_PROGRESS'); expect(ownTickets[0].item_status).toBe('PREPARING');
      expect(briefTickets(queue.filter((q: any) => q.order_id !== fixture.order_id))).toEqual(otherTickets);
      expect(uiWrites.filter(w => w.role === 'kitchen' && w.operation === 'POST ' + path)).toHaveLength(1);
      await shot(kitchen, '02_kds_preparing_one_ticket');
      report.checks.correct_table_station_modifier_note = true;
      report.checks.one_start_one_ticket_other_tickets_unchanged = true;
      report.case_results['UAT-POS-004'] = 'PASSED_AUTOMATED_CHECKS';
    });
    await test.step('UAT-POS-005 real ready notice, counters, pickup and served', async () => {
      stage('UI_MARK_READY'); report.ready_started_at = new Date().toISOString();
      const started = performance.now();
      const readyPath = await clickAction(kitchen, ticket.getByRole('button',
        { name: `M\u00f3n xong ${item.name} b\u00e0n ${source.code}`, exact: true }), 'mark-ready');
      await waiter.bringToFront();
      const notice = waiter.getByTestId('ready-notices').locator('.nova-ready-toast')
        .filter({ hasText: item.name }).filter({ hasText: `B\u00e0n ${source.code}` });
      await expect(notice).toHaveCount(1); await expect(notice).toBeVisible({ timeout: 10_000 });
      report.ready_notice_elapsed_ms = Math.round(performance.now() - started);
      report.ready_visible_at = new Date().toISOString();
      const noticeFile = `${run}_03_live_ready_notice.png`;
      await notice.screenshot({ path: join(dir, noticeFile) });
      await testInfo.attach('live_ready_notice', { path: join(dir, noticeFile), contentType: 'image/png' });
      report.screenshots.push(join('evidence', 'UAT_UI', noticeFile));
      const card = waiter.getByRole('button', { name: new RegExp(`^B\u00e0n ${source.code},`) });
      await expect(card.getByTestId('ready-badge')).toContainText('1 m\u00f3n s\u1eb5n s\u00e0ng');
      const readyRows = await api('GET', '/api/v1/tables', 200);
      expect(readyRows.find((t: any) => t.id === source.id).ready_items).toBe(1);
      await expect(waiter.locator('.nova-table-stat--ready > strong'))
        .toHaveText(String(readyRows.reduce((sum: number, t: any) => sum + t.ready_items, 0)));
      const audio = await waiter.evaluate(() => {
        const p = (window as any).__uat45;
        return { oscillator_starts: p.oscillatorStarts, context_states: p.audioContexts.map((c: AudioContext) => c.state),
          owned_ready_events: p.readyEvents };
      });
      report.audio_observation = { ...audio, oscillator_starts_before_ready: audioBefore, physical_audibility_verified: false };
      expect(audio.owned_ready_events).toBeGreaterThan(0);
      expect(audio.oscillator_starts).toBeGreaterThanOrEqual(audioBefore + 2);
      expect(audio.context_states).toContain('running');
      await shot(waiter, '04_waiter_ready_counter');
      report.checks.live_notice_counter_and_audio_trigger = true;
      await card.click();
      await expect(waiter).toHaveURL(new RegExp(`/tables/${source.id}$`));
      const line = waiter.locator('.nova-order-line').filter({ hasText: fixture.note });
      await expect(line).toHaveCount(1); await expect(line.locator('.nova-status-badge')).toHaveText('S\u1eb5n s\u00e0ng');
      await expect(waiter.locator('.nova-ready-banner')).toContainText('C\u00f3 1 m\u00f3n \u0111\u00e3 xong');
      await shot(waiter, '05_waiter_ready_detail');
      await kitchen.getByRole('tab', { name: 'S\u1eb5n s\u00e0ng', exact: true }).click();
      await expect(ticket).toHaveCount(1); await shot(kitchen, '06_kds_ready_same_ticket');
      stage('UI_PICKUP');
      const pickupPath = await clickAction(waiter, line.getByRole('button', { name: `L\u1ea5y m\u00f3n ${item.name}`, exact: true }), 'pickup');
      await expect(line.locator('.nova-status-badge')).toHaveText('\u0110\u00e3 l\u1ea5y m\u00f3n');
      await expect(waiter.locator('.nova-ready-banner')).toHaveCount(0);
      expect((await order(fixture.order_id)).items[0].status).toBe('PICKED_UP');
      await shot(waiter, '07_waiter_picked_up');
      stage('UI_SERVED');
      const servePath = await clickAction(waiter, line.getByRole('button', { name: `\u0110\u00e3 mang ra ${item.name}`, exact: true }), 'served');
      await expect(line.locator('.nova-status-badge')).toHaveText('\u0110\u00e3 ph\u1ee5c v\u1ee5');
      const finalOrder = await order(fixture.order_id);
      expect(finalOrder.items).toHaveLength(1); expect(finalOrder.items[0].id).toBe(fixture.item_id);
      expect(finalOrder.items[0].status).toBe('SERVED'); expect(finalOrder.items[0].note).toBe(fixture.note);
      expect(cents(finalOrder.subtotal)).toBe(cents(initialOrder.subtotal));
      await shot(waiter, '08_waiter_served');
      await kitchen.bringToFront();
      await expect(ticket).toHaveCount(0, { timeout: 15_000 });
      await shot(kitchen, '09_kds_ready_ticket_removed');
      await waiter.getByRole('link', { name: 'Quay l\u1ea1i s\u01a1 \u0111\u1ed3 b\u00e0n', exact: true }).click();
      await expect(waiter).toHaveURL(/\/tables$/);
      await expect(waiter.getByRole('button', { name: new RegExp(`^B\u00e0n ${source.code},`) }).getByTestId('ready-badge')).toHaveCount(0);
      const finishedRows = await api('GET', '/api/v1/tables', 200);
      expect(finishedRows.find((t: any) => t.id === source.id).ready_items).toBe(0);
      await shot(waiter, '10_waiter_counter_cleared');
      const audit = await api('GET', `/api/v1/audit-logs?order_id=${fixture.order_id}&limit=100`, 200, 'admin');
      report.audit_counts = {};
      for (const action of ['ORDER_ITEM_START_COOKING', 'ORDER_ITEM_MARKED_READY', 'ORDER_ITEM_PICKED_UP', 'ORDER_ITEM_SERVED']) {
        report.audit_counts[action] = audit.filter((a: any) => a.action === action).length;
        expect(report.audit_counts[action], action + ' once').toBe(1);
      }
      const expectedWrites = [ ['kitchen', 'start-cooking'], ['kitchen', 'mark-ready'],
        ['waiter', 'pickup'], ['waiter', 'served'] ].map(([role, action]) => ({ role,
          operation: `POST /api/v1/orders/${fixture.order_id}/items/${fixture.item_id}/${action}` }));
      expect(uiWrites).toEqual(expectedWrites);
      for (const [role, path] of [['kitchen', readyPath], ['waiter', pickupPath], ['waiter', servePath]])
        expect(uiWrites.filter(w => w.role === role && w.operation === 'POST ' + path)).toHaveLength(1);
      // Default queue excludes DONE tickets; explicitly inspect DONE for the served item.
      const finalQueue = await api('GET', '/api/v1/kitchen/queue?status=DONE', 200, 'kitchen');
      const finalTickets = finalQueue.filter((q: any) => q.order_id === fixture.order_id);
      expect(finalTickets).toHaveLength(1); expect(finalTickets[0].id).toBe(fixture.ticket_id);
      expect(finalTickets[0].item_status).toBe('SERVED'); expect(finalTickets[0].status).toBe('DONE');
      report.checks.pickup_served_no_loss_no_duplicate = true;
      report.checks.both_screens_reconciled = true; report.checks.audit_once_each = true;
      report.case_results['UAT-POS-005'] = 'PASSED_AUTOMATED_CHECKS';
    });
  } catch (error) {
    failure = error; report.error = safe(error);
    const id = report.case_results['UAT-POS-004'] === 'NOT_EXECUTED' ? 'UAT-POS-004' : 'UAT-POS-005';
    report.case_results[id] = 'FAILED_AUTOMATED_CHECKS';
    for (const [role, p] of Object.entries(pages)) {
      if (!new URL(p.url()).pathname.includes('/login')) await shot(p, 'failure_' + role).catch(() => {});
    }
  } finally {
    testInfo.setTimeout(testInfo.timeout + 120_000);
    for (const fixture of own.filter(f => !f.cleaned)) {
      try { await clean(fixture); } catch (error) { cleanupError = error; fixture.cleanup_error = safe(error); }
    }
    if (openAttempted && !own.length) cleanupError ||= new Error('CLEANUP_REQUIRED: setup open has no confirmed owned session');
    report.cleanup_pass = own.every(f => f.cleaned) && !cleanupError;
    if (cleanupError) report.cleanup_error = safe(cleanupError);
    try {
      if (source && initialOthers) {
        expect(others(await api('GET', '/api/v1/tables', 200))).toEqual(initialOthers);
        report.checks.other_tables_unchanged = true;
      }
      if (pages.waiter && own.length && report.cleanup_pass) {
        await pages.waiter.goto(base + '/tables', { waitUntil: 'domcontentloaded' });
        await expect(pages.waiter.getByRole('button', { name: 'B\u00e0n Q3-1, Tr\u1ed1ng', exact: true })).toBeVisible();
        await shot(pages.waiter, '11_final_cleanup_table_available');
      }
      report.build_after = (await version()).commit;
    } catch (error) { failure ||= error; report.final_error = safe(error); }
    report.fixtures = own; report.ui_writes = uiWrites;
    report.build_stable = report.build_before === expected && report.build_after === expected;
    report.result = !failure && report.cleanup_pass && report.build_stable ? 'PASSED_AUTOMATED_CHECKS' :
      cleanupError || !report.build_stable ? 'INCONCLUSIVE' : 'FAILED_AUTOMATED_CHECKS';
    const evidence = JSON.stringify(report, null, 2);
    writeFileSync(join(dir, run + '.json'), evidence);
    await testInfo.attach('UAT_004_005_evidence', { body: evidence, contentType: 'application/json' });
    console.log('[UAT-004-005] ' + evidence.replace(/\n\s*/g, ''));
    for (const context of contexts) await context.close().catch(() => {});
  }
  if (cleanupError) throw new Error(safe(cleanupError));
  if (failure) throw new Error(safe(failure));
  expect(report.result).toBe('PASSED_AUTOMATED_CHECKS');
});
