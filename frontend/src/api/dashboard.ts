import { apiRequest } from "./client";
import type { components, paths } from "./schema";

export type DashboardResponse = paths["/api/v1/dashboard"]["get"]["responses"][200]["content"]["application/json"];
export type DashboardView = "waiter" | "kitchen" | "cashier";
export type WaiterDashboard = components["schemas"]["WaiterDashboardOut"];
export type KitchenDashboard = components["schemas"]["KitchenDashboardOut"];
export type CashierDashboard = components["schemas"]["CashierDashboardOut"];

export function getDashboard(view: DashboardView): Promise<DashboardResponse> {
  return apiRequest<DashboardResponse>(`/dashboard?view=${view}`);
}
