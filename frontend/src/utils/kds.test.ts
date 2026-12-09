import { describe, expect, it } from "vitest";
import { groupByTable } from "./kds";

describe("groupByTable", () => {
  it("gom món của nhiều đơn cùng bàn vào một thẻ, giữ thứ tự bàn xuất hiện đầu tiên", () => {
    const entries = [
      { id: "1", table_code: "B51", order_id: "o1" },
      { id: "2", table_code: "B58", order_id: "o9" },
      { id: "3", table_code: "B51", order_id: "o2" },
      { id: "4", table_code: "B51", order_id: "o1" },
    ];
    const groups = groupByTable(entries);
    expect(groups.map((group) => group.map((entry) => entry.id))).toEqual([["1", "3", "4"], ["2"]]);
  });

  it("trả mảng rỗng khi không có món", () => {
    expect(groupByTable([])).toEqual([]);
  });
});
