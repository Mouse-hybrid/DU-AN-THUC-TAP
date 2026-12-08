import { chromium } from '@playwright/test';
import { createServer } from 'node:http';
import {
  readFileSync,
  writeFileSync,
  existsSync,
  statSync,
  mkdirSync,
} from 'node:fs';
import { resolve, extname, sep } from 'node:path';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';

// PWA Runtime Cache Regression.
// Production frontend + real generated Workbox SW.
// Synthetic localhost API only. No staging credentials.

const SHA =
  '55ee116d203d9738048d9078721115c3ddf353c7';

const FRONTEND =
  'D:/POS_FRONTEND_QA_55ee116d/frontend';

const DIST = resolve(FRONTEND, 'dist');

const EVIDENCE =
  'D:/POS_SYSTEM_QA/evidence/AFG_POS';

const stamp = new Date()
  .toISOString()
  .replace(/[:.]/g, '-');

mkdirSync(EVIDENCE, { recursive: true });

const output = resolve(
  EVIDENCE,
  `PWA_CACHE_REGRESSION_${stamp}.json`,
);

const cases = [
  'PWA-CACHE-001',
  'PWA-CACHE-002',
  'PWA-CACHE-003',
  'PWA-CACHE-004',
  'PWA-CACHE-005',
  'PWA-CACHE-006',
];

const report = {
  suite: 'PWA Runtime Cache Regression',
  source_sha: SHA,
  environment: 'LOCALHOST_MOCK_API',
  real_generated_service_worker: true,
  staging_business_mutations: 0,
  local_api_write_attempts: 0,
  source_stable: false,
  cleanup_complete: false,
  results: {},
};

for (const id of cases) {
  report.results[id] = {
    status: 'PENDING',
  };
}

let browser;
let context;
let page;
let server;
let origin;

let unavailable = false;
let apiRevision = 1;

const requests = new Map();

const TABLES =
  '/api/v1/tables?qa_cache_probe=1';

const IMAGE =
  '/menu-images/qa-cache-probe.png';

const sensitivePaths = [
  '/api/v1/customers',
  '/api/v1/staff',
  '/api/v1/audit-logs',
];

const fakeStaff = {
  id: '11111111-1111-4111-8111-111111111111',
  username: 'qa-local',
  full_name: 'QA Local Fixture',
  role: 'SUPERVISOR',
  outlet_id: '22222222-2222-4222-8222-222222222222',
  is_active: true,
  permissions: [
    'TABLE_LAYOUT_MANAGE',
    'AUDIT_READ',
  ],
};

function log(message) {
  console.log(`[PWA-QA] ${message}`);
}

function save() {
  writeFileSync(
    output,
    JSON.stringify(report, null, 2),
    'utf8',
  );
}

function check(condition, message) {
  assert.ok(condition, message);
}

function sourceSHA() {
  return execFileSync(
    'git',
    ['-C', FRONTEND, 'rev-parse', 'HEAD'],
    { encoding: 'utf8' },
  ).trim();
}

function sourceClean() {
  return execFileSync(
    'git',
    [
      '-C',
      FRONTEND,
      'status',
      '--porcelain',
      '--untracked-files=no',
    ],
    { encoding: 'utf8' },
  ).trim() === '';
}

function count(path) {
  return requests.get(path) || 0;
}

function delay(ms) {
  return new Promise(
    resolve => setTimeout(resolve, ms),
  );
}

async function until(
  callback,
  message,
  timeout = 12000,
) {
  const end = Date.now() + timeout;

  while (Date.now() < end) {
    if (await callback()) return;

    await delay(100);
  }

  throw new Error(message);
}

async function checkpoint(
  id,
  description,
  fn,
) {
  try {
    const details = await fn();

    report.results[id] = {
      status: 'PASS',
      description,
      details,
    };

    log(`${id} : PASS`);

  } catch (error) {
    report.results[id] = {
      status: 'FAIL',
      description,
      reason: error.message,
    };

    log(`${id} : FAIL - ${error.message}`);

  } finally {
    unavailable = false;
    save();
  }
}

// ============================================================
// 01. LOCAL MOCK HTTP SERVER
// ============================================================

function json(res, body, status = 200) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });

  res.end(JSON.stringify(body));
}

const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
};

