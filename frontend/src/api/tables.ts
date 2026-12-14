import type { components, paths } from "./schema";
import { apiRequest } from "./client";

export type TableListResponse = paths["/api/v1/tables"]["get"]["responses"][200]["content"]["application/json"];
export type TableDetailResponse = paths["/api/v1/tables/{table_id}"]["get"]["responses"][200]["content"]["application/json"];
export type MarkCleanResponse = paths["/api/v1/tables/{table_id}/mark-clean"]["post"]["responses"][200]["content"]["application/json"];

export function listTables(): Promise<TableListResponse> {
  return apiRequest<TableListResponse>("/tables");
}

export function getTable(tableId: string): Promise<TableDetailResponse> {
  return apiRequest<TableDetailResponse>(`/tables/${encodeURIComponent(tableId)}`);
}

export function markClean(tableId: string, idempotencyKey: string): Promise<MarkCleanResponse> {
  return apiRequest<MarkCleanResponse>(`/tables/${encodeURIComponent(tableId)}/mark-clean`, {
    method: "POST",
    idempotencyKey,
  });
}

export type TableTransferResponse = paths["/api/v1/tables/{table_id}/transfer"]["post"]["responses"][200]["content"]["application/json"];
export type TableMergeResponse = paths["/api/v1/tables/{table_id}/merge"]["post"]["responses"][200]["content"]["application/json"];

/** `capacityOverrideReason`: chỉ quyền OVERRIDE (Supervisor), khi bàn đích ít chỗ hơn số khách. */
export function transferTable(
  tableId: string,
  targetTableId: string,
  idempotencyKey: string,
  capacityOverrideReason?: string,
): Promise<TableTransferResponse> {
  const body: { target_table_id: string; capacity_override_reason?: string } = { target_table_id: targetTableId };
  if (capacityOverrideReason) body.capacity_override_reason = capacityOverrideReason;
  return apiRequest<TableTransferResponse, typeof body>(`/tables/${encodeURIComponent(tableId)}/transfer`, {
    method: "POST",
    body,
    idempotencyKey,
  });
}

export function mergeTables(tableId: string, tableIds: string[], idempotencyKey: string): Promise<TableMergeResponse> {
  return apiRequest<TableMergeResponse, { table_ids: string[] }>(`/tables/${encodeURIComponent(tableId)}/merge`, {
    method: "POST",
    body: { table_ids: tableIds },
    idempotencyKey,
  });
}

export type TableSession = components["schemas"]["TableSessionOut"];

/** PATCH /tables/{id}/session: sửa số khách của phiên đang mở (quyền TABLE_OPEN). */
export function updateTableSession(tableId: string, guestCount: number, idempotencyKey: string): Promise<TableSession> {
  return apiRequest<TableSession, { guest_count: number }>(`/tables/${encodeURIComponent(tableId)}/session`, {
    method: "PATCH",
    body: { guest_count: guestCount },
    idempotencyKey,
  });
}

/** POST /tables/{id}/session/cancel: hủy phiên chưa có món để bàn trống lại ngay. */
export function cancelTableSession(tableId: string, reason: string, idempotencyKey: string): Promise<TableOut> {
  return apiRequest<TableOut, { reason: string }>(`/tables/${encodeURIComponent(tableId)}/session/cancel`, {
    method: "POST",
    body: { reason },
    idempotencyKey,
  });
}

export type TableOut = components["schemas"]["TableOut"];
export type TableCreate = components["schemas"]["TableCreate"];
export type TableUpdate = components["schemas"]["TableUpdate"];

export function createTable(body: TableCreate, idempotencyKey: string): Promise<TableOut> {
  return apiRequest<TableOut, TableCreate>("/tables", { method: "POST", body, idempotencyKey });
}

export function updateTable(tableId: string, body: TableUpdate, idempotencyKey: string): Promise<TableOut> {
  return apiRequest<TableOut, TableUpdate>(`/tables/${encodeURIComponent(tableId)}`, {
    method: "PATCH",
    body,
    idempotencyKey,
    noRetry: true, // màn sơ đồ đọc lại vị trí trước khi cho thử lại
  });
}

/** Đánh lại mã bàn dạng B<số> thành B1..Bn liên tục (theo tầng rồi vị trí). Còn bàn có khách thì 409. */
export function renumberTables(idempotencyKey: string): Promise<{ renumbered: number }> {
  return apiRequest<{ renumbered: number }>("/tables/renumber", { method: "POST", idempotencyKey });
}
