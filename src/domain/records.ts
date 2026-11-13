// Record status is calculated from expirationDate vs today (plan D7, D8).

import type { ClinicalRecord, RecordCategory } from "./types.ts";
import { daysBetween } from "./dates.ts";

export type RecordStatus = "current" | "due_soon" | "overdue" | "demo" | "replaced";

/** How many days before expiry a record turns "due soon". */
export const DUE_SOON_DAYS: Record<RecordCategory, number> = {
  vaccine: 30,
  exam: 30,
  lab: 30,
  medication: 3,
  parasite_prevention: 7,
  supplement: 0
};

export function recordStatus(record: ClinicalRecord, today: string): RecordStatus {
  if (record.suppressAlerts) return "demo";
  const daysLeft = daysBetween(today, record.expirationDate);
  if (daysLeft < 0) return "overdue";
  if (daysLeft <= DUE_SOON_DAYS[record.category]) return "due_soon";
  return "current";
}

/**
 * A record is replaced when a later record does the same job: a later exam or lab,
 * a later dose of the same product, or a later vaccine covering all the same antigens.
 * Replaced records stay in the history but never raise alerts.
 */
export function replacedBy(records: Record<string, ClinicalRecord>, id: string): string | null {
  const r = records[id];
  const later = Object.entries(records).filter(
    ([otherId, o]) => otherId !== id && o.category === r.category && o.dateGiven > r.dateGiven
  );
  const hit = later.find(([, o]) => {
    if (r.category === "exam" || r.category === "lab") return true;
    if (r.category === "vaccine") return (r.antigens ?? []).every((a) => o.antigens?.includes(a));
    return Boolean(r.productName) && o.productName === r.productName;
  });
  return hit ? hit[0] : null;
}

/** Status for a record in context: "replaced" wins over its own expiry. */
export function recordStatusIn(records: Record<string, ClinicalRecord>, id: string, today: string): RecordStatus {
  return replacedBy(records, id) ? "replaced" : recordStatus(records[id], today);
}

export interface AntigenStatus {
  antigen: string;
  status: RecordStatus | "none";
  recordId?: string;
  expirationDate?: string;
  clinicOriginalText?: string;
}

/** "Is distemper current?" — one answer whatever each clinic called the vaccine. */
export function antigenStatus(
  records: Record<string, ClinicalRecord>,
  antigen: string,
  today: string
): AntigenStatus {
  const matches = Object.entries(records)
    .filter(([, r]) => r.category === "vaccine" && r.antigens?.includes(antigen))
    .sort(([, a], [, b]) => b.expirationDate.localeCompare(a.expirationDate));
  if (matches.length === 0) return { antigen, status: "none" };
  const [id, r] = matches[0];
  return {
    antigen,
    status: recordStatus(r, today),
    recordId: id,
    expirationDate: r.expirationDate,
    clinicOriginalText: r.clinicOriginalText
  };
}

export interface PestCoverage {
  pest: string;
  coveredUntil: string | null;
  recordId: string | null;
  status: RecordStatus | "gap";
}

/** Which record covers each pest, and until when. A gap is flagged even when other products are current. */
export function coverageMap(records: Record<string, ClinicalRecord>, today: string): PestCoverage[] {
  const pests = new Set<string>();
  const prevention = Object.entries(records).filter(([, r]) => r.category === "parasite_prevention");
  for (const [, r] of prevention) for (const [p, on] of Object.entries(r.coverage ?? {})) if (on) pests.add(p);
  return [...pests].sort().map((pest) => {
    const covering = prevention
      .filter(([, r]) => r.coverage?.[pest])
      .sort(([, a], [, b]) => b.expirationDate.localeCompare(a.expirationDate));
    if (covering.length === 0) return { pest, coveredUntil: null, recordId: null, status: "gap" };
    const [id, r] = covering[0];
    return { pest, coveredUntil: r.expirationDate, recordId: id, status: recordStatus(r, today) };
  });
}
