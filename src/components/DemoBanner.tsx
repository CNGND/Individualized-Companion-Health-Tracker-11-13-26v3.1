import { usePetStore } from "../store/usePetStore.ts";

export function DemoBanner() {
  const isDemo = usePetStore((s) => s.parts.seed.meta.isDemoSeed);
  const resetDemo = usePetStore((s) => s.resetDemo);
  if (!isDemo) return null;
  return (
    <div className="banner" role="status">
      <span>
        <strong>Demo data.</strong> Names, lots, prices and parasite dates are placeholders. Feedings you log are
        saved on this device only.
      </span>
      <button className="btn secondary" onClick={resetDemo}>Reset demo</button>
    </div>
  );
}
