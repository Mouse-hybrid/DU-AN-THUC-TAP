import type { CSSProperties } from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ApiError, apiRequest, getErrorMessage } from "../api/client";
import { listAreas, type Area } from "../api/areas";
import { listTables, markClean, type TableListResponse } from "../api/tables";
import type { OpenSessionRequest, OpenSessionResponse, TableDashboardItem } from "../api/types";
import { consumeFlash, type FlashMessage } from "../auth/storage";
import { AppShell } from "../components/AppShell";
import { Button } from "../components/Button";
import { FLOOR_CELL, FLOOR_COLS, FLOOR_LEGEND, FLOOR_ROWS, floorSizeOf, tableStateLabel, tablesInZone } from "../components/floor";
import { FloorDecor, FloorTable, FloorZone } from "../components/FloorTable";
import { FormDialog } from "../components/FormDialog";
import { QuantityStepper } from "../components/QuantityStepper";
import { useFitScale } from "../components/useFitScale";
import { Icon } from "../components/Icon";
import { PermissionGuard } from "../components/PermissionGuard";
import { StateCard } from "../components/StateCard";
import { StatusBadge } from "../components/StatusBadge";
import { TableFigure } from "../components/TableFigure";
import { Toast } from "../components/Toast";
import { getStatusMeta } from "../components/status";
import { formatOpenDuration } from "../utils/format";
import { createIdempotencyKey } from "../utils/idempotency";
import { useRealtime } from "../realtime/useRealtime";

const TABLE_STATUSES = ["AVAILABLE", "OCCUPIED", "BILLING", "PAID", "CLEANING", "RESERVED", "DELAYED", "MERGED"] as const;
type TableStatus = (typeof TABLE_STATUSES)[number];
type StatusFilter = "ALL" | "READY_ITEMS" | TableStatus;
type ViewMode = "map" | "list";
type PickAction = "transfer" | "merge" | "split";

/** Chiều cao dải bàn chưa xếp (khớp .nova-content--fit .nova-map-tray trong CSS) cộng lề trên. */
const MAP_TRAY_HEIGHT = 156;

const PICK_ACTIONS: { action: PickAction; label: string; hint: string }[] = [
  { action: "transfer", label: "Chuyển bàn", hint: "Chọn bàn đang phục vụ cần chuyển" },
  { action: "merge", label: "Gộp bàn", hint: "Khách ngồi ghép nhiều bàn: gộp về một đơn, một bill" },
  { action: "split", label: "Tách bill", hint: "Chọn bàn đang phục vụ cần tách bill" },
];
const VIEW_KEY = "nova.tables.view";

function readView(): ViewMode {
  try {
    return localStorage.getItem(VIEW_KEY) === "list" ? "list" : "map";
  } catch {
    return "map";
  }
}

interface TableCardProps {
  table: TableDashboardItem;
  mergedInto?: string | undefined;
  cleaning: boolean;
  onSelect: (table: TableDashboardItem) => void;
  onMarkClean: (table: TableDashboardItem) => void;
}

type TableTone = "available" | "seated" | "occupied" | "billing" | "cleaning" | "neutral";

function toneOf(status: string, orderedItems?: number): TableTone {
  if (status === "AVAILABLE") return "available";
  if (status === "OCCUPIED" && orderedItems === 0) return "seated";
  if (status === "OCCUPIED" || status === "DELAYED") return "occupied";
  if (status === "BILLING") return "billing";
  if (status === "CLEANING") return "cleaning";
  return "neutral";
}

