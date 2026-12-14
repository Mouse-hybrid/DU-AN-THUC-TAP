import { type FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ApiError } from "../api/client";
import {
  createCategory,
  deleteCategory,
  listCategories,
  listMenu,
  reorderCategories,
  updateCategory,
  updateMenuItem,
  type MenuCategory,
  type MenuItem,
} from "../api/menu";
import { consumeFlash, type FlashMessage } from "../auth/storage";
import { AppShell } from "../components/AppShell";
import { Button } from "../components/Button";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { Icon } from "../components/Icon";
import { MenuThumb } from "../components/MenuThumb";
import { Pagination } from "../components/Pagination";
import { StateCard } from "../components/StateCard";
import { StatusBadge } from "../components/StatusBadge";
import { Toast } from "../components/Toast";
import { adminErrorMessage } from "../utils/errorMessages";
import { formatVnd } from "../utils/format";
import { createIdempotencyKey } from "../utils/idempotency";
import { moveItem } from "../utils/reorder";

const MAX_NAME_LENGTH = 100;
const CATEGORY_ERRORS = {
  notFound: "Không tìm thấy nhóm món. Danh sách đã được tải lại.",
  conflict: "Tên nhóm món đã tồn tại hoặc dữ liệu đã thay đổi. Danh sách đã được tải lại.",
};

function validateName(value: string): string {
  const name = value.trim();
  if (!name) return "Vui lòng nhập tên nhóm món.";
  if (name.length > MAX_NAME_LENGTH) return `Tên nhóm món tối đa ${MAX_NAME_LENGTH} ký tự.`;
  return "";
}

interface CategoryRowProps {
  category: MenuCategory;
  index: number;
  total: number;
  busy: boolean;
  disabled: boolean;
  dragging: boolean;
  onRename: (category: MenuCategory, name: string) => void;
  onToggle: (category: MenuCategory) => void;
  onDelete: (category: MenuCategory) => void;
  /** from: vị trí nguồn (phím mũi tên) hoặc id nhóm đang kéo (thả chuột). */
  onMove: (from: number | string, to: number) => void;
  onDragStart: (index: number) => void;
  onDragEnd: () => void;
}

