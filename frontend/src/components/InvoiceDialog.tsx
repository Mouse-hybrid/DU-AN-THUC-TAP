import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { ApiError, getErrorMessage } from "../api/client";
import { getEInvoice, getInvoice, putVatRequest, retryEInvoice, type EInvoice, type Invoice } from "../api/invoice";
import { listPayments, type OrderPayments } from "../api/payments";
import { formatShortDateTime, formatVnd } from "../utils/format";
import { QrCode } from "./QrCode";
import { createIdempotencyKey } from "../utils/idempotency";
import { Button } from "./Button";
import { useDialogFocus } from "./useDialogFocus";

const STATUS_LABEL: Record<string, string> = {
  REQUESTED: "Đã nhận yêu cầu, chờ đơn thanh toán xong",
  PENDING: "Đang chờ gửi (tối đa vài phút)",
  RETRYING: "Gửi lỗi, hệ thống đang tự thử lại",
  ISSUED: "Đã phát hành",
  FAILED: "Gửi thất bại, cần gửi lại tay",
};

const METHOD_LABEL: Record<string, string> = { CASH: "Tiền mặt", CARD: "Thẻ", VNPAY: "VNPay", BANK_TRANSFER: "Chuyển khoản" };

const TAX_CODE = /^\d{10}(-\d{3})?$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function trimRate(value: string): string {
  const number = Number(value);
  return Number.isFinite(number) ? String(number).replace(".", ",") : "0";
}

interface InvoiceDialogProps {
  orderId: string;
  /** Có quyền PAYMENT_REFUND thì được gửi lại hóa đơn điện tử bằng tay. */
  canRetry: boolean;
  onClose: () => void;
}

