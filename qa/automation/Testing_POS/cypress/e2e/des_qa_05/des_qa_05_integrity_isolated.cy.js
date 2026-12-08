// DES-QA-05 - API Integrity and RBAC Regression
// Backend contract: 55ee116d, 2026-12-08
// API-only. Each test uses an isolated QA fixture.
// Never change role permissions or existing customer orders.

describe('DES-QA-05 | API Integrity and RBAC', () => {
  let base;
  let password;
  let tokens;
  let profiles;
  let fixture;

  const guestCount = 2;
  const roles = ['waiter', 'kitchen', 'cashier'];

  const enabled = (value) =>
    value === true || String(value).toLowerCase() === 'true';

  const key = () =>
    'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
      const n = crypto.getRandomValues(new Uint8Array(1))[0] & 15;
      return (c === 'x' ? n : (n & 3) | 8).toString(16);
    });

  const note = (message) =>
    cy.task('des05Note', message, { log: false });

  // ============================================================
  // 01. HTTP REQUEST HELPER
  // ============================================================

  const request = (method, path, role, options = {}) => {
    const headers = {
      Authorization: `Bearer ${tokens[role]}`,
    };

    // null explicitly omits the Idempotency-Key.
    if (method !== 'GET' && options.idempotencyKey !== null) {
      headers['Idempotency-Key'] =
        options.idempotencyKey || key();
    }

    return cy.request({
      method,
      url: base + path,
      headers,
      failOnStatusCode: false,
      retryOnNetworkFailure: false,
      retryOnStatusCodeFailure: false,
      timeout: 20000,
      log: false,
      ...(options.body === undefined ? {} : {
        body: options.body,
      }),
    });
  };

  const actionPath = (action) =>
    `/api/v1/orders/${fixture.orderId}/items/${fixture.itemId}/${action}`;

  const orderPath = () =>
    `/api/v1/orders/${fixture.orderId}`;

  // ============================================================
  // 02. AUTHENTICATION AND EFFECTIVE RBAC
  // ============================================================

  const login = (role) =>
    cy.request({
      method: 'POST',
      url: base + '/api/v1/auth/login',
      body: {
        username: role,
        password: String(password),
      },
      failOnStatusCode: false,
      retryOnNetworkFailure: false,
      log: false,
      timeout: 20000,
    }).then((response) => {
      if (response.status !== 200) {
        throw new Error(
          `BLOCKED_AUTH: ${role} HTTP ${response.status}`
        );
      }

      expect(response.body?.access_token, 'access token')
        .to.be.a('string').and.not.be.empty;

      tokens[role] = response.body.access_token;

      return getProfile(role);
    });

  const getProfile = (role) =>
    request('GET', '/api/v1/auth/me', role)
      .then((response) => {
        expect(response.status, `${role} auth/me`).eq(200);

        expect(response.body?.role, 'actual role')
          .eq(role.toUpperCase());

        expect(response.body?.outlet_id, 'outlet ID')
          .to.be.a('string').and.not.be.empty;

        expect(response.body?.permissions, 'effective permissions')
          .to.be.an('array');

        profiles[role] = response.body;

        return response.body;
      });

  const requireDenied = (role, permission) =>
    getProfile(role).then((profile) => {
      if (profile.permissions.includes(permission)) {
        return note(
          `BLOCKED_RBAC_OVERRIDE: ${role} has ${permission}; ` +
          'default negative expectation does not apply'
        ).then(() => {
          throw new Error(
            `BLOCKED_RBAC_OVERRIDE: ${role}/${permission}`
          );
        });
      }
      return note(
        `RBAC precheck: ${role} does not have ${permission}`
      );
    });

  const requireAllowed = (role, permission) => {
    if (!profiles[role].permissions.includes(permission)) {
      throw new Error(
        `BLOCKED_RBAC_CONFIG: ${role} lacks ${permission}`
      );
    }
  };

  // ============================================================
  // 03. DYNAMIC TABLE RESERVATION
  // ============================================================

  const reserve = (available) => {
    if (!available.length) {
      throw new Error('BLOCKED_FIXTURE: no available QA table');
    }

    const table = available.shift();

    return request(
      'POST',
      `/api/v1/tables/${table.id}/open-session`,
      'waiter',
      { body: { guest_count: guestCount } }
    ).then((response) => {

      if (response.status === 404 || response.status === 409) {
        return note(
          `Fixture candidate ${table.code}: HTTP ${response.status}`
        ).then(() => reserve(available));
      }

      expect(response.status, 'open session').eq(201);

      fixture = {
        tableId: table.id,
        tableCode: table.code,
        sessionId: response.body?.id,
      };

      expect(fixture.sessionId, 'session ID')
        .to.be.a('string').and.not.be.empty;

      return note(
        `INTEGRITY reserved: table ${fixture.tableCode}; ` +
        `session ${fixture.sessionId}`
      );
    });
  };

  // ============================================================
  // 04. ISOLATED FIXTURE
  // ============================================================

  const setupFixture = () =>
    request('GET', '/api/v1/tables', 'waiter')
      .then((response) => {
        expect(response.status, 'GET tables').eq(200);
        expect(response.body).to.be.an('array');

        const available = response.body.filter((table) =>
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
          throw new Error('BLOCKED_FIXTURE: no eligible table');
        }

        return request(
          'GET',
          '/api/v1/menu?available_only=true',
          'waiter'
        ).then((menu) => {
          expect(menu.status, 'GET menu').eq(200);
          expect(menu.body).to.be.an('array');

          const menuItem = menu.body.find(
            (item) => item.is_available && item.station_id
          );

          if (!menuItem) {
            throw new Error('BLOCKED_FIXTURE: no mapped menu item');
          }

          return reserve(available)
            .then(() => request(
              'POST',
              '/api/v1/orders',
              'waiter',
              {
                body: {
                  table_session_id: fixture.sessionId,
                },
              }
            ))
            .then((order) => {
              expect(order.status, 'create order').eq(201);

              fixture.orderId = order.body?.id;
              fixture.stationId = menuItem.station_id;
              fixture.menuItemId = menuItem.id;
              fixture.addKey = key();

              expect(fixture.orderId)
                .to.be.a('string').and.not.be.empty;

              fixture.addBody = {
                items: [{
                  menu_item_id: menuItem.id,
                  quantity: 1,
                  note: 'DES05 integrity isolated',
                }],
              };

              return request(
                'POST',
                `${orderPath()}/items`,
                'waiter',
                {
                  idempotencyKey: fixture.addKey,
                  body: fixture.addBody,
                }
              );
            })
            .then((added) => {
              expect(added.status, 'add item').eq(201);
              expect(added.body?.items).to.have.length(1);

              fixture.itemId = added.body.items[0].id;

              expect(fixture.itemId)
                .to.be.a('string').and.not.be.empty;

              return request(
                'POST',
                `${orderPath()}/send-to-kitchen`,
                'waiter'
              );
            })
            .then((sent) => {
              expect(sent.status, 'send to kitchen').eq(200);

              expect(
                sent.body?.kitchen_queue_entries_created,
                'one kitchen ticket'
              ).eq(1);

              return note(
                `INTEGRITY fixture: table ${fixture.tableCode}; ` +
                `order ${fixture.orderId}; item ${fixture.itemId}`
              );
            });
        });
      });

  // ============================================================
  // 05. ORDER AND QUEUE STATE VERIFICATION
  // ============================================================

  const getOrder = () =>
    request('GET', orderPath(), 'kitchen')
      .then((response) => {
        expect(response.status, 'GET own order').eq(200);
        expect(response.body?.id).eq(fixture.orderId);
        return response.body;
      });

  const itemStatus = (expected) =>
    getOrder().then((order) => {
      const item = order.items.find(
        (entry) => entry.id === fixture.itemId
      );

      expect(item, 'own item').to.exist;
      expect(item.status, 'item status').eq(expected);

      return item;
    });

  const queueRows = (status) =>
    request(
      'GET',
      `/api/v1/kitchen/queue?status=${status}`,
      'kitchen'
    ).then((response) => {
      expect(response.status, `queue ${status}`).eq(200);
      expect(response.body).to.be.an('array');

      return response.body.filter((entry) =>
        entry.order_id === fixture.orderId &&
        entry.order_item_id === fixture.itemId
      );
    });

  const queueStatus = (expected) =>
    queueRows(expected).then((rows) => {
      expect(rows, `one ${expected} ticket`).to.have.length(1);
      expect(rows[0].status).eq(expected);
      expect(rows[0].station_id).eq(fixture.stationId);
      return rows[0];
    });

  // Snapshot stable business fields only.
  // Exclude elapsed_minutes, ETA and other time-dependent values.

  const snapshot = () => {
    let orderState;
    const queue = [];

    return getOrder()
      .then((order) => {
        orderState = {
          id: order.id,
          status: order.status,
          current_version: order.current_version,
          total: order.total,
          items: order.items.map((item) => ({
            id: item.id,
            menu_item_id: item.menu_item_id,
            status: item.status,
            quantity: item.quantity,
            unit_price: item.unit_price,
            priority: item.priority,
            note: item.note,
          })).sort((a, b) => a.id.localeCompare(b.id)),
        };

        return cy.wrap(
          ['QUEUED', 'IN_PROGRESS', 'DONE', 'CANCELLED'],
          { log: false }
        ).each((status) =>
          queueRows(status).then((rows) => {
            queue.push(...rows.map((ticket) => ({
              id: ticket.id,
              status: ticket.status,
              item_status: ticket.item_status,
              station_id: ticket.station_id,
              queued_at: ticket.queued_at,
              started_at: ticket.started_at,
              done_at: ticket.done_at,
              priority: ticket.priority,
            })));
          })
        );
      })
      .then(() => ({
        order: orderState,
        queue: queue.sort((a, b) => a.id.localeCompare(b.id)),
      }));
  };

  const assertUnchanged = (before) =>
    snapshot().then((after) => {
      expect(
        after,
        'order, version, items and queue unchanged'
      ).to.deep.eq(before);
    });

  const transition = (action, role, expected) =>
    request('POST', actionPath(action), role)
      .then((response) => {
        expect(response.status, `${role} ${action}`).eq(200);

        const item = response.body?.items?.find(
          (entry) => entry.id === fixture.itemId
        );

        expect(item?.status, 'response item status').eq(expected);

        return itemStatus(expected);
      });

  const markReady = () =>
    transition('mark-ready', 'kitchen', 'READY')
      .then(() => queueStatus('DONE'));

  const serveItem = () =>
    transition('pickup', 'waiter', 'PICKED_UP')
      .then(() => transition('served', 'waiter', 'SERVED'));

  const rejectedAction = (action, role, expectedCode) =>
    snapshot().then((before) =>
      request('POST', actionPath(action), role)
        .then((response) => {
          expect(
            response.status,
            `${role} ${action} HTTP`
          ).eq(expectedCode);

          return assertUnchanged(before);
        })
    );

  const pass = (caseId, details) =>
    note(
      `${caseId} assertions OK: ` +
      `table ${fixture.tableCode}; ` +
      `order ${fixture.orderId}; ` +
      `item ${fixture.itemId}; ` +
      `${details}; cleanup follows`
    );

  // ============================================================
  // 06. AUTH AND SAFETY PREFLIGHT
  // ============================================================

  before(() => {
    return cy.env([
      'POS_BASE_URL',
      'DES05_SEED_PASSWORD',
      'DES05_ALLOW_DYNAMIC_TABLES',
    ]).then((env) => {
      base = String(
        env.POS_BASE_URL || 'http://160.191.47.17'
      ).replace(/\/+$/, '');

      if (base !== 'http://160.191.47.17') {
        throw new Error('BLOCKED_ENVIRONMENT: unapproved staging');
      }

      if (!enabled(env.DES05_ALLOW_DYNAMIC_TABLES)) {
        throw new Error('BLOCKED_OUTLET: explicit QA approval required');
      }

      password = env.DES05_SEED_PASSWORD;

      if (!password) {
        throw new Error('BLOCKED_AUTH: missing staging password');
      }

      tokens = {};
      profiles = {};

      return cy.wrap(roles, { log: false })
        .each((role) => login(role))
        .then(() => {
          const outletIds = roles.map(
            (role) => profiles[role].outlet_id
          );

          if (new Set(outletIds).size !== 1) {
            throw new Error('BLOCKED_OUTLET: role outlets differ');
          }

          requireAllowed('waiter', 'ORDER_WRITE');
          requireAllowed('waiter', 'SERVE_FOOD');
          requireAllowed('kitchen', 'VIEW_KDS');
          requireAllowed('kitchen', 'KITCHEN_ACTION');

          return note(
            `INTEGRITY preflight OK: outlet ${outletIds[0]}; ` +
            'WAITER/KITCHEN/CASHIER roles verified'
          );
        });
    });
  });

  beforeEach(() => {
    fixture = null;
    return setupFixture();
  });

  // ============================================================
  // 07. CLEANUP
  // ============================================================

  afterEach(() => {
    if (!fixture) return;

    const { orderId, tableId, tableCode } = fixture;

    if (!orderId) {
      throw new Error(
        `CLEANUP REQUIRED: table ${tableCode}; session without order`
      );
    }

    const checkCleanup = (response, action) => {
      if (response.status !== 200) {
        throw new Error(
          `CLEANUP REQUIRED: ${tableCode}; order ${orderId}; ` +
          `${action} HTTP ${response.status}`
        );
      }
    };

    return request(
      'POST',
      `${orderPath()}/request-billing`,
      'waiter'
    ).then((response) => {
      checkCleanup(response, 'billing');

      return request('POST', `${orderPath()}/pay`, 'cashier');
    }).then((response) => {
      checkCleanup(response, 'pay');

      return request('POST', `${orderPath()}/close`, 'cashier');
    }).then((response) => {
      checkCleanup(response, 'close');

      return request(
        'POST',
        `/api/v1/tables/${tableId}/mark-clean`,
        'waiter'
      );
    }).then((response) => {
      checkCleanup(response, 'mark-clean');

      if (response.body?.status !== 'AVAILABLE') {
        throw new Error(
          `CLEANUP REQUIRED: ${tableCode} not AVAILABLE`
        );
      }

      return note(
        `INTEGRITY cleanup: ${tableCode} AVAILABLE; ` +
        `order ${orderId} CLOSED`
      );
    });
  });

  // ============================================================
  // 08. KDS-INT-001
  // SAME KEY + SAME REQUEST
  // ============================================================

  it('KDS-INT-001 | Mark-ready idempotent replay', () => {
    const replayKey = key();

    let firstResponse;
    let firstTicket;

    return itemStatus('SENT')
      .then(() => queueStatus('QUEUED'))
      .then((ticket) => {
        firstTicket = ticket;

        return request(
          'POST',
          actionPath('mark-ready'),
          'kitchen',
          { idempotencyKey: replayKey }
        );
      })
      .then((response) => {
        expect(response.status, 'initial mark-ready').eq(200);

        expect(
          response.body?.items?.find(
            (item) => item.id === fixture.itemId
          )?.status
        ).eq('READY');

        firstResponse = response.body;

        return itemStatus('READY');
      })
      .then(() => queueStatus('DONE'))
      .then((ticket) => {
        expect(ticket.id, 'same ticket').eq(firstTicket.id);
        expect(ticket.started_at).eq(firstTicket.queued_at);

        return snapshot();
      })
      .then((before) => {
        expect(before.queue, 'one completed ticket').to.have.length(1);

        return request(
          'POST',
          actionPath('mark-ready'),
          'kitchen',
          { idempotencyKey: replayKey }
        ).then((response) => {
          expect(response.status, 'replayed HTTP status').eq(200);

          expect(
            response.body,
            'cached response body'
          ).to.deep.eq(firstResponse);

          return assertUnchanged(before);
        });
      })
      .then(() => pass(
        'KDS-INT-001',
        'same key; same response HTTP 200; no repeated state change'
      ));
  });

  // ============================================================
  // 09. KDS-INT-002
  // SAME KEY + DIFFERENT REQUEST BODY
  // ============================================================

  it('KDS-INT-002 | Add items key reuse with different quantity', () => {
    const changedBody = {
      items: [{
        ...fixture.addBody.items[0],
        quantity: 2,
      }],
    };

    return itemStatus('SENT')
      .then(() => snapshot())
      .then((before) =>
        request(
          'POST',
          `${orderPath()}/items`,
          'waiter',
          {
            idempotencyKey: fixture.addKey,
            body: changedBody,
          }
        ).then((response) => {
          expect(response.status, 'request hash conflict').eq(409);

          expect(String(response.body?.detail))
            .to.include('Idempotency-Key');

          return assertUnchanged(before);
        })
      )
      .then(() => pass(
        'KDS-INT-002',
        'same key; different quantity; HTTP 409; order unchanged'
      ));
  });

  // ============================================================
  // 10. KDS-INT-003
  // MISSING IDEMPOTENCY KEY
  // ============================================================

  it('KDS-INT-003 | Mark-ready without Idempotency-Key', () => {
    return itemStatus('SENT')
      .then(() => queueStatus('QUEUED'))
      .then(() => snapshot())
      .then((before) =>
        request(
          'POST',
          actionPath('mark-ready'),
          'kitchen',
          { idempotencyKey: null }
        ).then((response) => {
          expect(response.status, 'missing key').eq(400);

          expect(String(response.body?.detail))
            .to.include('Idempotency-Key');

          return assertUnchanged(before);
        })
      )
      .then(() => pass(
        'KDS-INT-003',
        'Idempotency-Key omitted; HTTP 400; item and queue unchanged'
      ));
  });

  // ============================================================
  // 11. KDS-RBAC-001
  // WAITER CANNOT EXECUTE KITCHEN ACTION
  // ============================================================

  it('KDS-RBAC-001 | Waiter denied Kitchen Action', () => {
    return requireDenied('waiter', 'KITCHEN_ACTION')
      .then(() => itemStatus('SENT'))
      .then(() => queueStatus('QUEUED'))
      .then(() => rejectedAction('start-cooking', 'waiter', 403))
      .then(() => rejectedAction('mark-ready', 'waiter', 403))
      .then(() => pass(
        'KDS-RBAC-001',
        'WAITER start-cooking and mark-ready HTTP 403; state unchanged'
      ));
  });

  // ============================================================
  // 12. KDS-RBAC-002
  // CASHIER CANNOT EXECUTE KITCHEN ACTION
  // ============================================================

  it('KDS-RBAC-002 | Cashier denied Kitchen Action', () => {
    return requireDenied('cashier', 'KITCHEN_ACTION')
      .then(() => itemStatus('SENT'))
      .then(() => queueStatus('QUEUED'))
      .then(() => rejectedAction('start-cooking', 'cashier', 403))
      .then(() => rejectedAction('mark-ready', 'cashier', 403))
      .then(() => pass(
        'KDS-RBAC-002',
        'CASHIER start-cooking and mark-ready HTTP 403; state unchanged'
      ));
  });

  // ============================================================
  // 13. KDS-RBAC-003
  // KITCHEN CANNOT PICKUP OR SERVE
  // ============================================================

  it('KDS-RBAC-003 | Kitchen denied Pickup and Served', () => {
    return requireDenied('kitchen', 'SERVE_FOOD')
      .then(() => markReady())
      .then(() => rejectedAction('pickup', 'kitchen', 403))
      .then(() => transition('pickup', 'waiter', 'PICKED_UP'))
      .then(() => rejectedAction('served', 'kitchen', 403))
      .then(() => transition('served', 'waiter', 'SERVED'))
      .then(() => queueStatus('DONE'))
      .then(() => pass(
        'KDS-RBAC-003',
        'KITCHEN pickup/served HTTP 403; WAITER positive control OK'
      ));
  });

  // ============================================================
  // 14. KDS-RBAC-004
  // KITCHEN CANNOT REFire WITHOUT OVERRIDE OR APPROVAL
  // ============================================================

  it('KDS-RBAC-004 | Kitchen denied unauthorized Refire', () => {
    return requireDenied('kitchen', 'OVERRIDE')
      .then(() => markReady())
      .then(() => serveItem())
      .then(() => itemStatus('SERVED'))
      .then(() => queueStatus('DONE'))
      .then(() => rejectedAction('refire', 'kitchen', 403))
      .then(() => queueStatus('DONE'))
      .then(() => pass(
        'KDS-RBAC-004',
        'KITCHEN refire HTTP 403; no approval token; no new ticket'
      ));
  });
});