function CategoryRow({ category, index, total, busy, disabled, dragging, onRename, onToggle, onDelete, onMove, onDragStart, onDragEnd }: CategoryRowProps) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(category.name);
  const [touched, setTouched] = useState(false);
  const nameError = validateName(name);
  const locked = disabled || busy;

  function save() {
    setTouched(true);
    if (nameError) return;
    if (name.trim() === category.name) return setEditing(false);
    onRename(category, name.trim());
  }

  return (
    <li
      className={`nova-admin-row nova-category-row${dragging ? " nova-category-row--dragging" : ""}`}
      draggable={!locked && !editing}
      onDragStart={(event) => {
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData("text/plain", category.id);
        onDragStart(index);
      }}
      onDragOver={(event) => event.preventDefault()}
      onDragEnd={onDragEnd}
      onDrop={(event) => {
        event.preventDefault();
        onMove(event.dataTransfer.getData("text/plain"), index);
      }}
    >
      <button
        type="button"
        className="nova-drag-handle"
        data-drag-id={category.id}
        aria-label={`Đổi thứ tự nhóm ${category.name}: kéo, hoặc bấm phím mũi tên lên/xuống. Đang ở vị trí ${index + 1}/${total}`}
        title="Kéo để đổi thứ tự"
        disabled={locked}
        onKeyDown={(event) => {
          if (event.key === "ArrowUp" && index > 0) { event.preventDefault(); onMove(index, index - 1); }
          if (event.key === "ArrowDown" && index < total - 1) { event.preventDefault(); onMove(index, index + 1); }
        }}
      >
        <span aria-hidden="true">⋮⋮</span>
      </button>
      {editing ? (
        <div className="nova-field">
          <label className="nova-visually-hidden" htmlFor={`category-name-${category.id}`}>Tên nhóm</label>
          <input
            id={`category-name-${category.id}`}
            value={name}
            maxLength={MAX_NAME_LENGTH + 20}
            aria-invalid={touched && Boolean(nameError)}
            disabled={locked}
            autoFocus
            onChange={(event) => setName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") save();
              if (event.key === "Escape") { setName(category.name); setEditing(false); }
            }}
          />
          {touched && nameError ? <p className="nova-field-error">{nameError}</p> : null}
        </div>
      ) : (
        <strong className="nova-category-name">{category.name}</strong>
      )}
      <StatusBadge status={category.is_active ? "READY" : "UNAVAILABLE"} label={category.is_active ? "Đang bật" : "Đã tắt"} />
      <div className="nova-row-actions">
        {editing ? (
          <>
            <Button variant="primary" type="button" accessibleLabel={`Lưu tên nhóm ${category.name}`} busy={busy} busyLabel="Đang lưu…" disabled={disabled} onClick={save}>Lưu</Button>
            <Button variant="secondary" type="button" accessibleLabel="Bỏ sửa tên" disabled={locked} onClick={() => { setName(category.name); setTouched(false); setEditing(false); }}>Bỏ</Button>
          </>
        ) : (
          <>
            <Button variant="secondary" type="button" accessibleLabel={`Sửa tên nhóm ${category.name}`} disabled={locked} onClick={() => setEditing(true)}>Sửa</Button>
            <Button
              variant={category.is_active ? "danger-outline" : "secondary"}
              type="button"
              accessibleLabel={`${category.is_active ? "Tắt" : "Bật"} nhóm món ${category.name}`}
              disabled={locked}
              onClick={() => onToggle(category)}
            >
              {category.is_active ? "Tắt" : "Bật"}
            </Button>
            <Button variant="danger-outline" type="button" accessibleLabel={`Xóa nhóm món ${category.name}`} disabled={locked} onClick={() => onDelete(category)}>Xóa</Button>
          </>
        )}
      </div>
    </li>
  );
}

const MENU_PAGE_SIZE = 15;

