/** Gửi hàng đợi lên server theo đúng thứ tự (specs/009 pha B). */
import { getAuth } from "../auth/storage";
import { loadEntries, loadMap, OUTBOX_EVENT, requestBody, resolveTmp, saveOutbox, type OutboxEntry } from "./outbox";

/** Gửi 1 request thật; lỗi ném đối tượng có `status` (0 = mạng) và `message`. */
export type Sender = (method: OutboxEntry["method"], path: string, body: unknown, idempotencyKey: string) => Promise<unknown>;

export type FlushResult = "done" | "retry" | "auth";

function errorStatus(error: unknown): number {
  return typeof error === "object" && error !== null && typeof (error as { status?: unknown }).status === "number"
    ? (error as { status: number }).status
    : 0;
}

type Update = Pick<OutboxEntry, "status" | "error"> | "sent";

/**
 * Ghi kết quả theo khóa vào bản hàng đợi MỚI NHẤT: trong lúc chờ mạng, màn hình có thể vừa thêm hoặc
 * sửa mục, không được ghi đè bằng bản đọc lúc bắt đầu.
 */
function commit(updates: Map<string, Update>, map: Record<string, string>): void {
  const next = loadEntries()
    .filter((entry) => updates.get(entry.key) !== "sent")
    .map((entry) => {
      const update = updates.get(entry.key);
      return update && update !== "sent" ? { ...entry, ...update } : entry;
    });
  saveOutbox(next, { ...loadMap(), ...map });
}

/**
 * Lỗi mạng/5xx: dừng cả vòng, thử lại sau (cùng Idempotency-Key nên không ghi trùng).
 * Lỗi 4xx: mục đó thành "failed"; mục phía sau dùng mã tạm của nó thành "blocked"; mục độc lập vẫn gửi.
 */
export async function flushOutbox(send: Sender): Promise<FlushResult> {
  const map = loadMap();
  const updates = new Map<string, Update>();

  for (const snapshot of loadEntries()) {
    // Đọc lại từng mục ngay trước khi gửi: món còn chờ có thể vừa được sửa tại chỗ.
    const entry = loadEntries().find((candidate) => candidate.key === snapshot.key);
    if (!entry || entry.status === "failed") continue;
    const path = resolveTmp(entry.path, map);
    const body = resolveTmp(JSON.stringify(requestBody(entry) ?? null), map);
    if (path.unresolved.length || body.unresolved.length) {
      updates.set(entry.key, { status: "blocked", error: "Chờ xử lý thao tác phía trước (mở bàn hoặc tạo đơn chưa gửi được)." });
      continue;
    }
    try {
      const response = await send(entry.method, path.text, JSON.parse(body.text) ?? undefined, entry.key);
      if (entry.creates) {
        const id = typeof response === "object" && response !== null ? (response as { id?: unknown }).id : undefined;
        if (typeof id === "string") map[entry.creates] = id;
      }
      updates.set(entry.key, "sent");
      commit(updates, map);
    } catch (error) {
      const status = errorStatus(error);
      if (status === 0 || status >= 500) {
        commit(updates, map);
        return "retry";
      }
      if (status === 401) {
        commit(updates, map);
        return "auth";
      }
      updates.set(entry.key, { status: "failed", error: error instanceof Error ? error.message : "Máy chủ từ chối thao tác." });
    }
  }
  commit(updates, map);
  return "done";
}

const BACKOFF_MS = [2_000, 4_000, 8_000, 30_000];

/** Chạy nền: khi có mạng lại, khi có mục mới, và 15 giây một lần nếu còn mục chờ. */
export function startOutboxSync(send: Sender): void {
  let running = false;
  let attempt = 0;
  let retryTimer: number | undefined;

  async function run() {
    // Sự kiện phát ra trong lúc đang gửi (kể cả do chính vòng này lưu) thì bỏ qua; mục mới thêm
    // trong lúc đó vẫn "pending" nên được gửi ở vòng kế tiếp ngay bên dưới.
    // Phiên hết hạn: chờ đăng nhập lại (ReloginDialog phát OUTBOX_EVENT khi xong), không gửi để nhận 401.
    const auth = getAuth();
    if (running || !navigator.onLine || !auth || auth.expiresAt <= Date.now()) return;
    // Mục "blocked" cũng chạy lại: người dùng có thể vừa gắn nó vào phiên đang có.
    if (!loadEntries().some((entry) => entry.status !== "failed")) return;
    running = true;
    window.clearTimeout(retryTimer);
    let result: FlushResult;
    try {
      result = await flushOutbox(send);
    } finally {
      running = false;
    }
    if (result === "retry") {
      retryTimer = window.setTimeout(() => void run(), BACKOFF_MS[Math.min(attempt, BACKOFF_MS.length - 1)]);
      attempt += 1;
      return;
    }
    attempt = 0;
    if (result === "done" && loadEntries().some((entry) => entry.status === "pending")) void run();
  }

  window.addEventListener("online", () => void run());
  window.addEventListener(OUTBOX_EVENT, () => void run());
  window.setInterval(() => void run(), 15_000);
  void run();
}
