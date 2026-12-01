import { usePetStore } from "../store/usePetStore.ts";
import { antigenStatus, recordStatusIn } from "../domain/records.ts";
import { StatusChip } from "./StatusChip.tsx";
import { fmtDate } from "./labels.ts";

export function VaccinesCard() {
  const { pet, antigens, antigenSpecies, antigenGuidance } = usePetStore((s) => s.parts);
  const today = usePetStore((s) => s.today);
  const species = pet.demographics.species;
  // Only antigens that apply to this pet's species (from the dictionary; rabies applies to both).
  // Core antigens for this species always show; others only when the pet has a record for them.
  const hasRecord = (a: string) => Object.values(pet.records).some((r) => r.antigens?.includes(a));
  const relevant = Object.keys(antigens).filter(
    (a) => antigenSpecies[a]?.includes(species) && (antigenGuidance[a]?.[species]?.startsWith("core") || hasRecord(a))
  );

  const records = Object.entries(pet.records)
    .filter(([, r]) => r.category !== "parasite_prevention")
    .sort(([, a], [, b]) => a.expirationDate.localeCompare(b.expirationDate));

  return (
    <section className="card wide">
      <h2>Vaccines by antigen</h2>
      <div className="table-wrap"><table>
        <thead><tr><th>Antigen</th><th>WSAVA 2016</th><th>Clinic called it</th><th>Expires</th><th>Status</th></tr></thead>
        <tbody>
          {relevant.map((a) => {
            const s = antigenStatus(pet.records, a, today);
            return (
              <tr key={a}>
                <td>{antigens[a]}</td>
                <td className="muted">{antigenGuidance[a]?.[species] ?? "—"}</td>
                <td className="muted">{s.clinicOriginalText ?? "—"}</td>
                <td className="num">{s.expirationDate ? fmtDate(s.expirationDate) : "—"}</td>
                <td><StatusChip status={s.status} /></td>
              </tr>
            );
          })}
        </tbody>
      </table></div>

      <h2 style={{ marginTop: 20 }}>All records</h2>
      <div className="table-wrap"><table>
        <thead><tr><th>Record</th><th>Product · lot</th><th>Given</th><th>Expires</th><th>Status</th></tr></thead>
        <tbody>
          {records.map(([id, r]) => (
            <tr key={id}>
              <td>{r.clinicOriginalText ?? r.productName}<div className="small muted">{r.category}</div></td>
              <td className="small">{r.productName ?? "—"}{r.lotNumber ? ` · ${r.lotNumber}` : ""}</td>
              <td className="num">{fmtDate(r.dateGiven)}</td>
              <td className="num">{fmtDate(r.expirationDate)}</td>
              <td><StatusChip status={recordStatusIn(pet.records, id, today)} /></td>
            </tr>
          ))}
        </tbody>
      </table></div>
    </section>
  );
}
