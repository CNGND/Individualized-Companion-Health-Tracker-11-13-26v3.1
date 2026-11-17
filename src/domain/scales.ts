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
  observations: Record<string, Record<string, unknown>>;
  cbpiQualityOfLife?: number;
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
  if (e.cbpiQualityOfLife === undefined) warn("CBPI overall quality-of-life question not recorded");

  // WSAVA: BCS 1–9, MCS one of four grades.
  if (!Number.isInteger(e.wsava.bcs) || !inRange(e.wsava.bcs, 1, 9)) err(`WSAVA BCS must be a whole number 1–9 (got ${e.wsava.bcs})`);
  if (!["normal", "mild", "moderate", "marked"].includes(e.wsava.mcs)) err(`WSAVA MCS must be normal, mild, moderate or marked (got ${e.wsava.mcs})`);

  // GI: Purina fecal score 1–7.
  const fecal = e.observations.gi?.fecalScorePurina;
  if (fecal !== undefined && (!Number.isInteger(fecal) || !inRange(fecal, 1, 7))) err(`Purina fecal score must be 1–7 (got ${fecal})`);

  // Dental: AVDC/AAHA periodontal stage 0–4. Stage 1 means gingivitis is present.
  const stage = e.observations.dental?.periodontalStage;
  const gingivitis = e.observations.dental?.gingivitis;
  if (stage !== undefined && (!Number.isInteger(stage) || !inRange(stage, 0, 4))) err(`Periodontal stage must be 0–4 (got ${stage})`);
  if (stage === 1 && gingivitis === "none") warn("Periodontal stage 1 means gingivitis, but gingivitis is recorded as none");
  if (typeof stage === "number" && stage > 1 && gingivitis === "none") warn("A periodontal stage above 0 conflicts with no gingivitis");
  if (stage === 0 && gingivitis !== undefined && gingivitis !== "none") warn("Stage 0 (normal) conflicts with gingivitis recorded");

  return issues;
}
