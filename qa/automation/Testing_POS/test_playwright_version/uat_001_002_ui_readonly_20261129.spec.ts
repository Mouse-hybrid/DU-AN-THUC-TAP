import { test, expect } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// UI checks supporting UAT. They do not substitute physical QR scanning or business sign-off.
test.use({ video: 'off', trace: 'off', screenshot: 'off', viewport: { width: 1366, height: 768 } });
test('UAT UI | table filters, counters and capacity warning without opening a session', async ({ page, request }) => {
  test.setTimeout(90_000);
  page.setDefaultTimeout(15_000);
  page.setDefaultNavigationTimeout(30_000);
  const base = 'http://160.191.47.17';
  const pin = process.env.S2_STAGING_PIN;
  const expected = process.env.POS_EXPECTED_COMMIT;
  const run = `UAT_UI_${new Date().toISOString().replace(/\D/g, '')}`;
  const dir = join(process.cwd(), 'evidence', 'UAT_UI');
  mkdirSync(dir, { recursive: true });
  const report: any = { run_id: run, checked_at: new Date().toISOString(),
    result: 'INCONCLUSIVE', checks: {}, business_mutations: 0,
    case_coverage: { 'UAT-POS-001': 'TABLE_UI_FILTERS_COUNTERS_NAVIGATION',
      'UAT-POS-002': 'WARNING_AND_BACK_ONLY; OPEN_CONFIRM_CLEANUP_EXCLUDED' },
    acceptance: 'QAQC reviews UI evidence; no business sign-off or full UAT-002 result generated',
    secrets_recorded: false, token_recorded: false, current_stage: 'PIN_AND_BUILD_CHECK' };
  const stage = (name: string) => { report.current_stage = name; console.log('[UAT-UI] stage=' + name); };
  let token = '', failure: unknown;
  const safe = (e: unknown) => {
    let text = String(e instanceof Error ? e.message : e);
    for (const secret of [pin, token]) if (secret) text = text.replaceAll(secret, '<REDACTED>');
    return text;
  };
  const businessWrites: string[] = [];
  async function tables() {
    const r = await request.get(base + '/api/v1/tables', { headers: { Authorization: `Bearer ${token}` } });
    expect(r.status()).toBe(200); return await r.json() as any[];
  }
  const snapshot = (rows: any[]) => rows.filter(t => /^Q3-[123]$/.test(t.code))
    .map(t => ({ id: t.id, code: t.code, status: t.status, guest_count: t.guest_count,
      opened_at: t.opened_at, current_session_id: t.current_session_id,
      current_session: t.current_session, ready_items: t.ready_items }))
    .sort((a, b) => a.code.localeCompare(b.code));
  try {
    expect(pin, 'Set S2_STAGING_PIN privately').toBeTruthy();
    expect(expected, 'Pin the full staging application SHA').toMatch(/^[a-f0-9]{40}$/);
    const v = await request.get(base + '/version'); expect(v.status()).toBe(200);
    const version = await v.json(); report.build_before = version.commit;
    expect(version.environment).toBe('staging'); expect(version.commit).toBe(expected);
    page.on('request', r => {
      const p = new URL(r.url()).pathname;
      if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(r.method()) &&
          p.startsWith('/api/v1/') && !p.startsWith('/api/v1/auth/')) businessWrites.push(r.method() + ' ' + p);
    });
    stage('OPEN_LOGIN');
    await page.goto(base + '/login', { waitUntil: 'domcontentloaded' });
    stage('FILL_LOGIN');
    await page.getByLabel('T\u00ean \u0111\u0103ng nh\u1eadp', { exact: true }).fill('qa3_waiter');
    await page.getByLabel('M\u1eadt kh\u1ea9u', { exact: true }).fill(pin!);
    const authPromise = page.waitForResponse(r => r.request().method() === 'POST' &&
      new URL(r.url()).pathname === '/api/v1/auth/login');
    stage('SUBMIT_LOGIN');
    await page.getByRole('button', { name: '\u0110\u0103ng nh\u1eadp', exact: true }).click();
    const authResponse = await authPromise; expect(authResponse.status()).toBe(200);
    const auth = await authResponse.json(); token = auth.access_token;
    expect(auth.staff?.role).toBe('WAITER'); expect(token).toBeTruthy();
    await expect(page).toHaveURL(/\/tables$/);
    stage('LOGIN_OK');
    const initial = await tables();
    const owned = initial.filter(t => /^Q3-[123]$/.test(t.code));
    expect(owned).toHaveLength(3);
    expect(owned.every(t => t.status === 'AVAILABLE'), 'Fixture must be available; do not alter another run').toBe(true);
    const source = owned.find(t => t.code === 'Q3-1');
    expect(source?.seats).toBe(4);
    const cards = page.locator('button.nova-table-card-select');
    const codes = async () => (await cards.locator('.nova-table-code').allTextContents()).map(x => x.trim()).sort();
    const allCodes = initial.map(t => t.code).sort();
    await test.step('UAT-POS-001 UI filters and counters', async () => {
      stage('TABLE_FILTERS');
      await expect(page.getByRole('heading', { name: 'S\u01a1 \u0111\u1ed3 b\u00e0n', exact: true })).toBeVisible();
      await expect.poll(codes).toEqual(allCodes);
      const stats = [ ['available', ['AVAILABLE']], ['occupied', ['OCCUPIED', 'DELAYED']],
        ['billing', ['BILLING']], ['cleaning', ['CLEANING']] ] as const;
      for (const [tone, statuses] of stats) {
        await expect(page.locator(`.nova-table-stat--${tone} > strong`))
          .toHaveText(String(initial.filter(t => (statuses as readonly string[]).includes(t.status)).length));
      }
      for (const t of owned) {
        const card = page.getByRole('button', { name: `B\u00e0n ${t.code}, Tr\u1ed1ng`, exact: true });
        await expect(card).toBeVisible();
        await expect(card).toContainText(`${t.seats} ch\u1ed7 ng\u1ed3i`);
        await expect(card.locator('..')).toHaveClass(/nova-table-card--available/);
      }
      const status = page.getByLabel('Tr\u1ea1ng th\u00e1i', { exact: true });
      const area = page.getByLabel('Khu v\u1ef1c', { exact: true });
      for (const label of ['T\u1ea7ng 1', 'S\u00e2n v\u01b0\u1eddn']) {
        const expectedCodes = initial.filter(t => t.area_name === label).map(t => t.code).sort();
        expect(expectedCodes.length, `${label} fixture must exist`).toBeGreaterThan(0);
        await area.selectOption({ label }); await expect.poll(codes).toEqual(expectedCodes);
      }
      await area.selectOption('ALL');
      for (const value of ['AVAILABLE', 'OCCUPIED', 'BILLING', 'CLEANING']) {
        await status.selectOption(value);
        const wanted = initial.filter(t => t.status === value).map(t => t.code).sort();
        await expect.poll(codes).toEqual(wanted);
        if (!wanted.length) await expect(page.getByRole('heading', { name: 'Kh\u00f4ng c\u00f3 b\u00e0n ph\u00f9 h\u1ee3p' })).toBeVisible();
      }
      await status.selectOption('ALL');
      const refreshed = page.waitForResponse(r => r.request().method() === 'GET' && new URL(r.url()).pathname === '/api/v1/tables');
      await page.getByRole('button', { name: 'L\u00e0m m\u1edbi', exact: true }).click();
      expect((await refreshed).status()).toBe(200); await expect.poll(codes).toEqual(allCodes);
      await page.locator('main').screenshot({ path: join(dir, run + '_tables.png') });
      report.checks.table_filters_counters_navigation = true;
    });
    await test.step('UAT-POS-002 inline warning and back sends no open-session POST', async () => {
      stage('CAPACITY_WARNING');
      await page.getByRole('button', { name: 'B\u00e0n Q3-1, Tr\u1ed1ng', exact: true }).click();
      await expect(page).toHaveURL(new RegExp(`/tables/${source.id}/open$`));
      await expect(page.getByLabel('B\u00e0n', { exact: true })).toHaveValue('Q3-1');
      await expect(page.getByLabel('S\u1ed1 kh\u00e1ch', { exact: true })).toHaveValue('1');
      for (let i = 0; i < 4; i++) await page.getByRole('button', { name: 'T\u0103ng s\u1ed1 kh\u00e1ch', exact: true }).click();
      await expect(page.getByLabel('S\u1ed1 kh\u00e1ch', { exact: true })).toHaveValue('5');
      const warning = page.getByTestId('over-capacity-warning');
      await expect(warning).toBeVisible();
      await expect(warning).toContainText('B\u00e0n Q3-1 c\u00f3 4 ch\u1ed7, \u0111ang m\u1edf cho 5 kh\u00e1ch.');
      await expect(warning).toContainText('V\u1eabn m\u1edf \u0111\u01b0\u1ee3c');
      await expect(page.getByRole('button', { name: 'M\u1edf b\u00e0n', exact: true })).toBeEnabled();
      await page.locator('main').screenshot({ path: join(dir, run + '_capacity_warning.png') });
      // This screen has an inline warning, not a confirmation modal. Back is its cancel action.
      await page.getByRole('link', { name: 'Quay l\u1ea1i s\u01a1 \u0111\u1ed3 b\u00e0n' }).click();
      await expect(page).toHaveURL(/\/tables$/);
      expect(snapshot(await tables())).toEqual(snapshot(initial));
      expect(businessWrites).toEqual([]);
      report.checks.capacity_warning_and_back_without_write = true;
    });
    report.result = 'PASSED_AUTOMATED_CHECKS';
  } catch (error) { failure = error; report.result = 'FAILED_AUTOMATED_CHECKS'; report.error = safe(error); }
  finally {
    report.business_mutations = businessWrites.length;
    try { const r = await request.get(base + '/version'); report.build_after = (await r.json()).commit; }
    catch { report.build_after = null; }
    report.build_stable = report.build_before === expected && report.build_after === expected;
    if (!report.build_stable) report.result = 'INCONCLUSIVE';
    else if (businessWrites.length) report.result = 'FAILED_AUTOMATED_CHECKS';
    writeFileSync(join(dir, run + '.json'), JSON.stringify(report, null, 2));
    console.log('[UAT-UI] ' + JSON.stringify(report));
  }
  if (failure) throw new Error(safe(failure));
  expect(report.build_stable).toBe(true);
  expect(report.business_mutations).toBe(0);
});
