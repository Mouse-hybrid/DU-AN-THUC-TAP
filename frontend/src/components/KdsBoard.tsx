import type { KitchenQueueResponse, KitchenStationResponse } from "../api/kitchen";
import { groupByTable } from "../utils/kds";
import { KdsTicket } from "./KdsTicket";
import { StateCard } from "./StateCard";

type KitchenQueueEntry = KitchenQueueResponse[number];

interface KdsBoardProps {
  entries: KitchenQueueResponse;
  stations: KitchenStationResponse;
  /** Thẻ của bàn có nút "Món xong" không (tab Sẵn sàng thì không). */
  actionable: boolean;
  canAct: boolean;
  busyTables: ReadonlySet<string>;
  onDone: (entries: KitchenQueueEntry[]) => void;
}

export function KdsBoard({ entries, stations, actionable, canAct, busyTables, onDone }: KdsBoardProps) {
  const stationNames = new Map(stations.map((station) => [station.id, station.name]));

  if (entries.length === 0) {
    return <StateCard kind="empty" title="Chưa có món" message="Không có món phù hợp với bộ lọc hiện tại." />;
  }

  return (
    <section className="nova-kds-board" aria-live="polite">
      {groupByTable(entries).map((group) => (
        <KdsTicket
          key={group[0]!.table_code}
          entries={group}
          stationNames={stationNames}
          actionable={actionable}
          canAct={canAct}
          busy={busyTables.has(group[0]!.table_code)}
          onDone={onDone}
        />
      ))}
    </section>
  );
}