function serve(req, res) {
  const url = new URL(
    req.url,
    'http://127.0.0.1',
  );

  const path = url.pathname + url.search;

  requests.set(path, count(path) + 1);

  // No business mutation is ever permitted.
  if (!['GET', 'HEAD'].includes(req.method)) {
    report.local_api_write_attempts++;
    return json(res, { blocked: true }, 405);
  }

  // Simulate real network connection failure.
  if (unavailable) {
    req.socket.destroy();
    return;
  }

  if (path === TABLES) {
    return json(res, {
      synthetic: true,
      revision: apiRevision,
    });
  }

  if (url.pathname === '/api/v1/auth/me') {
    return json(res, fakeStaff);
  }

  if (
    url.pathname === '/api/v1/tables' ||
    url.pathname === '/api/v1/areas'
  ) {
    return json(res, []);
  }

  if (sensitivePaths.includes(url.pathname)) {
    return json(res, {
      synthetic: true,
      sensitive_probe: true,
    });
  }

  if (url.pathname === IMAGE) {
    const icon = readFileSync(
      resolve(DIST, 'icons/pwa-192.png'),
    );

    res.writeHead(200, {
      'Content-Type': 'image/png',
      'Cache-Control': 'no-store',
    });

    res.end(icon);
    return;
  }

  if (url.pathname.startsWith('/api/')) {
    return json(res, {
      synthetic: true,
      error: 'MOCK_ROUTE_NOT_IMPLEMENTED',
    }, 404);
  }

  let file = resolve(
    DIST,
    '.' + decodeURIComponent(url.pathname),
  );

  if (
    file !== DIST &&
    !file.startsWith(DIST + sep)
  ) {
    res.writeHead(403);
    return res.end();
  }

  if (
    !existsSync(file) ||
    !statSync(file).isFile()
  ) {
    if (extname(url.pathname)) {
      res.writeHead(404);
      return res.end();
    }

    file = resolve(DIST, 'index.html');
  }

  res.writeHead(200, {
    'Content-Type':
      types[extname(file)] ||
      'application/octet-stream',

    'Cache-Control': 'no-store',
  });

  res.end(readFileSync(file));
}

// ============================================================
// 02. REAL BROWSER CACHE HELPERS
// ============================================================

async function fetchProbe(path) {
  return page.evaluate(async url => {
    try {
      const response = await fetch(url, {
        cache: 'no-store',
      });

      return {
        ok: response.ok,
        status: response.status,
        body: await response.json(),
      };

    } catch {
      return {
        ok: false,
        status: 0,
        body: null,
      };
    }
  }, path);
}

async function imageProbe() {
  return page.evaluate(async path => {
    try {
      const response = await fetch(path, {
        cache: 'no-store',
      });

      return {
        status: response.status,
        bytes: (
          await response.arrayBuffer()
        ).byteLength,
      };

    } catch {
      return { status: 0, bytes: 0 };
    }
  }, IMAGE);
}

async function cacheHas(name, path) {
  return page.evaluate(
    async ({ name, path }) => {
      if (!(await caches.has(name))) {
        return false;
      }

      const cache = await caches.open(name);

      return Boolean(
        await cache.match(
          new URL(path, location.origin),
        ),
      );
    },
    { name, path },
  );
}

async function cachedRevision() {
  return page.evaluate(async path => {
    if (!(await caches.has('nova-api'))) {
      return null;
    }

    const cache = await caches.open(
      'nova-api',
    );

    const response = await cache.match(
      new URL(path, location.origin),
    );

    if (!response) return null;

    return (await response.json()).revision;
  }, TABLES);
}

async function cachedAnywhere(path) {
  return page.evaluate(async path => {
    const target = new URL(
      path,
      location.origin,
    ).href;

    for (const name of await caches.keys()) {
      const cache = await caches.open(name);
      const keys = await cache.keys();

      if (keys.some(
        req => req.url === target,
      )) {
        return true;
      }
    }

    return false;
  }, path);
}

// ============================================================
// 03. EXECUTE ALL SIX CHECKPOINTS
// ============================================================

