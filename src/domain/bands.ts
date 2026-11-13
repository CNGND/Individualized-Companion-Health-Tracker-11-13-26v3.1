// Weight-band lookup for weight-dosed products (plan section 4.3).
// The app shows which label band applies; it never picks one when unsure
// and never tells the owner to change a prescribed dose.

import type { WeightBand } from "./types.ts";
import { daysBetween, round } from "./dates.ts";

export const EDGE_MARGIN_LBS = 0.5;
export const STALE_WEIGHT_DAYS = 90;

export function inBand(band: WeightBand, lbs: number): boolean {
  const aboveMin = band.minInclusive ? lbs >= band.minLbs : lbs > band.minLbs;
  const belowMax = band.maxInclusive ? lbs <= band.maxLbs : lbs < band.maxLbs;
  return aboveMin && belowMax;
}

export type BandResult =
  | { kind: "band"; bandId: string; band: WeightBand; nearEdge: boolean; edgeDistanceLbs: number }
  | { kind: "ask_vet"; reason: "gap" | "above_top_band" | "below_bottom_band" | "no_bands" }
  | { kind: "reweigh"; weightAgeDays: number };

export function findBand(
  bands: Record<string, WeightBand>,
  product: string,
  lbs: number,
  weighedOn: string,
  today: string
): BandResult {
  const age = daysBetween(weighedOn, today);
  if (age > STALE_WEIGHT_DAYS) return { kind: "reweigh", weightAgeDays: age };

  const forProduct = Object.entries(bands).filter(([, b]) => b.product === product);
  if (forProduct.length === 0) return { kind: "ask_vet", reason: "no_bands" };

  const hit = forProduct.find(([, b]) => inBand(b, lbs));
  if (!hit) {
    const min = Math.min(...forProduct.map(([, b]) => b.minLbs));
    const max = Math.max(...forProduct.map(([, b]) => b.maxLbs));
    if (lbs > max) return { kind: "ask_vet", reason: "above_top_band" };
    if (lbs < min) return { kind: "ask_vet", reason: "below_bottom_band" };
    return { kind: "ask_vet", reason: "gap" };
  }
  const [bandId, band] = hit;
  const edgeDistanceLbs = round(Math.min(lbs - band.minLbs, band.maxLbs - lbs), 2);
  return { kind: "band", bandId, band, nearEdge: edgeDistanceLbs <= EDGE_MARGIN_LBS, edgeDistanceLbs };
}
