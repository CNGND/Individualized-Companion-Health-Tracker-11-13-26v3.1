// Reads the seed file into typed pieces and checks it against the plan's rules.
// Phase 0 deliverable: "the v2 backup imports and every correction shows up".

import type { AllergenSynonyms, LedgerMonth, Offer, Pet, Product, Seed, WeightBand } from "./types.ts";
import { checkEvaluation } from "./scales.ts";
import { flatEntries } from "./feeding.ts";
import { validatePrefs, type NotificationPrefs } from "./notifications.ts";
import { isValidTimeZone } from "./dates.ts";

export interface SeedParts {
  seed: Seed;
  pet: Pet;
  /** The earliest ledger month in the seed. */
  ledger: LedgerMonth;
  /** Every ledger month in the seed, keyed by YYYY-MM. */
  ledgers: Record<string, LedgerMonth>;
  products: Record<string, Product>;
  offers: Record<string, Offer>;
  bands: Record<string, WeightBand>;
  allergenSynonyms: Record<string, AllergenSynonyms>;
  vaccineAliases: Record<string, string[]>;
  antigenSpecies: Record<string, Array<"dog" | "cat">>;
  antigens: Record<string, string>;
  timezone: string;
}

export function splitSeed(seed: Seed): SeedParts {
  const petKey = Object.keys(seed).find((k) => /^pets\/[^/]+$/.test(k));
  const ledgerKeys = Object.keys(seed).filter((k) => /^pets\/[^/]+\/ledger\/\d{4}-\d{2}$/.test(k)).sort();
  if (!petKey || ledgerKeys.length === 0) throw new Error("Seed is missing a pets/{id} document or its ledger month");
  const ledgers = Object.fromEntries(ledgerKeys.map((k) => [(seed[k] as LedgerMonth).month, seed[k] as LedgerMonth]));
  const dictionaries = seed.dictionaries as Record<string, unknown>;
  return {
    seed,
    pet: seed[petKey] as Pet,
    ledger: seed[ledgerKeys[0]] as LedgerMonth,
    ledgers,
    products: seed["catalog/products"] as Record<string, Product>,
    offers: seed["catalog/offers"] as Record<string, Offer>,
    bands: dictionaries.weightBands as Record<string, WeightBand>,
    allergenSynonyms: dictionaries.allergenSynonyms as Record<string, AllergenSynonyms>,
    vaccineAliases: dictionaries.vaccineAliases as Record<string, string[]>,
    antigens: dictionaries.antigens as Record<string, string>,
    antigenSpecies: dictionaries.antigenSpecies as Record<string, Array<"dog" | "cat">>,
    timezone: seed.household.timezone
  };
}

