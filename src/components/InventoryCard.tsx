import { useMemo } from "react";
import { allArchivedDays, allEntries, usePetStore } from "../store/usePetStore.ts";
import { inventorySummary } from "../domain/inventory.ts";
import { feedingStatus } from "../domain/feeding.ts";
import { StatusChip } from "./StatusChip.tsx";
import { fmtDate } from "./labels.ts";

const RETAILER_LABEL: Record<string, string> = { chewy: "Chewy", amazon: "Amazon", "local-premier": "Local pickup" };

export function InventoryCard() {
  const { pet, products } = usePetStore((s) => s.parts);
  const ledgers = usePetStore((s) => s.ledgers);
  const today = usePetStore((s) => s.today);

  const summary = useMemo(() => {
    const entries = allEntries(ledgers);
    const openBag = Object.values(pet.inventory.bags).find((b) => b.status === "open");
    const density = openBag ? products[openBag.productRef].densityOzPerCup ?? 0 : 0;
    // Food for today's meals that aren't logged yet is set aside before counting days.
    const pendingTodayOz = feedingStatus(pet.feedingPlan, entries, pet.petId, today)
      .filter((s) => !s.fed)
      .reduce((sum, s) => sum + s.cups * density, 0);
    return inventorySummary({
      bags: pet.inventory.bags,
      entries,
      plan: pet.feedingPlan,
      densityOzPerCup: density,
      safetyBufferDays: pet.inventory.safetyBufferDays,
      retailers: pet.retailerPrefs,
      asOf: today,
      pendingTodayOz,
      archivedDays: allArchivedDays(ledgers)
    });
  }, [pet, products, ledgers, today]);

  const openBag = Object.values(pet.inventory.bags).find((b) => b.status === "open");
  const product = openBag ? products[openBag.productRef] : null;

  return (
    <section className="card">
      <h2>Food on hand</h2>
      {product && <p className="muted">{product.brand} {product.name} · <span className="num">{openBag!.sizeOz} oz</span> bag</p>}
      <div className="row">
        <div><div className="stat num">{summary.remainingOz.toFixed(2)} oz</div><div className="muted small">remaining</div></div>
        <div><div className="stat num">{summary.daysOnHand.toFixed(1)}</div><div className="muted small">days of food</div></div>
        <div><div className="stat num">{fmtDate(summary.runOutDate)}</div><div className="muted small">runs out</div></div>
      </div>
      <h2 style={{ marginTop: 20 }}>Reorder by</h2>
      <div className="table-wrap"><table>
        <thead><tr><th>Retailer</th><th>Lead time</th><th>Reorder at</th><th>By</th></tr></thead>
        <tbody>
          {summary.reorder.map((r) => (
            <tr key={r.retailer}>
              <td>{RETAILER_LABEL[r.retailer] ?? r.retailer}</td>
              <td className="num">{r.leadTimeDays} d</td>
              <td className="num">{r.reorderPointOz.toFixed(2)} oz</td>
              <td>{r.alreadyBelow ? <StatusChip status="due_soon" text="Order now" /> : <span className="num">{fmtDate(r.reorderByDate)}</span>}</td>
            </tr>
          ))}
        </tbody>
      </table></div>
      <p className="small muted">Reorder point = (lead time + {pet.inventory.safetyBufferDays}-day buffer) × daily ration ({summary.dailyOz.toFixed(2)} oz).</p>
    </section>
  );
}
