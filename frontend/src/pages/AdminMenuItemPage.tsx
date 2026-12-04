import { type FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { listStations, type KitchenStationResponse } from "../api/kitchen";
import {
  createMenuItem,
  listCategories,
  listMenu,
  updateMenuItem,
  type MenuCategory,
  type MenuItem,
  type MenuItemUpdate,
} from "../api/menu";
import { setFlash } from "../auth/storage";
import { AppShell } from "../components/AppShell";
import { Button } from "../components/Button";
import { Icon } from "../components/Icon";
import { MenuThumb } from "../components/MenuThumb";
import { ModifierAdminSection } from "../components/ModifierAdminSection";
import { StateCard } from "../components/StateCard";
import { adminErrorMessage } from "../utils/errorMessages";
import { formatVnd } from "../utils/format";
import { createIdempotencyKey } from "../utils/idempotency";

type MenuCourse = "STARTER" | "MAIN" | "DESSERT";

const MAX_NAME_LENGTH = 255;
const ITEM_ERRORS = {
  notFound: "Không tìm thấy món, nhóm món hoặc trạm bếp. Có thể dữ liệu đã thay đổi, hãy tải lại trang.",
  conflict: "Dữ liệu món đã thay đổi. Hãy tải lại trang rồi thử lại.",
};
/** Khớp IMAGE_URL_PATTERN của backend: https:// hoặc đường dẫn bắt đầu bằng "/". */
const IMAGE_URL_RE = /^(https:\/\/|\/)[^\s"'<>]*$/;

/** API: giá > 0, tối đa 12 chữ số trong đó 2 số lẻ. Chấp nhận dấu "," hoặc "." làm dấu thập phân. */
function parsePrice(value: string): { normalized: string | null; error: string } {
  const trimmed = value.trim();
  if (!trimmed) return { normalized: null, error: "Vui lòng nhập giá bán." };
  if (!/^\d{1,10}([.,]\d{1,2})?$/.test(trimmed)) {
    return { normalized: null, error: "Giá bán phải là số, tối đa 2 chữ số thập phân." };
  }
  const normalized = trimmed.replace(",", ".");
  if (Number(normalized) <= 0) return { normalized: null, error: "Giá bán phải lớn hơn 0." };
  return { normalized, error: "" };
}

function priceToInput(price: string): string {
  const amount = Number(price);
  return Number.isFinite(amount) ? String(amount) : price;
}

function samePrice(left: string, right: string): boolean {
  return Number(left) === Number(right);
}

export function AdminMenuItemPage() {
  const { id: itemId } = useParams<{ id: string }>();
  const isEdit = Boolean(itemId);
  const navigate = useNavigate();
  const [categories, setCategories] = useState<MenuCategory[]>([]);
  const [stations, setStations] = useState<KitchenStationResponse>([]);
  const [original, setOriginal] = useState<MenuItem | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "error" | "missing">("loading");
  const [loadError, setLoadError] = useState("");
  const [name, setName] = useState("");
  const [price, setPrice] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [stationId, setStationId] = useState("");
  const [isAvailable, setIsAvailable] = useState(true);
  const [prepMinutes, setPrepMinutes] = useState("10");
  const [course, setCourse] = useState<MenuCourse>("MAIN");
  const [imageUrl, setImageUrl] = useState("");
  const [description, setDescription] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [alert, setAlert] = useState("");
  const submitInFlight = useRef(false);

  const load = useCallback(async () => {
    setState("loading");
    setLoadError("");
    try {
      const [nextCategories, nextStations, nextItems] = await Promise.all([
        listCategories(false),
        listStations(),
        itemId ? listMenu({ available_only: false }) : Promise.resolve(null),
      ]);
      setCategories(nextCategories);
      setStations(nextStations);
      if (itemId) {
        const found = nextItems?.find((item) => item.id === itemId);
        if (!found) {
          setState("missing");
          return;
        }
        setOriginal(found);
        setName(found.name);
        setPrice(priceToInput(found.price));
        setCategoryId(found.category_id ?? "");
        setStationId(found.station_id ?? "");
        setIsAvailable(found.is_available);
        setPrepMinutes(String(found.prep_minutes ?? 10));
        setCourse((found.course ?? "MAIN") as MenuCourse);
        setImageUrl(found.image_url ?? "");
        setDescription(found.description ?? "");
      }
      setState("ready");
    } catch (error) {
      setLoadError(adminErrorMessage(error, ITEM_ERRORS));
      setState("error");
    }
  }, [itemId]);

  useEffect(() => {
    document.title = `${isEdit ? "Sửa món" : "Thêm món"} · NOVA POS`;
    void load();
  }, [isEdit, load]);

  const categoryOptions = useMemo(
    () => categories.filter((category) => category.is_active || category.id === original?.category_id),
    [categories, original],
  );
  const stationOptions = useMemo(
    () => stations.filter((station) => station.is_active || station.id === original?.station_id),
    [stations, original],
  );

  const trimmedName = name.trim();
  const nameError = !trimmedName
    ? "Vui lòng nhập tên món."
    : trimmedName.length > MAX_NAME_LENGTH ? `Tên món tối đa ${MAX_NAME_LENGTH} ký tự.` : "";
  const parsedPrice = parsePrice(price);
  const prepValue = Number(prepMinutes.trim());
  const prepError = /^\d{1,3}$/.test(prepMinutes.trim()) && prepValue >= 1 && prepValue <= 240
    ? "" : "Thời gian chế biến từ 1 đến 240 phút.";
  const trimmedImage = imageUrl.trim();
  const imageError = !trimmedImage || (trimmedImage.length <= 500 && IMAGE_URL_RE.test(trimmedImage))
    ? "" : "Link ảnh phải bắt đầu bằng https:// hoặc /, không có dấu cách, tối đa 500 ký tự.";
  const trimmedDescription = description.trim();
  const descriptionError = trimmedDescription.length > 1000 ? "Mô tả tối đa 1000 ký tự." : "";

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitted(true);
    setAlert("");
    if (nameError || prepError || imageError || descriptionError || parsedPrice.error || parsedPrice.normalized === null || submitInFlight.current) return;
    if (!navigator.onLine) {
      setAlert("Bạn đang ngoại tuyến. Thao tác chưa được gửi.");
      return;
    }

    const nextCategory = categoryId || null;
    const nextStation = stationId || null;
    let patch: MenuItemUpdate | null = null;
    if (original) {
      patch = {};
      if (trimmedName !== original.name) patch.name = trimmedName;
      if (!samePrice(parsedPrice.normalized, original.price)) patch.price = parsedPrice.normalized;
      if (nextCategory !== original.category_id) patch.category_id = nextCategory;
      if (nextStation !== original.station_id) patch.station_id = nextStation;
      if (isAvailable !== original.is_available) patch.is_available = isAvailable;
      if (prepValue !== original.prep_minutes) patch.prep_minutes = prepValue;
      if (course !== (original.course ?? "MAIN")) patch.course = course;
      if ((trimmedImage || null) !== (original.image_url ?? null)) patch.image_url = trimmedImage || null;
      if ((trimmedDescription || null) !== (original.description ?? null)) patch.description = trimmedDescription || null;
      if (Object.keys(patch).length === 0) {
        setAlert("Chưa có thay đổi nào để lưu.");
        return;
      }
    }

    submitInFlight.current = true;
    setBusy(true);
    try {
      const key = createIdempotencyKey();
      if (original && patch) {
        await updateMenuItem(original.id, patch, key);
        setFlash(`Đã lưu món ${trimmedName}.`, "success");
      } else {
        await createMenuItem(
          { name: trimmedName, price: parsedPrice.normalized, category_id: nextCategory, station_id: nextStation, is_available: isAvailable, prep_minutes: prepValue, course, image_url: trimmedImage || null, description: trimmedDescription || null },
          key,
        );
        setFlash(`Đã thêm món ${trimmedName}.`, "success");
      }
      navigate("/admin/menu/categories", { replace: true });
    } catch (error) {
      // Giữ nguyên dữ liệu đang nhập để người dùng sửa và gửi lại.
      setAlert(adminErrorMessage(error, ITEM_ERRORS));
    } finally {
      submitInFlight.current = false;
      setBusy(false);
    }
  }

  const categoryName = categories.find((category) => category.id === categoryId)?.name;
  const previewPrice = parsedPrice.normalized ? formatVnd(parsedPrice.normalized) : "—";

  return (
    <AppShell
      topbar={
        <Link className="nova-back-link" to="/admin/menu/categories">
          <Icon name="chevron-left" />
          Quay lại thực đơn
        </Link>
      }
    >
      <main className="nova-content">
        <div className="nova-page-toolbar nova-item-header">
          <div className="nova-page-heading">
            <p className="nova-eyebrow">{isEdit ? "Chỉnh sửa món" : "Quản trị · Thực đơn"}</p>
            <h1>{isEdit ? (original?.name ?? "Sửa món") : "Thêm món"}</h1>
            <p>{categoryName ?? "Chưa gán nhóm"}</p>
          </div>
          {state === "ready" ? (
            <div className="nova-toolbar-actions">
              <Button
                variant="secondary"
                type="button"
                accessibleLabel={isAvailable ? "Tạm ẩn món khỏi POS" : "Hiện lại món trên POS"}
                disabled={busy}
                onClick={() => setIsAvailable((current) => !current)}
              >
                <Icon name={isAvailable ? "eye-off" : "eye"} />
                {isAvailable ? "Ẩn món" : "Hiện món"}
              </Button>
              <Button variant="primary" type="submit" form="nova-item-form" accessibleLabel={isEdit ? "Lưu thay đổi món" : "Thêm món mới"} busy={busy} busyLabel="Đang lưu…">
                {isEdit ? "Lưu thay đổi" : "Thêm món"}
              </Button>
            </div>
          ) : null}
        </div>

        {state === "loading" ? <StateCard kind="loading" title="Đang tải dữ liệu" message="Vui lòng chờ trong giây lát." /> : null}
        {state === "error" ? <StateCard kind="error" title="Không thể tải dữ liệu" message={loadError} onRetry={() => void load()} /> : null}
        {state === "missing" ? <StateCard kind="empty" title="Không tìm thấy món" message="Món này không còn trong thực đơn. Hãy quay lại danh sách và chọn lại." /> : null}

        {state === "ready" ? (
          <div className="nova-item-layout">
            <form id="nova-item-form" className="nova-admin-section nova-item-form" noValidate onSubmit={(event) => void handleSubmit(event)}>
              {alert ? <div className="nova-alert nova-item-span" role="alert">{alert}</div> : null}

              <div className="nova-item-photo nova-item-span">
                <MenuThumb name={trimmedName || "?"} src={imageError ? null : trimmedImage} className="nova-item-photo-tile" />
                <div className="nova-field">
                  <label htmlFor="nova-item-image">Link ảnh món</label>
                  <input
                    id="nova-item-image"
                    value={imageUrl}
                    autoComplete="off"
                    inputMode="url"
                    placeholder="https://… (để trống thì hiện chữ cái đầu)"
                    aria-invalid={submitted && Boolean(imageError)}
                    disabled={busy}
                    onChange={(event) => setImageUrl(event.target.value)}
                  />
                  {submitted && imageError ? <p className="nova-field-error">{imageError}</p> : null}
                </div>
              </div>

              <div className="nova-field nova-item-span">
                <label htmlFor="nova-item-name">Tên món</label>
                <input
                  id="nova-item-name"
                  value={name}
                  autoComplete="off"
                  aria-invalid={submitted && Boolean(nameError)}
                  disabled={busy}
                  onChange={(event) => setName(event.target.value)}
                />
                {submitted && nameError ? <p className="nova-field-error">{nameError}</p> : null}
              </div>

              <div className="nova-field">
                <label htmlFor="nova-item-category">Danh mục</label>
                <select id="nova-item-category" value={categoryId} disabled={busy} onChange={(event) => setCategoryId(event.target.value)}>
                  <option value="">Chưa gán nhóm</option>
                  {categoryOptions.map((category) => (
                    <option key={category.id} value={category.id}>{category.name}{category.is_active ? "" : " (đã tắt)"}</option>
                  ))}
                </select>
              </div>

              <div className="nova-field">
                <label htmlFor="nova-item-price">Giá bán (₫)</label>
                <input
                  id="nova-item-price"
                  inputMode="decimal"
                  value={price}
                  autoComplete="off"
                  aria-invalid={submitted && Boolean(parsedPrice.error)}
                  disabled={busy}
                  onChange={(event) => setPrice(event.target.value)}
                />
                {submitted && parsedPrice.error ? <p className="nova-field-error">{parsedPrice.error}</p> : null}
                {parsedPrice.normalized ? <p className="nova-field-hint">Hiển thị: {formatVnd(parsedPrice.normalized)}</p> : null}
              </div>

              <div className="nova-field">
                <span className="nova-field-label">Thuế VAT</span>
                <p className="nova-field-hint">Tính chung cho cả nhà hàng, đổi ở <Link to="/admin/settings">Cài đặt</Link>.</p>
              </div>

              <div className="nova-field">
                <label htmlFor="nova-item-prep">Thời gian chế biến (phút)</label>
                <input
                  id="nova-item-prep"
                  inputMode="numeric"
                  value={prepMinutes}
                  disabled={busy}
                  placeholder="Phút"
                  aria-invalid={submitted && Boolean(prepError)}
                  onChange={(event) => setPrepMinutes(event.target.value)}
                />
                {submitted && prepError ? <p className="nova-field-error">{prepError}</p> : null}
              </div>

              <div className="nova-field nova-item-span">
                <label htmlFor="nova-item-course">Thứ tự ra món</label>
                <select id="nova-item-course" value={course} disabled={busy} onChange={(event) => setCourse(event.target.value as MenuCourse)}>
                  <option value="STARTER">Khai vị, đồ uống — ra trước, bếp làm ngay</option>
                  <option value="MAIN">Món chính — ra cùng lúc với món chính khác</option>
                  <option value="DESSERT">Tráng miệng — làm sau khi món chính xong</option>
                </select>
              </div>

              <div className="nova-field nova-item-span">
                <label htmlFor="nova-item-station">Trạm bếp</label>
                <select id="nova-item-station" value={stationId} disabled={busy} onChange={(event) => setStationId(event.target.value)}>
                  <option value="">Chưa gán trạm</option>
                  {stationOptions.map((station) => (
                    <option key={station.id} value={station.id}>{station.name}{station.is_active ? "" : " (ngừng dùng)"}</option>
                  ))}
                </select>
              </div>

              <div className="nova-field nova-item-span">
                <label htmlFor="nova-item-desc">Mô tả ngắn</label>
                <input
                  id="nova-item-desc"
                  value={description}
                  maxLength={1000}
                  disabled={busy}
                  placeholder="Mô tả hiển thị trên POS và QR"
                  onChange={(event) => setDescription(event.target.value)}
                />
                {submitted && descriptionError ? <p className="nova-field-error">{descriptionError}</p> : null}
              </div>

              <label className="nova-switch-field nova-item-span" htmlFor="nova-item-available">
                <input
                  id="nova-item-available"
                  className="nova-switch-input"
                  type="checkbox"
                  checked={isAvailable}
                  disabled={busy}
                  onChange={(event) => setIsAvailable(event.target.checked)}
                />
                <span>Cho phép bán</span>
              </label>
            </form>

            <aside className="nova-item-side">
              <section className="nova-admin-section" aria-label="Xem trước trên POS">
                <h2>Xem trước trên POS</h2>
                <p className="nova-item-side-note">Thẻ món như nhân viên thấy.</p>
                <div className={`nova-item-preview${isAvailable ? "" : " nova-item-preview--off"}`}>
                  <MenuThumb name={trimmedName || "?"} src={imageError ? null : trimmedImage} className="nova-menu-row-thumb" />
                  <strong>{trimmedName || "Tên món"}</strong>
                  <span className="nova-item-preview-price">{previewPrice}</span>
                  <span className="nova-button nova-button--primary nova-item-preview-action" aria-hidden="true">{isAvailable ? "Thêm món" : "Hết món"}</span>
                </div>
              </section>
              {itemId ? <ModifierAdminSection itemId={itemId} /> : (
                <section className="nova-admin-section"><h2>Size và topping</h2><p className="nova-item-side-note">Lưu món trước, rồi mở lại để thêm size/topping.</p></section>
              )}
              <section className="nova-admin-section" aria-label="Giá vốn và lợi nhuận">
                <h2>Giá vốn &amp; lợi nhuận <span className="nova-api-badge">GIAI ĐOẠN SAU</span></h2>
                <p className="nova-item-side-note">Cần công thức món và kho (làm ở giai đoạn sau) mới tính được giá vốn và lợi nhuận gộp.</p>
              </section>
            </aside>
          </div>
        ) : null}
      </main>
    </AppShell>
  );
}
