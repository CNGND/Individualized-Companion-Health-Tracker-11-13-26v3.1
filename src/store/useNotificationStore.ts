// Notification preferences for the signed-in person.
// Phase 0/1: saved on this device only. Phase 1 writes the same object to
// users/{uid}.notificationPrefs (firestore.rules checks every field).
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { DEFAULT_PREFS, validatePrefs, type NotificationPrefs } from "../domain/notifications.ts";

interface NotificationState {
  prefs: NotificationPrefs;
  save: (next: NotificationPrefs) => string[];
}

export const useNotificationStore = create<NotificationState>()(
  persist(
    (set) => ({
      prefs: DEFAULT_PREFS,
      save: (next) => {
        const errs = validatePrefs(next);
        if (errs.length === 0) set({ prefs: next });
        return errs;
      }
    }),
    { name: "pet-health-notification-prefs" }
  )
);
