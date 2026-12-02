import type { CSSProperties } from "react";
import type { TableDashboardItem } from "../api/types";
import { formatOpenDuration } from "../utils/format";
import { Icon } from "./Icon";
import { DECOR_LABEL, floorToneOf, type DecorShape } from "./floor";
import { getStatusMeta } from "./status";

/** Số ghế mỗi cạnh: bàn 2 người ghế trên/dưới; từ 4 người có thêm 1 ghế mỗi đầu bàn. */
function chairsOf(seats: number): { long: number; short: number } {
  const short = seats > 2 ? 1 : 0;
  return { long: Math.max(1, Math.ceil((seats - 2 * short) / 2)), short };
}

function chairRow(count: number, side: string) {
  return (
    <span className={`nova-floor-chairs nova-floor-chairs--${side}`}>
      {Array.from({ length: count }, (_, index) => <i key={index} />)}
    </span>
  );
}

interface FloorTableProps {
  seats: number;
  code: string;
  /** Xoay dọc: ghế dãy dài nằm hai bên trái/phải. */
  rotated?: boolean;
  /** Không có bàn thật (bàn mẫu trong bộ kit) thì vẽ màu "Trống" và không có dòng trạng thái. */
  table?: TableDashboardItem;
}

/** Hình một bàn trên mặt bằng: màu theo trạng thái, ghế quanh bàn, mã, số chỗ, thời gian ngồi. */
export function FloorTable({ seats, code, rotated = false, table }: FloorTableProps) {
  const tone = table ? floorToneOf(table.status) : "available";
  const { long, short } = chairsOf(seats);
  const [longA, longB, shortA, shortB] = rotated ? ["left", "right", "top", "bottom"] : ["top", "bottom", "left", "right"];
  const detail = table?.opened_at
    ? formatOpenDuration(table.opened_at)
    : table && table.status !== "AVAILABLE"
      ? getStatusMeta(table.status).label
      : null;
  return (
    <span
      className={`nova-floor-table nova-floor-table--${tone}${rotated ? " nova-floor-table--rotated" : ""}`}
      style={{ "--long": long } as CSSProperties}
      aria-hidden="true"
    >
      {chairRow(long, longA ?? "top")}
      {chairRow(long, longB ?? "bottom")}
      {short ? chairRow(short, shortA ?? "left") : null}
      {short ? chairRow(short, shortB ?? "right") : null}
      <span className="nova-floor-top">
        <strong>{code}</strong>
        <small>{seats} chỗ</small>
        {detail ? <small className="nova-floor-detail">{detail}</small> : null}
      </span>
      {table && table.guest_count ? (
        <span className="nova-floor-badge nova-floor-badge--guests"><Icon name="users" />{table.guest_count}</span>
      ) : null}
      {table && table.ready_items > 0 ? (
        <span className="nova-floor-badge nova-floor-badge--ready">{table.ready_items} món</span>
      ) : null}
    </span>
  );
}

/** Hình vật trang trí (tường, cửa, cây, quầy bar); khung bên ngoài lo vị trí và kích thước. */
export function FloorDecor({ shape }: { shape: DecorShape }) {
  return (
    <span className={`nova-decor nova-decor--${shape.kind.toLowerCase()}${shape.h > shape.w ? " nova-decor--vertical" : ""}`} aria-hidden="true">
      {shape.kind === "BAR" || shape.kind === "DOOR" ? <small>{DECOR_LABEL[shape.kind]}</small> : null}
    </span>
  );
}
