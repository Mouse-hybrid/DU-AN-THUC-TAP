import { createIdempotencyKey } from "../utils/idempotency";
import { apiRequest } from "./client";
import type { components } from "./schema";

export type ApprovalAction = components["schemas"]["ApproveRequest"]["action"];
export type ApprovalGrant = components["schemas"]["ApproveOut"];
export type ApproveBody = components["schemas"]["ApproveRequest"];

/** Câu 403 của backend khi mã duyệt sai/hết hạn/đã dùng. Các 403 khác (thiếu quyền, cần duyệt) thì mở hộp nhập PIN. */
export const INVALID_APPROVAL_TOKEN = "Mã duyệt không hợp lệ hoặc đã hết hạn";

/** POST /auth/approve: người duyệt nhập tên đăng nhập + PIN, nhận mã dùng một lần trong 60 giây. Không cần Idempotency-Key. */
export function requestApproval(body: ApproveBody): Promise<ApprovalGrant> {
  return apiRequest<ApprovalGrant, ApproveBody>("/auth/approve", {
    method: "POST",
    body,
    keepSessionOn401: true,
    // Không đổi dữ liệu nghiệp vụ nên backend không đòi khóa; client gửi khóa mới mỗi lần cho đồng nhất.
    idempotencyKey: createIdempotencyKey(),
  });
}

/** PUT /auth/pin: tự đặt hoặc đổi PIN 6 số, cần nhập lại mật khẩu. */
export function setPin(body: { current_password: string; pin: string }, idempotencyKey: string): Promise<{ has_pin: boolean }> {
  return apiRequest<{ has_pin: boolean }, { current_password: string; pin: string }>("/auth/pin", {
    method: "PUT",
    body,
    idempotencyKey,
  });
}

/** Header đính vào thao tác cần duyệt. */
export function approvalHeaders(token: string | undefined): Record<string, string> | undefined {
  return token ? { "X-Approval-Token": token } : undefined;
}
