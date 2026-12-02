import type { CSSProperties, PointerEvent as ReactPointerEvent } from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ApiError, getErrorMessage } from "../api/client";
import { createArea, listAreas, updateArea, type Area } from "../api/areas";
import { createTable, listTables, updateTable, type TableListResponse, type TableUpdate } from "../api/tables";
import type { TableDashboardItem } from "../api/types";
import { consumeFlash, type FlashMessage } from "../auth/storage";
import { AppShell } from "../components/AppShell";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { FormDialog } from "../components/FormDialog";
import { StateCard } from "../components/StateCard";
import { TableFigure } from "../components/TableFigure";
import { Toast } from "../components/Toast";
import { createIdempotencyKey } from "../utils/idempotency";
import { useRealtime } from "../realtime/useRealtime";

// Mặt bằng là lưới COLS x ROWS ô; pos_x/pos_y lưu theo ô (góc trên trái của bàn).
const CELL = 48;
const COLS = 20;
const ROWS = 12;
const DRAG_THRESHOLD = 5;
const KIT_SEATS = [2, 4, 6, 8] as const;
const LAYOUT_EVENTS = new Set(["TABLE_LAYOUT_CHANGED", "TABLE_STATUS_CHANGED", "TABLE_SESSION_OPENED"]);
const LOCKED_HINT = "Bàn đang được dùng, không di chuyển, sửa hay xóa được.";

function sizeOf(seats: number): { w: number; h: number } {
  return seats >= 6 ? { w: 4, h: 2 } : { w: 2, h: 2 };
}

const clamp = (value: number, max: number) => Math.max(0, Math.min(max, value));
const isLocked = (table: TableDashboardItem) => table.status !== "AVAILABLE";

type DragItem =
  | { kind: "table"; table: TableDashboardItem }
  | { kind: "kit"; seats: number }
  | { kind: "area"; area: Area };

interface DragState {
  item: DragItem;
  pointerId: number;
  startX: number;
  startY: number;
  offX: number;
  offY: number;
  active: boolean;
}

interface Ghost {
  x: number;
  y: number;
  width: number;
  height: number;
  label: string;
}

type Dialog =
  | { type: "table"; table: TableDashboardItem }
  | { type: "area"; area: Area | null }
  | { type: "delete-table"; table: TableDashboardItem }
  | { type: "delete-area"; area: Area };

