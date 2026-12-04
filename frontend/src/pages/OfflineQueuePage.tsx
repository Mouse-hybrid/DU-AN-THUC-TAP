import { useEffect, useState } from "react";
import { getErrorMessage } from "../api/client";
import { getTable, listTables } from "../api/tables";
import type { TableDashboardItem } from "../api/types";
import { AppShell } from "../components/AppShell";
import { Button } from "../components/Button";
import { StateCard } from "../components/StateCard";
import {
  attachToSession,
  discardEntry,
  loadEntries,
  moveOpenToTable,
  OUTBOX_EVENT,
  retryEntry,
  type OutboxEntry,
} from "../offline/outbox";

const STATUS_TEXT: Record<OutboxEntry["status"], string> = {
  pending: "Chờ gửi",
  failed: "Bị từ chối",
  blocked: "Chờ thao tác phía trước",
};

/** Thao tác lúc mất mạng chưa gửi được (specs/009 US3): người dùng tự chọn gửi lại, đổi bàn hoặc bỏ. */
export function OfflineQueuePage() {
  const [entries, setEntries] = useState(loadEntries);
  const [freeTables, setFreeTables] = useState<TableDashboardItem[]>([]);
  const [moveTarget, setMoveTarget] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    document.title = "Chưa gửi được · NOVA POS";
    const update = () => setEntries(loadEntries());
    window.addEventListener(OUTBOX_EVENT, update);
    return () => window.removeEventListener(OUTBOX_EVENT, update);
  }, []);

  const needsTables = entries.some((entry) => entry.kind === "open" && entry.status === "failed");
  useEffect(() => {
    if (!needsTables || !navigator.onLine) return;
    listTables()
      .then((tables) => setFreeTables(tables.filter((table) => table.status === "AVAILABLE")))
      .catch(() => setFreeTables([]));
  }, [needsTables]);

  async function attachExisting(entry: OutboxEntry) {
    if (!entry.tableId) return;
    setBusy(entry.key);
    setError("");
    try {
      const table = await getTable(entry.tableId);
      if (!table.current_session) {
        setError(`Bàn ${entry.tableCode} hiện không có phiên. Chọn Gửi lại để mở bàn.`);
        return;
      }
      attachToSession(entry.key, table.current_session.id);
    } catch (loadError) {
      setError(getErrorMessage(loadError));
    } finally {
      setBusy(null);
    }
  }

  function confirmDiscard(entry: OutboxEntry) {
    const dependants = entry.creates ? " và các thao tác gọi món, gửi bếp đi kèm" : "";
    if (window.confirm(`Bỏ "${entry.label}"${dependants}? Không hoàn tác được.`)) discardEntry(entry.key);
  }

  return (
    <AppShell>
      <main className="nova-content">
        <div className="nova-page-toolbar">
          <div className="nova-page-heading">
            <p className="nova-eyebrow">POS · Mất mạng</p>
            <h1>Thao tác chờ gửi</h1>
            <p>Làm lúc mất mạng, gửi theo đúng thứ tự khi có mạng lại. Mục bị máy chủ từ chối nằm lại đây để bạn chọn cách xử lý.</p>
          </div>
        </div>
        {error ? <div className="nova-alert" role="alert">{error}</div> : null}
        {entries.length === 0 ? <StateCard kind="empty" title="Không còn thao tác nào chờ gửi" message="Mọi thao tác lúc mất mạng đã lên máy chủ." /> : null}
        <ul className="nova-admin-list">
          {entries.map((entry) => (
            <li key={entry.key} className="nova-settings-card">
              <div className="nova-queue-row">
                <span className="nova-queue-title">
                  <strong>{entry.label}</strong>
                  <span className={`nova-status ${entry.status === "pending" ? "nova-status--sent" : "nova-status--critical"}`}>{STATUS_TEXT[entry.status]}</span>
                </span>
                <span className="nova-readonly-note">{new Date(entry.createdAt).toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" })}</span>
              </div>
              {entry.error ? <p className="nova-readonly-note">Lý do: {entry.error}</p> : null}
              {entry.status !== "pending" ? (
                <div className="nova-queue-actions">
                  {entry.status === "failed" ? (
                    <Button variant="secondary" type="button" accessibleLabel={`Gửi lại ${entry.label}`} onClick={() => retryEntry(entry.key)}>Gửi lại</Button>
                  ) : null}
                  {entry.kind === "open" && entry.status === "failed" ? (
                    <>
                      <Button variant="primary" type="button" accessibleLabel={`Gọi món vào phiên đang có của bàn ${entry.tableCode}`} busy={busy === entry.key} onClick={() => void attachExisting(entry)}>
                        Thêm vào phiên đang có của bàn {entry.tableCode}
                      </Button>
                      <select
                        aria-label="Chọn bàn trống khác"
                        value={moveTarget[entry.key] ?? ""}
                        onChange={(event) => setMoveTarget((current) => ({ ...current, [entry.key]: event.target.value }))}
                      >
                        <option value="">Chuyển sang bàn trống…</option>
                        {freeTables.map((table) => <option key={table.id} value={table.id}>{table.code} ({table.seats} chỗ)</option>)}
                      </select>
                      <Button
                        variant="secondary"
                        type="button"
                        accessibleLabel="Chuyển sang bàn đã chọn"
                        disabled={!moveTarget[entry.key]}
                        onClick={() => {
                          const table = freeTables.find((candidate) => candidate.id === moveTarget[entry.key]);
                          if (table) moveOpenToTable(entry.key, table.id, table.code);
                        }}
                      >
                        Chuyển bàn
                      </Button>
                    </>
                  ) : null}
                  <Button variant="danger" type="button" accessibleLabel={`Bỏ ${entry.label}`} onClick={() => confirmDiscard(entry)}>Bỏ</Button>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      </main>
    </AppShell>
  );
}
