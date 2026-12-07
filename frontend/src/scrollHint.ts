// Dấu hiệu vuốt ngang: vùng cuộn ngang còn nội dung bị khuất thì mờ dần ở mép đó (CSS [data-scroll-hint]).
const SCROLLERS =
  ".nova-sidebar, .nova-admin-table-wrap, .nova-layout-scroll, .nova-category-tabs, .nova-kds-tabs, .nova-qr-cats, .nova-split-board, .nova-history-range";

export type ScrollHint = "left" | "right" | "both" | null;

export function scrollHint(scrollLeft: number, scrollWidth: number, clientWidth: number): ScrollHint {
  const left = scrollLeft > 2;
  const right = scrollLeft + clientWidth < scrollWidth - 2;
  return left && right ? "both" : left ? "left" : right ? "right" : null;
}

function update(el: HTMLElement) {
  const hint = scrollHint(el.scrollLeft, el.scrollWidth, el.clientWidth);
  if (hint) el.dataset.scrollHint = hint;
  else delete el.dataset.scrollHint;
}

export function startScrollHints() {
  let queued = false;
  // Khung cuộn đổi kích thước (xoay máy, đổi cỡ chữ khi đang mở trang) thì tính lại.
  // Theo dõi chính khung cuộn: khung app cao cố định nên body không đổi kích thước khi đổi cỡ chữ.
  const resizes = new ResizeObserver(() => schedule());
  const observed = new Set<HTMLElement>();
  const updateAll = () => {
    queued = false;
    for (const el of observed) {
      if (!el.isConnected) {
        resizes.unobserve(el);
        observed.delete(el);
      }
    }
    document.querySelectorAll<HTMLElement>(SCROLLERS).forEach((el) => {
      if (!observed.has(el)) {
        observed.add(el);
        resizes.observe(el);
      }
      update(el);
    });
  };
  const schedule = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(updateAll);
  };
  document.addEventListener(
    "scroll",
    (event) => {
      if (event.target instanceof HTMLElement && event.target.matches(SCROLLERS)) update(event.target);
    },
    { capture: true, passive: true },
  );
  window.addEventListener("resize", schedule);
  // Trang đổi nội dung (chuyển màn, tải xong dữ liệu) thì tính lại; chỉ theo dõi thêm/bớt node nên không tự kích lại.
  new MutationObserver(schedule).observe(document.body, { childList: true, subtree: true });
  schedule();
}
