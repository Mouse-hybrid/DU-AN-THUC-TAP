import type { components } from "../api/schema";
import { formatVnd } from "../utils/format";

type OrderDetail = components["schemas"]["OrderDetailOut"];

interface OrderSummaryProps {
  order: OrderDetail | null;
}

function clientSubtotal(order: OrderDetail): number | null {
  let subtotal = 0;
  for (const item of order.items) {
    if (item.status === "VOIDED") continue;
    const lineTotal = Number(item.line_total);
    if (!Number.isFinite(lineTotal)) return null;
    subtotal += lineTotal;
  }
  return subtotal;
}

/** "8.00" → "8", "7.50" → "7,5". */
function trimRate(value: string | undefined): string {
  const number = Number(value ?? 0);
  return Number.isFinite(number) ? String(number).replace(".", ",") : "0";
}

export function OrderSummary({ order }: OrderSummaryProps) {
  if (!order) {
    return (
      <section className="nova-order-summary" aria-label="Tóm tắt đơn">
        <h2>Đơn hiện tại</h2>
        <p>Chưa có món. Đơn sẽ được tạo khi thêm món đầu tiên.</p>
        <div className="nova-order-total"><span>Tạm tính</span><strong>{formatVnd("0")}</strong></div>
      </section>
    );
  }

  const rates = order.pricing_rates;
  const hasDiscount = Number(order.discount_total) > 0;
  const hasService = Number(order.service_charge) > 0;
  const hasTax = Number(order.tax_total) > 0;
  const calculated = clientSubtotal(order);
  const apiSubtotal = Number(order.subtotal);
  const mismatch = calculated !== null && Number.isFinite(apiSubtotal) && Math.abs(calculated - apiSubtotal) >= 0.5;

  return (
    <section className="nova-order-summary" aria-label="Tóm tắt đơn">
      <div className="nova-order-summary-heading">
        <h2>Đơn hiện tại</h2>
        <span>{order.items.filter((item) => item.status !== "VOIDED").length} dòng món</span>
      </div>
      <div className="nova-order-total">
        <span>Tạm tính</span>
        <strong>{calculated === null ? "—" : formatVnd(String(calculated))}</strong>
      </div>
      {hasDiscount ? (
        <div className="nova-order-total nova-order-total--discount" data-testid="summary-discount">
          <span>Giảm giá{order.applied_reward ? ` (${order.applied_reward.reward_name})` : ""}</span>
          <strong>−{formatVnd(order.discount_total)}</strong>
        </div>
      ) : null}
      {hasService ? (
        <div className="nova-order-total" data-testid="summary-service">
          <span>Phí phục vụ {trimRate(rates?.service_charge_rate)}%</span>
          <strong>{formatVnd(order.service_charge)}</strong>
        </div>
      ) : null}
      {hasTax ? (
        <div className="nova-order-total" data-testid="summary-tax">
          <span>{rates?.prices_include_vat ? `Đã gồm VAT ${trimRate(rates.vat_rate)}%` : `VAT ${trimRate(rates?.vat_rate)}%`}</span>
          <strong>{formatVnd(order.tax_total)}</strong>
        </div>
      ) : null}
      {hasDiscount || hasService || hasTax ? (
        <div className="nova-order-total" data-testid="summary-payable">
          <span>Phải trả</span>
          <strong>{formatVnd(order.total)}</strong>
        </div>
      ) : null}
      {hasService || hasTax ? (
        <p className="nova-readonly-note">{rates?.locked ? "Tỉ lệ thuế và phí đã chốt cho đơn này." : "Thuế và phí tạm tính theo cấu hình hiện tại; chốt khi yêu cầu thanh toán."}</p>
      ) : null}
      {mismatch ? (
        <p className="nova-order-mismatch" role="alert">
          Tổng trên thiết bị chưa khớp dữ liệu máy chủ ({formatVnd(order.subtotal)}). Hãy tải lại đơn.
        </p>
      ) : null}
    </section>
  );
}
