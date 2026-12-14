import type { CSSProperties, PointerEvent as ReactPointerEvent, ReactNode } from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, getErrorMessage } from "../api/client";
import { createArea, listAreas, updateArea, type Area } from "../api/areas";
import { createTable, listTables, renumberTables, updateTable, type TableListResponse, type TableUpdate } from "../api/tables";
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
  FLOOR_COLS,
  FLOOR_LIMITS,
  FLOOR_ROWS,
  SHAPE_LABEL,
  SHAPE_SEATS,
  TABLE_KIT,
  asShape,
  contentExtent,
  floorSizeOf as sizeOf,
  mergePlan,
  turnDecor,
  tableOverlapping,
  tablesInZone,
  type DecorItem,
  type MergePlan,
  type DecorShape,
  type TableShape,
} from "../components/floor";
import { FloorDecor, FloorTable, FloorZone } from "../components/FloorTable";
import { Toast } from "../components/Toast";
import { useFitScale } from "../components/useFitScale";
import { createIdempotencyKey } from "../utils/idempotency";
import { useRealtime } from "../realtime/useRealtime";

type Seats = Parameters<typeof createTable>[0]["seats"];

const DRAG_THRESHOLD = 5;
const HISTORY_LIMIT = 50;
const LAYOUT_EVENTS = new Set(["TABLE_LAYOUT_CHANGED", "TABLE_STATUS_CHANGED", "TABLE_SESSION_OPENED"]);
const LOCKED_HINT = "Bàn đang có khách nên bị khóa: không di chuyển, xoay, sửa hay xóa được.";

const clamp = (value: number, max: number) => Math.max(0, Math.min(max, value));
const between = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
const isLocked = (table: TableDashboardItem) => table.status !== "AVAILABLE";
const tableSize = (table: TableDashboardItem) => sizeOf(table.seats, table.rotated, table.shape);
/** Bàn tròn và ghế quầy vuông vức, xoay không đổi gì. */
const canRotate = (shape: string) => shape === "RECT" || shape === "BOOTH";

function kitCode(shape: TableShape, seats: number) {
  if (shape === "ROUND") return `Tròn ${seats}`;
  if (shape === "BOOTH") return `Sofa ${seats}`;
  if (shape === "STOOL") return "Ghế quầy";
  return `Bàn ${seats}`;
}

type DragItem =
  | { kind: "table"; table: TableDashboardItem }
  | { kind: "kit"; seats: number; shape: TableShape }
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
  if (item.kind === "kit") size = sizeOf(item.seats, false, item.shape);
  if (item.kind === "decor-kit") size = { w: item.shape.w, h: item.shape.h };
  if (item.kind === "decor") size = { w: item.decor.w, h: item.decor.h };
  return size && flip ? { w: size.h, h: size.w } : size;
}

interface Snap extends Size {
  x: number;
  y: number;
  /** Lý do không thả được (đè lên bàn khác); null = thả được. */
  blocked: string | null;
  /** Thả vào đây thì ghép với bàn bên cạnh (bàn chữ nhật, 07/12). */
  merge?: MergePlan<TableDashboardItem>;
  preview:{ type: "table"; seats: number; code: string; shape: string } | { type: "decor"; kind: DecorItem["kind"] };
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

/** Kéo trên mặt bằng để vẽ vách/khu, kéo tay nắm để giãn vật, hoặc kéo góc phòng để đổi cỡ mặt bằng. */
interface Gesture {
  mode: "draw" | "resize" | "room";
  pointerId: number;
  start: { x: number; y: number };
  index?: number | undefined;
}

type Tool = "wall" | "zone" | null;

interface Ghost extends Size {
  x: number;
  y: number;
  label: string;
}

/** Một bước hoàn tác: dữ liệu để đưa mọi thứ về như trước thao tác (chạy bằng hàm của lần vẽ hiện tại). */
type UndoEntry =
  | { kind: "table"; label: string; id: string; patch: TableUpdate }
  | { kind: "created"; label: string; id: string }
  | { kind: "deleted"; label: string; table: TableDashboardItem }
  | { kind: "decor"; label: string; areaId: string; decor: DecorItem[] }
  | { kind: "size"; label: string; areaId: string; cols: number; rows: number }
  | { kind: "batch"; label: string; entries: UndoEntry[] };

type Dialog =
  | { type: "table"; table: TableDashboardItem }
  | { type: "area"; area: Area | null }
  | { type: "zone"; index: number | null; shape: DecorItem }
  | { type: "delete-table"; table: TableDashboardItem }
  | { type: "delete-area"; area: Area }
  | { type: "clear-walls" }
  | { type: "renumber" }
  /** Bàn tròn: chọn số ghế khi đặt; x/y null = tự tìm ô trống. */
  | { type: "round-seats"; x: number | null; y: number | null };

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
  const [shapeText, setShapeText] = useState<TableShape>("RECT");
  const [roundSeats, setRoundSeats] = useState(4);
  const [nameText, setNameText] = useState("");
  const [dragKind, setDragKind] = useState<DragItem["kind"] | null>(null);
  const [ghost, setGhost] = useState<Ghost | null>(null);
  const [snap, setSnap] = useState<Snap | null>(null);
  const [roomPreview, setRoomPreview] = useState<{ cols: number; rows: number } | null>(null);
  const [selected, setSelected] = useState<Selection | null>(null);
  const [tool, setTool] = useState<Tool>(null);
  const [history, setHistory] = useState<UndoEntry[]>([]);
  const gestureRef = useRef<Gesture | null>(null);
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
  const cols = area?.cols ?? FLOOR_COLS;
  const rows = area?.rows ?? FLOOR_ROWS;
  const [fitRef, scale] = useFitScale(cols * CELL);
  const decorList: DecorItem[] = area?.decor ?? [];
  const placed = tables.filter((table) => area && table.area_id === area.id && table.pos_x != null && table.pos_y != null);
  const unplaced = tables.filter((table) => table.pos_x == null || table.pos_y == null || !table.area_id);
  const selectedTable = selected?.type === "table" ? placed.find((table) => table.id === selected.id) : undefined;
  const selectedDecor = selected?.type === "decor" ? decorList[selected.index] : undefined;
  const seatCount = placed.reduce((sum, table) => sum + table.seats, 0);
  const wallCount = decorList.filter((decor) => decor.kind === "WALL").length;
  // Bàn đè nhau từ trước khi có luật chặn: chỉ ra để quản lý sửa.
  const overlapIds = new Set(
    placed.filter((table) => area && tableOverlapping(tables, area.id, { x: table.pos_x ?? 0, y: table.pos_y ?? 0, ...tableSize(table) }, table.id)).map((table) => table.id),
  );
  const lastUndo = history[history.length - 1];

  // Mất phản hồi khi lưu: có thể máy chủ đã lưu rồi. Không tự gửi lại; đọc lại sơ đồ rồi để người dùng quyết định (QA-LAY-016).
  function saveErrorMessage(error: unknown): string {
    if (error instanceof ApiError && error.status === 0) return "Mất kết nối khi lưu. Đã tải lại sơ đồ từ máy chủ, xem lại rồi thử lại nếu cần.";
    return getErrorMessage(error);
  }

  function settle() {
    if (pending.current === 0 && !dragRef.current?.active && deferredRefresh.current) refreshWhenIdle();
  }

  async function renumber() {
    setBusy(true);
    try {
      const { renumbered } = await renumberTables(createIdempotencyKey());
      setDialog(null);
      // Hoàn tác cũ ghi theo mã bàn cũ (vd thêm lại "B5" khi hoàn tác xóa), nên bỏ đi.
      setHistory([]);
      await load();
      setToast({ message: renumbered ? `Đã đánh số lại ${renumbered} bàn.` : "Số bàn đã liên tục, không cần đổi.", type: "success" });
    } catch (renumberError) {
      const detail = renumberError instanceof ApiError && renumberError.status === 409 ? renumberError.serverDetail : undefined;
      setToast({ message: detail ?? getErrorMessage(renumberError), type: "error" });
    } finally {
      setBusy(false);
    }
  }

