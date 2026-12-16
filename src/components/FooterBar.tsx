import { useState } from "react";
import { QuickCare } from "./QuickCare.tsx";
import { NotificationSettings } from "./NotificationSettings.tsx";
import { useNotificationStore } from "../store/useNotificationStore.ts";

/** Bottom bar: Quick Care (log a meal) and Notifications (choose what gets pushed). */
export function FooterBar() {
  const [notifOpen, setNotifOpen] = useState(false);
  const enabled = useNotificationStore((s) => s.prefs.enabled);
  return (
    <footer className="footer-bar">
      <button className="btn secondary footer-btn" onClick={() => setNotifOpen(true)} aria-haspopup="dialog">
        Notifications <span className={`chip ${enabled ? "current" : "none"}`}>{enabled ? "On" : "Off"}</span>
      </button>
      <QuickCare />
      {notifOpen && <NotificationSettings onClose={() => setNotifOpen(false)} />}
    </footer>
  );
}
