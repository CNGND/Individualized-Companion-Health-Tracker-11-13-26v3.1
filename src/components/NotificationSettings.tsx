import { useEffect, useState } from "react";
import { useNotificationStore } from "../store/useNotificationStore.ts";
import { LEAD_DAY_CHOICES, describePrefs, type AlertKind, type Frequency, type NotificationPrefs } from "../domain/notifications.ts";

const KIND_LABELS: Record<AlertKind, { label: string; hint: string }> = {
  dueDate: { label: "Due dates", hint: "Vaccines, flea/tick and heartworm doses, exams" },
  reorder: { label: "Reorder reminders", hint: "When food reaches its reorder point" },
  recall: { label: "Food recalls", hint: "FDA recalls that match a brand or lot you use" }
};
const FREQ: { value: Frequency; label: string }[] = [
  { value: "asFound", label: "As soon as found" },
  { value: "daily", label: "Daily summary" },
  { value: "weekly", label: "Weekly summary" }
];
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const hourLabel = (h: number) => `${((h + 11) % 12) + 1}:00 ${h < 12 ? "AM" : "PM"}`;

export function NotificationSettings({ onClose }: { onClose: () => void }) {
  const saved = useNotificationStore((s) => s.prefs);
  const save = useNotificationStore((s) => s.save);
  const [draft, setDraft] = useState<NotificationPrefs>(saved);
  const set = (patch: Partial<NotificationPrefs>) => setDraft((d) => ({ ...d, ...patch }));
  const setKind = (k: AlertKind, v: boolean) => setDraft((d) => ({ ...d, kinds: { ...d.kinds, [k]: v } }));
  const off = !draft.enabled;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal settings" role="dialog" aria-modal="true" aria-labelledby="notif-title" onClick={(e) => e.stopPropagation()}>
        <h2 id="notif-title">Notifications</h2>

        <label className="switch-row master">
          <span><strong>Send me notifications</strong></span>
          <input type="checkbox" role="switch" checked={draft.enabled} onChange={(e) => set({ enabled: e.target.checked })} />
        </label>

        <fieldset disabled={off}>
          <legend>What to send</legend>
          {(Object.keys(KIND_LABELS) as AlertKind[]).map((k) => (
            <label key={k} className="switch-row">
              <span>{KIND_LABELS[k].label}<small className="muted">{KIND_LABELS[k].hint}</small></span>
              <input type="checkbox" role="switch" checked={draft.kinds[k]} onChange={(e) => setKind(k, e.target.checked)} />
            </label>
          ))}
          {draft.kinds.dueDate && (
            <label className="field">
              <span>Start due-date alerts</span>
              <select value={draft.dueLeadDays} onChange={(e) => set({ dueLeadDays: Number(e.target.value) as NotificationPrefs["dueLeadDays"] })}>
                {LEAD_DAY_CHOICES.map((d) => <option key={d} value={d}>{d === 0 ? "On the due date" : `${d} day${d > 1 ? "s" : ""} before`}</option>)}
              </select>
            </label>
          )}
        </fieldset>

        <fieldset disabled={off}>
          <legend>How often</legend>
          <div className="segmented" role="radiogroup" aria-label="How often">
            {FREQ.map((f) => (
              <label key={f.value} className={draft.frequency === f.value ? "on" : ""}>
                <input type="radio" name="freq" value={f.value} checked={draft.frequency === f.value} onChange={() => set({ frequency: f.value })} />
                {f.label}
              </label>
            ))}
          </div>
          {draft.frequency === "weekly" && (
            <label className="field"><span>Day</span>
              <select value={draft.weeklyDay} onChange={(e) => set({ weeklyDay: Number(e.target.value) })}>
                {DAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}
              </select>
            </label>
          )}
          {draft.frequency !== "asFound" && (
            <>
              <label className="field"><span>Around</span>
                <select value={draft.digestHour} onChange={(e) => set({ digestHour: Number(e.target.value) })}>
                  {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{hourLabel(h)}</option>)}
                </select>
              </label>
              {draft.kinds.recall && (
                <label className="switch-row">
                  <span>Send matching recalls right away<small className="muted">Don't hold them for the summary</small></span>
                  <input type="checkbox" role="switch" checked={draft.recallsRightAway} onChange={(e) => set({ recallsRightAway: e.target.checked })} />
                </label>
              )}
            </>
          )}
        </fieldset>

        <p className="summary" aria-live="polite">{describePrefs(draft)}</p>
        <p className="muted small">Times are approximate: checks run about once an hour and can be late. Due dates always show in the app, whatever you choose here.</p>

        <div className="actions">
          <button className="btn secondary" onClick={onClose}>Cancel</button>
          <button className="btn primary" onClick={() => { if (save(draft).length === 0) onClose(); }}>Save</button>
        </div>
      </div>
    </div>
  );
}
