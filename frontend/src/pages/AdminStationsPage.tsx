import { useCallback, useEffect, useState, type FormEvent } from "react";
import { ApiError, getErrorMessage } from "../api/client";
import { createStation, deleteStation, listStations, updateStation, type KitchenStation } from "../api/kitchen";
import type { FlashMessage } from "../auth/storage";
import { AppShell } from "../components/AppShell";
import { Button } from "../components/Button";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { StatusBadge } from "../components/StatusBadge";
import { StateCard } from "../components/StateCard";
import { Toast } from "../components/Toast";
import { createIdempotencyKey } from "../utils/idempotency";

/** Quản lý trạm bếp (quyền MENU_WRITE): tạo, đổi tên, bật/tắt, xóa trạm tạo nhầm (chưa gắn món, chưa có phiếu). */
export function AdminStationsPage() {
  const [stations, setStations] = useState<KitchenStation[]>([]);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [error, setError] = useState("");
  const [newName, setNewName] = useState("");
  const [formError, setFormError] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);
  const [toast, setToast] = useState<FlashMessage | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<KitchenStation | null>(null);

  const load = useCallback(async () => {
    try {
      setStations(await listStations());
      setState("ready");
    } catch (loadError) {
      setError(getErrorMessage(loadError));
      setState("error");
    }
  }, []);

  useEffect(() => {
    document.title = "Trạm bếp · NOVA POS";
    void load();
  }, [load]);

  async function run(id: string, action: () => Promise<unknown>, message: string): Promise<boolean> {
    if (busyId) return false;
    setBusyId(id);
    try {
      await action();
      await load();
      setToast({ message, type: "success" });
      return true;
    } catch (actionError) {
      // 409 có lý do cụ thể từ server (vd "Trạm 'X' đang gắn 3 món…") thì báo đúng lý do đó.
      const detail = actionError instanceof ApiError && actionError.status === 409 ? actionError.serverDetail : undefined;
      setToast({ message: detail ?? getErrorMessage(actionError), type: "error" });
      return false;
    } finally {
      setBusyId(null);
    }
  }

  async function submitNew(event: FormEvent) {
    event.preventDefault();
    const name = newName.trim();
    if (!name) return setFormError("Nhập tên trạm.");
    if (stations.some((station) => station.name.toLowerCase() === name.toLowerCase())) return setFormError("Đã có trạm cùng tên.");
    setFormError("");
    if (await run("new", () => createStation({ name, is_active: true }, createIdempotencyKey()), `Đã thêm trạm ${name}.`)) setNewName("");
  }

  async function saveRename(station: KitchenStation) {
    const name = editing?.name.trim() ?? "";
    if (!name || name === station.name) return setEditing(null);
    if (await run(station.id, () => updateStation(station.id, { name }, createIdempotencyKey()), `Đã đổi tên thành ${name}.`)) setEditing(null);
  }

  return (
    <AppShell>
      <main className="nova-content">
        <div className="nova-page-toolbar">
          <div className="nova-page-heading">
            <p className="nova-eyebrow">Quản trị · Bếp</p>
            <h1>Trạm bếp</h1>
            <p>Mỗi món gắn với một trạm (ở màn sửa món); màn bếp lọc phiếu theo trạm. Tắt trạm không xóa phiếu cũ.</p>
          </div>
        </div>
        {state === "loading" ? <StateCard kind="loading" title="Đang tải trạm bếp" message="Vui lòng chờ trong giây lát." /> : null}
        {state === "error" ? <StateCard kind="error" title="Không thể tải trạm bếp" message={error} onRetry={() => void load()} /> : null}
        {state === "ready" ? (
          <div className="nova-cfg-grid nova-cfg-grid--aside">
            <form className="nova-settings-card" aria-labelledby="nova-new-station-title" onSubmit={(event) => void submitNew(event)} noValidate>
              <h2 id="nova-new-station-title">Thêm trạm</h2>
              <div className="nova-field">
                <label htmlFor="nova-station-name">Tên trạm</label>
                <input id="nova-station-name" value={newName} maxLength={100} placeholder="Ví dụ: Bếp nóng, Quầy bar" disabled={busyId !== null} onChange={(event) => setNewName(event.target.value)} />
              </div>
              {formError ? <div className="nova-alert" role="alert">{formError}</div> : null}
              <Button variant="primary" type="submit" accessibleLabel="Thêm trạm bếp" busy={busyId === "new"}>Thêm trạm</Button>
            </form>
            <section className="nova-settings-card" aria-labelledby="nova-station-list-title">
              <h2 id="nova-station-list-title">Danh sách trạm ({stations.length})</h2>
              {stations.length === 0 ? <p className="nova-readonly-note">Chưa có trạm nào. Thêm trạm đầu tiên ở trên.</p> : null}
              <ul className="nova-admin-list nova-cfg-cards nova-station-list">
                {stations.map((station) => (
                  <li key={station.id} className="nova-cfg-row">
                    {editing?.id === station.id ? (
                      <input
                        aria-label={`Tên mới cho trạm ${station.name}`}
                        value={editing.name}
                        maxLength={100}
                        autoFocus
                        disabled={busyId !== null}
                        onChange={(event) => setEditing({ id: station.id, name: event.target.value })}
                        onKeyDown={(event) => {
                          if (event.key === "Enter") void saveRename(station);
                          if (event.key === "Escape") setEditing(null);
                        }}
                      />
                    ) : (
                      <span className="nova-cfg-title">
                        <strong title={station.name}>{station.name}</strong>
                        <StatusBadge status={station.is_active ? "READY" : "UNAVAILABLE"} label={station.is_active ? "Đang dùng" : "Đã tắt"} />
                      </span>
                    )}
                    <span className="nova-cfg-actions">
                      {editing?.id === station.id ? (
                        <>
                          <Button variant="primary" type="button" accessibleLabel={`Lưu tên trạm ${station.name}`} busy={busyId === station.id} onClick={() => void saveRename(station)}>Lưu</Button>
                          <Button variant="secondary" type="button" accessibleLabel="Bỏ đổi tên" onClick={() => setEditing(null)}>Bỏ</Button>
                        </>
                      ) : (
                        <>
                          <Button variant="secondary" type="button" accessibleLabel={`Đổi tên trạm ${station.name}`} disabled={busyId !== null} onClick={() => setEditing({ id: station.id, name: station.name })}>Đổi tên</Button>
                          <Button
                            variant={station.is_active ? "danger-outline" : "secondary"}
                            type="button"
                            accessibleLabel={`${station.is_active ? "Tắt" : "Bật"} trạm ${station.name}`}
                            busy={busyId === station.id}
                            disabled={busyId !== null}
                            onClick={() => void run(
                              station.id,
                              () => updateStation(station.id, { is_active: !station.is_active }, createIdempotencyKey()),
                              station.is_active ? `Đã tắt trạm ${station.name}.` : `Đã bật trạm ${station.name}.`,
                            )}
                          >
                            {station.is_active ? "Tắt" : "Bật"}
                          </Button>
                          <Button variant="danger-outline" type="button" accessibleLabel={`Xóa trạm ${station.name}`} disabled={busyId !== null} onClick={() => setDeleteTarget(station)}>Xóa</Button>
                        </>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          </div>
        ) : null}
      </main>
      {deleteTarget ? (
        <ConfirmDialog
          title={`Xóa trạm ${deleteTarget.name}?`}
          confirmLabel="Xóa trạm"
          variant="danger"
          busy={busyId === deleteTarget.id}
          onCancel={() => setDeleteTarget(null)}
          onConfirm={() => void run(deleteTarget.id, () => deleteStation(deleteTarget.id, createIdempotencyKey()), `Đã xóa trạm ${deleteTarget.name}.`).finally(() => setDeleteTarget(null))}
        >
          <p>Chỉ xóa được trạm chưa gắn món và chưa có phiếu bếp nào. Trạm đã dùng thì bấm Tắt để giữ lịch sử.</p>
        </ConfirmDialog>
      ) : null}
      {toast ? <Toast {...toast} onClose={() => setToast(null)} /> : null}
    </AppShell>
  );
}
