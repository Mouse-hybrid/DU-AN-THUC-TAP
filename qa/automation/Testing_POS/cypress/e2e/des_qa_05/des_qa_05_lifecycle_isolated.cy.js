// Each test reserves an AVAILABLE table dynamically in an explicitly approved QA outlet.
// Table codes are diagnostic only; reservation and cleanup use the live table ID.
// The test pays/closes only its own order, then marks its own table clean.
// TC-012 actor audit still requires separate DB/audit evidence.

describe('DES-QA-05 | isolated Kitchen lifecycle', () => {
  const otherCase = Cypress.expose('TC_API_12_001_ONLY') ? it.skip : it;

  let base;
  let password;
  let tokens;
  let fixture;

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
        ...(method === 'GET'
          ? {}
          : { 'Idempotency-Key': key() }),
      },

      ...(body === undefined ? {} : { body }),
    });

  // ============================================================
  // 02. AUTHENTICATION
  // ============================================================

  const login = (username) =>
    cy.request({
      method: 'POST',
      url: base + '/api/v1/auth/login',

      body: {
        username,
        password: String(password),
      },

      failOnStatusCode: false,
      log: false,
      timeout: 20000,
    }).then((response) => {
      expect(response.status, `${username} login`).eq(200);

      expect(response.body?.access_token, `${username} JWT`)
        .to.be.a('string')
        .and.not.be.empty;

      return response.body.access_token;
    });

  // ============================================================
  // 03. DYNAMIC TABLE RESERVATION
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
      {
        guest_count: guestCount,
      }
    ).then((response) => {

      // Table may have been occupied or removed
      // after retrieving the latest table list.
      if (response.status === 409 || response.status === 404) {
        return note(
          `DES05 fixture candidate ${table.code} ` +
          `unavailable at reservation ` +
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
        .to.be.a('string')
        .and.not.be.empty;

      return table;
    });
  };

  // ============================================================
  // 04. DYNAMIC FIXTURE SETUP
  // ============================================================

  const setupFixture = (context) =>
    request(
      'GET',
      '/api/v1/tables',
      tokens.waiter
    ).then((tables) => {

      expect(tables.status, 'GET tables').eq(200);

      expect(tables.body, 'table list')
        .to.be.an('array');

      // Use live table IDs rather than mutable layout codes.
      // No hardcoded B1-B4, B21-B24 or other table codes.
      // Dynamic selection requires an approved QA outlet.

      const available = tables.body
        .filter((table) =>
          typeof table.id === 'string' &&
          table.id.trim().length > 0 &&
          table.status === 'AVAILABLE' &&
          table.current_session_id == null &&
          Number.isFinite(Number(table.seats)) &&
          Number(table.seats) >= guestCount
        )
        .sort((a, b) =>
          Number(a.seats) - Number(b.seats) ||
          a.id.localeCompare(b.id)
        );

      if (!available.length) {
        return note(
          'DES05 lifecycle PENDING: ' +
          'no eligible AVAILABLE table with sufficient seats; ' +
          'no data changed'
        ).then(() => context.skip());
      }

      return request(
        'GET',
        '/api/v1/menu?available_only=true',
        tokens.waiter
      ).then((menu) => {

        expect(menu.status, 'GET menu').eq(200);

        expect(menu.body, 'menu list')
          .to.be.an('array');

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

          // Create isolated order for the reserved session.
          return request(
            'POST',
            '/api/v1/orders',
            tokens.waiter,
            {
              table_session_id: fixture.sessionId,
            }
          ).then((order) => {

            expect(order.status, 'create order').eq(201);

            fixture.orderId = order.body?.id;

            expect(fixture.orderId, 'created order ID')
              .to.be.a('string')
              .and.not.be.empty;

            // Add one mapped menu item.
            return request(
              'POST',
              `/api/v1/orders/${fixture.orderId}/items`,
              tokens.waiter,
              {
                items: [
                  {
                    menu_item_id: item.id,
                    quantity: 1,
                    note: 'DES05 lifecycle isolated',
                  },
                ],
              }
            );

          }).then((added) => {

            expect(added.status, 'add isolated item').eq(201);

            fixture.itemId = added.body?.items?.[0]?.id;
            fixture.stationId = item.station_id;

            expect(fixture.itemId, 'created item ID')
              .to.be.a('string')
              .and.not.be.empty;

            // Send the isolated order to the kitchen.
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
              `DES05 lifecycle fixture: ` +
              `table ${fixture.tableCode}; ` +
              `order ${fixture.orderId}; ` +
              `item ${fixture.itemId}; ` +
              `station ${fixture.stationId}`
            );
          });
        });
      });
    });

  // ============================================================
  // 05. VERIFY ORDER ITEM STATUS
  // ============================================================

  const itemStatus = (expected) =>
    request(
      'GET',
      `/api/v1/orders/${fixture.orderId}`,
      tokens.kitchen
    ).then((response) => {

      expect(response.status, 'GET own order').eq(200);

      expect(response.body?.id, 'own order ID')
        .eq(fixture.orderId);

      const item = response.body?.items?.find(
        (entry) => entry.id === fixture.itemId
      );

      expect(item, 'own item').to.exist;

      expect(item.status, 'item status')
        .eq(expected);

      return item;
    });

  // ============================================================
  // 06. VERIFY KITCHEN QUEUE STATUS
  // ============================================================

  const queueStatus = (expected) =>
    request(
      'GET',
      `/api/v1/kitchen/queue?status=${encodeURIComponent(expected)}`,
      tokens.kitchen
    ).then((response) => {

      expect(response.status, `queue ${expected}`).eq(200);

      const matches = response.body.filter(
        (entry) =>
          entry.order_id === fixture.orderId &&
          entry.order_item_id === fixture.itemId
      );

      expect(
        matches,
        `exactly one ${expected} ticket for own item`
      ).to.have.length(1);

      expect(matches[0].status, 'ticket status')
        .eq(expected);

      expect(matches[0].station_id, 'menu station')
        .eq(fixture.stationId);

      return matches[0];
    });

  // ============================================================
  // 07. ITEM STATE TRANSITION
  // ============================================================

  const transition = (action, token, status) =>
    request(
      'POST',
      `/api/v1/orders/${fixture.orderId}/items/${fixture.itemId}/${action}`,
      token
    ).then((response) => {

      expect(response.status, `POST ${action}`).eq(200);

      expect(
        response.body?.items?.find(
          (item) => item.id === fixture.itemId
        )?.status,
        `${action} response status`
      ).eq(status);

      return itemStatus(status);
    });

  // ============================================================
  // 08. KITCHEN QUEUE SNAPSHOT
  // ============================================================

  const queueSnapshot = () => {
    const found = [];

    return cy.wrap(
      ['QUEUED', 'IN_PROGRESS', 'DONE', 'CANCELLED'],
      { log: false }
    ).each((status) =>

      request(
        'GET',
        `/api/v1/kitchen/queue?status=${status}`,
        tokens.kitchen
      ).then((response) => {

        expect(response.status, `queue ${status} HTTP`)
          .eq(200);

        found.push(
          ...response.body
            .filter(
              (entry) =>
                entry.order_id === fixture.orderId &&
                entry.order_item_id === fixture.itemId
            )
            .map((entry) => ({
              id: entry.id,
              status: entry.status,
              station_id: entry.station_id,
            }))
        );
      })

    ).then(() =>
      found.sort((a, b) => a.id.localeCompare(b.id))
    );
  };

  // ============================================================
  // 09. BEFORE EACH TEST
  // ============================================================

  beforeEach(function () {

    fixture = null;

    return cy.env([
      'POS_BASE_URL',
      'DES05_SEED_PASSWORD',
      'DES05_ALLOW_DYNAMIC_TABLES',
    ]).then((env) => {

      base = String(
        env.POS_BASE_URL || 'http://160.191.47.17'
      ).replace(/\/+$/, '');

      // Prevent execution on unapproved environments.
      if (base !== 'http://160.191.47.17') {
        throw new Error(
          'DES05 lifecycle is restricted to approved staging'
        );
      }

      // Require explicit approval before selecting
      // any dynamically discovered table.
      if (
        String(env.DES05_ALLOW_DYNAMIC_TABLES)
          .toLowerCase() !== 'true'
      ) {
        return note(
          'DES05 lifecycle PENDING: ' +
          'dynamic table selection requires explicit QA outlet approval; ' +
          'no data changed'
        ).then(() => this.skip());
      }

      password = env.DES05_SEED_PASSWORD;

      if (!password) {
        return note(
          'DES05 lifecycle PENDING: local staging password absent'
        ).then(() => this.skip());
      }

      tokens = {};

      return login('waiter')
        .then((token) => {
          tokens.waiter = token;
        })
        .then(() => login('kitchen'))
        .then((token) => {
          tokens.kitchen = token;
        })
        .then(() => login('cashier'))
        .then((token) => {
          tokens.cashier = token;
        })
        .then(() => setupFixture(this));
    });
  });

  // ============================================================
  // 10. AFTER EACH TEST - CLEANUP
  // ============================================================

  afterEach(() => {

    if (!fixture) return;

    const {
      orderId,
      tableId,
      tableCode,
    } = fixture;

    if (!orderId) {
      throw new Error(
        `CLEANUP REQUIRED: ${tableCode} (${tableId}) ` +
        'has a session but no order'
      );
    }

    return request(
      'POST',
      `/api/v1/orders/${orderId}/request-billing`,
      tokens.waiter
    ).then((billing) => {

      if (billing.status !== 200) {
        throw new Error(
          `CLEANUP REQUIRED: ${tableCode} ` +
          `order ${orderId} billing HTTP ${billing.status}`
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
          `CLEANUP REQUIRED: ${tableCode} ` +
          `order ${orderId} pay HTTP ${paid.status}`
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
          `CLEANUP REQUIRED: ${tableCode} ` +
          `order ${orderId} close HTTP ${closed.status}`
        );
      }

      return request(
        'POST',
        `/api/v1/tables/${tableId}/mark-clean`,
        tokens.waiter
      );

    }).then((cleaned) => {

      if (
        cleaned.status !== 200 ||
        cleaned.body?.status !== 'AVAILABLE'
      ) {
        throw new Error(
          `CLEANUP REQUIRED: ${tableCode} ` +
          `order ${orderId} mark-clean HTTP ${cleaned.status}`
        );
      }

      return note(
        `DES05 lifecycle cleanup: ${tableCode} AVAILABLE; ` +
        `order ${orderId} CLOSED`
      );
    });
  });

  // ============================================================
  // 11. TC_API_12_001 - START COOKING
  // SENT / QUEUED -> PREPARING / IN_PROGRESS
  // ============================================================

  it(
    'DES05-TC-012 / TC_API_12_001 | SENT/QUEUED to PREPARING/IN_PROGRESS',
    () => {

      return itemStatus('SENT')
        .then(() => queueStatus('QUEUED'))
        .then((before) =>

          transition(
            'start-cooking',
            tokens.kitchen,
            'PREPARING'
          )
            .then(() => queueStatus('IN_PROGRESS'))
            .then((after) => {

              expect(after.id, 'same kitchen ticket')
                .eq(before.id);

              expect(after.started_at, 'started_at')
                .to.be.a('string')
                .and.not.be.empty;

              expect(
                Number.isFinite(Date.parse(after.started_at)),
                'valid start time'
              ).eq(true);

              return note(
                `DES05-TC-012 / TC_API_12_001 assertions OK: ` +
                `order ${fixture.orderId}; ` +
                `item ${fixture.itemId}; ` +
                'SENT/QUEUED -> PREPARING/IN_PROGRESS; ' +
                'actor audit needs separate evidence; ' +
                'cleanup follows'
              );
            })
        );
    }
  );

  // ============================================================
  // 12. DES05-TC-013 - MARK READY
  // PREPARING / IN_PROGRESS -> READY / DONE
  // ============================================================

  otherCase(
    'DES05-TC-013 | PREPARING/IN_PROGRESS to READY/DONE',
    () => {

      return transition(
        'start-cooking',
        tokens.kitchen,
        'PREPARING'
      )
        .then(() => queueStatus('IN_PROGRESS'))
        .then((before) =>

          transition(
            'mark-ready',
            tokens.kitchen,
            'READY'
          )
            .then(() => queueStatus('DONE'))
            .then((after) => {

              expect(after.id, 'same kitchen ticket')
                .eq(before.id);

              return note(
                `DES05-TC-013 assertions OK: ` +
                `order ${fixture.orderId}; ` +
                `item ${fixture.itemId}; ` +
                'READY/DONE; cleanup follows'
              );
            })
        );
    }
  );

  // ============================================================
  // 13. DES05-TC-014 - PICKUP AND SERVED
  // READY -> PICKED_UP -> SERVED
  // ============================================================

  otherCase(
    'DES05-TC-014 | READY to PICKED_UP to SERVED with Waiter role',
    () => {

      return transition(
        'start-cooking',
        tokens.kitchen,
        'PREPARING'
      )
        .then(() =>
          transition(
            'mark-ready',
            tokens.kitchen,
            'READY'
          )
        )
        .then(() => queueStatus('DONE'))
        .then(() =>
          transition(
            'pickup',
            tokens.waiter,
            'PICKED_UP'
          )
        )
        .then(() =>
          transition(
            'served',
            tokens.waiter,
            'SERVED'
          )
        )
        .then(() =>
          note(
            `DES05-TC-014 assertions OK: ` +
            `order ${fixture.orderId}; ` +
            `item ${fixture.itemId}; ` +
            'PICKED_UP -> SERVED; cleanup follows'
          )
        );
    }
  );

  // ============================================================
  // 14. DES05-TC-015 - INVALID BACKWARD TRANSITION
  // SERVED -> PREPARING must return HTTP 409
  // ============================================================

  otherCase(
    'DES05-TC-015 | SERVED cannot go backward to PREPARING',
    () => {

      return transition(
        'start-cooking',
        tokens.kitchen,
        'PREPARING'
      )
        .then(() =>
          transition(
            'mark-ready',
            tokens.kitchen,
            'READY'
          )
        )
        .then(() =>
          transition(
            'pickup',
            tokens.waiter,
            'PICKED_UP'
          )
        )
        .then(() =>
          transition(
            'served',
            tokens.waiter,
            'SERVED'
          )
        )
        .then(() => queueSnapshot())
        .then((before) => {

          expect(before, 'original completed ticket')
            .to.have.length(1);

          expect(before[0].status, 'completed status')
            .eq('DONE');

          return request(
            'POST',
            `/api/v1/orders/${fixture.orderId}/items/${fixture.itemId}/start-cooking`,
            tokens.kitchen
          ).then((rejected) => {

            expect(
              rejected.status,
              'invalid backward transition'
            ).eq(409);

            expect(
              String(rejected.body?.detail),
              'conflict identifies SERVED'
            ).to.include('SERVED');

            return itemStatus('SERVED')
              .then(() => queueSnapshot())
              .then((after) => {

                expect(
                  after,
                  'queue unchanged after rejected transition'
                ).to.deep.eq(before);

                return note(
                  'DES05-TC-015 assertions OK (cleanup follows): ' +
                  `order ${fixture.orderId}; ` +
                  `item ${fixture.itemId}; ` +
                  'HTTP 409 and queue unchanged'
                );
              });
          });
        });
    }
  );

});
