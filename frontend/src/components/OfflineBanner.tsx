import { useEffect, useState } from "react";
import { LAST_ONLINE_KEY } from "../api/client";
import { Icon } from "./Icon";

function lastOnlineText(): string {
  const at = Number(localStorage.getItem(LAST_ONLINE_KEY));
  if (!at) return "";
  return ` · dữ liệu lúc ${new Date(at).toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" })}`;
}

export function OfflineBanner() {
  const [offline, setOffline] = useState(() => !navigator.onLine);

  useEffect(() => {
    const update = () => setOffline(!navigator.onLine);
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);

  if (!offline) return null;
  return (
    <div className="nova-offline-banner" role="status">
      <Icon name="wifi-off" />
      Đang mất mạng{lastOnlineText()}. Chỉ xem được; thao tác cần có mạng.
    </div>
  );
}
