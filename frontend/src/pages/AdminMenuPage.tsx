import { type FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ApiError } from "../api/client";
import {
  createCategory,
  listCategories,
  listMenu,
  updateCategory,
  updateMenuItem,
  type MenuCategory,
  type MenuCategoryUpdate,
  type MenuItem,
} from "../api/menu";
import { consumeFlash, type FlashMessage } from "../auth/storage";
import { AppShell } from "../components/AppShell";
import { Button } from "../components/Button";
import { Icon } from "../components/Icon";
import { MenuThumb } from "../components/MenuThumb";
import { Pagination } from "../components/Pagination";
import { StateCard } from "../components/StateCard";
import { StatusBadge } from "../components/StatusBadge";
import { Toast } from "../components/Toast";
import { adminErrorMessage } from "../utils/errorMessages";
import { formatVnd } from "../utils/format";
import { createIdempotencyKey } from "../utils/idempotency";

const MAX_NAME_LENGTH = 100;
const MAX_SORT_ORDER = 10_000;
const CATEGORY_ERRORS = {
  notFound: "Không tìm thấy nhóm món. Danh sách đã được tải lại.",
  conflict: "Tên nhóm món đã tồn tại hoặc dữ liệu đã thay đổi. Danh sách đã được tải lại.",
};

function parseSortOrder(value: string): number | null {
  const trimmed = value.trim();
  if (!/^\d{1,5}$/.test(trimmed)) return null;
  const parsed = Number(trimmed);
  return parsed <= MAX_SORT_ORDER ? parsed : null;
}

function validateName(value: string): string {
  const name = value.trim();
  if (!name) return "Vui lòng nhập tên nhóm món.";
  if (name.length > MAX_NAME_LENGTH) return `Tên nhóm món tối đa ${MAX_NAME_LENGTH} ký tự.`;
  return "";
}

interface CategoryRowProps {
  category: MenuCategory;
  busy: boolean;
  disabled: boolean;
  onSave: (category: MenuCategory, patch: MenuCategoryUpdate) => void;
  onToggle: (category: MenuCategory) => void;
}

function CategoryRow({ category, busy, disabled, onSave, onToggle }: CategoryRowProps) {
  const [name, setName] = useState(category.name);
  const [sortOrder, setSortOrder] = useState(String(category.sort_order));
  const [touched, setTouched] = useState(false);

  const nameError = validateName(name);
  const parsedOrder = parseSortOrder(sortOrder);
  const orderError = parsedOrder === null ? `Thứ tự là số nguyên từ 0 đến ${MAX_SORT_ORDER.toLocaleString("vi-VN")}.` : "";
  const changed = name.trim() !== category.name || parsedOrder !== category.sort_order;

  function save() {
    setTouched(true);
    if (nameError || orderError || !changed || parsedOrder === null) return;
    const patch: MenuCategoryUpdate = {};
    if (name.trim() !== category.name) patch.name = name.trim();
    if (parsedOrder !== category.sort_order) patch.sort_order = parsedOrder;
    onSave(category, patch);
  }

  return (
    <li className="nova-admin-row">
      <div className="nova-field">
        <label className="nova-visually-hidden" htmlFor={`category-name-${category.id}`}>Tên nhóm</label>
        <input
          id={`category-name-${category.id}`}
          value={name}
          maxLength={MAX_NAME_LENGTH + 20}
          aria-invalid={touched && Boolean(nameError)}
          disabled={disabled || busy}
          onChange={(event) => setName(event.target.value)}
        />
        {touched && nameError ? <p className="nova-field-error">{nameError}</p> : null}
      </div>
      <div className="nova-field">
        <label className="nova-visually-hidden" htmlFor={`category-order-${category.id}`}>Thứ tự</label>
        <input
          id={`category-order-${category.id}`}
          inputMode="numeric"
          value={sortOrder}
          aria-invalid={touched && Boolean(orderError)}
          disabled={disabled || busy}
          onChange={(event) => setSortOrder(event.target.value)}
        />
        {touched && orderError ? <p className="nova-field-error">{orderError}</p> : null}
      </div>
      <StatusBadge status={category.is_active ? "READY" : "UNAVAILABLE"} label={category.is_active ? "Đang bật" : "Đã tắt"} />
      <div className="nova-row-actions">
        <Button
          variant="secondary"
          type="button"
          accessibleLabel={`Lưu nhóm món ${category.name}`}
          busy={busy}
          busyLabel="Đang lưu…"
          disabled={disabled || !changed}
          onClick={save}
        >
          Lưu
        </Button>
        <Button
          variant={category.is_active ? "danger-outline" : "secondary"}
          type="button"
          accessibleLabel={`${category.is_active ? "Tắt" : "Bật"} nhóm món ${category.name}`}
          disabled={disabled || busy}
          onClick={() => onToggle(category)}
        >
          {category.is_active ? "Tắt nhóm" : "Bật nhóm"}
        </Button>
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
  const [newOrder, setNewOrder] = useState("");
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
  const nextSortOrder = useMemo(
    () => Math.min(MAX_SORT_ORDER, categories.reduce((max, category) => Math.max(max, category.sort_order), -1) + 1),
    [categories],
  );

  const newNameError = validateName(newName);
  const newOrderValue = newOrder.trim() === "" ? nextSortOrder : parseSortOrder(newOrder);
  const newOrderError = newOrderValue === null ? `Thứ tự là số nguyên từ 0 đến ${MAX_SORT_ORDER.toLocaleString("vi-VN")}.` : "";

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
      setToast({ message: adminErrorMessage(mutationError, CATEGORY_ERRORS), type: "error" });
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
    if (newNameError || newOrderError || newOrderValue === null || creating) return;
    setCreating(true);
    try {
      await runMutation("create", async () => {
        await createCategory({ name: newName.trim(), sort_order: newOrderValue, is_active: true }, createIdempotencyKey());
        setNewName("");
        setNewOrder("");
        setCreateSubmitted(false);
        return `Đã thêm nhóm ${newName.trim()}.`;
      });
    } finally {
      setCreating(false);
    }
  }

  function saveCategory(category: MenuCategory, patch: MenuCategoryUpdate) {
    void runMutation(`save:${category.id}`, async () => {
      await updateCategory(category.id, patch, createIdempotencyKey());
      return `Đã lưu nhóm ${patch.name ?? category.name}.`;
    });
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
                <div className="nova-field">
                  <label htmlFor="nova-new-category-order">Thứ tự</label>
                  <input
                    id="nova-new-category-order"
                    inputMode="numeric"
                    value={newOrder}
                    placeholder={String(nextSortOrder)}
                    aria-invalid={createSubmitted && Boolean(newOrderError)}
                    disabled={creating}
                    onChange={(event) => setNewOrder(event.target.value)}
                  />
                  {createSubmitted && newOrderError ? <p className="nova-field-error">{newOrderError}</p> : null}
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
                  <span>Tên nhóm</span><span>Thứ tự</span><span>Trạng thái</span><span />
                </div>
                <ul className="nova-admin-list">
                  {categories.map((category) => (
                    <CategoryRow
                      key={`${category.id}:${category.name}:${category.sort_order}:${String(category.is_active)}`}
                      category={category}
                      busy={busyIds.has(`save:${category.id}`)}
                      disabled={creating}
                      onSave={saveCategory}
                      onToggle={toggleCategory}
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
      {toast ? <Toast {...toast} onClose={() => setToast(null)} /> : null}
    </AppShell>
  );
}
