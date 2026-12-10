import { describe, expect, it } from "vitest";
import { isQueueable } from "../offline/outbox";
import { withVersion } from "./orders";

const ORDER = "44444444-4444-4444-8444-444444444444";
const ITEM = "55555555-5555-4555-8555-555555555555";

describe("withVersion", () => {
  it("gắn expected_version khi biết phiên bản đơn", () => {
    expect(withVersion(`/orders/${ORDER}/items`, 7)).toBe(`/orders/${ORDER}/items?expected_version=7`);
  });

  it("giữ nguyên đường dẫn khi chưa biết phiên bản (đơn vừa tạo)", () => {
    expect(withVersion(`/orders/${ORDER}/items`, undefined)).toBe(`/orders/${ORDER}/items`);
  });

  it("phiên bản 0 vẫn được gửi", () => {
    expect(withVersion(`/orders/${ORDER}/split`, 0)).toBe(`/orders/${ORDER}/split?expected_version=0`);
  });
});

describe("thêm/sửa/xóa món có phiên bản vẫn xếp hàng được khi mất mạng", () => {
  it.each([
    ["POST", `/orders/${ORDER}/items?expected_version=3`],
    ["PATCH", `/orders/${ORDER}/items/${ITEM}?expected_version=3`],
    ["DELETE", `/orders/${ORDER}/items/${ITEM}?expected_version=3`],
  ])("%s %s", (method, path) => {
    expect(isQueueable(method, path)).toBe(true);
  });
});
