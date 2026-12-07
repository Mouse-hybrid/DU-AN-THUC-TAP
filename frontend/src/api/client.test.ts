import { beforeEach, expect, it, vi } from "vitest";
import { apiRequest } from "./client";

const data = new Map<string, string>();

beforeEach(() => {
  data.clear();
  vi.stubGlobal("window", Object.assign(new EventTarget(), { setTimeout, clearTimeout }));
  vi.stubGlobal("navigator", { onLine: true });
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
  });
});

it("lỗi mạng: mặc định gửi lại 1 lần, noRetry thì không gửi lại (QA-LAY-016)", async () => {
  const fetchMock = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"));
  vi.stubGlobal("fetch", fetchMock);

  await expect(apiRequest("/probe", { method: "PATCH", body: {}, auth: false, idempotencyKey: "k1" })).rejects.toMatchObject({ status: 0 });
  expect(fetchMock).toHaveBeenCalledTimes(2);

  fetchMock.mockClear();
  await expect(apiRequest("/probe", { method: "PATCH", body: {}, auth: false, idempotencyKey: "k2", noRetry: true })).rejects.toMatchObject({ status: 0 });
  expect(fetchMock).toHaveBeenCalledTimes(1);
});
