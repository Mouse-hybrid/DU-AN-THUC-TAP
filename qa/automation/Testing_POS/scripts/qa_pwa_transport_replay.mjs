import { chromium } from '@playwright/test';
import { createServer } from 'node:http';
import { randomUUID, createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const EVIDENCE = 'D:/POS_SYSTEM_QA/evidence/AFG_POS';

const stamp = new Date()
  .toISOString()
  .replace(/[:.]/g, '-');

mkdirSync(EVIDENCE, { recursive: true });

const output = resolve(
  EVIDENCE,
  `PWA_TRANSPORT_REPLAY_${stamp}.json`,
);

const PATH = '/qa-transport-probe';

const scenarios = [
  {
    id: 'TR-001',
    connection: 'WARM',
    fault: 'PRE_HEADERS',
  },
  {
    id: 'TR-002',
    connection: 'FRESH',
    fault: 'PRE_HEADERS',
  },
  {
    id: 'TR-003',
    connection: 'WARM',
    fault: 'BODY_TRUNCATION',
  },
];

const report = {
  suite: 'Chromium HTTP Transport Replay Investigation',
  environment: 'LOCALHOST_STANDALONE_FETCH',
  product_application_loaded: false,
  service_worker: 'blocked',
  trials_per_scenario: 3,
  staging_business_mutations: 0,
  unexpected_writes: 0,
  trials: [],
};

const delay = ms =>
  new Promise(resolve => setTimeout(resolve, ms));

function save() {
  writeFileSync(
    output,
    JSON.stringify(report, null, 2),
    'utf8',
  );
}

function log(message) {
  console.log(`[TRANSPORT-QA] ${message}`);
}

function hash(body) {
  return createHash('sha256')
    .update(body)
    .digest('hex');
}

async function until(fn, timeout = 3000) {
  const deadline = Date.now() + timeout;

  while (Date.now() < deadline) {
    if (fn()) return true;
    await delay(25);
  }

  return false;
}

async function runTrial(browser, scenario, number) {
  const trial = {
    scenario: scenario.id,
    trial: number,
    connection: scenario.connection,
    fault: scenario.fault,
    fetch_calls: null,
    browser_patch_events: 0,
    server_patch_attempts: 0,
    mock_commits: 0,
    first_patch_reused_socket: null,
    warm_socket_reused: null,
    headers_observed: false,
    fault_injected: false,
    duplicate_payload_identical: null,
    duplicate_key_identical: null,
    browser_result: null,
    service_worker_controlled: null,
    unexpected_writes: 0,
    cleanup: false,
    requests: [],
    verdict: 'BLOCKED',
  };

  let server;
  let context;
  let page;

  const sockets = new Set();
  const socketIds = new WeakMap();
  const requestCounts = new Map();

  let nextSocketId = 0;
  let warmSocket = null;
  let firstHash = null;
  let firstKey = null;
  let serverError = false;

  const probeId = randomUUID();

  const payload = JSON.stringify({
    pos_x: 2,
    pos_y: 3,
  });

  const expectedHash = hash(payload);

  function getSocketId(socket) {
    if (!socketIds.has(socket)) {
      socketIds.set(socket, ++nextSocketId);
    }

    return socketIds.get(socket);
  }

  function json(res, value, status = 200) {
    res.writeHead(status, {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      ...(scenario.connection === 'FRESH'
        ? { Connection: 'close' }
        : {}),
    });

    res.end(JSON.stringify(value));
  }

  async function handle(req, res) {
    const url = new URL(
      req.url,
      'http://127.0.0.1',
    );

    const socketId = getSocketId(req.socket);

    const previousRequests =
      requestCounts.get(socketId) || 0;

    requestCounts.set(
      socketId,
      previousRequests + 1,
    );

    if (
      req.method === 'GET' &&
      url.pathname === '/'
    ) {
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'Content-Security-Policy':
          "default-src 'none'; connect-src 'self'",
        ...(scenario.connection === 'FRESH'
          ? { Connection: 'close' }
          : {}),
      });

      return res.end(
        '<!doctype html><title>Local transport probe</title>',
      );
    }

    if (
      req.method === 'GET' &&
      url.pathname === '/warmup'
    ) {
      warmSocket = socketId;

      return json(res, { ready: true });
    }

    if (
      req.method === 'PATCH' &&
      url.pathname === PATH
    ) {
      const chunks = [];

      for await (const chunk of req) {
        chunks.push(chunk);
      }

      const body = Buffer.concat(chunks);
      const bodyHash = hash(body);

      const key = req.headers['idempotency-key'];

      trial.server_patch_attempts++;

      trial.requests.push({
        attempt: trial.server_patch_attempts,
        timestamp: new Date().toISOString(),
        socket_id: socketId,
        socket_previous_requests: previousRequests,
        body_hash: bodyHash,
        expected_probe_key: key === probeId,
      });

      if (trial.server_patch_attempts > 1) {
        trial.duplicate_payload_identical =
          bodyHash === firstHash &&
          trial.duplicate_payload_identical !== false;

        trial.duplicate_key_identical =
          key === firstKey &&
          trial.duplicate_key_identical !== false;

        // Never commit a duplicate request.
        return json(
          res,
          { detail: 'Duplicate probe rejected' },
          409,
        );
      }

      firstHash = bodyHash;
      firstKey = key;

      trial.first_patch_reused_socket =
        previousRequests > 0;

      trial.warm_socket_reused =
        warmSocket !== null &&
        socketId === warmSocket;

      if (
        bodyHash !== expectedHash ||
        key !== probeId
      ) {
        serverError = true;

        return json(
          res,
          { detail: 'Invalid probe request' },
          400,
        );
      }

      // Exactly one synthetic in-memory commit.
      trial.mock_commits++;

      if (scenario.fault === 'PRE_HEADERS') {
        trial.fault_injected = true;

        // Same failure mechanism as Recovery V1.
        req.socket.destroy();

        return;
      }

      // Positive control: response body truncation.
      const fullBody = Buffer.from(
        JSON.stringify({
          committed: true,
          pos_x: 2,
          pos_y: 3,
        }),
      );

      res.writeHead(200, {
        'Content-Type': 'application/json',
        'Content-Length': fullBody.length,
        'Cache-Control': 'no-store',
        Connection: 'close',
      });

      res.flushHeaders();
      res.write(fullBody.subarray(0, 10));

      const observed = await until(
        () => trial.headers_observed,
      );

      if (!observed) {
        serverError = true;
      }

      await delay(100);

      trial.fault_injected = true;

      res.destroy();

      return;
    }

    if (!['GET', 'HEAD'].includes(req.method)) {
      trial.unexpected_writes++;

      return json(
        res,
        { detail: 'Unexpected write blocked' },
        405,
      );
    }

    return json(res, { detail: 'Not found' }, 404);
  }

  try {
    server = createServer((req, res) => {
      handle(req, res).catch(() => {
        serverError = true;
        res.destroy();
      });
    });

    server.keepAliveTimeout = 20000;

    server.on('connection', socket => {
      sockets.add(socket);

      socket.on('close', () => {
        sockets.delete(socket);
      });
    });

    server.on('upgrade', (req, socket) => {
      socket.destroy();
    });

    await new Promise((resolve, reject) => {
      server.once('error', reject);

      server.listen(0, '127.0.0.1', resolve);
    });

    const origin =
      `http://127.0.0.1:${server.address().port}`;

    context = await browser.newContext({
      serviceWorkers: 'block',
    });

    page = await context.newPage();

    page.on('request', req => {
      if (
        req.url() === origin + PATH &&
        req.method() === 'PATCH'
      ) {
        trial.browser_patch_events++;
      }
    });

    page.on('response', response => {
      if (
        response.url() === origin + PATH &&
        response.request().method() === 'PATCH' &&
        response.status() === 200
      ) {
        trial.headers_observed = true;
      }
    });

    await page.goto(origin);

    trial.service_worker_controlled =
      await page.evaluate(
        () => Boolean(
          navigator.serviceWorker?.controller,
        ),
      );

    // Explicit warm-up of the HTTP connection.
    if (scenario.connection === 'WARM') {
      await page.evaluate(async () => {
        const response = await fetch('/warmup', {
          cache: 'no-store',
        });

        await response.json();
      });
    }

    const browserResult = await page.evaluate(
      async ({ path, key, body }) => {
        let calls = 0;

        const controller = new AbortController();

        const timer = setTimeout(
          () => controller.abort(),
          8000,
        );

        try {
          calls++;

          // Exactly one application-level fetch.
          // No retry loop, React, API client or outbox.
          const response = await fetch(path, {
            method: 'PATCH',
            headers: {
              'Content-Type': 'application/json',
              'Idempotency-Key': key,
            },
            body,
            cache: 'no-store',
            signal: controller.signal,
          });

          try {
            await response.text();

            return {
              calls,
              response_status: response.status,
              body_received: true,
            };

          } catch (error) {
            return {
              calls,
              response_status: response.status,
              body_received: false,
              error_name: error.name,
            };
          }

        } catch (error) {
          return {
            calls,
            response_status: null,
            body_received: false,
            error_name: error.name,
          };

        } finally {
          clearTimeout(timer);
        }
      },
      {
        path: PATH,
        key: probeId,
        body: payload,
      },
    );

    trial.browser_result = browserResult;
    trial.fetch_calls = browserResult.calls;

    await delay(500);

    const connectionValid =
      scenario.connection === 'WARM'
        ? trial.first_patch_reused_socket === true
        : trial.first_patch_reused_socket === false;

    const faultValid =
      trial.fault_injected &&
      (
        scenario.fault !== 'BODY_TRUNCATION' ||
        trial.headers_observed
      );

    const valid =
      !serverError &&
      connectionValid &&
      faultValid &&
      trial.fetch_calls === 1 &&
      trial.browser_patch_events >= 1 &&
      trial.server_patch_attempts >= 1 &&
      trial.mock_commits === 1 &&
      trial.service_worker_controlled === false &&
      trial.unexpected_writes === 0;

    if (!valid) {
      trial.verdict = 'BLOCKED';

      trial.reason =
        'Transport or fault precondition not established';

    } else if (
      trial.server_patch_attempts > 1
    ) {
      if (
        trial.duplicate_payload_identical &&
        trial.duplicate_key_identical
      ) {
        trial.verdict = 'REPLAY_OBSERVED';

      } else {
        trial.verdict = 'BLOCKED';

        trial.reason =
          'Duplicate request identity mismatch';
      }

    } else {
      trial.verdict = 'NO_REPLAY_OBSERVED';
    }

  } catch (error) {
    trial.verdict = 'BLOCKED';
    trial.reason = error.message;

  } finally {
    try {
      await context?.close();

      for (const socket of sockets) {
        socket.destroy();
      }

      if (server?.listening) {
        await new Promise(resolve =>
          server.close(resolve),
        );
      }

      trial.cleanup = true;

    } catch {
      trial.cleanup = false;
    }

    if (!trial.cleanup) {
      trial.verdict = 'BLOCKED';
      trial.reason = 'Cleanup incomplete';
    }

    report.unexpected_writes +=
      trial.unexpected_writes;

    report.trials.push(trial);

    log(
      `${scenario.id} #${number}: ${trial.verdict}` +
      ` | fetch=${trial.fetch_calls}` +
      ` | browser=${trial.browser_patch_events}` +
      ` | server=${trial.server_patch_attempts}` +
      ` | commit=${trial.mock_commits}` +
      ` | reused=${trial.first_patch_reused_socket}` +
      ` | headers=${trial.headers_observed}`,
    );

    save();
  }
}

