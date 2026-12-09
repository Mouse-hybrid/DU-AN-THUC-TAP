import { useEffect, useState } from "react";

/** Khoảng chừa dưới mặt bằng (lề trang) khi co theo chiều cao màn hình; khung nằm trong thẻ thì truyền thêm lề thẻ. */
const BOTTOM_GAP = 24;
/** Dưới bề ngang này (điện thoại, máy tính bảng dọc) chỉ co theo chiều rộng; trang tự cuộn. */
const HEIGHT_FIT_MIN_WIDTH = 900;

/**
 * Tỉ lệ co mặt bằng (rộng `contentWidth` px) cho vừa khung chứa, không phóng to quá 1.
 * Có `contentHeight` thì co thêm cho vừa phần màn hình còn lại bên dưới khung, để cả trang không phải cuộn.
 * Trả về [ref gắn vào khung chứa, tỉ lệ]. Khung quá hẹp (điện thoại) thì dừng ở `min` và cuộn ngang.
 */
export function useFitScale(contentWidth: number, min = 0.45, contentHeight?: number, bottomGap = BOTTOM_GAP) {
  const [element, setElement] = useState<HTMLElement | null>(null);
  const [scale, setScale] = useState(1);
  useEffect(() => {
    if (!element) return;
    const update = () => {
      const style = getComputedStyle(element);
      const width = element.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      let next = width / contentWidth;
      if (contentHeight && window.innerWidth >= HEIGHT_FIT_MIN_WIDTH) {
        const top = element.getBoundingClientRect().top + window.scrollY;
        const padY = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);
        next = Math.min(next, (window.innerHeight - top - padY - bottomGap) / contentHeight);
      }
      setScale(Math.max(min, Math.min(1, next)));
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    // Phần phía trên khung đổi chiều cao (thông báo, bộ lọc) cũng làm đổi chỗ còn lại.
    observer.observe(document.body);
    window.addEventListener("resize", update);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", update);
    };
  }, [element, contentWidth, contentHeight, min, bottomGap]);
  return [setElement, scale] as const;
}