export interface Issue {
  level: "error" | "warning";
  where: string;
  message: string;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const PLACEHOLDER = /^\[.*\]$/;

/** The feeding plan in effect on a local day: the current one, or the one it replaced. */
export function planOn(plan: Pet["feedingPlan"], day: string): { slots: Pet["feedingPlan"]["slots"] } | null {
  if (!plan.effectiveFrom || day >= plan.effectiveFrom) return plan;
  const p = plan.previous;
  return p && day >= p.effectiveFrom && day <= p.until ? p : null;
}

/** Checks the plan's rules. Errors fail CI; warnings are listed in the report. */
export function validateSeed(seed: Seed): Issue[] {
  const issues: Issue[] = [];
  const err = (where: string, message: string) => issues.push({ level: "error", where, message });
  const warn = (where: string, message: string) => issues.push({ level: "warning", where, message });

  if (!seed.meta.isDemoSeed) err("meta", "Seed must be flagged isDemoSeed: true");
  if (seed.meta.containsRealPII) err("meta", "Seed must not contain real PII");

  // PII: anything that looks like a real phone, email, or 15-digit microchip.
  const text = JSON.stringify(seed);
  if (/\(\d{3}\)\s?\d{3}-\d{4}/.test(text.replaceAll("(000) 000-0000", ""))) err("PII", "Found a real-looking phone number");
  if (/[A-Za-z0-9._%+-]+@(?!example\.com)[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.test(text)) err("PII", "Found a real-looking email address");
  if (/"\d{15}"/.test(text)) err("PII", "Found a 15-digit number (microchip?)");

  const { pet, ledgers, products, bands, allergenSynonyms } = splitSeed(seed);

  // Sex status options (plan D6).
  for (const s of ["intact_male", "intact_female", "neutered_male", "spayed_female", "unknown"]) {
    if (!pet.demographics.sexStatusOptions.includes(s as never)) err("demographics", `Missing sex status option ${s}`);
  }
  if (!pet.weights[pet.demographics.currentWeightRef]) err("demographics", "currentWeightRef points to no weight");

  // Records (plan D7, D8, section 4).
  for (const [id, r] of Object.entries(pet.records)) {
    const where = `records.${id}`;
    if (!ISO_DATE.test(r.dateGiven) || !ISO_DATE.test(r.expirationDate)) err(where, "dateGiven/expirationDate must be YYYY-MM-DD");
    else if (r.expirationDate < r.dateGiven) err(where, "expirationDate is before dateGiven");
    if ("status" in r) err(where, "status must not be stored (it is calculated)");
    if (r.category === "vaccine" && !(r.antigens && r.antigens.length)) err(where, "vaccine has no antigens");
    if (r.category === "vaccine" && !r.clinicOriginalText) err(where, "vaccine must keep clinicOriginalText");
    if (["vaccine", "parasite_prevention", "supplement"].includes(r.category)) {
      for (const f of ["productName", "manufacturer", "lotNumber"] as const) {
        if (!r[f]) err(where, `missing ${f}`);
      }
    }
    if (r.weightBandRef && !bands[r.weightBandRef]) err(where, `weightBandRef ${r.weightBandRef} not found`);
    if (r.weightAtDosingRef && !pet.weights[r.weightAtDosingRef]) err(where, `weightAtDosingRef ${r.weightAtDosingRef} not found`);
    if (r.category === "parasite_prevention" && r.provenance.source === "seed" && !r.suppressAlerts) {
      warn(where, "seed parasite record without suppressAlerts will raise real alerts in demo mode");
    }
  }

  // Evaluations: no stored scores, weights by reference (D9, D11, D12).
  for (const [id, e] of Object.entries(pet.evaluations)) {
    if (!pet.weights[e.wsava.weightRef]) err(`evaluations.${id}`, "wsava.weightRef points to no weight");
    if (JSON.stringify(e).includes('"score"')) err(`evaluations.${id}`, "numeric organ scores were removed (D9)");
    if (JSON.stringify(e).includes("chickenAvoided")) err(`evaluations.${id}`, "chickenAvoided moved to allergenProfile (D12)");
    for (const issue of checkEvaluation(e, pet.demographics.species)) {
      (issue.level === "error" ? err : warn)(`evaluations.${id}`, issue.message);
    }
    const w = pet.weights[e.wsava.weightRef];
    if (w && w.date !== e.evaluationDate) warn(`evaluations.${id}`, `weight is dated ${w.date}, evaluation ${e.evaluationDate}`);
  }

  // Ledger (section 2.1, 3), every month.
  for (const ledger of Object.values(ledgers)) {
    const entries = flatEntries(ledger);
    const L = `ledger/${ledger.month}`;
    for (const [day, dayEntries] of Object.entries(ledger.days)) {
      if (!day.startsWith(ledger.month)) err(L, `day ${day} is outside month ${ledger.month}`);
      for (const [id, e] of Object.entries(dayEntries)) {
        if (e.localDate !== day) err(`${L}.${id}`, `filed under ${day} but dated ${e.localDate}`);
      }
      if (ledger.archivedDays?.[day]) err(L, `${day} is both archived and live`);
    }
    if (ledger.entryCount !== Object.keys(entries).length) err(L, "entryCount does not match entries");
    if (ledger.lastEntryId && !(ledger.lastEntryId in entries)) err(L, "lastEntryId points to no entry");
    for (const [id, e] of Object.entries(entries)) {
      const bag = e.bagRef ? pet.inventory.bags[e.bagRef] : undefined;
      if (e.bagRef && !bag) err(`${L}.${id}`, `bagRef ${e.bagRef} not found`);
      else if (bag?.openedDate && e.localDate < bag.openedDate) err(`${L}.${id}`, `logged before bag ${e.bagRef} was opened`);
      // A logged meal matches the plan in effect that day, and its ounces match its bag's food.
      if (e.type === "feeding.logged" && e.slot && e.amountCups !== undefined) {
        const plan = planOn(pet.feedingPlan, e.localDate);
        const want = plan?.slots[e.slot]?.cups;
        if (want !== undefined && want !== e.amountCups) err(`${L}.${id}`, `${e.amountCups} cups logged, plan for ${e.localDate} says ${want}`);
        const d = bag ? products[bag.productRef]?.densityOzPerCup : null;
        if (d && e.amountOz !== undefined && Math.abs(e.amountOz - e.amountCups * d) > 0.001) err(`${L}.${id}`, `amountOz ${e.amountOz} does not match ${e.amountCups} cups of this food`);
      }
    }
  }
  const fp = pet.feedingPlan;
  const planCups = Object.values(fp.slots).reduce((t, x) => t + x.cups, 0);
  if (Math.abs(planCups - fp.dailyRationCups) > 1e-9) err("feedingPlan", `slots add to ${planCups} cups but dailyRationCups is ${fp.dailyRationCups}`);
  if (fp.previous && fp.effectiveFrom && fp.previous.until >= fp.effectiveFrom) err("feedingPlan.previous", "previous plan overlaps the current one");

  for (const [key, doc] of Object.entries(seed)) {
    if (!/^users\/[^/]+$/.test(key)) continue;
    const prefs = (doc as { notificationPrefs?: NotificationPrefs }).notificationPrefs;
    if (prefs) for (const f of validatePrefs(prefs)) err(`${key}.notificationPrefs`, `invalid ${f}`);
  }
  // Household time zone: a real name, so "today" is the household's local day.
  const tz = (seed.household as { timezone?: unknown }).timezone;
  if (!isValidTimeZone(tz)) err("household.timezone", `not a real time zone name: ${String(tz)}`);

  // Antigens: every code is in the dictionary and fits the pet's species; combination
  // names expand only to antigens of one species (rabies is shared by dogs and cats).
  const dict = seed.dictionaries as { antigens: Record<string, string>; antigenSpecies?: Record<string, string[]>; vaccineAliases: Record<string, string[]> };
  const sp = dict.antigenSpecies ?? {};
  for (const code of Object.keys(dict.antigens)) if (!sp[code]?.length) err(`dictionaries.antigenSpecies`, `${code} has no species`);
  for (const [alias, codes] of Object.entries(dict.vaccineAliases)) {
    for (const c of codes) if (!(c in dict.antigens)) err(`dictionaries.vaccineAliases.${alias}`, `unknown antigen ${c}`);
    const species = ["dog", "cat"].filter((s) => codes.every((c) => sp[c]?.includes(s)));
    if (species.length === 0) err(`dictionaries.vaccineAliases.${alias}`, "mixes dog-only and cat-only antigens");
  }
  const petSpecies = pet.demographics.species;
  for (const [id, r] of Object.entries(pet.records)) {
    for (const a of r.antigens ?? []) {
      if (!(a in dict.antigens)) err(`records.${id}`, `unknown antigen ${a}`);
      else if (!sp[a]?.includes(petSpecies)) err(`records.${id}`, `${a} (${dict.antigens[a]}) is not a ${petSpecies} antigen`);
    }
  }

  if (JSON.stringify(pet).includes("FedToday")) err("pet", "fed-today booleans must not be stored");

  // Food.
  for (const [id, b] of Object.entries(pet.inventory.bags)) {
    const p = products[b.productRef];
    if (!p) err(`inventory.bags.${id}`, `productRef ${b.productRef} not found`);
    else if (!p.densityOzPerCup) err(`catalog/products.${b.productRef}`, "open bag's product needs densityOzPerCup");
    if (PLACEHOLDER.test(b.lotNumber)) warn(`inventory.bags.${id}`, "lot number is a placeholder; recall matching needs the real lot");
  }
  for (const [id, p] of Object.entries(products)) {
    if (!p.ingredientsComplete) warn(`catalog/products.${id}`, "ingredient list incomplete; allergen screen will say so");
  }
  for (const a of Object.keys(pet.allergenProfile)) {
    if (!allergenSynonyms[a]) err("allergenProfile", `no synonym list for ${a}`);
  }
  for (const [id, o] of Object.entries(seed["catalog/offers"] as Record<string, Offer>)) {
    if (!o.source || !o.fetchedAt || !o.expireAt) err(`catalog/offers.${id}`, "offers need source, fetchedAt and expireAt");
    if (o.url && /amazon\.com\/.*dp\//.test(o.url)) err(`catalog/offers.${id}`, "unverified Amazon ASIN URLs were removed (D9)");
  }
  if (Object.keys((seed.recalls as object) ?? {}).length > 0) err("recalls", "recalls must start empty (only live FDA data)");

  return issues;
}
