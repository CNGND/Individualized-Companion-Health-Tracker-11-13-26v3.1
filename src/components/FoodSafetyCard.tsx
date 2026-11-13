import { usePetStore } from "../store/usePetStore.ts";
import { screenIngredients, type ScreenLabel } from "../domain/allergens.ts";
import { StatusChip } from "./StatusChip.tsx";

const LABEL_STATUS: Record<ScreenLabel, string> = {
  "contains listed allergen": "overdue",
  "possible: unclear ingredient": "due_soon",
  "ingredients incomplete": "none",
  "no listed match": "current"
};

export function FoodSafetyCard() {
  const { pet, products, allergenSynonyms, seed } = usePetStore((s) => s.parts);
  const allergens = Object.keys(pet.allergenProfile);
  const recallCount = Object.keys((seed.recalls as object) ?? {}).length;

  return (
    <section className="card">
      <h2>Food screen</h2>
      <div className="rows">
        {Object.entries(products).map(([id, p]) => {
          const r = screenIngredients(p.ingredientsText, p.ingredientsComplete, allergens, allergenSynonyms);
          return (
            <div key={id} className="row">
              <span>{p.brand} · {p.name}</span>
              <StatusChip status={LABEL_STATUS[r.label]} text={r.label} />
            </div>
          );
        })}
      </div>
      <p className="small muted">"No listed match" is the best result the app gives. It never says "safe", because a short ingredient list can miss something.</p>

      <h2 style={{ marginTop: 20 }}>Recall watch</h2>
      <p>{recallCount === 0 ? "No recalls loaded yet. Live FDA checks start in Phase 4." : `${recallCount} recalls loaded.`}</p>
    </section>
  );
}
