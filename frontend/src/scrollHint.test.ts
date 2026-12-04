import { expect, it } from "vitest";
import { scrollHint } from "./scrollHint";

it("báo mép còn nội dung khuất", () => {
  expect(scrollHint(0, 300, 300)).toBeNull(); // vừa khung, không cuộn
  expect(scrollHint(0, 700, 375)).toBe("right"); // đầu danh sách
  expect(scrollHint(100, 700, 375)).toBe("both"); // giữa
  expect(scrollHint(325, 700, 375)).toBe("left"); // cuối
  expect(scrollHint(324.5, 700, 375)).toBe("left"); // làm tròn subpixel
});
