import { expect, it, vi } from "vitest";
import { PartialServeError, serveReadyLines, servableLines } from "./serveReady";

vi.mock("../api/orders", () => ({ pickupItem: vi.fn(), serveItem: vi.fn() }));

it("chọn món READY/PICKED_UP của mọi đơn trên bàn", () => {
  const lines = servableLines([
    { id: "o1", items: [{ id: "a", status: "READY" }, { id: "b", status: "SERVED" }, { id: "c", status: "PICKED_UP" }] },
    { id: "o2", items: [{ id: "d", status: "PREPARING" }, { id: "e", status: "READY" }] },
  ]);
  expect(lines.map((line) => `${line.orderId}/${line.id}`)).toEqual(["o1/a", "o1/c", "o2/e"]);
});

it("READY thì lấy rồi ghi mang ra, PICKED_UP chỉ ghi mang ra; lỗi giữa chừng báo số đã lấy", async () => {
  const calls: string[] = [];
  const api = {
    pickupItem: vi.fn(async (_order: string, id: string) => { calls.push(`pickup:${id}`); return {} as never; }),
    serveItem: vi.fn(async (_order: string, id: string) => {
      if (id === "x") throw new Error("409");
      calls.push(`serve:${id}`);
      return {} as never;
    }),
  };
  const served = await serveReadyLines([{ orderId: "o", id: "a", status: "READY" }, { orderId: "o", id: "c", status: "PICKED_UP" }], api);
  expect(served).toBe(2);
  expect(calls).toEqual(["pickup:a", "serve:a", "serve:c"]);

  const partial = serveReadyLines([{ orderId: "o", id: "a", status: "PICKED_UP" }, { orderId: "o", id: "x", status: "PICKED_UP" }], api);
  await expect(partial).rejects.toBeInstanceOf(PartialServeError);
  await expect(partial).rejects.toMatchObject({ served: 1 });
});
