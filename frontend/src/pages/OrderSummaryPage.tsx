import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { ApiError, getErrorMessage } from "../api/client";
import {
  closeOrder,
  getOrder,
  payOrder,
  requestBilling,
  splitOrder,
  type OrderDetail,
  type OrderItemDetail,
} from "../api/orders";
import { getTable, type TableDetailResponse } from "../api/tables";
import { usePermissions } from "../auth/permissions";
import type { FlashMessage } from "../auth/storage";
import { AppShell } from "../components/AppShell";
import { Button } from "../components/Button";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { Icon } from "../components/Icon";
import { OrderLineItem } from "../components/OrderLineItem";
import { OrderSummary } from "../components/OrderSummary";
import { PaymentPanel } from "../components/PaymentPanel";
import { SplitBillDialog, type SplitLines } from "../components/SplitBillDialog";
import { RewardsPanel } from "../components/RewardsPanel";
import { StateCard } from "../components/StateCard";
import { StatusBadge } from "../components/StatusBadge";
import { Toast } from "../components/Toast";
import { InvoiceDialog } from "../components/InvoiceDialog";
import { useItemOverrides } from "../components/useItemOverrides";
import { createIdempotencyKey } from "../utils/idempotency";
import { moveErrorMessage } from "../utils/errorMessages";
import { selectCurrentOrder } from "../utils/orders";

type Confirmation = "billing" | "pay" | "close" | null;

function summaryErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 403) return "Bạn không có quyền thực hiện thao tác này.";
    if (error.status === 404) return "Không tìm thấy bàn hoặc đơn cần thao tác.";
    if (error.status === 409) return "Trạng thái đơn vừa thay đổi. Dữ liệu đã được tải lại.";
    if (error.status === 422) return error.message || "Dữ liệu gửi lên chưa hợp lệ.";
    if (error.status >= 500) return "Máy chủ đang gặp sự cố. Dữ liệu hiện có vẫn được giữ lại.";
    if (error.status === 0) return navigator.onLine
      ? "Không thể kết nối hoặc máy chủ phản hồi quá chậm. Vui lòng thử lại."
      : "Bạn đang ngoại tuyến. Thao tác chưa được gửi.";
  }
  return getErrorMessage(error);
}

function noopItemUpdate() {
  // Màn tóm tắt chỉ hiển thị món.
}

function noopItemRemove() {
  // Màn tóm tắt chỉ hiển thị món.
}

interface OrderSummaryPageProps {
  /** Màn Thu ngân nhúng trang này vào cột phải: truyền bàn trực tiếp, bỏ khung AppShell. */
  embeddedTableId?: string;
  onChanged?: () => void;
}

function EmbeddedFrame({ children }: { children: ReactNode; topbar?: ReactNode }) {
  return <>{children}</>;
}

