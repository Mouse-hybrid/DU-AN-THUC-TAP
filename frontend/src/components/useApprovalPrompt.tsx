import { useCallback, useRef, useState, type ReactNode } from "react";
import { INVALID_APPROVAL_TOKEN, type ApprovalAction } from "../api/approval";
import { ApiError } from "../api/client";
import { ApprovalDialog } from "./ApprovalDialog";

interface Ask {
  action: ApprovalAction;
  entityId: string;
  summary: string;
}

export interface ApprovalPrompt {
  /**
   * Chạy `run` không kèm mã. Nếu backend trả 403 vì thiếu quyền hoặc cần duyệt PIN thì mở hộp nhập PIN,
   * rồi chạy lại `run(token)`. Người dùng bấm Hủy hộp thì trả null (không báo lỗi). Lỗi khác ném lại như cũ.
   */
  withApproval: <T>(ask: Ask, run: (token: string | undefined) => Promise<T>) => Promise<T | null>;
  dialog: ReactNode;
}

/** Người dùng đóng hộp nhập PIN: dừng thao tác, không báo lỗi. */
export class ApprovalCancelled extends Error {
  constructor() {
    super("Approval cancelled");
    this.name = "ApprovalCancelled";
  }
}

export function needsApproval(error: unknown): boolean {
  return error instanceof ApiError && error.status === 403 && error.serverDetail !== INVALID_APPROVAL_TOKEN;
}

export function useApprovalPrompt(): ApprovalPrompt {
  const [pending, setPending] = useState<Ask | null>(null);
  const resolver = useRef<((token: string | null) => void) | null>(null);

  const askToken = useCallback((ask: Ask) => new Promise<string | null>((resolve) => {
    resolver.current = resolve;
    setPending(ask);
  }), []);

  const finish = useCallback((token: string | null) => {
    resolver.current?.(token);
    resolver.current = null;
    setPending(null);
  }, []);

  const withApproval = useCallback(async <T,>(ask: Ask, run: (token: string | undefined) => Promise<T>): Promise<T | null> => {
    try {
      return await run(undefined);
    } catch (error) {
      if (!needsApproval(error)) throw error;
    }
    // Mã hết hạn hoặc nhập sai giữa chừng: hỏi lại tối đa 3 lần rồi trả lỗi cho người gọi.
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const token = await askToken(ask);
      if (!token) return null;
      try {
        return await run(token);
      } catch (error) {
        if (!(error instanceof ApiError && error.status === 403)) throw error;
        if (attempt === 2) throw error;
      }
    }
    return null;
  }, [askToken]);

  const dialog = pending ? (
    <ApprovalDialog
      action={pending.action}
      entityId={pending.entityId}
      summary={pending.summary}
      onApproved={(token) => finish(token)}
      onCancel={() => finish(null)}
    />
  ) : null;

  return { withApproval, dialog };
}