let browser;

try {
  browser = await chromium.launch({
    headless: true,
  });

  report.chromium_version = browser.version();

  log(`Chromium: ${report.chromium_version}`);

  for (const scenario of scenarios) {
    for (let n = 1; n <= 3; n++) {
      await runTrial(browser, scenario, n);
    }
  }

} catch (error) {
  report.execution_error = error.message;

} finally {
  try {
    await browser?.close();

    report.browser_cleanup = true;

  } catch {
    report.browser_cleanup = false;
  }

  report.summary = scenarios.map(scenario => {
    const rows = report.trials.filter(
      row => row.scenario === scenario.id,
    );

    return {
      scenario: scenario.id,
      connection: scenario.connection,
      fault: scenario.fault,
      replay: rows.filter(
        row => row.verdict === 'REPLAY_OBSERVED',
      ).length,
      no_replay: rows.filter(
        row => row.verdict === 'NO_REPLAY_OBSERVED',
      ).length,
      blocked: rows.filter(
        row => row.verdict === 'BLOCKED',
      ).length,
    };
  });

  report.transport_replay_independently_observed =
    report.trials.some(
      row => row.verdict === 'REPLAY_OBSERVED',
    );

  report.accepted =
    report.trials.length === 9 &&
    report.trials.every(
      row =>
        row.verdict !== 'BLOCKED' &&
        row.cleanup,
    ) &&
    report.unexpected_writes === 0 &&
    report.browser_cleanup;

  save();

  console.log('');
  console.log('===== PWA TRANSPORT REPLAY RESULT =====');

  for (const row of report.summary) {
    console.log(
      `${row.scenario}: ${row.connection}` +
      ` / ${row.fault}` +
      ` | REPLAY=${row.replay}` +
      ` | NO_REPLAY=${row.no_replay}` +
      ` | BLOCKED=${row.blocked}`,
    );
  }

  console.log(
    'Total trials:',
    report.trials.length + '/9',
  );

  console.log(
    'Independent replay observed:',
    report.transport_replay_independently_observed,
  );

  console.log(
    'Unexpected writes:',
    report.unexpected_writes,
  );

  console.log('Staging business mutations: 0');

  console.log(
    'Cleanup:',
    report.browser_cleanup &&
    report.trials.every(row => row.cleanup),
  );

  console.log('Accepted:', report.accepted);
  console.log('Evidence:', output);

  process.exitCode = report.accepted ? 0 : 1;
}
