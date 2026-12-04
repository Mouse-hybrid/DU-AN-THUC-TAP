import type { StaffOut, TokenResponse } from "../api/types";

const AUTH_KEY = "pos_auth";
const PERMISSIONS_KEY = "pos_permissions";
const FLASH_KEY = "nova_flash";

export interface StoredAuth {
  accessToken: TokenResponse["access_token"];
  expiresAt: number;
  staff: StaffOut;
}

export interface FlashMessage {
  message: string;
  type: "success" | "error" | "info";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export function saveAuth(response: TokenResponse): StoredAuth {
  const auth: StoredAuth = {
    accessToken: response.access_token,
    expiresAt: Date.now() + response.expires_in_minutes * 60_000,
    staff: response.staff,
  };
  localStorage.setItem(AUTH_KEY, JSON.stringify(auth));
  return auth;
}

export function getAuth(): StoredAuth | null {
  const raw = localStorage.getItem(AUTH_KEY);
  if (!raw) return null;

  try {
    const parsed: unknown = JSON.parse(raw);
    if (
      !isRecord(parsed) ||
      typeof parsed.accessToken !== "string" ||
      typeof parsed.expiresAt !== "number" ||
      !isRecord(parsed.staff) ||
      typeof parsed.staff.role !== "string"
    ) {
      clearAuth();
      return null;
    }
    if (parsed.expiresAt <= Date.now() || parsed.accessToken === revokedToken) {
      // Còn thao tác chờ gửi: giữ người đang dùng ở màn hiện tại, hỏi đăng nhập lại đúng tài khoản này.
      // expiresAt 0 để bộ gửi hàng đợi (offline/sync.ts) dừng tới khi đăng nhập lại.
      if (askRelogin(parsed as unknown as StoredAuth)) return { ...(parsed as unknown as StoredAuth), expiresAt: 0 };
      clearAuth();
      return null;
    }
    return parsed as unknown as StoredAuth;
  } catch {
    clearAuth();
    return null;
  }
}

/** Khóa hàng đợi mất mạng (offline/outbox.ts) của một nhân viên. */
export function outboxKey(kind: "q" | "map", staffId: string): string {
  return `nova.outbox.${kind}.${staffId}`;
}

export const RELOGIN_EVENT = "nova-relogin";
let revokedToken: string | null = null;

/**
 * Phiên hết hạn hoặc bị server từ chối (401) mà nhân viên còn thao tác chờ gửi: báo hộp thoại đăng nhập
 * lại (ReloginDialog) thay vì đưa về màn đăng nhập, để không mất màn đang dùng. Trả true nếu đã báo.
 */
export function askRelogin(auth: StoredAuth | null = readStoredAuth()): boolean {
  if (!auth) return false;
  try {
    const queued: unknown = JSON.parse(localStorage.getItem(outboxKey("q", auth.staff.id)) ?? "[]");
    if (!Array.isArray(queued) || queued.length === 0) return false;
  } catch {
    return false;
  }
  // Token bị server từ chối (401 khi chưa hết hạn): nhớ trong bộ nhớ, không ghi lại token vào localStorage.
  revokedToken = auth.accessToken;
  // getAuth chạy cả trong lúc render: báo sau, để hộp thoại không cập nhật state giữa lúc component khác render.
  window.setTimeout(() => window.dispatchEvent(new Event(RELOGIN_EVENT)), 0);
  return true;
}

function readStoredAuth(): StoredAuth | null {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(AUTH_KEY) ?? "null");
    return isRecord(parsed) && isRecord(parsed.staff) && typeof parsed.staff.id === "string" ? (parsed as unknown as StoredAuth) : null;
  } catch {
    return null;
  }
}

/** Cập nhật họ tên đang lưu khi quản lý tự sửa tên mình, để thanh trên cùng không hiển thị tên cũ. */
export function updateStoredFullName(fullName: string): void {
  const auth = getAuth();
  if (!auth) return;
  localStorage.setItem(AUTH_KEY, JSON.stringify({ ...auth, staff: { ...auth.staff, full_name: fullName } }));
}

export function clearAuth(): void {
  localStorage.removeItem(AUTH_KEY);
  localStorage.removeItem(PERMISSIONS_KEY);
  // Bản lưu API (service worker, vite.config.ts) là dữ liệu của người vừa đăng xuất.
  if ("caches" in window) void caches.delete("nova-api");
}

/**
 * Bản sao quyền lấy từ GET /auth/me, gắn với access token để phiên đăng nhập khác không dùng nhầm.
 * Chỉ để màn hình không nhấp nháy khi mở trang; nguồn đúng vẫn là backend và luôn được gọi lại.
 */
export function getCachedPermissions(accessToken: string): string[] | null {
  try {
    const raw = localStorage.getItem(PERMISSIONS_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (
      !isRecord(parsed) ||
      parsed.token !== accessToken ||
      !Array.isArray(parsed.permissions) ||
      !parsed.permissions.every((code) => typeof code === "string")
    ) {
      return null;
    }
    return parsed.permissions as string[];
  } catch {
    return null;
  }
}

export function saveCachedPermissions(accessToken: string, permissions: readonly string[]): void {
  try {
    localStorage.setItem(PERMISSIONS_KEY, JSON.stringify({ token: accessToken, permissions }));
  } catch {
    // Bộ nhớ trình duyệt đầy hoặc bị chặn: bỏ qua, lần mở trang sau vẫn gọi lại /auth/me.
  }
}

export function getHomePath(role: string): "/kitchen" | "/tables" | "/cashier" {
  if (role === "KITCHEN") return "/kitchen";
  return role === "CASHIER" && isPosMode(role) ? "/cashier" : "/tables";
}

const UI_MODE_KEY = "nova.uiMode";

/** Chế độ POS (không menu trái, nút lớn ở dưới): mặc định bật cho nhân viên ca, tắt cho quản lý. Lưu theo máy. */
export function isPosMode(role: string | undefined): boolean {
  const saved = localStorage.getItem(UI_MODE_KEY);
  return saved ? saved === "pos" : role !== "SUPERVISOR";
}

export function setPosMode(on: boolean): void {
  localStorage.setItem(UI_MODE_KEY, on ? "pos" : "admin");
}

export function setFlash(message: string, type: FlashMessage["type"] = "info"): void {
  sessionStorage.setItem(FLASH_KEY, JSON.stringify({ message, type } satisfies FlashMessage));
}

export function consumeFlash(): FlashMessage | null {
  const raw = sessionStorage.getItem(FLASH_KEY);
  if (!raw) return null;
  sessionStorage.removeItem(FLASH_KEY);
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed) || typeof parsed.message !== "string") return null;
    const type = parsed.type;
    if (type !== "success" && type !== "error" && type !== "info") return null;
    return { message: parsed.message, type };
  } catch {
    return null;
  }
}

export function redirectToLogin(message = "Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại."): never {
  clearAuth();
  setFlash(message, "error");
  window.location.assign(window.location.pathname.startsWith("/kitchen") ? "/login?area=kitchen" : "/login");
  throw new Error("AUTH_REDIRECT");
}
