import type { CSSProperties, ReactNode } from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { listAreas, type Area } from "../api/areas";
import { ApiError, getErrorMessage } from "../api/client";
import {
  getDashboard,
  type CashierDashboard,
  type DashboardResponse,
  type DashboardView,
  type KitchenDashboard,
  type WaiterDashboard,
} from "../api/dashboard";
import { getTable, listTables, type TableListResponse } from "../api/tables";
import type { TableDashboardItem } from "../api/types";
import { usePermissions, type PermissionCode } from "../auth/permissions";
import { AppShell } from "../components/AppShell";
import { Button } from "../components/Button";
import { MeterList } from "../components/DashboardCharts";
import { FLOOR_CELL, FLOOR_COLS, FLOOR_LEGEND, FLOOR_ROWS, floorSizeOf, floorToneOf, tableStateLabel, tablesInZone } from "../components/floor";
import { FloorDecor, FloorTable, FloorZone } from "../components/FloorTable";
import { Icon } from "../components/Icon";
import { MenuThumb } from "../components/MenuThumb";
import { StateCard } from "../components/StateCard";
import { useFitScale } from "../components/useFitScale";
import { useRealtime } from "../realtime/useRealtime";
import { formatShortDateTime, formatVnd, orderShortCode } from "../utils/format";
import { PartialServeError, serveReadyLines, servableLines } from "../utils/serveReady";

const VIEW_ORDER: DashboardView[] = ["waiter", "kitchen", "cashier"];
const VIEW_LABEL: Record<DashboardView, string> = { waiter: "Phục vụ", kitchen: "Bếp", cashier: "Thu ngân" };
// Cùng bảng với backend (app/api/v1/dashboard.py VIEW_PERMISSION).
const VIEW_PERMISSION: Record<DashboardView, PermissionCode> = {
  waiter: "SERVE_FOOD",
  kitchen: "VIEW_KDS",
  cashier: "PROCESS_PAYMENT",
};
const POLL_MS = 30_000;

interface ViewError {
  message: string;
  forbidden: boolean;
}

interface Card {
  label: string;
  value: string;
  note?: string;
}

function ticketNote(count: { tickets: number; quantity: number }, extra = ""): string {
  return `${count.tickets} phiếu · ${count.quantity} phần${extra}`;
}

function buildCards(data: DashboardResponse): { to: string; cards: Card[]; empty: boolean } {
  if (data.view === "waiter" && data.waiter) {
    const w = data.waiter;
    return {
      to: "/tables",
      empty: w.tables_serving + w.ready_items + w.billing_tables + w.qr_pending_items + w.cleaning_tables === 0,
      cards: [
        // Cùng cách đếm với màn Bàn: "Bàn có khách" gồm cả bàn đã mở chưa gọi món (màu nâu).
        { label: "Bàn có khách", value: String(w.tables_serving), note: `gồm ${w.tables_seated} bàn chưa gọi món` },
        { label: "Món chờ mang ra", value: String(w.ready_items), note: "dòng món" },
        { label: "Món QR chờ duyệt", value: String(w.qr_pending_items), note: "khách tự gọi" },
        { label: "Bàn chờ thanh toán", value: String(w.billing_tables) },
        { label: "Bàn chờ dọn", value: String(w.cleaning_tables) },
      ],
    };
  }
  if (data.view === "kitchen" && data.kitchen) {
    const k = data.kitchen;
    const late = ` · quá ${k.late_after_minutes} phút`;
    return {
      to: "/kitchen",
      empty: [k.queued, k.in_progress, k.done_today].every((c) => c.tickets === 0),
      cards: [
        { label: "Đang chờ", value: String(k.queued.tickets), note: ticketNote(k.queued) },
        { label: "Cần bắt đầu ngay", value: String(k.start_now.tickets), note: ticketNote(k.start_now) },
        { label: "Đang nấu", value: String(k.in_progress.tickets), note: ticketNote(k.in_progress) },
        { label: "Đang trễ", value: String(k.late_in_progress.tickets), note: ticketNote(k.late_in_progress, late) },
        { label: "Xong hôm nay", value: String(k.done_today.tickets), note: `${k.late_done_today.tickets} phiếu trễ${late}` },
      ],
    };
  }
  if (data.view === "cashier" && data.cashier) {
    const c = data.cashier;
    const vnpayTotal = c.vnpay_pending.reduce((sum, p) => sum + Number(p.amount), 0);
    return {
      to: "/tables",
      empty: c.billing_waiting.orders + c.vnpay_pending.length + c.failed_recent.length + c.serving.tables === 0
        && [c.collected_today, c.refunded_today].every((v) => Number(v) === 0),
      cards: [
        { label: "Chờ thanh toán", value: `${c.billing_waiting.orders} đơn`, note: `còn thu ${formatVnd(c.billing_waiting.amount)}` },
        { label: "VNPay đang chờ quét", value: `${c.vnpay_pending.length} giao dịch`, note: formatVnd(String(vnpayTotal)) },
        { label: "Đã thu hôm nay", value: formatVnd(c.collected_today), note: `thực thu ${formatVnd(c.net_collected_today)}` },
        { label: "Tiền mặt trong két (dự kiến)", value: formatVnd(c.cash_expected), note: "thu tiền mặt − hoàn tiền mặt" },
      ],
    };
  }
  return { to: "/tables", cards: [], empty: false };
}

