/**
 * Hàng đợi thao tác khi mất mạng (specs/009 pha B).
 *
 * - Chỉ các thao tác phục vụ cơ bản được xếp hàng (QUEUE_ROUTES); còn lại vẫn cần mạng.
 * - Thực thể tạo lúc mất mạng (phiên bàn, đơn, món) mang mã tạm `tmp-<uuid>`. Khi gửi lên, mã tạm của
 *   phiên/đơn được thay bằng mã thật (bảng ghép lưu cùng hàng đợi). Món tạm không cần ghép: sửa/xóa món
 *   còn chờ gửi thì sửa thẳng vào mục trong hàng đợi.
 * - Màn hình đọc dữ liệu đã lưu rồi chồng các thao tác đang chờ lên (overlayGet), nên không phải sửa
 *   từng màn.
 * Hàng đợi lưu trong localStorage theo tài khoản: người khác đăng nhập không thấy, không gửi hộ.
 */
import { getAuth, outboxKey } from "../auth/storage";
import { createIdempotencyKey } from "../utils/idempotency";
import type { OrderDetail, OrderItemDetail } from "../api/orders";
import type { OrderPayments, PaymentRecord } from "../api/payments";
import type { TableDetailResponse } from "../api/tables";
import type { TableDashboardItem } from "../api/types";

export type EntryKind = "open" | "order" | "items" | "update" | "remove" | "send" | "billing" | "payment";
/** Khoản thu tiền mặt còn nằm trong hàng đợi (pha D): đã thu của khách, server chưa ghi nhận. */
export const QUEUED_PAYMENT_STATUS = "QUEUED";
export type EntryStatus = "pending" | "failed" | "blocked";

export interface QueuedItem {
  tmpId: string;
  menu_item_id: string;
  quantity: number;
  note: string | null;
  modifier_option_ids?: string[];
  name: string;
  unit_price: string;
}

export interface OutboxEntry {
  /** Cũng là Idempotency-Key: gửi lại bao nhiêu lần server chỉ ghi 1 lần. */
  key: string;
  createdAt: number;
  method: "POST" | "PATCH" | "DELETE";
  path: string;
  body?: unknown;
  kind: EntryKind;
  label: string;
  /** Mã tạm thao tác này tạo ra (phiên bàn hoặc đơn). */
  creates?: string | undefined;
  tableId?: string | undefined;
  tableCode?: string | undefined;
  guestCount?: number | undefined;
  sessionId?: string | undefined;
  orderId?: string | undefined;
  itemId?: string | undefined;
  items?: QueuedItem[] | undefined;
  status: EntryStatus;
  error?: string | undefined;
}

export const OUTBOX_EVENT = "nova-outbox-change";
export const PENDING_SUFFIX = " · chờ gửi";
const TMP_RE = /tmp-[0-9a-f-]{36}/g;

// ---- lưu trữ ------------------------------------------------------------------

function storageKey(kind: "q" | "map"): string | null {
  const staffId = getAuth()?.staff.id;
  return staffId ? outboxKey(kind, staffId) : null;
}

