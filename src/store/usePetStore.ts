// Central store (Zustand). Components subscribe to just what they need, so no
// prop-drilling. Every number shown is derived from the pet root doc + ledger.
//
// Phase 0/1 note: the ledger persists to this device only (localStorage).
// Phase 1 swaps this for Firestore with offline persistence (src/lib/firebase.ts).

import { create } from "zustand";
import { persist } from "zustand/middleware";

import seedJson from "../../data/seed_template_v3.json";
import type { LedgerMonth, Seed } from "../domain/types.ts";
import { splitSeed } from "../domain/seed.ts";
import { localDate, monthKey } from "../domain/dates.ts";
import { appendFeeding, appendVoid, feedingEventId, activeFeedingId, flatEntries } from "../domain/feeding.ts";
import { activeBag } from "../domain/inventory.ts";

const parts = splitSeed(seedJson as unknown as Seed);
const seedLedgers: Record<string, LedgerMonth> = parts.ledgers;

function deviceLabel(): string {
  if (typeof navigator === "undefined") return "unknown";
  return /Mobi|Android|iPhone|iPad/.test(navigator.userAgent) ? "phone" : "desktop";
}

export interface PetState {
  parts: typeof parts;
  ledgers: Record<string, LedgerMonth>;
  today: string;
  refreshToday: () => void;
  logFeeding: (slot: string, via: "button" | "quick_care_modal") => void;
  undoFeeding: (slot: string) => void;
  resetDemo: () => void;
}

export const usePetStore = create<PetState>()(
  persist(
    (set, get) => ({
      parts,
      ledgers: seedLedgers,
      today: localDate(new Date(), parts.timezone),

      refreshToday: () => {
        const today = localDate(new Date(), parts.timezone);
        if (today !== get().today) set({ today });
      },

      logFeeding: (slot, via) => {
        const { pet, products } = get().parts;
        const today = localDate(new Date(), parts.timezone);
        const month = monthKey(today);
        // Meals come from the newest open bag (an old bag being mixed in stays open until finished).
        const open = activeBag(pet.inventory.bags);
        if (!open) return;
        const [bagRef, bag] = open;
        const density = products[bag.productRef].densityOzPerCup ?? 0;
        const ledger = get().ledgers[month] ?? { month, entryCount: 0, capacity: 200, days: {}, archivedDays: {} };
        const next = appendFeeding(ledger, {
          petId: pet.petId,
          slot,
          localDate: today,
          loggedAt: new Date().toISOString(),
          bagRef,
          cups: pet.feedingPlan.slots[slot].cups,
          densityOzPerCup: density,
          by: "user_demo_owner",
          device: deviceLabel(),
          via
        });
        if (next !== ledger) set({ today, ledgers: { ...get().ledgers, [month]: next } });
      },

      undoFeeding: (slot) => {
        const { pet } = get().parts;
        const today = localDate(new Date(), parts.timezone);
        const month = monthKey(today);
        const ledger = get().ledgers[month];
        if (!ledger) return;
        const id = activeFeedingId(ledger.days[today] ?? {}, feedingEventId(pet.petId, today, slot));
        if (!id) return;
        const next = appendVoid(ledger, id, {
          loggedAt: new Date().toISOString(),
          by: "user_demo_owner",
          device: deviceLabel()
        });
        set({ ledgers: { ...get().ledgers, [month]: next } });
      },

      resetDemo: () => set({ ledgers: seedLedgers })
    }),
    {
      name: "pet-health-demo-ledger-v4",
      partialize: (s) => ({ ledgers: s.ledgers })
    }
  )
);

/** All ledger entries across loaded months (inventory needs every feeding from the open bag). */
export function allEntries(ledgers: Record<string, LedgerMonth>) {
  return Object.assign({}, ...Object.values(ledgers).map(flatEntries));
}

/** Archived-day totals across loaded months (food left still counts archived feedings). */
export function allArchivedDays(ledgers: Record<string, LedgerMonth>) {
  return Object.assign({}, ...Object.values(ledgers).map((m) => m.archivedDays ?? {}));
}