export function AdminLayoutPage() {
  const [areas, setAreas] = useState<Area[]>([]);
  const [tables, setTables] = useState<TableListResponse>([]);
  const [areaId, setAreaId] = useState("");
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [error, setError] = useState("");
  const [toast, setToast] = useState<FlashMessage | null>(() => consumeFlash());
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [dialogError, setDialogError] = useState("");
  const [busy, setBusy] = useState(false);
  const [codeText, setCodeText] = useState("");
  const [seatsText, setSeatsText] = useState("4");
  const [nameText, setNameText] = useState("");
  const [dragKind, setDragKind] = useState<DragItem["kind"] | null>(null);
  const [ghost, setGhost] = useState<Ghost | null>(null);
  const canvasRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const suppressClick = useRef(false);
  const loadInFlight = useRef(false);
  const pending = useRef(0);
  const deferredRefresh = useRef(false);
  const hasSuccessfulLoad = useRef(false);

  const load = useCallback(async () => {
    loadInFlight.current = true;
    if (!hasSuccessfulLoad.current) setState("loading");
    setError("");
    try {
      const [areaList, tableList] = await Promise.all([listAreas(true), listTables()]);
      setAreas([...areaList].sort((a, b) => a.sort_order - b.sort_order));
      setTables(tableList);
      hasSuccessfulLoad.current = true;
      setState("ready");
    } catch (loadError) {
      setError(getErrorMessage(loadError));
      if (!hasSuccessfulLoad.current) setState("error");
      else setToast({ message: getErrorMessage(loadError), type: "error" });
    } finally {
      loadInFlight.current = false;
    }
  }, []);

  useEffect(() => {
    document.title = "Sơ đồ nhà hàng · NOVA POS";
    void load();
  }, [load]);

  // Không tải lại khi đang kéo hoặc đang chờ server lưu, kẻo ghi đè vị trí vừa thả; làm bù sau.
  const refreshWhenIdle = useCallback(() => {
    if (loadInFlight.current || dragRef.current?.active || pending.current > 0) {
      deferredRefresh.current = true;
      return;
    }
    deferredRefresh.current = false;
    void load();
  }, [load]);

  useRealtime({ channel: "tables", filter: (event) => LAYOUT_EVENTS.has(event.type), onRefresh: refreshWhenIdle });

  const area = areas.find((candidate) => candidate.id === areaId) ?? areas[0];
  const placed = useMemo(
    () => tables.filter((table) => area && table.area_id === area.id && table.pos_x != null && table.pos_y != null),
    [area, tables],
  );
  const unplaced = useMemo(
    () => tables.filter((table) => table.pos_x == null || table.pos_y == null || !table.area_id),
    [tables],
  );

  function settle() {
    if (pending.current === 0 && !dragRef.current?.active && deferredRefresh.current) refreshWhenIdle();
  }

  /** Lưu ngay một thay đổi của bàn; giao diện đổi trước, lỗi thì trả bàn về chỗ cũ. Trả về lỗi (nếu có). */
  async function applyUpdate(table: TableDashboardItem, patch: TableUpdate): Promise<string | null> {
    const previous = tables.find((candidate) => candidate.id === table.id) ?? table;
    setTables((current) => current.map((candidate) => (candidate.id === table.id ? { ...candidate, ...patch } as TableDashboardItem : candidate)));
    pending.current += 1;
    try {
      await updateTable(table.id, patch, createIdempotencyKey());
      return null;
    } catch (updateError) {
      setTables((current) => current.map((candidate) => (candidate.id === table.id ? previous : candidate)));
      const message = getErrorMessage(updateError);
      setToast({ message, type: "error" });
      if (updateError instanceof ApiError && (updateError.status === 409 || updateError.status === 404)) deferredRefresh.current = true;
      return message;
    } finally {
      pending.current -= 1;
      settle();
    }
  }

  async function addTable(seats: number, x: number, y: number) {
    if (!area) return;
    pending.current += 1;
    try {
      const created = await createTable({ seats: seats as 2 | 4 | 6 | 8, area_id: area.id, pos_x: x, pos_y: y }, createIdempotencyKey());
      setTables((current) => [...current, { ...created, ready_items: 0 }]);
    } catch (createError) {
      setToast({ message: getErrorMessage(createError), type: "error" });
      deferredRefresh.current = true;
    } finally {
      pending.current -= 1;
      settle();
    }
  }

  function cellOf(drag: DragState, x: number, y: number, seats: number) {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return null;
    const { w, h } = sizeOf(seats);
    return {
      x: clamp(Math.round((x - drag.offX - rect.left) / CELL), COLS - w),
      y: clamp(Math.round((y - drag.offY - rect.top) / CELL), ROWS - h),
    };
  }

  function handleDrop(drag: DragState, x: number, y: number) {
    const zone = document.elementFromPoint(x, y)?.closest("[data-drop]")?.getAttribute("data-drop");
    if (!zone) return; // thả ra ngoài mọi vùng: giữ nguyên chỗ cũ, không gọi API
    const { item } = drag;
    if (zone === "trash") {
      setDialogError("");
      if (item.kind === "table") setDialog({ type: "delete-table", table: item.table });
      if (item.kind === "area") setDialog({ type: "delete-area", area: item.area });
      return;
    }
    if (item.kind === "area") return;
    if (zone === "canvas" && area) {
      const seats = item.kind === "kit" ? item.seats : item.table.seats;
      const cell = cellOf(drag, x, y, seats);
      if (!cell) return;
      if (item.kind === "kit") {
        void addTable(seats, cell.x, cell.y);
      } else if (item.table.area_id !== area.id || item.table.pos_x !== cell.x || item.table.pos_y !== cell.y) {
        void applyUpdate(item.table, { area_id: area.id, pos_x: cell.x, pos_y: cell.y });
      }
      return;
    }
    if (zone.startsWith("area:") && item.kind === "table") {
      const target = zone.slice("area:".length);
      if (target === item.table.area_id) return;
      const { w, h } = sizeOf(item.table.seats);
      void applyUpdate(item.table, {
        area_id: target,
        pos_x: clamp(item.table.pos_x ?? 0, COLS - w),
        pos_y: clamp(item.table.pos_y ?? 0, ROWS - h),
      });
    }
  }

  function dragProps(item: DragItem, label: string, grab?: "center") {
    return {
      style: { touchAction: "none" } as CSSProperties,
      onPointerDown(event: ReactPointerEvent<HTMLElement>) {
        if (event.button !== 0 || dragRef.current) return;
        if (item.kind === "table" && isLocked(item.table)) return;
        const rect = event.currentTarget.getBoundingClientRect();
        const seats = item.kind === "kit" ? item.seats : item.kind === "table" ? item.table.seats : 0;
        const size = sizeOf(seats);
        event.currentTarget.setPointerCapture(event.pointerId);
        dragRef.current = {
          item,
          pointerId: event.pointerId,
          startX: event.clientX,
          startY: event.clientY,
          offX: grab === "center" ? (size.w * CELL) / 2 : event.clientX - rect.left,
          offY: grab === "center" ? (size.h * CELL) / 2 : event.clientY - rect.top,
          active: false,
        };
      },
      onPointerMove(event: ReactPointerEvent<HTMLElement>) {
        const drag = dragRef.current;
        if (!drag || drag.pointerId !== event.pointerId) return;
        if (!drag.active && Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) > DRAG_THRESHOLD) {
          drag.active = true;
          setDragKind(item.kind);
        }
        if (drag.active) {
          const seats = item.kind === "kit" ? item.seats : item.kind === "table" ? item.table.seats : 0;
          const size = item.kind === "area" ? null : sizeOf(seats);
          setGhost({
            x: event.clientX - drag.offX,
            y: event.clientY - drag.offY,
            width: size ? size.w * CELL : 0,
            height: size ? size.h * CELL : 0,
            label,
          });
        }
      },
      onPointerUp(event: ReactPointerEvent<HTMLElement>) {
        const drag = dragRef.current;
        if (!drag || drag.pointerId !== event.pointerId) return;
        if (drag.active) {
          suppressClick.current = true;
          window.setTimeout(() => { suppressClick.current = false; }, 0);
          handleDrop(drag, event.clientX, event.clientY);
        }
        endDrag();
      },
      onPointerCancel() {
        endDrag();
      },
    };
  }

  function endDrag() {
    dragRef.current = null;
    setDragKind(null);
    setGhost(null);
    settle();
  }

  function openTable(table: TableDashboardItem) {
    if (suppressClick.current) return;
    if (isLocked(table)) {
      setToast({ message: LOCKED_HINT, type: "info" });
      return;
    }
    setCodeText(table.code);
    setSeatsText(String(table.seats));
    setDialogError("");
    setDialog({ type: "table", table });
  }

  function openArea(target: Area | null) {
    setNameText(target?.name ?? "");
    setDialogError("");
    setDialog({ type: "area", area: target });
  }

  function onTableKeyDown(event: React.KeyboardEvent<HTMLButtonElement>, table: TableDashboardItem) {
    if (event.key === "Delete") {
      event.preventDefault();
      if (isLocked(table)) setToast({ message: LOCKED_HINT, type: "info" });
      else { setDialogError(""); setDialog({ type: "delete-table", table }); }
      return;
    }
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
    if (!step || table.pos_x == null || table.pos_y == null) return;
    event.preventDefault();
    if (isLocked(table)) {
      setToast({ message: LOCKED_HINT, type: "info" });
      return;
    }
    const { w, h } = sizeOf(table.seats);
    const x = clamp(table.pos_x + (step[0] ?? 0), COLS - w);
    const y = clamp(table.pos_y + (step[1] ?? 0), ROWS - h);
    if (x !== table.pos_x || y !== table.pos_y) void applyUpdate(table, { pos_x: x, pos_y: y });
  }

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setDialogError("");
    try {
      await action();
      setDialog(null);
    } catch (actionError) {
      setDialogError(getErrorMessage(actionError));
      deferredRefresh.current = true;
    } finally {
      setBusy(false);
      settle();
    }
  }

  async function submitTable(table: TableDashboardItem) {
    const code = codeText.trim();
    const patch: TableUpdate = {};
    if (code !== table.code) patch.code = code;
    if (Number(seatsText) !== table.seats) patch.seats = Number(seatsText) as 2 | 4 | 6 | 8;
    if (Object.keys(patch).length === 0) {
      setDialog(null);
      return;
    }
    setBusy(true);
    setDialogError("");
    const message = await applyUpdate(table, patch);
    setBusy(false);
    if (message) setDialogError(message);
    else setDialog(null);
  }

  const submitArea = (target: Area | null) => run(async () => {
    const name = nameText.trim();
    if (target) {
      if (name !== target.name) await updateArea(target.id, { name }, createIdempotencyKey());
    } else {
      const sortOrder = areas.reduce((max, candidate) => Math.max(max, candidate.sort_order), -1) + 1;
      const created = await createArea({ name, sort_order: sortOrder }, createIdempotencyKey());
      setAreaId(created.id);
    }
    await load();
  });

  const confirmDeleteTable = (table: TableDashboardItem) => run(async () => {
    await updateTable(table.id, { is_active: false }, createIdempotencyKey());
    setTables((current) => current.filter((candidate) => candidate.id !== table.id));
  });

  const confirmDeleteArea = (target: Area) => run(async () => {
    await updateArea(target.id, { is_active: false }, createIdempotencyKey());
    setAreaId("");
    await load();
  });

  const tableDialogTitle = "Sửa bàn";
  const canvasStyle = { width: COLS * CELL, height: ROWS * CELL, "--cell": `${CELL}px` } as CSSProperties;

  function tableButton(table: TableDashboardItem, positioned: boolean) {
    const { w, h } = sizeOf(table.seats);
    const locked = isLocked(table);
    const style: CSSProperties = positioned
      ? { left: (table.pos_x ?? 0) * CELL, top: (table.pos_y ?? 0) * CELL, width: w * CELL, height: h * CELL }
      : { width: w * CELL, height: h * CELL };
    const drag = dragProps({ kind: "table", table }, table.code);
    return (
      <button
        key={table.id}
        type="button"
        className={`nova-layout-table nova-layout-table--${locked ? "busy" : "free"}${positioned ? " nova-layout-table--placed" : ""}`}
        {...drag}
        style={{ ...drag.style, ...style }}
        aria-label={`Bàn ${table.code}, ${table.seats} chỗ`}
        aria-disabled={locked || undefined}
        title={locked ? LOCKED_HINT : "Kéo để di chuyển, bấm để sửa, phím mũi tên để dời, Delete để xóa"}
        onClick={() => openTable(table)}
        onKeyDown={(event) => onTableKeyDown(event, table)}
      >
        <TableFigure seats={table.seats} />
        <strong>{table.code}</strong>
        {locked ? <small>Đang dùng</small> : null}
      </button>
    );
  }

  return (
    <AppShell>
      <main className="nova-content">
        <div className="nova-page-toolbar">
          <div className="nova-page-heading">
            <p className="nova-eyebrow">Quản trị · Sơ đồ nhà hàng</p>
            <h1>Sơ đồ nhà hàng</h1>
            <p>Kéo bàn từ bộ mẫu vào mặt bằng. Thay đổi được lưu ngay. Bàn đang có khách không di chuyển được.</p>
          </div>
        </div>

        {state === "loading" ? <StateCard kind="loading" title="Đang tải sơ đồ nhà hàng" message="Vui lòng chờ trong giây lát." /> : null}
        {state === "error" ? <StateCard kind="error" title="Không thể tải sơ đồ nhà hàng" message={error} onRetry={() => void load()} /> : null}

        {state === "ready" ? (
          <>
            <div className="nova-layout-tabs" role="tablist" aria-label="Tầng và phòng">
              {areas.map((candidate) => {
                const drag = dragProps({ kind: "area", area: candidate }, candidate.name);
                const active = candidate.id === area?.id;
                return (
                  <button
                    key={candidate.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    className={`nova-layout-tab${active ? " nova-layout-tab--active" : ""}`}
                    data-drop={`area:${candidate.id}`}
                    {...drag}
                    title={active ? "Bấm để đổi tên, kéo vào thùng rác để ẩn" : undefined}
                    onClick={() => {
                      if (suppressClick.current) return;
                      if (active) openArea(candidate);
                      else setAreaId(candidate.id);
                    }}
                  >
                    {candidate.name}
                  </button>
                );
              })}
              <button type="button" className="nova-layout-tab nova-layout-tab--add" onClick={() => openArea(null)}>+ Tầng</button>
            </div>

            <div className="nova-layout-workspace">
              <div className="nova-layout-scroll">
                {area ? (
                  <div className="nova-layout-canvas" ref={canvasRef} data-drop="canvas" style={canvasStyle} aria-label={`Mặt bằng ${area.name}`}>
                    {placed.map((table) => tableButton(table, true))}
                  </div>
                ) : (
                  <p className="nova-readonly-note">Chưa có tầng nào. Bấm &quot;+ Tầng&quot; để tạo tầng hoặc phòng đầu tiên.</p>
                )}
              </div>

              <aside className="nova-layout-side">
                <section aria-label="Bộ bàn mẫu">
                  <h2>Bàn mẫu</h2>
                  <div className="nova-layout-kit">
                    {KIT_SEATS.map((seats) => {
                      const { w, h } = sizeOf(seats);
                      const drag = dragProps({ kind: "kit", seats }, `${seats}`, "center");
                      return (
                        <div key={seats} className="nova-layout-kit-item" {...drag} style={{ ...drag.style, width: w * CELL, height: h * CELL }}>
                          <TableFigure seats={seats} />
                          <strong>Bàn {seats} người</strong>
                        </div>
                      );
                    })}
                  </div>
                </section>
                <section aria-label="Bàn chưa xếp chỗ">
                  <h2>Chưa xếp chỗ</h2>
                  {unplaced.length === 0 ? <p className="nova-readonly-note">Mọi bàn đã có chỗ.</p> : null}
                  <div className="nova-layout-tray">{unplaced.map((table) => tableButton(table, false))}</div>
                </section>
              </aside>
            </div>
            {dragKind === "table" || dragKind === "area" ? (
              <div className="nova-layout-trash" data-drop="trash">Thả vào đây để xóa</div>
            ) : null}
          </>
        ) : null}
      </main>

      {ghost ? (
        <div
          className="nova-layout-ghost"
          style={{ left: ghost.x, top: ghost.y, ...(ghost.width ? { width: ghost.width, height: ghost.height } : {}) }}
          aria-hidden="true"
        >
          {ghost.label}
        </div>
      ) : null}

      {dialog?.type === "table" ? (
        <FormDialog
          title={tableDialogTitle}
          titleId="nova-layout-table-title"
          busy={busy}
          onCancel={() => setDialog(null)}
          onSubmit={() => void submitTable(dialog.table)}
          submitLabel="Lưu"
          submitDisabled={codeText.trim() === ""}
          error={dialogError}
        >
          <div className="nova-field">
            <label htmlFor="nova-layout-code">Mã bàn</label>
            <input id="nova-layout-code" value={codeText} maxLength={50} onChange={(event) => setCodeText(event.target.value)} />
          </div>
          <div className="nova-field">
            <label htmlFor="nova-layout-seats">Số chỗ ngồi</label>
            <select id="nova-layout-seats" value={seatsText} onChange={(event) => setSeatsText(event.target.value)}>
              {KIT_SEATS.map((seats) => <option key={seats} value={seats}>{seats} người</option>)}
            </select>
          </div>
        </FormDialog>
      ) : null}
      {dialog?.type === "area" ? (
        <FormDialog
          title={dialog.area ? "Đổi tên tầng" : "Thêm tầng"}
          titleId="nova-layout-area-title"
          busy={busy}
          onCancel={() => setDialog(null)}
          onSubmit={() => void submitArea(dialog.area)}
          submitLabel={dialog.area ? "Lưu" : "Thêm tầng"}
          submitDisabled={nameText.trim() === ""}
          error={dialogError}
        >
          <div className="nova-field">
            <label htmlFor="nova-layout-area-name">Tên tầng hoặc phòng</label>
            <input id="nova-layout-area-name" value={nameText} maxLength={100} onChange={(event) => setNameText(event.target.value)} />
          </div>
        </FormDialog>
      ) : null}
      {dialog?.type === "delete-table" ? (
        <ConfirmDialog title="Xóa bàn?" confirmLabel="Xóa bàn" variant="danger" busy={busy} onCancel={() => setDialog(null)} onConfirm={() => void confirmDeleteTable(dialog.table)}>
          <p>Bàn {dialog.table.code} sẽ bị ẩn khỏi sơ đồ. Lịch sử đơn của bàn vẫn được giữ.</p>
          {dialogError ? <div className="nova-alert" role="alert">{dialogError}</div> : null}
        </ConfirmDialog>
      ) : null}
      {dialog?.type === "delete-area" ? (
        <ConfirmDialog title="Ẩn tầng?" confirmLabel="Ẩn tầng" variant="danger" busy={busy} onCancel={() => setDialog(null)} onConfirm={() => void confirmDeleteArea(dialog.area)}>
          <p>Tầng {dialog.area.name} sẽ bị ẩn. Chỉ ẩn được tầng không còn bàn.</p>
          {dialogError ? <div className="nova-alert" role="alert">{dialogError}</div> : null}
        </ConfirmDialog>
      ) : null}

      {toast ? <Toast {...toast} onClose={() => setToast(null)} /> : null}
    </AppShell>
  );
}
