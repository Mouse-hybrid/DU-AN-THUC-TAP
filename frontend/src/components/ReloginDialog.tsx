import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { apiRequest, getErrorMessage } from "../api/client";
import type { LoginRequest, LoginResponse } from "../api/types";
import { clearAuth, getAuth, outboxKey, RELOGIN_EVENT, saveAuth } from "../auth/storage";
import { OUTBOX_EVENT } from "../offline/outbox";
import { createIdempotencyKey } from "../utils/idempotency";
import { FormDialog } from "./FormDialog";
import { PasswordField } from "./PasswordField";

function queuedCount(staffId: string): number {
  try {
    const queued: unknown = JSON.parse(localStorage.getItem(outboxKey("q", staffId)) ?? "[]");
    return Array.isArray(queued) ? queued.length : 0;
  } catch {
    return 0;
  }
}

/**
 * Phiên hết hạn khi còn thao tác chờ gửi (specs/009 T009): hỏi mật khẩu của đúng nhân viên đó ngay tại màn
 * đang dùng. Đăng nhập xong thì bộ gửi hàng đợi chạy tiếp. Muốn đổi người thì ra màn đăng nhập; hàng đợi
 * vẫn nằm trên máy, chờ người đó đăng nhập lại.
 */
export function ReloginDialog() {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const show = () => setOpen(true);
    window.addEventListener(RELOGIN_EVENT, show);
    return () => window.removeEventListener(RELOGIN_EVENT, show);
  }, []);

  const staff = getAuth()?.staff;
  if (!open || !staff) return null;

  async function submit() {
    if (!staff || !password) {
      setError("Nhập mật khẩu để đăng nhập lại.");
      return;
    }
    if (!navigator.onLine) {
      setError("Đang mất mạng. Có mạng lại thì đăng nhập; thao tác chờ gửi vẫn giữ trên máy.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const response = await apiRequest<LoginResponse, LoginRequest>("/auth/login", {
        method: "POST",
        body: { username: staff.username, password },
        auth: false,
        idempotencyKey: createIdempotencyKey(),
      });
      if (response.staff.id !== staff.id) {
        setError("Tài khoản không khớp với người đang có thao tác chờ gửi.");
        return;
      }
      saveAuth(response);
      setPassword("");
      setOpen(false);
      window.dispatchEvent(new Event(OUTBOX_EVENT));
    } catch (loginError) {
      setError(getErrorMessage(loginError));
    } finally {
      setBusy(false);
    }
  }

  function switchAccount() {
    clearAuth();
    setOpen(false);
    navigate("/login", { replace: true });
  }

  const count = queuedCount(staff.id);
  return (
    <FormDialog
      title="Đăng nhập lại để gửi tiếp"
      titleId="nova-relogin-title"
      busy={busy}
      onCancel={switchAccount}
      onSubmit={() => void submit()}
      submitLabel="Đăng nhập lại"
      error={error}
    >
      <p>
        Phiên đăng nhập của <strong>{staff.full_name}</strong> ({staff.username}) đã hết hạn.
        {count > 0 ? ` Còn ${count} thao tác chờ gửi lên máy chủ.` : ""} Nhập lại mật khẩu để gửi tiếp, màn hình đang dùng được giữ nguyên.
      </p>
      <PasswordField id="nova-relogin-password" label="Mật khẩu" value={password} onChange={setPassword} autoComplete="current-password" disabled={busy} autoFocus />
      <p className="nova-field-hint">Bấm Hủy để đăng nhập tài khoản khác. Thao tác chờ gửi vẫn giữ trên máy tới khi {staff.full_name} đăng nhập lại.</p>
    </FormDialog>
  );
}
