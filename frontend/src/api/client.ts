import { getAuth, askRelogin, redirectToLogin } from "../auth/storage";
import { enqueue, fallbackGet, hasQueued, isQueueable, OutboxConflict, overlayGet, resolveTmp, synthGet } from "../offline/outbox";
import { createIdempotencyKey } from "../utils/idempotency";

const configuredBaseUrl = import.meta.env.VITE_API_BASE_URL?.trim();
export const API_BASE_URL = (configuredBaseUrl || "/api/v1").replace(/\/+$/, "");

const MUTATION_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/** Phát ra khi backend trả 403: bộ quyền (src/auth/permissions.tsx) nghe sự kiện này để gọi lại /auth/me. */
export const FORBIDDEN_EVENT = "nova:forbidden";

/** Mã máy ổn định (lưu trên trình duyệt) gửi kèm mọi thao tác, để backend ghi "máy nào sửa đơn" vào lịch sử phiên bản. */
function deviceId(): string | null {
  try {
    let id = window.localStorage.getItem("nova-device-id");
    if (!id) {
      id = `web-${createIdempotencyKey().replace(/-/g, "").slice(0, 16)}`;
      window.localStorage.setItem("nova-device-id", id);
    }
    return id;
  } catch {
    return null;
  }
}
const REQUEST_TIMEOUT_MS = 12_000;

type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

interface RequestOptions<TBody> {
  method?: HttpMethod;
  body?: TBody;
  auth?: boolean;
  idempotencyKey?: string;
  /** Header thêm, ví dụ X-Approval-Token (mã duyệt bằng PIN). */
  headers?: Record<string, string>;
  /** true: 401 là "sai thông tin nhập" (vd PIN người duyệt), không đá người dùng về trang đăng nhập. */
  keepSessionOn401?: boolean;
  /** Hủy request khi màn hình không cần kết quả nữa (vd người dùng vừa đổi bộ lọc). */
  signal?: AbortSignal | undefined;
  /** true: lỗi mạng thì không tự gửi lại; nơi gọi đọc lại dữ liệu từ máy chủ trước (QA-LAY-016). */
  noRetry?: boolean;
}

/** Request bị hủy chủ động (đổi bộ lọc, rời màn hình): người gọi bỏ qua, không báo lỗi. */
export class RequestCancelled extends Error {
  constructor() {
    super("Request cancelled");
    this.name = "RequestCancelled";
  }
}

export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    /** Câu lỗi server trả trong `detail` (dạng chuỗi), nếu có. `message` của 409 luôn là câu
     * chung, nên chỗ nào muốn báo đúng lý do (vd "Bàn B3 chỉ có 2 chỗ…") thì đọc trường này. */
    public readonly serverDetail?: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

