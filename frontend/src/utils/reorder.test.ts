import { expect, it } from "vitest";
import { moveItem } from "./reorder";

it("moveItem chuyển phần tử lên, xuống và bỏ qua vị trí ngoài mảng", () => {
  expect(moveItem(["a", "b", "c", "d"], 3, 0)).toEqual(["d", "a", "b", "c"]);
  expect(moveItem(["a", "b", "c", "d"], 0, 2)).toEqual(["b", "c", "a", "d"]);
  expect(moveItem(["a", "b"], 0, 5)).toEqual(["a", "b"]);
});
