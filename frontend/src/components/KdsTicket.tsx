import { Link } from "react-router-dom";
import type { KitchenQueueResponse } from "../api/kitchen";
import { parseApiTimestamp } from "../utils/format";
import { PRIORITY_LABELS, SLA_LABELS, cookHint, etaLabel, ticketCode } from "../utils/kds";
import { Button } from "./Button";
import { Icon } from "./Icon";
import { MenuThumb } from "./MenuThumb";
import { StatusBadge } from "./StatusBadge";

type KitchenQueueEntry = KitchenQueueResponse[number];

interface KdsTicketProps {
  /** Các món cùng một bàn (có thể thuộc nhiều đơn) trong bộ lọc hiện tại. */
  entries: KitchenQueueEntry[];
  stationNames: ReadonlyMap<string, string>;
  /** Có thì hiện nút "Món xong" cho cả bàn (07/12: bỏ bước Bắt đầu nấu). */
  actionable: boolean;
  busy: boolean;
  canAct: boolean;
  onDone: (entries: KitchenQueueEntry[]) => void;
}

const SLA_RANK: Record<string, number> = { CRITICAL: 3, DELAYED: 2, WARNING: 1 };
const PRIORITY_RANK: Record<string, number> = { ALLERGY: 3, RUSH: 2, VIP: 1 };

function formatMinutes(minutes: number): string {
  return minutes < 60 ? `${minutes}p` : `${Math.floor(minutes / 60)}g ${minutes % 60}p`;
}

function waitMinutes(entry: KitchenQueueEntry): number | null {
  if (entry.item_status !== "READY" && entry.status === "IN_PROGRESS" && typeof entry.elapsed_minutes === "number") {
    return Math.max(0, Math.floor(entry.elapsed_minutes));
  }
  const source = entry.item_status === "READY" ? entry.done_at : entry.status === "QUEUED" ? entry.queued_at : (entry.started_at ?? entry.queued_at);
  const startedAt = parseApiTimestamp(source);
  return startedAt === null ? null : Math.max(0, Math.floor((Date.now() - startedAt) / 60_000));
}

function currentCookHint(entry: KitchenQueueEntry) {
  return cookHint(entry, Date.now());
}

function maxBy<T>(list: T[], rank: (value: T) => number): T {
  return list.reduce((best, value) => (rank(value) > rank(best) ? value : best));
}

export function KdsTicket({ entries, stationNames, actionable, busy, canAct, onDone }: KdsTicketProps) {
  const first = entries[0]!;
  const worst = maxBy(entries, (entry) => SLA_RANK[entry.sla_status] ?? 0);
  const topPriority = maxBy(entries, (entry) => PRIORITY_RANK[entry.priority ?? "NORMAL"] ?? 0).priority ?? "NORMAL";
  const priority = PRIORITY_LABELS[topPriority];
  const waits = entries.map(waitMinutes).filter((value): value is number => value !== null);
  const waited = waits.length ? formatMinutes(Math.max(...waits)) : "—";
  const ready = first.item_status === "READY";
  const dishes = entries.reduce((sum, entry) => sum + entry.quantity, 0);
  const orders = new Set(entries.map((entry) => entry.order_id)).size;

  return (
    <article className={`nova-kds-ticket nova-kds-ticket--${worst.sla_status.toLowerCase()}`} data-testid="kds-table-card">
      <header className="nova-kds-ticket-header">
        <div className="nova-kds-ticket-id">
          <strong className="nova-kds-table"><span className="nova-visually-hidden">Bàn </span>{first.table_code}</strong>
          <span className="nova-kds-order-code">{orders > 1 ? `${orders} đơn` : `#${ticketCode(first.table_code, first.order_id)}`}</span>
          {priority ? (
            <span className={`nova-kds-priority nova-kds-priority--${topPriority.toLowerCase()}`} data-testid="kds-priority">{priority}</span>
          ) : null}
        </div>
        <div className="nova-kds-ticket-status">
          <StatusBadge status={worst.sla_status} label={SLA_LABELS[worst.sla_status] ?? worst.sla_status} />
          <span className="nova-kds-timer">
            <Icon name="clock" />
            <span className="nova-visually-hidden">{ready ? "Đã chờ lấy " : "Thời gian chờ "}</span>
            {waited}
          </span>
        </div>
      </header>

      <ul className="nova-kds-items">
        {entries.map((entry) => {
          const hint = currentCookHint(entry);
          const eta = ready ? null : etaLabel(entry.eta_at);
          const itemPriority = entries.length > 1 ? PRIORITY_LABELS[entry.priority ?? "NORMAL"] : null;
          return (
            <li key={entry.id} className="nova-kds-item">
              <MenuThumb name={entry.menu_item_name} src={entry.image_url} className="nova-kds-thumb" />
              <div className="nova-kds-item-copy">
                <h2>
                  {entry.quantity}× {entry.menu_item_name}
                  {itemPriority ? <span className={`nova-kds-priority nova-kds-priority--${(entry.priority ?? "").toLowerCase()}`}>{itemPriority}</span> : null}
                </h2>
                <p className="nova-kds-prep">
                  ≈ {entry.prep_minutes ?? 10}p · {stationNames.get(entry.station_id) ?? "Chưa xác định"}
                  {hint ? <span className={`nova-kds-cook nova-kds-cook--${hint.now ? "now" : "later"}`}>{hint.label}</span> : null}
                  {eta ? <span className="nova-kds-eta" data-testid="kds-eta">{eta}</span> : null}
                </p>
                {(entry.batch_count ?? 1) >= 2 ? (
                  <p className="nova-kds-batch">
                    Gom {entry.batch_quantity ?? entry.quantity} phần · {entry.batch_count} phiếu
                    {entry.batch_tables && entry.batch_tables.length > 0 ? ` · bàn ${entry.batch_tables.join(", ")}` : ""}
                  </p>
                ) : null}
                {entry.modifiers.length > 0 ? <p className="nova-kds-modifiers">{entry.modifiers.map((modifier) => modifier.option_name).join(", ")}</p> : null}
                {entry.note ? <p className="nova-kds-note"><strong>Ghi chú:</strong> {entry.note}</p> : null}
              </div>
              <Link
                className="nova-kds-detail-link"
                to={`/kitchen/orders/${encodeURIComponent(entry.order_id)}/items/${encodeURIComponent(entry.order_item_id)}`}
                aria-label={`Chi tiết ${entry.menu_item_name} bàn ${entry.table_code}`}
              >
                <Icon name="chevron-right" />
              </Link>
            </li>
          );
        })}
      </ul>

      {actionable && canAct ? (
        <div className="nova-kds-ticket-footer">
          <Button
            variant="primary"
            type="button"
            className="nova-kds-action nova-button--full"
            accessibleLabel={`Món xong bàn ${first.table_code}`}
            busy={busy}
            needsNetwork
            busyLabel="Đang cập nhật…"
            onClick={() => onDone(entries)}
          >
            Món xong{entries.length > 1 ? ` · ${dishes} món` : ""}
          </Button>
        </div>
      ) : null}
    </article>
  );
}