function TableCard({ table, mergedInto, cleaning, onSelect, onMarkClean }: TableCardProps) {
  const session = table.status === "MERGED"
    ? `Đã gộp vào bàn ${mergedInto ?? "khác"}`
    : table.opened_at
      ? `${table.guest_count ?? 0} khách · ${formatOpenDuration(table.opened_at)}`
      : "Chưa có phiên phục vụ";

  return (
    <article className={`nova-table-card nova-table-card--${toneOf(table.status, table.ordered_items)}`}>
      <button
        className="nova-table-card-select"
        type="button"
        onClick={() => onSelect(table)}
        aria-label={`Bàn ${table.code}, ${tableStateLabel(table)}${table.ready_items > 0 ? `, ${table.ready_items} món sẵn sàng` : ""}`}
      >
        <span className="nova-table-card-topline">
          <strong className="nova-table-code">{table.code}</strong>
          <StatusBadge status={table.status} label={tableStateLabel(table)} />
        </span>
        {table.ready_items > 0 ? (
          <span className="nova-ready-badge" data-testid="ready-badge">{table.ready_items} món sẵn sàng · ra bếp lấy</span>
        ) : null}
        <TableFigure seats={table.seats} />
        <span className="nova-table-meta"><Icon name="users" />{table.seats} chỗ ngồi</span>
        <span className={`nova-table-session${table.opened_at ? "" : " nova-table-session--idle"}`}>
          {table.opened_at ? <Icon name="clock" /> : null}
          {session}
        </span>
      </button>
      {table.status === "CLEANING" ? (
        <PermissionGuard permission="TABLE_MARK_CLEAN">
          <Button
            className="nova-table-clean-action"
            variant="secondary"
            type="button"
            accessibleLabel={`Dọn xong bàn ${table.code}`}
            busy={cleaning}
            busyLabel="Đang cập nhật…"
            onClick={(event) => {
              event.stopPropagation();
              onMarkClean(table);
            }}
          >
            Dọn xong
          </Button>
        </PermissionGuard>
      ) : null}
    </article>
  );
}

const TABLE_STATS: { tone: TableTone; label: string }[] = [
  { tone: "available", label: "Trống" },
  { tone: "seated", label: "Chưa gọi món" },
  { tone: "occupied", label: "Đang phục vụ" },
  { tone: "billing", label: "Chờ thanh toán" },
  { tone: "cleaning", label: "Đang dọn" },
];

const TABLE_EVENTS = new Set(["TABLE_SESSION_OPENED", "TABLE_STATUS_CHANGED", "TABLE_LAYOUT_CHANGED", "ORDER_UPDATED"]);

function markCleanErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 403) return "Bạn không có quyền thực hiện thao tác này.";
    if (error.status === 404) return "Không tìm thấy bàn.";
    if (error.status === 409) return "Bàn không còn ở trạng thái đang dọn.";
  }
  return getErrorMessage(error);
}

