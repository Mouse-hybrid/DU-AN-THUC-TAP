import type { CSSProperties, PointerEvent as ReactPointerEvent, ReactNode } from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, getErrorMessage } from "../api/client";
import { createArea, listAreas, updateArea, type Area } from "../api/areas";
import { createTable, listTables, updateTable, type TableListResponse, type TableUpdate } from "../api/tables";
import type { TableDashboardItem } from "../api/types";
import { consumeFlash, type FlashMessage } from "../auth/storage";
import { AppShell } from "../components/AppShell";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { FormDialog } from "../components/FormDialog";
import { Icon } from "../components/Icon";
import { StateCard } from "../components/StateCard";
import {
  DECOR_KIT,
  DECOR_LABEL,
  FLOOR_CELL as CELL,
  FLOOR_COLS as COLS,
  FLOOR_ROWS as ROWS,
  floorSizeOf as sizeOf,
  tableOverlapping,
  type DecorItem,
  type DecorShape,
} from "../components/floor";
import { FloorDecor, FloorTable } from "../components/FloorTable";
import { Toast } from "../components/Toast";
import { useFitScale } from "../components/useFitScale";
import { createIdempotencyKey } from "../utils/idempotency";
import { useRealtime } from "../realtime/useRealtime";

const DRAG_THRESHOLD = 5;
const KIT_SEATS = [2, 4, 6, 8] as const;
const LAYOUT_EVENTS = new Set(["TABLE_LAYOUT_CHANGED", "TABLE_STATUS_CHANGED", "TABLE_SESSION_OPENED"]);
const LOCKED_HINT = "Bàn đang có khách nên bị khóa: không di chuyển, xoay, sửa hay xóa được.";

const clamp = (value: number, max: number) => Math.max(0, Math.min(max, value));
const isLocked = (table: TableDashboardItem) => table.status !== "AVAILABLE";
const tableSize = (table: TableDashboardItem) => sizeOf(table.seats, table.rotated);

type DragItem =
  | { kind: "table"; table: TableDashboardItem }
  | { kind: "kit"; seats: number }
  | { kind: "decor-kit"; shape: DecorShape }
  | { kind: "decor"; index: number; decor: DecorItem }
  | { kind: "area"; area: Area };

type Selection = { type: "table"; id: string } | { type: "decor"; index: number };

interface Size {
  w: number;
  h: number;
}

/** Số ô vật đang kéo chiếm trên lưới, đã tính lượt xoay (phím R) trong lúc kéo; tầng không có kích thước. */
function itemSize(item: DragItem, flip: boolean): Size | null {
  let size: Size | null = null;
  if (item.kind === "table") size = tableSize(item.table);
  if (item.kind === "kit") size = sizeOf(item.seats);
  if (item.kind === "decor-kit") size = { w: item.shape.w, h: item.shape.h };
  if (item.kind === "decor") size = { w: item.decor.w, h: item.decor.h };
  return size && flip ? { w: size.h, h: size.w } : size;
}

interface Snap extends Size {
  x: number;
  y: number;
  /** Lý do không thả được (đè lên bàn khác); null = thả được. */
  blocked: string | null;
  preview: { type: "table"; seats: number; code: string } | { type: "decor"; kind: DecorItem["kind"] };
}

/** Nút trên thanh công cụ nổi. */
function ToolButton({ icon, label, shortcut, onClick, danger = false }: {
  icon: string;
  label: string;
  shortcut: string;
  onClick: () => void;
  danger?: boolean;
}) {
  return (
    <button type="button" className={danger ? "nova-layout-tool nova-layout-tool--danger" : "nova-layout-tool"} onClick={onClick} title={`${label} (${shortcut})`}>
      <Icon name={icon} />
      <span>{label}</span>
    </button>
  );
}

interface DragState {
  item: DragItem;
  pointerId: number;
  startX: number;
  startY: number;
  lastX: number;
  lastY: number;
  /** Chỗ con trỏ nắm vật, tính theo tỉ lệ 0..1 của bề rộng/cao vật (đúng cả khi mặt bằng bị co). */
  fx: number;
  fy: number;
  active: boolean;
  /** Đã bấm R trong lúc kéo: đổi chiều vật đang kéo. */
  flip: boolean;
}

