// Date helpers. All business dates are "YYYY-MM-DD" strings in the household's
// timezone, so "today" means the household's local day, not the device's.

/** Local calendar date (YYYY-MM-DD) for an instant in a given IANA timezone. */
export function localDate(instant: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(instant);
}

/** True for a real time zone name the device knows (IANA, e.g. "America/Detroit") or "UTC". */
export function isValidTimeZone(tz: unknown): boolean {
  if (typeof tz !== "string" || tz.length > 40) return false;
  if (tz !== "UTC" && !tz.includes("/")) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** UTC calendar date (YYYY-MM-DD) of an instant. */
export function utcDate(instant: Date): string {
  return instant.toISOString().slice(0, 10);
}

/**
 * Latest day that may be archived at this instant. Same one-day margin as the
 * security rules: a day must be before UTC yesterday, so it has ended in every time zone.
 */
export function lastArchivableDay(now: Date): string {
  return addDays(utcDate(new Date(now.getTime() - 86400000)), -1);
}

function toUtc(iso: string): number {
  const [y, m, d] = iso.split("-").map(Number);
  return Date.UTC(y, m - 1, d);
}

export function addDays(iso: string, days: number): string {
  return new Date(toUtc(iso) + days * 86400000).toISOString().slice(0, 10);
}

/** Whole days from a to b (positive when b is later). */
export function daysBetween(a: string, b: string): number {
  return Math.round((toUtc(b) - toUtc(a)) / 86400000);
}

export function monthKey(iso: string): string {
  return iso.slice(0, 7);
}

export function round(n: number, places = 2): number {
  const f = 10 ** places;
  return Math.round(n * f) / f;
}
