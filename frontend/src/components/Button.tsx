import type { ButtonHTMLAttributes, ReactNode } from "react";
import { useOnline } from "../offline/useOnline";

interface ButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "disabled"> {
  /** "danger-outline": bật/tắt, khóa (đổi được lại); "danger" đặc chỉ dành cho xóa/hủy. */
  variant: "primary" | "secondary" | "danger" | "danger-outline";
  busy?: boolean;
  disabled?: boolean;
  accessibleLabel: string;
  busyLabel?: string;
  /** Thao tác không xếp hàng được khi mất mạng (specs/009 T008): mất mạng thì mờ và ghi "Cần có mạng". */
  needsNetwork?: boolean;
  children: ReactNode;
}

export function Button({
  variant,
  busy = false,
  disabled = false,
  accessibleLabel,
  busyLabel = "Đang xử lý…",
  needsNetwork = false,
  children,
  className = "",
  ...buttonProps
}: ButtonProps) {
  const online = useOnline();
  const blocked = needsNetwork && !online;
  const classes = `nova-button nova-button--${variant}${blocked ? " nova-button--offline" : ""}${className ? ` ${className}` : ""}`;

  return (
    <button
      {...buttonProps}
      className={classes}
      disabled={disabled || busy || blocked}
      aria-label={blocked ? `${accessibleLabel} (cần có mạng)` : accessibleLabel}
      aria-busy={busy}
    >
      {busy ? <span className="nova-spinner" aria-hidden="true" /> : null}
      <span>{busy ? busyLabel : children}</span>
      {blocked ? <small className="nova-needs-network" aria-hidden="true">Cần có mạng</small> : null}
    </button>
  );
}
