import { usePetStore } from "../store/usePetStore.ts";
import { CBPI_QOL, FMPI_SF, PAIN_INSTRUMENT, cbpiScores, h5m2Score } from "../domain/scales.ts";
import { fmtDate } from "./labels.ts";

export function ScalesCard() {
  const pet = usePetStore((s) => s.parts.pet);
  const isCat = PAIN_INSTRUMENT[pet.demographics.species] === "FMPI-sf";
  const evals = Object.entries(pet.evaluations).sort(([, a], [, b]) => a.evaluationDate.localeCompare(b.evaluationDate));

  return (
    <section className="card">
      <h2>Quarterly scales</h2>
      <div className="table-wrap"><table>
        <thead><tr><th>Quarter</th><th>H5M2 /70</th>
          {isCat
            ? <th>Feline pain index (FMPI-sf)</th>
            : <><th>CBPI pain</th><th>CBPI interference</th></>}
          <th>BCS · MCS</th>
          {!isCat && <th>Quality of life <span className="small muted">(optional)</span></th>}</tr></thead>
        <tbody>
          {evals.map(([id, e]) => {
            const h = h5m2Score(e.h5m2);
            const c = !isCat && e.cbpi ? cbpiScores(e.cbpi) : null;
            return (
              <tr key={id}>
                <td>{e.quarter} {e.year}<div className="small muted num">{fmtDate(e.evaluationDate)}</div></td>
                <td className="num">{h.total}</td>
                {isCat
                  ? <td className="muted">{FMPI_SF.status === "loaded" ? (e.fmpi ? "Answered" : "Not answered") : "Form not loaded yet"}</td>
                  : <>
                      <td className="num">{c ? c.painSeverity.toFixed(1) : "—"}</td>
                      <td className="num">{c ? c.painInterference.toFixed(1) : "—"}</td>
                    </>}
                <td><span className="num">{e.wsava.bcs}/9</span> · {e.wsava.mcs}</td>
                {!isCat && <td>{e.cbpiQualityOfLife ? CBPI_QOL[e.cbpiQualityOfLife] : <span className="muted">Not answered</span>}</td>}
              </tr>
            );
          })}
        </tbody>
      </table></div>
      <p className="small muted">Scores are calculated from each answer. H5M2 of 35 or more is the acceptable quality-of-life line.{isCat
        ? " Cats use the Feline Musculoskeletal Pain Index (short form), not CBPI. Its official form (© NC State University) loads before answers can be entered."
        : " Quality of life is the last question on the CBPI form: optional, and not part of either pain score."}</p>
    </section>
  );
}
