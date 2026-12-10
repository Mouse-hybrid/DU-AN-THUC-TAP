import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { ApiError, getErrorMessage } from "../api/client";
import type { OrderItemDetail } from "../api/orders";
import { PartialServeError, serveReadyLines, servableLines } from "../utils/serveReady";
import { getTable, mergeTables, transferTable, type TableDetailResponse } from "../api/tables";
import { usePermissions } from "../auth/permissions";
import { consumeFlash, setFlash, type FlashMessage } from "../auth/storage";
import { AppShell } from "../components/AppShell";
import { Button } from "../components/Button";
import { Icon } from "../components/Icon";
import { OrderLineItem } from "../components/OrderLineItem";
import { PermissionGuard } from "../components/PermissionGuard";
import { QrPendingBanner } from "../components/QrPendingBanner";
import { QrSessionDialog } from "../components/QrSessionDialog";
import { TableMoveDialog } from "../components/TableMoveDialog";
import { StateCard } from "../components/StateCard";
import { StatusBadge } from "../components/StatusBadge";
import { Toast } from "../components/Toast";
import { useItemOverrides } from "../components/useItemOverrides";
import { FormDialog } from "../components/FormDialog";
import { cancelTableSession, updateTableSession } from "../api/tables";
import { formatOpenDuration, formatShortDateTime, formatVnd } from "../utils/format";
import { useRealtime } from "../realtime/useRealtime";
import { createIdempotencyKey } from "../utils/idempotency";
import { moveErrorMessage } from "../utils/errorMessages";

type ItemAction = "pickup" | "served";

function tableDetailError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 403) return "Bạn không có quyền thực hiện thao tác này.";
    if (error.status === 404) return "Không tìm thấy bàn, đơn hoặc món cần thao tác.";
    if (error.status === 409) return "Trạng thái món vừa thay đổi. Dữ liệu đã được tải lại.";
    if (error.status === 422) return error.message || "Dữ liệu gửi lên chưa hợp lệ.";
    if (error.status >= 500) return "Máy chủ đang gặp sự cố. Dữ liệu hiện có vẫn được giữ lại.";
    if (error.status === 0) return navigator.onLine
      ? "Không thể kết nối hoặc máy chủ phản hồi quá chậm. Vui lòng thử lại."
      : "Bạn đang ngoại tuyến. Thao tác chưa được gửi.";
  }
  return getErrorMessage(error);
}

function noopItemUpdate() {
  // Chi tiết bàn chỉ hiển thị món; chỉnh sửa thực hiện ở màn gọi món.
}

function noopItemRemove() {
  // Chi tiết bàn chỉ hiển thị món; chỉnh sửa thực hiện ở màn gọi món.
}

