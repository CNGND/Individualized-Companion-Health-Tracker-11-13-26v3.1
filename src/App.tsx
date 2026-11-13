import { useEffect } from "react";
import { usePetStore } from "./store/usePetStore.ts";
import { DemoBanner } from "./components/DemoBanner.tsx";
import { Dossier } from "./components/Dossier.tsx";
import { TodayFeeding } from "./components/TodayFeeding.tsx";
import { InventoryCard } from "./components/InventoryCard.tsx";
import { PreventionCard } from "./components/PreventionCard.tsx";
import { VaccinesCard } from "./components/VaccinesCard.tsx";
import { ScalesCard } from "./components/ScalesCard.tsx";
import { FoodSafetyCard } from "./components/FoodSafetyCard.tsx";
import { QuickCare } from "./components/QuickCare.tsx";

export function App() {
  const refreshToday = usePetStore((s) => s.refreshToday);
  const callName = usePetStore((s) => s.parts.pet.demographics.callName);

  // Roll "today" over at the household's local midnight.
  useEffect(() => {
    const id = window.setInterval(refreshToday, 60_000);
    return () => window.clearInterval(id);
  }, [refreshToday]);

  return (
    <main className="app">
      <header className="header">
        <h1>{callName}'s health</h1>
      </header>
      <DemoBanner />
      <div className="grid" style={{ marginTop: 16 }}>
        <TodayFeeding />
        <Dossier />
        <InventoryCard />
        <PreventionCard />
        <VaccinesCard />
        <ScalesCard />
        <FoodSafetyCard />
      </div>
      <QuickCare />
    </main>
  );
}
