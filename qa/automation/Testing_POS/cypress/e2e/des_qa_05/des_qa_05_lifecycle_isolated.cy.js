// DES-QA-05 - Isolated Kitchen API Functional Regression.
// Backend contract: PR #179, 2026-12-07.
// Dynamic fixtures are restricted to an explicitly approved QA outlet.
// Actor audit requires separate evidence.

describe('DES-QA-05 | isolated Kitchen lifecycle', () => {
  const isEnabled = (value) =>
    value === true || String(value).toLowerCase() === 'true';

  const startOnly = isEnabled(Cypress.expose('TC_API_12_001_ONLY'));
  const sentReadyOnly = isEnabled(Cypress.expose('DES05_SENT_READY_ONLY'));
  const regressionOnly = isEnabled(Cypress.expose('DES05_REGRESSION_ONLY'));

  if ([startOnly, sentReadyOnly, regressionOnly].filter(Boolean).length > 1) {
    throw new Error('Conflicting DES05 testcase selectors');
  }

  const startCase = sentReadyOnly || regressionOnly ? it.skip : it;
  const sentReadyCase = startOnly || regressionOnly ? it.skip : it;
  const otherCase = startOnly || sentReadyOnly ? it.skip : it;
  const refireCase = regressionOnly ? it : it.skip;

  let base, password, tokens, fixture;
  let supervisorName, supervisorPassword;

  const guestCount = 2;

  // ============================================================
  // 01. COMMON HELPERS
  // ============================================================

  const key = () =>
    'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
      const n = crypto.getRandomValues(new Uint8Array(1))[0] & 15;
      return (c === 'x' ? n : (n & 3) | 8).toString(16);
    });

  const note = (message) =>
    cy.task('des05Note', message, { log: false });

  const request = (method, path, token, body) =>
    cy.request({
      method,
      url: base + path,
      failOnStatusCode: false,
      log: false,
      timeout: 20000,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(method === 'GET' ? {} : { 'Idempotency-Key': key() }),
      },
      ...(body === undefined ? {} : { body }),
    });

  const login = (username, secret = password) =>
    cy.request({
      method: 'POST',
      url: base + '/api/v1/auth/login',
      body: { username, password: String(secret) },
      failOnStatusCode: false,
      log: false,
      timeout: 20000,
    }).then((response) => {
      expect(response.status, `${username} login`).eq(200);
      expect(response.body?.access_token, `${username} JWT`)
        .to.be.a('string').and.not.be.empty;
      return response.body.access_token;
    });

  // ============================================================
  // 02. DYNAMIC TABLE RESERVATION
  // ============================================================

  const reserve = (available) => {
    if (!available.length) {
      return cy.wrap(null, { log: false });
    }

    const table = available.shift();

    return request(
      'POST',
      `/api/v1/tables/${table.id}/open-session`,
      tokens.waiter,
      { guest_count: guestCount }
    ).then((response) => {
      if (response.status === 409 || response.status === 404) {
        return note(
          `DES05 fixture candidate ${table.code} unavailable ` +
          `(HTTP ${response.status}); trying next candidate`
        ).then(() => reserve(available));
      }

      expect(response.status, `open ${table.code}`).eq(201);

      fixture = {
        tableId: table.id,
        tableCode: table.code,
        sessionId: response.body?.id,
      };

      expect(fixture.sessionId, 'session ID')
        .to.be.a('string').and.not.be.empty;

      return table;
    });
  };

  // ============================================================
  // 03. FIXTURE SETUP
  // ============================================================

  const setupFixture = (context) =>
    request('GET', '/api/v1/tables', tokens.waiter)
      .then((tables) => {
        expect(tables.status, 'GET tables').eq(200);
        expect(tables.body, 'table list').to.be.an('array');

        const available = tables.body.filter((table) =>
          typeof table.id === 'string' &&
          table.id.trim().length > 0 &&
          table.status === 'AVAILABLE' &&
          table.current_session_id == null &&
          Number.isFinite(Number(table.seats)) &&
          Number(table.seats) >= guestCount
        ).sort((a, b) =>
          Number(a.seats) - Number(b.seats) ||
          a.id.localeCompare(b.id)
        );

        if (!available.length) {
          return note(
            'DES05 lifecycle PENDING: no eligible AVAILABLE table; no data changed'
          ).then(() => context.skip());
        }

        return request(
          'GET',
          '/api/v1/menu?available_only=true',
          tokens.waiter
        ).then((menu) => {
          expect(menu.status, 'GET menu').eq(200);
          expect(menu.body, 'menu list').to.be.an('array');

          const item = menu.body.find(
            (entry) => entry.is_available && entry.station_id
          );

          expect(item, 'mapped menu item').to.exist;

          return reserve(available).then((table) => {
            if (!table) {
              return note(
                'DES05 lifecycle PENDING: no table could be reserved'
              ).then(() => context.skip());
            }

            return request(
              'POST',
              '/api/v1/orders',
              tokens.waiter,
              { table_session_id: fixture.sessionId }
            ).then((order) => {
              expect(order.status, 'create order').eq(201);
              fixture.orderId = order.body?.id;

              expect(fixture.orderId, 'created order ID')
                .to.be.a('string').and.not.be.empty;

              return request(
                'POST',
                `/api/v1/orders/${fixture.orderId}/items`,
                tokens.waiter,
                {
                  items: [{
                    menu_item_id: item.id,
                    quantity: 1,
                    note: 'DES05 lifecycle isolated',
                  }],
                }
              );
            }).then((added) => {
              expect(added.status, 'add isolated item').eq(201);

              fixture.itemId = added.body?.items?.[0]?.id;
              fixture.stationId = item.station_id;

              expect(fixture.itemId, 'created item ID')
                .to.be.a('string').and.not.be.empty;

              return request(
                'POST',
                `/api/v1/orders/${fixture.orderId}/send-to-kitchen`,
                tokens.waiter
              );
            }).then((sent) => {
              expect(sent.status, 'Send to Kitchen').eq(200);

              expect(
                sent.body?.kitchen_queue_entries_created,
                'one ticket created'
              ).eq(1);

              return note(
                `DES05 lifecycle fixture: table ${fixture.tableCode}; ` +
                `order ${fixture.orderId}; item ${fixture.itemId}; ` +
                `station ${fixture.stationId}`
              );
            });
          });
        });
      });

  // ============================================================
  // 04. ORDER ITEM AND KITCHEN QUEUE HELPERS
  // ============================================================

  const itemStatus = (expected) =>
    request(
      'GET',
      `/api/v1/orders/${fixture.orderId}`,
      tokens.kitchen
    ).then((response) => {
      expect(response.status, 'GET own order').eq(200);
      expect(response.body?.id, 'own order ID').eq(fixture.orderId);

      const item = response.body?.items?.find(
        (entry) => entry.id === fixture.itemId
      );

      expect(item, 'own item').to.exist;
      expect(item.status, 'item status').eq(expected);

      return item;
    });

  const queueRows = (query) =>
    request(
      'GET',
      `/api/v1/kitchen/queue?${query}`,
      tokens.kitchen
    ).then((response) => {
      expect(response.status, `GET queue ${query}`).eq(200);
      expect(response.body, 'queue list').to.be.an('array');

      return response.body.filter((entry) =>
        entry.order_id === fixture.orderId &&
        entry.order_item_id === fixture.itemId
      );
    });

  // For fixtures that contain exactly one ticket.
  const queueStatus = (expected) =>
    queueRows(`status=${encodeURIComponent(expected)}`)
      .then((matches) => {
        expect(matches, `exactly one ${expected} ticket`)
          .to.have.length(1);

        expect(matches[0].status, 'ticket status').eq(expected);
        expect(matches[0].station_id, 'menu station')
          .eq(fixture.stationId);

        return matches[0];
      });

  // For refired fixtures with multiple historical tickets.
  const ticketStatus = (ticketId, expected) =>
    queueRows(`status=${encodeURIComponent(expected)}`)
      .then((rows) => {
        const matches = rows.filter((entry) => entry.id === ticketId);

        expect(matches, 'target kitchen ticket').to.have.length(1);
        expect(matches[0].status, 'target ticket status').eq(expected);
        expect(matches[0].station_id, 'target station').eq(fixture.stationId);

        return matches[0];
      });

  const transition = (action, token, status) =>
    request(
      'POST',
      `/api/v1/orders/${fixture.orderId}/items/${fixture.itemId}/${action}`,
      token
    ).then((response) => {
      expect(response.status, `POST ${action}`).eq(200);

      expect(
        response.body?.items?.find((item) => item.id === fixture.itemId)?.status,
        `${action} response status`
      ).eq(status);

      return itemStatus(status);
    });

  const queueSnapshot = () => {
    const found = [];

    return cy.wrap(
      ['QUEUED', 'IN_PROGRESS', 'DONE', 'CANCELLED'],
      { log: false }
    ).each((status) =>
      queueRows(`status=${status}`).then((rows) => {
        found.push(...rows.map((entry) => ({
          id: entry.id,
          status: entry.status,
          station_id: entry.station_id,
        })));
      })
    ).then(() => found.sort((a, b) => a.id.localeCompare(b.id)));
  };

  const assertTimestamp = (value, label) => {
    expect(value, label).to.be.a('string').and.not.be.empty;
    const time = Date.parse(value);
    expect(Number.isFinite(time), `valid ${label}`).eq(true);
    return time;
  };

  const assertDirectReady = (before, after) => {
    expect(after.id, 'same kitchen ticket').eq(before.id);

    const queued = assertTimestamp(before.queued_at, 'queued_at');
    const started = assertTimestamp(after.started_at, 'started_at');
    const done = assertTimestamp(after.done_at, 'done_at');

    expect(started, 'started_at equals queued_at').eq(queued);
    expect(after.started_at, 'exact timestamp equality').eq(before.queued_at);
    expect(done, 'done_at not before started_at').to.be.at.least(started);
  };

  const serveItem = () =>
    transition('pickup', tokens.waiter, 'PICKED_UP')
      .then(() => transition('served', tokens.waiter, 'SERVED'));

  // ============================================================
  // 05. BEFORE EACH
  // ============================================================

  beforeEach(function () {
    fixture = null;

    return cy.env([
      'POS_BASE_URL',
      'DES05_SEED_PASSWORD',
      'DES05_ALLOW_DYNAMIC_TABLES',
      'DES05_SUPERVISOR_USERNAME',
      'DES05_SUPERVISOR_PASSWORD',
    ]).then((env) => {
      base = String(
        env.POS_BASE_URL || 'http://160.191.47.17'
      ).replace(/\/+$/, '');

      if (base !== 'http://160.191.47.17') {
        throw new Error('DES05 lifecycle is restricted to approved staging');
      }

      if (!isEnabled(env.DES05_ALLOW_DYNAMIC_TABLES)) {
        return note(
          'DES05 lifecycle PENDING: dynamic table selection requires explicit QA outlet approval'
        ).then(() => this.skip());
      }

      password = env.DES05_SEED_PASSWORD;
      supervisorName = env.DES05_SUPERVISOR_USERNAME;
      supervisorPassword = env.DES05_SUPERVISOR_PASSWORD;

      if (!password) {
        return note(
          'DES05 lifecycle PENDING: local staging password absent'
        ).then(() => this.skip());
      }

      tokens = {};

      return login('waiter')
        .then((token) => { tokens.waiter = token; })
        .then(() => login('kitchen'))
        .then((token) => { tokens.kitchen = token; })
        .then(() => login('cashier'))
        .then((token) => { tokens.cashier = token; })
        .then(() => setupFixture(this));
    });
  });

  // ============================================================
  // 06. AFTER EACH - ISOLATED CLEANUP
  // ============================================================

  afterEach(() => {
    if (!fixture) return;

    const { orderId, tableId, tableCode } = fixture;

    if (!orderId) {
      throw new Error(
        `CLEANUP REQUIRED: ${tableCode} (${tableId}) has a session but no order`
      );
    }

    return request(
      'POST',
      `/api/v1/orders/${orderId}/request-billing`,
      tokens.waiter
    ).then((billing) => {
      if (billing.status !== 200) {
        throw new Error(
          `CLEANUP REQUIRED: ${tableCode} order ${orderId} billing HTTP ${billing.status}`
        );
      }

      return request(
        'POST',
        `/api/v1/orders/${orderId}/pay`,
        tokens.cashier
      );
    }).then((paid) => {
      if (paid.status !== 200) {
        throw new Error(
          `CLEANUP REQUIRED: ${tableCode} order ${orderId} pay HTTP ${paid.status}`
        );
      }

      return request(
        'POST',
        `/api/v1/orders/${orderId}/close`,
        tokens.cashier
      );
    }).then((closed) => {
      if (closed.status !== 200) {
        throw new Error(
          `CLEANUP REQUIRED: ${tableCode} order ${orderId} close HTTP ${closed.status}`
        );
      }

      return request(
        'POST',
        `/api/v1/tables/${tableId}/mark-clean`,
        tokens.waiter
      );
    }).then((cleaned) => {
      if (cleaned.status !== 200 || cleaned.body?.status !== 'AVAILABLE') {
        throw new Error(
          `CLEANUP REQUIRED: ${tableCode} order ${orderId} mark-clean HTTP ${cleaned.status}`
        );
      }

      return note(
        `DES05 lifecycle cleanup: ${tableCode} AVAILABLE; order ${orderId} CLOSED`
      );
    });
  });

  // ============================================================
  // 07. TC-012 - START COOKING
  // ============================================================

  startCase(
    'DES05-TC-012 / TC_API_12_001 | SENT/QUEUED to PREPARING/IN_PROGRESS',
    () => {
      return itemStatus('SENT')
        .then(() => queueStatus('QUEUED'))
        .then((before) =>
          transition('start-cooking', tokens.kitchen, 'PREPARING')
            .then(() => queueStatus('IN_PROGRESS'))
            .then((after) => {
              expect(after.id, 'same kitchen ticket').eq(before.id);
              assertTimestamp(after.started_at, 'started_at');

              return note(
                `DES05-TC-012 / TC_API_12_001 assertions OK: ` +
                `order ${fixture.orderId}; item ${fixture.itemId}; ` +
                'SENT/QUEUED -> PREPARING/IN_PROGRESS; ' +
                'actor audit needs separate evidence; cleanup follows'
              );
            })
        );
    }
  );

  // ============================================================
  // 08. API-KDS-NEW-001 - DIRECT MARK READY FROM SENT
  // ============================================================

  sentReadyCase(
    'API-KDS-NEW-001 | Direct SENT/QUEUED to READY/DONE',
    () => {
      return itemStatus('SENT')
        .then(() => queueStatus('QUEUED'))
        .then((before) => {
          assertTimestamp(before.queued_at, 'queued_at');

          return transition('mark-ready', tokens.kitchen, 'READY')
            .then(() => queueStatus('DONE'))
            .then((after) => {
              assertDirectReady(before, after);

              return queueSnapshot().then((snapshot) => {
                expect(snapshot, 'only one kitchen ticket').to.have.length(1);
                expect(snapshot[0].id).eq(before.id);
                expect(snapshot[0].status).eq('DONE');

                return request(
                  'POST',
                  `/api/v1/orders/${fixture.orderId}/items/${fixture.itemId}/mark-ready`,
                  tokens.kitchen
                ).then((rejected) => {
                  expect(rejected.status, 'repeat mark-ready with new key').eq(409);

                  return itemStatus('READY')
                    .then(() => queueSnapshot())
                    .then((finalSnapshot) => {
                      expect(finalSnapshot).to.deep.eq(snapshot);
                      return queueStatus('DONE');
                    }).then((finalTicket) => {
                      expect(finalTicket.started_at).eq(after.started_at);
                      expect(finalTicket.done_at).eq(after.done_at);

                      return note(
                        `API-KDS-NEW-001 assertions OK: table ${fixture.tableCode}; ` +
                        `order ${fixture.orderId}; item ${fixture.itemId}; ` +
                        `ticket ${after.id}; queued_at ${before.queued_at}; ` +
                        `started_at ${after.started_at}; done_at ${after.done_at}; ` +
                        'SENT/QUEUED -> READY/DONE; started_at equals queued_at; ' +
                        'repeat mark-ready HTTP 409; queue unchanged; cleanup follows'
                      );
                    });
                });
              });
            });
        });
    }
  );

  // ============================================================
  // 09. API-KDS-NEW-002 - DIRECT MARK READY FROM REFIRED
  // ============================================================

  refireCase(
    'API-KDS-NEW-002 | REFIRED/QUEUED to READY/DONE',
    () => {
      let originalTicket;
      let refiredTicket;
      let completedTicket;

      if (!supervisorName || !supervisorPassword) {
        return note(
          'API-KDS-NEW-002 BLOCKED: Supervisor credentials absent'
        ).then(() => {
          throw new Error('BLOCKED_SUPERVISOR_CREDENTIALS');
        });
      }

      return login(supervisorName, supervisorPassword)
        .then((token) => { tokens.supervisor = token; })
        .then(() => itemStatus('SENT'))
        .then(() => queueStatus('QUEUED'))
        .then((ticket) => {
          originalTicket = ticket;
          return transition('mark-ready', tokens.kitchen, 'READY');
        })
        .then(() => queueStatus('DONE'))
        .then((ticket) => {
          expect(ticket.id, 'original ticket ID').eq(originalTicket.id);
          originalTicket = ticket;
          return serveItem();
        })
        .then(() => request(
          'POST',
          `/api/v1/orders/${fixture.orderId}/items/${fixture.itemId}/refire`,
          tokens.supervisor
        ))
        .then((response) => {
          if (response.status === 401 || response.status === 403) {
            return note(
              `API-KDS-NEW-002 BLOCKED: Refire HTTP ${response.status}; ` +
              'check Supervisor permission or approval PIN requirement'
            ).then(() => {
              throw new Error('BLOCKED_REFIRE_PERMISSION_OR_APPROVAL');
            });
          }

          expect(response.status, 'Supervisor Refire').eq(200);

          const item = response.body?.items?.find(
            (entry) => entry.id === fixture.itemId
          );

          expect(item, 'same order item after Refire').to.exist;
          expect(item.status, 'Refired status').eq('REFIRED');
          expect(response.body.items, 'no duplicate order item').to.have.length(1);

          return itemStatus('REFIRED');
        })
        .then(() => queueStatus('QUEUED'))
        .then((ticket) => {
          refiredTicket = ticket;

          expect(ticket.id, 'new Refire ticket ID')
            .not.eq(originalTicket.id);

          expect(ticket.item_status, 'Refired item status').eq('REFIRED');
          expect(ticket.priority, 'Refire priority').eq('RUSH');

          assertTimestamp(ticket.queued_at, 'Refire queued_at');

          return ticketStatus(originalTicket.id, 'DONE');
        })
        .then((oldTicket) => {
          expect(oldTicket.done_at, 'original done_at preserved')
            .eq(originalTicket.done_at);

          return queueSnapshot();
        })
        .then((snapshot) => {
          expect(snapshot, 'original and Refire tickets').to.have.length(2);

          expect(
            snapshot.find((ticket) => ticket.id === originalTicket.id)?.status
          ).eq('DONE');

          expect(
            snapshot.find((ticket) => ticket.id === refiredTicket.id)?.status
          ).eq('QUEUED');

          // No start-cooking request after Refire.
          return transition('mark-ready', tokens.kitchen, 'READY');
        })
        .then(() => ticketStatus(refiredTicket.id, 'DONE'))
        .then((ticket) => {
          completedTicket = ticket;

          assertDirectReady(refiredTicket, completedTicket);

          return ticketStatus(originalTicket.id, 'DONE');
        })
        .then((oldTicket) => {
          expect(oldTicket.started_at, 'original started_at preserved')
            .eq(originalTicket.started_at);

          expect(oldTicket.done_at, 'original done_at preserved')
            .eq(originalTicket.done_at);

          return queueSnapshot();
        })
        .then((snapshot) => {
          expect(snapshot, 'exactly two historical tickets').to.have.length(2);

          expect(
            snapshot.every((ticket) => ticket.status === 'DONE'),
            'both tickets are DONE'
          ).eq(true);

          return queueRows('item_status=READY');
        })
        .then((readyRows) => {
          // Ready view must show only the latest ticket.
          expect(readyRows, 'one READY row after Refire').to.have.length(1);
          expect(readyRows[0].id, 'latest READY ticket').eq(refiredTicket.id);

          return serveItem();
        })
        .then(() => queueSnapshot())
        .then((snapshot) => {
          expect(snapshot, 'two historical tickets after serving').to.have.length(2);
          expect(snapshot.every((ticket) => ticket.status === 'DONE')).eq(true);

          return note(
            `API-KDS-NEW-002 assertions OK: table ${fixture.tableCode}; ` +
            `order ${fixture.orderId}; item ${fixture.itemId}; ` +
            `original ticket ${originalTicket.id}; ` +
            `Refire ticket ${refiredTicket.id}; ` +
            `queued_at ${refiredTicket.queued_at}; ` +
            `started_at ${completedTicket.started_at}; ` +
            `done_at ${completedTicket.done_at}; ` +
            'REFIRED/QUEUED -> READY/DONE; priority RUSH; ' +
            'same item; two historical tickets; latest READY row only; ' +
            'SERVED again; cleanup follows'
          );
        });
    }
  );

  // ============================================================
  // 10. TC-013 - PREPARING TO READY
  // ============================================================

  otherCase(
    'DES05-TC-013 | PREPARING/IN_PROGRESS to READY/DONE',
    () => {
      return itemStatus('SENT')
        .then(() => transition('start-cooking', tokens.kitchen, 'PREPARING'))
        .then(() => queueStatus('IN_PROGRESS'))
        .then((before) =>
          transition('mark-ready', tokens.kitchen, 'READY')
            .then(() => queueStatus('DONE'))
            .then((after) => {
              expect(after.id, 'same kitchen ticket').eq(before.id);

              const started = assertTimestamp(before.started_at, 'started_at');
              const done = assertTimestamp(after.done_at, 'done_at');

              expect(after.started_at, 'preserved start time').eq(before.started_at);
              expect(done, 'valid completion time').to.be.at.least(started);

              return note(
                `DES05-TC-013 assertions OK: order ${fixture.orderId}; ` +
                `item ${fixture.itemId}; PREPARING/IN_PROGRESS -> READY/DONE; ` +
                'started_at preserved; cleanup follows'
              );
            })
        );
    }
  );

  // ============================================================
  // 11. TC-014 - PICKUP AND SERVED
  // ============================================================

  otherCase(
    'DES05-TC-014 | READY to PICKED_UP to SERVED with Waiter role',
    () => {
      let originalTicket;

      return transition('start-cooking', tokens.kitchen, 'PREPARING')
        .then(() => transition('mark-ready', tokens.kitchen, 'READY'))
        .then(() => queueStatus('DONE'))
        .then((ticket) => {
          originalTicket = ticket;
          return transition('pickup', tokens.waiter, 'PICKED_UP');
        })
        .then(() => transition('served', tokens.waiter, 'SERVED'))
        .then(() => queueStatus('DONE'))
        .then((ticket) => {
          expect(ticket.id, 'same completed ticket').eq(originalTicket.id);
          expect(ticket.item_status, 'served item status').eq('SERVED');

          return queueRows('item_status=READY');
        })
        .then((rows) => {
          expect(rows, 'served item absent from READY queue').to.have.length(0);

          return note(
            `DES05-TC-014 assertions OK: order ${fixture.orderId}; ` +
            `item ${fixture.itemId}; READY -> PICKED_UP -> SERVED; ` +
            'ticket DONE; absent from READY queue; cleanup follows'
          );
        });
    }
  );

  // ============================================================
  // 12. TC-015 - INVALID BACKWARD TRANSITION
  // ============================================================

  otherCase(
    'DES05-TC-015 | SERVED cannot go backward to PREPARING',
    () => {
      return transition('start-cooking', tokens.kitchen, 'PREPARING')
        .then(() => transition('mark-ready', tokens.kitchen, 'READY'))
        .then(() => serveItem())
        .then(() => queueSnapshot())
        .then((before) => {
          expect(before, 'original completed ticket').to.have.length(1);
          expect(before[0].status, 'completed status').eq('DONE');

          return request(
            'POST',
            `/api/v1/orders/${fixture.orderId}/items/${fixture.itemId}/start-cooking`,
            tokens.kitchen
          ).then((rejected) => {
            expect(rejected.status, 'invalid backward transition').eq(409);

            expect(
              String(rejected.body?.detail),
              'conflict identifies SERVED'
            ).to.include('SERVED');

            return itemStatus('SERVED')
              .then(() => queueSnapshot())
              .then((after) => {
                expect(after, 'queue unchanged after rejection').to.deep.eq(before);

                return note(
                  `DES05-TC-015 assertions OK: order ${fixture.orderId}; ` +
                  `item ${fixture.itemId}; HTTP 409; ` +
                  'item remains SERVED; queue unchanged; cleanup follows'
                );
              });
          });
        });
    }
  );
});
