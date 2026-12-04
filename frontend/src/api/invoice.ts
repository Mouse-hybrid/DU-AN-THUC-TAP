import { apiRequest } from "./client";
import type { components } from "./schema";

export type Invoice = components["schemas"]["InvoiceOut"];
export type EInvoice = components["schemas"]["EInvoiceOut"];
export type VatRequestBody = components["schemas"]["VatRequestIn"];

/** GET /orders/{id}/invoice (quyền PROCESS_PAYMENT). Đơn chưa PAID thì `is_preview: true`. */
export function getInvoice(orderId: string): Promise<Invoice> {
  return apiRequest<Invoice>(`/orders/${encodeURIComponent(orderId)}/invoice`);
}

/** GET /orders/{id}/e-invoice: 404 = khách chưa yêu cầu hóa đơn VAT. */
export function getEInvoice(orderId: string): Promise<EInvoice> {
  return apiRequest<EInvoice>(`/orders/${encodeURIComponent(orderId)}/e-invoice`);
}

/** PUT /orders/{id}/vat-request: lưu thông tin công ty. Đơn đã PAID thì phiếu vào hàng chờ gửi ngay. */
export function putVatRequest(orderId: string, body: VatRequestBody, idempotencyKey: string): Promise<EInvoice> {
  return apiRequest<EInvoice, VatRequestBody>(`/orders/${encodeURIComponent(orderId)}/vat-request`, {
    method: "PUT",
    body,
    idempotencyKey,
  });
}

/** POST /orders/{id}/e-invoice/retry: gửi lại tay khi phiếu FAILED/RETRYING (quyền PAYMENT_REFUND, bắt buộc lý do). */
export function retryEInvoice(orderId: string, reason: string, idempotencyKey: string): Promise<EInvoice> {
  return apiRequest<EInvoice, { reason: string }>(`/orders/${encodeURIComponent(orderId)}/e-invoice/retry`, {
    method: "POST",
    body: { reason },
    idempotencyKey,
  });
}