  function remember(entry: UndoEntry | null) {
    if (entry) setHistory((current) => [...current.slice(1 - HISTORY_LIMIT), entry]);
  }

  function clashOf(rect: Size & { x: number; y: number }, excludeId?: string) {
    return area ? tableOverlapping(tables, area.id, rect, excludeId) : undefined;
  }

  /** Ô trống đầu tiên vừa vật có kích thước `size`, quét từ gần (near) ra; null = mặt bằng đã kín. */
  function freeSpot(size: Size, near?: { x: number; y: number }, excludeId?: string, list: TableDashboardItem[] = tables) {
    const spots: { x: number; y: number }[] = [];
    for (let y = 0; y <= rows - size.h; y += 1) for (let x = 0; x <= cols - size.w; x += 1) spots.push({ x, y });
    if (near) spots.sort((a, b) => Math.hypot(a.x - near.x, a.y - near.y) - Math.hypot(b.x - near.x, b.y - near.y));
    return spots.find((spot) => !(area && tableOverlapping(list, area.id, { ...spot, ...size }, excludeId))) ?? null;
  }

  /** Bước hoàn tác cho một lần sửa bàn: giá trị cũ của đúng các trường bị đổi (vị trí trống thì gỡ khỏi tầng). */
  function undoPatchFor(table: TableDashboardItem, patch: TableUpdate, label: string): UndoEntry | null {
    const before: Record<string, unknown> = {};
    for (const key of Object.keys(patch) as (keyof TableUpdate)[]) {
      const value = table[key as keyof TableDashboardItem];
      if (value != null || key === "area_id") before[key] = value ?? null;
    }
    if (table.pos_x == null && "pos_x" in patch) before.area_id = null;
    return Object.keys(before).length ? { kind: "table", label, id: table.id, patch: before as TableUpdate } : null;
  }

  /** Dời các bàn đang đè nhau sang ô trống gần nhất; bàn đang có khách giữ nguyên, dời bàn kia. */
  function fixOverlaps() {
    if (!area) return;
    let working = tables;
    const moves: { table: TableDashboardItem; x: number; y: number }[] = [];
    const order = [...placed].sort((a, b) => Number(isLocked(b)) - Number(isLocked(a)));
    for (const table of order) {
      const size = tableSize(table);
      const here = { x: table.pos_x ?? 0, y: table.pos_y ?? 0 };
      if (isLocked(table) || !tableOverlapping(working, area.id, { ...here, ...size }, table.id)) continue;
      const spot = freeSpot(size, here, table.id, working);
      if (!spot) continue;
      moves.push({ table, ...spot });
      working = working.map((candidate) => (candidate.id === table.id ? { ...candidate, pos_x: spot.x, pos_y: spot.y } : candidate));
    }
    if (moves.length === 0) {
      setToast({ message: "Không dời được: các bàn đè nhau đều đang có khách hoặc mặt bằng đã kín.", type: "info" });
      return;
    }
    const entries = moves.map((move) => undoPatchFor(move.table, { pos_x: move.x, pos_y: move.y }, "")).filter((entry): entry is UndoEntry => entry !== null);
    remember({ kind: "batch", label: "Tự xếp lại bàn đè nhau", entries });
    for (const move of moves) void applyUpdate(move.table, { pos_x: move.x, pos_y: move.y }, false);
    setToast({ message: `Đã dời ${moves.map((move) => move.table.code).join(", ")} sang chỗ trống.`, type: "success" });
  }

  /** Lưu ngay một thay đổi của bàn; giao diện đổi trước, lỗi thì trả bàn về chỗ cũ. Trả về lỗi (nếu có). */
  async function applyUpdate(table: TableDashboardItem, patch: TableUpdate, label: string | false = "Dời bàn"): Promise<string | null> {
    const previous = tables.find((candidate) => candidate.id === table.id) ?? table;
    const undoEntry = label === false ? null : undoPatchFor(previous, patch, `${label} ${table.code}`);
    setTables((current) => current.map((candidate) => (candidate.id === table.id ? { ...candidate, ...patch } as TableDashboardItem : candidate)));
    pending.current += 1;
    try {
      await updateTable(table.id, patch, createIdempotencyKey());
      remember(undoEntry);
      return null;
    } catch (updateError) {
      setTables((current) => current.map((candidate) => (candidate.id === table.id ? previous : candidate)));
      const message = saveErrorMessage(updateError);
      setToast({ message, type: "error" });
      if (updateError instanceof ApiError && (updateError.status === 409 || updateError.status === 404 || updateError.status === 0)) deferredRefresh.current = true;
      return message;
    } finally {
      pending.current -= 1;
      settle();
    }
  }

  async function addTable(seats: number, shape: TableShape, x: number, y: number, rotated = false, code?: string, record = true) {
    if (!area) return;
    pending.current += 1;
    try {
      const created = await createTable(
        { seats: seats as Seats, shape, area_id: area.id, pos_x: x, pos_y: y, rotated: canRotate(shape) && rotated, ...(code ? { code } : {}) },
        createIdempotencyKey(),
      );
      setTables((current) => [...current, { ...created, ready_items: 0, ordered_items: 0 }]);
      setSelected({ type: "table", id: created.id });
      if (record) remember({ kind: "created", label: `Thêm bàn ${created.code}`, id: created.id });
    } catch (createError) {
      setToast({ message: getErrorMessage(createError), type: "error" });
      deferredRefresh.current = true;
    } finally {
      pending.current -= 1;
      settle();
    }
  }

  /** Lưu vật trang trí và khu của một tầng (mặc định tầng đang xem). */
  async function saveDecor(next: DecorItem[], label: string | false = "Sửa trang trí", targetId = area?.id) {
    const target = areas.find((candidate) => candidate.id === targetId);
    if (!target) return;
    setAreas((current) => current.map((candidate) => (candidate.id === target.id ? { ...candidate, decor: next } : candidate)));
    pending.current += 1;
    try {
      await updateArea(target.id, { decor: next }, createIdempotencyKey());
      if (label !== false) remember({ kind: "decor", label, areaId: target.id, decor: target.decor ?? [] });
    } catch (decorError) {
      setAreas((current) => current.map((candidate) => (candidate.id === target.id ? target : candidate)));
      setToast({ message: saveErrorMessage(decorError), type: "error" });
    } finally {
      pending.current -= 1;
      settle();
    }
  }

  /** Đổi cỡ mặt bằng của một tầng (số ô ngang x dọc). */
  async function resizeRoom(nextCols: number, nextRows: number, record = true, targetId = area?.id) {
    const target = areas.find((candidate) => candidate.id === targetId);
    if (!target || (target.cols === nextCols && target.rows === nextRows)) return;
    setAreas((current) => current.map((candidate) => (candidate.id === target.id ? { ...candidate, cols: nextCols, rows: nextRows } : candidate)));
    pending.current += 1;
    try {
      await updateArea(target.id, { cols: nextCols, rows: nextRows }, createIdempotencyKey());
      if (record) remember({ kind: "size", label: "Đổi cỡ mặt bằng", areaId: target.id, cols: target.cols, rows: target.rows });
    } catch (sizeError) {
      setAreas((current) => current.map((candidate) => (candidate.id === target.id ? target : candidate)));
      setToast({ message: saveErrorMessage(sizeError), type: "error" });
    } finally {
      pending.current -= 1;
      settle();
    }
  }

