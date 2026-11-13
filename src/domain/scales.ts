// Scores are calculated from the answers, never typed in (plan section 4.4).

import type { CbpiAnswers, H5m2Answers } from "./types.ts";
import { round } from "./dates.ts";

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

/** Canine Brief Pain Inventory: Pain Severity (mean of 4) and Pain Interference (mean of 6), each 0–10. */
export function cbpiScores(a: CbpiAnswers): { painSeverity: number; painInterference: number } {
  return {
    painSeverity: round(mean([a.worstPain, a.leastPain, a.averagePain, a.currentPain])),
    painInterference: round(
      mean([a.generalActivity, a.enjoymentOfLife, a.abilityToRise, a.abilityToWalk, a.abilityToRun, a.abilityToClimbStairs])
    )
  };
}

export const H5M2_ACCEPTABLE_MIN = 35;

/** HHHHHMM quality-of-life scale: 7 domains 0–10, total out of 70. */
export function h5m2Score(a: H5m2Answers): { total: number; max: 70; acceptable: boolean } {
  const total = a.hurt + a.hunger + a.hydration + a.hygiene + a.happiness + a.mobility + a.moreGoodDays;
  return { total, max: 70, acceptable: total >= H5M2_ACCEPTABLE_MIN };
}
