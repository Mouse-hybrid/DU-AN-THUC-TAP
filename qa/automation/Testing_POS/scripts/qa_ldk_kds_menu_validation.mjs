import { chromium, request, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const BASE = 'https://staging.novapos.io.vn';
const SHA = '4fc4d7ae2e024ed296508e7e53b092e4d3c16955';
const OUTLET = 'bf3373d1-afba-406a-8b5c-edbe5b076a67';
const STAFF = '250ddb13-ee22-4f92-8546-70980e17ac29';

const DIR = 'D:/POS_SYSTEM_QA/evidence/AFG_POS';
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const prefix = `LDK_KDS_MENU_VALIDATION_${stamp}`;
const output = resolve(DIR, `${prefix}.json`);

mkdirSync(DIR, { recursive: true });

const report = {
  suite: 'LDK-02C Menu UI Validation',
  testcase: 'QA-KDS-002',
  environment: 'STAGING',
  expected_sha: SHA,
  invalid_results: [],
  valid_results: [],
  screenshots: [],
  browser_write_attempts: 0,
  forwarded_business_writes: 0,
  menu_unchanged: false,
  build_stable: false,
  cleanup: 'NOT_REQUIRED',
  verdict: 'BLOCKED',
  accepted: false,
};

let api;
let browser;
let context;
let page;
let token;
let baseline;

function save() {
  writeFileSync(output, JSON.stringify(report, null, 2));
}

function check(ok, reason) {
  if (!ok) throw new Error(reason);
}

async function get(path) {
  const response = await api.get(path, {
    headers: {
      'Cache-Control': 'no-cache',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    maxRedirects: 0,
    maxRetries: 0,
    timeout: 20000,
  });

  check(
    response.status() === 200,
    `GET_HTTP_${response.status()}`,
  );

  return response.json();
}

async function build() {
  const version = await get('/version');

  check(
    version.commit === SHA &&
    version.environment === 'staging',
    'BLOCKED_BUILD_CHANGED',
  );

  return version.commit;
}

async function menuSnapshot() {
  const rows = await get('/api/v1/menu?available_only=false');

  check(Array.isArray(rows), 'INVALID_MENU_RESPONSE');

  return JSON.stringify(
    rows.sort((a, b) => a.id.localeCompare(b.id)),
  );
}

async function screenshot(name) {
  const filename = `${prefix}_${name}.png`;

  await page.locator('#nova-item-form').screenshot({
    path: resolve(DIR, filename),
    animations: 'disabled',
  });

  report.screenshots.push(filename);
  save();
}

try {
  check(
    process.env.LDK_QA_USERNAME === 'qa3_admin' &&
    process.env.LDK_QA_PASSWORD,
    'BLOCKED_CREDENTIALS',
  );

  api = await request.newContext({
    baseURL: BASE,
    timeout: 20000,
  });

  report.build_before = await build();

  check(
    (await get('/health')).status === 'ok',
    'BLOCKED_HEALTH',
  );

  const login = await api.post('/api/v1/auth/login', {
    data: {
      username: process.env.LDK_QA_USERNAME,
      password: process.env.LDK_QA_PASSWORD,
    },
    maxRedirects: 0,
    maxRetries: 0,
  });

  check(
    login.status() === 200,
    `BLOCKED_LOGIN_HTTP_${login.status()}`,
  );

  const auth = await login.json();
  token = auth.access_token;

  check(
    typeof token === 'string' &&
    token.length > 0 &&
    Number.isFinite(auth.expires_in_minutes) &&
    auth.expires_in_minutes > 0,
    'BLOCKED_AUTH_RESPONSE',
  );

  const profile = await get('/api/v1/auth/me');

  check(
    profile.id === STAFF &&
    profile.username === 'qa3_admin' &&
    profile.outlet_id === OUTLET &&
    profile.role === 'SUPERVISOR' &&
    auth.staff?.id === STAFF &&
    Array.isArray(profile.permissions) &&
    profile.permissions.includes('MENU_WRITE'),
    'BLOCKED_ROLE_OR_PERMISSION',
  );

  baseline = await menuSnapshot();

  browser = await chromium.launch({
    headless: false,
  });

  context = await browser.newContext({
    serviceWorkers: 'block',
    viewport: {
      width: 1440,
      height: 1000,
    },
  });

  // Browser guard: no business mutation can be forwarded.
  await context.route('**/*', async route => {
    const req = route.request();
    const url = new URL(req.url());
    const method = req.method();

    if (
      url.origin === BASE &&
      ['GET', 'HEAD', 'OPTIONS'].includes(method)
    ) {
      return route.continue();
    }

    if (!['GET', 'HEAD', 'OPTIONS'].includes(method)) {
      report.browser_write_attempts++;
      save();
    }

    return route.abort();
  });

  // Prevent realtime client messages from leaving the browser.
  check(
    typeof context.routeWebSocket === 'function',
    'BLOCKED_WEBSOCKET_GUARD_UNAVAILABLE',
  );

  await context.routeWebSocket('**/*', ws => ws.close());

  await context.addInitScript(
    ({ base, authData, permissions }) => {
      if (location.origin !== base) return;

      localStorage.setItem(
        'pos_auth',
        JSON.stringify(authData),
      );

      localStorage.setItem(
        'pos_permissions',
        JSON.stringify({
          token: authData.accessToken,
          permissions,
        }),
      );
    },
    {
      base: BASE,
      authData: {
        accessToken: token,
        expiresAt:
          Date.now() + auth.expires_in_minutes * 60000,
        staff: auth.staff,
      },
      permissions: profile.permissions,
    },
  );

  page = await context.newPage();

  await page.goto(
    `${BASE}/admin/menu/new`,
    { waitUntil: 'domcontentloaded' },
  );

  const form = page.locator('#nova-item-form');
  const prep = page.locator('#nova-item-prep');
  const name = page.locator('#nova-item-name');
  const price = page.locator('#nova-item-price');

  const submit = page.locator(
    'button[type="submit"][form="nova-item-form"]',
  );

  const errorText = form.getByText(
    /1.*240/,
    { exact: false },
  ).filter({
    hasText: '240',
  });

  const prepError = form.locator('.nova-field-error')
    .filter({ hasText: /1.*240/ });

  await expect(form).toBeVisible({ timeout: 15000 });
  await expect(prep).toHaveValue('10');

  report.default_minutes = 10;

  // Other required inputs are valid, isolating prep validation.
  await name.fill(`LDK-VALIDATION-${randomUUID().slice(0, 8)}`);
  await price.fill('10000');

  const invalid = [
    ['empty', ''],
    ['zero', '0'],
    ['negative', '-1'],
    ['alphabetic', 'abc'],
    ['fraction', '1.5'],
    ['above-max', '241'],
  ];

  for (const [label, value] of invalid) {
    await prep.fill(value);

    const before = report.browser_write_attempts;

    await submit.click();

    await expect(prep).toHaveAttribute(
      'aria-invalid',
      'true',
    );

    await expect(prepError).toBeVisible();

    await expect(name).toHaveAttribute(
      'aria-invalid',
      'false',
    );

    await expect(price).toHaveAttribute(
      'aria-invalid',
      'false',
    );

    await expect(page).toHaveURL(
      `${BASE}/admin/menu/new`,
    );

    await page.waitForTimeout(300);

    check(
      report.browser_write_attempts === before,
      'INVALID_INPUT_TRIGGERED_WRITE',
    );

    report.invalid_results.push({
      label,
      value,
      validation_visible: true,
      write_attempts: 0,
      verdict: 'PASS',
    });

    console.log(`INVALID ${label}: PASS`);
    save();

    if (label === 'above-max') {
      await screenshot('INVALID_241');
    }
  }

  // Do not submit valid values on the real staging page.
  for (const minutes of [1, 15, 34, 239, 240]) {
    await prep.fill(String(minutes));

    await expect(prep).toHaveValue(String(minutes));

    await expect(prep).toHaveAttribute(
      'aria-invalid',
      'false',
    );

    await expect(prepError).toHaveCount(0);

    report.valid_results.push({
      minutes,
      validation_cleared: true,
      submitted: false,
      verdict: 'PASS',
    });

    console.log(`VALID ${minutes}: PASS`);
    save();
  }

  await screenshot('VALID_240');

  // Close the browser to discard the unsaved form.
  await context.close();
  context = null;

  await browser.close();
  browser = null;

  report.form_discarded = true;

  report.menu_unchanged =
    await menuSnapshot() === baseline;

  report.build_after = await build();

  report.build_stable =
    report.build_before === SHA &&
    report.build_after === SHA;

  report.accepted =
    report.invalid_results.length === 6 &&
    report.valid_results.length === 5 &&
    report.default_minutes === 10 &&
    report.browser_write_attempts === 0 &&
    report.forwarded_business_writes === 0 &&
    report.menu_unchanged &&
    report.form_discarded &&
    report.build_stable &&
    report.screenshots.length === 2;

  report.verdict = report.accepted
    ? 'PASS_CANDIDATE'
    : 'BLOCKED';

} catch (error) {
  const message = String(error.message || '');

  report.failure_reason =
    /^[A-Z0-9_]+$/.test(message)
      ? message
      : 'UI_ASSERTION_OR_RUNNER_ERROR';

  console.log('Execution stopped:', report.failure_reason);

} finally {
  if (context) {
    await context.close().catch(() => {});
  }

  if (browser) {
    await browser.close().catch(() => {});
  }

  if (api) {
    await api.dispose().catch(() => {});
  }

  save();

  console.log('');
  console.log('===== LDK-02C MENU UI VALIDATION RESULT =====');
  console.log('QA-KDS-002:', report.verdict);

  console.log(
    'Invalid inputs:',
    `${report.invalid_results.length}/6`,
  );

  console.log(
    'Valid inputs:',
    `${report.valid_results.length}/5`,
  );

  console.log('Default minutes:', report.default_minutes);
  console.log('Browser write attempts:', report.browser_write_attempts);
  console.log('Forwarded business writes:', report.forwarded_business_writes);
  console.log('Menu unchanged:', report.menu_unchanged);
  console.log('Unsaved form discarded:', report.form_discarded ?? false);
  console.log('Build stable:', report.build_stable);
  console.log('Screenshots:', report.screenshots.length);
  console.log('Cleanup:', report.cleanup);
  console.log('Failure reason:', report.failure_reason || 'NONE');
  console.log('Accepted:', report.accepted);
  console.log('Evidence:', output);

  process.exitCode = report.accepted ? 0 : 1;
}
