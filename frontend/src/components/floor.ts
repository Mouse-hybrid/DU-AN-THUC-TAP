import type { components } from "../api/schema";

// Mặt bằng là lưới FLOOR_COLS x FLOOR_ROWS ô; pos_x/pos_y lưu theo ô (góc trên trái của bàn).
export const FLOOR_CELL = 48;
export const FLOOR_COLS = 20;
export const FLOOR_ROWS = 12;

/** Số ô bàn chiếm (rộng, cao); xoay dọc thì đổi chiều. Khớp tables.footprint ở backend. */
export function floorSizeOf(seats: number, rotated = false): { w: number; h: number } {
  const size = seats >= 6 ? { w: 4, h: 2 } : { w: 2, h: 2 };
  return rotated ? { w: size.h, h: size.w } : size;
}

export type FloorTone = "available" | "occupied" | "billing" | "cleaning" | "reserved" | "delayed" | "neutral";

export function floorToneOf(status: string): FloorTone {
  if (status === "AVAILABLE") return "available";
  if (status === "OCCUPIED") return "occupied";
  if (status === "BILLING") return "billing";
  if (status === "CLEANING") return "cleaning";
  if (status === "RESERVED") return "reserved";
  if (status === "DELAYED") return "delayed";
  return "neutral";
}

export const FLOOR_LEGEND: { tone: FloorTone; label: string }[] = [
  { tone: "available", label: "Trống" },
  { tone: "occupied", label: "Đang phục vụ" },
  { tone: "billing", label: "Chờ thanh toán" },
  { tone: "cleaning", label: "Đang dọn" },
  { tone: "reserved", label: "Đã đặt" },
  { tone: "delayed", label: "Chậm phục vụ" },
];

export type DecorItem = components["schemas"]["DecorItem"];
export type DecorShape = Omit<DecorItem, "x" | "y">;

/** Bộ vật trang trí kéo vào mặt bằng; kích thước tính theo ô lưới. */
export const DECOR_KIT: { key: string; label: string; shape: DecorShape }[] = [
  { key: "wall-h", label: "Tường ngang", shape: { kind: "WALL", w: 4, h: 1 } },
  { key: "wall-v", label: "Tường dọc", shape: { kind: "WALL", w: 1, h: 4 } },
  { key: "door", label: "Cửa ra vào", shape: { kind: "DOOR", w: 2, h: 1 } },
  { key: "plant", label: "Cây xanh", shape: { kind: "PLANT", w: 1, h: 1 } },
  { key: "bar", label: "Quầy bar", shape: { kind: "BAR", w: 6, h: 1 } },
];

export const DECOR_LABEL: Record<DecorItem["kind"], string> = {
  WALL: "Tường",
  DOOR: "Cửa",
  PLANT: "Cây xanh",
  BAR: "Quầy bar",
};

interface PlacedTable {
  id: string;
  code: string;
  seats: number;
  area_id?: string | null;
  pos_x?: number | null;
  pos_y?: number | null;
  rotated?: boolean;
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
    const size = floorSizeOf(other.seats, other.rotated);
    return rect.x < other.pos_x + size.w && other.pos_x < rect.x + rect.w
      && rect.y < other.pos_y + size.h && other.pos_y < rect.y + rect.h;
  });
}
