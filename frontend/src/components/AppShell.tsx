import { useState, type ReactNode } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { usePermissions, type PermissionCode } from "../auth/permissions";
import { clearAuth, getAuth, isPosMode, setPosMode } from "../auth/storage";
import { loadEntries } from "../offline/outbox";
import { useOnline } from "../offline/useOnline";
import { initialsOf, roleLabel } from "../utils/roleLabels";
import { Icon } from "./Icon";
import { ReadyNotifier, ReadySoundToggle } from "./ReadyNotifier";

interface AppShellProps {
  children: ReactNode;
  topbar?: ReactNode;
}

interface NavItem {
  to: string;
  prefix: string;
  label: string;
  glyph?: string;
  icon?: string;
}

/** Mục điều hướng theo quyền của backend (GET /auth/me). Riêng Bàn và Lịch sử là khu phục vụ nên vẫn ẩn với tài khoản bếp. */
function navItemsFor(role: string | undefined, can: (code: PermissionCode) => boolean): NavItem[] {
  const items: NavItem[] = [];
  if (can("SERVE_FOOD") || can("VIEW_KDS") || can("PROCESS_PAYMENT")) {
    items.push({ to: "/dashboard", prefix: "/dashboard", label: "Tổng quan", icon: "layout-dashboard" });
  }
  if (role !== "KITCHEN") {
    items.push({ to: "/tables", prefix: "/tables", label: "Bàn", icon: "armchair" });
    if (can("PROCESS_PAYMENT")) items.push({ to: "/cashier", prefix: "/cashier", label: "Thu ngân", icon: "banknote" });
    items.push({ to: "/history", prefix: "/history", label: "Lịch sử", icon: "history" });
  }
  if (can("VIEW_KDS")) items.push({ to: "/kitchen", prefix: "/kitchen", label: "Bếp", icon: "chef-hat" });
  if (can("VIEW_KDS")) items.push({ to: "/kitchen/expeditor", prefix: "/kitchen/expeditor", label: "Điều phối", icon: "check" });
  if (can("MENU_WRITE")) items.push({ to: "/admin/menu/categories", prefix: "/admin/menu", label: "Thực đơn", icon: "utensils" });
  if (can("MENU_WRITE")) items.push({ to: "/admin/stations", prefix: "/admin/stations", label: "Trạm bếp", icon: "map-pin" });
  if (can("STAFF_MANAGE")) {
    items.push(
      { to: "/admin/staff", prefix: "/admin/staff", label: "Nhân viên", icon: "users" },
      { to: "/admin/roles", prefix: "/admin/roles", label: "Vai trò", icon: "shield-check" },
    );
  }
  if (can("LOYALTY_MANAGE")) items.push({ to: "/admin/members", prefix: "/admin/members", label: "Hội viên", icon: "user-round" });
  if (can("LOYALTY_MANAGE")) items.push({ to: "/admin/loyalty", prefix: "/admin/loyalty", label: "Tích điểm", icon: "sparkles" });
  if (can("AUDIT_READ")) items.push({ to: "/admin/audit-logs", prefix: "/admin/audit-logs", label: "Nhật ký", icon: "scroll-text" });
  if (can("TABLE_LAYOUT_MANAGE")) items.push({ to: "/admin/layout", prefix: "/admin/layout", label: "Sơ đồ nhà hàng", icon: "map" });
  if (can("OUTLET_SETTINGS")) items.push({ to: "/admin/settings", prefix: "/admin/settings", label: "Cài đặt", icon: "key-round" });
  return items;
}

/** Chế độ POS chỉ giữ các màn làm việc trong ca, hiện thành thanh nút lớn ở dưới. */
const POS_PREFIXES = new Set(["/dashboard", "/tables", "/cashier", "/kitchen", "/history"]);

