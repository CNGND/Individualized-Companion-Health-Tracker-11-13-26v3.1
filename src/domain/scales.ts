// Scores are calculated from the answers, never typed in (plan section 4.4).

import type { CbpiAnswers, CbpiQualityOfLife, FmpiAnswers, H5m2Answers, Species } from "./types.ts";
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

/** Which owner pain questionnaire fits each species. CBPI is validated for dogs only. */
export const PAIN_INSTRUMENT: Record<Species, "CBPI" | "FMPI-sf"> = { dog: "CBPI", cat: "FMPI-sf" };

/**
 * Feline Musculoskeletal Pain Index, short form (FMPI-sf).
 * Copyright NC State University (Translational Research in Pain). Its terms require the form
 * be used exactly as published, and commercial use needs an NC State license. So this build
 * carries NO question wording and NO guessed item count or answer scale: those load from the
 * official form once obtained (cvm.ncsu.edu/fmpi). Until then, cat pain answers can't be
 * entered or scored, and nothing is invented.
 */
export const FMPI_SF = {
  status: "form-not-loaded" as "form-not-loaded" | "loaded",
  source: "https://cvm.ncsu.edu/fmpi/",
  itemCount: 0,
  answerMin: 0,
  answerMax: 0
};

/** FMPI-sf answers checked against the loaded form. Returns problems; empty means valid. */
export function checkFmpi(f: FmpiAnswers, form = FMPI_SF): string[] {
  if (form.status !== "loaded") return ["FMPI-sf form isn't loaded yet, so feline pain answers can't be checked or scored"];
  const errs: string[] = [];
  const keys = Object.keys(f.items);
  if (keys.length !== form.itemCount) errs.push(`FMPI-sf needs ${form.itemCount} answers (got ${keys.length})`);
  for (const [k, v] of Object.entries(f.items))
    if (!Number.isInteger(v) || v < form.answerMin || v > form.answerMax) errs.push(`FMPI-sf item ${k} must be ${form.answerMin}–${form.answerMax} (got ${v})`);
  return errs;
}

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
  cbpi?: CbpiAnswers;
  fmpi?: FmpiAnswers;
  wsava: { bcs: number; mcs: string };
  cbpiQualityOfLife?: string;
}, species: Species = "dog"): ScaleIssue[] {
  const issues: ScaleIssue[] = [];
  const err = (message: string) => issues.push({ level: "error", message });
  const warn = (message: string) => issues.push({ level: "warning", message });

  // H5M2 (HHHHHMM): 7 domains, each 0–10.
  for (const [k, v] of Object.entries(e.h5m2)) if (!inRange(v, 0, 10)) err(`H5M2 ${k} must be 0–10 (got ${v})`);
  if (h5m2Score(e.h5m2).total === H5M2_ACCEPTABLE_MIN) warn("H5M2 total is exactly 35: on the cutoff, review with your vet");

  // Pain questionnaire must match the species: CBPI for dogs, FMPI-sf for cats.
  if (species === "cat") {
    if (e.cbpi) err("CBPI is validated for dogs only: use the Feline Musculoskeletal Pain Index for cats");
    if (e.cbpiQualityOfLife !== undefined) err("CBPI quality of life is a dog question: not used for cats");
    if (e.fmpi) for (const m of checkFmpi(e.fmpi)) (FMPI_SF.status === "loaded" ? err : warn)(m);
  } else {
    if (e.fmpi) err("FMPI-sf is a feline questionnaire: use CBPI for dogs");
    if (!e.cbpi) err("CBPI answers missing");
  }
  if (e.cbpi && species === "dog") {
    // CBPI: 10 items, each 0–10.
    for (const [k, v] of Object.entries(e.cbpi)) if (!inRange(v, 0, 10)) err(`CBPI ${k} must be 0–10 (got ${v})`);
    const c = e.cbpi;
    if (!(c.leastPain <= c.averagePain && c.averagePain <= c.worstPain)) warn("CBPI: average pain should sit between least and worst");
    if (!(c.leastPain <= c.currentPain && c.currentPain <= c.worstPain)) warn("CBPI: current pain should sit between least and worst");
    // Optional: blank is fine; an answer must be one of the five on the form.
    if (e.cbpiQualityOfLife !== undefined && !(e.cbpiQualityOfLife in CBPI_QOL))
      err(`CBPI quality of life must be Poor, Fair, Good, Very Good or Excellent (got ${e.cbpiQualityOfLife})`);
  }

  // WSAVA: BCS 1–9, MCS one of four grades.
  if (!Number.isInteger(e.wsava.bcs) || !inRange(e.wsava.bcs, 1, 9)) err(`WSAVA BCS must be a whole number 1–9 (got ${e.wsava.bcs})`);
  if (!["normal", "mild", "moderate", "marked"].includes(e.wsava.mcs)) err(`WSAVA MCS must be normal, mild, moderate or marked (got ${e.wsava.mcs})`);

  return issues;
}
