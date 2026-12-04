import { useRef, useState } from "react";
import { ApiError } from "../api/client";
import { requestApproval, type ApprovalAction } from "../api/approval";
import { FormDialog } from "./FormDialog";

interface ApprovalDialogProps {
  action: ApprovalAction;
  entityId: string;
  /** Mô tả thao tác đang cần duyệt, ví dụ "Hủy món Phở bò". */
  summary: string;
  onApproved: (token: string) => void;
  onCancel: () => void;
}

function approvalError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 401) return "Sai tài khoản hoặc PIN.";
    if (error.status === 403) return error.serverDetail ?? "Người duyệt không có quyền duyệt thao tác này.";
    if (error.status === 409) return error.serverDetail ?? "Người duyệt chưa đặt PIN. Nhờ họ đặt PIN ở màn Hồ sơ.";
    if (error.status === 423) return error.serverDetail ?? "PIN của người duyệt đang bị khóa. Thử lại sau hoặc nhờ quản lý mở khóa.";
    if (error.status === 422) return "Thao tác này không hỗ trợ duyệt bằng PIN.";
    if (error.status >= 500) return "Máy chủ đang gặp sự cố. Vui lòng thử lại sau.";
    if (error.status === 0) return error.message;
  }
  return "Không xin được mã duyệt. Vui lòng thử lại.";
}

/** Hộp để quản lý nhập tên đăng nhập + PIN ngay trên máy của người làm thao tác (không cần đăng xuất). */
export function ApprovalDialog({ action, entityId, summary, onApproved, onCancel }: ApprovalDialogProps) {
  const [username, setUsername] = useState("");
  const [pin, setPin] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const running = useRef(false);
  const valid = username.trim().length > 0 && /^\d{6}$/.test(pin);

  async function submit() {
    if (running.current || !valid) return;
    running.current = true;
    setBusy(true);
    setError("");
    try {
      const grant = await requestApproval({ action, entity_id: entityId, approver_username: username.trim(), pin });
      onApproved(grant.approval_token);
    } catch (requestError) {
      setPin("");
      setError(approvalError(requestError));
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  return (
    <FormDialog
      title="Cần quản lý duyệt"
      titleId="nova-approval-title"
      busy={busy}
      onCancel={onCancel}
      onSubmit={() => void submit()}
      submitLabel="Duyệt"
      submitDisabled={!valid}
      needsNetwork
      error={error}
    >
      <p>{summary}</p>
      <div className="nova-field">
        <label htmlFor="nova-approver-username">Tên đăng nhập người duyệt</label>
        <input id="nova-approver-username" type="text" autoComplete="off" value={username} disabled={busy} onChange={(event) => setUsername(event.target.value)} />
      </div>
      <div className="nova-field">
        <label htmlFor="nova-approver-pin">PIN 6 số</label>
        <input
          id="nova-approver-pin"
          type="password"
          inputMode="numeric"
          autoComplete="off"
          maxLength={6}
          value={pin}
          disabled={busy}
          onChange={(event) => setPin(event.target.value.replace(/\D/g, ""))}
        />
      </div>
      <p className="nova-readonly-note">Mã duyệt chỉ dùng được một lần, trong 60 giây.</p>
    </FormDialog>
  );
}