const WARN_MINUTES = 5; // món chờ mang ra từ mức này tô cảnh báo
const METHOD_LABEL: Record<string, string> = { CASH: "Tiền mặt", CARD: "Thẻ", VNPAY: "VNPay", BANK_TRANSFER: "Chuyển khoản" };
/** 75 -> "1 giờ 15 phút"; dưới 60 giữ "X phút". */
function duration(minutes: number): string {
  if (minutes < 60) return `${minutes} phút`;
  const rest = minutes % 60;
  return `${Math.floor(minutes / 60)} giờ${rest ? ` ${rest} phút` : ""}`;
}

function waitText(minutes: number | null | undefined): string {
  return minutes == null ? "chưa rõ thời gian chờ" : `chờ ${duration(minutes)}`;
}

function Block({ title, note, children }: { title: string; note?: string | undefined; children: ReactNode }) {
  return (
    <section className="nova-dash-card">
      <h2>{title}</h2>
      {note ? <p className="nova-dash-note">{note}</p> : null}
      {children}
    </section>
  );
}

function Empty({ text }: { text: string }) {
  return <p className="nova-dash-empty">{text}</p>;
}

function WaiterFloor({ data, refreshKey }: { data: WaiterDashboard; refreshKey: string }) {
  const [floor, setFloor] = useState<{ tables: TableListResponse; areas: Area[] } | null>(null);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const [areaId, setAreaId] = useState("");

  // Sơ đồ đọc lại mỗi khi dashboard có số mới (realtime/30 giây); lỗi thì giữ sơ đồ cũ.
  useEffect(() => {
    let cancelled = false;
    Promise.all([listTables(), listAreas()])
      .then(([tables, areas]) => {
        if (cancelled) return;
        setFloor({ tables, areas });
        setFailed(false);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [refreshKey, retry]);

  const tables = floor?.tables ?? [];
  const floorAreas = floor?.areas;
  const areas = useMemo(() => [...(floorAreas ?? [])].sort((a, b) => a.sort_order - b.sort_order), [floorAreas]);
  const mapArea = areas.find((area) => area.id === areaId) ?? areas[0];
  const cols = mapArea?.cols ?? FLOOR_COLS;
  const rows = mapArea?.rows ?? FLOOR_ROWS;
  // 44 = lề trang + lề dưới thẻ "Sơ đồ bàn"
  const [fitRef, scale] = useFitScale(cols * FLOOR_CELL, 0.3, rows * FLOOR_CELL, 44);
  const readyByTable = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of data.ready_list) counts.set(item.table_id, (counts.get(item.table_id) ?? 0) + item.quantity);
    return counts;
  }, [data.ready_list]);

  if (!floor) {
    return failed
      ? <StateCard kind="error" title="Không thể tải sơ đồ bàn" message="Kiểm tra kết nối rồi thử lại." onRetry={() => setRetry((n) => n + 1)} />
      : <Empty text="Đang tải sơ đồ bàn…" />;
  }
  if (tables.length === 0) return <Empty text="Chưa có bàn nào trong nhà hàng" />;

  const placed = tables.filter((table) => mapArea && table.area_id === mapArea.id && table.pos_x != null && table.pos_y != null);
  const unplaced = tables.filter((table) => !mapArea || ((table.area_id === mapArea.id || !table.area_id) && (table.pos_x == null || table.pos_y == null)));

  function mapTable(table: TableDashboardItem) {
    const { w, h } = floorSizeOf(table.seats, table.rotated, table.shape);
    const ready = readyByTable.get(table.id) ?? 0;
    const billing = table.status === "BILLING";
    const status = tableStateLabel(table);
    const label = `Bàn ${table.code}, ${table.seats} chỗ, ${status}${ready > 0 ? `, ${ready} món chờ mang ra` : ""}${billing ? ", chờ thanh toán" : ""}`;
    return (
      <Link
        key={table.id}
        to={`/tables/${encodeURIComponent(table.id)}`}
        className="nova-map-table nova-map-table--placed nova-dash-table"
        style={{ width: w * FLOOR_CELL, height: h * FLOOR_CELL, left: (table.pos_x ?? 0) * FLOOR_CELL, top: (table.pos_y ?? 0) * FLOOR_CELL }}
        aria-label={label}
        title={label}
      >
        {/* Huy hiệu món chờ do dashboard vẽ (từ ready_list), nên tắt huy hiệu có sẵn của FloorTable. */}
        <FloorTable seats={table.seats} code={table.code} rotated={table.rotated} shape={table.shape} table={{ ...table, ready_items: 0 }} />
        {ready > 0 || billing ? (
          <span className="nova-dash-badges" aria-hidden="true">
            {ready > 0 ? <b className="nova-dash-badge nova-dash-badge--ready">{ready} món chờ</b> : null}
            {billing ? <b className="nova-dash-badge nova-dash-badge--bill">Thanh toán</b> : null}
          </span>
        ) : null}
      </Link>
    );
  }

  return (
    <>
      {failed ? <p className="nova-dash-note" role="alert">Chưa cập nhật được sơ đồ, đang hiện dữ liệu lần trước.</p> : null}
      <div className="nova-map-bar">
      {areas.length > 1 ? (
        <div className="nova-layout-tabs" role="tablist" aria-label="Tầng">
          {areas.map((area) => (
            <button
              key={area.id}
              type="button"
              role="tab"
              aria-selected={area.id === mapArea?.id}
              className={`nova-layout-tab${area.id === mapArea?.id ? " nova-layout-tab--active" : ""}`}
              onClick={() => setAreaId(area.id)}
            >
              {area.name}
            </button>
          ))}
        </div>
      ) : null}
      <ul className="nova-floor-legend" aria-label="Chú thích màu">
        {FLOOR_LEGEND.map((item) => (
          <li key={item.tone}><i className={`nova-floor-dot nova-floor-dot--${item.tone}`} aria-hidden="true" />{item.label}</li>
        ))}
      </ul>
      </div>
      {mapArea ? (
        <div className="nova-layout-scroll" ref={fitRef}>
          <div style={{ width: cols * FLOOR_CELL * scale, height: rows * FLOOR_CELL * scale }}>
            <div
              className="nova-layout-canvas nova-map-canvas"
              style={{ width: cols * FLOOR_CELL, height: rows * FLOOR_CELL, "--cell": `${FLOOR_CELL}px`, transform: `scale(${scale})`, transformOrigin: "0 0" } as CSSProperties}
              aria-label={`Mặt bằng ${mapArea.name}`}
            >
              {(mapArea.decor ?? []).map((decor, index) => decor.kind === "ZONE" ? null : (
                <span
                  key={`${decor.kind}-${decor.x}-${decor.y}-${index}`}
                  className="nova-map-decor"
                  style={{ left: decor.x * FLOOR_CELL, top: decor.y * FLOOR_CELL, width: decor.w * FLOOR_CELL, height: decor.h * FLOOR_CELL }}
                >
                  <FloorDecor shape={decor} />
                </span>
              ))}
              {(mapArea.decor ?? []).filter((decor) => decor.kind === "ZONE").map((zone, index) => {
                const inside = tablesInZone(tables, mapArea.id, zone);
                return (
                  <span
                    key={`zone-${zone.x}-${zone.y}-${index}`}
                    className="nova-map-decor nova-map-zone"
                    style={{ left: zone.x * FLOOR_CELL, top: zone.y * FLOOR_CELL, width: zone.w * FLOOR_CELL, height: zone.h * FLOOR_CELL }}
                  >
                    <FloorZone label={zone.label ?? "Khu"} tables={inside.length} seats={inside.reduce((sum, table) => sum + table.seats, 0)} />
                  </span>
                );
              })}
              {placed.map((table) => mapTable(table))}
              {placed.length === 0 ? <p className="nova-map-empty">Khu này chưa có bàn nào được xếp trên mặt bằng.</p> : null}
            </div>
          </div>
        </div>
      ) : null}
      {unplaced.length > 0 ? (
        <div className="nova-dash-chips" aria-label="Bàn chưa xếp trên mặt bằng">
          <span className="nova-dash-note">Chưa xếp trên mặt bằng:</span>
          {unplaced.map((table) => {
            const ready = readyByTable.get(table.id) ?? 0;
            return (
              <Link
                key={table.id}
                to={`/tables/${encodeURIComponent(table.id)}`}
                className={`nova-dash-chip nova-dash-chip--${floorToneOf(table.status, table.ordered_items)}`}
              >
                <strong>{table.code}</strong> {tableStateLabel(table)}
                {ready > 0 ? ` · ${ready} món chờ` : ""}
              </Link>
            );
          })}
        </div>
      ) : null}
    </>
  );
}

