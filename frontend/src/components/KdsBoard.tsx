import type { KitchenQueueResponse, KitchenStationResponse } from "../api/kitchen";
import { KdsTicket } from "./KdsTicket";
import { StateCard } from "./StateCard";

type KitchenQueueEntry = KitchenQueueResponse[number];

interface KdsBoardProps {
  entries: KitchenQueueResponse;
  stations: KitchenStationResponse;
  /** Thẻ của bàn có nút "Món xong" không (tab Sẵn sàng thì không). */
  actionable: boolean;
  canAct: boolean;
  busyOrderIds: ReadonlySet<string>;
  onDone: (entries: KitchenQueueEntry[]) => void;
}

/** Gom món cùng đơn thành 1 thẻ, giữ thứ tự xuất hiện đầu tiên (đã sắp theo giờ vào bếp/độ trễ). */
function groupByOrder(entries: KitchenQueueResponse): KitchenQueueEntry[][] {
  const groups = new Map<string, KitchenQueueEntry[]>();
  for (const entry of entries) {
    const list = groups.get(entry.order_id);
    if (list) list.push(entry);
    else groups.set(entry.order_id, [entry]);
  }
  return [...groups.values()];
}

export function KdsBoard({ entries, stations, actionable, canAct, busyOrderIds, onDone }: KdsBoardProps) {
  const stationNames = new Map(stations.map((station) => [station.id, station.name]));

  if (entries.length === 0) {
    return <StateCard kind="empty" title="Chưa có món" message="Không có món phù hợp với bộ lọc hiện tại." />;
  }

  return (
    <section className="nova-kds-board" aria-live="polite">
      {groupByOrder(entries).map((group) => (
        <KdsTicket
          key={group[0]!.order_id}
          entries={group}
          stationNames={stationNames}
          actionable={actionable}
          canAct={canAct}
          busy={busyOrderIds.has(group[0]!.order_id)}
          onDone={onDone}
        />
      ))}
    </section>
  );
}