/** Hóa đơn của một đơn (xem/in) và yêu cầu hóa đơn VAT công ty + trạng thái hóa đơn điện tử. */
export function InvoiceDialog({ orderId, canRetry, onClose }: InvoiceDialogProps) {
  const ref = useDialogFocus<HTMLDivElement>();
  const [invoice, setInvoice] = useState<Invoice | null>(null);
  const [einvoice, setEinvoice] = useState<EInvoice | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [error, setError] = useState("");
  const [taxCode, setTaxCode] = useState("");
  const [name, setName] = useState("");
  const [address, setAddress] = useState("");
  const [email, setEmail] = useState("");
  const [formError, setFormError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [retryReason, setRetryReason] = useState("");
  const [bank, setBank] = useState<OrderPayments["bank_transfer"]>(null);
  const [vatOpen, setVatOpen] = useState(false);
  const running = useRef(false);

  const fillForm = useCallback((value: EInvoice | null) => {
    setEinvoice(value);
    if (value) {
      setTaxCode(value.buyer_tax_code);
      setName(value.buyer_name);
      setAddress(value.buyer_address);
      setEmail(value.buyer_email);
    }
  }, []);

  const load = useCallback(async () => {
    setState("loading");
    try {
      const [loadedInvoice, loadedEInvoice, payments] = await Promise.all([
        getInvoice(orderId),
        getEInvoice(orderId).catch((failure: unknown) => {
          if (failure instanceof ApiError && failure.status === 404) return null;
          throw failure;
        }),
        // Mã VietQR in kèm hóa đơn tạm tính; không lấy được thì vẫn in hóa đơn bình thường.
        listPayments(orderId).catch(() => null),
      ]);
      setInvoice(loadedInvoice);
      setBank(payments?.bank_transfer ?? null);
      fillForm(loadedEInvoice);
      setVatOpen(loadedEInvoice !== null);
      setState("ready");
    } catch (failure) {
      setError(getErrorMessage(failure));
      setState("error");
    }
  }, [orderId, fillForm]);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && !running.current) onClose();
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const issued = einvoice?.status === "ISSUED";

  async function submitVat(event: FormEvent) {
    event.preventDefault();
    if (running.current || issued) return;
    setNotice("");
    const body = { buyer_tax_code: taxCode.trim(), buyer_name: name.trim(), buyer_address: address.trim(), buyer_email: email.trim() };
    if (!TAX_CODE.test(body.buyer_tax_code)) return setFormError("Mã số thuế gồm 10 số, hoặc 10 số kèm -xxx (chi nhánh).");
    if (!body.buyer_name) return setFormError("Vui lòng nhập tên công ty.");
    if (!body.buyer_address) return setFormError("Vui lòng nhập địa chỉ công ty.");
    if (!EMAIL.test(body.buyer_email)) return setFormError("Email nhận hóa đơn chưa đúng.");
    setFormError("");
    running.current = true;
    setBusy(true);
    try {
      fillForm(await putVatRequest(orderId, body, createIdempotencyKey()));
      setNotice("Đã lưu thông tin hóa đơn VAT.");
      const refreshed = await getInvoice(orderId).catch(() => null);
      if (refreshed) setInvoice(refreshed);
    } catch (failure) {
      setFormError(
        failure instanceof ApiError && failure.status === 409 ? "Hóa đơn đã phát hành hoặc đơn không có món, không sửa được."
          : failure instanceof ApiError && failure.status === 422 ? failure.message
            : getErrorMessage(failure),
      );
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  async function submitRetry() {
    if (running.current) return;
    const reason = retryReason.trim();
    if (reason.length < 3) return setFormError("Nhập lý do gửi lại (ít nhất 3 ký tự).");
    setFormError("");
    setNotice("");
    running.current = true;
    setBusy(true);
    try {
      const result = await retryEInvoice(orderId, reason, createIdempotencyKey());
      setEinvoice(result);
      setRetryReason("");
      setNotice(result.status === "ISSUED" ? "Đã phát hành hóa đơn điện tử." : "Đã gửi lại, nhà cung cấp chưa phản hồi thành công.");
    } catch (failure) {
      setFormError(
        failure instanceof ApiError && failure.status === 409 ? "Phiếu không còn ở trạng thái cần gửi lại. Đã tải lại."
          : getErrorMessage(failure),
      );
      void load();
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  const rates = invoice?.pricing_rates;
  const hasService = Number(invoice?.service_charge ?? 0) > 0;
  const hasTax = Number(invoice?.tax_total ?? 0) > 0;

  return (
    <div className="nova-dialog-backdrop" role="presentation">
      <div ref={ref} tabIndex={-1} className="nova-confirm-dialog nova-invoice-dialog" role="dialog" aria-modal="true" aria-labelledby="nova-invoice-title">
        <div className="nova-invoice-toolbar">
          <h2 id="nova-invoice-title">Hóa đơn</h2>
          <div className="nova-toolbar-actions">
            <Button variant="secondary" type="button" accessibleLabel="In hóa đơn" disabled={state !== "ready"} onClick={() => window.print()}>In</Button>
            <Button variant="secondary" type="button" accessibleLabel="Đóng hóa đơn" onClick={onClose}>Đóng</Button>
          </div>
        </div>
        {state === "loading" ? <p role="status">Đang tải hóa đơn…</p> : null}
        {state === "error" ? (
          <div className="nova-alert" role="alert">
            {error} <Button variant="secondary" type="button" accessibleLabel="Tải lại hóa đơn" onClick={() => void load()}>Thử lại</Button>
          </div>
        ) : null}
        {state === "ready" && invoice ? (
          <>
            <article className="nova-invoice-print" data-testid="invoice">
              <header>
                <strong>{invoice.outlet.name}</strong>
                {invoice.outlet.address ? <p>{invoice.outlet.address}</p> : null}
                {invoice.is_preview ? <p className="nova-invoice-preview">TẠM TÍNH — chưa thanh toán</p> : null}
                <p>Bàn {invoice.table_code} · {formatShortDateTime(invoice.paid_at ?? invoice.created_at)}</p>
              </header>
              <table>
                <thead><tr><th scope="col">Món</th><th scope="col">SL</th><th scope="col">Thành tiền</th></tr></thead>
                <tbody>
                  {invoice.items.map((item, index) => (
                    <tr key={`${item.name}-${index}`}>
                      <td>{item.name}{item.modifiers && item.modifiers.length > 0 ? <small> ({item.modifiers.join(", ")})</small> : null}</td>
                      <td>{item.quantity}</td>
                      <td>{formatVnd(item.line_total)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <dl className="nova-invoice-totals">
                <div><dt>Tạm tính</dt><dd>{formatVnd(invoice.subtotal)}</dd></div>
                {Number(invoice.discount_total) > 0 ? <div><dt>{invoice.discount_label || "Giảm giá"}</dt><dd>−{formatVnd(invoice.discount_total)}</dd></div> : null}
                {hasService && rates ? <div><dt>Phí phục vụ {trimRate(rates.service_charge_rate)}%</dt><dd>{formatVnd(invoice.service_charge)}</dd></div> : null}
                {hasTax && rates ? <div><dt>{rates.prices_include_vat ? `Đã gồm VAT ${trimRate(rates.vat_rate)}%` : `VAT ${trimRate(rates.vat_rate)}%`}</dt><dd>{formatVnd(invoice.tax_total)}</dd></div> : null}
                <div className="nova-invoice-grand"><dt>Tổng cộng</dt><dd>{formatVnd(invoice.total)}</dd></div>
              </dl>
              {invoice.payments.length > 0 ? (
                <ul className="nova-invoice-payments">
                  {invoice.payments.map((payment, index) => (
                    <li key={index}>
                      {METHOD_LABEL[payment.method] ?? payment.method}: {formatVnd(payment.amount)}
                      {Number(payment.refunded_amount) > 0 ? ` (đã hoàn ${formatVnd(payment.refunded_amount)})` : ""}
                      {payment.provider_txn_no ? ` · mã GD ${payment.provider_txn_no}` : ""}
                    </li>
                  ))}
                </ul>
              ) : null}
              {invoice.customer_phone_masked ? <p>Hội viên: {invoice.customer_phone_masked}</p> : null}
              {invoice.is_preview && bank ? (
                <div className="nova-invoice-qr" data-testid="invoice-vietqr">
                  <QrCode value={bank.qr_payload} size={160} label={`Mã VietQR chuyển khoản ${formatVnd(bank.amount)}`} />
                  <p>
                    Quét bằng app ngân hàng để chuyển khoản {formatVnd(bank.amount)}<br />
                    {bank.account_name} · {bank.account_no}<br />
                    Nội dung: {bank.purpose}
                  </p>
                </div>
              ) : null}
            </article>

            {!vatOpen ? (
              <div className="nova-invoice-vat">
                <p className="nova-readonly-note">Khách không cần hóa đơn công ty thì bỏ qua phần này.</p>
                <Button variant="secondary" type="button" accessibleLabel="Mở phần xuất hóa đơn VAT cho công ty" onClick={() => setVatOpen(true)}>Khách cần hóa đơn VAT công ty</Button>
              </div>
            ) : (
            <form className="nova-invoice-vat" aria-labelledby="nova-vat-title" onSubmit={(event) => void submitVat(event)} noValidate>
              <h3 id="nova-vat-title">Hóa đơn VAT cho công ty</h3>
              <p className="nova-readonly-note">
                Dùng khi khách muốn xuất hóa đơn đỏ (hóa đơn GTGT) để công ty khách thanh toán chi phí. Hỏi khách 4 thông tin
                đúng như giấy đăng ký thuế của công ty họ. Hóa đơn điện tử được gửi về email này sau khi đơn thanh toán xong.
              </p>
              {einvoice ? (
                <p className="nova-invoice-status" data-testid="einvoice-status" role="status">
                  <strong>{STATUS_LABEL[einvoice.status] ?? einvoice.status}</strong>
                  {einvoice.provider_invoice_no ? ` · Số HĐ ${einvoice.provider_invoice_no}` : ""}
                  {einvoice.provider_lookup_code ? ` · Mã tra cứu ${einvoice.provider_lookup_code}` : ""}
                  {einvoice.issued_at ? ` · ${formatShortDateTime(einvoice.issued_at)}` : ""}
                  {einvoice.last_error && (einvoice.status === "RETRYING" || einvoice.status === "FAILED") ? <small> — {einvoice.last_error} (đã thử {einvoice.attempts} lần)</small> : null}
                </p>
              ) : null}
              <div className="nova-field"><label htmlFor="nova-vat-tax">Mã số thuế công ty</label><input id="nova-vat-tax" inputMode="numeric" value={taxCode} disabled={busy || issued} placeholder="10 số, chi nhánh thêm -xxx" onChange={(event) => setTaxCode(event.target.value)} /></div>
              <div className="nova-field"><label htmlFor="nova-vat-name">Tên công ty (đầy đủ)</label><input id="nova-vat-name" value={name} maxLength={255} disabled={busy || issued} onChange={(event) => setName(event.target.value)} /></div>
              <div className="nova-field"><label htmlFor="nova-vat-address">Địa chỉ công ty</label><input id="nova-vat-address" value={address} maxLength={500} disabled={busy || issued} onChange={(event) => setAddress(event.target.value)} /></div>
              <div className="nova-field"><label htmlFor="nova-vat-email">Email nhận hóa đơn điện tử</label><input id="nova-vat-email" type="email" value={email} disabled={busy || issued} onChange={(event) => setEmail(event.target.value)} /></div>
              {formError ? <div className="nova-alert" role="alert">{formError}</div> : null}
              {notice ? <p className="nova-readonly-note" role="status">{notice}</p> : null}
              {issued ? <p className="nova-readonly-note">Hóa đơn đã phát hành nên không sửa được thông tin.</p> : (
                <Button variant="primary" type="submit" accessibleLabel="Lưu yêu cầu hóa đơn VAT" needsNetwork busy={busy}>{einvoice ? "Cập nhật thông tin" : "Lưu yêu cầu"}</Button>
              )}
              {einvoice && (einvoice.status === "FAILED" || einvoice.status === "RETRYING") ? (
                canRetry ? (
                  <div className="nova-invoice-retry">
                    <div className="nova-field"><label htmlFor="nova-retry-reason">Lý do gửi lại</label><input id="nova-retry-reason" value={retryReason} maxLength={255} disabled={busy} onChange={(event) => setRetryReason(event.target.value)} placeholder="Ví dụ: nhà cung cấp đã hoạt động lại" /></div>
                    <Button variant="secondary" type="button" accessibleLabel="Gửi lại hóa đơn điện tử" needsNetwork busy={busy} onClick={() => void submitRetry()}>Gửi lại ngay</Button>
                  </div>
                ) : <p className="nova-readonly-note">Chỉ quản lý được gửi lại hóa đơn điện tử bằng tay.</p>
              ) : null}
            </form>
            )}
          </>
        ) : null}
      </div>
    </div>
  );
}
