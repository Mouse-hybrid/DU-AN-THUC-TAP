import { type ReactNode, useEffect, useState } from "react";
import type { components } from "../api/schema";
import { useOnline } from "../offline/useOnline";
import { formatVnd } from "../utils/format";
import { Button } from "./Button";
import { MenuThumb } from "./MenuThumb";
import { QuantityStepper } from "./QuantityStepper";
import { StatusBadge } from "./StatusBadge";
import { PRIORITY_OPTIONS } from "../utils/kds";

type OrderItem = components["schemas"]["OrderItemDetailOut"];

const PRIORITY_CHANGEABLE = new Set(["CREATED", "SENT", "ACCEPTED", "PREPARING"]);

interface OrderLineItemProps {
  item: OrderItem;
  editable: boolean;
  updating?: boolean;
  removing?: boolean;
  onUpdate: (item: OrderItem, quantity: number, note: string | null) => void;
  onRemove: (item: OrderItem) => void;
  /** Có thì hiện ô chọn mức ưu tiên cho món chưa phục vụ (VIP, dị ứng, gấp). */
  onPriority?: (item: OrderItem, priority: "NORMAL" | "VIP" | "ALLERGY" | "RUSH") => void;
  /** Nút thao tác theo trạng thái món (ví dụ Lấy món), đặt cùng hàng với thành tiền. */
  actions?: ReactNode;
}

export function OrderLineItem({ item, editable, updating = false, removing = false, onUpdate, onRemove, onPriority, actions }: OrderLineItemProps) {
  const [note, setNote] = useState(item.note ?? "");
  const online = useOnline();

  // Chỉ reset ghi chú khi ghi chú trên server đổi; đổi số lượng không được xóa chữ đang gõ.
  useEffect(() => {
    setNote(item.note ?? "");
  }, [item.id, item.note]);

  const changed = note.trim() !== (item.note ?? "");
  const canPrioritize = Boolean(onPriority) && PRIORITY_CHANGEABLE.has(item.status);
  const priority = item.priority ?? "NORMAL";
  const priorityLabel = PRIORITY_OPTIONS.find((option) => option.value === priority)?.label;
  // Ưu tiên + ghi chú gập lại để đơn nhiều món vẫn ngắn, nút Gửi bếp không bị đẩy xa (phản hồi waiter 07/12).
  const [detailsOpen, setDetailsOpen] = useState(false);
  const hasDetails = canPrioritize || editable;
  const summary = [priority !== "NORMAL" ? priorityLabel : null, item.note].filter(Boolean).join(" · ");

  return (
    <article className={`nova-order-line${item.status === "VOIDED" ? " nova-order-line--voided" : ""}${hasDetails ? "" : " nova-order-line--readonly"}`}>
      <div className="nova-order-line-heading">
        <div className="nova-order-line-name">
          <MenuThumb name={item.menu_item_name} src={item.image_url} className="nova-order-line-thumb" />
          <div>
            <h3>{item.menu_item_name}</h3>
            <p>{formatVnd(item.unit_price)} / món</p>
            {(item.modifiers ?? []).length > 0 ? (
              <p className="nova-order-line-mods" data-testid="line-modifiers">
                {(item.modifiers ?? []).map((m) => m.option_name).join(", ")}
              </p>
            ) : null}
            {summary ? <p className="nova-order-line-mods">{summary}</p> : null}
          </div>
        </div>
        <div className="nova-order-line-badges">
          {item.source === "QR" ? <span className="nova-qr-badge" data-testid="qr-badge">Khách gọi QR</span> : null}
          <StatusBadge status={item.status} />
        </div>
      </div>
      <div className="nova-order-line-footer">
        {editable ? (
          <>
            <QuantityStepper
              value={item.quantity}
              min={1}
              label={`số lượng ${item.menu_item_name}`}
              disabled={updating || removing}
              onChange={(next) => onUpdate(item, next, item.note ?? null)}
            />
            <Button
              variant="danger"
              type="button"
              className="nova-order-line-remove"
              accessibleLabel={`Xóa ${item.menu_item_name} khỏi đơn`}
              busy={removing}
              disabled={updating}
              onClick={() => onRemove(item)}
            >
              Xóa
            </Button>
          </>
        ) : (
          <span className="nova-order-line-readonly">SL <strong>{item.quantity}</strong></span>
        )}
        {actions}
        <strong className="nova-order-line-total">{formatVnd(item.line_total)}</strong>
      </div>
      {hasDetails ? (
        <button
          type="button"
          className="nova-order-line-toggle"
          aria-expanded={detailsOpen}
          onClick={() => setDetailsOpen((open) => !open)}
        >
          {detailsOpen ? "Ẩn ghi chú, ưu tiên" : editable ? "Ghi chú, ưu tiên" : "Đổi ưu tiên"}
        </button>
      ) : null}
      {detailsOpen && canPrioritize && onPriority ? (
        <label className="nova-order-note nova-order-priority">
          <span>Ưu tiên bếp</span>
          <select
            value={priority}
            disabled={updating || removing || !online}
            title={online ? undefined : "Cần có mạng"}
            aria-label={`Mức ưu tiên ${item.menu_item_name}${online ? "" : " (cần có mạng)"}`}
            onChange={(event) => onPriority(item, event.target.value as "NORMAL" | "VIP" | "ALLERGY" | "RUSH")}
          >
            {PRIORITY_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
          </select>
        </label>
      ) : null}
      {detailsOpen && editable ? (
        <div className="nova-order-line-note-row">
          <label className="nova-order-note">
            <span>Ghi chú</span>
            <input
              value={note}
              maxLength={500}
              disabled={updating || removing}
              onChange={(event) => setNote(event.target.value)}
            />
          </label>
          <Button
            variant="secondary"
            type="button"
            accessibleLabel={`Cập nhật ${item.menu_item_name}`}
            busy={updating}
            disabled={!changed || removing}
            onClick={() => onUpdate(item, item.quantity, note.trim() || null)}
          >
            Lưu ghi chú
          </Button>
        </div>
      ) : null}
    </article>
  );
}
