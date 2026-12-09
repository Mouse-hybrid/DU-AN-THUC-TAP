import { useCallback, useEffect, useState } from "react";
import { getErrorMessage } from "../api/client";
import { listTables, type TableListResponse } from "../api/tables";
import { AppShell } from "../components/AppShell";
import { Button } from "../components/Button";
import { StateCard } from "../components/StateCard";
import { useRealtime } from "../realtime/useRealtime";
import { OrderSummaryPage } from "./OrderSummaryPage";

/** Màn Thu ngân (specs/009 pha C): trái là bàn chờ thanh toán, phải là đơn và PaymentPanel của bàn đang chọn. */
export function CashierPage() {
  const [tables, setTables] = useState<TableListResponse>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      const all = await listTables();
      setTables(all.filter((table) => table.status === "BILLING"));
      setError("");
      setState("ready");
    } catch (loadError) {
      setError(getErrorMessage(loadError));
      setState((current) => (current === "loading" ? "error" : current));
    }
  }, []);

  useEffect(() => {
    document.title = "Thu ngân · NOVA POS";
    void load();
  }, [load]);

  useRealtime({ channel: "tables", onRefresh: () => void load() });

  // Bàn đang chọn vừa thanh toán xong vẫn giữ ở cột phải để đóng đơn; chỉ tự chọn khi chưa chọn gì.
  const current = selected ?? tables[0]?.id ?? null;

  return (
    <AppShell topbar={<div><p className="nova-topbar-label">NOVA POS</p><strong>Thu ngân</strong></div>}>
      <main className="nova-content nova-content--fit nova-content--fill nova-cashier">
        <section className="nova-cashier-list" aria-labelledby="nova-cashier-title">
          <div className="nova-section-heading">
            <h1 id="nova-cashier-title">Chờ thanh toán</h1>
            <Button variant="secondary" type="button" accessibleLabel="Làm mới danh sách bàn chờ thanh toán" onClick={() => void load()}>Làm mới</Button>
          </div>
          {state === "loading" ? <StateCard kind="loading" title="Đang tải" message="Vui lòng chờ trong giây lát." /> : null}
          {state === "error" ? <StateCard kind="error" title="Không tải được danh sách bàn" message={error} onRetry={() => void load()} /> : null}
          {state === "ready" && tables.length === 0 ? <p className="nova-readonly-note">Chưa có bàn nào yêu cầu thanh toán.</p> : null}
          {error && state === "ready" ? <p className="nova-readonly-note" role="alert">{error}</p> : null}
          <ul>
            {tables.map((table) => (
              <li key={table.id}>
                <button
                  type="button"
                  className={`nova-cashier-table${table.id === current ? " nova-cashier-table--active" : ""}`}
                  aria-current={table.id === current ? "true" : undefined}
                  onClick={() => setSelected(table.id)}
                >
                  <strong>Bàn {table.code}</strong>
                  <span>{[table.area_name, table.guest_count ? `${table.guest_count} khách` : null].filter(Boolean).join(" · ")}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
        <section className="nova-cashier-order" aria-label="Đơn đang chọn">
          {current ? <OrderSummaryPage key={current} embeddedTableId={current} onChanged={() => void load()} /> : (
            <StateCard kind="empty" title="Chọn một bàn" message="Bàn khách đã yêu cầu thanh toán hiện ở cột bên trái." />
          )}
        </section>
      </main>
    </AppShell>
  );
}
