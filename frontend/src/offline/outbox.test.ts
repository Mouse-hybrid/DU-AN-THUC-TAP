import { beforeEach, describe, expect, it, vi } from "vitest";
import type { OrderPayments } from "../api/payments";
import type { TableDetailResponse } from "../api/tables";
import { discardEntry, enqueue, isQueueable, loadEntries, overlayGet, PENDING_SUFFIX, QUEUED_PAYMENT_STATUS, synthGet } from "./outbox";
import { flushOutbox, type Sender } from "./sync";

function memoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() { return data.size; },
    clear: () => data.clear(),
    getItem: (key) => data.get(key) ?? null,
    key: (index) => [...data.keys()][index] ?? null,
    removeItem: (key) => void data.delete(key),
    setItem: (key, value) => void data.set(key, String(value)),
  };
}

const T1 = "11111111-1111-4111-8111-111111111111";
const T2 = "22222222-2222-4222-8222-222222222222";
const MENU = "33333333-3333-4333-8333-333333333333";
const REAL_ORDER = "44444444-4444-4444-8444-444444444444";

beforeEach(() => {
  vi.stubGlobal("window", new EventTarget());
  vi.stubGlobal("localStorage", memoryStorage());
  localStorage.setItem("pos_auth", JSON.stringify({ accessToken: "t", expiresAt: Date.now() + 3_600_000, staff: { id: "staff-1", role: "WAITER" } }));
  overlayGet("/menu", [{ id: MENU, name: "Phở bò", price: "65000.00" }]);
  overlayGet("/tables", [
    { id: T1, code: "B1", seats: 4, status: "AVAILABLE", ready_items: 0, ordered_items: 0 },
    { id: T2, code: "B2", seats: 4, status: "OCCUPIED", current_session_id: "s-real-2", ready_items: 0, ordered_items: 0 },
  ]);
});

/** Mở B1, tạo đơn, gọi 2 Phở, gửi bếp — như màn hình làm khi mất mạng. */
function queueOpenOrderSend(): string {
  const session = enqueue("POST", `/tables/${T1}/open-session`, { guest_count: 3 }, "k-open") as { id: string };
  const order = enqueue("POST", "/orders", { table_session_id: session.id }, "k-order") as { id: string };
  enqueue("POST", `/orders/${order.id}/items`, { items: [{ menu_item_id: MENU, quantity: 2 }] }, "k-items");
  enqueue("POST", `/orders/${order.id}/send-to-kitchen?expected_version=1`, undefined, "k-send");
  return order.id;
}

function fakeServer(fail: Record<string, number> = {}) {
  const calls: { method: string; path: string; body: unknown; key: string }[] = [];
  const send: Sender = async (method, path, body, key) => {
    calls.push({ method, path, body, key });
    if (fail[key] !== undefined) throw Object.assign(new Error(`lỗi ${fail[key]}`), { status: fail[key] });
    if (path.endsWith("/open-session")) return { id: "s-real-1" };
    if (path === "/orders") return { id: "o-real-1" };
    return {};
  };
  return { calls, send };
}