function serverDetail(payload: unknown): string | undefined {
  if (isRecord(payload) && typeof payload.detail === "string" && payload.detail.trim()) return payload.detail.trim();
  // 409 lệch phiên bản đơn: detail là { message, current_version }.
  if (isRecord(payload) && isRecord(payload.detail) && typeof payload.detail.message === "string" && payload.detail.message.trim()) {
    return payload.detail.message.trim();
  }
  return undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function fieldLabel(field: string): string {
  const labels: Record<string, string> = {
    username: "Tên đăng nhập",
    password: "Mật khẩu",
    guest_count: "Số khách",
    table_id: "Bàn",
    items: "Danh sách món",
    menu_item_id: "Món",
    quantity: "Số lượng",
    note: "Ghi chú",
    name: "Tên",
    price: "Giá bán",
    category_id: "Nhóm món",
    station_id: "Trạm bếp",
    sort_order: "Thứ tự",
    q: "Từ khóa tìm kiếm",
    full_name: "Họ tên",
    role: "Vai trò",
    new_password: "Mật khẩu mới",
    current_password: "Mật khẩu hiện tại",
  };
  return labels[field] ?? field;
}

function validationMessage(message: string): string {
  const normalized = message.trim();
  if (normalized === "Field required") return "không được để trống";
  if (normalized === "Input should be a valid integer") return "phải là số nguyên hợp lệ";
  if (normalized.includes("greater than or equal to 1")) return "phải lớn hơn hoặc bằng 1";
  if (normalized.includes("less than or equal to 100")) return "phải nhỏ hơn hoặc bằng 100";
  if (normalized.includes("greater than 0")) return "phải lớn hơn 0";
  if (normalized.includes("greater than or equal to 0")) return "không được âm";
  if (normalized.includes("less than or equal to 10000")) return "phải nhỏ hơn hoặc bằng 10.000";
  if (normalized.includes("at least 1 character")) return "không được để trống";
  if (normalized.includes("at least 3 characters")) return "tối thiểu 3 ký tự";
  if (normalized.includes("at least 8 characters")) return "tối thiểu 8 ký tự";
  if (normalized.includes("at most 100 characters")) return "tối đa 100 ký tự";
  if (normalized.includes("should match pattern")) return "chỉ gồm chữ không dấu, số, dấu chấm, gạch dưới và gạch ngang";
  if (normalized.includes("at most 255 characters")) return "tối đa 255 ký tự";
  if (normalized.includes("valid decimal") || normalized.includes("valid number")) return "phải là số hợp lệ";
  if (normalized.includes("valid UUID")) return "không hợp lệ";
  return normalized;
}

function parseValidationDetail(detail: unknown[]): string {
  const messages = detail.flatMap((item) => {
    if (!isRecord(item) || typeof item.msg !== "string") return [];
    const loc = Array.isArray(item.loc) ? item.loc : [];
    const field = [...loc].reverse().find((part): part is string => typeof part === "string" && part !== "body");
    const message = validationMessage(item.msg);
    return field ? [`${fieldLabel(field)}: ${message}`] : [message];
  });
  return messages.length > 0 ? messages.join(". ") : "Dữ liệu gửi lên chưa hợp lệ.";
}

function errorMessage(payload: unknown, status: number): string {
  if (status === 401) return "Tên đăng nhập hoặc mật khẩu không đúng.";
  if (status === 403) return "Bạn không có quyền thực hiện thao tác này.";
  if (status === 409) return "Dữ liệu đã thay đổi hoặc thao tác bị trùng. Vui lòng tải lại.";
  if (status >= 500) return "Máy chủ đang gặp sự cố. Vui lòng thử lại sau.";

  if (isRecord(payload)) {
    if (Array.isArray(payload.detail)) return parseValidationDetail(payload.detail);
    if (typeof payload.detail === "string" && payload.detail.trim()) return payload.detail;
  }

  if (status === 422) return "Dữ liệu gửi lên chưa hợp lệ.";
  return "Không thể hoàn tất yêu cầu. Vui lòng thử lại.";
}

async function readPayload(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!text) return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

/** Lần cuối đọc được dữ liệu từ máy chủ; khi mất mạng, service worker trả bản lưu từ lúc này. */
export const LAST_ONLINE_KEY = "nova.lastOnlineAt";

async function fetchOnce<TResponse, TBody>(path: string, options: RequestOptions<TBody>): Promise<TResponse> {
  const method = options.method ?? "GET";
  // GET vẫn chạy khi mất mạng: service worker (vite.config.ts) trả bản lưu gần nhất.
  if (!navigator.onLine && method !== "GET") throw new ApiError("Đang ngoại tuyến. Thao tác này cần có mạng.", 0);

  const needsAuth = options.auth !== false;
  const headers = new Headers({ Accept: "application/json" });
  if (options.body !== undefined) headers.set("Content-Type", "application/json");
  for (const [name, value] of Object.entries(options.headers ?? {})) headers.set(name, value);
  if (MUTATION_METHODS.has(method)) {
    const device = deviceId();
    if (device) headers.set("X-Device-Id", device);
  }

  if (needsAuth) {
    const auth = getAuth();
    if (!auth) redirectToLogin();
    headers.set("Authorization", `Bearer ${auth.accessToken}`);
  }

  if (MUTATION_METHODS.has(method)) {
    if (!options.idempotencyKey) throw new Error("Mutation request requires an Idempotency-Key");
    headers.set("Idempotency-Key", options.idempotencyKey);
  }

  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  const cancel = () => controller.abort();
  options.signal?.addEventListener("abort", cancel);
  try {
    const requestInit: RequestInit = {
      method,
      headers,
      signal: controller.signal,
    };
    if (options.body !== undefined) requestInit.body = JSON.stringify(options.body);
    const response = await fetch(`${API_BASE_URL}${path}`, requestInit);
    const payload = await readPayload(response);
    if (!response.ok) {
      if (response.status === 401 && options.keepSessionOn401) {
        throw new ApiError(serverDetail(payload) ?? "Sai tài khoản hoặc PIN.", 401, serverDetail(payload));
      }
      if (response.status === 401 && needsAuth) {
        if (askRelogin()) throw new ApiError("Phiên đăng nhập đã hết hạn. Đăng nhập lại để tiếp tục.", 401);
        redirectToLogin();
      }
      // Quyền có thể vừa bị quản lý đổi. /auth/me không tự phát để tránh vòng lặp.
      if (response.status === 403 && needsAuth && path !== "/auth/me") window.dispatchEvent(new Event(FORBIDDEN_EVENT));
      throw new ApiError(errorMessage(payload, response.status), response.status, serverDetail(payload));
    }
    if (method === "GET" && navigator.onLine) localStorage.setItem(LAST_ONLINE_KEY, String(Date.now()));
    return payload as TResponse;
  } finally {
    window.clearTimeout(timer);
    options.signal?.removeEventListener("abort", cancel);
  }
}

/**
 * Mọi request của màn hình đi qua đây (specs/009):
 * - GET: chồng các thao tác đang chờ lên dữ liệu; GET tới đơn tạo lúc mất mạng thì dựng từ hàng đợi.
 * - Thao tác phục vụ cơ bản: mất mạng, đang còn hàng đợi, hoặc gửi lỗi mạng -> xếp hàng, trả kết quả tạm.
 * - Thao tác khác trỏ tới đơn chưa đồng bộ: báo cần chờ.
 */
export async function apiRequest<TResponse, TBody = never>(
  path: string,
  options: RequestOptions<TBody> = {},
): Promise<TResponse> {
  const method = options.method ?? "GET";
  const resolved = resolveTmp(path);
  if (method === "GET") {
    if (resolved.unresolved.length) {
      const local = synthGet(path);
      if (local === undefined) throw new ApiError("Không tìm thấy dữ liệu đang chờ gửi.", 404);
      return local as TResponse;
    }
    try {
      return overlayGet(resolved.text, await requestDirect<TResponse, TBody>(resolved.text, options));
    } catch (error) {
      const local = error instanceof ApiError && error.status === 0 ? fallbackGet(resolved.text) : undefined;
      if (local !== undefined) return local as TResponse;
      throw error;
    }
  }

  const queueable = options.auth !== false && isQueueable(method, path, options.body);
  const bodyHasTmp = resolveTmp(JSON.stringify(options.body ?? null)).unresolved.length > 0;
  const queue = () => {
    try {
      return enqueue(method, path, options.body, options.idempotencyKey ?? createIdempotencyKey()) as TResponse;
    } catch (error) {
      if (error instanceof OutboxConflict) throw new ApiError(error.message, 409);
      throw error;
    }
  };
  if (queueable && (!navigator.onLine || hasQueued() || resolved.unresolved.length || bodyHasTmp)) return queue();
  if (resolved.unresolved.length || bodyHasTmp) {
    throw new ApiError("Đơn này còn chờ gửi lên máy chủ. Chờ đồng bộ xong rồi thử lại.", 409);
  }
  try {
    return await requestDirect<TResponse, TBody>(resolved.text, options);
  } catch (error) {
    // Có thể server đã nhận: xếp hàng với cùng Idempotency-Key, gửi lại không bị ghi trùng.
    if (queueable && error instanceof ApiError && error.status === 0 && options.idempotencyKey) return queue();
    throw error;
  }
}

/** Dùng cho bộ gửi hàng đợi (offline/sync.ts): gửi thẳng, không xếp hàng lại. */
export function sendQueued(method: "POST" | "PATCH" | "DELETE", path: string, body: unknown, idempotencyKey: string): Promise<unknown> {
  return requestDirect<unknown, unknown>(path, { method, body: body ?? undefined, idempotencyKey });
}

async function requestDirect<TResponse, TBody>(
  path: string,
  options: RequestOptions<TBody>,
): Promise<TResponse> {
  let lastError: unknown;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (options.signal?.aborted) throw new RequestCancelled();
    try {
      return await fetchOnce<TResponse, TBody>(path, options);
    } catch (error) {
      if (options.signal?.aborted) throw new RequestCancelled();
      lastError = error;
      const retryable = !(error instanceof ApiError) || error.status === 0;
      if (!retryable || attempt === 1 || !navigator.onLine || options.noRetry) break;
    }
  }

  if (lastError instanceof ApiError) throw lastError;
  if (lastError instanceof DOMException && lastError.name === "AbortError") {
    throw new ApiError("Máy chủ phản hồi quá chậm. Vui lòng thử lại.", 0);
  }
  throw new ApiError("Không thể kết nối máy chủ. Vui lòng thử lại.", 0);
}

