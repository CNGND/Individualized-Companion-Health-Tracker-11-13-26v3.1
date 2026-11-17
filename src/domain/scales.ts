// Scores are calculated from the answers, never typed in (plan section 4.4).

import type { CbpiAnswers, CbpiQualityOfLife, H5m2Answers } from "./types.ts";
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

/** CBPI overall quality-of-life answers, in order (optional question, not scored). */
export const CBPI_QOL: Record<CbpiQualityOfLife, string> = {
  poor: "Poor", fair: "Fair", good: "Good", veryGood: "Very Good", excellent: "Excellent"
};

export const H5M2_ACCEPTABLE_MIN = 35;

/** HHHHHMM quality-of-life scale: 7 domains 0–10, total out of 70. */
export function h5m2Score(a: H5m2Answers): { total: number; max: 70; acceptable: boolean } {
  const total = a.hurt + a.hunger + a.hydration + a.hygiene + a.happiness + a.mobility + a.moreGoodDays;
  return { total, max: 70, acceptable: total >= H5M2_ACCEPTABLE_MIN };
}

export interface ScaleIssue {
  level: "error" | "warning";
  message: string;
}

const inRange = (x: unknown, lo: number, hi: number) => typeof x === "number" && x >= lo && x <= hi;

/**
 * Cross-checks one quarterly evaluation against each scale's own rules.
 * Errors: values a scale can't produce. Warnings: combinations that contradict
 * each other, or a score sitting on a cutoff.
 */
export function checkEvaluation(e: {
  h5m2: H5m2Answers;
  cbpi: CbpiAnswers;
  wsava: { bcs: number; mcs: string };
  cbpiQualityOfLife?: string;
}): ScaleIssue[] {
  const issues: ScaleIssue[] = [];
  const err = (message: string) => issues.push({ level: "error", message });
  const warn = (message: string) => issues.push({ level: "warning", message });

  // H5M2 (HHHHHMM): 7 domains, each 0–10.
  for (const [k, v] of Object.entries(e.h5m2)) if (!inRange(v, 0, 10)) err(`H5M2 ${k} must be 0–10 (got ${v})`);
  if (h5m2Score(e.h5m2).total === H5M2_ACCEPTABLE_MIN) warn("H5M2 total is exactly 35: on the cutoff, review with your vet");

  // CBPI: 10 items, each 0–10.
  for (const [k, v] of Object.entries(e.cbpi)) if (!inRange(v, 0, 10)) err(`CBPI ${k} must be 0–10 (got ${v})`);
  const c = e.cbpi;
  if (!(c.leastPain <= c.averagePain && c.averagePain <= c.worstPain)) warn("CBPI: average pain should sit between least and worst");
  if (!(c.leastPain <= c.currentPain && c.currentPain <= c.worstPain)) warn("CBPI: current pain should sit between least and worst");
  // Optional: blank is fine; an answer must be one of the five on the form.
  if (e.cbpiQualityOfLife !== undefined && !(e.cbpiQualityOfLife in CBPI_QOL))
    err(`CBPI quality of life must be Poor, Fair, Good, Very Good or Excellent (got ${e.cbpiQualityOfLife})`);

  // WSAVA: BCS 1–9, MCS one of four grades.
  if (!Number.isInteger(e.wsava.bcs) || !inRange(e.wsava.bcs, 1, 9)) err(`WSAVA BCS must be a whole number 1–9 (got ${e.wsava.bcs})`);
  if (!["normal", "mild", "moderate", "marked"].includes(e.wsava.mcs)) err(`WSAVA MCS must be normal, mild, moderate or marked (got ${e.wsava.mcs})`);

  return issues;
}
