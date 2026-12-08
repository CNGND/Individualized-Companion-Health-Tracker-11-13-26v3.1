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
  /** Ounces left across every bag that isn't finished (different foods added as they are). */
  remainingOz: number;
  /** Cups left across those bags, each bag converted with its own food's density. */
  remainingCups: number;
  /** Daily ration in ounces of the active bag's food. */
  dailyOz: number;
  daysOnHand: number;
  runOutDate: string;
  reorder: ReorderPoint[];
}

/**
 * The bag new meals are logged from: the most recently opened bag that is still open.
 * While an old bag is mixed in during a food change, both stay open; the old one is
 * marked finished when it runs out.
 */
export function activeBag(bags: Record<string, Bag>): [string, Bag] | null {
  const open = Object.entries(bags).filter(([, b]) => b.status === "open");
  if (open.length === 0) return null;
  return open.reduce((a, b) => ((b[1].openedDate ?? "") >= (a[1].openedDate ?? "") ? b : a));
}

/**
 * asOf is today (household local date). pendingTodayOz is the food for today's
 * meals that aren't logged yet: it is set aside first, so the run-out date is the
 * same before breakfast, between meals and after dinner. Days are then counted
 * forward from the end of asOf.
 *
 * Food is counted in cups, because the plan is written in cups. Each bag's ounces
 * become cups with its own food's density (densityByProduct); a bag without one
 * uses densityOzPerCup, the active food's density. With one food this is the same
 * as dividing ounces by the daily ounces.
 */
export function inventorySummary(params: {
  bags: Record<string, Bag>;
  entries: Record<string, LedgerEntry>;
  plan: FeedingPlan;
  densityOzPerCup: number;
  densityByProduct?: Record<string, number | null>;
  safetyBufferDays: number;
  retailers: Record<string, { leadTimeDays: number }>;
  asOf: string;
  pendingTodayOz?: number;
  archivedDays?: Record<string, ArchivedDay>;
}): InventorySummary {
  const { bags, entries, plan, densityOzPerCup, safetyBufferDays, retailers, asOf } = params;
  const densityOf = (b: Bag) => params.densityByProduct?.[b.productRef] || densityOzPerCup;
  const left = Object.entries(bags)
    .filter(([, b]) => b.status !== "finished")
    .map(([id, b]) => ({ oz: bagRemainingOz(id, b, entries, params.archivedDays), density: densityOf(b) }));
  const remainingOz = left.reduce((sum, x) => sum + x.oz, 0);
  const remainingCups = left.reduce((sum, x) => sum + (x.density > 0 ? x.oz / x.density : 0), 0);
  const dailyCups = Object.values(plan.slots).reduce((sum, s) => sum + s.cups, 0);
  const dailyOz = dailyRationOz(plan, densityOzPerCup);
  const pendingCups = densityOzPerCup > 0 ? (params.pendingTodayOz ?? 0) / densityOzPerCup : 0;
  const ok = dailyCups > 0 && densityOzPerCup > 0;
  const daysOnHand = ok ? remainingCups / dailyCups : Infinity;
  const fullDaysAfterToday = ok ? (remainingCups - pendingCups) / dailyCups : Infinity;
  const reorder = Object.entries(retailers).map(([retailer, r]) => {
    const reorderPointCups = (r.leadTimeDays + safetyBufferDays) * dailyCups;
    const daysUntil = ok ? (remainingCups - pendingCups - reorderPointCups) / dailyCups : Infinity;
    return {
      retailer,
      leadTimeDays: r.leadTimeDays,
      reorderPointOz: round(reorderPointCups * densityOzPerCup),
      reorderByDate: addDays(asOf, Math.max(0, Math.floor(daysUntil))),
      alreadyBelow: daysUntil <= 0
    };
  });
  return {
    remainingOz: round(remainingOz),
    remainingCups: round(remainingCups),
    dailyOz: round(dailyOz, 4),
    daysOnHand: round(daysOnHand),
    runOutDate: addDays(asOf, Math.max(0, Math.floor(fullDaysAfterToday))),
    reorder: reorder.sort((a, b) => a.reorderByDate.localeCompare(b.reorderByDate))
  };
}
