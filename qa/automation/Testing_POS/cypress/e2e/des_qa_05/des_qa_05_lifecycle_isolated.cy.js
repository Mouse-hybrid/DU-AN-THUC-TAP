// DES-QA-05: isolated API tests for an explicitly approved QA outlet.
// Table codes are diagnostic only; reservation and cleanup use live IDs.
// TC-012 actor audit requires separate evidence.

describe('DES-QA-05 | isolated Kitchen lifecycle', () => {
  const isEnabled = (value) =>
    value === true || String(value).toLowerCase() === 'true';

  const startOnly = isEnabled(Cypress.expose('TC_API_12_001_ONLY'));
  const sentReadyOnly = isEnabled(Cypress.expose('DES05_SENT_READY_ONLY'));

  if (startOnly && sentReadyOnly) {
    throw new Error('Conflicting DES05 testcase selectors');
  }

  const startCase = sentReadyOnly ? it.skip : it;
  const sentReadyCase = startOnly ? it.skip : it;
  const otherCase = startOnly || sentReadyOnly ? it.skip : it;

  let base, password, tokens, fixture;
  const guestCount = 2;

  // Common helpers
  const key = () => 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const n = crypto.getRandomValues(new Uint8Array(1))[0] & 15;
    return (c === 'x' ? n : (n & 3) | 8).toString(16);
  });

  const note = (message) => cy.task('des05Note', message, { log: false });

  const request = (method, path, token, body) => cy.request({
    method, url: base + path, failOnStatusCode: false,
    log: false, timeout: 20000,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(method === 'GET' ? {} : { 'Idempotency-Key': key() }),
    },
    ...(body === undefined ? {} : { body }),
  });

  const login = (username) => cy.request({
    method: 'POST', url: base + '/api/v1/auth/login',
    body: { username, password: String(password) },
    failOnStatusCode: false, log: false, timeout: 20000,
  }).then((response) => {
    expect(response.status, `${username} login`).eq(200);
    expect(response.body?.access_token, `${username} JWT`).to.be.a('string').and.not.be.empty;
    return response.body.access_token;
  });

  // Dynamic reservation: never depend on table codes.
  const reserve = (available) => {
    if (!available.length) return cy.wrap(null, { log: false });
    const table = available.shift();
    return request('POST', `/api/v1/tables/${table.id}/open-session`, tokens.waiter,
      { guest_count: guestCount }).then((response) => {
      if (response.status === 409 || response.status === 404) {
        return note(`DES05 fixture candidate ${table.code} unavailable at reservation (HTTP ${response.status}); trying next candidate`)
          .then(() => reserve(available));
      }
      expect(response.status, `open ${table.code}`).eq(201);
      fixture = { tableId: table.id, tableCode: table.code, sessionId: response.body?.id };
      expect(fixture.sessionId, 'session ID').to.be.a('string').and.not.be.empty;
      return table;
    });
  };

  // Create a separate order and kitchen ticket for each testcase.
  const setupFixture = (context) => request('GET', '/api/v1/tables', tokens.waiter)
    .then((tables) => {
      expect(tables.status, 'GET tables').eq(200);
      expect(tables.body, 'table list').to.be.an('array');
      const available = tables.body.filter((table) =>
        typeof table.id === 'string' && table.id.trim().length > 0 &&
        table.status === 'AVAILABLE' && table.current_session_id == null &&
        Number.isFinite(Number(table.seats)) && Number(table.seats) >= guestCount
      ).sort((a, b) => Number(a.seats) - Number(b.seats) || a.id.localeCompare(b.id));

      if (!available.length) {
        return note('DES05 lifecycle PENDING: no eligible AVAILABLE table with sufficient seats; no data changed')
          .then(() => context.skip());
      }
      return request('GET', '/api/v1/menu?available_only=true', tokens.waiter).then((menu) => {
        expect(menu.status, 'GET menu').eq(200);
        expect(menu.body, 'menu list').to.be.an('array');
        const item = menu.body.find((entry) => entry.is_available && entry.station_id);
        expect(item, 'mapped menu item').to.exist;
        return reserve(available).then((table) => {
          if (!table) return note('DES05 lifecycle PENDING: no table could be reserved')
            .then(() => context.skip());
          return request('POST', '/api/v1/orders', tokens.waiter, { table_session_id: fixture.sessionId })
            .then((order) => {
              expect(order.status, 'create order').eq(201);
              fixture.orderId = order.body?.id;
              expect(fixture.orderId, 'created order ID').to.be.a('string').and.not.be.empty;
              return request('POST', `/api/v1/orders/${fixture.orderId}/items`, tokens.waiter, {
                items: [{ menu_item_id: item.id, quantity: 1, note: 'DES05 lifecycle isolated' }],
              });
            }).then((added) => {
              expect(added.status, 'add isolated item').eq(201);
              fixture.itemId = added.body?.items?.[0]?.id;
              fixture.stationId = item.station_id;
              expect(fixture.itemId, 'created item ID').to.be.a('string').and.not.be.empty;
              return request('POST', `/api/v1/orders/${fixture.orderId}/send-to-kitchen`, tokens.waiter);
            }).then((sent) => {
              expect(sent.status, 'Send to Kitchen').eq(200);
              expect(sent.body?.kitchen_queue_entries_created, 'one ticket created').eq(1);
              return note(`DES05 lifecycle fixture: table ${fixture.tableCode}; order ${fixture.orderId}; item ${fixture.itemId}; station ${fixture.stationId}`);
            });
        });
      });
    });

  const itemStatus = (expected) => request('GET', `/api/v1/orders/${fixture.orderId}`, tokens.kitchen)
    .then((response) => {
      expect(response.status, 'GET own order').eq(200);
      expect(response.body?.id, 'own order ID').eq(fixture.orderId);
      const item = response.body?.items?.find((entry) => entry.id === fixture.itemId);
      expect(item, 'own item').to.exist;
      expect(item.status, 'item status').eq(expected);
      return item;
    });

  const queueStatus = (expected) => request('GET',
    `/api/v1/kitchen/queue?status=${encodeURIComponent(expected)}`, tokens.kitchen)
    .then((response) => {
      expect(response.status, `queue ${expected}`).eq(200);
      const matches = response.body.filter((entry) =>
        entry.order_id === fixture.orderId && entry.order_item_id === fixture.itemId);
      expect(matches, `exactly one ${expected} ticket for own item`).to.have.length(1);
      expect(matches[0].status, 'ticket status').eq(expected);
      expect(matches[0].station_id, 'menu station').eq(fixture.stationId);
      return matches[0];
    });

  const transition = (action, token, status) => request('POST',
    `/api/v1/orders/${fixture.orderId}/items/${fixture.itemId}/${action}`, token)
    .then((response) => {
      expect(response.status, `POST ${action}`).eq(200);
      expect(response.body?.items?.find((item) => item.id === fixture.itemId)?.status,
        `${action} response status`).eq(status);
      return itemStatus(status);
    });

  const queueSnapshot = () => {
    const found = [];
    return cy.wrap(['QUEUED', 'IN_PROGRESS', 'DONE', 'CANCELLED'], { log: false })
      .each((status) => request('GET', `/api/v1/kitchen/queue?status=${status}`, tokens.kitchen)
        .then((response) => {
          expect(response.status, `queue ${status} HTTP`).eq(200);
          found.push(...response.body.filter((entry) =>
            entry.order_id === fixture.orderId && entry.order_item_id === fixture.itemId)
            .map((entry) => ({ id: entry.id, status: entry.status, station_id: entry.station_id })));
        }))
      .then(() => found.sort((a, b) => a.id.localeCompare(b.id)));
  };

  beforeEach(function () {
    fixture = null;
    return cy.env(['POS_BASE_URL', 'DES05_SEED_PASSWORD', 'DES05_ALLOW_DYNAMIC_TABLES']).then((env) => {
      base = String(env.POS_BASE_URL || 'http://160.191.47.17').replace(/\/+$/, '');
      if (base !== 'http://160.191.47.17') {
        throw new Error('DES05 lifecycle is restricted to approved staging');
      }
      if (!isEnabled(env.DES05_ALLOW_DYNAMIC_TABLES)) {
        return note('DES05 lifecycle PENDING: dynamic table selection requires explicit QA outlet approval; no data changed')
          .then(() => this.skip());
      }
      password = env.DES05_SEED_PASSWORD;
      if (!password) return note('DES05 lifecycle PENDING: local staging password absent')
        .then(() => this.skip());
      tokens = {};
      return login('waiter').then((token) => { tokens.waiter = token; })
        .then(() => login('kitchen')).then((token) => { tokens.kitchen = token; })
        .then(() => login('cashier')).then((token) => { tokens.cashier = token; })
        .then(() => setupFixture(this));
    });
  });

  // Cleanup only the order and table created by this testcase.
  afterEach(() => {
    if (!fixture) return;
    const { orderId, tableId, tableCode } = fixture;
    if (!orderId) throw new Error(`CLEANUP REQUIRED: ${tableCode} (${tableId}) has a session but no order`);
    return request('POST', `/api/v1/orders/${orderId}/request-billing`, tokens.waiter)
      .then((billing) => {
        if (billing.status !== 200) throw new Error(`CLEANUP REQUIRED: ${tableCode} order ${orderId} billing HTTP ${billing.status}`);
        return request('POST', `/api/v1/orders/${orderId}/pay`, tokens.cashier);
      }).then((paid) => {
        if (paid.status !== 200) throw new Error(`CLEANUP REQUIRED: ${tableCode} order ${orderId} pay HTTP ${paid.status}`);
        return request('POST', `/api/v1/orders/${orderId}/close`, tokens.cashier);
      }).then((closed) => {
        if (closed.status !== 200) throw new Error(`CLEANUP REQUIRED: ${tableCode} order ${orderId} close HTTP ${closed.status}`);
        return request('POST', `/api/v1/tables/${tableId}/mark-clean`, tokens.waiter);
      }).then((cleaned) => {
        if (cleaned.status !== 200 || cleaned.body?.status !== 'AVAILABLE') {
          throw new Error(`CLEANUP REQUIRED: ${tableCode} order ${orderId} mark-clean HTTP ${cleaned.status}`);
        }
        return note(`DES05 lifecycle cleanup: ${tableCode} AVAILABLE; order ${orderId} CLOSED`);
      });
  });

  // TC-012: start cooking (legacy API remains supported).
  startCase('DES05-TC-012 / TC_API_12_001 | SENT/QUEUED to PREPARING/IN_PROGRESS', () => {
    return itemStatus('SENT').then(() => queueStatus('QUEUED')).then((before) =>
      transition('start-cooking', tokens.kitchen, 'PREPARING')
        .then(() => queueStatus('IN_PROGRESS')).then((after) => {
          expect(after.id, 'same kitchen ticket').eq(before.id);
          expect(after.started_at, 'started_at').to.be.a('string').and.not.be.empty;
          expect(Number.isFinite(Date.parse(after.started_at)), 'valid start time').eq(true);
          return note(`DES05-TC-012 / TC_API_12_001 assertions OK: order ${fixture.orderId}; item ${fixture.itemId}; SENT/QUEUED -> PREPARING/IN_PROGRESS; actor audit needs separate evidence; cleanup follows`);
        }));
  });

  // API-KDS-NEW-001: PR #179 direct mark-ready from SENT.
  sentReadyCase('API-KDS-NEW-001 | Direct SENT/QUEUED to READY/DONE', () => {
    return itemStatus('SENT').then(() => queueStatus('QUEUED')).then((before) => {
      expect(before.queued_at, 'queued_at').to.be.a('string').and.not.be.empty;
      const queuedTime = Date.parse(before.queued_at);
      expect(Number.isFinite(queuedTime), 'valid queued_at').eq(true);

      // Deliberately do not call start-cooking.
      return transition('mark-ready', tokens.kitchen, 'READY')
        .then(() => queueStatus('DONE')).then((after) => {
          expect(after.id, 'same kitchen ticket').eq(before.id);
          expect(after.started_at, 'started_at').to.be.a('string').and.not.be.empty;
          expect(after.done_at, 'done_at').to.be.a('string').and.not.be.empty;
          const startedTime = Date.parse(after.started_at);
          const doneTime = Date.parse(after.done_at);
          expect(Number.isFinite(startedTime), 'valid started_at').eq(true);
          expect(Number.isFinite(doneTime), 'valid done_at').eq(true);
          expect(startedTime, 'started_at equals queued_at').eq(queuedTime);
          expect(doneTime, 'done_at not before started_at').to.be.at.least(startedTime);

          return queueSnapshot().then((snapshot) => {
            expect(snapshot, 'only one kitchen ticket').to.have.length(1);
            expect(snapshot[0].id, 'completed ticket ID').eq(before.id);
            expect(snapshot[0].status, 'completed ticket status').eq('DONE');
            // request() generates a fresh Idempotency-Key for this POST.
            return request('POST', `/api/v1/orders/${fixture.orderId}/items/${fixture.itemId}/mark-ready`, tokens.kitchen)
              .then((rejected) => {
                expect(rejected.status, 'repeat mark-ready with new key').eq(409);
                return itemStatus('READY').then(() => queueSnapshot()).then((finalSnapshot) => {
                  expect(finalSnapshot, 'queue unchanged after rejection').to.deep.eq(snapshot);
                  return queueStatus('DONE');
                }).then((finalTicket) => {
                  expect(finalTicket.started_at, 'started_at unchanged').eq(after.started_at);
                  expect(finalTicket.done_at, 'done_at unchanged').eq(after.done_at);
                  return note(`API-KDS-NEW-001 assertions OK: table ${fixture.tableCode}; order ${fixture.orderId}; item ${fixture.itemId}; ticket ${after.id}; queued_at ${before.queued_at}; started_at ${after.started_at}; done_at ${after.done_at}; SENT/QUEUED -> READY/DONE; started_at equals queued_at; repeat mark-ready HTTP 409; queue unchanged; cleanup follows`);
                });
              });
          });
        });
    });
  });

  // TC-013: mark-ready from PREPARING.
  otherCase('DES05-TC-013 | PREPARING/IN_PROGRESS to READY/DONE', () => {
    return transition('start-cooking', tokens.kitchen, 'PREPARING')
      .then(() => queueStatus('IN_PROGRESS')).then((before) =>
        transition('mark-ready', tokens.kitchen, 'READY')
          .then(() => queueStatus('DONE')).then((after) => {
            expect(after.id, 'same kitchen ticket').eq(before.id);
            return note(`DES05-TC-013 assertions OK: order ${fixture.orderId}; item ${fixture.itemId}; READY/DONE; cleanup follows`);
          }));
  });

  // TC-014: pickup and served using Waiter role.
  otherCase('DES05-TC-014 | READY to PICKED_UP to SERVED with Waiter role', () => {
    return transition('start-cooking', tokens.kitchen, 'PREPARING')
      .then(() => transition('mark-ready', tokens.kitchen, 'READY'))
      .then(() => queueStatus('DONE'))
      .then(() => transition('pickup', tokens.waiter, 'PICKED_UP'))
      .then(() => transition('served', tokens.waiter, 'SERVED'))
      .then(() => note(`DES05-TC-014 assertions OK: order ${fixture.orderId}; item ${fixture.itemId}; PICKED_UP -> SERVED; cleanup follows`));
  });

  // TC-015: reject backward transition from SERVED.
  otherCase('DES05-TC-015 | SERVED cannot go backward to PREPARING', () => {
    return transition('start-cooking', tokens.kitchen, 'PREPARING')
      .then(() => transition('mark-ready', tokens.kitchen, 'READY'))
      .then(() => transition('pickup', tokens.waiter, 'PICKED_UP'))
      .then(() => transition('served', tokens.waiter, 'SERVED'))
      .then(() => queueSnapshot()).then((before) => {
        expect(before, 'original completed ticket').to.have.length(1);
        expect(before[0].status, 'completed status').eq('DONE');
        return request('POST', `/api/v1/orders/${fixture.orderId}/items/${fixture.itemId}/start-cooking`, tokens.kitchen)
          .then((rejected) => {
            expect(rejected.status, 'invalid backward transition').eq(409);
            expect(String(rejected.body?.detail), 'conflict identifies SERVED').to.include('SERVED');
            return itemStatus('SERVED').then(() => queueSnapshot()).then((after) => {
              expect(after, 'queue unchanged after rejected transition').to.deep.eq(before);
              return note(`DES05-TC-015 assertions OK (cleanup follows): order ${fixture.orderId}; item ${fixture.itemId}; HTTP 409 and queue unchanged`);
            });
          });
      });
  });
});
