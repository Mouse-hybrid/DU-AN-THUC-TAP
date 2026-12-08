// DES-QA-05 - Actor Audit & Order Version Regression
// Backend SHA: 55ee116d
// API-only, isolated QA fixtures.

describe('DES-QA-05 | Actor Audit and Order Version', () => {
  let base, password, supervisorName, supervisorPassword;
  let tokens, profiles, fixture;

  const approvedOutlet = 'e18cd918-24e9-41b0-b733-1eb4e1ac4def';
  const guestCount = 2;

  const roles = ['waiter', 'kitchen', 'cashier', 'supervisor'];

  const actions = {
    start: 'ORDER_ITEM_START_COOKING',
    ready: 'ORDER_ITEM_MARKED_READY',
    pickup: 'ORDER_ITEM_PICKED_UP',
    served: 'ORDER_ITEM_SERVED',
    refire: 'ORDER_ITEM_REFIRED',
  };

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

  const request = (method, path, role, options = {}) =>
    cy.request({
      method,
      url: base + path,
      headers: {
        Authorization: `Bearer ${tokens[role]}`,
        ...(method === 'GET' ? {} : {
          'Idempotency-Key': options.idempotencyKey || key(),
        }),
      },
      ...(options.body === undefined ? {} : {
        body: options.body,
      }),
      failOnStatusCode: false,
      retryOnNetworkFailure: false,
      retryOnStatusCodeFailure: false,
      timeout: 20000,
      log: false,
    });

  const orderPath = () =>
    `/api/v1/orders/${fixture.orderId}`;

  const actionPath = (action) =>
    `${orderPath()}/items/${fixture.itemId}/${action}`;

  const validTime = (value, label) => {
    expect(value, label).to.be.a('string').and.not.be.empty;
    expect(Number.isFinite(Date.parse(value)), label).eq(true);
  };

  const blocked = (message) => {
    throw new Error(`BLOCKED_${message}`);
  };

  // ============================================================
  // 02. AUTHENTICATION AND ROLE PREFLIGHT
  // ============================================================

  const login = (role) => {
    const username = role === 'supervisor'
      ? supervisorName
      : role;

    const secret = role === 'supervisor'
      ? supervisorPassword
      : password;

    return cy.request({
      method: 'POST',
      url: base + '/api/v1/auth/login',
      body: {
        username,
        password: String(secret),
      },
      failOnStatusCode: false,
      retryOnNetworkFailure: false,
      timeout: 20000,
      log: false,
    }).then((response) => {
      if (response.status !== 200) {
        blocked(`AUTH: ${role} HTTP ${response.status}`);
      }

      expect(response.body?.access_token)
        .to.be.a('string').and.not.be.empty;

      tokens[role] = response.body.access_token;

      return request('GET', '/api/v1/auth/me', role);
    }).then((response) => {
      expect(response.status, `${role} auth/me`).eq(200);

      const profile = response.body;

      expect(profile.id, 'staff ID')
        .to.be.a('string').and.not.be.empty;

      if (profile.outlet_id !== approvedOutlet) {
        blocked(`OUTLET: ${role} belongs to unexpected outlet`);
      }

      if (profile.role !== role.toUpperCase()) {
        blocked(`ROLE: ${role} actual role ${profile.role}`);
      }

      expect(profile.permissions).to.be.an('array');

      profiles[role] = profile;

      return note(
        `AUDIT role verified: ${role}; staff ${profile.id}; ` +
        `outlet ${profile.outlet_id}`
      );
    });
  };

  const requirePermission = (role, permission) => {
    if (!profiles[role].permissions.includes(permission)) {
      blocked(`PERMISSION: ${role} lacks ${permission}`);
    }
  };

  // ============================================================
  // 03. DYNAMIC FIXTURE RESERVATION
  // ============================================================

  const reserve = (available) => {
    if (!available.length) {
      blocked('FIXTURE: no AVAILABLE QA table');
    }

    const table = available.shift();

    return request(
      'POST',
      `/api/v1/tables/${table.id}/open-session`,
      'waiter',
      { body: { guest_count: guestCount } }
    ).then((response) => {
      if ([404, 409].includes(response.status)) {
        return reserve(available);
      }

      expect(response.status, 'open session').eq(201);

      fixture = {
        tableId: table.id,
        tableCode: table.code,
        sessionId: response.body?.id,
      };

      expect(fixture.sessionId)
        .to.be.a('string').and.not.be.empty;

      return note(
        `AUDIT reserved: ${fixture.tableCode}; ` +
        `session ${fixture.sessionId}`
      );
    });
  };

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
          blocked('FIXTURE: no eligible table');
        }

        return request(
          'GET',
          '/api/v1/menu?available_only=true',
          'waiter'
        ).then((menu) => {
          expect(menu.status, 'GET menu').eq(200);

          const selected = menu.body.find(
            (item) => item.is_available && item.station_id
          );

          if (!selected) {
            blocked('FIXTURE: no mapped menu item');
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
            .then((response) => {
              expect(response.status, 'create order').eq(201);

              fixture.orderId = response.body?.id;
              fixture.menuItemId = selected.id;
              fixture.stationId = selected.station_id;
              fixture.createVersion = response.body.current_version;

              expect(fixture.orderId)
                .to.be.a('string').and.not.be.empty;

              return request(
                'POST',
                `${orderPath()}/items`,
                'waiter',
                {
                  body: {
                    items: [{
                      menu_item_id: fixture.menuItemId,
                      quantity: 1,
                      note: 'DES05 audit isolated',
                    }],
                  },
                }
              );
            })
            .then((response) => {
              expect(response.status, 'add item').eq(201);
              expect(response.body.items).to.have.length(1);

              fixture.itemId = response.body.items[0].id;
              fixture.addVersion = response.body.current_version;

              expect(fixture.itemId)
                .to.be.a('string').and.not.be.empty;

              return request(
                'POST',
                `${orderPath()}/send-to-kitchen`,
                'waiter'
              );
            })
            .then((response) => {
              expect(response.status, 'send to kitchen').eq(200);

              expect(
                response.body.kitchen_queue_entries_created
              ).eq(1);

              return getOrder();
            })
            .then((order) => {
              fixture.sentVersion = order.current_version;

              return note(
                `AUDIT fixture: table ${fixture.tableCode}; ` +
                `order ${fixture.orderId}; item ${fixture.itemId}; ` +
                `versions ${fixture.createVersion} -> ` +
                `${fixture.addVersion} -> ${fixture.sentVersion}`
              );
            });
        });
      });

  // ============================================================
  // 04. ORDER AND QUEUE HELPERS
  // ============================================================

  const getOrder = () =>
    request('GET', orderPath(), 'kitchen')
      .then((response) => {
        expect(response.status, 'GET order').eq(200);
        expect(response.body.id).eq(fixture.orderId);

        return response.body;
      });

  const itemStatus = (expected) =>
    getOrder().then((order) => {
      const item = order.items.find(
        (entry) => entry.id === fixture.itemId
      );

      expect(item, 'own order item').to.exist;
      expect(item.status).eq(expected);

      return item;
    });

  const transition = (
    action,
    role,
    expected,
    idempotencyKey
  ) =>
    request(
      'POST',
      actionPath(action),
      role,
      { idempotencyKey }
    ).then((response) => {
      if (
        action === 'refire' &&
        [401, 403].includes(response.status)
      ) {
        blocked(
          `REFIRE_APPROVAL: HTTP ${response.status}`
        );
      }

      expect(response.status, `${role} ${action}`).eq(200);

      const item = response.body.items.find(
        (entry) => entry.id === fixture.itemId
      );

      expect(item?.status).eq(expected);

      return itemStatus(expected);
    });

  const ready = () =>
    transition('mark-ready', 'kitchen', 'READY');

  const serve = () =>
    transition('pickup', 'waiter', 'PICKED_UP')
      .then(() =>
        transition('served', 'waiter', 'SERVED')
      );

  const refire = () =>
    transition('refire', 'supervisor', 'REFIRED');

  const queueSnapshot = () => {
    const tickets = [];

    return cy.wrap(
      ['QUEUED', 'IN_PROGRESS', 'DONE', 'CANCELLED'],
      { log: false }
    ).each((status) =>
      request(
        'GET',
        `/api/v1/kitchen/queue?status=${status}`,
        'kitchen'
      ).then((response) => {
        expect(response.status, `queue ${status}`).eq(200);

        tickets.push(
          ...response.body.filter((entry) =>
            entry.order_id === fixture.orderId
          ).map((entry) => ({
            id: entry.id,
            order_item_id: entry.order_item_id,
            status: entry.status,
            item_status: entry.item_status,
            station_id: entry.station_id,
            queued_at: entry.queued_at,
            started_at: entry.started_at,
            done_at: entry.done_at,
          }))
        );
      })
    ).then(() =>
      tickets.sort((a, b) => a.id.localeCompare(b.id))
    );
  };

  // ============================================================
  // 05. AUDIT API
  // ============================================================

  const getAudits = (query) =>
    request(
      'GET',
      `/api/v1/audit-logs?${query}&limit=500&offset=0`,
      'supervisor'
    ).then((response) => {
      expect(response.status, 'GET audit logs').eq(200);
      expect(response.body).to.be.an('array');

      const totalHeader = response.headers['x-total-count'];

      expect(totalHeader, 'audit total header').to.exist;

      const total = Number(totalHeader);

      expect(Number.isInteger(total), 'valid total').eq(true);

      expect(total, 'all audit rows retrieved')
        .eq(response.body.length);

      return response.body;
    });

  const itemAudits = (action) => {
    const query =
      `entity_type=order_item&entity_id=${fixture.itemId}` +
      (action ? `&action=${encodeURIComponent(action)}` : '');

    return getAudits(query);
  };

  const orderAudits = () =>
    getAudits(`order_id=${fixture.orderId}`);

  const assertActor = (action, role) =>
    itemAudits(action).then((rows) => {
      expect(rows, `${action} exactly once`).to.have.length(1);

      const audit = rows[0];

      expect(audit.action).eq(action);
      expect(audit.entity_type).eq('order_item');
      expect(audit.entity_id).eq(fixture.itemId);
      expect(audit.staff_id).eq(profiles[role].id);
      expect(audit.staff_username).eq(profiles[role].username);
      expect(audit.staff_role).eq(profiles[role].role);

      validTime(audit.created_at, 'audit created_at');

      return note(
        `AUDIT actor verified: action ${action}; ` +
        `audit ${audit.id}; actor ${audit.staff_id}; ` +
        `role ${audit.staff_role}; ` +
        `entity ${audit.entity_id}; ` +
        `created_at ${audit.created_at}`
      );
    });

  // ============================================================
  // 06. ORDER VERSION API
  // ============================================================

  const versions = () =>
    request(
      'GET',
      `${orderPath()}/versions`,
      'supervisor'
    ).then((response) => {
      expect(response.status, 'GET order versions').eq(200);
      expect(response.body).to.be.an('array');

      return response.body;
    });

  const assertVersionSnapshot = (
    versionNumber,
    role,
    expectedItemStatus
  ) =>
    versions().then((rows) => {
      const matches = rows.filter(
        (row) => row.version_number === versionNumber
      );

      expect(matches, 'exact version snapshot')
        .to.have.length(1);

      const version = matches[0];

      expect(version.created_by_staff_id)
        .eq(profiles[role].id);

      expect(version.created_by_username)
        .eq(profiles[role].username);

      expect(version.created_by_role)
        .eq(profiles[role].role);

      expect(version.snapshot.order_id)
        .eq(fixture.orderId);

      const item = version.snapshot.items.find(
        (entry) => entry.id === fixture.itemId
      );

      expect(item?.status).eq(expectedItemStatus);

      validTime(version.created_at, 'version created_at');

      return note(
        `VERSION verified: order ${fixture.orderId}; ` +
        `version ${versionNumber}; ` +
        `actor ${version.created_by_staff_id}; ` +
        `role ${version.created_by_role}; ` +
        `item status ${expectedItemStatus}`
      );
    });

  const assertCurrentVersion = (expected) =>
    getOrder().then((order) => {
      expect(order.current_version, 'current_version')
        .eq(expected);
    });

  // ============================================================
  // 07. BUSINESS STATE SNAPSHOT
  // ============================================================

  const snapshot = () => {
    const result = {};

    return getOrder()
      .then((order) => {
        result.order = {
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
            note: item.note,
            priority: item.priority,
          })).sort((a, b) => a.id.localeCompare(b.id)),
        };

        return queueSnapshot();
      })
      .then((queue) => {
        result.queue = queue;
        return versions();
      })
      .then((rows) => {
        result.versions = rows;
        return result;
      });
  };

  const assertUnchanged = (before) =>
    snapshot().then((after) => {
      expect(after, 'business state unchanged')
        .to.deep.eq(before);
    });

  const pass = (caseId, details) =>
    note(
      `${caseId} assertions OK: table ${fixture.tableCode}; ` +
      `order ${fixture.orderId}; item ${fixture.itemId}; ` +
      `${details}; cleanup follows`
    );

  // ============================================================
  // 08. AUTHORIZATION AND SAFETY PREFLIGHT
  // ============================================================

  before(() => {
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
        blocked('ENVIRONMENT: unexpected staging');
      }

      if (
        String(env.DES05_ALLOW_DYNAMIC_TABLES)
          .toLowerCase() !== 'true'
      ) {
        blocked('OUTLET: explicit QA approval required');
      }

      password = env.DES05_SEED_PASSWORD;
      supervisorName = env.DES05_SUPERVISOR_USERNAME;
      supervisorPassword = env.DES05_SUPERVISOR_PASSWORD;

      if (!password || !supervisorName || !supervisorPassword) {
        blocked('AUTH: required credentials absent');
      }

      tokens = {};
      profiles = {};

      return cy.wrap(roles, { log: false })
        .each((role) => login(role))
        .then(() => {
          requirePermission('waiter', 'ORDER_WRITE');
          requirePermission('waiter', 'SEND_TO_KITCHEN');
          requirePermission('waiter', 'SERVE_FOOD');
          requirePermission('kitchen', 'KITCHEN_ACTION');
          requirePermission('kitchen', 'VIEW_KDS');
          requirePermission('supervisor', 'AUDIT_READ');
          requirePermission('supervisor', 'OVERRIDE');

          // Verify audit endpoint access before creating any fixture.
          return request(
            'GET',
            '/api/v1/audit-logs?limit=1',
            'supervisor'
          );
        })
        .then((response) => {
          if (response.status !== 200) {
            blocked(`AUDIT_API: HTTP ${response.status}`);
          }

          return note(
            `AUDIT preflight OK: outlet ${approvedOutlet}; ` +
            'all four roles and Audit API verified'
          );
        });
    });
  });

  beforeEach(() => {
    fixture = null;
    return setupFixture();
  });

  // ============================================================
  // 09. CLEANUP
  // ============================================================

  afterEach(() => {
    if (!fixture) return;

    const { orderId, tableId, tableCode } = fixture;

    if (!orderId) {
      throw new Error(
        `CLEANUP REQUIRED: ${tableCode}; session without order`
      );
    }

    const check = (response, action) => {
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
      check(response, 'billing');

      return request(
        'POST',
        `${orderPath()}/pay`,
        'cashier'
      );
    }).then((response) => {
      check(response, 'pay');

      return request(
        'POST',
        `${orderPath()}/close`,
        'cashier'
      );
    }).then((response) => {
      check(response, 'close');

      return request(
        'POST',
        `/api/v1/tables/${tableId}/mark-clean`,
        'waiter'
      );
    }).then((response) => {
      check(response, 'mark-clean');

      if (response.body?.status !== 'AVAILABLE') {
        throw new Error(
          `CLEANUP REQUIRED: ${tableCode} not AVAILABLE`
        );
      }

      return note(
        `AUDIT cleanup: ${tableCode} AVAILABLE; ` +
        `order ${orderId} CLOSED`
      );
    });
  });

  // ============================================================
  // 10. KDS-AUDIT-001 - START COOKING ACTOR
  // ============================================================

  it('KDS-AUDIT-001 | Start Cooking actor', () => {
    return itemAudits(actions.start)
      .then((rows) => {
        expect(rows).to.have.length(0);

        return transition(
          'start-cooking',
          'kitchen',
          'PREPARING'
        );
      })
      .then(() => assertActor(actions.start, 'kitchen'))
      .then(() => pass(
        'KDS-AUDIT-001',
        'Start Cooking audit actor is Kitchen staff; exactly one audit'
      ));
  });

  // ============================================================
  // 11. KDS-AUDIT-002 - MARK READY ACTOR
  // ============================================================

  it('KDS-AUDIT-002 | Mark-ready actor', () => {
    return itemAudits(actions.ready)
      .then((rows) => {
        expect(rows).to.have.length(0);
        return ready();
      })
      .then(() => assertActor(actions.ready, 'kitchen'))
      .then(() => pass(
        'KDS-AUDIT-002',
        'Mark-ready audit actor is Kitchen staff; exactly one audit'
      ));
  });

  // ============================================================
  // 12. KDS-AUDIT-003 - PICKUP AND SERVED ACTOR
  // ============================================================

  it('KDS-AUDIT-003 | Pickup and Served actor', () => {
    return ready()
      .then(() => transition(
        'pickup',
        'waiter',
        'PICKED_UP'
      ))
      .then(() => assertActor(actions.pickup, 'waiter'))
      .then(() => transition(
        'served',
        'waiter',
        'SERVED'
      ))
      .then(() => assertActor(actions.served, 'waiter'))
      .then(() => pass(
        'KDS-AUDIT-003',
        'Pickup and Served audit actors are Waiter staff'
      ));
  });

  // ============================================================
  // 13. KDS-AUDIT-004 - SUPERVISOR REFIRE ACTOR
  // ============================================================

  it('KDS-AUDIT-004 | Refire actor', () => {
    return ready()
      .then(() => serve())
      .then(() => itemAudits(actions.refire))
      .then((rows) => {
        expect(rows).to.have.length(0);
        return refire();
      })
      .then(() => assertActor(actions.refire, 'supervisor'))
      .then(() => ready())
      .then(() => serve())
      .then(() => pass(
        'KDS-AUDIT-004',
        'Refire audit actor is Supervisor staff; exactly one audit'
      ));
  });

  // ============================================================
  // 14. KDS-AUDIT-005 - NO DUPLICATE AUDIT ON REPLAY
  // ============================================================

  it('KDS-AUDIT-005 | Idempotent replay audit uniqueness', () => {
    const replayKey = key();

    let originalAudits;
    let originalState;
    let originalResponse;

    return request(
      'POST',
      actionPath('mark-ready'),
      'kitchen',
      { idempotencyKey: replayKey }
    ).then((response) => {
      expect(response.status).eq(200);
      originalResponse = response.body;

      return itemStatus('READY');
    })
      .then(() => assertActor(actions.ready, 'kitchen'))
      .then(() => itemAudits())
      .then((rows) => {
        originalAudits = rows;
        return snapshot();
      })
      .then((state) => {
        originalState = state;

        return request(
          'POST',
          actionPath('mark-ready'),
          'kitchen',
          { idempotencyKey: replayKey }
        );
      })
      .then((response) => {
        expect(response.status, 'replay status').eq(200);

        expect(response.body, 'cached response')
          .to.deep.eq(originalResponse);

        return itemAudits();
      })
      .then((rows) => {
        expect(rows, 'audit list unchanged')
          .to.deep.eq(originalAudits);

        return assertUnchanged(originalState);
      })
      .then(() => pass(
        'KDS-AUDIT-005',
        'same key replay HTTP 200; no duplicate audit or state change'
      ));
  });

  // ============================================================
  // 15. KDS-AUDIT-006 - RBAC REJECTION
  // ============================================================

  it('KDS-AUDIT-006 | Denied action creates no business audit', () => {
    let beforeAudits;
    let beforeState;

    return request('GET', '/api/v1/auth/me', 'waiter')
      .then((response) => {
        expect(response.status).eq(200);

        if (
          response.body.permissions.includes('KITCHEN_ACTION')
        ) {
          blocked('RBAC_OVERRIDE: Waiter has KITCHEN_ACTION');
        }

        return itemAudits(actions.start);
      })
      .then((rows) => {
        expect(rows).to.have.length(0);
        return itemAudits();
      })
      .then((rows) => {
        beforeAudits = rows;
        return snapshot();
      })
      .then((state) => {
        beforeState = state;

        return request(
          'POST',
          actionPath('start-cooking'),
          'waiter'
        );
      })
      .then((response) => {
        expect(response.status, 'denied action').eq(403);

        return itemAudits(actions.start);
      })
      .then((rows) => {
        expect(rows, 'no Start Cooking audit')
          .to.have.length(0);

        return itemAudits();
      })
      .then((rows) => {
        // Preserve existing successful business audit records.
        beforeAudits.forEach((audit) => {
          expect(rows.find((entry) => entry.id === audit.id))
            .to.deep.eq(audit);
        });

        return assertUnchanged(beforeState);
      })
      .then(() => pass(
        'KDS-AUDIT-006',
        'Waiter HTTP 403; no successful Start Cooking audit; state unchanged'
      ));
  });

  // ============================================================
  // 16. KDS-VER-001 - VERSION LIFECYCLE
  // ============================================================

  it('KDS-VER-001 | Order version and snapshot lifecycle', () => {
    let initialSnapshots;
    let refireVersion;

    expect(fixture.createVersion, 'Create Order').eq(1);

    expect(fixture.addVersion, 'Add Items')
      .eq(fixture.createVersion + 1);

    expect(fixture.sentVersion, 'Send to Kitchen')
      .eq(fixture.addVersion + 1);

    return versions()
      .then((rows) => {
        initialSnapshots = rows;

        expect(rows.map((row) => row.version_number))
          .to.deep.eq([fixture.sentVersion]);

        return assertVersionSnapshot(
          fixture.sentVersion,
          'waiter',
          'SENT'
        );
      })
      .then(() => transition(
        'start-cooking',
        'kitchen',
        'PREPARING'
      ))
      .then(() => assertCurrentVersion(fixture.sentVersion))
      .then(() => ready())
      .then(() => assertCurrentVersion(fixture.sentVersion))
      .then(() => transition(
        'pickup',
        'waiter',
        'PICKED_UP'
      ))
      .then(() => assertCurrentVersion(fixture.sentVersion))
      .then(() => transition(
        'served',
        'waiter',
        'SERVED'
      ))
      .then(() => assertCurrentVersion(fixture.sentVersion))
      .then(() => versions())
      .then((rows) => {
        expect(rows, 'no new lifecycle snapshots')
          .to.deep.eq(initialSnapshots);

        return refire();
      })
      .then(() => getOrder())
      .then((order) => {
        refireVersion = order.current_version;

        expect(refireVersion, 'Refire version increment')
          .eq(fixture.sentVersion + 1);

        return versions();
      })
      .then((rows) => {
        expect(rows).to.have.length(initialSnapshots.length + 1);

        expect(
          rows.filter(
            (row) => row.version_number !== refireVersion
          ),
          'previous version history preserved'
        ).to.deep.eq(initialSnapshots);

        return assertVersionSnapshot(
          refireVersion,
          'supervisor',
          'REFIRED'
        );
      })
      .then(() => ready())
      .then(() => assertCurrentVersion(refireVersion))
      .then(() => serve())
      .then(() => assertCurrentVersion(refireVersion))
      .then(() => pass(
        'KDS-VER-001',
        `versions ${fixture.createVersion} -> ` +
        `${fixture.addVersion} -> ${fixture.sentVersion} -> ` +
        `${refireVersion}; lifecycle unchanged; ` +
        'Send and Refire snapshot actors verified'
      ));
  });

  // ============================================================
  // 17. KDS-VER-002 - EXPECTED VERSION CONFLICT
  // ============================================================

  it('KDS-VER-002 | Stale Expected Version conflict', () => {
    let originalState;
    let originalAudits;

    return snapshot()
      .then((state) => {
        originalState = state;

        return orderAudits();
      })
      .then((rows) => {
        originalAudits = rows;

        const actualVersion =
          originalState.order.current_version;

        const staleVersion = actualVersion - 1;

        expect(staleVersion).to.be.at.least(1);

        return request(
          'POST',
          `${orderPath()}/items?expected_version=${staleVersion}`,
          'waiter',
          {
            body: {
              items: [{
                menu_item_id: fixture.menuItemId,
                quantity: 2,
                note: 'DES05 stale version negative',
              }],
            },
          }
        );
      })
      .then((response) => {
        expect(response.status, 'stale version conflict').eq(409);

        expect(response.body?.detail?.current_version)
          .eq(originalState.order.current_version);

        return assertUnchanged(originalState);
      })
      .then(() => orderAudits())
      .then((rows) => {
        const addedBefore = originalAudits.filter(
          (row) => row.action === 'ORDER_ITEMS_ADDED'
        );

        const addedAfter = rows.filter(
          (row) => row.action === 'ORDER_ITEMS_ADDED'
        );

        expect(addedAfter, 'no duplicate item-added audit')
          .to.deep.eq(addedBefore);

        return pass(
          'KDS-VER-002',
          `stale Expected Version HTTP 409; ` +
          `current_version ${originalState.order.current_version}; ` +
          'order, queue, version and add-item audit unchanged'
        );
      });
  });
});