export function TableDetailPage() {
  const { id: tableId } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { can } = usePermissions();
  const [qrOpen, setQrOpen] = useState(false);
  const [sessionDialog, setSessionDialog] = useState<"guests" | "cancel" | null>(null);
  const [guestText, setGuestText] = useState("");
  const [cancelReason, setCancelReason] = useState("");
  const [sessionBusy, setSessionBusy] = useState(false);
  const [sessionError, setSessionError] = useState("");
  const [searchParams] = useSearchParams();
  // Thao tác nhanh trên sơ đồ bàn mở thẳng hộp thoại chuyển/gộp (?action=transfer|merge).
  const [moveMode, setMoveMode] = useState<"transfer" | "merge" | null>(() => {
    const action = searchParams.get("action");
    return action === "transfer" || action === "merge" ? action : null;
  });
  const [table, setTable] = useState<TableDetailResponse | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [error, setError] = useState("");
  const [stale, setStale] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [servingAll, setServingAll] = useState(false);
  const [busyItemIds, setBusyItemIds] = useState<Set<string>>(() => new Set());
  const [toast, setToast] = useState<FlashMessage | null>(() => consumeFlash());
  const hasLoaded = useRef(false);
  const loadInFlight = useRef(false);
  const mutationInFlight = useRef(new Set<string>());

  const loadTable = useCallback(async (refresh = false) => {
    if (!tableId || loadInFlight.current) return;
    loadInFlight.current = true;
    if (refresh) setRefreshing(true);
    else if (!hasLoaded.current) setState("loading");
    setError("");
    try {
      const detail = await getTable(tableId);
      setTable(detail);
      hasLoaded.current = true;
      setStale(false);
      setState("ready");
    } catch (loadError) {
      setError(navigator.onLine ? tableDetailError(loadError) : "Không thể làm mới dữ liệu lúc này.");
      if (hasLoaded.current) {
        setStale(true);
        setState("ready");
      } else {
        setState("error");
      }
    } finally {
      loadInFlight.current = false;
      setRefreshing(false);
    }
  }, [tableId]);

  useEffect(() => {
    document.title = "Chi tiết bàn · NOVA POS";
    // Chuyển bàn đổi tham số đường dẫn nhưng giữ nguyên trang: đọc lại thông báo vừa lưu.
    const flash = consumeFlash();
    if (flash) setToast(flash);
    void loadTable();
  }, [loadTable]);

  const realtimeConnected = useRealtime({
    channel: "tables",
    filter: (event) => event.data.table_id === tableId,
    onRefresh: () => {
      if (mutationInFlight.current.size === 0 && !loadInFlight.current) void loadTable(true);
    },
  });

  // Polling dự phòng: 5s khi chưa có WebSocket, 30s khi WebSocket đang chạy.
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (
        document.visibilityState === "visible"
        && navigator.onLine
        && mutationInFlight.current.size === 0
        && !loadInFlight.current
      ) {
        void loadTable(true);
      }
    }, realtimeConnected ? 30_000 : 5_000);
    return () => window.clearInterval(timer);
  }, [loadTable, realtimeConnected]);

  const overrides = useItemOverrides({
    reload: () => loadTable(true),
    notify: setToast,
    inFlight: mutationInFlight,
  });

  const readyCount = useMemo(
    () => table?.orders.reduce(
      (count, order) => count + order.items.filter((item) => item.status === "READY").length,
      0,
    ) ?? 0,
    [table],
  );

  // Tóm tắt phiên cho phục vụ: tiến độ theo số phần món, tổng tạm tính của các đơn chưa đóng.
  const sessionStats = useMemo(() => {
    const progress = { waiting: 0, cooking: 0, ready: 0, served: 0 };
    let amount = 0;
    for (const order of table?.orders ?? []) {
      if (order.status !== "CLOSED") amount += Number(order.total);
      for (const item of order.items) {
        if (item.status === "CREATED") progress.waiting += item.quantity;
        else if (item.status === "READY" || item.status === "PICKED_UP") progress.ready += item.quantity;
        else if (item.status === "SERVED") progress.served += item.quantity;
        else if (item.status !== "VOIDED") progress.cooking += item.quantity;
      }
    }
    return { progress, amount };
  }, [table]);

  async function updateItemStatus(orderId: string, item: OrderItemDetail, action: ItemAction) {
    if (mutationInFlight.current.has(item.id)) return;
    mutationInFlight.current.add(item.id);
    setBusyItemIds((current) => new Set(current).add(item.id));
    try {
      // 07/12: phục vụ chỉ bấm "Lấy món" một lần; ghi luôn đã mang ra bàn (READY -> PICKED_UP -> SERVED).
      await serveReadyLines([{ orderId, id: item.id, status: action === "pickup" ? "READY" : "PICKED_UP" }]);
      await loadTable(true);
      setToast({ message: "Đã lấy món ra bàn.", type: "success" });
    } catch (actionError) {
      const cause = actionError instanceof PartialServeError ? actionError.cause : actionError;
      if (cause instanceof ApiError && cause.status === 409) await loadTable(true);
      setToast({ message: tableDetailError(cause), type: "error" });
    } finally {
      mutationInFlight.current.delete(item.id);
      setBusyItemIds((current) => {
        const next = new Set(current);
        next.delete(item.id);
        return next;
      });
    }
  }

  /** Lấy hết món đã xong của bàn trong 1 lần bấm (07/12). */
  async function serveAllReady() {
    if (!table || mutationInFlight.current.has("all")) return;
    mutationInFlight.current.add("all");
    setServingAll(true);
    try {
      const served = await serveReadyLines(servableLines(table.orders));
      setToast({ message: `Đã lấy ${served} món ra bàn ${table.code}.`, type: "success" });
    } catch (serveError) {
      const served = serveError instanceof PartialServeError ? serveError.served : 0;
      const cause = serveError instanceof PartialServeError ? serveError.cause : serveError;
      setToast({ message: `${served > 0 ? `Đã lấy ${served} món, còn lại chưa xong. ` : ""}${tableDetailError(cause)}`, type: "error" });
    } finally {
      await loadTable(true);
      mutationInFlight.current.delete("all");
      setServingAll(false);
    }
  }

  function openSessionDialog(kind: "guests" | "cancel") {
    setSessionError("");
    setCancelReason("");
    setGuestText(String(table?.current_session?.guest_count ?? 1));
    setSessionDialog(kind);
  }

  async function submitSession() {
    if (!table || !sessionDialog || sessionBusy) return;
    setSessionError("");
    if (sessionDialog === "guests") {
      const count = Number(guestText);
      if (!Number.isInteger(count) || count < 1 || count > 100) {
        setSessionError("Số khách từ 1 đến 100.");
        return;
      }
      setSessionBusy(true);
      try {
        await updateTableSession(table.id, count, createIdempotencyKey());
        setSessionDialog(null);
        await loadTable(true);
        setToast({ message: `Đã sửa số khách thành ${count}.`, type: "success" });
      } catch (sessionFailure) {
        if (sessionFailure instanceof ApiError && sessionFailure.status === 409) void loadTable(true);
        setSessionError(sessionFailure instanceof ApiError && sessionFailure.status === 409
          ? "Bàn không còn phiên đang mở hoặc đã gộp vào bàn khác. Đã tải lại."
          : tableDetailError(sessionFailure));
      } finally {
        setSessionBusy(false);
      }
      return;
    }
    const reason = cancelReason.trim();
    if (reason.length < 3) {
      setSessionError("Nhập lý do hủy phiên (ít nhất 3 ký tự).");
      return;
    }
    setSessionBusy(true);
    try {
      await cancelTableSession(table.id, reason, createIdempotencyKey());
      setFlash(`Đã hủy phiên bàn ${table.code}. Bàn đã trống.`, "success");
      navigate("/tables");
    } catch (sessionFailure) {
      if (sessionFailure instanceof ApiError && sessionFailure.status === 409) {
        void loadTable(true);
        setSessionError(sessionFailure.serverDetail ?? "Phiên đã có món hoặc đã thu tiền nên không hủy được. Hãy hủy món hoặc thanh toán.");
      } else {
        setSessionError(tableDetailError(sessionFailure));
      }
    } finally {
      setSessionBusy(false);
    }
  }

  const hasActiveItems = table?.orders.some((order) => order.items.some((item) => item.status !== "VOIDED")) ?? false;

  async function submitMove(targetIds: string[], capacityOverrideReason?: string): Promise<string | null> {
    if (!table || !moveMode) return null;
    try {
      const key = createIdempotencyKey();
      if (moveMode === "transfer") {
        const first = targetIds[0];
        if (!first) return "Hãy chọn bàn đích.";
        const result = await transferTable(table.id, first, key, capacityOverrideReason);
        setMoveMode(null);
        setFlash(`Đã chuyển bàn ${result.from_table.code} sang bàn ${result.to_table.code}.`, "success");
        navigate(`/tables/${encodeURIComponent(result.to_table.id)}`);
        return null;
      }
      const result = await mergeTables(table.id, targetIds, key);
      setMoveMode(null);
      await loadTable(true);
      setToast({ message: `Đã gộp ${result.merged_tables.length} bàn vào bàn ${result.table.code}.`, type: "success" });
      return null;
    } catch (moveError) {
      if (moveError instanceof ApiError && (moveError.status === 409 || moveError.status === 404)) void loadTable(true);
      return moveErrorMessage(moveError, moveMode);
    }
  }

  return (
    <AppShell>
      <main className="nova-content">
        <Link className="nova-back-link nova-back-link--inline" to="/tables">
          <Icon name="arrow-left" />
          Quay lại sơ đồ bàn
        </Link>
        {state === "loading" ? <StateCard kind="loading" title="Đang tải chi tiết bàn" message="Vui lòng chờ trong giây lát." /> : null}
        {state === "error" ? <StateCard kind="error" title="Không thể tải chi tiết bàn" message={error} onRetry={() => void loadTable()} /> : null}
        {state === "ready" && stale ? (
          <section className="nova-stale-notice" role="alert">
            <div><strong>Dữ liệu có thể đã cũ</strong><p>{error}</p></div>
            <Button variant="secondary" type="button" accessibleLabel="Thử tải lại chi tiết bàn" busy={refreshing} onClick={() => void loadTable(true)}>Thử lại</Button>
          </section>
        ) : null}

        {state === "ready" && table ? (
          <>
            <header className="nova-table-detail-header">
              <div className="nova-page-heading">
                <p className="nova-eyebrow">POS · Chi tiết bàn</p>
                <div className="nova-table-detail-title"><h1>Bàn {table.code}</h1><StatusBadge status={table.status} /></div>
                {table.current_session ? (
                  <p>{table.current_session.guest_count} khách · Đã mở {formatOpenDuration(table.current_session.opened_at)}</p>
                ) : null}
              </div>
              <div className="nova-order-header-actions">
                {table.current_session && table.status !== "BILLING" ? (
                  <Link className="nova-button nova-button--primary" to={`/tables/${encodeURIComponent(table.id)}/order`} aria-label={`Gọi món cho bàn ${table.code}`}>Gọi món</Link>
                ) : null}
                {table.current_session && table.orders.length > 0 ? (
                  <Link className="nova-button nova-button--secondary" to={`/tables/${encodeURIComponent(table.id)}/summary`} aria-label={`Tóm tắt đơn bàn ${table.code}`}>Tóm tắt đơn</Link>
                ) : null}
                {table.status === "OCCUPIED" || table.status === "BILLING" ? (
                  <PermissionGuard permission="QR_SESSION_MANAGE">
                    <Button variant="secondary" type="button" accessibleLabel={`Mã QR gọi món bàn ${table.code}`} needsNetwork onClick={() => setQrOpen(true)}>Mã QR</Button>
                  </PermissionGuard>
                ) : null}
                {table.current_session && table.status === "OCCUPIED" ? (
                  <PermissionGuard permission="TABLE_OPEN">
                    <Button variant="secondary" type="button" accessibleLabel={`Sửa số khách bàn ${table.code}`} needsNetwork onClick={() => openSessionDialog("guests")}>Sửa số khách</Button>
                    {!hasActiveItems ? (
                      <Button variant="danger" type="button" accessibleLabel={`Hủy phiên bàn ${table.code}`} needsNetwork onClick={() => openSessionDialog("cancel")}>Hủy phiên</Button>
                    ) : null}
                  </PermissionGuard>
                ) : null}
                {table.status === "OCCUPIED" ? (
                  <PermissionGuard permission="TABLE_TRANSFER">
                    <Button variant="secondary" type="button" accessibleLabel={`Chuyển bàn ${table.code}`} needsNetwork onClick={() => setMoveMode("transfer")}>Chuyển bàn</Button>
                    <Button variant="secondary" type="button" accessibleLabel={`Gộp bàn vào bàn ${table.code}`} needsNetwork onClick={() => setMoveMode("merge")}>Gộp bàn</Button>
                  </PermissionGuard>
                ) : null}
                <Button variant="secondary" type="button" accessibleLabel="Làm mới chi tiết bàn" busy={refreshing} onClick={() => void loadTable(true)}><Icon name="refresh-cw" />Làm mới</Button>
              </div>
            </header>

            {!table.current_session ? (
              <section className="nova-state-card">
                <h2>Bàn chưa có phiên</h2>
                <p>Hãy quay lại sơ đồ bàn để mở phiên phục vụ.</p>
                <Link className="nova-button nova-button--secondary" to="/tables">Về sơ đồ bàn</Link>
              </section>
            ) : (
              <>
                {table.status === "BILLING" ? <p className="nova-table-billing-note" role="status">Bàn đang chờ thanh toán</p> : null}
                <dl className="nova-table-facts" aria-label="Thông tin phiên bàn">
                  <div><dt>Khu vực</dt><dd>{table.area_name ?? "—"}</dd></div>
                  <div><dt>Khách / ghế</dt><dd>{table.current_session.guest_count} / {table.seats}</dd></div>
                  <div><dt>Mở bàn lúc</dt><dd>{formatShortDateTime(table.current_session.opened_at)}</dd></div>
                  <div><dt>Tạm tính</dt><dd>{formatVnd(String(sessionStats.amount))}</dd></div>
                  <div><dt>Chưa gửi bếp</dt><dd>{sessionStats.progress.waiting}</dd></div>
                  <div><dt>Bếp đang làm</dt><dd>{sessionStats.progress.cooking}</dd></div>
                  <div><dt>Chờ mang ra</dt><dd>{sessionStats.progress.ready}</dd></div>
                  <div><dt>Đã phục vụ</dt><dd>{sessionStats.progress.served}</dd></div>
                </dl>
                <QrPendingBanner orders={table.orders}>
                  <Link className="nova-button nova-button--primary" to={`/tables/${encodeURIComponent(table.id)}/order`}>Xem và xác nhận</Link>
                </QrPendingBanner>
                {readyCount > 0 ? (
                  <section className="nova-ready-banner" role="status">
                    <strong>Có {readyCount} món đã xong, ra bếp lấy</strong>
                    <PermissionGuard permission="SERVE_FOOD">
                      <Button
                        variant="primary"
                        type="button"
                        accessibleLabel={`Lấy cả ${readyCount} món bàn ${table.code}`}
                        busy={servingAll}
                        busyLabel="Đang lấy món…"
                        disabled={refreshing || overrides.busy || busyItemIds.size > 0}
                        needsNetwork
                        onClick={() => void serveAllReady()}
                      >
                        Lấy cả {readyCount} món
                      </Button>
                    </PermissionGuard>
                  </section>
                ) : null}

                {table.orders.length === 0 ? (
                  <StateCard kind="empty" title="Bàn chưa có đơn" message="Chọn Gọi món để tạo đơn đầu tiên." />
                ) : (
                  <div className="nova-table-orders">
                    {table.orders.map((order) => (
                      <section key={order.id} className="nova-table-order-card">
                        <header className="nova-table-order-header">
                          <div><p className="nova-topbar-label">Đơn {order.id.slice(-4).toUpperCase()} · gọi lúc {formatShortDateTime(order.created_at)}</p><strong>{formatVnd(order.subtotal)}</strong></div>
                          <StatusBadge status={order.status} />
                        </header>
                        {order.items.length === 0 ? <p className="nova-readonly-note">Đơn chưa có món.</p> : null}
                        {order.items.length > 0 ? (
                          <div className="nova-order-lines">
                            {order.items.map((item) => (
                              <OrderLineItem
                                key={item.id}
                                item={item}
                                editable={false}
                                onUpdate={noopItemUpdate}
                                onRemove={noopItemRemove}
                                actions={(
                                  <>
                                    {overrides.actionsFor(order.id, order.status, item, order.current_version)}
                                    {item.status === "READY" || item.status === "PICKED_UP" ? (
                                      <PermissionGuard permission="SERVE_FOOD">
                                        <Button
                                          variant="primary"
                                          type="button"
                                          className="nova-order-line-action"
                                          accessibleLabel={`Lấy món ${item.menu_item_name}`}
                                          busy={busyItemIds.has(item.id)}
                                          disabled={refreshing || overrides.busy}
                                          needsNetwork
                                          busyLabel="Đang cập nhật…"
                                          onClick={() => void updateItemStatus(order.id, item, item.status === "READY" ? "pickup" : "served")}
                                        >
                                          Lấy món
                                        </Button>
                                      </PermissionGuard>
                                    ) : null}
                                  </>
                                )}
                              />
                            ))}
                          </div>
                        ) : null}
                      </section>
                    ))}
                  </div>
                )}
              </>
            )}
          </>
        ) : null}
      </main>
      {overrides.dialog}
      {qrOpen && table ? <QrSessionDialog tableId={table.id} tableCode={table.code} onClose={() => setQrOpen(false)} /> : null}
      {sessionDialog && table ? (
        <FormDialog
          title={sessionDialog === "guests" ? `Sửa số khách bàn ${table.code}` : `Hủy phiên bàn ${table.code}?`}
          titleId="nova-session-dialog-title"
          busy={sessionBusy}
          onCancel={() => setSessionDialog(null)}
          onSubmit={() => void submitSession()}
          submitLabel={sessionDialog === "guests" ? "Lưu" : "Hủy phiên"}
          submitVariant={sessionDialog === "cancel" ? "danger" : "primary"}
          error={sessionError}
        >
          {sessionDialog === "guests" ? (
            <div className="nova-field">
              <label htmlFor="nova-guest-count">Số khách</label>
              <input id="nova-guest-count" type="number" inputMode="numeric" min={1} max={100} value={guestText} disabled={sessionBusy} onChange={(event) => setGuestText(event.target.value)} />
            </div>
          ) : (
            <>
              <p>Dùng khi khách về trước khi gọi món. Bàn trống lại ngay, mã QR của phiên hết hiệu lực. Phiên đã có món hoặc đã thu tiền thì không hủy được.</p>
              <div className="nova-field">
                <label htmlFor="nova-cancel-reason">Lý do</label>
                <input id="nova-cancel-reason" value={cancelReason} maxLength={255} disabled={sessionBusy} placeholder="Ví dụ: khách về trước khi gọi món" onChange={(event) => setCancelReason(event.target.value)} />
              </div>
            </>
          )}
        </FormDialog>
      ) : null}
      {moveMode && table ? (
        <TableMoveDialog mode={moveMode} tableId={table.id} tableCode={table.code} onSubmit={submitMove} onCancel={() => setMoveMode(null)} canOverrideCapacity={can("OVERRIDE")} />
      ) : null}
      {toast ? <Toast {...toast} onClose={() => setToast(null)} /> : null}
    </AppShell>
  );
}
