import { pickupItem, serveItem } from "../api/orders";
import { createIdempotencyKey } from "./idempotency";

export interface ReadyLine {
  orderId: string;
  id: string;
  status: string;
}

/** Món của bàn mà phục vụ lấy được: bếp xong (READY) hoặc đã lấy nhưng chưa ghi mang ra (PICKED_UP). */
export function servableLines(orders: { id: string; items: { id: string; status: string }[] }[]): ReadyLine[] {
  return orders.flatMap((order) =>
    order.items.filter((item) => item.status === "READY" || item.status === "PICKED_UP").map((item) => ({ orderId: order.id, id: item.id, status: item.status })),
  );
}

export class PartialServeError extends Error {
  constructor(readonly served: number, readonly cause: unknown) {
    super("Lấy món dở dang");
  }
}

/**
 * Lấy món cả bàn trong 1 lần bấm (07/12): mỗi món READY -> PICKED_UP -> SERVED, lần lượt.
 * Lỗi giữa chừng thì báo số món đã lấy được (PartialServeError) để màn hình nói rõ và tải lại.
 */
export async function serveReadyLines(lines: ReadyLine[], api = { pickupItem, serveItem }): Promise<number> {
  let served = 0;
  for (const line of lines) {
    try {
      if (line.status === "READY") await api.pickupItem(line.orderId, line.id, createIdempotencyKey());
      await api.serveItem(line.orderId, line.id, createIdempotencyKey());
      served += 1;
    } catch (error) {
      throw new PartialServeError(served, error);
    }
  }
  return served;
}
