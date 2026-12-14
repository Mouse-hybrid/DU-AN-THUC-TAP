import type { components } from "../api/schema";
import { getStatusMeta } from "./status";

// Mặt bằng là lưới cols x rows ô (mỗi tầng một cỡ); pos_x/pos_y lưu theo ô (góc trên trái của bàn).
export const FLOOR_CELL = 48;
export const FLOOR_COLS = 20; // cỡ mặc định khi tầng chưa có cỡ riêng
export const FLOOR_ROWS = 12;
/** Cỡ mặt bằng cho phép; khớp AREA_MIN/MAX_* ở backend/app/schemas/areas.py. */
export const FLOOR_LIMITS = { minCols: 8, maxCols: 40, minRows: 6, maxRows: 30 };

export type TableShape = "RECT" | "ROUND" | "BOOTH" | "STOOL";

export const SHAPE_LABEL: Record<TableShape, string> = {
  RECT: "Bàn vuông / chữ nhật",
  ROUND: "Bàn tròn",
  BOOTH: "Bàn sofa",
  STOOL: "Ghế quầy bar",
};

/** Số chỗ cho phép theo kiểu bàn; khớp SHAPE_SEATS ở backend/app/api/v1/tables.py. */
export const SHAPE_SEATS: Record<TableShape, number[]> = {
  RECT: [2, 4, 6, 8, 10, 12],
  ROUND: [2, 4, 6, 8, 10, 12],
  BOOTH: [2, 4, 6],
  STOOL: [1],
};

/** Bàn mẫu trong bộ kit, gom theo kiểu. */
// 07/12: bàn vuông chỉ có loại 2 chỗ (ghép để thành bàn lớn), bàn tròn chọn số ghế khi đặt, sofa chỉ 4 chỗ.
export const TABLE_KIT: { shape: TableShape; seats: number[] }[] = [
  { shape: "RECT", seats: [2] },
  { shape: "ROUND", seats: [4] },
  { shape: "BOOTH", seats: [4] },
  { shape: "STOOL", seats: [1] },
];

export function asShape(value: string | undefined | null): TableShape {
  return value === "ROUND" || value === "BOOTH" || value === "STOOL" ? value : "RECT";
}

/** Số ô bàn chiếm (rộng, cao); xoay dọc thì đổi chiều. Khớp tables.footprint ở backend. */
export function floorSizeOf(seats: number, rotated = false, shape: string = "RECT"): { w: number; h: number } {
  if (shape === "STOOL") return { w: 1, h: 1 };
  if (shape === "ROUND") {
    const side = seats <= 4 ? 2 : seats <= 8 ? 3 : 4;
    return { w: side, h: side };
  }
  const size = { w: seats <= 4 ? 2 : seats <= 8 ? 4 : 6, h: 2 };
  return rotated ? { w: size.h, h: size.w } : size;
}

export type FloorTone = "available" | "seated" | "occupied" | "billing" | "cleaning" | "reserved" | "delayed" | "neutral";

/** `orderedItems` = số món đã gọi của phiên đang mở (GET /tables); 0 thì bàn đã mở nhưng khách chưa gọi món. */
export function floorToneOf(status: string, orderedItems?: number): FloorTone {
  if (status === "AVAILABLE") return "available";
  if (status === "OCCUPIED" && orderedItems === 0) return "seated";
  if (status === "OCCUPIED") return "occupied";
  if (status === "BILLING") return "billing";
  if (status === "CLEANING") return "cleaning";
  if (status === "RESERVED") return "reserved";
  if (status === "DELAYED") return "delayed";
  return "neutral";
}

/** Nhãn trạng thái bàn cho chữ/aria: bàn đã mở chưa gọi món có nhãn riêng, còn lại theo status. */
export function tableStateLabel(table: { status: string; ordered_items?: number }): string {
  return floorToneOf(table.status, table.ordered_items) === "seated" ? "Đã mở, chưa gọi món" : getStatusMeta(table.status).label;
}

export const FLOOR_LEGEND: { tone: FloorTone; label: string }[] = [
  { tone: "available", label: "Trống" },
  { tone: "seated", label: "Đã mở, chưa gọi món" },
  { tone: "occupied", label: "Đang phục vụ" },
  { tone: "billing", label: "Chờ thanh toán" },
  { tone: "cleaning", label: "Đang dọn" },
  { tone: "reserved", label: "Đã đặt" },
  { tone: "delayed", label: "Chậm phục vụ" },
];

export type DecorItem = components["schemas"]["DecorItem"];
export type DecorShape = Omit<DecorItem, "x" | "y">;

/** Bộ vật trang trí kéo vào mặt bằng; kích thước tính theo ô lưới. Vách và khu thì vẽ bằng một lần kéo. */
export const DECOR_KIT: { key: string; label: string; shape: DecorShape }[] = [
  { key: "door", label: "Cửa ra vào", shape: { kind: "DOOR", w: 2, h: 1 } },
  { key: "plant", label: "Cây xanh", shape: { kind: "PLANT", w: 1, h: 1 } },
  { key: "bar", label: "Quầy bar", shape: { kind: "BAR", w: 6, h: 1 } },
];

/**
 * Xoay vật trang trí 90° theo chiều kim đồng hồ: đổi w/h. Cửa thì đổi thêm hướng mở để đi đủ 4 hướng:
 * lên (ngang) → phải (dọc, flip) → xuống (ngang, flip) → trái (dọc) → lên.
 */