  async function runUndo(entry: UndoEntry): Promise<void> {
    if (entry.kind === "batch") {
      for (const child of [...entry.entries].reverse()) await runUndo(child);
      return;
    }
    if (entry.kind === "table") {
      const current = tables.find((candidate) => candidate.id === entry.id);
      if (!current) throw new Error("Bàn không còn trên sơ đồ.");
      if (isLocked(current)) throw new Error(`Bàn ${current.code} đang có khách nên không hoàn tác được.`);
      const message = await applyUpdate(current, entry.patch, false);
      if (message) throw new Error(message);
      return;
    }
    if (entry.kind === "created") {
      const current = tables.find((candidate) => candidate.id === entry.id);
      if (current && isLocked(current)) throw new Error(`Bàn ${current.code} đang có khách nên không xóa được.`);
      await updateTable(entry.id, { is_active: false }, createIdempotencyKey());
      setTables((list) => list.filter((candidate) => candidate.id !== entry.id));
      setSelected(null);
      return;
    }
    if (entry.kind === "deleted") {
      const old = entry.table;
      const size = tableSize(old);
      const spot = old.area_id === area?.id && old.pos_x != null && old.pos_y != null && !clashOf({ x: old.pos_x, y: old.pos_y, ...size })
        ? { x: old.pos_x, y: old.pos_y }
        : freeSpot(size);
      if (!spot) throw new Error("Mặt bằng đã kín, không đặt lại được bàn.");
      await addTable(old.seats, asShape(old.shape), spot.x, spot.y, old.rotated, old.code, false);
      return;
    }
    if (entry.kind === "decor") {
      await saveDecor(entry.decor, false, entry.areaId);
      return;
    }
    await resizeRoom(entry.cols, entry.rows, false, entry.areaId);
  }

  async function undo() {
    const entry = history[history.length - 1];
    if (!entry || pending.current > 0) return;
    setHistory((current) => current.slice(0, -1));
    try {
      await runUndo(entry);
      setToast({ message: `Đã hoàn tác: ${entry.label}`, type: "success" });
    } catch (undoError) {
      setToast({ message: getErrorMessage(undoError), type: "error" });
      deferredRefresh.current = true;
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
    const size = sizeOf(table.seats, rotated, table.shape);
    const target = { x: clamp(x, cols - size.w), y: clamp(y, rows - size.h) };
    const clash = clashOf({ ...target, ...size }, table.id);
    if (clash) {
      setToast({ message: `Vị trí này đè lên bàn ${clash.code}`, type: "error" });
      return;
    }
    if (target.x === table.pos_x && target.y === table.pos_y && rotated === table.rotated) return;
    const turned = rotated !== table.rotated;
    void applyUpdate(table, { pos_x: target.x, pos_y: target.y, ...(turned ? { rotated } : {}) }, turned ? "Xoay bàn" : "Dời bàn");
  }

  function rotateTable(table: TableDashboardItem) {
    if (guardLocked(table) || !canRotate(table.shape)) return;
    moveTableTo(table, table.pos_x ?? 0, table.pos_y ?? 0, !table.rotated);
  }

  function duplicateTable(table: TableDashboardItem) {
    const spot = freeSpot(tableSize(table), { x: (table.pos_x ?? 0) + tableSize(table).w, y: table.pos_y ?? 0 });
    if (!spot) setToast({ message: "Mặt bằng đã kín, không còn chỗ cho bàn mới.", type: "info" });
    else void addTable(table.seats, asShape(table.shape), spot.x, spot.y, table.rotated);
  }

  function askDeleteTable(table: TableDashboardItem) {
    if (guardLocked(table)) return;
    setDialogError("");
    setDialog({ type: "delete-table", table });
  }

  function rotateDecor(index: number) {
    const decor = decorList[index];
    if (!decor || decor.kind === "ZONE") return;
    const next = turnDecor(decor);
    void saveDecor(decorList.map((item, at) => (at === index ? { ...next, x: clamp(next.x, cols - next.w), y: clamp(next.y, rows - next.h) } : item)), `Xoay ${DECOR_LABEL[decor.kind].toLowerCase()}`);
  }

  function removeDecor(index: number) {
    const decor = decorList[index];
    setSelected(null);
    void saveDecor(decorList.filter((_, at) => at !== index), `Xóa ${decor ? DECOR_LABEL[decor.kind].toLowerCase() : "vật trang trí"}`);
  }

  /** Ghép bàn: bàn kéo vào (nếu là bàn có sẵn) bị gỡ, bàn đích tăng số chỗ và đổi chiều theo hướng ghép. */
  async function mergeTables(plan: MergePlan<TableDashboardItem>, dragged: TableDashboardItem | null) {
    const target = plan.target;
    const patch: TableUpdate = { seats: plan.seats as Seats, rotated: plan.rotated, pos_x: plan.x, pos_y: plan.y };
    const entries: UndoEntry[] = [];
    pending.current += 1;
    try {
      // Gỡ bàn kéo vào trước: máy chủ chặn bàn đè nhau, bàn ghép xong sẽ nằm lên chỗ của nó.
      if (dragged) {
        await updateTable(dragged.id, { is_active: false }, createIdempotencyKey());
        setTables((current) => current.filter((candidate) => candidate.id !== dragged.id));
        entries.push({ kind: "deleted", label: "", table: dragged });
      }
      const undoEntry = undoPatchFor(target, patch, "");
      const message = await applyUpdate(target, patch, false);
      if (message) return;
      if (undoEntry) entries.push(undoEntry);
      remember({ kind: "batch", label: `Ghép bàn ${target.code}`, entries });
      setSelected({ type: "table", id: target.id });
      setToast({ message: `Đã ghép thành bàn ${target.code} ${plan.seats} người.`, type: "success" });
    } catch (mergeError) {
      setToast({ message: saveErrorMessage(mergeError), type: "error" });
      deferredRefresh.current = true;
    } finally {
      pending.current -= 1;
      settle();
    }
  }

  /** Bàn tròn: hỏi số ghế rồi đặt; bàn to ra theo số ghế, chỗ đã chọn bị đè thì tìm ô trống gần nhất. */
  function placeRound(seats: number, x: number | null, y: number | null) {
    const size = sizeOf(seats, false, "ROUND");
    const wanted = x == null || y == null ? null : { x: clamp(x, cols - size.w), y: clamp(y, rows - size.h) };
    const spot = wanted && !clashOf({ ...wanted, ...size }) ? wanted : freeSpot(size, wanted ?? undefined);
    if (!spot) setToast({ message: "Mặt bằng đã kín, không còn chỗ cho bàn tròn này. Kéo góc phòng để nới rộng.", type: "info" });
    else void addTable(seats, "ROUND", spot.x, spot.y);
  }

  function askRoundSeats(x: number | null, y: number | null) {
    setRoundSeats(4);
    setDialog({ type: "round-seats", x, y });
  }

  /** Dời khu: các bàn có tâm trong khu đi theo cùng độ lệch (07/12). */
  function moveZone(index: number, zone: DecorItem, x: number, y: number) {
    if (!area) return;
    const dx = x - zone.x;
    const dy = y - zone.y;
    if (dx === 0 && dy === 0) return;
    const inside = tablesInZone(tables, area.id, zone);
    const locked = inside.find(isLocked);
    if (locked) {
      setToast({ message: `Khu có bàn ${locked.code} đang có khách nên không dời được.`, type: "info" });
      return;
    }
    const insideIds = new Set(inside.map((table) => table.id));
    const outside = tables.filter((table) => !insideIds.has(table.id));
    const moves = inside.map((table) => ({ table, x: (table.pos_x ?? 0) + dx, y: (table.pos_y ?? 0) + dy }));
    const clash = moves.map((move) => tableOverlapping(outside, area.id, { x: move.x, y: move.y, ...tableSize(move.table) })).find(Boolean);
    if (clash) {
      setToast({ message: `Không dời được khu: bàn trong khu sẽ đè lên bàn ${clash.code}.`, type: "error" });
      return;
    }
    const entries: UndoEntry[] = [{ kind: "decor", label: "", areaId: area.id, decor: decorList }];
    for (const move of moves) {
      const entry = undoPatchFor(move.table, { pos_x: move.x, pos_y: move.y }, "");
      if (entry) entries.push(entry);
    }
    remember({ kind: "batch", label: `Dời ${zone.label ?? "khu"}`, entries });
    setSelected({ type: "decor", index });
    void saveDecor(decorList.map((decor, at) => (at === index ? { ...decor, x, y } : decor)), false);
    // Lần lượt, bàn ở đầu hướng đi trước: không bàn nào tạm đè lên chỗ bàn kia chưa kịp dời (máy chủ chặn đè).
    const lead = (move: { x: number; y: number }) => Math.sign(dx) * move.x + Math.sign(dy) * move.y;
    const ordered = [...moves].sort((a, b) => lead(b) - lead(a));
    void (async () => {
      for (const move of ordered) await applyUpdate(move.table, { pos_x: move.x, pos_y: move.y }, false);
    })();
  }

  /** Bấm vào bàn mẫu: tự đặt vào ô trống đầu tiên, không cần kéo. */
  function quickAdd(seats: number, shape: TableShape) {
    if (shape === "ROUND") {
      askRoundSeats(null, null);
      return;
    }
    const spot = freeSpot(sizeOf(seats, false, shape));
    if (!spot) setToast({ message: "Mặt bằng đã kín, không còn chỗ cho bàn mới. Kéo góc phòng để nới rộng.", type: "info" });
    else void addTable(seats, shape, spot.x, spot.y);
  }

  function quickAddDecor(shape: DecorShape) {
    const spot = freeSpot(shape) ?? { x: 0, y: 0 };
    setSelected({ type: "decor", index: decorList.length });
    void saveDecor([...decorList, { ...shape, ...spot }], `Thêm ${DECOR_LABEL[shape.kind].toLowerCase()}`);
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
    void applyUpdate(table, { area_id: area.id, pos_x: spot.x, pos_y: spot.y }, "Xếp chỗ bàn");
  }

  // ---- vẽ vách/khu, kéo giãn vật, đổi cỡ phòng ----

  /** Ô lưới dưới con trỏ (đã tính tỉ lệ co); `free` = không kẹp trong mặt bằng (dùng khi nới phòng). */
  function cellAt(clientX: number, clientY: number, free = false) {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect || !rect.width) return null;
    const unit = rect.width / cols;
    const x = Math.floor((clientX - rect.left) / unit);
    const y = Math.floor((clientY - rect.top) / unit);
    return free ? { x, y } : { x: clamp(x, cols - 1), y: clamp(y, rows - 1) };
  }