export function AdminMenuPage() {
  const [categories, setCategories] = useState<MenuCategory[]>([]);
  const [items, setItems] = useState<MenuItem[]>([]);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [error, setError] = useState("");
  const [stale, setStale] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [busyIds, setBusyIds] = useState<Set<string>>(() => new Set());
  const [newName, setNewName] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<MenuCategory | null>(null);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const dragRef = useRef<number | null>(null);
  const [createSubmitted, setCreateSubmitted] = useState(false);
  const [creating, setCreating] = useState(false);
  const [toast, setToast] = useState<FlashMessage | null>(() => consumeFlash());
  const [itemQuery, setItemQuery] = useState("");
  const [itemCategory, setItemCategory] = useState<string | null>(null);
  const [availFilter, setAvailFilter] = useState<"available" | "unavailable" | null>(null);
  // 07/12: tách tab Món | Nhóm món; trước đây quản lý nhóm nằm dưới cả danh sách món, phải cuộn hết mới tới.
  const [view, setView] = useState<"items" | "categories">("items");
  const hasLoaded = useRef(false);
  const loadInFlight = useRef(false);
  const mutationInFlight = useRef(new Set<string>());

  const load = useCallback(async (refresh = false) => {
    if (loadInFlight.current) return;
    loadInFlight.current = true;
    if (refresh) setRefreshing(true);
    else if (!hasLoaded.current) setState("loading");
    setError("");
    try {
      // active_only=false: trang quản trị phải thấy cả nhóm đã tắt để bật lại được.
      const [nextCategories, nextItems] = await Promise.all([listCategories(false), listMenu({ available_only: false })]);
      setCategories(nextCategories);
      setItems(nextItems);
      hasLoaded.current = true;
      setStale(false);
      setState("ready");
    } catch (loadError) {
      setError(adminErrorMessage(loadError, CATEGORY_ERRORS));
      if (hasLoaded.current) {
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
    document.title = "Thực đơn & danh mục · NOVA POS";
    void load();
  }, [load]);

  const categoryNames = useMemo(() => new Map(categories.map((category) => [category.id, category.name])), [categories]);
  const availableCount = items.filter((item) => item.is_available).length;
  const unavailableCount = items.length - availableCount;
  const visibleItems = useMemo(() => {
    const keyword = itemQuery.trim().toLowerCase();
    return items.filter(
      (item) =>
        (itemCategory === null || item.category_id === itemCategory) &&
        (availFilter === null || (availFilter === "available") === item.is_available) &&
        (keyword === "" || item.name.toLowerCase().includes(keyword)),
    );
  }, [items, itemCategory, availFilter, itemQuery]);
  // Phân trang 15 món (5 cột × 3 hàng). Đổi bộ lọc thì về trang 1: trang nhớ kèm khóa bộ lọc.
  const filterKey = `${itemCategory ?? ""}|${availFilter ?? ""}|${itemQuery.trim()}`;
  const [paging, setPaging] = useState({ key: filterKey, page: 1 });
  const pageCount = Math.max(1, Math.ceil(visibleItems.length / MENU_PAGE_SIZE));
  const currentPage = paging.key === filterKey ? Math.min(paging.page, pageCount) : 1;
  const pageItems = visibleItems.slice((currentPage - 1) * MENU_PAGE_SIZE, currentPage * MENU_PAGE_SIZE);
  // Nhóm mới thêm vào cuối danh sách; muốn đổi chỗ thì kéo thả.
  const nextSortOrder = useMemo(
    () => categories.reduce((max, category) => Math.max(max, category.sort_order), 0) + 1,
    [categories],
  );

  const newNameError = validateName(newName);

  async function runMutation(actionKey: string, action: () => Promise<string>) {
    if (mutationInFlight.current.has(actionKey)) return;
    mutationInFlight.current.add(actionKey);
    setBusyIds((current) => new Set(current).add(actionKey));
    try {
      if (!navigator.onLine) throw new ApiError("Bạn đang ngoại tuyến. Thao tác chưa được gửi.", 0);
      const message = await action();
      await load(true);
      setToast({ message, type: "success" });
    } catch (mutationError) {
      if (mutationError instanceof ApiError && (mutationError.status === 409 || mutationError.status === 404)) {
        await load(true);
      }
      // 409 có lý do cụ thể từ server (vd "Nhóm 'X' đang có 3 món…") thì báo đúng lý do đó.
      const detail = mutationError instanceof ApiError && mutationError.status === 409 ? mutationError.serverDetail : undefined;
      setToast({ message: detail ?? adminErrorMessage(mutationError, CATEGORY_ERRORS), type: "error" });
    } finally {
      mutationInFlight.current.delete(actionKey);
      setBusyIds((current) => {
        const next = new Set(current);
        next.delete(actionKey);
        return next;
      });
    }
  }

  async function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setCreateSubmitted(true);
    if (newNameError || creating) return;
    setCreating(true);
    try {
      await runMutation("create", async () => {
        await createCategory({ name: newName.trim(), sort_order: nextSortOrder, is_active: true }, createIdempotencyKey());
        setNewName("");
        setCreateSubmitted(false);
        return `Đã thêm nhóm ${newName.trim()}.`;
      });
    } finally {
      setCreating(false);
    }
  }

  function renameCategory(category: MenuCategory, name: string) {
    void runMutation(`save:${category.id}`, async () => {
      await updateCategory(category.id, { name }, createIdempotencyKey());
      return `Đã đổi tên nhóm thành ${name}.`;
    });
  }

  /** Kéo thả (from = id nhóm đang kéo) hoặc phím mũi tên (from = vị trí); đổi trên màn hình ngay rồi lưu cả danh sách. */
  function moveCategory(from: number | string, to: number) {
    const byId = typeof from === "string" ? categories.findIndex((category) => category.id === from) : from;
    const source = byId >= 0 ? byId : dragRef.current;
    dragRef.current = null;
    setDragIndex(null);
    if (source === null || source === to || busyIds.has("reorder")) return;
    const next = moveItem(categories, source, to);
    const movedId = next[to]?.id;
    setCategories(next);
    void runMutation("reorder", async () => {
      try {
        await reorderCategories(next.map((category) => category.id), createIdempotencyKey());
      } catch (reorderError) {
        await load(true); // lưu không được thì trả danh sách về đúng thứ tự trên server
        throw reorderError;
      }
      return "Đã đổi thứ tự nhóm món.";
    }).then(() => {
      // Bấm phím mũi tên: nút bị khóa lúc lưu nên mất focus; trả focus về tay nắm của nhóm vừa dời.
      if (typeof from === "number" && movedId) {
        requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-drag-id="${movedId}"]`)?.focus());
      }
    });
  }

  function confirmDelete() {
    const target = deleteTarget;
    if (!target) return;
    void runMutation(`delete:${target.id}`, async () => {
      await deleteCategory(target.id, createIdempotencyKey());
      return `Đã xóa nhóm ${target.name}.`;
    }).finally(() => setDeleteTarget(null));
  }

  function toggleCategory(category: MenuCategory) {
    void runMutation(`save:${category.id}`, async () => {
      await updateCategory(category.id, { is_active: !category.is_active }, createIdempotencyKey());
      return `Đã ${category.is_active ? "tắt" : "bật"} nhóm ${category.name}.`;
    });
  }

  function toggleItem(item: MenuItem) {
    void runMutation(`item:${item.id}`, async () => {
      await updateMenuItem(item.id, { is_available: !item.is_available }, createIdempotencyKey());
      return item.is_available ? `Đã chuyển ${item.name} sang tạm hết.` : `Đã mở bán lại ${item.name}.`;
    });
  }

  const anyBusy = busyIds.size > 0;

  return (
    <AppShell
      topbar={
        <div>
          <p className="nova-topbar-label">NOVA Admin</p>
          <strong>Quản lý thực đơn</strong>
        </div>
      }
    >
      <main className="nova-content">
        <div className="nova-page-toolbar">
          <div className="nova-page-heading">
            <p className="nova-eyebrow">Quản trị · Thực đơn</p>
            <h1>Thực đơn &amp; danh mục</h1>
            <p>{items.length} món · {categories.length} danh mục</p>
          </div>
          <div className="nova-toolbar-actions">
            <Button
              variant="secondary"
              type="button"
              accessibleLabel="Tải lại danh sách nhóm món"
              busy={refreshing}
              busyLabel="Đang tải…"
              onClick={() => void load(true)}
            >
              Làm mới
            </Button>
            <Link className="nova-button nova-button--primary" to="/admin/menu/new" aria-label="Thêm món mới">
              <Icon name="plus" />
              Thêm món
            </Link>
          </div>
        </div>

        {state === "loading" ? <StateCard kind="loading" title="Đang tải nhóm món" message="Vui lòng chờ trong giây lát." /> : null}
        {state === "error" ? <StateCard kind="error" title="Không thể tải nhóm món" message={error} onRetry={() => void load()} /> : null}
        {state === "ready" && stale ? (
          <section className="nova-stale-notice" role="alert">
            <div><strong>Dữ liệu có thể đã cũ</strong><p>{error}</p></div>
            <Button variant="secondary" type="button" accessibleLabel="Thử tải lại danh sách nhóm món" busy={refreshing} onClick={() => void load(true)}>Thử lại</Button>
          </section>
        ) : null}

        {state === "ready" ? (
          <>
            <div className="nova-history-range nova-admin-view-switch" role="tablist" aria-label="Xem">
              <button type="button" role="tab" aria-selected={view === "items"} className={`nova-segment${view === "items" ? " nova-segment--active" : ""}`} onClick={() => setView("items")}>Món ({items.length})</button>
              <button type="button" role="tab" aria-selected={view === "categories"} className={`nova-segment${view === "categories" ? " nova-segment--active" : ""}`} onClick={() => setView("categories")}>Nhóm món ({categories.length})</button>
            </div>
            {view === "items" ? (
            <section className="nova-admin-menu" aria-label="Thực đơn">
              <aside className="nova-admin-cats" aria-label="Danh mục">
                <h2>Danh mục</h2>
                <p>{categories.length} danh mục</p>
                <ul>
                  <li>
                    <button type="button" className={`nova-admin-cat${itemCategory === null ? " nova-admin-cat--active" : ""}`} aria-pressed={itemCategory === null} onClick={() => setItemCategory(null)}>
                      <span>Tất cả</span><strong>{items.length}</strong>
                    </button>
                  </li>
                  {categories.map((category) => (
                    <li key={category.id}>
                      <button type="button" className={`nova-admin-cat${itemCategory === category.id ? " nova-admin-cat--active" : ""}`} aria-pressed={itemCategory === category.id} onClick={() => setItemCategory(category.id)}>
                        <span>{category.name}</span><strong>{items.filter((item) => item.category_id === category.id).length}</strong>
                      </button>
                    </li>
                  ))}
                </ul>
              </aside>

              <div className="nova-admin-items">
                <div className="nova-admin-items-toolbar">
                  <div className="nova-search-bar nova-search-bar--compact">
                    <Icon name="search" />
                    <input type="search" autoComplete="off" aria-label="Tìm món trong thực đơn" placeholder="Tìm món…" value={itemQuery} onChange={(event) => setItemQuery(event.target.value)} />
                  </div>
                  <button type="button" className={`nova-pill${availFilter === "available" ? " nova-pill--active" : ""}`} aria-pressed={availFilter === "available"} onClick={() => setAvailFilter(availFilter === "available" ? null : "available")}>
                    Đang bán <strong>{availableCount}</strong>
                  </button>
                  <button type="button" className={`nova-pill${availFilter === "unavailable" ? " nova-pill--active" : ""}`} aria-pressed={availFilter === "unavailable"} onClick={() => setAvailFilter(availFilter === "unavailable" ? null : "unavailable")}>
                    Tạm hết <strong>{unavailableCount}</strong>
                  </button>
                </div>

                {items.length === 0 ? (
                  <StateCard kind="empty" title="Chưa có món" message="Hãy thêm món đầu tiên." />
                ) : visibleItems.length === 0 ? (
                  <StateCard kind="empty" title="Không có món phù hợp" message="Hãy đổi từ khóa, danh mục hoặc bộ lọc." />
                ) : (
                  <div>
                    {/* 07/12: lưới thẻ nhiều cột thay bảng một cột dài, đỡ phải cuộn. */}
                    <ul className="nova-menu-admin-grid" aria-label="Danh sách món">
                      {pageItems.map((item) => (
                        <li key={item.id} className={`nova-menu-admin-card${item.is_available ? "" : " nova-menu-admin-card--off"}`}>
                          <MenuThumb name={item.name} src={item.image_url} className="nova-menu-row-thumb nova-menu-row-thumb--small" />
                          <div className="nova-menu-admin-copy">
                            <strong>{item.name}</strong>
                            <div className="nova-menu-admin-meta">
                              <span>
                                <span className="nova-menu-admin-price">{formatVnd(item.price)}</span>
                                {" · "}{item.category_id ? categoryNames.get(item.category_id) ?? "Nhóm không xác định" : "Chưa gán nhóm"}
                              </span>
                              <span className="nova-menu-admin-actions">
                                <button
                                  type="button"
                                  role="switch"
                                  className="nova-switch"
                                  aria-checked={item.is_available}
                                  aria-label={`${item.is_available ? "Tạm hết" : "Mở bán"} ${item.name}`}
                                  title={item.is_available ? "Đang bán" : "Tạm hết"}
                                  disabled={busyIds.has(`item:${item.id}`) || creating}
                                  onClick={() => toggleItem(item)}
                                />
                                <Link className="nova-icon-button" to={`/admin/menu/${encodeURIComponent(item.id)}/edit`} aria-label={`Sửa món ${item.name}`}>
                                  <Icon name="pencil" />
                                </Link>
                              </span>
                            </div>
                          </div>
                        </li>
                      ))}
                    </ul>
                    <div className="nova-menu-admin-paging">
                      <p className="nova-admin-table-footer">
                        {visibleItems.length > MENU_PAGE_SIZE ? `Món ${(currentPage - 1) * MENU_PAGE_SIZE + 1}–${(currentPage - 1) * MENU_PAGE_SIZE + pageItems.length} · ` : ""}
                        {visibleItems.length} trên {items.length} món
                      </p>
                      <Pagination page={currentPage} pageCount={pageCount} onChange={(page) => setPaging({ key: filterKey, page })} />
                    </div>
                  </div>
                )}
              </div>
            </section>
            ) : (
            <>
            <h2 className="nova-admin-subheading">Quản lý nhóm món</h2>
            <div className="nova-category-layout">
            <section className="nova-admin-section" aria-labelledby="nova-add-category-title">
              <h2 id="nova-add-category-title">Thêm nhóm món</h2>
              <form className="nova-admin-add-form" noValidate onSubmit={(event) => void handleCreate(event)}>
                <div className="nova-field">
                  <label htmlFor="nova-new-category-name">Tên nhóm</label>
                  <input
                    id="nova-new-category-name"
                    value={newName}
                    placeholder="Ví dụ: Món chính"
                    aria-invalid={createSubmitted && Boolean(newNameError)}
                    disabled={creating}
                    onChange={(event) => setNewName(event.target.value)}
                  />
                  {createSubmitted && newNameError ? <p className="nova-field-error">{newNameError}</p> : null}
                </div>
                <Button variant="primary" type="submit" accessibleLabel="Thêm nhóm món" busy={creating} busyLabel="Đang thêm…" disabled={anyBusy && !creating}>
                  Thêm nhóm
                </Button>
              </form>
            </section>

            <section className="nova-admin-section" aria-labelledby="nova-category-list-title">
              <h2 id="nova-category-list-title">Danh sách nhóm món</h2>
              {categories.length === 0 ? (
                <StateCard kind="empty" title="Chưa có nhóm món" message="Hãy thêm nhóm món đầu tiên ở phía trên." />
              ) : (
                <>
                <div className="nova-admin-row nova-admin-row--head" aria-hidden="true">
                  <span /><span>Tên nhóm (kéo ⋮⋮ để đổi thứ tự)</span><span>Trạng thái</span><span />
                </div>
                <ul className="nova-admin-list">
                  {categories.map((category, index) => (
                    <CategoryRow
                      key={`${category.id}:${category.name}:${String(category.is_active)}`}
                      category={category}
                      index={index}
                      total={categories.length}
                      busy={busyIds.has(`save:${category.id}`) || busyIds.has(`delete:${category.id}`)}
                      disabled={creating || busyIds.has("reorder")}
                      dragging={dragIndex === index}
                      onRename={renameCategory}
                      onToggle={toggleCategory}
                      onDelete={setDeleteTarget}
                      onMove={moveCategory}
                      onDragStart={(at) => { dragRef.current = at; setDragIndex(at); }}
                      onDragEnd={() => { dragRef.current = null; setDragIndex(null); }}
                    />
                  ))}
                </ul>
                </>
              )}
            </section>
            </div>
            </>
            )}

          </>
        ) : null}
      </main>
      {deleteTarget ? (
        <ConfirmDialog
          title={`Xóa nhóm ${deleteTarget.name}?`}
          confirmLabel="Xóa nhóm"
          variant="danger"
          busy={busyIds.has(`delete:${deleteTarget.id}`)}
          onCancel={() => setDeleteTarget(null)}
          onConfirm={confirmDelete}
        >
          <p>Chỉ xóa được nhóm chưa có món. Nhóm còn món thì chuyển món sang nhóm khác, hoặc bấm Tắt để ẩn nhóm.</p>
        </ConfirmDialog>
      ) : null}
      {toast ? <Toast {...toast} onClose={() => setToast(null)} /> : null}
    </AppShell>
  );
}