export function TablesPage() {
  const navigate = useNavigate();
  const [tables, setTables] = useState<TableListResponse>([]);
  const [filter, setFilter] = useState<StatusFilter>("ALL");
  const [areas, setAreas] = useState<Area[]>([]);
  const [areaFilter, setAreaFilter] = useState("ALL");
  const [view, setView] = useState<ViewMode>(readView);
  const [mapAreaId, setMapAreaId] = useState("");
  const [openTarget, setOpenTarget] = useState<TableDashboardItem | null>(null);
  const [guestCount, setGuestCount] = useState(2);
  const [openBusy, setOpenBusy] = useState(false);
  const [openError, setOpenError] = useState("");
  const [pickAction, setPickAction] = useState<PickAction | null>(null);
  const [quickGuests, setQuickGuests] = useState(2);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [error, setError] = useState("");
  const [stale, setStale] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [toast, setToast] = useState<FlashMessage | null>(() => consumeFlash());
  const [cleaningTableIds, setCleaningTableIds] = useState<Set<string>>(() => new Set());
  const hasSuccessfulLoad = useRef(false);
  const markCleanInFlight = useRef(new Set<string>());
  const loadInFlight = useRef(false);

  const loadTables = useCallback(async (refresh = false) => {
    loadInFlight.current = true;
    if (refresh) setRefreshing(true);
    else if (!hasSuccessfulLoad.current) setState("loading");
    setError("");
    try {
      const [data, areaList] = await Promise.all([
        listTables(),
        listAreas().catch(() => null),
      ]);
      setTables(data);
      if (areaList) setAreas(areaList);
      hasSuccessfulLoad.current = true;
      setStale(false);
      setState("ready");
    } catch (loadError) {
      const message = navigator.onLine ? getErrorMessage(loadError) : "Không thể làm mới dữ liệu lúc này.";
      setError(message);
      if (hasSuccessfulLoad.current) {
        setStale(true);
        setState("ready");
      } else {
        setState("error");
      }
    } finally {
      loadInFlight.current = false;
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    document.title = "Sơ đồ bàn · NOVA POS";
    void loadTables();
  }, [loadTables]);

  // Tự cập nhật khi có bàn mở/đổi trạng thái hoặc order thay đổi; không chồng request đang chạy.
  const refreshInBackground = useCallback(() => {
    if (!loadInFlight.current && markCleanInFlight.current.size === 0) void loadTables(true);
  }, [loadTables]);

  const realtimeConnected = useRealtime({
    channel: "tables",
    filter: (event) => TABLE_EVENTS.has(event.type),
    onRefresh: refreshInBackground,
  });

  // Polling dự phòng: 5s khi chưa có WebSocket, 30s khi WebSocket đang chạy.
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible" && navigator.onLine) refreshInBackground();
    }, realtimeConnected ? 30_000 : 5_000);
    return () => window.clearInterval(timer);
  }, [realtimeConnected, refreshInBackground]);

  const visibleTables = useMemo(
    () => tables.filter((table) => (filter === "ALL" || (filter === "READY_ITEMS" ? table.ready_items > 0 : table.status === filter))
      && (areaFilter === "ALL" || (areaFilter === "NONE" ? !table.area_id : table.area_id === areaFilter))),
    [areaFilter, filter, tables],
  );

  const tableCodeById = useMemo(() => new Map(tables.map((table) => [table.id, table.code])), [tables]);

  /** Nhóm bàn theo khu: thứ tự khu lấy từ /areas, bàn chưa gán khu xếp cuối. */
  const groups = useMemo(() => {
    const byArea = new Map<string, TableDashboardItem[]>();
    for (const table of visibleTables) {
      const key = table.area_id ?? "NONE";
      byArea.set(key, [...(byArea.get(key) ?? []), table]);
    }
    const ordered: { id: string; name: string; tables: TableDashboardItem[] }[] = [];
    const seen = new Set<string>();
    for (const area of [...areas].sort((a, b) => a.sort_order - b.sort_order)) {
      const list = byArea.get(area.id);
      if (list) { ordered.push({ id: area.id, name: area.name, tables: list }); seen.add(area.id); }
    }
    for (const [key, list] of byArea) {
      if (key === "NONE" || seen.has(key)) continue;
      ordered.push({ id: key, name: list[0]?.area_name ?? "Khu khác", tables: list });
    }
    const none = byArea.get("NONE");
    if (none) ordered.push({ id: "NONE", name: "Chưa gán khu", tables: none });
    return ordered;
  }, [areas, visibleTables]);

  const hasAreas = areas.length > 0 || tables.some((table) => table.area_id);

  function changeView(next: ViewMode) {
    setView(next);
    try {
      localStorage.setItem(VIEW_KEY, next);
    } catch {
      // Chỉ là ghi nhớ tiện lợi; trình duyệt chặn lưu thì vẫn đổi được trong phiên này.
    }
  }

  // Sơ đồ: chọn khu bằng tab; khu đã chọn bị ẩn hoặc chưa chọn thì lấy khu đầu tiên.
  const sortedAreas = useMemo(() => [...areas].sort((a, b) => a.sort_order - b.sort_order), [areas]);
  const mapArea = sortedAreas.find((area) => area.id === mapAreaId) ?? sortedAreas[0];
  const mapCols = mapArea?.cols ?? FLOOR_COLS;
  const mapRows = mapArea?.rows ?? FLOOR_ROWS;
  const statusMatches = useCallback(
    (table: TableDashboardItem) => filter === "ALL" || (filter === "READY_ITEMS" ? table.ready_items > 0 : table.status === filter),
    [filter],
  );
  const mapPlaced = tables.filter((table) => table.area_id === mapArea?.id && table.pos_x != null && table.pos_y != null);
  const mapUnplaced = tables.filter((table) => !mapArea || ((table.area_id === mapArea.id || !table.area_id) && (table.pos_x == null || table.pos_y == null)));
  // Dải "Chưa xếp trên mặt bằng" cao cố định (một hàng, cuộn ngang) nên trừ sẵn chỗ cho nó khi co mặt bằng.
  const [fitRef, mapScale] = useFitScale(mapCols * FLOOR_CELL, 0.45, mapRows * FLOOR_CELL, mapUnplaced.length > 0 ? 24 + MAP_TRAY_HEIGHT : 24);

  function startOpen(table: TableDashboardItem, guests: number) {
    setGuestCount(guests);
    setOpenError("");
    setOpenTarget(table);
  }

  function selectOnMap(table: TableDashboardItem) {
    if (pickAction) {
      if (table.status !== "OCCUPIED" && table.status !== "BILLING") {
        setToast({ message: "Hãy chọn bàn đang phục vụ.", type: "info" });
        return;
      }
      const id = encodeURIComponent(table.id);
      navigate(pickAction === "split" ? `/tables/${id}/summary?action=split` : `/tables/${id}?action=${pickAction}`);
      return;
    }
    if (table.status === "AVAILABLE") startOpen(table, Math.min(2, table.seats));
    else if (table.status === "CLEANING") void cleanTable(table);
    else selectTable(table);
  }

  /** Mở bàn nhanh: bàn trống nhỏ nhất đủ chỗ, ưu tiên khu đang xem. */
  function quickOpen() {
    const free = tables
      .filter((table) => table.status === "AVAILABLE" && table.seats >= quickGuests)
      .sort((a, b) => Number(b.area_id === mapArea?.id) - Number(a.area_id === mapArea?.id) || a.seats - b.seats);
    const best = free[0];
    if (best) startOpen(best, quickGuests);
    else setToast({ message: `Không còn bàn trống đủ ${quickGuests} chỗ.`, type: "info" });
  }

  async function submitOpen(table: TableDashboardItem) {
    setOpenBusy(true);
    setOpenError("");
    try {
      await apiRequest<OpenSessionResponse, OpenSessionRequest>(`/tables/${encodeURIComponent(table.id)}/open-session`, {
        method: "POST",
        body: { guest_count: guestCount },
        idempotencyKey: createIdempotencyKey(),
      });
      setOpenTarget(null);
      setToast({ message: `Đã mở bàn ${table.code} cho ${guestCount} khách.`, type: "success" });
      await loadTables(true);
    } catch (openFailure) {
      setOpenError(getErrorMessage(openFailure));
      if (openFailure instanceof ApiError && openFailure.status === 409) void loadTables(true);
    } finally {
      setOpenBusy(false);
    }
  }

  function mapTable(table: TableDashboardItem, placed: boolean) {
    const { w, h } = floorSizeOf(table.seats, table.rotated, table.shape);
    const size = { width: w * FLOOR_CELL, height: h * FLOOR_CELL };
    const style: CSSProperties = placed
      ? { ...size, left: (table.pos_x ?? 0) * FLOOR_CELL, top: (table.pos_y ?? 0) * FLOOR_CELL }
      : size;
    const dimmed = !statusMatches(table);
    const action = table.status === "AVAILABLE" ? "bấm để mở bàn" : table.status === "CLEANING" ? "bấm để báo dọn xong" : "bấm để xem";
    return (
      <button
        key={table.id}
        type="button"
        className={`nova-map-table${placed ? " nova-map-table--placed" : ""}${dimmed ? " nova-map-table--dimmed" : ""}`}
        style={style}
        disabled={cleaningTableIds.has(table.id)}
        onClick={() => selectOnMap(table)}
        aria-label={`Bàn ${table.code}, ${table.seats} chỗ, ${tableStateLabel(table)}${table.ready_items > 0 ? `, ${table.ready_items} món sẵn sàng` : ""}, ${action}`}
        title={`${table.code} · ${tableStateLabel(table)} · ${action}`}
      >
        <FloorTable seats={table.seats} code={table.code} rotated={table.rotated} shape={table.shape} table={table} />
      </button>
    );
  }

  function selectTable(table: TableDashboardItem) {
    if (table.status === "AVAILABLE") {
      navigate(`/tables/${encodeURIComponent(table.id)}/open`);
      return;
    }
    if (table.status === "MERGED" && table.merged_into_table_id) {
      navigate(`/tables/${encodeURIComponent(table.merged_into_table_id)}`);
      return;
    }
    if (table.status === "OCCUPIED" || table.status === "BILLING") {
      navigate(`/tables/${encodeURIComponent(table.id)}`);
      return;
    }
    setToast({ message: "Chi tiết bàn sắp có.", type: "info" });
  }

  async function cleanTable(table: TableDashboardItem) {
    if (markCleanInFlight.current.has(table.id)) return;
    markCleanInFlight.current.add(table.id);
    setCleaningTableIds((current) => new Set(current).add(table.id));
    try {
      const idempotencyKey = createIdempotencyKey();
      await markClean(table.id, idempotencyKey);
      await loadTables(true);
      setToast({ message: `Đã dọn xong bàn ${table.code}.`, type: "success" });
    } catch (cleanError) {
      if (cleanError instanceof ApiError && cleanError.status === 409) {
        await loadTables(true);
      }
      setToast({ message: markCleanErrorMessage(cleanError), type: "error" });
    } finally {
      markCleanInFlight.current.delete(table.id);
      setCleaningTableIds((current) => {
        const next = new Set(current);
        next.delete(table.id);
        return next;
      });
    }
  }

  return (
    <AppShell>
      <main className="nova-content nova-content--fit">
        <div className="nova-page-toolbar">
          <div className="nova-page-heading">
            <p className="nova-eyebrow">POS · Quản lý bàn</p>
            <h1>Sơ đồ bàn</h1>
          </div>
          <div className="nova-toolbar-actions">
            <div className="nova-field nova-field--compact">
              <label htmlFor="nova-status-filter">Trạng thái</label>
              <select id="nova-status-filter" value={filter} onChange={(event) => setFilter(event.target.value as StatusFilter)}>
                <option value="ALL">Tất cả trạng thái</option>
                <option value="READY_ITEMS">Có món sẵn sàng</option>
                {TABLE_STATUSES.map((status) => <option key={status} value={status}>{getStatusMeta(status).label}</option>)}
              </select>
            </div>
            {hasAreas && view === "list" ? (
              <div className="nova-field nova-field--compact">
                <label htmlFor="nova-area-filter">Khu vực</label>
                <select id="nova-area-filter" value={areaFilter} onChange={(event) => setAreaFilter(event.target.value)}>
                  <option value="ALL">Tất cả khu vực</option>
                  {areas.map((area) => <option key={area.id} value={area.id}>{area.name}</option>)}
                  {tables.some((table) => !table.area_id) ? <option value="NONE">Chưa gán khu</option> : null}
                </select>
              </div>
            ) : null}
            <div className="nova-view-toggle" role="group" aria-label="Cách hiển thị">
              <button type="button" aria-pressed={view === "map"} className={view === "map" ? "nova-view-toggle--active" : ""} onClick={() => changeView("map")}>
                <Icon name="map-pin" /><span>Sơ đồ</span>
              </button>
              <button type="button" aria-pressed={view === "list"} className={view === "list" ? "nova-view-toggle--active" : ""} onClick={() => changeView("list")}>
                <Icon name="grid-2x2" /><span>Danh sách</span>
              </button>
            </div>
            <button className="nova-button nova-button--secondary" type="button" onClick={() => void loadTables(true)} disabled={refreshing}>
              {refreshing ? <span className="nova-spinner" aria-hidden="true" /> : <Icon name="refresh-cw" />}
              <span>{refreshing ? "Đang tải…" : "Làm mới"}</span>
            </button>
          </div>
        </div>

        {state === "ready" && tables.length > 0 ? (
          <section className="nova-table-stats" aria-label="Thống kê bàn">
            <button
              type="button"
              className={`nova-table-stat nova-table-stat--ready${filter === "READY_ITEMS" ? " nova-table-stat--active" : ""}`}
              aria-pressed={filter === "READY_ITEMS"}
              onClick={() => setFilter((current) => (current === "READY_ITEMS" ? "ALL" : "READY_ITEMS"))}
            >
              <strong aria-hidden="true">{tables.reduce((sum, table) => sum + table.ready_items, 0)}</strong>
              <div>
                <span>Món chờ mang ra</span>
                <small>{tables.filter((table) => table.ready_items > 0).length} bàn · bấm để lọc</small>
              </div>
            </button>
            {TABLE_STATS.map((stat) => (
              <div key={stat.tone} className={`nova-table-stat nova-table-stat--${stat.tone}`}>
                <strong aria-hidden="true">{tables.filter((table) => toneOf(table.status, table.ordered_items) === stat.tone).length}</strong>
                <div>
                  <span>{stat.label}</span>
                  <small>trên {tables.length} bàn</small>
                </div>
              </div>
            ))}
          </section>
        ) : null}

        {state === "loading" ? <StateCard kind="loading" title="Đang tải sơ đồ bàn" message="Vui lòng chờ trong giây lát." /> : null}
        {state === "error" ? <StateCard kind="error" title="Không thể tải sơ đồ bàn" message={error} onRetry={() => void loadTables()} /> : null}
        {state === "ready" && stale ? (
          <section className="nova-stale-notice" role="alert">
            <div>
              <strong>Dữ liệu có thể đã cũ</strong>
              <p>{error}</p>
            </div>
            <button className="nova-button nova-button--secondary" type="button" onClick={() => void loadTables(true)} disabled={refreshing}>
              Thử lại
            </button>
          </section>
        ) : null}
        {state === "ready" && view === "map" && tables.length > 0 ? (
          <section className="nova-map" aria-label="Sơ đồ bàn theo mặt bằng">
            <div className="nova-map-bar">
            {sortedAreas.length > 0 ? (
              <div className="nova-layout-tabs" role="tablist" aria-label="Khu vực">
                {sortedAreas.map((area) => (
                  <button
                    key={area.id}
                    type="button"
                    role="tab"
                    aria-selected={area.id === mapArea?.id}
                    className={`nova-layout-tab${area.id === mapArea?.id ? " nova-layout-tab--active" : ""}`}
                    onClick={() => setMapAreaId(area.id)}
                  >
                    {area.name}
                    <small> · {area.status_counts["AVAILABLE"] ?? 0} trống</small>
                  </button>
                ))}
              </div>
            ) : null}
            {mapArea ? (
              <p className="nova-layout-summary">
                <strong>{mapArea.name}</strong>
                <span>Sức chứa {tables.filter((table) => table.area_id === mapArea.id).reduce((sum, table) => sum + table.seats, 0)} chỗ</span>
                <span>{tables.filter((table) => table.area_id === mapArea.id && table.status === "AVAILABLE").length}/{tables.filter((table) => table.area_id === mapArea.id).length} bàn trống</span>
              </p>
            ) : null}
            <ul className="nova-floor-legend" aria-label="Chú thích màu">
              {FLOOR_LEGEND.map((item) => (
                <li key={item.tone}><i className={`nova-floor-dot nova-floor-dot--${item.tone}`} aria-hidden="true" />{item.label}</li>
              ))}
            </ul>
            </div>
            {pickAction ? (
              <div className="nova-map-pick" role="status">
                <strong>{PICK_ACTIONS.find((entry) => entry.action === pickAction)?.hint}</strong>
                <button className="nova-button nova-button--secondary" type="button" onClick={() => setPickAction(null)}>Hủy</button>
              </div>
            ) : null}
            <div className="nova-layout-workspace nova-map-workspace">
            <div>
            {mapArea ? (
              <div className="nova-layout-scroll" ref={fitRef}>
                <div style={{ width: mapCols * FLOOR_CELL * mapScale, height: mapRows * FLOOR_CELL * mapScale }}>
                <div
                  className="nova-layout-canvas nova-map-canvas"
                  style={{ width: mapCols * FLOOR_CELL, height: mapRows * FLOOR_CELL, "--cell": `${FLOOR_CELL}px`, transform: `scale(${mapScale})`, transformOrigin: "0 0" } as CSSProperties}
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
                  {mapPlaced.map((table) => mapTable(table, true))}
                  {mapPlaced.length === 0 ? (
                    <p className="nova-map-empty">Khu này chưa có bàn nào được xếp trên mặt bằng. Quản lý vào Quản trị › Sơ đồ nhà hàng để kéo bàn vào.</p>
                  ) : null}
                </div>
                </div>
              </div>
            ) : null}
            {mapUnplaced.length > 0 ? (
              <section className="nova-map-tray" aria-label="Bàn chưa xếp trên mặt bằng">
                <h2>Chưa xếp trên mặt bằng</h2>
                <div className="nova-layout-tray">{mapUnplaced.map((table) => mapTable(table, false))}</div>
              </section>
            ) : null}
            </div>
            <aside className="nova-layout-side" aria-label="Thao tác nhanh">
              <section className="nova-quick-card">
                <h2>Mở bàn nhanh</h2>
                <p className="nova-readonly-note">Tìm bàn trống nhỏ nhất đủ chỗ.</p>
                <QuantityStepper label="số khách" value={quickGuests} max={20} onChange={setQuickGuests} />
                <Button variant="primary" type="button" accessibleLabel={`Tìm bàn trống cho ${quickGuests} khách`} onClick={quickOpen}>Tìm bàn cho {quickGuests} khách</Button>
              </section>
              <section className="nova-quick-card">
                <h2>Thao tác bàn</h2>
                {PICK_ACTIONS.map((entry) => (
                  <button
                    key={entry.action}
                    type="button"
                    className={`nova-quick-action${pickAction === entry.action ? " nova-quick-action--active" : ""}`}
                    aria-pressed={pickAction === entry.action}
                    title={entry.hint}
                    onClick={() => setPickAction((current) => (current === entry.action ? null : entry.action))}
                  >
                    <strong>{entry.label}</strong>
                    <small>{entry.hint}</small>
                  </button>
                ))}
              </section>
            </aside>
            </div>
          </section>
        ) : null}
        {state === "ready" && view === "list" && visibleTables.length === 0 ? (
          <StateCard kind="empty" title="Không có bàn phù hợp" message="Hãy chọn trạng thái khác hoặc tải lại dữ liệu." onRetry={() => void loadTables(true)} />
        ) : null}
        {state === "ready" && view === "list" && visibleTables.length > 0 ? (
          <div aria-live="polite">
            {groups.map((group) => {
              const area = areas.find((candidate) => candidate.id === group.id);
              return (
                <section key={group.id} className="nova-area-section" aria-label={hasAreas ? `Khu ${group.name}` : "Danh sách bàn"} data-testid="area-section">
                  {hasAreas ? (
                    <header className="nova-area-header">
                      <h2>{group.name}</h2>
                      <p>
                        {group.tables.length} bàn
                        {area ? ` · ${area.status_counts["AVAILABLE"] ?? 0} trống · ${area.status_counts["OCCUPIED"] ?? 0} đang phục vụ` : ""}
                      </p>
                    </header>
                  ) : null}
                  <div className="nova-table-grid">
                    {group.tables.map((table) => (
                      <TableCard
                        key={table.id}
                        table={table}
                        mergedInto={table.merged_into_table_id ? tableCodeById.get(table.merged_into_table_id) : undefined}
                        cleaning={cleaningTableIds.has(table.id)}
                        onSelect={selectTable}
                        onMarkClean={(selected) => void cleanTable(selected)}
                      />
                    ))}
                  </div>
                </section>
              );
            })}
          </div>
        ) : null}
      </main>
      {openTarget ? (
        <FormDialog
          title={`Mở bàn ${openTarget.code}`}
          titleId="nova-open-table-title"
          busy={openBusy}
          onCancel={() => setOpenTarget(null)}
          onSubmit={() => void submitOpen(openTarget)}
          submitLabel="Mở bàn"
          error={openError}
        >
          <dl className="nova-open-summary">
            <div><dt>Khu</dt><dd>{openTarget.area_name ?? "Chưa gán khu"}</dd></div>
            <div><dt>Bàn</dt><dd>{openTarget.code}</dd></div>
            <div><dt>Sức chứa</dt><dd>{openTarget.seats} chỗ</dd></div>
            <div><dt>Trạng thái</dt><dd>{getStatusMeta(openTarget.status).label}</dd></div>
          </dl>
          <div className="nova-field">
            <span className="nova-field-label">Số khách</span>
            <QuantityStepper label="số khách" value={guestCount} max={100} disabled={openBusy} onChange={setGuestCount} />
          </div>
          {guestCount > openTarget.seats ? (
            <p className="nova-alert nova-alert--warning">Bàn {openTarget.code} có {openTarget.seats} chỗ. Vẫn mở được; nhớ kê thêm ghế hoặc chọn bàn lớn hơn.</p>
          ) : null}
        </FormDialog>
      ) : null}
      {toast ? <Toast {...toast} onClose={() => setToast(null)} /> : null}
    </AppShell>
  );
}