function readJson<T>(key: string | null, fallback: T): T {
  if (!key) return fallback;
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

export function loadEntries(): OutboxEntry[] {
  return readJson<OutboxEntry[]>(storageKey("q"), []);
}

export function loadMap(): Record<string, string> {
  return readJson<Record<string, string>>(storageKey("map"), {});
}

export function saveOutbox(entries: OutboxEntry[], map?: Record<string, string>): void {
  const queueKey = storageKey("q");
  if (!queueKey) return;
  localStorage.setItem(queueKey, JSON.stringify(entries));
  const mapKey = storageKey("map");
  if (map && mapKey) localStorage.setItem(mapKey, JSON.stringify(map));
  window.dispatchEvent(new Event(OUTBOX_EVENT));
}

/** Còn mục chưa gửi (mục bị từ chối nằm chờ người dùng xử lý, không chặn thao tác mới). */
export function hasQueued(): boolean {
  return loadEntries().some((entry) => entry.status !== "failed");
}

// ---- mã tạm ------------------------------------------------------------------

export const isTmp = (id: string | undefined | null): boolean => Boolean(id?.startsWith("tmp-"));
const newTmp = () => `tmp-${createIdempotencyKey()}`;

/** Thay mã tạm đã có mã thật; trả thêm các mã tạm chưa ghép được. */
export function resolveTmp(text: string, map = loadMap()): { text: string; unresolved: string[] } {
  const unresolved: string[] = [];
  const resolved = text.replace(TMP_RE, (tmp) => {
    const real = map[tmp];
    if (!real) unresolved.push(tmp);
    return real ?? tmp;
  });
  return { text: resolved, unresolved };
}

const realId = (id: string | undefined, map: Record<string, string>) => (id ? map[id] ?? id : id);

// ---- tên món, mã bàn, thuế học được từ các lần đọc ------------------------------

const menuIndex = new Map<string, { name: string; price: string }>();
const tableCodes = new Map<string, string>();
const tableRows = new Map<string, TableDashboardItem>();
const sessionTable = new Map<string, string>();
const orderTable = new Map<string, string>();
let lastPricing: OrderDetail["pricing_rates"] | null = null;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function learnOrder(order: OrderDetail): void {
  tableCodes.set(order.table_id, order.table_code);
  orderTable.set(order.id, order.table_id);
  sessionTable.set(order.table_session_id, order.table_id);
  lastPricing = order.pricing_rates;
}

function learnFromGet(path: string, data: unknown): void {
  const bare = path.split("?")[0] ?? path;
  if (bare === "/menu" && Array.isArray(data)) {
    for (const item of data) if (isObject(item)) menuIndex.set(String(item.id), { name: String(item.name), price: String(item.price) });
  } else if (bare === "/tables" && Array.isArray(data)) {
    for (const row of data as TableDashboardItem[]) {
      tableCodes.set(row.id, row.code);
      tableRows.set(row.id, row);
      if (row.current_session_id) sessionTable.set(row.current_session_id, row.id);
    }
  } else if (/^\/tables\/[^/]+$/.test(bare) && isObject(data)) {
    const table = data as TableDetailResponse;
    tableCodes.set(table.id, table.code);
    if (table.current_session) sessionTable.set(table.current_session.id, table.id);
    table.orders.forEach(learnOrder);
  } else if (/^\/orders\/[^/]+$/.test(bare) && isObject(data)) {
    learnOrder(data as OrderDetail);
  }
}

// ---- xếp hàng ------------------------------------------------------------------

const QUEUE_ROUTES: { re: RegExp; method: OutboxEntry["method"]; kind: EntryKind }[] = [
  { re: /^\/tables\/([^/]+)\/open-session$/, method: "POST", kind: "open" },
  { re: /^\/orders$/, method: "POST", kind: "order" },
  { re: /^\/orders\/([^/]+)\/items$/, method: "POST", kind: "items" },
  { re: /^\/orders\/([^/]+)\/items\/([^/]+)$/, method: "PATCH", kind: "update" },
  { re: /^\/orders\/([^/]+)\/items\/([^/]+)$/, method: "DELETE", kind: "remove" },
  { re: /^\/orders\/([^/]+)\/send-to-kitchen$/, method: "POST", kind: "send" },
  { re: /^\/orders\/([^/]+)\/request-billing$/, method: "POST", kind: "billing" },
  { re: /^\/orders\/([^/]+)\/payments$/, method: "POST", kind: "payment" },
];

/** Bỏ expected_version: đơn tạo khi mất mạng chưa có phiên bản thật. */
function stripQuery(path: string): string {
  return path.split("?")[0] ?? path;
}

function matchRoute(method: string, path: string, body?: unknown) {
  const bare = stripQuery(path);
  for (const route of QUEUE_ROUTES) {
    const match = route.method === method ? route.re.exec(bare) : null;
    // Chỉ tiền mặt được thu khi mất mạng, và phải kèm tổng đơn lúc thu để server đối chiếu.
    if (match && route.kind === "payment" && !(isObject(body) && body.method === "CASH" && body.expected_total != null)) return null;
    if (match) return { kind: route.kind, method: route.method, ids: match.slice(1).map(decodeURIComponent), path: bare };
  }
  return null;
}

export function isQueueable(method: string, path: string, body?: unknown): boolean {
  return matchRoute(method, path, body) !== null;
}

export class OutboxConflict extends Error {}

const money = (value: number) => value.toFixed(2);

function codeOf(tableId: string | undefined): string {
  return (tableId && tableCodes.get(tableId)) ?? "?";
}

function itemsLabel(items: QueuedItem[], tableCode: string): string {
  return `Gọi ${items.map((item) => `${item.quantity} ${item.name}`).join(", ")} · bàn ${tableCode}`;
}

/**
 * Đưa thao tác vào hàng đợi và trả kết quả tạm có cùng dạng với response thật, để màn hình chạy tiếp
 * như khi có mạng. Ném OutboxConflict nếu thao tác trỏ tới món tạm đã được gửi đi (màn hình cần tải lại).
 */
export function enqueue(method: string, rawPath: string, body: unknown, key: string): unknown {
  const route = matchRoute(method, rawPath, body);
  if (!route) throw new Error(`Không xếp hàng được ${method} ${rawPath}`);
  const entries = loadEntries();
  const map = loadMap();
  const base = { key, createdAt: Date.now(), method: route.method, path: route.path, kind: route.kind, status: "pending" as const };
  const now = new Date().toISOString();
  const [first, second] = route.ids;

  switch (route.kind) {
    case "open": {
      const guestCount = isObject(body) ? Number(body.guest_count ?? 1) : 1;
      const tmp = newTmp();
      sessionTable.set(tmp, first!);
      entries.push({ ...base, body, creates: tmp, tableId: first, tableCode: codeOf(first), guestCount, label: `Mở bàn ${codeOf(first)} (${guestCount} khách)` });
      saveOutbox(entries);
      return { id: tmp, table_id: first, status: "OPEN", guest_count: guestCount, opened_at: now };
    }
    case "order": {
      const sessionId = isObject(body) ? String(body.table_session_id) : "";
      const tableId = entries.find((entry) => entry.creates === sessionId)?.tableId ?? sessionTable.get(sessionId) ?? sessionTable.get(realId(sessionId, map) ?? "");
      const tmp = newTmp();
      entries.push({ ...base, body, creates: tmp, sessionId, tableId, tableCode: codeOf(tableId), label: `Tạo đơn bàn ${codeOf(tableId)}` });
      saveOutbox(entries);
      return { id: tmp, table_session_id: sessionId, status: "NEW", current_version: 1, created_at: now, items: [] };
    }
    case "items": {
      const lines = isObject(body) && Array.isArray(body.items) ? (body.items as Record<string, unknown>[]) : [];
      const items: QueuedItem[] = lines.map((line) => {
        const menuId = String(line.menu_item_id);
        const known = menuIndex.get(menuId);
        const options = Array.isArray(line.modifier_option_ids) ? (line.modifier_option_ids as string[]) : [];
        return {
          tmpId: newTmp(),
          menu_item_id: menuId,
          quantity: Number(line.quantity ?? 1),
          note: (line.note as string | null | undefined) ?? null,
          ...(options.length ? { modifier_option_ids: options } : {}),
          name: (known?.name ?? "Món") + (options.length ? " (có tùy chọn)" : ""),
          unit_price: known?.price ?? "0",
        };
      });
      const tableId = tableOfOrder(first!, entries, map);
      entries.push({ ...base, orderId: first, tableId, tableCode: codeOf(tableId), items, label: itemsLabel(items, codeOf(tableId)) });
      saveOutbox(entries);
      return {};
    }
    case "update":
    case "remove": {
      if (isTmp(second)) {
        const owner = entries.find((entry) => entry.items?.some((item) => item.tmpId === second));
        if (!owner?.items) throw new OutboxConflict("Món vừa được gửi lên máy chủ. Đã tải lại đơn.");
        if (route.kind === "remove") {
          owner.items = owner.items.filter((item) => item.tmpId !== second);
          if (owner.items.length === 0) entries.splice(entries.indexOf(owner), 1);
        } else {
          const item = owner.items.find((candidate) => candidate.tmpId === second)!;
          if (isObject(body) && body.quantity !== undefined) item.quantity = Number(body.quantity);
          if (isObject(body) && "note" in body) item.note = (body.note as string | null) ?? null;
        }
        owner.label = itemsLabel(owner.items, owner.tableCode ?? "?");
        saveOutbox(entries);
        return {};
      }
      const tableId = tableOfOrder(first!, entries, map);
      entries.push({ ...base, body, orderId: first, itemId: second, tableId, tableCode: codeOf(tableId), label: `${route.kind === "remove" ? "Bỏ món" : "Sửa món"} · bàn ${codeOf(tableId)}` });
      saveOutbox(entries);
      return {};
    }
    case "send":
    case "billing": {
      const tableId = tableOfOrder(first!, entries, map);
      entries.push({ ...base, orderId: first, tableId, tableCode: codeOf(tableId), label: `${route.kind === "send" ? "Gửi bếp" : "Yêu cầu thanh toán"} · bàn ${codeOf(tableId)}` });
      saveOutbox(entries);
      return {};
    }
    case "payment": {
      const tableId = tableOfOrder(first!, entries, map) ?? orderTable.get(realId(first, map) ?? "");
      const payment = queuedPayment({ ...base, body, orderId: first }, map);
      entries.push({ ...base, body, orderId: first, tableId, tableCode: codeOf(tableId), label: `Thu tiền mặt ${vnd(payment.amount)} · bàn ${codeOf(tableId)}` });
      saveOutbox(entries);
      return { payment, order_status: "BILLING", summary: null };
    }
  }
}

const vnd = (value: string) => `${Number(value).toLocaleString("vi-VN")} ₫`;

/** Dòng khoản thu tạm, cùng dạng PaymentOut, để màn thanh toán hiện "Đã thu, chưa đồng bộ". */
function queuedPayment(entry: Pick<OutboxEntry, "key" | "createdAt" | "body" | "orderId">, map: Record<string, string>): PaymentRecord {
  const body = isObject(entry.body) ? entry.body : {};
  const amount = money(Number(body.amount ?? body.expected_total ?? 0));
  const received = body.cash_received != null ? money(Number(body.cash_received)) : amount;
  return {
    id: `queued-${entry.key}`,
    order_id: realId(entry.orderId, map) ?? "",
    method: "CASH",
    amount,
    status: QUEUED_PAYMENT_STATUS,
    refunded_amount: money(0),
    cash_received: received,
    change_due: money(Number(received) - Number(amount)),
    created_at: new Date(entry.createdAt).toISOString(),
  } as PaymentRecord;
}

/** Danh sách khoản thu của đơn: thêm khoản thu tiền mặt đang chờ gửi, trừ vào số còn lại. */
function applyPayments(data: OrderPayments, entries: OutboxEntry[], map: Record<string, string>): OrderPayments {
  const id = realId(data.order_id, map);
  const queued = entries
    .filter((entry) => entry.kind === "payment" && realId(entry.orderId, map) === id)
    .map((entry) => queuedPayment(entry, map));
  if (queued.length === 0) return data;
  const extra = queued.reduce((sum, payment) => sum + Number(payment.amount), 0);
  return {
    ...data,
    payments: [...data.payments, ...queued],
    summary: {
      ...data.summary,
      paid: money(Number(data.summary.paid) + extra),
      remaining: money(Math.max(0, Number(data.summary.remaining) - extra)),
    },
  };
}

function tableOfOrder(orderId: string, entries: OutboxEntry[], map: Record<string, string>): string | undefined {
  const created = entries.find((entry) => entry.creates === orderId);
  if (created?.tableId) return created.tableId;
  return entries.find((entry) => realId(entry.orderId, map) === realId(orderId, map) && entry.tableId)?.tableId;
}

/** Thân request gửi lên server (mục gọi món dựng lại từ danh sách món có thể đã sửa tại chỗ). */
export function requestBody(entry: OutboxEntry): unknown {
  if (entry.kind !== "items") return entry.body;
  return {
    items: (entry.items ?? []).map((item) => ({
      menu_item_id: item.menu_item_id,
      quantity: item.quantity,
      note: item.note,
      ...(item.modifier_option_ids ? { modifier_option_ids: item.modifier_option_ids } : {}),
    })),
  };
}

// ---- chồng thao tác đang chờ lên dữ liệu đọc được --------------------------------

function pendingName(item: OrderItemDetail): string {
  return item.menu_item_name.endsWith(PENDING_SUFFIX) ? item.menu_item_name : item.menu_item_name + PENDING_SUFFIX;
}

export function applyOrder(order: OrderDetail, entries = loadEntries(), map = loadMap()): OrderDetail {
  const id = realId(order.id, map);
  const mine = entries.filter((entry) => entry.orderId && realId(entry.orderId, map) === id);
  if (mine.length === 0) return order;
  let items = order.items.map((item) => ({ ...item }));
  let status = order.status;
  for (const entry of mine) {
    if (entry.kind === "items") {
      for (const queued of entry.items ?? []) {
        items.push({
          id: queued.tmpId,
          menu_item_id: queued.menu_item_id,
          status: "CREATED",
          quantity: queued.quantity,
          unit_price: queued.unit_price,
          note: queued.note,
          source: "POS",
          priority: "NORMAL",
          modifiers: [],
          menu_item_name: queued.name + PENDING_SUFFIX,
          line_total: money(Number(queued.unit_price) * queued.quantity),
        });
      }
    } else if (entry.kind === "update" || entry.kind === "remove") {
      items = items.map((item) => {
        if (item.id !== entry.itemId) return item;
        if (entry.kind === "remove") return { ...item, status: "VOIDED", menu_item_name: pendingName(item) };
        const patch = isObject(entry.body) ? entry.body : {};
        const quantity = patch.quantity !== undefined ? Number(patch.quantity) : item.quantity;
        const perUnit = item.quantity > 0 ? Number(item.line_total) / item.quantity : Number(item.unit_price);
        return {
          ...item,
          quantity,
          note: "note" in patch ? ((patch.note as string | null) ?? null) : item.note,
          line_total: money(perUnit * quantity),
          menu_item_name: pendingName(item),
        };
      });
    } else if (entry.kind === "send") {
      items = items.map((item) => (item.status === "CREATED" ? { ...item, status: "SENT", menu_item_name: pendingName(item) } : item));
      if (status === "NEW") status = "SENT";
    } else if (entry.kind === "billing") {
      status = "BILLING";
    }
  }
  const subtotal = items.filter((item) => item.status !== "VOIDED").reduce((sum, item) => sum + Number(item.line_total), 0);
  const delta = subtotal - Number(order.subtotal);
  return {
    ...order,
    status,
    items,
    subtotal: money(subtotal),
    total: money(Number(order.total) + delta),
    amount_due: money(Number(order.amount_due) + delta),
  };
}

function synthOrder(entry: OutboxEntry, entries: OutboxEntry[], map: Record<string, string>): OrderDetail {
  const empty = money(0);
  return applyOrder({
    id: entry.creates!,
    table_session_id: realId(entry.sessionId, map) ?? "",
    table_id: entry.tableId ?? "",
    table_code: entry.tableCode ?? "?",
    status: "NEW",
    current_version: 1,
    created_at: new Date(entry.createdAt).toISOString(),
    customer_id: null,
    items: [],
    subtotal: empty,
    discount_total: empty,
    service_charge: empty,
    tax_total: empty,
    total: empty,
    pricing_rates: lastPricing ?? { vat_rate: "0", prices_include_vat: false, service_charge_rate: "0", locked: false },
    applied_reward: null,
    amount_paid: empty,
    amount_due: empty,
    has_pending_member: false,
  }, entries, map);
}

function applyTable(table: TableDetailResponse, entries: OutboxEntry[], map: Record<string, string>): TableDetailResponse {
  const open = entries.find((entry) => entry.kind === "open" && entry.tableId === table.id);
  let { current_session: session, status } = table;
  if (open && !session) {
    session = { id: open.creates!, table_id: table.id, status: "OPEN", guest_count: open.guestCount ?? 1, opened_at: new Date(open.createdAt).toISOString() };
    status = "OCCUPIED";
  }
  const orders = table.orders.map((order) => applyOrder(order, entries, map));
  const known = new Set(orders.map((order) => order.id));
  for (const entry of entries) {
    if (entry.kind !== "order" || !session || realId(entry.sessionId, map) !== realId(session.id, map)) continue;
    if (known.has(realId(entry.creates, map) ?? "")) continue;
    orders.push(synthOrder(entry, entries, map));
  }
  if (orders.some((order) => order.status === "BILLING") && status === "OCCUPIED") status = "BILLING";
  return { ...table, current_session: session ?? null, status, orders };
}

function applyTableList(rows: TableDashboardItem[], entries: OutboxEntry[]): TableDashboardItem[] {
  return rows.map((row) => {
    const mine = entries.filter((entry) => entry.tableId === row.id);
    if (mine.length === 0) return row;
    const open = mine.find((entry) => entry.kind === "open");
    const queuedItems = mine.reduce((sum, entry) => sum + (entry.items ?? []).reduce((n, item) => n + item.quantity, 0), 0);
    return {
      ...row,
      ...(open && !row.current_session_id
        ? { status: "OCCUPIED", current_session_id: open.creates!, guest_count: open.guestCount ?? 1, opened_at: new Date(open.createdAt).toISOString() }
        : {}),
      ...(mine.some((entry) => entry.kind === "billing") ? { status: "BILLING" } : {}),
      ordered_items: row.ordered_items + queuedItems,
    };
  });
}

/** Ghi nhớ tên món/mã bàn rồi chồng thao tác đang chờ lên dữ liệu vừa đọc. */
export function overlayGet<T>(path: string, data: T): T {
  learnFromGet(path, data);
  const entries = loadEntries();
  if (entries.length === 0) return data;
  const map = loadMap();
  const bare = stripQuery(path);
  if (bare === "/tables" && Array.isArray(data)) return applyTableList(data as TableDashboardItem[], entries) as T;
  if (/^\/tables\/[^/]+$/.test(bare) && isObject(data)) return applyTable(data as unknown as TableDetailResponse, entries, map) as T;
  if (/^\/orders\/[^/]+$/.test(bare) && isObject(data)) return applyOrder(data as unknown as OrderDetail, entries, map) as T;
  if (/^\/orders\/[^/]+\/payments$/.test(bare) && isObject(data)) return applyPayments(data as unknown as OrderPayments, entries, map) as T;
  return data;
}

/** GET trỏ tới mã tạm chưa có trên server (đơn tạo khi mất mạng). */
export function synthGet(path: string): unknown {
  const match = /^\/orders\/(tmp-[0-9a-f-]{36})$/.exec(stripQuery(path));
  if (!match) return undefined;
  const entries = loadEntries();
  const entry = entries.find((candidate) => candidate.creates === match[1]);
  return entry ? synthOrder(entry, entries, loadMap()) : undefined;
}

/**
 * GET không tới được server và chưa có bản lưu: dựng chi tiết bàn từ sơ đồ bàn đã đọc, chỉ khi bàn trống
 * hoặc vừa mở lúc mất mạng. Bàn đang phục vụ thì không đoán (tránh tạo đơn thứ hai cho phiên có thật).
 */
export function fallbackGet(path: string): unknown {
  const match = /^\/tables\/([^/]+)$/.exec(stripQuery(path));
  const row = match ? tableRows.get(decodeURIComponent(match[1]!)) : undefined;
  if (!row) return undefined;
  const entries = loadEntries();
  const opened = entries.some((entry) => entry.kind === "open" && entry.tableId === row.id);
  if (row.status !== "AVAILABLE" && !opened) return undefined;
  const detail: TableDetailResponse = {
    id: row.id,
    code: row.code,
    seats: row.seats,
    status: "AVAILABLE",
    area_id: row.area_id ?? null,
    area_name: row.area_name ?? null,
    pos_x: row.pos_x ?? null,
    pos_y: row.pos_y ?? null,
    rotated: row.rotated,
    shape: row.shape,
    current_session: null,
    orders: [],
  };
  return applyTable(detail, entries, loadMap());
}

/** Bỏ một mục và mọi mục phía sau dùng mã tạm nó tạo ra. */
export function discardEntry(key: string): void {
  const entries = loadEntries();
  const dropped = new Set<string>();
  const removeKeys = new Set([key]);
  const target = entries.find((entry) => entry.key === key);
  if (target?.creates) dropped.add(target.creates);
  for (const entry of entries) {
    const refs = JSON.stringify([entry.path, entry.body, entry.sessionId, entry.orderId]).match(TMP_RE) ?? [];
    if (refs.some((ref) => dropped.has(ref))) {
      removeKeys.add(entry.key);
      if (entry.creates) dropped.add(entry.creates);
    }
  }
  saveOutbox(entries.filter((entry) => !removeKeys.has(entry.key)));
}

/** Mở bàn bị từ chối vì bàn đã có phiên: dùng phiên đang có cho các mục phía sau. */
export function attachToSession(key: string, sessionId: string): void {
  const entries = loadEntries();
  const map = loadMap();
  const target = entries.find((entry) => entry.key === key);
  if (!target?.creates) return;
  map[target.creates] = sessionId;
  saveOutbox(entries.filter((entry) => entry.key !== key), map);
}

/** Mở bàn bị từ chối: chuyển sang bàn khác rồi gửi lại. */
export function moveOpenToTable(key: string, tableId: string, tableCode: string): void {
  const entries = loadEntries();
  const target = entries.find((entry) => entry.key === key);
  if (!target || target.kind !== "open") return;
  target.path = `/tables/${encodeURIComponent(tableId)}/open-session`;
  target.tableId = tableId;
  target.tableCode = tableCode;
  target.label = `Mở bàn ${tableCode} (${target.guestCount ?? 1} khách)`;
  target.status = "pending";
  delete target.error;
  for (const entry of entries) {
    if (entry !== target && entriesShareSession(entry, target, entries)) {
      entry.tableId = tableId;
      entry.tableCode = tableCode;
    }
  }
  saveOutbox(entries);
}

function entriesShareSession(entry: OutboxEntry, open: OutboxEntry, entries: OutboxEntry[]): boolean {
  if (entry.sessionId === open.creates) return true;
  const order = entries.find((candidate) => candidate.creates === entry.orderId);
  return order?.sessionId === open.creates;
}

export function retryEntry(key: string): void {
  const entries = loadEntries();
  const target = entries.find((entry) => entry.key === key);
  if (!target) return;
  target.status = "pending";
  delete target.error;
  saveOutbox(entries);
}