export function turnDecor<T extends DecorShape>(decor: T): T {
  const turned = { ...decor, w: decor.h, h: decor.w };
  if (decor.kind !== "DOOR") return turned;
  const vertical = decor.h > decor.w;
  return { ...turned, flip: vertical ? Boolean(decor.flip) : !decor.flip };
}

export const DECOR_LABEL: Record<DecorItem["kind"], string> = {
  WALL: "Tường",
  DOOR: "Cửa",
  PLANT: "Cây xanh",
  BAR: "Quầy bar",
  ZONE: "Khu",
};

interface PlacedTable {
  id: string;
  code: string;
  seats: number;
  area_id?: string | null;
  pos_x?: number | null;
  pos_y?: number | null;
  rotated?: boolean;
  shape?: string;
}

/** Bàn (khác excludeId) đang chiếm một ô trong vùng (x, y, w, h) của khu; khớp kiểm tra 409 ở backend. */
export function tableOverlapping<T extends PlacedTable>(
  tables: T[],
  areaId: string,
  rect: { x: number; y: number; w: number; h: number },
  excludeId?: string,
): T | undefined {
  return tables.find((other) => {
    if (other.id === excludeId || other.area_id !== areaId || other.pos_x == null || other.pos_y == null) return false;
    const size = floorSizeOf(other.seats, other.rotated, other.shape);
    return rect.x < other.pos_x + size.w && other.pos_x < rect.x + rect.w
      && rect.y < other.pos_y + size.h && other.pos_y < rect.y + rect.h;
  });
}

export interface MergePlan<T> {
  target: T;
  seats: number;
  rotated: boolean;
  x: number;
  y: number;
}

/**
 * Ghép bàn (07/12): thả bàn chữ nhật đè lên hoặc sát cạnh một bàn chữ nhật khác thì gộp thành một bàn.
 * Ghép theo hàng ngang thì bàn nằm ngang, theo cột dọc thì bàn đứng dọc. Trả null nếu không ghép được
 * (không có bàn bên cạnh, quá số chỗ tối đa, bàn ghép xong đè lên bàn khác hoặc tràn mặt bằng).
 */
export function mergePlan<T extends PlacedTable>(
  tables: T[],
  areaId: string,
  rect: { x: number; y: number; w: number; h: number },
  seats: number,
  bounds: { cols: number; rows: number },
  excludeId?: string,
): MergePlan<T> | null {
  for (const other of tables) {
    if (other.id === excludeId || other.area_id !== areaId || other.pos_x == null || other.pos_y == null) continue;
    if (asShape(other.shape) !== "RECT") continue;
    const size = floorSizeOf(other.seats, other.rotated, other.shape);
    const ox = other.pos_x;
    const oy = other.pos_y;
    const rowsMeet = rect.y < oy + size.h && oy < rect.y + rect.h;
    const colsMeet = rect.x < ox + size.w && ox < rect.x + rect.w;
    const touching = (rowsMeet && (rect.x <= ox + size.w && ox <= rect.x + rect.w)) || (colsMeet && (rect.y <= oy + size.h && oy <= rect.y + rect.h));
    if (!touching) continue;
    const total = other.seats + seats;
    if (!SHAPE_SEATS.RECT.includes(total)) return null;
    const dx = rect.x + rect.w / 2 - (ox + size.w / 2);
    const dy = rect.y + rect.h / 2 - (oy + size.h / 2);
    const rotated = Math.abs(dy) > Math.abs(dx);
    const merged = floorSizeOf(total, rotated, "RECT");
    const x = Math.min(rotated ? ox : Math.min(rect.x, ox), bounds.cols - merged.w);
    const y = Math.min(rotated ? Math.min(rect.y, oy) : oy, bounds.rows - merged.h);
    if (x < 0 || y < 0) return null;
    const others = tables.filter((table) => table.id !== other.id && table.id !== excludeId);
    if (tableOverlapping(others, areaId, { x, y, ...merged })) return null;
    return { target: other, seats: total, rotated, x, y };
  }
  return null;
}

/** Bàn có tâm nằm trong khu `zone`: dùng tính sức chứa của khu. */
export function tablesInZone<T extends PlacedTable>(tables: T[], areaId: string, zone: { x: number; y: number; w: number; h: number }): T[] {
  return tables.filter((table) => {
    if (table.area_id !== areaId || table.pos_x == null || table.pos_y == null) return false;
    const size = floorSizeOf(table.seats, table.rotated, table.shape);
    const cx = table.pos_x + size.w / 2;
    const cy = table.pos_y + size.h / 2;
    return cx > zone.x && cx < zone.x + zone.w && cy > zone.y && cy < zone.y + zone.h;
  });
}

/** Ô xa nhất mà bàn và vật trang trí đang chiếm: mặt bằng không được thu nhỏ hơn cỡ này. */
export function contentExtent<T extends PlacedTable>(tables: T[], areaId: string, decor: DecorItem[]): { cols: number; rows: number } {
  let cols = 0;
  let rows = 0;
  for (const table of tables) {
    if (table.area_id !== areaId || table.pos_x == null || table.pos_y == null) continue;
    const size = floorSizeOf(table.seats, table.rotated, table.shape);
    cols = Math.max(cols, table.pos_x + size.w);
    rows = Math.max(rows, table.pos_y + size.h);
  }
  for (const item of decor) {
    cols = Math.max(cols, item.x + item.w);
    rows = Math.max(rows, item.y + item.h);
  }
  return { cols, rows };
}
