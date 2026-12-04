import { Link } from "react-router-dom";
import type { KitchenQueueResponse } from "../api/kitchen";
import { parseApiTimestamp } from "../utils/format";
import { PRIORITY_LABELS, SLA_LABELS, cookHint, etaLabel, ticketCode } from "../utils/kds";
import { Button } from "./Button";
import { Icon } from "./Icon";
import { MenuThumb } from "./MenuThumb";
import { StatusBadge } from "./StatusBadge";

export type KdsAction = "start" | "ready" | null;
type KitchenQueueEntry = KitchenQueueResponse[number];

interface KdsTicketProps {
  entry: KitchenQueueEntry;
  stationName: string;
  action: KdsAction;
  busy: boolean;
  canAct: boolean;
  onAction: (entry: KitchenQueueEntry) => void;
}

function formatMinutes(minutes: number): string {
  return minutes < 60 ? `${minutes}p` : `${Math.floor(minutes / 60)}g ${minutes % 60}p`;
}

function waitDuration(entry: KitchenQueueEntry): string {
  // Món đang nấu: ưu tiên số phút do API tính (cùng nguồn với sla_status).
  if (entry.item_status !== "READY" && entry.status === "IN_PROGRESS" && typeof entry.elapsed_minutes === "number") {
    return formatMinutes(Math.max(0, Math.floor(entry.elapsed_minutes)));
  }
  const source = entry.item_status === "READY"
    ? entry.done_at
    : entry.status === "QUEUED"
      ? entry.queued_at
      : (entry.started_at ?? entry.queued_at);
  const startedAt = parseApiTimestamp(source);
  if (startedAt === null) return "—";
  return formatMinutes(Math.max(0, Math.floor((Date.now() - startedAt) / 60_000)));
}

function currentCookHint(entry: KitchenQueueEntry) {
  return cookHint(entry, Date.now());
}

export function KdsTicket({ entry, stationName, action, busy, canAct, onAction }: KdsTicketProps) {
  const actionLabel = action === "start" ? "Bắt đầu nấu" : "Món xong";

  const waited = waitDuration(entry);
  const hint = currentCookHint(entry);
  const batched = (entry.batch_count ?? 1) >= 2;
  const priority = PRIORITY_LABELS[entry.priority ?? "NORMAL"];
  const eta = entry.item_status === "READY" ? null : etaLabel(entry.eta_at);
  return (
    <article className={`nova-kds-ticket nova-kds-ticket--${entry.sla_status.toLowerCase()}${batched ? " nova-kds-ticket--batch" : ""}`}>
      <header className="nova-kds-ticket-header">
        <div className="nova-kds-ticket-id">
          <strong className="nova-kds-table"><span className="nova-visually-hidden">Bàn </span>{entry.table_code}</strong>
          <span className="nova-kds-order-code">#{ticketCode(entry.table_code, entry.order_id)}</span>
          {priority ? (
            <span className={`nova-kds-priority nova-kds-priority--${(entry.priority ?? "").toLowerCase()}`} data-testid="kds-priority">
              {priority}
            </span>
          ) : null}
        </div>
        <div className="nova-kds-ticket-status">
          {/* API chỉ tính tiến độ cho món đang nấu; món chưa nấu luôn là NORMAL nên không gắn nhãn "Đúng tiến độ". */}
          {entry.status === "IN_PROGRESS" ? <StatusBadge status={entry.sla_status} label={SLA_LABELS[entry.sla_status] ?? entry.sla_status} /> : null}
          <span className="nova-kds-timer">
            <Icon name="clock" />
            <span className="nova-visually-hidden">{entry.item_status === "READY" ? "Đã chờ lấy " : "Thời gian chờ "}</span>
            {waited}
          </span>
        </div>
      </header>

      <div className="nova-kds-item">
        <MenuThumb name={entry.menu_item_name} src={entry.image_url} className="nova-kds-thumb" />
        <div className="nova-kds-item-copy">
          <h2>{entry.quantity}× {entry.menu_item_name}</h2>
          <p className="nova-kds-prep">
            ≈ {entry.prep_minutes ?? 10}p
            {hint ? <span className={`nova-kds-cook nova-kds-cook--${hint.now ? "now" : "later"}`}>{hint.label}</span> : null}
            {eta ? <span className="nova-kds-eta" data-testid="kds-eta">{eta}</span> : null}
          </p>
          {batched ? (
            <p className="nova-kds-batch">
              Gom {entry.batch_quantity ?? entry.quantity} phần · {entry.batch_count} phiếu
              {entry.batch_tables && entry.batch_tables.length > 0 ? ` · bàn ${entry.batch_tables.join(", ")}` : ""}
            </p>
          ) : null}
          {entry.modifiers.length > 0 ? (
            <p className="nova-kds-modifiers">{entry.modifiers.map((modifier) => modifier.option_name).join(", ")}</p>
          ) : null}
          {entry.note ? <p className="nova-kds-note"><strong>Ghi chú:</strong> {entry.note}</p> : null}
        </div>
      </div>

      <div className="nova-kds-ticket-footer">
        <div className="nova-kds-footer-meta">
          <p className="nova-kds-station">Trạm: {stationName}</p>
          <Link
            className="nova-kds-detail-link"
            to={`/kitchen/orders/${encodeURIComponent(entry.order_id)}/items/${encodeURIComponent(entry.order_item_id)}`}
            aria-label={`Chi tiết ${entry.menu_item_name} bàn ${entry.table_code}`}
          >
            Chi tiết
            <Icon name="chevron-right" />
          </Link>
        </div>
        {action && canAct ? (
          <Button
            variant="primary"
            type="button"
            className="nova-kds-action"
            accessibleLabel={`${actionLabel} ${entry.menu_item_name} bàn ${entry.table_code}`}
            busy={busy}
            needsNetwork
            busyLabel="Đang cập nhật…"
            onClick={() => onAction(entry)}
          >
            {actionLabel}
          </Button>
        ) : null}
      </div>
    </article>
  );
}
