import { usePetStore } from "../store/usePetStore.ts";
import { CBPI_QOL, cbpiScores, h5m2Score } from "../domain/scales.ts";
import { fmtDate } from "./labels.ts";

export function ScalesCard() {
  const pet = usePetStore((s) => s.parts.pet);
  const evals = Object.entries(pet.evaluations).sort(([, a], [, b]) => a.evaluationDate.localeCompare(b.evaluationDate));

  return (
    <section className="card">
      <h2>Quarterly scales</h2>
      <div className="table-wrap"><table>
        <thead><tr><th>Quarter</th><th>H5M2 /70</th><th>CBPI pain</th><th>CBPI interference</th><th>BCS · MCS</th><th>Quality of life <span className="small muted">(optional)</span></th></tr></thead>
        <tbody>
          {evals.map(([id, e]) => {
            const h = h5m2Score(e.h5m2);
            const c = cbpiScores(e.cbpi);
            return (
              <tr key={id}>
                <td>{e.quarter} {e.year}<div className="small muted num">{fmtDate(e.evaluationDate)}</div></td>
                <td className="num">{h.total}</td>
                <td className="num">{c.painSeverity.toFixed(1)}</td>
                <td className="num">{c.painInterference.toFixed(1)}</td>
                <td><span className="num">{e.wsava.bcs}/9</span> · {e.wsava.mcs}</td>
                <td>{e.cbpiQualityOfLife ? CBPI_QOL[e.cbpiQualityOfLife] : <span className="muted">Not answered</span>}</td>
              </tr>
            );
          })}
        </tbody>
      </table></div>
      <p className="small muted">Scores are calculated from each answer. H5M2 of 35 or more is the acceptable quality-of-life line. Quality of life is the last question on the CBPI form: optional, and not part of either pain score.</p>
    </section>
  );
}
