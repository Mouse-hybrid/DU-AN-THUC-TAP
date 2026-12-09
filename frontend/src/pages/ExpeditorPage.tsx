import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { getErrorMessage } from "../api/client";
import { listExpeditor, type ExpeditorTable } from "../api/kitchen";
import { AppShell } from "../components/AppShell";
import { Button } from "../components/Button";
import { Icon } from "../components/Icon";
import { StateCard } from "../components/StateCard";
import { StatusBadge } from "../components/StatusBadge";
import { useRealtime } from "../realtime/useRealtime";
import { PRIORITY_LABELS } from "../utils/kds";
import { formatShortDateTime } from "../utils/format";

const STATE_LABEL: Record<string, string> = {
  ALL_READY: "Đủ món, mang ra được",
  PARTIAL_READY: "Có món đã xong",
  IN_PROGRESS: "Đang làm",
};

/** Điều phối: gom món bếp đang làm theo bàn để gọi phục vụ mang ra cùng lúc. */
export function ExpeditorPage() {
  const [tables, setTables] = useState<ExpeditorTable[]>([]);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [error, setError] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const [stale, setStale] = useState(false);
  const loaded = useRef(false);
  const loading = useRef(false);

  const load = useCallback(async (silent = false) => {
    if (loading.current) return;
    loading.current = true;
    if (silent) setRefreshing(true);
    else setState("loading");
    try {
      setTables(await listExpeditor());
      loaded.current = true;
      setStale(false);
      setError("");
      setState("ready");
    } catch (loadError) {
      setError(getErrorMessage(loadError));
      if (loaded.current) {
        setStale(true);
        setState("ready");
      } else {
        setState("error");
      }
    } finally {
      loading.current = false;
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    document.title = "Điều phối món · NOVA POS";
    void load();
  }, [load]);

  const realtimeConnected = useRealtime({
    channel: "kitchen",
    filter: () => true,
    onRefresh: () => void load(true),
  });

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible" && navigator.onLine) void load(true);
    }, realtimeConnected ? 30_000 : 5_000);
    return () => window.clearInterval(timer);
  }, [load, realtimeConnected]);

  return (
    <AppShell>
      <main className="nova-content nova-content--fit nova-content--fill">
        <div className="nova-page-toolbar">
          <div className="nova-page-heading">
            <p className="nova-eyebrow">KDS · Điều phối</p>
            <h1>Điều phối món theo bàn</h1>
            <p>Bàn nào đủ món thì gọi phục vụ mang ra cùng lúc. Bàn có món gấp, VIP hoặc dị ứng đứng trước.</p>
          </div>
          <div className="nova-toolbar-actions">
            <Link className="nova-button nova-button--secondary" to="/kitchen">Về màn bếp</Link>
            <Button variant="secondary" type="button" accessibleLabel="Làm mới màn điều phối" busy={refreshing} busyLabel="Đang tải…" onClick={() => void load(true)}>
              <Icon name="refresh-cw" />
              Làm mới
            </Button>
          </div>
        </div>
        {state === "loading" ? <StateCard kind="loading" title="Đang tải điều phối" message="Vui lòng chờ trong giây lát." /> : null}
        {state === "error" ? <StateCard kind="error" title="Không thể tải điều phối" message={error} onRetry={() => void load()} /> : null}
        {state === "ready" && stale ? (
          <section className="nova-stale-notice" role="alert">
            <div><strong>Dữ liệu có thể đã cũ</strong><p>{error}</p></div>
            <Button variant="secondary" type="button" accessibleLabel="Thử tải lại" busy={refreshing} onClick={() => void load(true)}>Thử lại</Button>
          </section>
        ) : null}
        {state === "ready" && tables.length === 0 ? <StateCard kind="empty" title="Không có món đang làm" message="Bếp đã xong hết hoặc chưa có món nào được gửi." /> : null}
        {state === "ready" && tables.length > 0 ? (
          <div className="nova-expo-grid">
            {tables.map((table) => (
              <article key={table.table_session_id} className={`nova-expo-card nova-expo-card--${table.state.toLowerCase()}`} data-testid="expo-table">
                <header>
                  <strong>Bàn {table.table_code}</strong>
                  {PRIORITY_LABELS[table.top_priority] ? <span className={`nova-kds-priority nova-kds-priority--${table.top_priority.toLowerCase()}`}>{PRIORITY_LABELS[table.top_priority]}</span> : null}
                  <span className="nova-expo-count">{table.ready_count}/{table.total} món xong</span>
                </header>
                <p className="nova-expo-state" data-testid="expo-state">{STATE_LABEL[table.state] ?? table.state}</p>
                {table.oldest_queued_at ? <p className="nova-readonly-note">Món cũ nhất vào bếp lúc {formatShortDateTime(table.oldest_queued_at)}</p> : null}
                <ul>
                  {table.items.map((item) => (
                    <li key={item.order_item_id}>
                      <span>{item.quantity} × {item.menu_item_name}{item.note ? <small> — {item.note}</small> : null}</span>
                      <StatusBadge status={item.status} />
                    </li>
                  ))}
                </ul>
              </article>
            ))}
          </div>
        ) : null}
      </main>
    </AppShell>
  );
}
