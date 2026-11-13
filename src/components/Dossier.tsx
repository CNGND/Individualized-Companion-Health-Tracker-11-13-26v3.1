import { usePetStore } from "../store/usePetStore.ts";
import { SEX_LABEL, ageFrom, fmtDate } from "./labels.ts";

export function Dossier() {
  const pet = usePetStore((s) => s.parts.pet);
  const today = usePetStore((s) => s.today);
  const d = pet.demographics;
  const weight = pet.weights[d.currentWeightRef];
  const allergens = Object.values(pet.allergenProfile);

  return (
    <section className="card">
      <h2>{d.fullName}</h2>
      <div className="rows">
        <div className="row"><span className="muted">Breed</span><span>{d.breedText}</span></div>
        <div className="row"><span className="muted">Sex</span><span>{SEX_LABEL[d.sexStatus]}</span></div>
        <div className="row">
          <span className="muted">Age</span>
          <span><span className="num">{ageFrom(d.dateOfBirth, today)}</span> · born <span className="num">{fmtDate(d.dateOfBirth)}</span></span>
        </div>
        <div className="row">
          <span className="muted">Weight</span>
          <span><span className="num">{weight.weightLbs.toFixed(1)} lb</span> · {fmtDate(weight.date)}</span>
        </div>
        <div className="row">
          <span className="muted">Sensitivities</span>
          <span>{allergens.length ? allergens.map((a) => `${a.allergen} (${a.severity})`).join(", ") : "None recorded"}</span>
        </div>
        <div className="row"><span className="muted">Microchip</span><span>{d.microchipNumber}</span></div>
      </div>
    </section>
  );
}
