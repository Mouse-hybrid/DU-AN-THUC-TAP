import { orderShortCode, parseApiTimestamp } from "./format";

export const SLA_LABELS: Record<string, string> = {
  NORMAL: "Đúng tiến độ",
  WARNING: "Sắp trễ",
  DELAYED: "Trễ",
  CRITICAL: "Rất trễ",
};

/** Mã phiếu tạm hiển thị trên phiếu bếp: "B4-1A2B" (backend chưa có mã phiếu riêng). */
export function ticketCode(tableCode: string, orderId: string): string {
  return `${tableCode}-${orderShortCode(orderId)}`;
}

/** Gợi ý nấu cho phiếu chờ (backend tính suggested_start_at): "Nấu ngay" khi đã tới giờ, ngược lại "Nấu sau Xp". */
export function cookHint(
  entry: { status: string; suggested_start_at?: string | null },
  nowMs: number,
): { now: boolean; label: string } | null {
  if (entry.status !== "QUEUED" || !entry.suggested_start_at) return null;
  const startMs = parseApiTimestamp(entry.suggested_start_at);
  if (startMs === null) return null;
  const diff = startMs - nowMs;
  if (diff <= 0) return { now: true, label: "Nấu ngay" };
  return { now: false, label: `Nấu sau ${Math.ceil(diff / 60000)}p` };
}
