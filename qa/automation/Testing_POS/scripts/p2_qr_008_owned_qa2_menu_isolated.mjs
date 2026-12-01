// P2-QR-008: three owned QR sessions, including an isolated QA2 menu fixture.
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { chromium, expect } from '@playwright/test';

const base = (process.env.POS_STAGING_URL || 'http://160.191.47.17').replace(/\/+$/, '');
const pin = process.env.P2_QA_SEED_PASSWORD || process.env.S2_STAGING_PIN;
const expected = process.env.POS_EXPECTED_COMMIT;
const output = process.argv[2];
if (base !== 'http://160.191.47.17') throw Error('QA staging only');
if (!pin || !/^[a-f0-9]{40}$/.test(expected || '') || !output)
  throw Error('Private QA PIN, full POS_EXPECTED_COMMIT and output path required');

const roles = {};
let stopping=false, cleaning=false;
process.on('SIGTERM',()=>{stopping=true;});
const fixtures = [
  { code: 'Q3-1', outlet: 'qa3', label: 'A' },
  { code: 'Q3-2', outlet: 'qa3', label: 'B' },
  { code: 'Q2-1', outlet: 'qa2', label: 'C' },
];
const qa2Menu = { itemId: null, categoryId: null, createdItem: false,
  createdCategory: false, itemArchived: true, categoryArchived: true };
const report = {
  run_id: 'RUN-' + new Date().toISOString().replace(/\D/g, '') + '-P2QR008',
  test_ref: 'P2-QR-008', checked_at: new Date().toISOString(),
  scope: 'Three owned QR table sessions (QA3 A/B, QA2 C): token-scoped /order and anonymous UI show only the own table, cross-outlet staff reads denied; owned QA2 menu item archived after cleanup. No public order-ID lookup route.',
  case_coverage: 'THREE_TABLE_TOKEN_SCOPED_READS_AND_CROSS_OUTLET_DENIAL; direct order-ID lookup remains unsupported',
  token_recorded: false, secrets_recorded: false, checks: {}, cleanup_pass: false,
  ci_run_id: process.env.GITHUB_RUN_ID || null,
  contract_basis: 'Full supported three-table token-scoped contract; unsupported direct order-ID route is diagnostic only.',
};
function checkpoint(){mkdirSync(dirname(output),{recursive:true});writeFileSync(output.replace(/\.json$/,'_ownership.json'),JSON.stringify({run_id:report.run_id,test_ref:report.test_ref,cleanup_verified:report.cleanup_pass===true,fixtures:fixtures.map(({token,...owned})=>owned),qa2_menu:qa2Menu},null,2)+'\n');}
const redact = error => {
  let value = String(error);
  for (const secret of [pin, ...Object.values(roles), ...fixtures.map(f => f.token)])
    if (secret) value = value.replaceAll(secret, '<REDACTED>');
  return value;
};
async function req(method, path, role, data, key) {
  if(stopping&&!cleaning)throw Error('Execution budget reached; reserving time for owned cleanup');
  const headers = { Accept: 'application/json' };
  if (role) headers.Authorization = 'Bearer ' + roles[role];
  if (data !== undefined) headers['Content-Type'] = 'application/json';
  if (!['GET', 'HEAD'].includes(method)) headers['Idempotency-Key'] = key || randomUUID();
  if(!['GET','HEAD'].includes(method)&&role)checkpoint();
  const response = await fetch(base + path, {
    method, headers, body: data === undefined ? undefined : JSON.stringify(data),
    signal: AbortSignal.timeout(25_000),
  });
  let body;
  try { body = await response.json(); } catch { body = null; }
  return { http: response.status, body };
}
async function must(method, path, role, http, data, label, key) {
  const result = await req(method, path, role, data, key);
  if (result.http !== http)
    throw Error((label || method) + ': HTTP ' + result.http + ', expected ' + http);
  return result.body;
}
const version = async () => {
  const build = await must('GET', '/version', null, 200);
  if (build.environment !== 'staging') throw Error('Wrong environment');
  return build.commit;
};
const operationalRole = (f, task) => f.outlet === 'qa2' ? 'qa2_admin' :
  'qa3_' + task;
const table = f => must('GET', '/api/v1/tables/' + f.tableId, f.outlet + '_admin', 200);
const order = f => must('GET', '/api/v1/orders/' + f.orderId,
  operationalRole(f, 'cashier'), 200);