  /** Cỡ phòng mới khi thả góc phòng tại ô `cell`: trong giới hạn và không nhỏ hơn chỗ đang có bàn/vật. */
  function roomSizeAt(cell: { x: number; y: number }) {
    const extent = area ? contentExtent(tables, area.id, decorList) : { cols: 0, rows: 0 };
    return {
      cols: between(cell.x + 1, Math.max(FLOOR_LIMITS.minCols, extent.cols), FLOOR_LIMITS.maxCols),
      rows: between(cell.y + 1, Math.max(FLOOR_LIMITS.minRows, extent.rows), FLOOR_LIMITS.maxRows),
    };
  }

  /** Vật sẽ tạo ra nếu thả tại ô `cell`: vách thẳng theo hướng kéo dài hơn, khu hình chữ nhật, hoặc vật đã giãn. */
  function gestureShape(gesture: Gesture, cell: { x: number; y: number }): DecorItem | null {
    const { start } = gesture;
    if (gesture.mode === "draw" && tool === "zone") {
      return { kind: "ZONE", x: Math.min(start.x, cell.x), y: Math.min(start.y, cell.y), w: Math.abs(cell.x - start.x) + 1, h: Math.abs(cell.y - start.y) + 1 };
    }
    if (gesture.mode === "draw") {
      if (Math.abs(cell.x - start.x) >= Math.abs(cell.y - start.y)) {
        return { kind: "WALL", x: Math.min(start.x, cell.x), y: start.y, w: Math.abs(cell.x - start.x) + 1, h: 1 };
      }
      return { kind: "WALL", x: start.x, y: Math.min(start.y, cell.y), w: 1, h: Math.abs(cell.y - start.y) + 1 };
    }
    const decor = gesture.index == null ? undefined : decorList[gesture.index];
    if (!decor) return null;
    if (decor.kind === "ZONE") return { ...decor, w: Math.max(2, cell.x - decor.x + 1), h: Math.max(2, cell.y - decor.y + 1) };
    const min = decor.kind === "BAR" ? 2 : 1;
    return decor.w >= decor.h
      ? { ...decor, w: Math.max(min, cell.x - decor.x + 1) }
      : { ...decor, h: Math.max(min, cell.y - decor.y + 1) };
  }

  function startGesture(event: ReactPointerEvent<HTMLElement>, mode: Gesture["mode"], index?: number) {
    const cell = cellAt(event.clientX, event.clientY, mode === "room");
    if (event.button !== 0 || !cell) return;
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    const gesture = { mode, pointerId: event.pointerId, start: cell, index };
    gestureRef.current = gesture;
    previewGesture(gesture, cell);
  }

  function previewGesture(gesture: Gesture, cell: { x: number; y: number }) {
    if (gesture.mode === "room") {
      setRoomPreview(roomSizeAt(cell));
      return;
    }
    const shape = gestureShape(gesture, cell);
    setSnap(shape ? { x: shape.x, y: shape.y, w: shape.w, h: shape.h, blocked: null, preview: { type: "decor", kind: shape.kind } } : null);
  }

  function moveGesture(event: ReactPointerEvent<HTMLElement>) {
    const gesture = gestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    const cell = cellAt(event.clientX, event.clientY, gesture.mode === "room");
    if (cell) previewGesture(gesture, cell);
  }

  function endGesture(event: ReactPointerEvent<HTMLElement>) {
    const gesture = gestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    gestureRef.current = null;
    setSnap(null);
    setRoomPreview(null);
    suppressClick.current = true;
    window.setTimeout(() => { suppressClick.current = false; }, 0);
    const cell = cellAt(event.clientX, event.clientY, gesture.mode === "room");
    if (!cell) return;
    if (gesture.mode === "room") {
      const size = roomSizeAt(cell);
      void resizeRoom(size.cols, size.rows);
      return;
    }
    const shape = gestureShape(gesture, cell);
    if (!shape) return;
    if (gesture.mode === "draw" && shape.kind === "ZONE") {
      if (shape.w < 2 || shape.h < 2) return; // khu nhỏ nhất 2x2 ô
      const used = decorList.filter((decor) => decor.kind === "ZONE").length;
      setNameText(`Khu ${used + 1}`);
      setDialogError("");
      setDialog({ type: "zone", index: null, shape });
    } else if (gesture.mode === "draw") {
      if (shape.w * shape.h < 2) return; // bấm một ô, không kéo: không vẽ
      setSelected({ type: "decor", index: decorList.length });
      void saveDecor([...decorList, shape], "Vẽ vách");
    } else if (gesture.index != null) {
      void saveDecor(decorList.map((decor, at) => (at === gesture.index ? shape : decor)), `Giãn ${DECOR_LABEL[shape.kind].toLowerCase()}`);
    }
  }

  function cancelGesture() {
    gestureRef.current = null;
    setSnap(null);
    setRoomPreview(null);
  }

  function chooseTool(next: Tool) {
    setTool((current) => (current === next ? null : next));
    setSelected(null);
  }

  // ---- kéo thả ----