type ReadyRow = WaiterDashboard["ready_list"][number];

/** Món chờ mang ra gom theo bàn; 1 nút "Lấy món" lấy hết món đã xong của bàn (07/12). */
function ReadyByTable({ list, onChanged }: { list: ReadyRow[]; onChanged: () => void }) {
  const [busyTable, setBusyTable] = useState<string | null>(null);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const groups = new Map<string, ReadyRow[]>();
  for (const item of list) groups.set(item.table_id, [...(groups.get(item.table_id) ?? []), item]);

  async function serveTable(tableId: string, code: string) {
    if (busyTable) return;
    setBusyTable(tableId);
    setMessage(null);
    try {
      // Lấy theo chi tiết bàn, không theo danh sách này (danh sách có thể bị cắt bớt).
      const detail = await getTable(tableId);
      const served = await serveReadyLines(servableLines(detail.orders));
      setMessage({ text: `Đã lấy ${served} món ra bàn ${code}.`, error: false });
    } catch (serveError) {
      const served = serveError instanceof PartialServeError ? serveError.served : 0;
      const cause = serveError instanceof PartialServeError ? serveError.cause : serveError;
      setMessage({ text: `${served > 0 ? `Đã lấy ${served} món, còn lại chưa xong. ` : ""}${getErrorMessage(cause)}`, error: true });
    } finally {
      setBusyTable(null);
      onChanged();
    }
  }

  return (
    <>
      {message ? <p className={message.error ? "nova-alert" : "nova-dash-served"} role="status">{message.text}</p> : null}
      <ul className="nova-dash-list">
        {[...groups.values()].map((items) => {
          const first = items[0]!;
          const waited = Math.max(...items.map((item) => item.waited_minutes ?? 0));
          const warn = waited >= WARN_MINUTES;
          const dishes = items.reduce((sum, item) => sum + item.quantity, 0);
          return (
            <li key={first.table_id} className="nova-dash-ready-row">
              <Link className="nova-dash-row" to={`/tables/${encodeURIComponent(first.table_id)}`}>
                <MenuThumb name={first.menu_item_name} src={first.image_url} className="nova-dash-thumb" />
                <span className="nova-dash-row-main">
                  <strong>{items.map((item) => `${item.menu_item_name} × ${item.quantity}`).join(", ")}</strong>
                  <small className={warn ? "nova-dash-warn" : ""}>
                    {warn ? <Icon name="alert-circle" /> : <Icon name="clock" />}
                    {dishes} món · {waitText(waited)}{warn ? " · chờ lâu" : ""}
                  </small>
                </span>
                <span className="nova-dash-table-code"><span className="nova-visually-hidden">Bàn </span>{first.table_code}</span>
              </Link>
              <Button
                variant="primary"
                type="button"
                className="nova-dash-serve"
                accessibleLabel={`Lấy món bàn ${first.table_code}`}
                busy={busyTable === first.table_id}
                busyLabel="Đang lấy…"
                disabled={busyTable !== null && busyTable !== first.table_id}
                needsNetwork
                onClick={() => void serveTable(first.table_id, first.table_code)}
              >
                Lấy món
              </Button>
            </li>
          );
        })}
      </ul>
    </>
  );
}
function WaiterDetail({ data, refreshKey, onChanged }: { data: WaiterDashboard; refreshKey: string; onChanged: () => void }) {
  const hidden = data.ready_items - data.ready_list.length;
  return (
    <div className="nova-dash-grid">
      <div className="nova-dash-col">
        <Block title="Sơ đồ bàn">
          <WaiterFloor data={data} refreshKey={refreshKey} />
        </Block>
      </div>
      <div className="nova-dash-col">
        {data.qr_pending_list.length > 0 ? (
          <Block title="Món khách gọi qua QR chờ xác nhận" note="Vào bàn để gửi bếp hoặc từ chối món.">
            <ul className="nova-dash-list">
              {data.qr_pending_list.map((item) => {
                const warn = item.waited_minutes != null && item.waited_minutes >= WARN_MINUTES;
                return (
                  <li key={item.order_item_id}>
                    <Link className="nova-dash-row" to={`/tables/${encodeURIComponent(item.table_id)}`}>
                      <MenuThumb name={item.menu_item_name} src={item.image_url} className="nova-dash-thumb" />
                      <span className="nova-dash-row-main">
                        <strong>{item.menu_item_name} × {item.quantity}</strong>
                        <small className={warn ? "nova-dash-warn" : ""}>
                          <Icon name="qr-code" />
                          {waitText(item.waited_minutes)}{warn ? " · khách chờ lâu" : ""}
                        </small>
                      </span>
                      <span className="nova-dash-table-code"><span className="nova-visually-hidden">Bàn </span>{item.table_code}</span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </Block>
        ) : null}
        <Block title="Món chờ mang ra" note={data.ready_list_truncated ? `Hiện ${data.ready_list.length} món chờ lâu nhất, còn ${hidden} dòng nữa.` : undefined}>
          {data.ready_list.length === 0 ? <Empty text="Chưa có món chờ mang ra" /> : <ReadyByTable list={data.ready_list} onChanged={onChanged} />}
        </Block>
        <Block title="Bàn chờ thanh toán">
          {data.billing_list.length === 0 ? <Empty text="Chưa có bàn yêu cầu thanh toán" /> : (
            <ul className="nova-dash-list">
              {data.billing_list.map((table) => (
                <li key={table.table_id}>
                  <Link className="nova-dash-row" to={`/tables/${encodeURIComponent(table.table_id)}`}>
                    <span className="nova-dash-table-code"><span className="nova-visually-hidden">Bàn </span>{table.table_code}</span>
                    <span className="nova-dash-row-main">
                      <strong>{table.guest_count == null ? "Chưa rõ số khách" : `${table.guest_count} khách`}</strong>
                      <small><Icon name="clock" />{waitText(table.waited_minutes)}</small>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Block>
        <Block title="Bàn chờ dọn" note="Dọn xong thì báo trên sơ đồ bàn để đón khách mới.">
          {data.cleaning_list.length === 0 ? <Empty text="Không có bàn nào chờ dọn" /> : (
            <ul className="nova-dash-list">
              {data.cleaning_list.map((table) => (
                <li key={table.table_id}>
                  <Link className="nova-dash-row" to="/tables">
                    <span className="nova-dash-table-code"><span className="nova-visually-hidden">Bàn </span>{table.table_code}</span>
                    <span className="nova-dash-row-main">
                      <strong>Chờ dọn</strong>
                      <small><Icon name="sparkles" />{waitText(table.waited_minutes)}</small>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Block>
      </div>
    </div>
  );
}

const PRIORITY_LABEL: Record<string, string> = { RUSH: "Gấp", VIP: "VIP", ALLERGY: "Dị ứng" };

function KitchenDetail({ data }: { data: KitchenDashboard }) {
  const busy = data.by_station.filter((s) => s.queued.tickets + s.in_progress.tickets > 0);
  const idle = data.by_station.filter((s) => s.queued.tickets + s.in_progress.tickets === 0);
  const batches = data.top_queued_dishes; // backend đã chỉ giữ món có từ 2 phiếu trở lên
  return (
    <div className="nova-dash-grid">
      <div className="nova-dash-col">
        <Block title="Tải theo trạm" note="Phiếu đang chờ và đang nấu; đoạn đỏ là phần đang trễ.">
          <MeterList
            empty="Các trạm đều đang rảnh"
            rows={busy.map((station) => {
              const tickets = station.queued.tickets + station.in_progress.tickets;
              const quantity = station.queued.quantity + station.in_progress.quantity;
              return {
                key: station.station_id,
                label: station.station_name,
                value: tickets,
                valueText: `${tickets} phiếu · ${quantity} phần`,
                detail: `${station.queued.tickets} chờ · ${station.in_progress.tickets} đang nấu`,
                accent: station.late.tickets,
                accentText: station.late.tickets > 0 ? `${station.late.tickets} trễ` : undefined,
              };
            })}
          />
          {idle.length > 0 ? (
            <p className="nova-dash-idle">Đang rảnh: {idle.map((s) => s.station_name).join(", ")}</p>
          ) : null}
        </Block>
        <Block title="Cần bắt đầu ngay" note="Phiếu đã tới giờ nên bắt đầu theo gợi ý trên KDS mà bếp chưa bấm nấu.">
          {data.start_now_list.length === 0 ? <Empty text="Chưa có phiếu nào quá giờ bắt đầu" /> : (
            <ul className="nova-dash-list">
              {data.start_now_list.map((item) => (
                <li key={item.queue_id}>
                  <Link className="nova-dash-row" to="/kitchen">
                    <MenuThumb name={item.menu_item_name} src={item.image_url} className="nova-dash-thumb" />
                    <span className="nova-dash-row-main">
                      <strong>
                        {item.menu_item_name} × {item.quantity}
                        {PRIORITY_LABEL[item.priority] ? <span className="nova-dash-tag nova-dash-tag--pending"> {PRIORITY_LABEL[item.priority]}</span> : null}
                      </strong>
                      <small>Bàn {item.table_code} · {item.station_name}</small>
                    </span>
                    <span className={item.overdue_minutes >= WARN_MINUTES ? "nova-dash-late" : "nova-dash-warn"}>
                      <Icon name="clock" />
                      {item.overdue_minutes > 0 ? `quá ${duration(item.overdue_minutes)}` : "tới giờ"}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Block>
      </div>
      <div className="nova-dash-col">
        <Block title="Món đang trễ">
          {data.late_list.length === 0 ? <Empty text="Không có món nào đang trễ" /> : (
            <ul className="nova-dash-list">
              {data.late_list.map((item) => (
                <li key={item.queue_id}>
                  <Link className="nova-dash-row" to="/kitchen">
                    <MenuThumb name={item.menu_item_name} src={item.image_url} className="nova-dash-thumb" />
                    <span className="nova-dash-row-main">
                      <strong>{item.menu_item_name} × {item.quantity}</strong>
                      <small>Bàn {item.table_code} · {item.station_name}</small>
                    </span>
                    <span className="nova-dash-late"><Icon name="alert-circle" />trễ {duration(item.late_minutes)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Block>
        <Block title="Nên nấu gom" note="Cùng một món đang chờ hoặc đang nấu ở từ 2 phiếu trở lên.">
          {batches.length === 0 ? <Empty text="Chưa có món nào trùng ở nhiều phiếu" /> : (
            <ul className="nova-dash-dishes">
              {batches.map((dish) => (
                <li key={dish.menu_item_id}>
                  <Link className="nova-dash-dish" to="/kitchen">
                    <MenuThumb name={dish.menu_item_name} src={dish.image_url} className="nova-dash-thumb nova-dash-thumb--large" />
                    <strong>{dish.menu_item_name}</strong>
                    <span className="nova-dash-dish-qty">{dish.quantity} phần</span>
                    <small>{dish.tickets} phiếu · bàn {dish.table_codes.join(", ")}</small>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Block>
      </div>
    </div>
  );
}

const PAYMENT_STATUS_LABEL: Record<string, string> = { FAILED: "Lỗi", EXPIRED: "Hết hạn", UNKNOWN: "Chưa rõ kết quả" };

function payLink(tableId: string) {
  return `/tables/${encodeURIComponent(tableId)}/summary`;
}

function CashierDetail({ data }: { data: CashierDashboard }) {
  const attention = data.vnpay_pending.length + data.failed_recent.length + data.refunds_today.length;
  return (
    <div className="nova-dash-grid">
      <div className="nova-dash-col">
        <Block title="Hàng chờ thanh toán" note="Bàn đã yêu cầu tính tiền, chờ lâu nhất ở trên cùng.">
          {data.billing_queue.length === 0 ? <Empty text="Chưa có bàn nào yêu cầu thanh toán" /> : (
            <ul className="nova-dash-list nova-dash-queue">
              {data.billing_queue.map((order) => {
                const warn = order.waited_minutes != null && order.waited_minutes >= WARN_MINUTES;
                return (
                  <li key={order.order_id}>
                    <div className="nova-dash-row nova-dash-queue-row">
                      <span className="nova-dash-table-code"><span className="nova-visually-hidden">Bàn </span>{order.table_code}</span>
                      <span className="nova-dash-row-main">
                        <strong>{formatVnd(order.remaining)}</strong>
                        <small>
                          #{orderShortCode(order.order_id)} · {order.guest_count == null ? "chưa rõ số khách" : `${order.guest_count} khách`}
                          {Number(order.paid) > 0 ? ` · đã trả trước ${formatVnd(order.paid)}` : ""}
                          {Number(order.pending) > 0 ? ` · VNPay đang giữ ${formatVnd(order.pending)}` : ""}
                        </small>
                        <small className={warn ? "nova-dash-warn" : ""}>
                          <Icon name={warn ? "alert-circle" : "clock"} />
                          {waitText(order.waited_minutes)}{warn ? " · khách chờ lâu" : ""}
                        </small>
                      </span>
                      <Link className="nova-button nova-button--primary nova-dash-pay" to={payLink(order.table_id)} aria-label={`Thu tiền bàn ${order.table_code}`}>
                        <Icon name="banknote" />
                        Thu tiền
                      </Link>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
          <p className="nova-dash-idle">
            Đang phục vụ (chưa gọi tính tiền): {data.serving.tables} bàn, tạm tính {formatVnd(data.serving.estimated_total)}.
            {" "}Tất cả đơn đang mở: chưa trả {data.unpaid.orders} đơn ({formatVnd(data.unpaid.amount)}),
            {" "}trả một phần {data.partially_paid.orders} đơn ({formatVnd(data.partially_paid.amount)}),
            {" "}đang chờ VNPay {data.pending.orders} đơn ({formatVnd(data.pending.amount)}).
          </p>
        </Block>
      </div>
      <div className="nova-dash-col">
        <Block title="Giao dịch cần xử lý">
          {attention === 0 ? <Empty text="Không có giao dịch nào cần xử lý" /> : (
            <ul className="nova-dash-list">
              {data.vnpay_pending.map((p) => (
                <li key={p.payment_id}>
                  <Link className="nova-dash-row" to={payLink(p.table_id)}>
                    <span className="nova-dash-table-code"><span className="nova-visually-hidden">Bàn </span>{p.table_code}</span>
                    <span className="nova-dash-row-main">
                      <strong>VNPay chờ khách quét · {formatVnd(p.amount)}</strong>
                      <small><Icon name="qr-code" />{p.minutes_left == null ? "chưa rõ hạn" : `còn ${p.minutes_left} phút trước khi mã hết hạn`}</small>
                    </span>
                  </Link>
                </li>
              ))}
              {data.failed_recent.map((p) => (
                <li key={p.payment_id}>
                  <Link className="nova-dash-row" to={payLink(p.table_id)}>
                    <span className="nova-dash-table-code"><span className="nova-visually-hidden">Bàn </span>{p.table_code}</span>
                    <span className="nova-dash-row-main">
                      <strong>{METHOD_LABEL[p.method] ?? p.method} {PAYMENT_STATUS_LABEL[p.status]?.toLowerCase() ?? p.status} · {formatVnd(p.amount)}</strong>
                      <small className="nova-dash-warn"><Icon name="alert-circle" />Đơn chưa thu đủ, cần thu lại · {formatShortDateTime(p.at)}</small>
                    </span>
                  </Link>
                </li>
              ))}
              {data.refunds_today.map((r) => (
                <li key={r.refund_id}>
                  <div className="nova-dash-row">
                    <span className="nova-dash-table-code"><span className="nova-visually-hidden">Bàn </span>{r.table_code}</span>
                    <span className="nova-dash-row-main">
                      <strong>Hoàn tiền {formatVnd(r.amount)}</strong>
                      <small>{METHOD_LABEL[r.method] ?? r.method} · {formatShortDateTime(r.at)}</small>
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Block>
        <Block title="Đối soát hôm nay" note="Cuối ngày đếm két và so với số tiền mặt dự kiến.">
          <MeterList
            empty="Chưa thu khoản nào hôm nay"
            rows={data.collected_by_method.map((entry) => ({
              key: entry.method,
              label: METHOD_LABEL[entry.method] ?? entry.method,
              value: Number(entry.amount),
              valueText: formatVnd(entry.amount),
              detail: `${entry.count} giao dịch`,
            }))}
          />
          <dl className="nova-dash-recon">
            <div><dt>Đã thu</dt><dd>{formatVnd(data.collected_today)}</dd></div>
            <div><dt>Đã hoàn</dt><dd>{formatVnd(data.refunded_today)}</dd></div>
            <div><dt>Thực thu</dt><dd>{formatVnd(data.net_collected_today)}</dd></div>
            <div className="nova-dash-recon-cash"><dt>Tiền mặt trong két (dự kiến)</dt><dd>{formatVnd(data.cash_expected)}</dd></div>
          </dl>
        </Block>
      </div>
    </div>
  );
}

export function DashboardPage() {
  const { can, ready } = usePermissions();
  const allowed = VIEW_ORDER.filter((v) => can(VIEW_PERMISSION[v]));
  const [selected, setSelected] = useState<DashboardView | null>(null);
  const view = selected && allowed.includes(selected) ? selected : allowed[0];
  // Cache theo view: đổi view không bao giờ hiện số của view khác.
  const [cache, setCache] = useState<Partial<Record<DashboardView, DashboardResponse>>>({});
  const [errors, setErrors] = useState<Partial<Record<DashboardView, ViewError>>>({});
  const [refreshing, setRefreshing] = useState(false);
  const [everConnected, setEverConnected] = useState(false);
  const loadInFlight = useRef(new Set<DashboardView>());
  const viewRef = useRef(view);

  useEffect(() => {
    viewRef.current = view;
  }, [view]);

  const load = useCallback(async (target: DashboardView) => {
    if (loadInFlight.current.has(target)) return;
    loadInFlight.current.add(target);
    if (viewRef.current === target) setRefreshing(true);
    try {
      const data = await getDashboard(target);
      setCache((current) => ({ ...current, [target]: data }));
      setErrors((current) => ({ ...current, [target]: undefined }));
    } catch (loadError) {
      const message = navigator.onLine ? getErrorMessage(loadError) : "Không thể làm mới dữ liệu lúc này.";
      const forbidden = loadError instanceof ApiError && loadError.status === 403;
      setErrors((current) => ({ ...current, [target]: { message, forbidden } }));
    } finally {
      loadInFlight.current.delete(target);
      setRefreshing(false);
    }
  }, [viewRef]);

  useEffect(() => {
    document.title = "Tổng quan · NOVA POS";
  }, []);

  useEffect(() => {
    if (view) void load(view);
  }, [load, view]);

  const realtimeConnected = useRealtime({
    channel: view === "kitchen" ? "kitchen" : "tables",
    onRefresh: () => {
      if (viewRef.current) void load(viewRef.current);
    },
  });

  useEffect(() => {
    if (realtimeConnected) setEverConnected(true);
  }, [realtimeConnected]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (viewRef.current && document.visibilityState === "visible" && navigator.onLine) void load(viewRef.current);
    }, POLL_MS);
    return () => window.clearInterval(timer);
  }, [load]);

  const data = view ? cache[view] : undefined;
  const error = view ? errors[view] : undefined;
  const shown = data ? buildCards(data) : null;

  let body;
  if (!view && !ready) {
    body = <StateCard kind="loading" title="Đang tải quyền" message="Vui lòng chờ trong giây lát." />;
  } else if (!view || error?.forbidden) {
    body = <StateCard kind="error" title="Chưa được cấp quyền" message="Tài khoản chưa có quyền xem tổng quan nào. Liên hệ quản lý để được cấp quyền." />;
  } else if (!data && error) {
    body = <StateCard kind="error" title="Không thể tải tổng quan" message={error.message} onRetry={() => void load(view)} />;
  } else if (!data || !shown) {
    body = <StateCard kind="loading" title="Đang tải tổng quan" message="Vui lòng chờ trong giây lát." />;
  } else {
    body = (
      <>
        {error ? (
          <section className="nova-stale-notice" role="alert">
            <div><strong>Dữ liệu có thể đã cũ</strong><p>{error.message}</p></div>
            <Button
              variant="secondary"
              type="button"
              accessibleLabel="Tải lại tổng quan"
              busy={refreshing}
              onClick={() => void load(view)}
            >
              Tải lại
            </Button>
          </section>
        ) : null}
        {everConnected && !realtimeConnected ? (
          <p className="nova-eyebrow">Mất kết nối realtime, tự tải lại mỗi 30 giây</p>
        ) : null}
        {shown.empty ? <p>Chưa có hoạt động</p> : null}
        <section className="nova-stat-grid nova-dash-kpis" aria-label={`Tổng quan ${VIEW_LABEL[view]}`}>
          {shown.cards.map((card) => (
            <Link key={card.label} className="nova-stat-card" to={shown.to}>
              <p>{card.label}</p>
              <strong>{card.value}</strong>
              {card.note ? <span>{card.note}</span> : null}
            </Link>
          ))}
        </section>
        {view !== "waiter" ? <p>Hôm nay tính từ 00:00 giờ Việt Nam</p> : null}
        {data.view === "waiter" && data.waiter ? <WaiterDetail data={data.waiter} refreshKey={data.generated_at} onChanged={() => void load("waiter")} /> : null}
        {data.view === "kitchen" && data.kitchen ? <KitchenDetail data={data.kitchen} /> : null}
        {data.view === "cashier" && data.cashier ? <CashierDetail data={data.cashier} /> : null}
      </>
    );
  }

  return (
    <AppShell
      topbar={
        <div>
          <p className="nova-topbar-label">NOVA POS</p>
          <strong>Tổng quan</strong>
        </div>
      }
    >
      <main className="nova-content nova-content--fit nova-content--fill">
        <div className="nova-page-toolbar">
          <div className="nova-page-heading">
            <p className="nova-eyebrow">Tổng quan theo vai trò</p>
            <h1>{view ? VIEW_LABEL[view] : "Tổng quan"}</h1>
            {data ? <p>Cập nhật lúc {formatShortDateTime(data.generated_at)}</p> : null}
          </div>
          <div className="nova-toolbar-actions">
            {allowed.length > 1 ? (
              <div className="nova-kds-tabs" role="tablist" aria-label="Chọn view">
                {allowed.map((v) => (
                  <button
                    key={v}
                    className={`nova-kds-tab${view === v ? " nova-kds-tab--active" : ""}`}
                    type="button"
                    role="tab"
                    aria-selected={view === v}
                    onClick={() => setSelected(v)}
                  >
                    {VIEW_LABEL[v]}
                  </button>
                ))}
              </div>
            ) : null}
            <Button
              variant="secondary"
              type="button"
              accessibleLabel="Làm mới tổng quan"
              busy={refreshing}
              busyLabel="Đang tải…"
              onClick={() => view && void load(view)}
            >
              <Icon name="refresh-cw" />
              Làm mới
            </Button>
          </div>
        </div>

        {body}
      </main>
    </AppShell>
  );
}