interface Ghost extends Size {
  x: number;
  y: number;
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
  const [snap, setSnap] = useState<Snap | null>(null);
  const [selected, setSelected] = useState<Selection | null>(null);
  const [fitRef, scale] = useFitScale(COLS * CELL);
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
  const decorList: DecorItem[] = area?.decor ?? [];
  const placed = tables.filter((table) => area && table.area_id === area.id && table.pos_x != null && table.pos_y != null);
  const unplaced = tables.filter((table) => table.pos_x == null || table.pos_y == null || !table.area_id);
  const selectedTable = selected?.type === "table" ? placed.find((table) => table.id === selected.id) : undefined;
  const selectedDecor = selected?.type === "decor" ? decorList[selected.index] : undefined;
  const seatCount = placed.reduce((sum, table) => sum + table.seats, 0);

  function settle() {
    if (pending.current === 0 && !dragRef.current?.active && deferredRefresh.current) refreshWhenIdle();
  }

  function clashOf(rect: Size & { x: number; y: number }, excludeId?: string) {
    return area ? tableOverlapping(tables, area.id, rect, excludeId) : undefined;
  }

  /** Ô trống đầu tiên vừa vật có kích thước `size`, quét từ gần (near) ra; null = mặt bằng đã kín. */
  function freeSpot(size: Size, near?: { x: number; y: number }, excludeId?: string) {
    const spots: { x: number; y: number }[] = [];
    for (let y = 0; y <= ROWS - size.h; y += 1) for (let x = 0; x <= COLS - size.w; x += 1) spots.push({ x, y });
    if (near) spots.sort((a, b) => Math.hypot(a.x - near.x, a.y - near.y) - Math.hypot(b.x - near.x, b.y - near.y));
    return spots.find((spot) => !clashOf({ ...spot, ...size }, excludeId)) ?? null;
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

  async function addTable(seats: number, x: number, y: number, rotated = false) {
    if (!area) return;
    pending.current += 1;
    try {
      const created = await createTable(
        { seats: seats as 2 | 4 | 6 | 8, area_id: area.id, pos_x: x, pos_y: y, rotated },
        createIdempotencyKey(),
      );
      setTables((current) => [...current, { ...created, ready_items: 0 }]);
      setSelected({ type: "table", id: created.id });
    } catch (createError) {
      setToast({ message: getErrorMessage(createError), type: "error" });
      deferredRefresh.current = true;
    } finally {
      pending.current -= 1;
      settle();
    }
  }

  async function saveDecor(next: DecorItem[]) {
    if (!area) return;
    const target = area;
    setAreas((current) => current.map((candidate) => (candidate.id === target.id ? { ...candidate, decor: next } : candidate)));
    pending.current += 1;
    try {
      await updateArea(target.id, { decor: next }, createIdempotencyKey());
    } catch (decorError) {
      setAreas((current) => current.map((candidate) => (candidate.id === target.id ? target : candidate)));
      setToast({ message: getErrorMessage(decorError), type: "error" });
    } finally {
      pending.current -= 1;
      settle();
    }
  }

  // ---- thao tác trên vật đang chọn (thanh công cụ nổi và phím tắt dùng chung) ----

  function guardLocked(table: TableDashboardItem) {
    if (!isLocked(table)) return false;
    setToast({ message: LOCKED_HINT, type: "info" });
    return true;
  }

  function moveTableTo(table: TableDashboardItem, x: number, y: number, rotated = table.rotated) {
    const size = sizeOf(table.seats, rotated);
    const target = { x: clamp(x, COLS - size.w), y: clamp(y, ROWS - size.h) };
    const clash = clashOf({ ...target, ...size }, table.id);
    if (clash) {
      setToast({ message: `Vị trí này đè lên bàn ${clash.code}`, type: "error" });
      return;
    }
    if (target.x === table.pos_x && target.y === table.pos_y && rotated === table.rotated) return;
    void applyUpdate(table, { pos_x: target.x, pos_y: target.y, ...(rotated !== table.rotated ? { rotated } : {}) });
  }

  function rotateTable(table: TableDashboardItem) {
    if (guardLocked(table)) return;
    moveTableTo(table, table.pos_x ?? 0, table.pos_y ?? 0, !table.rotated);
  }

  function duplicateTable(table: TableDashboardItem) {
    const spot = freeSpot(tableSize(table), { x: (table.pos_x ?? 0) + tableSize(table).w, y: table.pos_y ?? 0 });
    if (!spot) setToast({ message: "Mặt bằng đã kín, không còn chỗ cho bàn mới.", type: "info" });
    else void addTable(table.seats, spot.x, spot.y, table.rotated);
  }

  function askDeleteTable(table: TableDashboardItem) {
    if (guardLocked(table)) return;
    setDialogError("");
    setDialog({ type: "delete-table", table });
  }

  function rotateDecor(index: number) {
    const decor = decorList[index];
    if (!decor) return;
    const next = { ...decor, w: decor.h, h: decor.w };
    void saveDecor(decorList.map((item, at) => (at === index ? { ...next, x: clamp(next.x, COLS - next.w), y: clamp(next.y, ROWS - next.h) } : item)));
  }

  function removeDecor(index: number) {
    setSelected(null);
    void saveDecor(decorList.filter((_, at) => at !== index));
  }

  /** Bấm vào bàn mẫu: tự đặt vào ô trống đầu tiên, không cần kéo. */
  function quickAdd(seats: number) {
    const spot = freeSpot(sizeOf(seats));
    if (!spot) setToast({ message: "Mặt bằng đã kín, không còn chỗ cho bàn mới.", type: "info" });
    else void addTable(seats, spot.x, spot.y);
  }

  function quickAddDecor(shape: DecorShape) {
    const spot = freeSpot(shape) ?? { x: 0, y: 0 };
    setSelected({ type: "decor", index: decorList.length });
    void saveDecor([...decorList, { ...shape, ...spot }]);
  }

  /** Bàn chưa xếp chỗ: bấm là đặt vào ô trống đầu tiên của tầng đang xem. */
  function placeUnplaced(table: TableDashboardItem) {
    if (suppressClick.current || !area) return;
    const size = tableSize(table);
    const spot = freeSpot(size);
    if (!spot) {
      setToast({ message: "Mặt bằng đã kín, không còn chỗ.", type: "info" });
      return;
    }
    setSelected({ type: "table", id: table.id });
    void applyUpdate(table, { area_id: area.id, pos_x: spot.x, pos_y: spot.y });
  }

  // ---- kéo thả ----

  function cellOf(drag: DragState, x: number, y: number, size: Size) {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return null;
    // Xoay trong lúc kéo: giữ tâm vật dưới con trỏ.
    const unit = CELL * (rect.width / (COLS * CELL)); // cỡ một ô trên màn hình sau khi co
    const fx = drag.flip ? drag.fy : drag.fx;
    const fy = drag.flip ? drag.fx : drag.fy;
    return {
      x: clamp(Math.round((x - fx * size.w * unit - rect.left) / unit), COLS - size.w),
      y: clamp(Math.round((y - fy * size.h * unit - rect.top) / unit), ROWS - size.h),
    };
  }

  /** Ô sẽ hít vào khi thả tại (x, y) trên mặt bằng, kèm lý do không thả được nếu đè lên bàn khác. */
  function snapAt(drag: DragState, x: number, y: number): Snap | null {
    const rect = canvasRef.current?.getBoundingClientRect();
    const size = itemSize(drag.item, drag.flip);
    if (!rect || !size || !area || x < rect.left || x > rect.right || y < rect.top || y > rect.bottom) return null;
    const cell = cellOf(drag, x, y, size);
    if (!cell) return null;
    const isTable = drag.item.kind === "table" || drag.item.kind === "kit";
    const clash = isTable ? clashOf({ ...cell, ...size }, drag.item.kind === "table" ? drag.item.table.id : undefined) : undefined;
    const { item } = drag;
    const preview: Snap["preview"] = item.kind === "table"
      ? { type: "table", seats: item.table.seats, code: item.table.code }
      : item.kind === "kit"
        ? { type: "table", seats: item.seats, code: "Mới" }
        : { type: "decor", kind: item.kind === "decor" ? item.decor.kind : item.kind === "decor-kit" ? item.shape.kind : "WALL" };
    return { ...cell, ...size, blocked: clash ? `Đè lên bàn ${clash.code}` : null, preview };
  }

  function updateDragVisual(drag: DragState) {
    const nextSnap = snapAt(drag, drag.lastX, drag.lastY);
    setSnap(nextSnap);
    const size = itemSize(drag.item, drag.flip);
    const label = drag.item.kind === "table" ? drag.item.table.code
      : drag.item.kind === "kit" ? `Bàn ${drag.item.seats}`
        : drag.item.kind === "area" ? drag.item.area.name
          : DECOR_LABEL[drag.item.kind === "decor" ? drag.item.decor.kind : drag.item.shape.kind];
    // Trên mặt bằng thì khung hít đã là bản xem trước; chỉ hiện bóng kéo khi ra ngoài mặt bằng.
    const w = size ? size.w * CELL * scale : 0;
    const h = size ? size.h * CELL * scale : 0;
    setGhost(nextSnap ? null : {
      x: drag.lastX - (drag.flip ? drag.fy : drag.fx) * w,
      y: drag.lastY - (drag.flip ? drag.fx : drag.fy) * h,
      w,
      h,
      label,
    });
  }

  function handleDrop(drag: DragState, x: number, y: number) {
    const zone = document.elementFromPoint(x, y)?.closest("[data-drop]")?.getAttribute("data-drop");
    if (!zone) return; // thả ra ngoài mọi vùng: giữ nguyên chỗ cũ, không gọi API
    const { item } = drag;
    if (zone === "trash") {
      if (item.kind === "table") askDeleteTable(item.table);
      if (item.kind === "area") { setDialogError(""); setDialog({ type: "delete-area", area: item.area }); }
      if (item.kind === "decor") removeDecor(item.index);
      return;
    }
    if (item.kind === "area") return;
    if (zone === "canvas" && area) {
      const target = snapAt(drag, x, y);
      if (!target) return;
      if (target.blocked) {
        setToast({ message: `Không thả được: ${target.blocked.toLowerCase()}`, type: "error" });
        return;
      }
      const cell = { x: target.x, y: target.y };
      if (item.kind === "decor-kit") {
        setSelected({ type: "decor", index: decorList.length });
        void saveDecor([...decorList, { kind: item.shape.kind, w: target.w, h: target.h, ...cell }]);
      } else if (item.kind === "decor") {
        setSelected({ type: "decor", index: item.index });
        void saveDecor(decorList.map((decor, index) => (index === item.index ? { ...decor, w: target.w, h: target.h, ...cell } : decor)));
      } else if (item.kind === "kit") {
        void addTable(item.seats, cell.x, cell.y, drag.flip);
      } else {
        setSelected({ type: "table", id: item.table.id });
        const rotated = drag.flip ? !item.table.rotated : item.table.rotated;
        if (item.table.area_id !== area.id || item.table.pos_x !== cell.x || item.table.pos_y !== cell.y || rotated !== item.table.rotated) {
          void applyUpdate(item.table, { area_id: area.id, pos_x: cell.x, pos_y: cell.y, ...(rotated !== item.table.rotated ? { rotated } : {}) });
        }
      }
      return;
    }
    if (zone.startsWith("area:") && item.kind === "table") {
      const target = zone.slice("area:".length);
      if (target === item.table.area_id) return;
      const { w, h } = tableSize(item.table);
      void applyUpdate(item.table, {
        area_id: target,
        pos_x: clamp(item.table.pos_x ?? 0, COLS - w),
        pos_y: clamp(item.table.pos_y ?? 0, ROWS - h),
      });
    }
  }

  function dragProps(item: DragItem, grab?: "center") {
    return {
      style: { touchAction: "none" } as CSSProperties,
      onPointerDown(event: ReactPointerEvent<HTMLElement>) {
        if (event.button !== 0 || dragRef.current) return;
        if (item.kind === "table" && isLocked(item.table)) return;
        const rect = event.currentTarget.getBoundingClientRect();
        event.currentTarget.setPointerCapture(event.pointerId);
        dragRef.current = {
          item,
          pointerId: event.pointerId,
          startX: event.clientX,
          startY: event.clientY,
          lastX: event.clientX,
          lastY: event.clientY,
          fx: grab === "center" || !rect.width ? 0.5 : (event.clientX - rect.left) / rect.width,
          fy: grab === "center" || !rect.height ? 0.5 : (event.clientY - rect.top) / rect.height,
          active: false,
          flip: false,
        };
      },
      onPointerMove(event: ReactPointerEvent<HTMLElement>) {
        const drag = dragRef.current;
        if (!drag || drag.pointerId !== event.pointerId) return;
        drag.lastX = event.clientX;
        drag.lastY = event.clientY;
        if (!drag.active && Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) > DRAG_THRESHOLD) {
          drag.active = true;
          setDragKind(item.kind);
        }
        if (drag.active) updateDragVisual(drag);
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
    setSnap(null);
    settle();
  }

  function openTable(table: TableDashboardItem) {
    if (guardLocked(table)) return;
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
    setSelected(null);
  });

  const confirmDeleteArea = (target: Area) => run(async () => {
    await updateArea(target.id, { is_active: false }, createIdempotencyKey());
    setAreaId("");
    await load();
  });

  // Phím tắt khi đã chọn một vật (không chạy khi đang mở hộp thoại hoặc gõ vào ô nhập).
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      const drag = dragRef.current;
      if (drag?.active && event.key.toLowerCase() === "r") {
        event.preventDefault();
        drag.flip = !drag.flip;
        updateDragVisual(drag);
        return;
      }
      if (dialog || !selected) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "SELECT" || target.tagName === "TEXTAREA")) return;
      const step = event.shiftKey ? 2 : 1;
      const arrows: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
      const key = event.key.toLowerCase();
      if (event.key === "Escape") {
        setSelected(null);
        return;
      }
      if (selectedTable) {
        const delta = arrows[event.key];
        if (delta) {
          event.preventDefault();
          if (!guardLocked(selectedTable)) moveTableTo(selectedTable, (selectedTable.pos_x ?? 0) + delta[0], (selectedTable.pos_y ?? 0) + delta[1]);
        } else if (key === "r") {
          event.preventDefault();
          rotateTable(selectedTable);
        } else if (key === "d" && (event.ctrlKey || event.metaKey)) {
          event.preventDefault();
          duplicateTable(selectedTable);
        } else if (event.key === "Delete" || event.key === "Backspace") {
          event.preventDefault();
          askDeleteTable(selectedTable);
        } else if (event.key === "Enter") {
          event.preventDefault();
          openTable(selectedTable);
        }
      } else if (selected.type === "decor" && selectedDecor) {
        const delta = arrows[event.key];
        if (delta) {
          event.preventDefault();
          const x = clamp(selectedDecor.x + delta[0], COLS - selectedDecor.w);
          const y = clamp(selectedDecor.y + delta[1], ROWS - selectedDecor.h);
          void saveDecor(decorList.map((item, at) => (at === selected.index ? { ...item, x, y } : item)));
        } else if (key === "r") {
          event.preventDefault();
          rotateDecor(selected.index);
        } else if (event.key === "Delete" || event.key === "Backspace") {
          event.preventDefault();
          removeDecor(selected.index);
        }
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  const canvasStyle = { width: COLS * CELL, height: ROWS * CELL, "--cell": `${CELL}px`, transform: `scale(${scale})`, transformOrigin: "0 0" } as CSSProperties;

  function tableButton(table: TableDashboardItem, positioned: boolean) {
    const { w, h } = tableSize(table);
    const locked = isLocked(table);
    const isSelected = selected?.type === "table" && selected.id === table.id;
    const style: CSSProperties = positioned
      ? { left: (table.pos_x ?? 0) * CELL, top: (table.pos_y ?? 0) * CELL, width: w * CELL, height: h * CELL }
      : { width: w * CELL, height: h * CELL };
    const drag = dragProps({ kind: "table", table });
    return (
      <button
        key={table.id}
        type="button"
        className={`nova-layout-table nova-layout-table--${locked ? "busy" : "free"}${positioned ? " nova-layout-table--placed" : ""}${isSelected ? " nova-layout-table--selected" : ""}`}
        {...drag}
        style={{ ...drag.style, ...style }}
        aria-label={`Bàn ${table.code}, ${table.seats} chỗ${table.rotated ? ", xoay dọc" : ""}${locked ? ", đang có khách" : ""}`}
        aria-pressed={isSelected}
        title={locked ? LOCKED_HINT : positioned ? "Bấm để chọn, kéo để dời, bấm đúp để sửa" : "Bấm để xếp vào chỗ trống, hoặc kéo vào mặt bằng"}
        onClick={(event) => {
          event.stopPropagation();
          if (suppressClick.current) return;
          if (positioned) setSelected({ type: "table", id: table.id });
          else placeUnplaced(table);
        }}
        onDoubleClick={() => openTable(table)}
      >
        <FloorTable seats={table.seats} code={table.code} rotated={table.rotated} table={table} />
        {locked ? <span className="nova-layout-lock"><Icon name="lock" /></span> : null}
      </button>
    );
  }

  /** Thanh công cụ nổi ngay trên vật đang chọn. */
  function toolbarFor(rect: { x: number; y: number; w: number; h: number }, children: ReactNode) {
    // Sát mép trên thì hiện bên dưới vật; giữ thanh trong mặt bằng để không bị cắt ở mép trái/phải.
    const below = rect.y < 2;
    const center = Math.min(Math.max(rect.x * CELL + (rect.w * CELL) / 2, 180), COLS * CELL - 180);
    return (
      <div
        className={`nova-layout-toolbar${below ? " nova-layout-toolbar--below" : ""}`}
        style={{ left: center, top: (below ? rect.y + rect.h : rect.y) * CELL }}
        onClick={(event) => event.stopPropagation()}
        onPointerDown={(event) => event.stopPropagation()}
        role="toolbar"
        aria-label="Thao tác với vật đang chọn"
      >
        {children}
      </div>
    );
  }

  return (
    <AppShell>
      <main className="nova-content">
        <div className="nova-page-toolbar">
          <div className="nova-page-heading">
            <p className="nova-eyebrow">Quản trị · Sơ đồ nhà hàng</p>
            <h1>Sơ đồ nhà hàng</h1>
            <p>Bấm bàn mẫu để thêm, kéo để dời, bấm vào bàn để xoay, nhân bản hay xóa. Mọi thay đổi được lưu ngay.</p>
          </div>
        </div>

        {state === "loading" ? <StateCard kind="loading" title="Đang tải sơ đồ nhà hàng" message="Vui lòng chờ trong giây lát." /> : null}
        {state === "error" ? <StateCard kind="error" title="Không thể tải sơ đồ nhà hàng" message={error} onRetry={() => void load()} /> : null}

        {state === "ready" ? (
          <>
            <div className="nova-layout-tabs" role="tablist" aria-label="Tầng và phòng">
              {areas.map((candidate) => {
                const drag = dragProps({ kind: "area", area: candidate });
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
                    title={active ? "Bấm để đổi tên, kéo vào thùng rác để ẩn" : "Bấm để mở; thả bàn vào đây để chuyển bàn sang tầng này"}
                    onClick={() => {
                      if (suppressClick.current) return;
                      setSelected(null);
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
              <div>
                {area ? (
                  <p className="nova-layout-summary">
                    <strong>{area.name}</strong>
                    <span>{placed.length} bàn · {seatCount} chỗ ngồi</span>
                    {unplaced.length > 0 ? <span>{unplaced.length} bàn chưa xếp chỗ</span> : null}
                  </p>
                ) : null}
                <div className="nova-layout-scroll" ref={fitRef}>
                  {area ? (
                    <div style={{ width: COLS * CELL * scale, height: ROWS * CELL * scale }}>
                    <div
                      className="nova-layout-canvas nova-floor-room"
                      ref={canvasRef}
                      data-drop="canvas"
                      style={canvasStyle}
                      aria-label={`Mặt bằng ${area.name}`}
                      onClick={() => setSelected(null)}
                    >
                      {decorList.map((decor, index) => {
                        const drag = dragProps({ kind: "decor", index, decor });
                        const isSelected = selected?.type === "decor" && selected.index === index;
                        return (
                          <div
                            key={`${decor.kind}-${decor.x}-${decor.y}-${index}`}
                            className={`nova-layout-decor${isSelected ? " nova-layout-decor--selected" : ""}`}
                            {...drag}
                            style={{ ...drag.style, left: decor.x * CELL, top: decor.y * CELL, width: decor.w * CELL, height: decor.h * CELL }}
                            title={`${DECOR_LABEL[decor.kind]}: bấm để chọn, kéo để dời`}
                            onClick={(event) => {
                              event.stopPropagation();
                              if (!suppressClick.current) setSelected({ type: "decor", index });
                            }}
                          >
                            <FloorDecor shape={decor} />
                          </div>
                        );
                      })}
                      {placed.map((table) => tableButton(table, true))}
                      {snap ? (
                        <div
                          className={`nova-layout-snap${snap.blocked ? " nova-layout-snap--blocked" : ""}`}
                          style={{ left: snap.x * CELL, top: snap.y * CELL, width: snap.w * CELL, height: snap.h * CELL }}
                          aria-hidden="true"
                        >
                          {snap.preview.type === "table" ? (
                            <FloorTable seats={snap.preview.seats} code={snap.preview.code} rotated={snap.h > snap.w} />
                          ) : (
                            <FloorDecor shape={{ kind: snap.preview.kind, w: snap.w, h: snap.h }} />
                          )}
                          {snap.blocked ? <span className="nova-layout-snap-note">{snap.blocked}</span> : null}
                        </div>
                      ) : null}
                      {selectedTable && !dragKind ? toolbarFor(
                        { x: selectedTable.pos_x ?? 0, y: selectedTable.pos_y ?? 0, ...tableSize(selectedTable) },
                        isLocked(selectedTable) ? (
                          <span className="nova-layout-tool-note"><Icon name="lock" /> Bàn {selectedTable.code} đang có khách</span>
                        ) : (
                          <>
                            <ToolButton icon="refresh-cw" label={selectedTable.rotated ? "Xoay ngang" : "Xoay dọc"} shortcut="R" onClick={() => rotateTable(selectedTable)} />
                            <ToolButton icon="plus" label="Nhân bản" shortcut="Ctrl+D" onClick={() => duplicateTable(selectedTable)} />
                            <ToolButton icon="pencil" label="Sửa" shortcut="Enter" onClick={() => openTable(selectedTable)} />
                            <ToolButton icon="x" label="Xóa" shortcut="Delete" onClick={() => askDeleteTable(selectedTable)} danger />
                          </>
                        ),
                      ) : null}
                      {selected?.type === "decor" && selectedDecor && !dragKind ? toolbarFor(
                        { x: selectedDecor.x, y: selectedDecor.y, w: selectedDecor.w, h: selectedDecor.h },
                        <>
                          <ToolButton icon="refresh-cw" label="Xoay" shortcut="R" onClick={() => rotateDecor(selected.index)} />
                          <ToolButton icon="x" label="Xóa" shortcut="Delete" onClick={() => removeDecor(selected.index)} danger />
                        </>,
                      ) : null}
                    </div>
                    </div>
                  ) : (
                    <p className="nova-readonly-note">Chưa có tầng nào. Bấm &quot;+ Tầng&quot; để tạo tầng hoặc phòng đầu tiên.</p>
                  )}
                </div>
                <p className="nova-layout-shortcuts" aria-label="Phím tắt">
                  <kbd>R</kbd> xoay (cả khi đang kéo) · <kbd>←↑→↓</kbd> dời 1 ô, giữ <kbd>Shift</kbd> dời 2 ô · <kbd>Ctrl</kbd>+<kbd>D</kbd> nhân bản · <kbd>Enter</kbd> sửa · <kbd>Delete</kbd> xóa · <kbd>Esc</kbd> bỏ chọn
                </p>
              </div>

              <aside className="nova-layout-side">
                <section aria-label="Bộ bàn mẫu">
                  <h2>Bàn mẫu <small>bấm để thêm hoặc kéo vào</small></h2>
                  <div className="nova-layout-kit">
                    {KIT_SEATS.map((seats) => {
                      const { w, h } = sizeOf(seats);
                      const drag = dragProps({ kind: "kit", seats }, "center");
                      return (
                        <button
                          key={seats}
                          type="button"
                          className="nova-layout-kit-item"
                          {...drag}
                          style={{ ...drag.style, width: w * CELL * 0.75, height: h * CELL * 0.75 }}
                          aria-label={`Thêm bàn ${seats} người`}
                          title={`Bàn ${seats} người: bấm để thêm vào chỗ trống, hoặc kéo vào vị trí muốn đặt`}
                          onClick={() => { if (!suppressClick.current) quickAdd(seats); }}
                        >
                          <FloorTable seats={seats} code={`Bàn ${seats}`} />
                        </button>
                      );
                    })}
                  </div>
                </section>
                <section aria-label="Trang trí mặt bằng">
                  <h2>Trang trí</h2>
                  <div className="nova-layout-kit nova-layout-kit--decor">
                    {DECOR_KIT.map((entry) => {
                      const drag = dragProps({ kind: "decor-kit", shape: entry.shape }, "center");
                      return (
                        <button
                          key={entry.key}
                          type="button"
                          className="nova-layout-decor-kit"
                          {...drag}
                          aria-label={`Thêm ${entry.label.toLowerCase()}`}
                          title={`${entry.label}: bấm để thêm, hoặc kéo vào mặt bằng`}
                          onClick={() => { if (!suppressClick.current) quickAddDecor(entry.shape); }}
                        >
                          <span className="nova-layout-decor-swatch" style={{ width: Math.min(entry.shape.w, 3) * 18, height: Math.min(entry.shape.h, 3) * 18 }}>
                            <FloorDecor shape={entry.shape} />
                          </span>
                          <small>{entry.label}</small>
                        </button>
                      );
                    })}
                  </div>
                </section>
                <section aria-label="Bàn chưa xếp chỗ">
                  <h2>Chưa xếp chỗ <small>bấm để xếp tự động</small></h2>
                  {unplaced.length === 0 ? <p className="nova-readonly-note">Mọi bàn đã có chỗ.</p> : null}
                  <div className="nova-layout-tray">{unplaced.map((table) => tableButton(table, false))}</div>
                </section>
              </aside>
            </div>
            {dragKind === "table" || dragKind === "area" || dragKind === "decor" ? (
              <div className="nova-layout-trash" data-drop="trash"><Icon name="x" /> Thả vào đây để xóa</div>
            ) : null}
          </>
        ) : null}
      </main>

      {ghost ? (
        <div
          className="nova-layout-ghost"
          style={{ left: ghost.x, top: ghost.y, ...(ghost.w ? { width: ghost.w, height: ghost.h } : {}) }}
          aria-hidden="true"
        >
          {ghost.label}
        </div>
      ) : null}

      {dialog?.type === "table" ? (
        <FormDialog
          title={`Sửa bàn ${dialog.table.code}`}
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
            <span className="nova-field-label">Số chỗ ngồi</span>
            <div className="nova-seat-picker" role="radiogroup" aria-label="Số chỗ ngồi">
              {KIT_SEATS.map((seats) => (
                <button
                  key={seats}
                  type="button"
                  role="radio"
                  aria-checked={seatsText === String(seats)}
                  className={seatsText === String(seats) ? "nova-seat-picker--active" : ""}
                  onClick={() => setSeatsText(String(seats))}
                >
                  {seats} người
                </button>
              ))}
            </div>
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
