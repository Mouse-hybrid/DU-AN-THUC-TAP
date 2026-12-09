import { orderShortCode, parseApiTimestamp } from "./format";

export const SLA_LABELS: Record<string, string> = {
  NORMAL: "Đúng tiến độ",
  WARNING: "Sắp trễ",
  DELAYED: "Trễ",
  CRITICAL: "Rất trễ",
};

/** Nhãn ưu tiên trên phiếu bếp; NORMAL không hiện nhãn. Thứ tự xếp: RUSH > VIP > ALLERGY. */
export const PRIORITY_LABELS: Record<string, string> = {
  RUSH: "Gấp",
  VIP: "VIP",
  ALLERGY: "Dị ứng",
};

/** Giờ xong dự kiến (backend tính eta_at = giờ bắt đầu + định mức lúc gửi bếp): "Xong ~12:35". */
export function etaLabel(etaAt: string | null | undefined): string | null {
  const ms = parseApiTimestamp(etaAt);
  if (ms === null) return null;
  const time = new Date(ms).toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" });
  return `Xong ~${time}`;
}

/** Gom món theo bàn thành từng thẻ (một bàn có thể có nhiều đơn), giữ thứ tự xuất hiện đầu tiên của bàn. */
export function groupByTable<T extends { table_code: string }>(entries: readonly T[]): T[][] {
  const groups = new Map<string, T[]>();
  for (const entry of entries) {
    const list = groups.get(entry.table_code);
    if (list) list.push(entry);
    else groups.set(entry.table_code, [entry]);
  }
  return [...groups.values()];
}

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

/** Các mức ưu tiên chọn được khi gọi món (NORMAL là mặc định). */
export const PRIORITY_OPTIONS: { value: "NORMAL" | "VIP" | "ALLERGY" | "RUSH"; label: string }[] = [
  { value: "NORMAL", label: "Thường" },
  { value: "VIP", label: "VIP" },
  { value: "ALLERGY", label: "Dị ứng" },
  { value: "RUSH", label: "Gấp" },
];
