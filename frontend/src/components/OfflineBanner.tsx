import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { LAST_ONLINE_KEY } from "../api/client";
import { loadEntries, OUTBOX_EVENT } from "../offline/outbox";
import { Icon } from "./Icon";

function lastOnlineText(): string {
  const at = Number(localStorage.getItem(LAST_ONLINE_KEY));
  if (!at) return "";
  return ` · dữ liệu lúc ${new Date(at).toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" })}`;
}

function countQueue() {
  const entries = loadEntries();
  return { waiting: entries.filter((entry) => entry.status === "pending").length, stuck: entries.filter((entry) => entry.status !== "pending").length };
}

export function OfflineBanner() {
  const [offline, setOffline] = useState(() => !navigator.onLine);
  const [queue, setQueue] = useState(countQueue);

  useEffect(() => {
    const update = () => {
      setOffline(!navigator.onLine);
      setQueue(countQueue());
    };
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    window.addEventListener(OUTBOX_EVENT, update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
      window.removeEventListener(OUTBOX_EVENT, update);
    };
  }, []);

  if (!offline && queue.waiting === 0 && queue.stuck === 0) return null;
  return (
    <div className="nova-offline-banner" role="status">
      <Icon name="wifi-off" />
      {offline ? `Đang mất mạng${lastOnlineText()}. Mở bàn, gọi món, gửi bếp vẫn làm được; sẽ tự gửi khi có mạng.` : "Đang gửi các thao tác lúc mất mạng."}
      {queue.waiting > 0 ? ` Chờ gửi: ${queue.waiting}.` : ""}
      {queue.stuck > 0 ? <> <Link to="/offline-queue">Chưa gửi được: {queue.stuck}, bấm để xử lý</Link></> : null}
    </div>
  );
}
