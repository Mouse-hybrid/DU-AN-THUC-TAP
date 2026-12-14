import type { CSSProperties, ReactNode } from "react";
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
  /** Kiểu bàn: RECT, ROUND (tròn), BOOTH (sofa), STOOL (ghế quầy 1 chỗ). */
  shape?: string;
  /** Không có bàn thật (bàn mẫu trong bộ kit) thì vẽ màu "Trống" và không có dòng trạng thái. */
  table?: TableDashboardItem;
}

/** Hình một bàn trên mặt bằng: màu theo trạng thái, ghế quanh bàn, mã, số chỗ, thời gian ngồi. */
export function FloorTable({ seats, code, rotated = false, shape = "RECT", table }: FloorTableProps) {
  const tone = table ? floorToneOf(table.status, table.ordered_items) : "available";
  const detail = table?.opened_at
    ? `${tone === "seated" ? "Chưa gọi · " : ""}${formatOpenDuration(table.opened_at)}`
    : table && table.status !== "AVAILABLE"
      ? getStatusMeta(table.status).label
      : null;
  let seating: ReactNode;
  let extra = "";
  if (shape === "ROUND") {
    // Ghế xếp đều quanh mặt bàn tròn.
    seating = (
      <span className="nova-floor-ring">
        {Array.from({ length: seats }, (_, index) => <i key={index} style={{ "--a": `${(360 / seats) * index}deg` } as CSSProperties} />)}
      </span>
    );
  } else if (shape === "BOOTH") {
    // Sofa: một băng ghế dài mỗi bên, không có ghế đầu bàn.
    seating = (
      <>
        <span className={`nova-floor-bench nova-floor-bench--${rotated ? "left" : "top"}`} />
        <span className={`nova-floor-bench nova-floor-bench--${rotated ? "right" : "bottom"}`} />
      </>
    );
  } else if (shape !== "STOOL") {
    const { long, short } = chairsOf(seats);
    const [longA, longB, shortA, shortB] = rotated ? ["left", "right", "top", "bottom"] : ["top", "bottom", "left", "right"];
    extra = long > 1 ? " nova-floor-table--long" : "";
    seating = (
      <>
        {chairRow(long, longA ?? "top")}
        {chairRow(long, longB ?? "bottom")}
        {short ? chairRow(short, shortA ?? "left") : null}
        {short ? chairRow(short, shortB ?? "right") : null}
      </>
    );
  }
  return (
    <span
      className={`nova-floor-table nova-floor-table--${tone} nova-floor-table--${shape.toLowerCase()}${rotated ? " nova-floor-table--rotated" : ""}${extra}`}
      aria-hidden="true"
    >
      {seating}
      <span className="nova-floor-top">
        <strong>{code}</strong>
        {shape === "STOOL" ? null : <small>{seats} chỗ</small>}
        {detail && shape !== "STOOL" ? <small className="nova-floor-detail">{detail}</small> : null}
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

/** Khu có tên trong một tầng: vùng nền nhạt viền đứt, nhãn tên và sức chứa ở góc trên. */
export function FloorZone({ label, seats, tables }: { label: string; seats: number; tables: number }) {
  return (
    <span className="nova-zone" aria-hidden="true">
      <span className="nova-zone-label"><strong>{label}</strong><small>{tables} bàn · {seats} chỗ</small></span>
    </span>
  );
}

// Lá cây hình sao 16 cánh trong khung 100x100.
const PLANT_POINTS = Array.from({ length: 32 }, (_, index) => {
  const angle = (Math.PI * index) / 16;
  const radius = index % 2 === 0 ? 47 : 22;
  return `${(50 + radius * Math.cos(angle)).toFixed(1)},${(50 + radius * Math.sin(angle)).toFixed(1)}`;
}).join(" ");

/** Hình vật trang trí (vách, cửa, cây, quầy bar) kiểu bản vẽ mặt bằng; khung bên ngoài lo vị trí và kích thước. */
export function FloorDecor({ shape }: { shape: DecorShape }) {
  const vertical = shape.h > shape.w;
  let art: ReactNode = null;
  if (shape.kind === "DOOR") {
    // Cửa hai cánh: bản lề ở hai đầu, cung mở vào trong phòng. flip: ngang mở xuống, dọc mở sang phải.
    const mirror = shape.flip ? (vertical ? "scaleX(-1)" : "scaleY(-1)") : undefined;
    art = (
      <svg viewBox={vertical ? "0 0 50 100" : "0 0 100 50"} preserveAspectRatio="none" style={mirror ? { transform: mirror } : undefined}>
        {vertical ? (
          <path d="M48 2 L4 2 A44 46 0 0 0 48 48 M48 98 L4 98 A44 46 0 0 1 48 52" />
        ) : (
          <path d="M2 48 L2 4 A46 44 0 0 1 48 48 M98 48 L98 4 A46 44 0 0 0 52 48" />
        )}
      </svg>
    );
  } else if (shape.kind === "PLANT") {
    art = (
      <svg viewBox="0 0 100 100">
        <polygon points={PLANT_POINTS} />
        <circle cx="50" cy="50" r="12" />
      </svg>
    );
  } else if (shape.kind === "BAR") {
    art = (
      <>
        <span className="nova-decor-stools">{Array.from({ length: Math.max(shape.w, shape.h) }, (_, index) => <i key={index} />)}</span>
        <span className="nova-decor-counter"><small>{DECOR_LABEL.BAR}</small></span>
      </>
    );
  }
  return (
    <span className={`nova-decor nova-decor--${shape.kind.toLowerCase()}${vertical ? " nova-decor--vertical" : ""}`} aria-hidden="true">
      {art}
    </span>
  );
}
