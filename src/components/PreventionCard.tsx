import { useMemo } from "react";
import { usePetStore } from "../store/usePetStore.ts";
import { coverageMap } from "../domain/records.ts";
import { findBand } from "../domain/bands.ts";
import { StatusChip } from "./StatusChip.tsx";
import { PEST_LABEL, fmtDate } from "./labels.ts";

export function PreventionCard() {
  const { pet, bands } = usePetStore((s) => s.parts);
  const today = usePetStore((s) => s.today);
  const coverage = useMemo(() => coverageMap(pet.records, today), [pet, today]);
  const weight = pet.weights[pet.demographics.currentWeightRef];

  const products = Object.entries(pet.records).filter(([, r]) => r.category === "parasite_prevention");

  return (
    <section className="card">
      <h2>Parasite prevention</h2>
      <div className="table-wrap"><table>
        <thead><tr><th>Pest</th><th>Covered until</th><th>Status</th></tr></thead>
        <tbody>
          {coverage.map((c) => (
            <tr key={c.pest}>
              <td>{PEST_LABEL[c.pest] ?? c.pest}</td>
              <td className="num">{c.coveredUntil ? fmtDate(c.coveredUntil) : "—"}</td>
              <td><StatusChip status={c.status} /></td>
            </tr>
          ))}
        </tbody>
      </table></div>

      <h2 style={{ marginTop: 20 }}>Weight band check</h2>
      <div className="rows">
        {products.map(([id, r]) => {
          const productName = r.weightBandRef ? bands[r.weightBandRef]?.product : undefined;
          if (!productName) return null;
          const result = findBand(bands, productName, weight.weightLbs, weight.date, today);
          return (
            <div key={id} className="row">
              <span>{productName}</span>
              {result.kind === "band" ? (
                <span className="row">
                  <span className="num">
                    {result.band.minInclusive ? "" : ">"}{result.band.minLbs}–{result.band.maxLbs} lb
                  </span>
                  {result.nearEdge && <StatusChip status="action" text={`${result.edgeDistanceLbs} lb from edge · confirm with vet`} />}
                </span>
              ) : result.kind === "reweigh" ? (
                <StatusChip status="due_soon" text={`Weight is ${result.weightAgeDays} days old · re-weigh`} />
              ) : (
                <StatusChip status="action" text="Confirm band with your vet" />
              )}
            </div>
          );
        })}
      </div>
      <p className="small muted">Bands come from the manufacturer label. The app shows which band applies; it never changes a prescribed dose.</p>
    </section>
  );
}
