// Notification preferences: what each person wants pushed, and how often.
// Stored per person (users/{uid}.notificationPrefs), not per pet, so two people
// in one household can choose differently. The reminder job (GitHub Actions)
// calls deliveryPlan() for each person on every run (about hourly).

import { daysBetween } from "./dates.ts";

export type AlertKind = "dueDate" | "reorder" | "recall";
export type Frequency = "asFound" | "daily" | "weekly";

export interface NotificationPrefs {
  enabled: boolean;                          // master switch: false = nothing is sent
  kinds: Record<AlertKind, boolean>;         // each alert type on or off
  frequency: Frequency;                      // asFound = next job run; daily/weekly = one summary
  digestHour: number;                        // 0–23, household local time
  weeklyDay: number;                         // 0 = Sunday … 6 = Saturday
  dueLeadDays: 0 | 1 | 3 | 7 | 14;           // how early a due date starts alerting
  recallsRightAway: boolean;                 // a recall matching your food skips the summary wait
}

export const DEFAULT_PREFS: NotificationPrefs = {
  enabled: true,
  kinds: { dueDate: true, reorder: true, recall: true },
  frequency: "daily",
  digestHour: 8,
  weeklyDay: 0,
  dueLeadDays: 7,
  recallsRightAway: true
};

export const LEAD_DAY_CHOICES = [0, 1, 3, 7, 14] as const;

export interface PendingAlert {
  id: string;           // stable, e.g. "dueDate_vaccine_rabies_2027-08-01"
  kind: AlertKind;
  title: string;
  dueDate?: string;     // YYYY-MM-DD, for due-date alerts
}

export interface LocalNow { date: string; hour: number; weekday: number }

export interface SendState {
  sentIds: string[];        // alerts already sent (never sent twice)
  lastSummaryDate?: string; // YYYY-MM-DD of the last daily/weekly summary
}

export function validatePrefs(p: NotificationPrefs): string[] {
  const errs: string[] = [];
  if (!["asFound", "daily", "weekly"].includes(p.frequency)) errs.push("frequency");
  if (!Number.isInteger(p.digestHour) || p.digestHour < 0 || p.digestHour > 23) errs.push("digestHour");
  if (!Number.isInteger(p.weeklyDay) || p.weeklyDay < 0 || p.weeklyDay > 6) errs.push("weeklyDay");
  if (!(LEAD_DAY_CHOICES as readonly number[]).includes(p.dueLeadDays)) errs.push("dueLeadDays");
  for (const k of ["dueDate", "reorder", "recall"] as const) if (typeof p.kinds?.[k] !== "boolean") errs.push(`kinds.${k}`);
  return errs;
}

/** Has a due date come inside the person's lead window (or passed)? */
export function dueAlertActive(dueDate: string, today: string, leadDays: number): boolean {
  return daysBetween(today, dueDate) <= leadDays;
}

function summaryDue(p: NotificationPrefs, now: LocalNow, last?: string): boolean {
  if (now.hour < p.digestHour) return false;
  if (p.frequency === "daily") return last !== now.date;
  if (p.frequency === "weekly") {
    return now.weekday === p.weeklyDay && (last === undefined || daysBetween(last, now.date) >= 7);
  }
  return false;
}

/**
 * Decide which alerts to send to one person right now.
 * - Master switch off, or a kind turned off → those alerts are never sent.
 * - Due-date alerts wait until they're inside the lead window.
 * - asFound sends on the next job run; daily/weekly hold alerts for one summary.
 * - Matching recalls can skip the wait (recallsRightAway, on by default).
 */
export function deliveryPlan(
  p: NotificationPrefs,
  alerts: PendingAlert[],
  now: LocalNow,
  state: SendState
): { send: PendingAlert[]; asSummary: boolean } {
  if (!p.enabled) return { send: [], asSummary: false };
  const sent = new Set(state.sentIds);
  const eligible = alerts.filter((a) =>
    p.kinds[a.kind] &&
    !sent.has(a.id) &&
    (a.kind !== "dueDate" || (a.dueDate !== undefined && dueAlertActive(a.dueDate, now.date, p.dueLeadDays)))
  );
  if (p.frequency === "asFound") return { send: eligible, asSummary: false };

  const urgent = p.recallsRightAway ? eligible.filter((a) => a.kind === "recall") : [];
  if (summaryDue(p, now, state.lastSummaryDate)) return { send: eligible, asSummary: true };
  return { send: urgent, asSummary: false };
}

/** One sentence describing the current choice, shown under the settings. */
export function describePrefs(p: NotificationPrefs): string {
  if (!p.enabled) return "Notifications are off. Nothing will be sent.";
  const on = (["dueDate", "reorder", "recall"] as const).filter((k) => p.kinds[k]);
  if (on.length === 0) return "Every alert type is off. Nothing will be sent.";
  const names = { dueDate: "due dates", reorder: "reorder reminders", recall: "food recalls" };
  const list = on.map((k) => names[k]).join(", ");
  const hour = `${((p.digestHour + 11) % 12) + 1}${p.digestHour < 12 ? " AM" : " PM"}`;
  const days = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  const when = p.frequency === "asFound" ? "as soon as they're found (checked about once an hour)"
    : p.frequency === "daily" ? `in one summary each day around ${hour}`
    : `in one summary each ${days[p.weeklyDay]} around ${hour}`;
  const recall = p.kinds.recall && p.recallsRightAway && p.frequency !== "asFound" ? " Recalls matching your food come right away." : "";
  return `You'll get ${list} ${when}.${recall}`;
}