export function getErrorMessage(error: unknown): string {
  return error instanceof ApiError ? error.message : "Đã có lỗi xảy ra. Vui lòng thử lại.";
}

export interface DownloadResult {
  blob: Blob;
  filename: string | null;
  /** Backend cắt bớt dòng (header X-Truncated: true). */
  truncated: boolean;
}

/** GET trả file (CSV...). Thời gian chờ dài hơn request JSON thông thường. */
export async function apiDownload(path: string): Promise<DownloadResult> {
  if (!navigator.onLine) throw new ApiError("Đang ngoại tuyến. Vui lòng kiểm tra kết nối mạng.", 0);
  const auth = getAuth();
  if (!auth) redirectToLogin();
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 60_000);
  try {
    const response = await fetch(`${API_BASE_URL}${path}`, {
      headers: { Authorization: `Bearer ${auth.accessToken}` },
      signal: controller.signal,
    });
    if (!response.ok) {
      if (response.status === 401) redirectToLogin();
      if (response.status === 403) window.dispatchEvent(new Event(FORBIDDEN_EVENT));
      const failed = await readPayload(response);
      throw new ApiError(errorMessage(failed, response.status), response.status, serverDetail(failed));
    }
    const disposition = response.headers.get("Content-Disposition") ?? "";
    const match = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(disposition);
    return {
      blob: await response.blob(),
      filename: match?.[1] ? decodeURIComponent(match[1]) : null,
      truncated: response.headers.get("X-Truncated") === "true",
    };
  } catch (error) {
    if (error instanceof ApiError) throw error;
    if (error instanceof DOMException && error.name === "AbortError") {
      throw new ApiError("Máy chủ phản hồi quá chậm. Vui lòng thử lại.", 0);
    }
    throw new ApiError("Không thể kết nối máy chủ. Vui lòng thử lại.", 0);
  } finally {
    window.clearTimeout(timer);
  }
}
