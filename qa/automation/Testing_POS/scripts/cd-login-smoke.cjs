const { chromium, expect } = require('@playwright/test');
const assert = require('node:assert/strict');

const base = 'https://staging.novapos.io.vn';
const expected = '9aedf44e5e74bae513e1ff87cd7f7715adfce75f';
async function version() {
  const response = await fetch(base + '/version', { redirect: 'error', signal: AbortSignal.timeout(10000) });
  assert.equal(response.status, 200);
  const build = await response.json();
  assert.equal(build.environment, 'staging');
  assert.equal(build.commit, expected);
}
async function run() {
  await version();
  assert.ok(process.env.S2_STAGING_PIN);
  const browser = await chromium.launch();
  try {
    for (const [role, path] of [['waiter','/tables'], ['kitchen','/kitchen'], ['cashier','/cashier']]) {
      const username = 'qa3_' + role;
      const ctx = await browser.newContext({ baseURL: base, serviceWorkers: 'block' });
      let logins = 0, unexpectedWrites = 0;
      try {
        await ctx.route('**/*', async route => {
          const req = route.request(), url = new URL(req.url());
          if (url.origin !== base) return route.abort();
          if (['GET','HEAD','OPTIONS'].includes(req.method())) return route.continue();
          if (req.method() === 'POST' && url.pathname === '/api/v1/auth/login' && !url.search && !logins) {
            const body = req.postDataJSON();
            if (body?.username === username && body.password === process.env.S2_STAGING_PIN && Object.keys(body).length === 2) {
              logins++;
              return route.continue();
            }
          }
          unexpectedWrites++;
          return route.abort();
        });
        const page = await ctx.newPage();
        await page.goto('/login', {waitUntil:'domcontentloaded'});
        await page.getByLabel('Tên đăng nhập', {exact:true}).fill(username);
        await page.getByLabel('Mật khẩu', {exact:true}).fill(process.env.S2_STAGING_PIN);
        const receipt = page.waitForResponse(r => r.url() === base + '/api/v1/auth/login' && r.request().method() === 'POST');
        await page.getByRole('button',{name:'Đăng nhập',exact:true}).click();
        const res = await receipt;
        assert.equal(res.status(),200);
        const {staff} = await res.json();
        assert.equal(staff.username, username);
        assert.equal(staff.outlet_id, 'bf3373d1-afba-406a-8b5c-edbe5b076a67');
        assert.equal(staff.role, role.toUpperCase());
        await expect(page).toHaveURL(new URL(path, base).href, {timeout:15000});
        assert.equal(logins,1);
        assert.equal(unexpectedWrites,0);
        console.log(role, path, 'PASS');
      } finally { await ctx.close(); }
    }
  } finally { await browser.close(); await version(); }
  console.log('CD login retest only, SHA stable:', expected);
}
run().catch(e => { console.error('CD login check failed:', e.name, e.code || 'CHECK'); process.exitCode = 1; });