export function OrderSummaryPage({ embeddedTableId, onChanged }: OrderSummaryPageProps = {}) {
  const params = useParams<{ id: string }>();
  const tableId = embeddedTableId ?? params.id;
  const Frame = embeddedTableId ? EmbeddedFrame : AppShell;
  const Main = embeddedTableId ? "div" : "main";
  const { can } = usePermissions();
  const [invoiceOpen, setInvoiceOpen] = useState(false);
  const [table, setTable] = useState<TableDetailResponse | null>(null);
  const [order, setOrder] = useState<OrderDetail | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [error, setError] = useState("");
  const [stale, setStale] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [confirmation, setConfirmation] = useState<Confirmation>(null);
  const [mutation, setMutation] = useState<Confirmation>(null);
  const [paid, setPaid] = useState(false);
  const [searchParams] = useSearchParams();
  const [splitOpen, setSplitOpen] = useState(() => searchParams.get("action") === "split");
  const [toast, setToast] = useState<FlashMessage | null>(null);
  const hasLoaded = useRef(false);
  const mutationInFlight = useRef(false);

  const loadData = useCallback(async (refresh = false, preferredOrderId?: string) => {
    if (!tableId) {
      setError("Thiếu mã định danh bàn.");
      setState("error");
      return;
    }
    if (refresh) setRefreshing(true);
    else if (!hasLoaded.current) setState("loading");
    setError("");
    try {
      const detail = await getTable(tableId);
      const selected = preferredOrderId
        ? detail.orders.find((candidate) => candidate.id === preferredOrderId) ?? null
        : selectCurrentOrder(detail.orders);
      const selectedId = preferredOrderId ?? selected?.id;
      const fullOrder = selectedId ? await getOrder(selectedId) : null;
      setTable(detail);
      setOrder(fullOrder);
      hasLoaded.current = true;
      setStale(false);
      setState("ready");
    } catch (loadError) {
      setError(summaryErrorMessage(loadError));
      if (hasLoaded.current) {
        setStale(true);
        setState("ready");
      } else {
        setState("error");
      }
    } finally {
      setRefreshing(false);
    }
  }, [tableId]);

  useEffect(() => {
    if (!embeddedTableId) document.title = "Tóm tắt đơn · NOVA POS";
    hasLoaded.current = false;
    void loadData();
  }, [loadData, embeddedTableId]);

  async function confirmMutation(kind: Exclude<Confirmation, null>) {
    if (!order || mutationInFlight.current) return;
    mutationInFlight.current = true;
    setMutation(kind);
    const currentOrderId = order.id;
    try {
      const key = createIdempotencyKey();
      if (kind === "billing") {
        await requestBilling(currentOrderId, key);
        setToast({ message: "Đã gửi yêu cầu thanh toán.", type: "success" });
      } else if (kind === "pay") {
        await payOrder(currentOrderId, key);
        setPaid(true);
        setToast({ message: "Đã thanh toán.", type: "success" });
      } else {
        await closeOrder(currentOrderId, key);
        setToast({ message: "Đã đóng đơn.", type: "success" });
      }
      setConfirmation(null);
      onChanged?.();
      await loadData(true, currentOrderId);
    } catch (mutationError) {
      if (mutationError instanceof ApiError && mutationError.status === 409) {
        await loadData(true, currentOrderId);
      }
      setToast({ message: summaryErrorMessage(mutationError), type: "error" });
    } finally {
      mutationInFlight.current = false;
      setMutation(null);
    }
  }

  /** Tách lần lượt từng bill mới khỏi hóa đơn hiện tại (API tách mỗi lần ra một hóa đơn). */
  async function submitSplit(bills: SplitLines[]): Promise<string | null> {
    if (!order) return null;
    let done = 0;
    try {
      for (const items of bills) {
        // Chỉ lần tách đầu kiểm phiên bản; các lần sau phiên bản đã tăng do chính ta.
        await splitOrder(order.id, items, createIdempotencyKey(), done === 0 ? order.current_version : undefined);
        done += 1;
      }
      setSplitOpen(false);
      await loadData(true, order.id);
      setToast({ message: `Đã tách thành ${bills.length + 1} bill.`, type: "success" });
      return null;
    } catch (splitError) {
      if (done > 0) {
        // Đã tách được một phần: đóng hộp thoại, tải lại để thấy đúng các hóa đơn hiện có.
        setSplitOpen(false);
        await loadData(true, order.id);
        setToast({ message: `Mới tách được ${done}/${bills.length} bill mới: ${moveErrorMessage(splitError, "split")}`, type: "error" });
        return null;
      }
      if (splitError instanceof ApiError && (splitError.status === 409 || splitError.status === 404)) void loadData(true, order.id);
      return moveErrorMessage(splitError, "split");
    }
  }

  const overrides = useItemOverrides({
    reload: () => loadData(true, order?.id),
    notify: setToast,
  });

  const activeItems = order?.items.filter((item) => item.status !== "VOIDED") ?? [];
  const canRequestBilling = Boolean(
    order && (order.status === "SENT" || order.status === "SERVED") && can("REQUEST_BILLING"),
  );
  const canPay = Boolean(order?.status === "BILLING" && can("PROCESS_PAYMENT"));
  const canSplit = Boolean(
    order && can("TABLE_TRANSFER") && ["CREATED", "SENT", "SERVED"].includes(order.status)
    && activeItems.reduce((sum, item) => sum + item.quantity, 0) > 1,
  );
  const openOrders = table?.orders.filter((candidate) => candidate.status !== "CLOSED") ?? [];
  const canClose = Boolean(order?.status === "PAID" && can("PROCESS_PAYMENT"));

  return (
    <Frame
      topbar={
        <nav className="nova-breadcrumb" aria-label="Quay lại">
          <Link className="nova-back-link" to="/tables">
            <Icon name="chevron-left" />
            Sơ đồ bàn
          </Link>
          {tableId ? (
            <>
              <span aria-hidden="true">/</span>
              <Link className="nova-back-link" to={`/tables/${encodeURIComponent(tableId)}`}>Chi tiết bàn</Link>
            </>
          ) : null}
        </nav>
      }
    >
      <Main className={embeddedTableId ? undefined : "nova-content"}>
        {state === "loading" ? <StateCard kind="loading" title="Đang tải tóm tắt đơn" message="Vui lòng chờ trong giây lát." /> : null}
        {state === "error" ? <StateCard kind="error" title="Không thể tải tóm tắt đơn" message={error} onRetry={() => void loadData()} /> : null}
        {state === "ready" && stale ? (
          <section className="nova-stale-notice" role="alert">
            <div><strong>Dữ liệu có thể đã cũ</strong><p>{error}</p></div>
            <Button variant="secondary" type="button" accessibleLabel="Thử tải lại tóm tắt đơn" busy={refreshing} onClick={() => void loadData(true)}>Thử lại</Button>
          </section>
        ) : null}

        {state === "ready" && table ? (
          <>
            <header className="nova-summary-header">
              <div className="nova-page-heading">
                <p className="nova-eyebrow">POS · Tóm tắt đơn</p>
                <h1>Bàn {table.code}</h1>
                <p>Kiểm tra món và tổng tiền trước khi thanh toán.</p>
              </div>
              <div className="nova-order-header-actions">
                {order ? <StatusBadge status={order.status} /> : null}
                <Button variant="secondary" type="button" accessibleLabel="Làm mới tóm tắt đơn" busy={refreshing} onClick={() => void loadData(true, order?.id)}>Làm mới</Button>
              </div>
            </header>

            {openOrders.length > 1 ? (
              <nav className="nova-bill-tabs" aria-label="Hóa đơn của bàn">
                {openOrders.map((candidate, index) => (
                  <button
                    key={candidate.id}
                    type="button"
                    className={`nova-bill-tab${candidate.id === order?.id ? " nova-bill-tab--active" : ""}`}
                    aria-current={candidate.id === order?.id ? "true" : undefined}
                    disabled={mutation !== null}
                    onClick={() => void loadData(true, candidate.id)}
                  >
                    Hóa đơn {index + 1}
                  </button>
                ))}
              </nav>
            ) : null}

            {!order ? <StateCard kind="empty" title="Bàn chưa có đơn phù hợp" message="Không tìm thấy đơn đang mở hoặc đang chờ thanh toán." /> : (
              <div className="nova-summary-layout">
                <section className="nova-summary-card" aria-labelledby="nova-summary-items-title">
                  <div className="nova-section-heading">
                    <div><h2 id="nova-summary-items-title">Các món trong đơn</h2><p>{activeItems.length} dòng món đang được tính tiền</p></div>
                  </div>
                  {activeItems.length === 0 ? <p className="nova-readonly-note">Đơn chưa có món để thanh toán.</p> : (
                    <div className="nova-order-lines">
                      {activeItems.map((item: OrderItemDetail) => (
                        <OrderLineItem
                          key={item.id}
                          item={item}
                          editable={false}
                          onUpdate={noopItemUpdate}
                          onRemove={noopItemRemove}
                          actions={overrides.actionsFor(order.id, order.status, item)}
                        />
                      ))}
                    </div>
                  )}
                </section>
                <aside className="nova-summary-side" aria-label="Tổng tiền">
                  <OrderSummary order={order} />
                  <RewardsPanel
                    order={order}
                    canCustomer={can("CUSTOMER_ACCESS")}
                    canReward={can("REWARD_APPLY")}
                    locked={mutation !== null}
                    notify={setToast}
                    onChanged={() => loadData(true, order.id)}
                  />
                  {order.status === "BILLING" || order.status === "PAID" || order.status === "CLOSED" ? (
                    <PaymentPanel
                      orderId={order.id}
                      orderStatus={order.status}
                      orderTotal={order.total}
                      canRecord={can("PROCESS_PAYMENT")}
                      canRefund={can("PAYMENT_REFUND")}
                      locked={mutation !== null}
                      notify={setToast}
                      onChanged={() => { onChanged?.(); return loadData(true, order.id); }}
                    />
                  ) : null}
                  <div className="nova-summary-actions">
                    {canSplit ? (
                      <Button variant="secondary" type="button" accessibleLabel="Tách bill" needsNetwork disabled={mutation !== null} onClick={() => setSplitOpen(true)}>Tách bill</Button>
                    ) : null}
                    {can("PROCESS_PAYMENT") && (order.status === "BILLING" || order.status === "PAID" || order.status === "CLOSED") ? (
                      <Button variant="secondary" type="button" accessibleLabel="Xem hóa đơn và yêu cầu hóa đơn VAT" onClick={() => setInvoiceOpen(true)}>Hóa đơn</Button>
                    ) : null}
                    {canRequestBilling ? (
                      <Button variant="primary" type="button" accessibleLabel="Yêu cầu thanh toán đơn" disabled={mutation !== null} onClick={() => setConfirmation("billing")}>Yêu cầu thanh toán</Button>
                    ) : null}
                    {canPay ? (
                      <Button variant="primary" type="button" accessibleLabel="Chốt đơn đã thu đủ" needsNetwork disabled={mutation !== null} onClick={() => setConfirmation("pay")}>Chốt đơn đã thu đủ</Button>
                    ) : null}
                    {canClose ? (
                      <Button variant="secondary" type="button" accessibleLabel="Đóng đơn đã thanh toán" needsNetwork disabled={mutation !== null} onClick={() => setConfirmation("close")}>Đóng đơn</Button>
                    ) : null}
                    {paid || order.status === "PAID" || order.status === "CLOSED" ? <Link className="nova-button nova-button--secondary" to="/tables">Về sơ đồ bàn</Link> : null}
                  </div>
                  {order.status === "BILLING" && !canPay ? <p className="nova-readonly-note">Đơn đang chờ nhân viên thu ngân xác nhận thanh toán.</p> : null}
                </aside>
              </div>
            )}
          </>
        ) : null}
      </Main>

      {confirmation === "billing" ? (
        <ConfirmDialog title="Yêu cầu thanh toán?" confirmLabel="Yêu cầu thanh toán" busy={mutation === "billing"} onCancel={() => setConfirmation(null)} onConfirm={() => void confirmMutation("billing")}>
          <p>Đơn sẽ được khóa để nhân viên thu ngân kiểm tra và thanh toán.</p>
        </ConfirmDialog>
      ) : null}
      {confirmation === "pay" ? (
        <ConfirmDialog title="Chốt đơn đã thu đủ?" confirmLabel="Chốt đơn đã thu đủ" busy={mutation === "pay"} onCancel={() => setConfirmation(null)} onConfirm={() => void confirmMutation("pay")}>
          <p>Đơn tự chuyển sang đã thanh toán khi khung Thanh toán ghi đủ tiền. Chỉ dùng nút này khi đã nhận đủ tiền từ khách mà chưa ghi ở khung Thanh toán.</p>
        </ConfirmDialog>
      ) : null}
      {confirmation === "close" ? (
        <ConfirmDialog title="Đóng đơn?" confirmLabel="Đóng đơn" busy={mutation === "close"} onCancel={() => setConfirmation(null)} onConfirm={() => void confirmMutation("close")}>
          <p>Đơn đã thanh toán sẽ được chốt sổ và không thể chỉnh sửa nữa.</p>
        </ConfirmDialog>
      ) : null}
      {splitOpen && order ? <SplitBillDialog order={order} onSubmit={submitSplit} onCancel={() => setSplitOpen(false)} /> : null}
      {invoiceOpen && order ? <InvoiceDialog orderId={order.id} canRetry={can("PAYMENT_REFUND")} onClose={() => setInvoiceOpen(false)} /> : null}
      {overrides.dialog}
      {toast ? <Toast {...toast} onClose={() => setToast(null)} /> : null}
    </Frame>
  );
}
