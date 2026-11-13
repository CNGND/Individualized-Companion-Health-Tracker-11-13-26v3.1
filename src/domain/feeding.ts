// Feeding status is calculated from the ledger, never stored (replaces the
// morningFedToday / eveningFedToday booleans). See docs/PLAN.md section 3.1.

import type { FeedingPlan, LedgerEntry, LedgerMonth } from "./types.ts";
import { monthKey, round } from "./dates.ts";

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
 * Returns the ledger month with the feeding appended. Logging the same slot
 * twice returns the month unchanged (idempotent). The ledger is append-only:
 * existing entries are never modified.
 */
export function appendFeeding(month: LedgerMonth, input: LogFeedingInput): LedgerMonth {
  if (monthKey(input.localDate) !== month.month) {
    throw new Error(`Entry for ${input.localDate} does not belong in ledger ${month.month}`);
  }
  const id = feedingEventId(input.petId, input.localDate, input.slot);
  if (activeFeedingId(month.entries, id) !== null) return month;
  const entryId = id in month.entries ? `${id}__relog_${Object.keys(month.entries).length}` : id;
  const entry: LedgerEntry = {
    type: "feeding.logged",
    slot: input.slot,
    localDate: input.localDate,
    loggedAt: input.loggedAt,
    bagRef: input.bagRef,
    amountCups: input.cups,
    amountOz: round(input.cups * input.densityOzPerCup, 3),
    by: input.by,
    device: input.device,
    via: input.via
  };
  const entries = { ...month.entries, [entryId]: entry };
  return { ...month, entries, entryCount: Object.keys(entries).length };
}

/** Appends a void entry for an earlier feeding (an "undo" that keeps history). */
export function appendVoid(
  month: LedgerMonth,
  eventId: string,
  meta: { loggedAt: string; localDate: string; by: string; device: string }
): LedgerMonth {
  if (!(eventId in month.entries) || isVoided(month.entries, eventId)) return month;
  const entries = {
    ...month.entries,
    [voidEventId(eventId)]: { type: "feeding.voided", refId: eventId, via: "button", ...meta }
  };
  return { ...month, entries, entryCount: Object.keys(entries).length };
}

export function isOverCapacity(month: LedgerMonth): boolean {
  return month.entryCount > month.capacity;
}
