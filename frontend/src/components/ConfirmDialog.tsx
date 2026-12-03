import { useEffect, type ReactNode } from "react";
import { Button } from "./Button";
import { useDialogFocus } from "./useDialogFocus";

interface ConfirmDialogProps {
  title: string;
  children: ReactNode;
  confirmLabel: string;
  /** "danger" cho thao tác hủy/xóa. */
  variant?: "primary" | "danger";
  busy?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

export function ConfirmDialog({
  title,
  children,
  confirmLabel,
  variant = "primary",
  busy = false,
  onCancel,
  onConfirm,
}: ConfirmDialogProps) {
  const dialogRef = useDialogFocus<HTMLElement>();
  // Esc = bấm "Hủy", giống FormDialog; đang gửi thì bỏ qua.
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && !busy) onCancel();
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [busy, onCancel]);
  return (
    <div className="nova-dialog-backdrop" role="presentation">
      <section ref={dialogRef} tabIndex={-1} className="nova-confirm-dialog" role="dialog" aria-modal="true" aria-labelledby="nova-confirm-title">
        <h2 id="nova-confirm-title">{title}</h2>
        <div>{children}</div>
        <div className="nova-confirm-actions">
          <Button variant="secondary" type="button" accessibleLabel="Hủy thao tác" disabled={busy} onClick={onCancel}>Hủy</Button>
          <Button variant={variant} type="button" accessibleLabel={confirmLabel} busy={busy} onClick={onConfirm}>{confirmLabel}</Button>
        </div>
      </section>
    </div>
  );
}
