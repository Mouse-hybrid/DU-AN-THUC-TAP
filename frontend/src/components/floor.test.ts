import { expect, it } from "vitest";
import { mergePlan, turnDecor, type DecorShape } from "./floor";

const A = "area-1";
const table = (id: string, x: number, y: number, seats = 2, shape = "RECT", rotated = false) =>
  ({ id, code: id, seats, area_id: A, pos_x: x, pos_y: y, shape, rotated });
const bounds = { cols: 20, rows: 12 };

it("ghép ngang khi thả sát cạnh trái/phải, dọc khi sát trên/dưới", () => {
  const tables = [table("B1", 4, 4)];
  const right = mergePlan(tables, A, { x: 6, y: 4, w: 2, h: 2 }, 2, bounds);
  expect(right).toMatchObject({ seats: 4, rotated: false, x: 4, y: 4 });
  const below = mergePlan(tables, A, { x: 4, y: 6, w: 2, h: 2 }, 2, bounds);
  expect(below).toMatchObject({ seats: 4, rotated: true, x: 4, y: 4 });
  const overlap = mergePlan(tables, A, { x: 5, y: 4, w: 2, h: 2 }, 2, bounds);
  expect(overlap?.target.id).toBe("B1");
});

it("không ghép: cách xa, chéo góc, bàn tròn, quá 12 chỗ, hoặc bàn ghép đè bàn khác", () => {
  expect(mergePlan([table("B1", 4, 4)], A, { x: 8, y: 4, w: 2, h: 2 }, 2, bounds)).toBeNull();
  expect(mergePlan([table("B1", 4, 4)], A, { x: 6, y: 6, w: 2, h: 2 }, 2, bounds)).toBeNull();
  expect(mergePlan([table("R1", 4, 4, 4, "ROUND")], A, { x: 6, y: 4, w: 2, h: 2 }, 2, bounds)).toBeNull();
  expect(mergePlan([table("B1", 4, 4, 12)], A, { x: 10, y: 4, w: 2, h: 2 }, 2, bounds)).toBeNull();
  // Thả ngay dưới bàn 6 chỗ: ghép dọc dù bên phải đã có B2.
  const crowded = [table("B1", 0, 0, 6), table("B2", 6, 0)];
  expect(mergePlan(crowded, A, { x: 0, y: 2, w: 2, h: 2 }, 2, bounds, undefined)).toMatchObject({ rotated: true });
  // Thả đè nửa bàn B1 (4 chỗ): bàn 6 chỗ rộng 4 ô từ x=4 lấn sang B2 ở x=7.
  expect(mergePlan([table("B1", 4, 0, 4), table("B2", 7, 0)], A, { x: 5, y: 0, w: 2, h: 2 }, 2, bounds)).toBeNull();
});

it("turnDecor: cửa xoay đủ 4 hướng rồi về chỗ cũ, vật khác chỉ đổi w/h", () => {
  const up: DecorShape = { kind: "DOOR", w: 2, h: 1 };
  const right = turnDecor(up);
  const down = turnDecor(right);
  const left = turnDecor(down);
  expect([right, down, left].map((d) => [d.w, d.h, Boolean(d.flip)])).toEqual([[1, 2, true], [2, 1, true], [1, 2, false]]);
  expect(turnDecor(left)).toMatchObject({ w: 2, h: 1, flip: false });
  expect(turnDecor({ kind: "BAR" as const, w: 6, h: 1 })).toEqual({ kind: "BAR", w: 1, h: 6 });
});
