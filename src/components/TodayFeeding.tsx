import { useMemo } from "react";
import { allEntries, usePetStore } from "../store/usePetStore.ts";
import { feedingStatus } from "../domain/feeding.ts";
import { StatusChip } from "./StatusChip.tsx";
import { fmtDate } from "./labels.ts";

export function useTodayFeeding() {
  const pet = usePetStore((s) => s.parts.pet);
  const ledgers = usePetStore((s) => s.ledgers);
  const today = usePetStore((s) => s.today);
  return useMemo(
    () => feedingStatus(pet.feedingPlan, allEntries(ledgers), pet.petId, today),
    [pet, ledgers, today]
  );
}

export function FeedingButtons({ via }: { via: "button" | "quick_care_modal" }) {
  const slots = useTodayFeeding();
  const logFeeding = usePetStore((s) => s.logFeeding);
  const undoFeeding = usePetStore((s) => s.undoFeeding);
  return (
    <div className="rows">
      {slots.map((s) => (
        <div className="row" key={s.slot}>
          <span>
            <strong style={{ textTransform: "capitalize" }}>{s.slot}</strong>{" "}
            <span className="num muted">{s.cups} cup</span>
          </span>
          {s.fed ? (
            <span className="row">
              <StatusChip status="current" text="Fed" />
              <button className="btn secondary" onClick={() => undoFeeding(s.slot)}>Undo</button>
            </span>
          ) : (
            <button className="btn primary" onClick={() => logFeeding(s.slot, via)}>Mark fed</button>
          )}
        </div>
      ))}
    </div>
  );
}

export function TodayFeeding() {
  const today = usePetStore((s) => s.today);
  return (
    <section className="card">
      <h2>Today · <span className="num">{fmtDate(today)}</span></h2>
      <FeedingButtons via="button" />
      <p className="small muted">Each tap adds one entry to this month's ledger. Undo adds a void entry; nothing is erased.</p>
    </section>
  );
}