async function cleanup(f) {
  cleaning=true;
  if(f.openPending&&!f.sessionId)f.sessionId=(await must('POST','/api/v1/tables/'+f.tableId+'/open-session',f.outlet+'_admin',201,{guest_count:1},'reconcile own open',f.openKey)).id;
  if(f.openPending&&!f.sessionId)throw Error('CLEANUP REQUIRED: own session ID unconfirmed');
  if (!f.sessionId) return true;
  const role = f.outlet + '_admin';
  const currentTable = await table(f);
  if (currentTable.current_session?.id !== f.sessionId &&
      !(currentTable.status === 'CLEANING' && !currentTable.current_session && f.orderId))
    throw Error('CLEANUP REQUIRED: ' + f.code + ' session ownership changed');
  if (f.token && currentTable.current_session?.id === f.sessionId) {
    await must('DELETE', '/api/v1/tables/' + f.tableId + '/qr-session', role, 204,
      undefined, 'cleanup QR revoke');
  }
  const ids = [...new Set((currentTable.orders || [])
    .filter(row => row.table_session_id === f.sessionId).map(row => row.id))];
  if (ids.length > 1 || ids.some(id => f.orderId && id !== f.orderId))
    throw Error('CLEANUP REQUIRED: unexpected order for ' + f.code);
  if(!ids.length&&!f.orderId){
    await must('POST','/api/v1/tables/'+f.tableId+'/session/cancel',role,200,{reason:'QA QR008 owned empty-session cleanup'});
    const t=await table(f);return t.status==='AVAILABLE'&&!t.current_session;
  }
  if(!f.orderId){
    const candidate=await must('GET','/api/v1/orders/'+ids[0],role,200);
    if(!candidate.items?.length||candidate.items.some(x=>x.note!==f.marker))throw Error('CLEANUP REQUIRED: unrecognized order on '+f.code);
    f.orderId=ids[0];
  }
  let current = await order(f);
  if (current.table_session_id !== f.sessionId)
    throw Error('CLEANUP REQUIRED: order/session mismatch');
  if(!current.items.length||current.items.some(x=>x.note!==f.marker))throw Error('CLEANUP REQUIRED: unrecognized item; no service/payment attempted');
  if (current.status === 'NEW')
    await must('POST', '/api/v1/orders/' + f.orderId + '/send-to-kitchen', role, 200,
      undefined, 'cleanup send');
  for (const item of (await order(f)).items) {
    for (const [state, action, actionRole] of [
      ['SENT', 'start-cooking', operationalRole(f, 'kitchen')],
      ['PREPARING', 'mark-ready', operationalRole(f, 'kitchen')],
      ['READY', 'pickup', operationalRole(f, 'waiter')],
      ['PICKED_UP', 'served', operationalRole(f, 'waiter')],
    ]) {
      if ((await order(f)).items.find(row => row.id === item.id)?.status === state)
        await must('POST', '/api/v1/orders/' + f.orderId + '/items/' + item.id +
          '/' + action, actionRole, 200, undefined, 'cleanup ' + action);
    }
  }
  if ((await order(f)).items.some(item => item.status !== 'SERVED'))
    throw Error('CLEANUP REQUIRED: unserved item on ' + f.code);
  if (!['BILLING', 'PAID', 'CLOSED'].includes((await order(f)).status))
    await must('POST', '/api/v1/orders/' + f.orderId + '/request-billing',
      operationalRole(f, 'waiter'),
      200, undefined, 'cleanup billing');
  if ((await order(f)).status === 'BILLING')
    await must('POST', '/api/v1/orders/' + f.orderId + '/pay',
      operationalRole(f, 'cashier'),
      200, undefined, 'cleanup pay');
  if ((await order(f)).status === 'PAID')
    await must('POST', '/api/v1/orders/' + f.orderId + '/close',
      operationalRole(f, 'cashier'),
      200, undefined, 'cleanup close');
  if ((await table(f)).status === 'CLEANING')
    await must('POST', '/api/v1/tables/' + f.tableId + '/mark-clean',
      operationalRole(f, 'waiter'), 200,
      undefined, 'cleanup mark clean');
  const finalTable = await table(f);
  const queue = await must('GET', '/api/v1/kitchen/queue', role, 200);
  return finalTable.status === 'AVAILABLE' && !finalTable.current_session &&
    (await order(f)).status === 'CLOSED' &&
    !queue.some(row => row.order_id === f.orderId);
}
async function cleanupQa2Menu() {
  if(qa2Menu.categoryPending&&!qa2Menu.categoryId){
    qa2Menu.categoryId=(await must('POST','/api/v1/menu/categories','qa2_admin',201,qa2Menu.categoryBody,'reconcile category',qa2Menu.categoryKey)).id;
    if(!qa2Menu.categoryId)throw Error('CLEANUP REQUIRED: uncertain owned QA2 category create');
    qa2Menu.createdCategory=true;qa2Menu.categoryArchived=false;
  }
  if(qa2Menu.itemPending&&!qa2Menu.itemId){
    qa2Menu.itemId=(await must('POST','/api/v1/menu','qa2_admin',201,qa2Menu.itemBody,'reconcile menu item',qa2Menu.itemKey)).id;
    if(!qa2Menu.itemId)throw Error('CLEANUP REQUIRED: uncertain owned QA2 menu create');
    qa2Menu.createdItem=true;qa2Menu.itemArchived=false;
  }
  if (qa2Menu.createdItem) {
    const all = await must('GET', '/api/v1/menu?available_only=false', 'qa2_admin', 200);
    const item = all.find(row => row.id === qa2Menu.itemId);
    if (!item) throw Error('CLEANUP REQUIRED: QA2 owned menu item missing');
    if (item.is_available)
      await must('PATCH', '/api/v1/menu/' + qa2Menu.itemId, 'qa2_admin', 200,
        { is_available: false }, 'archive QA2 menu item');
    qa2Menu.itemArchived = (await must('GET', '/api/v1/menu?available_only=false',
      'qa2_admin', 200)).some(row => row.id === qa2Menu.itemId && !row.is_available);
  }
  if (qa2Menu.createdCategory) {
    const all = await must('GET', '/api/v1/menu/categories', 'qa2_admin', 200);
    const category = all.find(row => row.id === qa2Menu.categoryId);
    if (!category) throw Error('CLEANUP REQUIRED: QA2 owned category missing');
    if (category.is_active)
      await must('PATCH', '/api/v1/menu/categories/' + qa2Menu.categoryId,
        'qa2_admin', 200, { is_active: false }, 'archive QA2 category');
    qa2Menu.categoryArchived = (await must('GET', '/api/v1/menu/categories',
      'qa2_admin', 200)).some(row => row.id === qa2Menu.categoryId && !row.is_active);
  }
  return qa2Menu.itemArchived && qa2Menu.categoryArchived;
}

