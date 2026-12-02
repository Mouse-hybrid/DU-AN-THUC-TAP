import { useState } from "react";

interface MenuThumbProps {
  name: string;
  src?: string | null | undefined;
  className?: string;
}

// Ảnh lấy từ image_url của món. Không có ảnh hoặc ảnh lỗi tải thì hiện ô chữ cái đầu.
export function MenuThumb({ name, src, className = "" }: MenuThumbProps) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const classes = `nova-thumb${className ? ` ${className}` : ""}`;
  if (src && src !== failedSrc) {
    return <img className={`${classes} nova-thumb--photo`} src={src} alt="" loading="lazy" decoding="async" onError={() => setFailedSrc(src)} />;
  }
  return <span className={classes} aria-hidden="true">{name.trim().charAt(0).toUpperCase() || "?"}</span>;
}