  function cellOf(drag: DragState, x: number, y: number, size: Size) {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return null;
    // Xoay trong lúc kéo: giữ tâm vật dưới con trỏ.
    const unit = rect.width / cols; // cỡ một ô trên màn hình sau khi co
    const fx = drag.flip ? drag.fy : drag.fx;
    const fy = drag.flip ? drag.fx : drag.fy;
    return {
      x: clamp(Math.round((x - fx * size.w * unit - rect.left) / unit), cols - size.w),
      y: clamp(Math.round((y - fy * size.h * unit - rect.top) / unit), rows - size.h),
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
    const { item } = drag;
    // Bàn chữ nhật thả đè hoặc sát cạnh bàn chữ nhật trống khác: ghép bàn thay vì báo đè.
    const dragged = item.kind === "table" ? item.table : item.kind === "kit" ? { shape: item.shape, seats: item.seats, id: undefined } : null;
    if (dragged && asShape(dragged.shape) === "RECT") {
      const merge = mergePlan(tables, area.id, { ...cell, ...size }, dragged.seats, { cols, rows }, dragged.id);
      if (merge && !isLocked(merge.target)) {
        return {
          x: merge.x, y: merge.y, ...sizeOf(merge.seats, merge.rotated, "RECT"),
          blocked: null, merge,
          preview: { type: "table", seats: merge.seats, code: merge.target.code, shape: "RECT" },
        };
      }
    }
    const clash = isTable ? clashOf({ ...cell, ...size }, drag.item.kind === "table" ? drag.item.table.id : undefined) : undefined;
    const preview: Snap["preview"] = item.kind === "table"
      ? { type: "table", seats: item.table.seats, code: item.table.code, shape: item.table.shape }
      : item.kind === "kit"
        ? { type: "table", seats: item.seats, code: "Mới", shape: item.shape }
        : { type: "decor", kind: item.kind === "decor" ? item.decor.kind : item.kind === "decor-kit" ? item.shape.kind : "WALL" };
    return { ...cell, ...size, blocked: clash ? `Đè lên bàn ${clash.code}` : null, preview };
  }

  function updateDragVisual(drag: DragState) {
    const nextSnap = snapAt(drag, drag.lastX, drag.lastY);
    setSnap(nextSnap);
    const size = itemSize(drag.item, drag.flip);
    const label = drag.item.kind === "table" ? drag.item.table.code
      : drag.item.kind === "kit" ? kitCode(drag.item.shape, drag.item.seats)
        : drag.item.kind === "area" ? drag.item.area.name
          : drag.item.kind === "decor" && drag.item.decor.kind === "ZONE" ? drag.item.decor.label ?? "Khu"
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
      if (target.merge && (item.kind === "table" || item.kind === "kit")) {
        void mergeTables(target.merge, item.kind === "table" ? item.table : null);
        return;
      }
      const cell = { x: target.x, y: target.y };
      if (item.kind === "kit" && item.shape === "ROUND") {
        askRoundSeats(cell.x, cell.y);
        return;
      }
      if (item.kind === "decor" && item.decor.kind === "ZONE") {
        moveZone(item.index, item.decor, cell.x, cell.y);
        return;
      }
      if (item.kind === "decor-kit") {
        setSelected({ type: "decor", index: decorList.length });
        // Bấm R trong lúc kéo (drag.flip) thì xoay luôn, kể cả hướng mở của cửa.
        const shape = drag.flip ? turnDecor(item.shape) : item.shape;
        void saveDecor([...decorList, { ...shape, ...cell }], `Thêm ${DECOR_LABEL[item.shape.kind].toLowerCase()}`);
      } else if (item.kind === "decor") {
        setSelected({ type: "decor", index: item.index });
        void saveDecor(decorList.map((decor, index) => (index === item.index ? { ...(drag.flip ? turnDecor(decor) : decor), ...cell } : decor)), `Dời ${DECOR_LABEL[item.decor.kind].toLowerCase()}`);
      } else if (item.kind === "kit") {
        void addTable(item.seats, item.shape, cell.x, cell.y, drag.flip);
      } else {
        setSelected({ type: "table", id: item.table.id });
        const rotated = drag.flip && canRotate(item.table.shape) ? !item.table.rotated : item.table.rotated;
        if (item.table.area_id !== area.id || item.table.pos_x !== cell.x || item.table.pos_y !== cell.y || rotated !== item.table.rotated) {
          void applyUpdate(item.table, { area_id: area.id, pos_x: cell.x, pos_y: cell.y, ...(rotated !== item.table.rotated ? { rotated } : {}) });
        }
      }
      return;
    }
    if (zone.startsWith("area:") && item.kind === "table") {
      const targetId = zone.slice("area:".length);
      const targetArea = areas.find((candidate) => candidate.id === targetId);
      if (!targetArea || targetId === item.table.area_id) return;
      const { w, h } = tableSize(item.table);
      void applyUpdate(item.table, {
        area_id: targetId,
        pos_x: clamp(item.table.pos_x ?? 0, targetArea.cols - w),
        pos_y: clamp(item.table.pos_y ?? 0, targetArea.rows - h),
      }, "Chuyển tầng bàn");
    }
  }

