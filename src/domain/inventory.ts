// Inventory is calculated from bags + ledger, never stored as a counter.
// See docs/PLAN.md sections 3.2 and 3.3.

import type { ArchivedDay, Bag, FeedingPlan, LedgerEntry } from "./types.ts";
import { addDays, round } from "./dates.ts";
import { isVoided } from "./feeding.ts";

export function dailyRationOz(plan: FeedingPlan, densityOzPerCup: number): number {
  const cups = Object.values(plan.slots).reduce((sum, s) => sum + s.cups, 0);
  return cups * densityOzPerCup;
}

export function ozFedFromBag(
  bagId: string,
  entries: Record<string, LedgerEntry>,
  archivedDays: Record<string, ArchivedDay> = {}
): number {
  const live = Object.entries(entries)
    .filter(([id, e]) => e.type === "feeding.logged" && e.bagRef === bagId && !isVoided(entries, id))
    .reduce((sum, [, e]) => sum + (e.amountOz ?? 0), 0);
  const archived = Object.values(archivedDays).reduce((sum, d) => sum + (d.ozByBag[bagId] ?? 0), 0);
  return live + archived;
}

export function bagRemainingOz(
  bagId: string,
  bag: Bag,
  entries: Record<string, LedgerEntry>,
  archivedDays: Record<string, ArchivedDay> = {}
): number {
  return Math.max(0, bag.sizeOz - ozFedFromBag(bagId, entries, archivedDays));
}

export interface ReorderPoint {
  retailer: string;
  leadTimeDays: number;
  reorderPointOz: number;
  reorderByDate: string;
  alreadyBelow: boolean;
}

export interface InventorySummary {
  remainingOz: number;
  dailyOz: number;
  daysOnHand: number;
  runOutDate: string;
  reorder: ReorderPoint[];
}

/**
 * asOf is today (household local date). pendingTodayOz is the food for today's
 * meals that aren't logged yet: it is set aside first, so the run-out date is the
 * same before breakfast, between meals and after dinner. Days are then counted
 * forward from the end of asOf.
 */
export function inventorySummary(params: {
  bags: Record<string, Bag>;
  entries: Record<string, LedgerEntry>;
  plan: FeedingPlan;
  densityOzPerCup: number;
  safetyBufferDays: number;
  retailers: Record<string, { leadTimeDays: number }>;
  asOf: string;
  pendingTodayOz?: number;
  archivedDays?: Record<string, ArchivedDay>;
}): InventorySummary {
  const { bags, entries, plan, densityOzPerCup, safetyBufferDays, retailers, asOf } = params;
  const pendingTodayOz = params.pendingTodayOz ?? 0;
  const remainingOz = Object.entries(bags)
    .filter(([, b]) => b.status !== "finished")
    .reduce((sum, [id, b]) => sum + bagRemainingOz(id, b, entries, params.archivedDays), 0);
  const dailyOz = dailyRationOz(plan, densityOzPerCup);
  const daysOnHand = dailyOz > 0 ? remainingOz / dailyOz : Infinity;
  const fullDaysAfterToday = dailyOz > 0 ? (remainingOz - pendingTodayOz) / dailyOz : Infinity;
  const reorder = Object.entries(retailers).map(([retailer, r]) => {
    const reorderPointOz = (r.leadTimeDays + safetyBufferDays) * dailyOz;
    const daysUntil = (remainingOz - pendingTodayOz - reorderPointOz) / dailyOz;
    return {
      retailer,
      leadTimeDays: r.leadTimeDays,
      reorderPointOz: round(reorderPointOz),
      reorderByDate: addDays(asOf, Math.max(0, Math.floor(daysUntil))),
      alreadyBelow: daysUntil <= 0
    };
  });
  return {
    remainingOz: round(remainingOz),
    dailyOz: round(dailyOz, 4),
    daysOnHand: round(daysOnHand),
    runOutDate: addDays(asOf, Math.max(0, Math.floor(fullDaysAfterToday))),
    reorder: reorder.sort((a, b) => a.reorderByDate.localeCompare(b.reorderByDate))
  };
}
