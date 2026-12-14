import { apiRequest } from "./client";
import type { components, paths } from "./schema";

export type MenuCategoryListResponse = paths["/api/v1/menu/categories"]["get"]["responses"][200]["content"]["application/json"];
export type MenuListResponse = paths["/api/v1/menu"]["get"]["responses"][200]["content"]["application/json"];

type MenuQuery = NonNullable<paths["/api/v1/menu"]["get"]["parameters"]["query"]>;

export function listCategories(activeOnly = true): Promise<MenuCategoryListResponse> {
  return apiRequest<MenuCategoryListResponse>(`/menu/categories?active_only=${String(activeOnly)}`);
}

export function listMenu({ available_only, category_id, q }: MenuQuery = {}): Promise<MenuListResponse> {
  const query = new URLSearchParams();
  if (available_only !== undefined) query.set("available_only", String(available_only));
  if (category_id) query.set("category_id", category_id);
  const keyword = q?.trim();
  if (keyword) query.set("q", keyword);
  const suffix = query.size > 0 ? `?${query.toString()}` : "";
  return apiRequest<MenuListResponse>(`/menu${suffix}`);
}

export type MenuCategory = components["schemas"]["MenuCategoryOut"];
export type MenuCategoryCreate = components["schemas"]["MenuCategoryCreate"];
export type MenuCategoryUpdate = components["schemas"]["MenuCategoryUpdate"];
export type MenuItem = components["schemas"]["MenuItemOut"];
export type MenuItemCreate = components["schemas"]["MenuItemCreate"];
export type MenuItemUpdate = components["schemas"]["MenuItemUpdate"];

export function createCategory(body: MenuCategoryCreate, idempotencyKey: string): Promise<MenuCategory> {
  return apiRequest<MenuCategory, MenuCategoryCreate>("/menu/categories", { method: "POST", body, idempotencyKey });
}

export function updateCategory(categoryId: string, body: MenuCategoryUpdate, idempotencyKey: string): Promise<MenuCategory> {
  return apiRequest<MenuCategory, MenuCategoryUpdate>(`/menu/categories/${encodeURIComponent(categoryId)}`, {
    method: "PATCH",
    body,
    idempotencyKey,
  });
}

/** Thứ tự mới của cả danh sách nhóm (kéo thả); server đặt sort_order = vị trí. */
export function reorderCategories(ids: string[], idempotencyKey: string): Promise<MenuCategory[]> {
  return apiRequest<MenuCategory[], { ids: string[] }>("/menu/categories/order", { method: "PUT", body: { ids }, idempotencyKey });
}

/** Xóa nhóm chưa có món; còn món thì server trả 409. */
export function deleteCategory(categoryId: string, idempotencyKey: string): Promise<void> {
  return apiRequest<void>(`/menu/categories/${encodeURIComponent(categoryId)}`, { method: "DELETE", idempotencyKey });
}

export function createMenuItem(body: MenuItemCreate, idempotencyKey: string): Promise<MenuItem> {
  return apiRequest<MenuItem, MenuItemCreate>("/menu", { method: "POST", body, idempotencyKey });
}

export function updateMenuItem(itemId: string, body: MenuItemUpdate, idempotencyKey: string): Promise<MenuItem> {
  return apiRequest<MenuItem, MenuItemUpdate>(`/menu/${encodeURIComponent(itemId)}`, {
    method: "PATCH",
    body,
    idempotencyKey,
  });
}

export type ModifierGroup = components["schemas"]["ModifierGroupOut"];
export type ModifierOption = components["schemas"]["ModifierOptionOut"];

export function listModifiers(itemId: string, activeOnly = true): Promise<ModifierGroup[]> {
  return apiRequest<ModifierGroup[]>(`/menu/${encodeURIComponent(itemId)}/modifiers?active_only=${String(activeOnly)}`);
}

type ModifierGroupCreate = components["schemas"]["ModifierGroupCreate"];
type ModifierGroupUpdate = components["schemas"]["ModifierGroupUpdate"];
type ModifierOptionCreate = components["schemas"]["ModifierOptionCreate"];
type ModifierOptionUpdate = components["schemas"]["ModifierOptionUpdate"];

export function createModifierGroup(itemId: string, body: ModifierGroupCreate, idempotencyKey: string): Promise<ModifierGroup> {
  return apiRequest<ModifierGroup, ModifierGroupCreate>(`/menu/${encodeURIComponent(itemId)}/modifiers`, { method: "POST", body, idempotencyKey });
}

export function updateModifierGroup(groupId: string, body: ModifierGroupUpdate, idempotencyKey: string): Promise<ModifierGroup> {
  return apiRequest<ModifierGroup, ModifierGroupUpdate>(`/menu/modifiers/${encodeURIComponent(groupId)}`, { method: "PATCH", body, idempotencyKey });
}

export function addModifierOption(groupId: string, body: ModifierOptionCreate, idempotencyKey: string): Promise<ModifierOption> {
  return apiRequest<ModifierOption, ModifierOptionCreate>(`/menu/modifiers/${encodeURIComponent(groupId)}/options`, { method: "POST", body, idempotencyKey });
}

export function updateModifierOption(optionId: string, body: ModifierOptionUpdate, idempotencyKey: string): Promise<ModifierOption> {
  return apiRequest<ModifierOption, ModifierOptionUpdate>(`/menu/modifier-options/${encodeURIComponent(optionId)}`, { method: "PATCH", body, idempotencyKey });
}