  /** `grab`: "center" = nắm giữa vật (bàn mẫu); "parent" = tính chỗ nắm theo khung cha (nhãn của khu). */
  function dragProps(item: DragItem, grab?: "center" | "parent") {
    return {
      style: { touchAction: "none" } as CSSProperties,
      onPointerDown(event: ReactPointerEvent<HTMLElement>) {
        if (event.button !== 0 || dragRef.current) return;
        if (item.kind === "table" && isLocked(item.table)) return;
        const box = grab === "parent" ? event.currentTarget.parentElement ?? event.currentTarget : event.currentTarget;
        const rect = box.getBoundingClientRect();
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
    setShapeText(asShape(table.shape));
    setDialogError("");
    setDialog({ type: "table", table });
  }

  function chooseShape(shape: TableShape) {
    setShapeText(shape);
    const allowed = SHAPE_SEATS[shape];
    // Số chỗ hiện tại không có ở kiểu mới thì lấy số gần nhất.
    if (!allowed.includes(Number(seatsText))) {
      const nearest = allowed.reduce((best, value) => (Math.abs(value - Number(seatsText)) < Math.abs(best - Number(seatsText)) ? value : best), allowed[0] ?? 1);
      setSeatsText(String(nearest));
    }
  }

  function openArea(target: Area | null) {
    setNameText(target?.name ?? "");
    setDialogError("");
    setDialog({ type: "area", area: target });
  }

  function renameZone(index: number) {
    const zone = decorList[index];
    if (!zone) return;
    setNameText(zone.label ?? "");
    setDialogError("");
    setDialog({ type: "zone", index, shape: zone });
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
    if (Number(seatsText) !== table.seats) patch.seats = Number(seatsText) as Seats;
    if (shapeText !== table.shape) {
      patch.shape = shapeText;
      if (!canRotate(shapeText) && table.rotated) patch.rotated = false;
    }
    if (Object.keys(patch).length === 0) {
      setDialog(null);
      return;
    }
    setBusy(true);
    setDialogError("");
    const message = await applyUpdate(table, patch, "Sửa bàn");
    setBusy(false);
    if (message) setDialogError(message);
    else setDialog(null);
  }

  function submitZone(target: Extract<Dialog, { type: "zone" }>) {
    const label = nameText.trim();
    if (target.index == null) {
      setSelected({ type: "decor", index: decorList.length });
      void saveDecor([...decorList, { ...target.shape, label }], `Thêm khu "${label}"`);
    } else {
      void saveDecor(decorList.map((decor, at) => (at === target.index ? { ...decor, label } : decor)), `Đổi tên khu "${label}"`);
    }
    setDialog(null);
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
    remember({ kind: "deleted", label: `Xóa bàn ${table.code}`, table });
  });

  const confirmDeleteArea = (target: Area) => run(async () => {
    await updateArea(target.id, { is_active: false }, createIdempotencyKey());
    setAreaId("");
    await load();
  });

  // Phím tắt (không chạy khi đang mở hộp thoại hoặc gõ vào ô nhập).
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      const drag = dragRef.current;
      if (drag?.active && event.key.toLowerCase() === "r") {
        event.preventDefault();
        drag.flip = !drag.flip;
        updateDragVisual(drag);
        return;
      }
      if (dialog) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "SELECT" || target.tagName === "TEXTAREA")) return;
      const key = event.key.toLowerCase();
      if (key === "z" && (event.ctrlKey || event.metaKey) && !event.shiftKey) {
        event.preventDefault();
        void undo();
        return;
      }
      if ((key === "w" || key === "k") && !event.ctrlKey && !event.metaKey && !event.altKey) {
        chooseTool(key === "w" ? "wall" : "zone");
        return;
      }
      if (event.key === "Escape" && tool) {
        setTool(null);
        return;
      }
      if (!selected) return;
      const step = event.shiftKey ? 2 : 1;
      const arrows: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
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
          const x = clamp(selectedDecor.x + delta[0], cols - selectedDecor.w);
          const y = clamp(selectedDecor.y + delta[1], rows - selectedDecor.h);
          void saveDecor(decorList.map((item, at) => (at === selected.index ? { ...item, x, y } : item)), `Dời ${DECOR_LABEL[selectedDecor.kind].toLowerCase()}`);
        } else if (key === "r") {
          event.preventDefault();
          rotateDecor(selected.index);
        } else if (event.key === "Enter" && selectedDecor.kind === "ZONE") {
          event.preventDefault();
          renameZone(selected.index);
        } else if (event.key === "Delete" || event.key === "Backspace") {
          event.preventDefault();
          removeDecor(selected.index);
        }
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  const canvasStyle = { width: cols * CELL, height: rows * CELL, "--cell": `${CELL}px`, transform: `scale(${scale})`, transformOrigin: "0 0" } as CSSProperties;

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
        className={`nova-layout-table nova-layout-table--${locked ? "busy" : "free"}${positioned ? " nova-layout-table--placed" : ""}${isSelected ? " nova-layout-table--selected" : ""}${positioned && overlapIds.has(table.id) ? " nova-layout-table--overlap" : ""}`}
        {...drag}
        style={{ ...drag.style, ...style }}
        aria-label={`${SHAPE_LABEL[asShape(table.shape)]} ${table.code}, ${table.seats} chỗ${table.rotated ? ", xoay dọc" : ""}${locked ? ", đang có khách" : ""}`}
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
        <FloorTable seats={table.seats} code={table.code} rotated={table.rotated} shape={table.shape} table={table} />
        {locked ? <span className="nova-layout-lock"><Icon name="lock" /></span> : null}
      </button>
    );
  }

  /** Thanh công cụ nổi ngay trên vật đang chọn. */
  function toolbarFor(rect: { x: number; y: number; w: number; h: number }, children: ReactNode) {
    // Sát mép trên thì hiện bên dưới vật; giữ thanh trong mặt bằng để không bị cắt ở mép trái/phải.
    const below = rect.y < 2;
    const center = Math.min(Math.max(rect.x * CELL + (rect.w * CELL) / 2, 180), cols * CELL - 180);
    return (
      <div
        className={`nova-layout-toolbar${below ? " nova-layout-toolbar--below" : ""}`}
        style={{ left: center, top: (below ? rect.y + rect.h : rect.y) * CELL, "--inv": 1 / scale } as CSSProperties}
        onClick={(event) => event.stopPropagation()}
        onPointerDown={(event) => event.stopPropagation()}
        role="toolbar"
        aria-label="Thao tác với vật đang chọn"
      >
        {children}
      </div>
    );
  }

  function decorNode(decor: DecorItem, index: number) {
    const isSelected = selected?.type === "decor" && selected.index === index;
    const select = (event: { stopPropagation: () => void }) => {
      event.stopPropagation();
      if (!suppressClick.current) setSelected({ type: "decor", index });
    };
    const resizable = decor.kind === "WALL" || decor.kind === "BAR" || decor.kind === "ZONE";
    const handle = isSelected && !dragKind && resizable ? (
      <span
        className={`nova-layout-resize${decor.kind === "ZONE" ? " nova-layout-resize--corner" : decor.h > decor.w ? " nova-layout-resize--vertical" : ""}`}
        style={{ touchAction: "none" }}
        title={decor.kind === "ZONE" ? "Kéo để đổi cỡ khu" : "Kéo để kéo dài hoặc thu ngắn"}
        onPointerDown={(event) => startGesture(event, "resize", index)}
      />
    ) : null;
    const box = { left: decor.x * CELL, top: decor.y * CELL, width: decor.w * CELL, height: decor.h * CELL };
    if (decor.kind === "ZONE") {
      // Khu: nền không nhận bấm (bấm xuyên xuống mặt bằng); nắm nhãn để chọn hoặc kéo cả khu.
      const inside = area ? tablesInZone(tables, area.id, decor) : [];
      const drag = dragProps({ kind: "decor", index, decor }, "parent");
      return (
        <div key={`zone-${index}`} className={`nova-layout-zone${isSelected ? " nova-layout-zone--selected" : ""}`} style={box}>
          <FloorZone label={decor.label ?? "Khu"} tables={inside.length} seats={inside.reduce((sum, table) => sum + table.seats, 0)} />
          <button
            type="button"
            className="nova-layout-zone-grip"
            {...drag}
            title="Bấm để chọn khu, kéo để dời cả khu, bấm đúp để đổi tên"
            aria-label={`Khu ${decor.label ?? ""}`}
            onClick={select}
            onDoubleClick={() => renameZone(index)}
          />
          {handle}
        </div>
      );
    }
    const drag = dragProps({ kind: "decor", index, decor });
    return (
      <div
        key={`${decor.kind}-${decor.x}-${decor.y}-${index}`}
        className={`nova-layout-decor${isSelected ? " nova-layout-decor--selected" : ""}`}
        {...drag}
        style={{ ...drag.style, ...box }}
        title={`${DECOR_LABEL[decor.kind]}: bấm để chọn, kéo để dời`}
        onClick={select}
      >
        <FloorDecor shape={decor} />
        {handle}
      </div>
    );
  }

  const toolButtons: { tool: Exclude<Tool, null>; key: string; icon: string; idle: string; active: string; hint: string }[] = [
    { tool: "wall", key: "W", icon: "pencil", idle: "Vẽ vách ngăn", active: "Đang vẽ vách", hint: "kéo một đường là xong" },
    { tool: "zone", key: "K", icon: "grid-2x2", idle: "Vẽ khu", active: "Đang vẽ khu", hint: "kéo khung, rồi đặt tên khu" },
  ];

  return (
    <AppShell>
      <main className="nova-content">
        <div className="nova-page-toolbar">
          <div className="nova-page-heading">
            <p className="nova-eyebrow">Quản trị · Sơ đồ nhà hàng</p>
            <h1>Sơ đồ nhà hàng</h1>
            <p>Bấm bàn mẫu để thêm, kéo để dời, bấm vào bàn để xoay, nhân bản hay xóa. Kéo góc phòng để đổi cỡ, vẽ khu để chia VIP, khu chung, quầy bar. Mọi thay đổi được lưu ngay, Ctrl+Z để hoàn tác.</p>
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
                  <div className="nova-layout-summary">
                    <strong>{area.name}</strong>
                    <span>{placed.length} bàn · {seatCount} chỗ ngồi</span>
                    <span title="Kéo góc dưới bên phải của phòng để đổi cỡ">Mặt bằng {cols} × {rows} ô</span>
                    {unplaced.length > 0 ? <span>{unplaced.length} bàn chưa xếp chỗ</span> : null}
                    <button
                      type="button"
                      className="nova-layout-undo"
                      disabled={!lastUndo}
                      onClick={() => void undo()}
                      title={lastUndo ? `Hoàn tác: ${lastUndo.label} (Ctrl+Z)` : "Chưa có thao tác nào để hoàn tác"}
                    >
                      <Icon name="history" />
                      {lastUndo ? `Hoàn tác: ${lastUndo.label}` : "Hoàn tác"}
                    </button>
                    <button
                      type="button"
                      className="nova-layout-undo"
                      disabled={busy}
                      onClick={() => setDialog({ type: "renumber" })}
                      title="Đánh lại mã B1, B2, B3… liên tục sau khi xóa hoặc gộp bàn"
                    >
                      <Icon name="refresh-cw" />
                      Đánh số lại bàn
                    </button>
                  </div>
                ) : null}
                {overlapIds.size > 0 ? (
                  <div className="nova-layout-overlap" role="alert">
                    <span>Bàn {placed.filter((table) => overlapIds.has(table.id)).map((table) => table.code).join(", ")} đang đè lên nhau.</span>
                    <button type="button" onClick={fixOverlaps}>Tự xếp lại</button>
                  </div>
                ) : null}
                <div className="nova-layout-scroll" ref={fitRef}>
                  {area ? (
                    <div className="nova-layout-sizer" style={{ width: cols * CELL * scale, height: rows * CELL * scale }}>
                    <div
                      className={`nova-layout-canvas nova-floor-room${tool ? " nova-layout-canvas--draw" : ""}`}
                      ref={canvasRef}
                      data-drop="canvas"
                      style={tool ? { ...canvasStyle, touchAction: "none" } : canvasStyle}
                      aria-label={`Mặt bằng ${area.name}`}
                      onClick={() => { if (!suppressClick.current) setSelected(null); }}
                      onPointerDown={tool ? (event) => startGesture(event, "draw") : undefined}
                      onPointerMove={moveGesture}
                      onPointerUp={endGesture}
                      onPointerCancel={cancelGesture}
                    >
                      {decorList.map((decor, index) => (decor.kind === "ZONE" ? decorNode(decor, index) : null))}
                      {decorList.map((decor, index) => (decor.kind === "ZONE" ? null : decorNode(decor, index)))}
                      {placed.map((table) => tableButton(table, true))}
                      {snap ? (
                        <div
                          className={`nova-layout-snap${snap.blocked ? " nova-layout-snap--blocked" : ""}${snap.preview.type === "decor" && snap.preview.kind === "ZONE" ? " nova-layout-snap--zone" : ""}`}
                          style={{ left: snap.x * CELL, top: snap.y * CELL, width: snap.w * CELL, height: snap.h * CELL }}
                          aria-hidden="true"
                        >
                          {snap.preview.type === "table" ? (
                            <FloorTable seats={snap.preview.seats} code={snap.preview.code} shape={snap.preview.shape} rotated={canRotate(snap.preview.shape) && snap.h > snap.w} />
                          ) : snap.preview.kind === "ZONE" ? (
                            <span className="nova-layout-snap-size">{snap.w} × {snap.h} ô</span>
                          ) : (
                            <FloorDecor shape={{ kind: snap.preview.kind, w: snap.w, h: snap.h }} />
                          )}
                          {snap.blocked ? <span className="nova-layout-snap-note">{snap.blocked}</span> : null}
            {snap.merge ? <span className="nova-layout-snap-note nova-layout-snap-note--merge">Ghép bàn: {snap.merge.target.code} thành bàn {snap.merge.seats} người</span> : null}
                        </div>
                      ) : null}
                      {roomPreview ? (
                        <div className="nova-layout-room-preview" style={{ width: roomPreview.cols * CELL, height: roomPreview.rows * CELL }} aria-hidden="true">
                          <span>{roomPreview.cols} × {roomPreview.rows} ô</span>
                        </div>
                      ) : null}
                      {!tool && !dragKind ? (
                        <span
                          className="nova-layout-room-handle"
                          style={{ touchAction: "none", "--inv": 1 / scale } as CSSProperties}
                          title="Kéo để đổi cỡ phòng"
                          aria-label="Kéo để đổi cỡ phòng"
                          onPointerDown={(event) => startGesture(event, "room")}
                        />
                      ) : null}
                      {selectedTable && !dragKind ? toolbarFor(
                        { x: selectedTable.pos_x ?? 0, y: selectedTable.pos_y ?? 0, ...tableSize(selectedTable) },
                        isLocked(selectedTable) ? (
                          <span className="nova-layout-tool-note"><Icon name="lock" /> Bàn {selectedTable.code} đang có khách</span>
                        ) : (
                          <>
                            {canRotate(selectedTable.shape) ? (
                              <ToolButton icon="refresh-cw" label={selectedTable.rotated ? "Xoay ngang" : "Xoay dọc"} shortcut="R" onClick={() => rotateTable(selectedTable)} />
                            ) : null}
                            <ToolButton icon="plus" label="Nhân bản" shortcut="Ctrl+D" onClick={() => duplicateTable(selectedTable)} />
                            <ToolButton icon="pencil" label="Sửa" shortcut="Enter" onClick={() => openTable(selectedTable)} />
                            <ToolButton icon="x" label="Xóa" shortcut="Delete" onClick={() => askDeleteTable(selectedTable)} danger />
                          </>
                        ),
                      ) : null}
                      {selected?.type === "decor" && selectedDecor && !dragKind ? toolbarFor(
                        { x: selectedDecor.x, y: selectedDecor.y, w: selectedDecor.w, h: selectedDecor.kind === "ZONE" ? 1 : selectedDecor.h },
                        <>
                          {selectedDecor.kind === "ZONE" ? (
                            <ToolButton icon="pencil" label="Đổi tên" shortcut="Enter" onClick={() => renameZone(selected.index)} />
                          ) : (
                            <ToolButton icon="refresh-cw" label="Xoay" shortcut="R" onClick={() => rotateDecor(selected.index)} />
                          )}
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
                  <kbd>Ctrl</kbd>+<kbd>Z</kbd> hoàn tác · <kbd>R</kbd> xoay (cả khi đang kéo) · <kbd>←↑→↓</kbd> dời 1 ô, giữ <kbd>Shift</kbd> dời 2 ô · <kbd>Ctrl</kbd>+<kbd>D</kbd> nhân bản · <kbd>Enter</kbd> sửa · <kbd>Delete</kbd> xóa · <kbd>W</kbd> vẽ vách · <kbd>K</kbd> vẽ khu · <kbd>Esc</kbd> bỏ chọn
                </p>
              </div>

              <aside className="nova-layout-side">
                <section aria-label="Bộ bàn mẫu">
                  <h2>Bàn mẫu <small>bấm để thêm hoặc kéo vào</small></h2>
                  {TABLE_KIT.map((group) => (
                    <div key={group.shape} className="nova-layout-kit-group">
                      <h3>{SHAPE_LABEL[group.shape]}</h3>
                      {group.shape === "RECT" ? <p className="nova-layout-kit-hint">Đặt sát bàn khác để ghép thành bàn lớn.</p> : null}
                      {group.shape === "ROUND" ? <p className="nova-layout-kit-hint">Chọn số ghế khi đặt.</p> : null}
                      <div className="nova-layout-kit">
                        {group.seats.map((seats) => {
                          const { w, h } = sizeOf(seats, false, group.shape);
                          const kitScale = Math.min(0.7, 150 / (w * CELL));
                          const drag = dragProps({ kind: "kit", seats, shape: group.shape }, "center");
                          return (
                            <button
                              key={seats}
                              type="button"
                              className="nova-layout-kit-item"
                              {...drag}
                              style={{ ...drag.style, width: w * CELL * kitScale, height: h * CELL * kitScale }}
                              aria-label={group.shape === "ROUND" ? "Thêm bàn tròn, chọn số ghế" : `Thêm ${SHAPE_LABEL[group.shape].toLowerCase()} ${seats} chỗ`}
                              title={`${SHAPE_LABEL[group.shape]} ${seats} chỗ: bấm để thêm vào chỗ trống, hoặc kéo vào vị trí muốn đặt`}
                              onClick={() => { if (!suppressClick.current) quickAdd(seats, group.shape); }}
                            >
                              <span className="nova-layout-kit-scale" style={{ width: w * CELL, height: h * CELL, transform: `scale(${kitScale})` }}>
                                <FloorTable seats={seats} code={group.shape === "ROUND" ? "Tròn" : kitCode(group.shape, seats)} shape={group.shape} />
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </section>
                <section aria-label="Trang trí mặt bằng">
                  <h2>Vách, khu và trang trí <small>phòng đã có sẵn tường bao</small></h2>
                  {toolButtons.map((entry) => (
                    <button
                      key={entry.tool}
                      type="button"
                      className={`nova-layout-draw${tool === entry.tool ? " nova-layout-draw--active" : ""}`}
                      aria-pressed={tool === entry.tool}
                      onClick={() => chooseTool(entry.tool)}
                      title={`Bật rồi kéo trên mặt bằng (phím ${entry.key})`}
                    >
                      <Icon name={entry.icon} />
                      <span>
                        <strong>{tool === entry.tool ? entry.active : entry.idle}</strong>
                        <small>{tool === entry.tool ? "kéo trên mặt bằng · Esc để thôi" : `${entry.hint} (${entry.key})`}</small>
                      </span>
                    </button>
                  ))}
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
                  {wallCount > 0 ? (
                    <button type="button" className="nova-layout-clear" onClick={() => { setDialogError(""); setDialog({ type: "clear-walls" }); }}>
                      Xóa toàn bộ {wallCount} vách của {area?.name}
                    </button>
                  ) : null}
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
            <span className="nova-field-label">Kiểu bàn</span>
            <div className="nova-seat-picker" role="radiogroup" aria-label="Kiểu bàn">
              {(Object.keys(SHAPE_LABEL) as TableShape[]).map((shape) => (
                <button
                  key={shape}
                  type="button"
                  role="radio"
                  aria-checked={shapeText === shape}
                  className={shapeText === shape ? "nova-seat-picker--active" : ""}
                  onClick={() => chooseShape(shape)}
                >
                  {SHAPE_LABEL[shape]}
                </button>
              ))}
            </div>
          </div>
          <div className="nova-field">
            <span className="nova-field-label">Số chỗ ngồi</span>
            <div className="nova-seat-picker" role="radiogroup" aria-label="Số chỗ ngồi">
              {SHAPE_SEATS[shapeText].map((seats) => (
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
      {dialog?.type === "zone" ? (
        <FormDialog
          title={dialog.index == null ? "Đặt tên khu mới" : "Đổi tên khu"}
          titleId="nova-layout-zone-title"
          busy={busy}
          onCancel={() => setDialog(null)}
          onSubmit={() => submitZone(dialog)}
          submitLabel={dialog.index == null ? "Thêm khu" : "Lưu"}
          submitDisabled={nameText.trim() === ""}
          error={dialogError}
        >
          <div className="nova-field">
            <label htmlFor="nova-layout-zone-name">Tên khu</label>
            <input id="nova-layout-zone-name" value={nameText} maxLength={40} placeholder="Ví dụ: Khu VIP, Khu chung, Quầy bar" autoFocus onChange={(event) => setNameText(event.target.value)} />
          </div>
          <p className="nova-readonly-note">Khu chỉ để chia vùng và đếm sức chứa; bàn vẫn kéo thả tự do bên trong.</p>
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
      {dialog?.type === "round-seats" ? (
        <ConfirmDialog
          title="Bàn tròn mấy ghế?"
          confirmLabel={`Đặt bàn ${roundSeats} ghế`}
          busy={busy}
          onCancel={() => setDialog(null)}
          onConfirm={() => {
            setDialog(null);
            placeRound(roundSeats, dialog.x, dialog.y);
          }}
        >
          <p>Bàn to ra theo số ghế đã chọn.</p>
          <div className="nova-round-seat-picker" role="radiogroup" aria-label="Số ghế bàn tròn">
            {SHAPE_SEATS.ROUND.map((seats) => (
              <button
                key={seats}
                type="button"
                role="radio"
                aria-checked={roundSeats === seats}
                className={`nova-round-seat${roundSeats === seats ? " nova-round-seat--active" : ""}`}
                onClick={() => setRoundSeats(seats)}
              >
                {seats} ghế
              </button>
            ))}
          </div>
          <div className="nova-round-seat-preview" aria-hidden="true">
            {(() => {
              const size = sizeOf(roundSeats, false, "ROUND");
              const zoom = 0.6; // tỉ lệ cố định: bàn nhiều ghế thấy to hơn thật
              return (
                <span className="nova-layout-kit-scale" style={{ width: size.w * CELL, height: size.h * CELL, transform: `scale(${zoom})`, transformOrigin: "top left" }}>
                  <FloorTable seats={roundSeats} code={`Tròn ${roundSeats}`} shape="ROUND" />
                </span>
              );
            })()}
          </div>
        </ConfirmDialog>
      ) : null}
      {dialog?.type === "delete-table" ? (
        <ConfirmDialog title="Xóa bàn?" confirmLabel="Xóa bàn" variant="danger" busy={busy} onCancel={() => setDialog(null)} onConfirm={() => void confirmDeleteTable(dialog.table)}>
          <p>Bàn {dialog.table.code} sẽ bị ẩn khỏi sơ đồ. Lịch sử đơn của bàn vẫn được giữ. Lỡ tay thì bấm Ctrl+Z để đặt lại.</p>
          {dialogError ? <div className="nova-alert" role="alert">{dialogError}</div> : null}
        </ConfirmDialog>
      ) : null}
      {dialog?.type === "delete-area" ? (
        <ConfirmDialog title="Ẩn tầng?" confirmLabel="Ẩn tầng" variant="danger" busy={busy} onCancel={() => setDialog(null)} onConfirm={() => void confirmDeleteArea(dialog.area)}>
          <p>Tầng {dialog.area.name} sẽ bị ẩn. Chỉ ẩn được tầng không còn bàn.</p>
          {dialogError ? <div className="nova-alert" role="alert">{dialogError}</div> : null}
        </ConfirmDialog>
      ) : null}
      {dialog?.type === "renumber" ? (
        <ConfirmDialog
          title="Đánh số lại bàn?"
          confirmLabel="Đánh số lại"
          busy={busy}
          onCancel={() => setDialog(null)}
          onConfirm={() => void renumber()}
        >
          <p>Các bàn mã dạng B1, B2… được đánh lại liên tục theo tầng rồi theo vị trí (trên xuống, trái sang). Bàn đặt tên riêng (vd VIP1) giữ nguyên.</p>
          <p>Chỉ làm được khi mọi bàn đều trống. Nhớ báo nhân viên số bàn mới; không hoàn tác được bằng Ctrl+Z.</p>
        </ConfirmDialog>
      ) : null}
      {dialog?.type === "clear-walls" ? (
        <ConfirmDialog
          title="Xóa toàn bộ vách?"
          confirmLabel="Xóa vách"
          variant="danger"
          busy={busy}
          onCancel={() => setDialog(null)}
          onConfirm={() => {
            setSelected(null);
            setDialog(null);
            void saveDecor(decorList.filter((decor) => decor.kind !== "WALL"), "Xóa toàn bộ vách");
          }}
        >
          <p>{wallCount} vách trong {area?.name} sẽ bị xóa. Tường bao quanh phòng vẫn còn; cửa, cây, quầy bar và khu giữ nguyên.</p>
        </ConfirmDialog>
      ) : null}

      {toast ? <Toast {...toast} onClose={() => setToast(null)} /> : null}
    </AppShell>
  );
}