try {
  check(
    sourceSHA() === SHA,
    'BLOCKED_SOURCE_SHA_MISMATCH',
  );

  check(
    sourceClean(),
    'BLOCKED_TRACKED_SOURCE_MODIFIED',
  );

  for (const file of [
    'index.html',
    'sw.js',
    'registerSW.js',
    'manifest.webmanifest',
    'icons/pwa-192.png',
  ]) {
    check(
      existsSync(resolve(DIST, file)),
      `BLOCKED_MISSING_ARTIFACT: ${file}`,
    );
  }

  log('Production artifact preflight OK');

  server = createServer(serve);

  await new Promise(
    (resolve, reject) => {
      server.once('error', reject);

      server.listen(
        0,
        '127.0.0.1',
        resolve,
      );
    },
  );

  origin =
    `http://127.0.0.1:${server.address().port}`;

  log(`Local mock server: ${origin}`);

  browser = await chromium.launch({
    headless: true,
  });

  context = await browser.newContext({
    serviceWorkers: 'allow',
  });

  page = await context.newPage();

  page.setDefaultTimeout(12000);

  await page.goto(`${origin}/login`);

  await page.evaluate(
    () => navigator.serviceWorker.ready
      .then(() => true),
  );

  if (
    !await page.evaluate(
      () => Boolean(
        navigator.serviceWorker.controller,
      ),
    )
  ) {
    await page.reload();
  }

  await until(
    () => page.evaluate(
      () => Boolean(
        navigator.serviceWorker.controller,
      ),
    ),
    'BLOCKED_SERVICE_WORKER_NOT_CONTROLLING',
  );

  log('Real Service Worker active and controlling');

  // ----------------------------------------------------------
  // CACHE-001: App Shell during network failure
  // ----------------------------------------------------------

  await checkpoint(
    'PWA-CACHE-001',
    'Offline App Shell from precache',
    async () => {
      unavailable = true;

      const response = await page.goto(
        `${origin}/login?qa_shell=1`,
        { timeout: 15000 },
      );

      check(
        response?.status() === 200,
        'Offline navigation did not return 200',
      );

      check(
        response.fromServiceWorker(),
        'Navigation not served by Service Worker',
      );

      await until(
        () => page.locator('#root')
          .evaluate(el =>
            el.childElementCount > 0,
          ),
        'Offline App Shell did not render',
      );

      return {
        status: 200,
        from_service_worker: true,
        app_rendered: true,
      };
    },
  );

  // ----------------------------------------------------------
  // CACHE-002: NetworkFirst fresh response
  // ----------------------------------------------------------

  await checkpoint(
    'PWA-CACHE-002',
    'NetworkFirst retrieves newer API data',
    async () => {
      apiRevision = 1;

      const first = await fetchProbe(TABLES);

      check(
        first.ok &&
        first.body?.revision === 1,
        'First API response mismatch',
      );

      await until(
        async () =>
          await cachedRevision() === 1,
        'Revision 1 not cached',
      );

      apiRevision = 2;

      const before = count(TABLES);

      const second = await fetchProbe(TABLES);

      check(
        second.ok &&
        second.body?.revision === 2,
        'NetworkFirst returned stale revision',
      );

      check(
        count(TABLES) > before,
        'No network request observed',
      );

      await until(
        async () =>
          await cachedRevision() === 2,
        'Cache not updated to revision 2',
      );

      return {
        first_revision: 1,
        fresh_revision: 2,
        network_verified: true,
      };
    },
  );

  // ----------------------------------------------------------
  // CACHE-003: Network failure fallback
  // ----------------------------------------------------------

  if (
    report.results['PWA-CACHE-002'].status
      === 'PASS'
  ) {
    await checkpoint(
      'PWA-CACHE-003',
      'GET fallback when network fails',
      async () => {
        unavailable = true;

        const result =
          await fetchProbe(TABLES);

        check(
          result.ok &&
          result.body?.revision === 2,
          'Cached GET fallback mismatch',
        );

        return {
          cached_revision: 2,
          network_unavailable: true,
        };
      },
    );

  } else {
    report.results['PWA-CACHE-003'] = {
      status: 'BLOCKED',
      reason: 'CACHE-002 prerequisite failed',
    };
  }

  // ----------------------------------------------------------
  // CACHE-004: Menu image CacheFirst
  // ----------------------------------------------------------

  await checkpoint(
    'PWA-CACHE-004',
    'Menu Image CacheFirst',
    async () => {
      const first = await imageProbe();

      check(
        first.status === 200 &&
        first.bytes > 0,
        'Image fetch failed',
      );

      await until(
        () => cacheHas(
          'nova-menu-images',
          IMAGE,
        ),
        'Image missing from runtime cache',
      );

      const before = count(IMAGE);

      const second = await imageProbe();

      check(
        second.status === 200 &&
        second.bytes === first.bytes,
        'Cached image mismatch',
      );

      check(
        count(IMAGE) === before,
        'CacheFirst unexpectedly used network',
      );

      unavailable = true;

      const offline = await imageProbe();

      check(
        offline.status === 200 &&
        offline.bytes === first.bytes,
        'Offline cached image unavailable',
      );

      return {
        image_bytes: first.bytes,
        repeated_network_requests: 0,
        offline_image_available: true,
      };
    },
  );

  // ----------------------------------------------------------
  // CACHE-005: Sensitive endpoint exclusions
  // ----------------------------------------------------------

  await checkpoint(
    'PWA-CACHE-005',
    'Sensitive API responses excluded',
    async () => {
      for (const path of sensitivePaths) {
        const result = await fetchProbe(path);

        check(
          result.status === 200 &&
          result.body?.sensitive_probe,
          `Synthetic probe unavailable: ${path}`,
        );
      }

      await delay(500);

      for (const path of sensitivePaths) {
        check(
          !await cachedAnywhere(path),
          `Sensitive response cached: ${path}`,
        );
      }

      unavailable = true;

      for (const path of sensitivePaths) {
        const result = await fetchProbe(path);

        check(
          !result.ok,
          `Sensitive response served offline: ${path}`,
        );
      }

      return {
        endpoints_checked: sensitivePaths,
        cached_sensitive_responses: 0,
      };
    },
  );

  // ----------------------------------------------------------
  // CACHE-006: Actual frontend logout behavior
  // ----------------------------------------------------------

  await checkpoint(
    'PWA-CACHE-006',
    'Logout deletes auth and API cache',
    async () => {
      // Only synthetic localhost credentials.
      // Seed a fake session, not a real token.

      await page.evaluate(staff => {
        const token = 'QA-LOCAL-SYNTHETIC-TOKEN';

        localStorage.setItem(
          'pos_auth',
          JSON.stringify({
            accessToken: token,
            expiresAt: Date.now() + 3600000,
            staff,
          }),
        );

        localStorage.setItem(
          'pos_permissions',
          JSON.stringify({
            token,
            permissions: staff.permissions,
          }),
        );
      }, fakeStaff);

      await page.goto(
        `${origin}/admin/layout`,
      );

      const logout = page.getByRole(
        'button',
        {
          name: 'Đăng xuất',
          exact: true,
        },
      );

      await logout.waitFor({
        state: 'visible',
      });

      const warm = await fetchProbe(TABLES);

      check(
        warm.ok,
        'Unable to warm API cache',
      );

      await until(
        () => cacheHas('nova-api', TABLES),
        'API cache not populated before logout',
      );

      await logout.click();

      await page.waitForURL(
        url => url.pathname === '/login',
      );

      await until(
        () => page.evaluate(async () =>
          localStorage.getItem(
            'pos_auth',
          ) === null &&
          localStorage.getItem(
            'pos_permissions',
          ) === null &&
          !(await caches.has('nova-api')),
        ),
        'Logout did not clear auth/API cache',
      );

      await delay(1000);

      check(
        await page.evaluate(
          async () =>
            !(await caches.has('nova-api')),
        ),
        'API cache recreated after logout',
      );

      return {
        auth_cleared: true,
        permissions_cleared: true,
        api_cache_deleted: true,
        redirected_to_login: true,
      };
    },
  );

} catch (error) {
  report.runner_error = error.message;

  log(`RUNNER ERROR: ${error.message}`);

  for (const id of cases) {
    if (
      report.results[id].status === 'PENDING'
    ) {
      report.results[id] = {
        status: 'BLOCKED',
        reason: 'Runner prerequisite failed',
      };
    }
  }

} finally {
  unavailable = false;

  try {
    await context?.close();
    await browser?.close();

    if (server) {
      server.closeAllConnections();

      await new Promise(
        resolve => server.close(resolve),
      );
    }

    report.cleanup_complete = true;

  } catch {
    report.cleanup_complete = false;
  }

  try {
    report.source_stable =
      sourceSHA() === SHA &&
      sourceClean();

  } catch {
    report.source_stable = false;
  }

  const statuses = Object.values(
    report.results,
  ).map(row => row.status);

  report.summary = {
    passed: statuses.filter(
      s => s === 'PASS',
    ).length,

    failed: statuses.filter(
      s => s === 'FAIL',
    ).length,

    blocked: statuses.filter(
      s => s === 'BLOCKED',
    ).length,

    pending: statuses.filter(
      s => s === 'PENDING',
    ).length,
  };

  report.accepted =
    report.summary.passed === cases.length &&
    report.source_stable &&
    report.cleanup_complete &&
    report.local_api_write_attempts === 0;

  save();

  console.log('');
  console.log('===== PWA CACHE RESULT =====');

  for (const id of cases) {
    console.log(
      `${id} : ${report.results[id].status}`,
    );
  }

  console.log(
    'PASS:', report.summary.passed + '/6',
  );

  console.log(
    'FAIL:', report.summary.failed,
  );

  console.log(
    'BLOCKED:', report.summary.blocked,
  );

  console.log(
    'Local API write attempts:',
    report.local_api_write_attempts,
  );

  console.log(
    'Staging business mutations: 0',
  );

  console.log(
    'Source stable:', report.source_stable,
  );

  console.log(
    'Cleanup:', report.cleanup_complete,
  );

  console.log(
    'Accepted:', report.accepted,
  );

  console.log(
    'Evidence:', output,
  );

  process.exitCode =
    report.accepted ? 0 : 1;
}
