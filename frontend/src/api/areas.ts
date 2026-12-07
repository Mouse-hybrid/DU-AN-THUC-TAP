import type { components } from "./schema";
import { apiRequest } from "./client";

export type Area = components["schemas"]["AreaOut"];
export type AreaCreate = components["schemas"]["AreaCreate"];
export type AreaUpdate = components["schemas"]["AreaUpdate"];

export function listAreas(activeOnly = true): Promise<Area[]> {
  return apiRequest<Area[]>(`/areas?active_only=${activeOnly ? "true" : "false"}`);
}

export function createArea(body: AreaCreate, idempotencyKey: string): Promise<Area> {
  return apiRequest<Area, AreaCreate>("/areas", { method: "POST", body, idempotencyKey });
}

export function updateArea(areaId: string, body: AreaUpdate, idempotencyKey: string): Promise<Area> {
  return apiRequest<Area, AreaUpdate>(`/areas/${encodeURIComponent(areaId)}`, {
    method: "PATCH",
    body,
    idempotencyKey,
    noRetry: true, // màn sơ đồ đọc lại trước khi cho thử lại
  });
}
