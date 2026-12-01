// Feeding status is calculated from the ledger, never stored (replaces the
// morningFedToday / eveningFedToday booleans). See docs/PLAN.md section 3.1.

import type { ArchivedDay, FeedingPlan, LedgerEntry, LedgerMonth } from "./types.ts";
import { monthKey, round, lastArchivableDay } from "./dates.ts";

/** Every live entry in a month, as one flat map (days are only a grouping). */
export function flatEntries(month: LedgerMonth): Record<string, LedgerEntry> {
  return Object.assign({}, ...Object.values(month.days));
}

/** Deterministic ID: two devices logging the same meal produce the same entry. */
export function feedingEventId(petId: string, localDate: string, slot: string): string {
  return `${petId}_${localDate}_${slot}`;
}

export function voidEventId(eventId: string): string {
  return `${eventId}__void`;
}

export function isVoided(entries: Record<string, LedgerEntry>, eventId: string): boolean {
  return voidEventId(eventId) in entries;
}

/** The live (not voided) entry for a meal: the base ID, or a re-log made after an undo. */
export function activeFeedingId(entries: Record<string, LedgerEntry>, baseId: string): string | null {
  const candidates = Object.keys(entries).filter(
    (id) => (id === baseId || id.startsWith(`${baseId}__relog_`)) && entries[id].type === "feeding.logged"
  );
  return candidates.find((id) => !isVoided(entries, id)) ?? null;
}

export type SlotStatus = { slot: string; fed: boolean; eventId: string; cups: number };

export function feedingStatus(
  plan: FeedingPlan,
  entries: Record<string, LedgerEntry>,
  petId: string,
  today: string
): SlotStatus[] {
  return Object.entries(plan.slots).map(([slot, s]) => {
    const baseId = feedingEventId(petId, today, slot);
    const active = activeFeedingId(entries, baseId);
    return { slot, fed: active !== null, eventId: active ?? baseId, cups: s.cups };
  });
}

export interface LogFeedingInput {
  petId: string;
  slot: string;
  localDate: string;
  loggedAt: string;
  bagRef: string;
  cups: number;
  densityOzPerCup: number;
  by: string;
  device: string;
  via: "button" | "quick_care_modal";
}

/**
 * Returns the ledger month with the feeding appended to its day. Logging the
 * same slot twice returns the month unchanged (idempotent). The ledger is
 * append-only: existing entries are never modified.
 */
export function appendFeeding(month: LedgerMonth, input: LogFeedingInput): LedgerMonth {
  if (monthKey(input.localDate) !== month.month) {
    throw new Error(`Entry for ${input.localDate} does not belong in ledger ${month.month}`);
  }
  const day = input.localDate;
  if (month.archivedDays?.[day]) throw new Error(`${day} is archived; it can't take new entries`);
  const dayEntries = month.days[day] ?? {};
  const id = feedingEventId(input.petId, day, input.slot);
  if (activeFeedingId(dayEntries, id) !== null) return month;
  const entryId = id in dayEntries ? `${id}__relog_${Object.keys(dayEntries).length}` : id;
  const entry: LedgerEntry = {
    type: "feeding.logged",
    slot: input.slot,
    localDate: day,
    loggedAt: input.loggedAt,
    bagRef: input.bagRef,
    amountCups: input.cups,
    amountOz: round(input.cups * input.densityOzPerCup, 3),
    by: input.by,
    device: input.device,
    via: input.via
  };
  return withEntry(month, day, entryId, entry);
}

function withEntry(month: LedgerMonth, day: string, entryId: string, entry: LedgerEntry): LedgerMonth {
  const days = { ...month.days, [day]: { ...(month.days[day] ?? {}), [entryId]: entry } };
  return { ...month, days, entryCount: month.entryCount + 1, lastDay: day, lastEntryId: entryId };
}

/** Appends a void entry (an "undo" that keeps history) on the same day as the original. */
export function appendVoid(
  month: LedgerMonth,
  eventId: string,
  meta: { loggedAt: string; by: string; device: string }
): LedgerMonth {
  const day = Object.keys(month.days).find((d) => eventId in month.days[d]);
  if (!day || isVoided(month.days[day], eventId)) return month;
  const entry: LedgerEntry = { type: "feeding.voided", refId: eventId, via: "button", localDate: day, ...meta };
  return withEntry(month, day, voidEventId(eventId), entry);
}

/**
 * Archives one past day: returns the day's entries for export and a month with
 * that day removed. Ounces fed per bag are kept, so food left stays exact.
 */
export function archiveDay(
  month: LedgerMonth,
  day: string,
  meta: { by: string; exportedAt: string; today: string; now?: string }
): { month: LedgerMonth; exported: { day: string; entries: Record<string, LedgerEntry> } } {
  if (day >= meta.today) throw new Error("Only past days can be archived");
  if (meta.now && day > lastArchivableDay(new Date(meta.now)))
    throw new Error(`${day} can't be archived until it has ended in every time zone (one-day margin)`);
  const entries = month.days[day];
  if (!entries) throw new Error(`No entries on ${day}`);
  const ozByBag: Record<string, number> = {};
  for (const [id, e] of Object.entries(entries)) {
    if (e.type === "feeding.logged" && e.bagRef && !isVoided(entries, id)) {
      ozByBag[e.bagRef] = round((ozByBag[e.bagRef] ?? 0) + (e.amountOz ?? 0), 3);
    }
  }
  const { [day]: _removed, ...days } = month.days;
  const archived: ArchivedDay = { exportedAt: meta.exportedAt, exportedBy: meta.by, entryCount: Object.keys(entries).length, ozByBag };
  return {
    month: {
      ...month,
      days,
      entryCount: month.entryCount - archived.entryCount,
      archivedDays: { ...(month.archivedDays ?? {}), [day]: archived }
    },
    exported: { day, entries }
  };
}

export function isOverCapacity(month: LedgerMonth): boolean {
  return month.entryCount > month.capacity;
}