export function AppShell({ children, topbar }: AppShellProps) {
  const auth = getAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const { can } = usePermissions();
  const [pos, setPos] = useState(() => isPosMode(auth?.staff.role));
  const allItems = navItemsFor(auth?.staff.role, can);
  const navItems = pos ? allItems.filter((item) => POS_PREFIXES.has(item.prefix)) : allItems;

  const online = useOnline();
  const adminOffline = !online && location.pathname.startsWith("/admin");

  function toggleMode() {
    setPosMode(!pos);
    setPos(!pos);
  }
  const onProfile = location.pathname.startsWith("/profile");
  // Prefix dài nhất thắng: /kitchen/expeditor là "Điều phối", không phải "Bếp".
  const activeItem = onProfile
    ? undefined
    : navItems
        .filter((item) => location.pathname.startsWith(item.prefix))
        .sort((a, b) => b.prefix.length - a.prefix.length)[0] ?? navItems[0];
  const home = activeItem?.to ?? navItems[0]?.to ?? "/tables";
  // Báo món sẵn sàng cho người phục vụ món (không cho bếp, không hiện trên màn bếp).
  const showReadyNotices = can("SERVE_FOOD") && auth?.staff.role !== "KITCHEN" && !location.pathname.startsWith("/kitchen");

  function logout() {
    const waiting = loadEntries().length;
    if (waiting > 0 && !window.confirm(`Còn ${waiting} thao tác lúc mất mạng chưa gửi. Chúng nằm chờ tới khi bạn đăng nhập lại trên máy này. Vẫn đăng xuất?`)) return;
    clearAuth();
    navigate(location.pathname.startsWith("/kitchen") ? "/login?area=kitchen" : "/login", { replace: true });
  }

  return (
    <div className={`nova-app-shell${pos ? ` nova-app-shell--pos${navItems.length < 2 ? " nova-app-shell--pos-solo" : ""}` : ""}`}>
      <aside className="nova-sidebar" aria-label="Điều hướng chính">
        <Link className="nova-brand-lockup nova-brand-lockup--compact" to={home} aria-label="NOVA POS">
          <span className="nova-brand-mark" aria-hidden="true">N</span>
          <span>NOVA POS</span>
        </Link>
        <nav className="nova-nav">
          {navItems.map((item) => {
            const active = item === activeItem;
            return (
              <Link
                key={item.to}
                className={`nova-nav-item${active ? " nova-nav-item--active" : ""}`}
                to={item.to}
                aria-current={active ? "page" : undefined}
              >
                {item.icon ? <Icon name={item.icon} /> : <span aria-hidden="true">{item.glyph}</span>}
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>
        <p className="nova-sidebar-footer">Phiên bản thử nghiệm</p>
      </aside>

      <div className="nova-app-main">
        <header className="nova-topbar">
          {topbar}
          <div className="nova-user-actions">
            {showReadyNotices ? <ReadySoundToggle /> : null}
            {auth?.staff.role !== "KITCHEN" ? (
              <button className="nova-button nova-button--secondary nova-mode-toggle" type="button" onClick={toggleMode}>
                <Icon name={pos ? "layout-dashboard" : "armchair"} />
                <span>{pos ? "Giao diện quản lý" : "Chế độ POS"}</span>
              </button>
            ) : null}
            <Link
              className={`nova-user-chip${onProfile ? " nova-user-chip--active" : ""}`}
              to="/profile"
              title="Hồ sơ của tôi"
              aria-current={onProfile ? "page" : undefined}
            >
              <span className="nova-user-avatar" aria-hidden="true">{initialsOf(auth?.staff.full_name)}</span>
              <span className="nova-user-chip-role">{roleLabel(auth?.staff.role) || auth?.staff.full_name}</span>
              <span className="nova-visually-hidden">{auth?.staff.full_name} · Hồ sơ của tôi</span>
            </Link>
            <button className="nova-icon-button" type="button" onClick={logout} aria-label="Đăng xuất">
              <Icon name="log-out" />
            </button>
          </div>
        </header>
        {/* Màn quản trị không xếp hàng khi mất mạng: khóa mọi nút/ô nhập một lần thay vì đánh dấu từng nút.
            Luôn có fieldset để mất/có mạng không dựng lại trang (giữ chữ đang nhập). */}
        <fieldset className="nova-offline-lock" disabled={adminOffline}>
          {adminOffline ? <legend className="nova-offline-lock-note">Cần có mạng để thay đổi ở màn quản trị.</legend> : null}
          {children}
        </fieldset>
      </div>
      {showReadyNotices ? <ReadyNotifier /> : null}
    </div>
  );
}