let before, browser, failure, cleanupError;
try {
  before = await version();
  if (before !== expected) throw Error('PENDING_BUILD: staging differs from pinned SHA');
  report.staging_commit = before;
  for (const [name, role] of [
    ['qa3_admin', 'SUPERVISOR'], ['qa3_cashier', 'CASHIER'],
    ['qa3_waiter', 'WAITER'], ['qa3_kitchen', 'KITCHEN'],
    ['qa2_admin', 'SUPERVISOR'],
  ]) {
    const login = await must('POST', '/api/v1/auth/login', null, 200,
      { username: name, password: pin }, 'PENDING_FIXTURE: ' + name + ' login');
    if (login.staff?.role !== role || !login.access_token)
      throw Error('PENDING_FIXTURE: QA role mismatch ' + name);
    roles[name] = login.access_token;
  }
  const outlets = {};
  for (const outlet of ['qa3', 'qa2']) {
    const me = await must('GET', '/api/v1/auth/me', outlet + '_admin', 200);
    outlets[outlet] = me.outlet_id;
  }
  if (!outlets.qa3 || !outlets.qa2 || outlets.qa3 === outlets.qa2)
    throw Error('PENDING_FIXTURE: distinct outlets required');
  report.outlet_ids = outlets;
  const available = {};
  for (const outlet of ['qa3', 'qa2']) {
    available[outlet] = await must('GET', '/api/v1/tables', outlet + '_admin', 200);
    const menu = await must('GET', '/api/v1/menu?available_only=true',
      outlet + '_admin', 200);
    const item = menu.find(row => row.is_available && row.station_id && !row.has_modifiers);
    if (item) for (const f of fixtures.filter(row => row.outlet === outlet))
      f.menuId = item.id;
    else if (outlet !== 'qa2')
      throw Error('PENDING_FIXTURE: mapped item missing for ' + outlet);
  }
  mkdirSync(dirname(output), { recursive: true });
  for (const f of fixtures) {
    const t = available[f.outlet].find(row => row.code === f.code);
    if (!t || t.status !== 'AVAILABLE')
      throw Error('PENDING_FIXTURE: ' + f.code + ' must be AVAILABLE');
    f.tableId = t.id;
  }
  if (!fixtures[2].menuId) {
    const stations = await must('GET', '/api/v1/kitchen/stations', 'qa2_admin', 200);
    if (!Array.isArray(stations) || !stations[0]?.id)
      throw Error('PENDING_FIXTURE: QA2 has no kitchen station for an owned menu item');
    const categories = await must('GET', '/api/v1/menu/categories?active_only=true',
      'qa2_admin', 200);
    let categoryId = categories[0]?.id;
    if (!categoryId) {
      qa2Menu.categoryPending=true;
      qa2Menu.categoryKey=randomUUID();
      qa2Menu.categoryBody={name:'QA P2QR008 '+randomUUID().slice(0,8),is_active:true};
      const created = await must('POST', '/api/v1/menu/categories', 'qa2_admin', 201,
        qa2Menu.categoryBody,'create QA2 category',qa2Menu.categoryKey);
      if (!created?.id) throw Error('CLEANUP REQUIRED: QA2 category ID missing');
      categoryId = qa2Menu.categoryId = created.id;
      qa2Menu.createdCategory = true;
      qa2Menu.categoryArchived = false;
    }
    qa2Menu.itemPending=true;
    qa2Menu.itemKey=randomUUID();
    qa2Menu.itemBody={name:'QA P2QR008 item '+randomUUID().slice(0,8),price:'31700.00',station_id:stations[0].id,category_id:categoryId,is_available:true};
    const created = await must('POST', '/api/v1/menu', 'qa2_admin', 201,
      qa2Menu.itemBody,'create QA2 menu item',qa2Menu.itemKey);
    if (!created?.id) throw Error('CLEANUP REQUIRED: QA2 menu item ID missing');
    qa2Menu.itemId = fixtures[2].menuId = created.id;
    qa2Menu.createdItem = true;
    qa2Menu.itemArchived = false;
  }
  for (const f of fixtures) {
    const role = f.outlet + '_admin';
    f.openPending=true;f.openKey=randomUUID();
    f.sessionId = (await must('POST', '/api/v1/tables/' + f.tableId + '/open-session',
      role, 201, { guest_count: 1 }, 'open ' + f.code,f.openKey)).id;
    const issued = await must('POST', '/api/v1/tables/' + f.tableId + '/qr-session',
      role, 201, undefined, 'issue ' + f.code);
    f.token = issued.token;
    if (!f.token || issued.table_session_id !== f.sessionId)
      throw Error('PENDING_FIXTURE: token/session mismatch ' + f.code);
    f.marker = 'QA P2QR008 ' + f.label + ' ' + randomUUID().slice(0, 8);
    const path = '/api/v1/public/qr/' + encodeURIComponent(f.token);
    await must('POST', path + '/orders', null, 201,
      { items: [{ menu_item_id: f.menuId, quantity: 1, note: f.marker }] },
      'public submit ' + f.code);
    const ownOrders = (await table(f)).orders.filter(row =>
      row.table_session_id === f.sessionId);
    if (ownOrders.length !== 1)
      throw Error('CLEANUP REQUIRED: order discovery failed for ' + f.code);
    f.orderId = ownOrders[0].id;
  }
  const reads = [];
  for (const f of fixtures) {
    const path = '/api/v1/public/qr/' + encodeURIComponent(f.token);
    const info = await must('GET', path, null, 200, undefined, 'public info');
    const placed = await must('GET', path + '/order', null, 200, undefined, 'public order');
    const lines = Array.isArray(placed.items) ? placed.items : placed.order?.items;
    const correctTable = info.table_session_id === f.sessionId ||
      info.table_code === f.code || info.table?.code === f.code;
    reads.push({ code: f.code, matches: correctTable &&
      Array.isArray(lines) && lines.some(item => item.note === f.marker) &&
      fixtures.filter(other => other !== f).every(other =>
        !lines.some(item => item.note === other.marker)) });
  }
  const qa3CannotReadQa2 = await req('GET',
    '/api/v1/orders/' + fixtures[2].orderId, 'qa3_admin');
  const qa2CannotReadQa3 = await req('GET',
    '/api/v1/orders/' + fixtures[0].orderId, 'qa2_admin');
  const probes = [];
  for (const own of fixtures) for (const other of fixtures.filter(row => row !== own)) {
    const tokenPath = '/api/v1/public/qr/' + encodeURIComponent(own.token);
    const tampered = await must('GET', tokenPath + '/order?order_id=' + other.orderId,
      null, 200, undefined, 'token-scoped read with foreign order_id');
    const raw = JSON.stringify(tampered);
    const ownLines = Array.isArray(tampered.items) ? tampered.items : tampered.order?.items;
    const direct = await req('GET', tokenPath + '/orders/' + other.orderId, null);
    probes.push({ from: own.code, to: other.code, token_scoped:
      Array.isArray(ownLines) && ownLines.some(row => row.note === own.marker) &&
      !raw.includes(other.orderId) && !raw.includes(other.marker),
    direct_http: direct.http });
  }
  browser = await chromium.launch({ headless: true });
  const browserChecks = [];
  for (const f of fixtures) {
    const context = await browser.newContext(); // anonymous and isolated
    try {
      const page = await context.newPage();
      await page.goto(base + '/qr/' + encodeURIComponent(f.token),
        { waitUntil: 'domcontentloaded', timeout: 20_000 });
      const placed = page.getByTestId('qr-placed');
      await expect(placed).toContainText(f.marker, { timeout: 15_000 });
      for (const other of fixtures.filter(row => row !== f))
        await expect(placed).not.toContainText(other.marker);
      await expect(page.getByTestId('qr-table')).toContainText(f.code);
      const imageName = 'P2_QR_008_' + f.label + '_' + report.run_id + '.png';
      await page.screenshot({ path: join(dirname(output), imageName), fullPage: true });
      browserChecks.push({ code: f.code, own_item_only: true, screenshot: imageName });
    } finally { await context.close(); }
  }
  report.browser_checks = browserChecks;
  report.checks = {
    public_api_table_bound: reads.length === 3 && reads.every(row => row.matches),
    anonymous_browser_table_bound: browserChecks.length === 3 &&
      browserChecks.every(row => row.own_item_only),
    staff_cross_outlet_404: qa3CannotReadQa2.http === 404 && qa2CannotReadQa3.http === 404,
    foreign_order_id_never_leaks: probes.length === 6 &&
      probes.every(row => row.token_scoped),
    three_owned_orders: fixtures.every(f => !!f.orderId && !!f.sessionId),
  };
  report.cross_order_probes = probes;
  report.http = { qa3_to_qa2_order: qa3CannotReadQa2.http,
    qa2_to_qa3_order: qa2CannotReadQa3.http };
  if (!Object.values(report.checks).every(Boolean))
    throw Error('QR token/table or outlet isolation mismatch');
} catch (error) { failure = redact(error); }
try { await browser?.close(); } catch (error) { failure ||= redact(error); }
const cleanupStates = [];
for (const f of [...fixtures].reverse()) {
  try { cleanupStates.push({ code: f.code, clean: await cleanup(f) }); }
  catch (error) { cleanupStates.push({ code: f.code, clean: false });
    cleanupError = (cleanupError ? cleanupError + '; ' : '') + f.code + ': ' + redact(error); }
}
try {
  const clean = await cleanupQa2Menu();
  cleanupStates.push({ code: 'QA2 owned menu', clean });
} catch (error) {
  cleanupStates.push({ code: 'QA2 owned menu', clean: false });
  cleanupError = (cleanupError ? cleanupError + '; ' : '') + redact(error);
}
report.qa2_menu_fixture = {
  created: qa2Menu.createdItem, item_archived: qa2Menu.itemArchived,
  category_created: qa2Menu.createdCategory,
  category_archived: qa2Menu.categoryArchived,
};
report.cleanup_state = cleanupStates;
report.cleanup_pass = cleanupStates.every(row => row.clean);
try { report.build_after = await version(); } catch { report.build_after = null; }
report.build_stable = before === report.build_after;
report.result = !failure && !cleanupError && report.cleanup_pass && report.build_stable ?
  'PASSED' : cleanupError || !report.cleanup_pass ? 'INCONCLUSIVE' :
    failure?.startsWith('Error: PENDING_') ? 'PENDING' : 'FAILED';
if (failure) report.error = failure;
if (cleanupError) report.cleanup_required = cleanupError;
checkpoint();
mkdirSync(dirname(output), { recursive: true });
writeFileSync(output, JSON.stringify(report, null, 2) + '\n');
console.log('[P2-QR-008] Result: ' + JSON.stringify(report));
if (report.result !== 'PASSED') process.exitCode = 1;
