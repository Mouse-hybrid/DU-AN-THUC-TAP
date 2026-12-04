import { beforeEach, expect, it, vi } from "vitest";
import { askRelogin, getAuth, outboxKey, RELOGIN_EVENT } from "./storage";

const data = new Map<string, string>();
const target = new EventTarget();

beforeEach(() => {
  data.clear();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
  });
  vi.stubGlobal("window", Object.assign(target, { setTimeout: (fn: () => void) => fn() }));
});

function storeAuth(expiresAt: number) {
  data.set("pos_auth", JSON.stringify({ accessToken: "t", expiresAt, staff: { id: "s1", role: "CASHIER", username: "thu", full_name: "Thu" } }));
}

it("phiên hết hạn, không còn hàng đợi: đăng xuất như cũ", () => {
  storeAuth(Date.now() - 1);
  expect(getAuth()).toBeNull();
  expect(data.has("pos_auth")).toBe(false);
});

it("phiên hết hạn nhưng còn thao tác chờ gửi: giữ phiên và báo hộp thoại đăng nhập lại", () => {
  storeAuth(Date.now() - 1);
  data.set(outboxKey("q", "s1"), JSON.stringify([{ key: "k" }]));
  const asked = vi.fn();
  target.addEventListener(RELOGIN_EVENT, asked);
  expect(getAuth()?.staff.id).toBe("s1");
  expect(asked).toHaveBeenCalled();
  target.removeEventListener(RELOGIN_EVENT, asked);
});

it("server từ chối token còn hạn: coi như hết hạn mà không ghi lại token vào localStorage", () => {
  storeAuth(Date.now() + 60_000);
  data.set(outboxKey("q", "s1"), JSON.stringify([{ key: "k" }]));
  const before = data.get("pos_auth");
  expect(askRelogin()).toBe(true);
  expect(data.get("pos_auth")).toBe(before);
  expect(getAuth()?.expiresAt).toBe(0);
});
