import { apiRequest } from "./client";
import type { components, paths } from "./schema";

export type KitchenQueueResponse = paths["/api/v1/kitchen/queue"]["get"]["responses"][200]["content"]["application/json"];
export type KitchenStationResponse = paths["/api/v1/kitchen/stations"]["get"]["responses"][200]["content"]["application/json"];
export type StartCookingResponse = paths["/api/v1/orders/{order_id}/items/{item_id}/start-cooking"]["post"]["responses"][200]["content"]["application/json"];
export type MarkReadyResponse = paths["/api/v1/orders/{order_id}/items/{item_id}/mark-ready"]["post"]["responses"][200]["content"]["application/json"];

export type QueueQuery = NonNullable<paths["/api/v1/kitchen/queue"]["get"]["parameters"]["query"]>;

export function listQueue({ status, station_id, item_status, delayed_only }: QueueQuery = {}): Promise<KitchenQueueResponse> {
  const query = new URLSearchParams();
  if (status) query.set("status", status);
  if (station_id) query.set("station_id", station_id);
  item_status?.forEach((itemStatus) => query.append("item_status", itemStatus));
  if (delayed_only) query.set("delayed_only", "true");
  const suffix = query.size > 0 ? `?${query.toString()}` : "";
  return apiRequest<KitchenQueueResponse>(`/kitchen/queue${suffix}`);
}

export function listStations(): Promise<KitchenStationResponse> {
  return apiRequest<KitchenStationResponse>("/kitchen/stations");
}

export function startCooking(orderId: string, itemId: string, idempotencyKey: string): Promise<StartCookingResponse> {
  return apiRequest<StartCookingResponse>(
    `/orders/${encodeURIComponent(orderId)}/items/${encodeURIComponent(itemId)}/start-cooking`,
    { method: "POST", idempotencyKey },
  );
}

export function markReady(orderId: string, itemId: string, idempotencyKey: string): Promise<MarkReadyResponse> {
  return apiRequest<MarkReadyResponse>(
    `/orders/${encodeURIComponent(orderId)}/items/${encodeURIComponent(itemId)}/mark-ready`,
    { method: "POST", idempotencyKey },
  );
}

export type ExpeditorTable = paths["/api/v1/kitchen/expeditor"]["get"]["responses"][200]["content"]["application/json"][number];

/** GET /kitchen/expeditor: mỗi bàn còn bao nhiêu món đang làm / đã xong, để gọi phục vụ mang ra cùng lúc. */
export function listExpeditor(): Promise<ExpeditorTable[]> {
  return apiRequest<ExpeditorTable[]>("/kitchen/expeditor");
}

/** POST .../recall: thu hồi món READY chưa ai lấy về lại bếp (quyền KITCHEN_ACTION, bắt buộc lý do). */
export function recallItem(orderId: string, itemId: string, reason: string, idempotencyKey: string): Promise<unknown> {
  return apiRequest<unknown, { reason: string }>(
    `/orders/${encodeURIComponent(orderId)}/items/${encodeURIComponent(itemId)}/recall`,
    { method: "POST", body: { reason }, idempotencyKey },
  );
}

type StationCreate = components["schemas"]["KitchenStationCreate"];
type StationUpdate = components["schemas"]["KitchenStationUpdate"];
export type KitchenStation = components["schemas"]["KitchenStationOut"];

export function createStation(body: StationCreate, idempotencyKey: string): Promise<KitchenStation> {
  return apiRequest<KitchenStation, StationCreate>("/kitchen/stations", { method: "POST", body, idempotencyKey });
}

/** Đổi tên hoặc bật/tắt trạm. */
export function updateStation(stationId: string, body: StationUpdate, idempotencyKey: string): Promise<KitchenStation> {
  return apiRequest<KitchenStation, StationUpdate>(`/kitchen/stations/${encodeURIComponent(stationId)}`, { method: "PATCH", body, idempotencyKey });
}

/** Xóa trạm tạo nhầm; trạm đã gắn món hoặc có phiếu bếp thì server trả 409 (hãy tắt trạm). */
export function deleteStation(stationId: string, idempotencyKey: string): Promise<void> {
  return apiRequest<void>(`/kitchen/stations/${encodeURIComponent(stationId)}`, { method: "DELETE", idempotencyKey });
}
