import { useEffect, useState } from "react";

/**
 * Tỉ lệ co mặt bằng (rộng `contentWidth` px) cho vừa khung chứa, không phóng to quá 1.
 * Trả về [ref gắn vào khung chứa, tỉ lệ]. Khung quá hẹp (điện thoại) thì dừng ở `min` và cuộn ngang.
 */
export function useFitScale(contentWidth: number, min = 0.45) {
  const [element, setElement] = useState<HTMLElement | null>(null);
  const [scale, setScale] = useState(1);
  useEffect(() => {
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setScale(Math.max(min, Math.min(1, entry.contentRect.width / contentWidth)));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [element, contentWidth, min]);
  return [setElement, scale] as const;
}