describe("hàng đợi mất mạng", () => {
  it("gửi đúng thứ tự, thay mã tạm bằng mã thật, bỏ expected_version, xong thì rỗng", async () => {
    queueOpenOrderSend();
    const server = fakeServer();
    expect(await flushOutbox(server.send)).toBe("done");
    expect(server.calls.map((call) => `${call.method} ${call.path}`)).toEqual([
      `POST /tables/${T1}/open-session`,
      "POST /orders",
      "POST /orders/o-real-1/items",
      "POST /orders/o-real-1/send-to-kitchen",
    ]);
    expect(server.calls[1]!.body).toEqual({ table_session_id: "s-real-1" });
    expect(server.calls[2]!.body).toEqual({ items: [{ menu_item_id: MENU, quantity: 2, note: null }] });
    expect(server.calls.map((call) => call.key)).toEqual(["k-open", "k-order", "k-items", "k-send"]);
    expect(loadEntries()).toEqual([]);
  });

  it("lỗi mạng giữa chừng: dừng, giữ phần còn lại, lần sau gửi tiếp với cùng khóa", async () => {
    queueOpenOrderSend();
    const first = fakeServer({ "k-order": 0 });
    expect(await flushOutbox(first.send)).toBe("retry");
    expect(loadEntries().map((entry) => entry.key)).toEqual(["k-order", "k-items", "k-send"]);
    const second = fakeServer();
    expect(await flushOutbox(second.send)).toBe("done");
    expect(second.calls[0]).toMatchObject({ path: "/orders", key: "k-order", body: { table_session_id: "s-real-1" } });
  });

  it("mục màn hình thêm trong lúc đang chờ mạng không bị ghi đè mất", async () => {
    queueOpenOrderSend();
    const send: Sender = async (_method, _path, _body, key) => {
      if (key === "k-open") {
        enqueue("POST", `/orders/${REAL_ORDER}/items`, { items: [{ menu_item_id: MENU, quantity: 1 }] }, "k-late");
        throw Object.assign(new Error("mất mạng"), { status: 0 });
      }
      return {};
    };
    expect(await flushOutbox(send)).toBe("retry");
    expect(loadEntries().map((entry) => entry.key)).toEqual(["k-open", "k-order", "k-items", "k-send", "k-late"]);
  });

  it("mở bàn bị từ chối: các bước phía sau chờ, thao tác độc lập vẫn gửi", async () => {
    queueOpenOrderSend();
    enqueue("POST", `/orders/${REAL_ORDER}/items`, { items: [{ menu_item_id: MENU, quantity: 1 }] }, "k-other");
    const server = fakeServer({ "k-open": 409 });
    expect(await flushOutbox(server.send)).toBe("done");
    expect(server.calls.map((call) => call.key)).toEqual(["k-open", "k-other"]);
    expect(loadEntries().map((entry) => [entry.key, entry.status])).toEqual([
      ["k-open", "failed"],
      ["k-order", "blocked"],
      ["k-items", "blocked"],
      ["k-send", "blocked"],
    ]);
    discardEntry("k-open");
    expect(loadEntries()).toEqual([]);
  });

  it("sửa và bỏ món còn chờ gửi thì sửa thẳng trong hàng đợi", () => {
    const orderId = queueOpenOrderSend();
    const order = synthGet(`/orders/${orderId}`) as { items: { id: string; quantity: number }[] };
    const tmpItem = order.items[0]!.id;
    enqueue("PATCH", `/orders/${orderId}/items/${tmpItem}`, { quantity: 5 }, "k-patch");
    const edited = loadEntries().find((entry) => entry.kind === "items")!;
    expect(edited.items![0]!.quantity).toBe(5);
    expect(edited.label).toBe("Gọi 5 Phở bò · bàn B1");
    enqueue("DELETE", `/orders/${orderId}/items/${tmpItem}`, undefined, "k-del");
    expect(loadEntries().some((entry) => entry.kind === "items")).toBe(false);
  });

  it("thu tiền mặt: chỉ tiền mặt có tổng đối chiếu được xếp hàng, hiện chưa đồng bộ, 409 thì nằm lại kèm lý do", async () => {
    const path = `/orders/${REAL_ORDER}/payments`;
    expect(isQueueable("POST", path, { method: "CARD", amount: "200000" })).toBe(false);
    expect(isQueueable("POST", path, { method: "CASH", amount: "200000" })).toBe(false);
    const result = enqueue("POST", path, { method: "CASH", amount: "200000", cash_received: "250000", expected_total: "200000.00" }, "k-pay") as { payment: { status: string; change_due: string } };
    expect(result.payment).toMatchObject({ status: QUEUED_PAYMENT_STATUS, change_due: "50000.00" });

    const listed = overlayGet(path, { order_id: REAL_ORDER, order_status: "BILLING", payments: [], summary: { total: "200000.00", paid: "0.00", refunded: "0.00", remaining: "200000.00" } } as unknown as OrderPayments);
    expect(listed.payments).toHaveLength(1);
    expect(listed.summary).toMatchObject({ paid: "200000.00", remaining: "0.00" });

    const server = fakeServer({ "k-pay": 409 });
    expect(await flushOutbox(server.send)).toBe("done");
    expect(server.calls[0]!.body).toMatchObject({ expected_total: "200000.00" });
    expect(loadEntries()).toMatchObject([{ key: "k-pay", status: "failed", error: "lỗi 409" }]);
  });

  it("chi tiết bàn đọc được hiện phiên tạm, đơn tạm và món chờ gửi kèm tạm tính", () => {
    queueOpenOrderSend();
    const cached = { id: T1, code: "B1", seats: 4, status: "AVAILABLE", rotated: false, shape: "SQUARE", current_session: null, orders: [] } as unknown as TableDetailResponse;
    const table = overlayGet(`/tables/${T1}`, cached);
    expect(table.status).toBe("OCCUPIED");
    expect(table.current_session?.guest_count).toBe(3);
    expect(table.orders[0]!.status).toBe("SENT");
    expect(table.orders[0]!.items[0]).toMatchObject({ quantity: 2, status: "SENT", menu_item_name: `Phở bò${PENDING_SUFFIX}` });
    expect(table.orders[0]!.subtotal).toBe("130000.00");
  });
});
