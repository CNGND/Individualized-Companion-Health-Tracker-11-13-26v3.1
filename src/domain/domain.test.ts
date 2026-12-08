// Domain tests: `npm test` (Node's built-in runner, no install needed).
// Expected values come from docs/PLAN.md and data/seed_template_v3.json.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import type { FeedingPlan, LedgerEntry, LedgerMonth, Seed } from "./types.ts";
import { planOn, splitSeed, validateSeed } from "./seed.ts";
import { addDays, daysBetween, isValidTimeZone, lastArchivableDay, localDate } from "./dates.ts";
import { appendFeeding, appendVoid, archiveDay, feedingStatus, flatEntries } from "./feeding.ts";
import { activeBag, inventorySummary } from "./inventory.ts";
import { antigenStatus, coverageMap, recordStatus, recordStatusIn, replacedBy } from "./records.ts";
import { findBand } from "./bands.ts";
import { FMPI_SF, PAIN_INSTRUMENT, cbpiScores, checkEvaluation, checkFmpi, h5m2Score } from "./scales.ts";
import { screenIngredients } from "./allergens.ts";

const seed = JSON.parse(readFileSync(new URL("../../data/seed_template_v3.json", import.meta.url), "utf8")) as Seed;
const parts = splitSeed(seed);
const { pet, products, bands, allergenSynonyms } = parts;
const seedLedger = parts.ledger;

// Most tests replay the 11/13 situation (both 11/12 meals + 11/13 breakfast),
// so their expected numbers stay fixed as more real meals are added to the seed.
function ledgerThrough(m: LedgerMonth, lastDay: string): LedgerMonth {
  const days = Object.fromEntries(Object.entries(m.days).filter(([d]) => d <= lastDay));
  const n = Object.values(days).reduce((t, d) => t + Object.keys(d).length, 0);
  const last = Object.keys(days).sort().at(-1)!;
  return { ...m, days, entryCount: n, lastDay: last, lastEntryId: Object.keys(days[last]).at(-1) };
}
const ledger = ledgerThrough(seedLedger, "2026-11-13");
const density = products["food-sbf-beef"].densityOzPerCup!;
// November replays use the plan and bag in effect then: 0.5 + 0.5 cup from the beef bag.
// The current plan (0.5 + 1.0 cup, Instinct bag) starts 12/8.
const prev = pet.feedingPlan.previous!;
const novPlan: FeedingPlan = { dailyRationCups: prev.dailyRationCups, slots: prev.slots };
const novBags = { "bag-2026-11-12-sbf-beef": pet.inventory.bags["bag-2026-11-12-sbf-beef"] };

test("seed passes validation with no errors", () => {
  const errors = validateSeed(seed).filter((i) => i.level === "error");
  assert.deepEqual(errors, []);
});

test("validator catches a stored status and a real phone number", () => {
  const bad = structuredClone(seed) as Seed & Record<string, any>;
  bad["pets/pet_ivory_demo"].records["rec-exam-2026"].status = "active";
  bad.household.members = [{ phone: "(313) 555-0100" }];
  const messages = validateSeed(bad).map((i) => i.message);
  assert.ok(messages.some((m) => m.includes("status must not be stored")));
  assert.ok(messages.some((m) => m.includes("phone")));
});

test("dates: local day follows the household timezone, not UTC", () => {
  // 11:30 pm in Detroit on 11/12 is already 11/13 in UTC.
  assert.equal(localDate(new Date("2026-11-13T04:30:00Z"), "America/Detroit"), "2026-11-12");
  assert.equal(addDays("2026-11-12", 30), "2026-12-12");
  assert.equal(daysBetween("2026-08-10", "2026-11-02"), 84);
});

test("feeding: both 11/12 meals fed; 11/13 breakfast fed, dinner not yet", () => {
  const s12 = feedingStatus(novPlan, flatEntries(ledger), pet.petId, "2026-11-12");
  assert.deepEqual(s12.map((s) => [s.slot, s.fed, s.cups]), [["breakfast", true, 0.5], ["dinner", true, 0.5]]);
  const s13 = feedingStatus(novPlan, flatEntries(ledger), pet.petId, "2026-11-13");
  assert.deepEqual(s13.map((s) => [s.slot, s.fed]), [["breakfast", true], ["dinner", false]]);
  const s14 = feedingStatus(novPlan, flatEntries(ledger), pet.petId, "2026-11-14");
  assert.ok(s14.every((s) => !s.fed), "a new day starts unfed");
});

const dinner13 = {
  petId: pet.petId,
  slot: "dinner",
  localDate: "2026-11-13",
  loggedAt: "2026-11-13T18:02:00-05:00",
  bagRef: "bag-2026-11-12-sbf-beef",
  cups: 0.5,
  densityOzPerCup: density,
  by: "user_demo_owner",
  device: "phone",
  via: "button" as const
};

test("feeding: the seed's 11/13 breakfast can't be logged twice", () => {
  const again = appendFeeding(ledger, { ...dinner13, slot: "breakfast", localDate: "2026-11-13" });
  assert.equal(again, ledger, "no change: the meal is already logged");
});

test("feeding: logging the same meal from two devices creates one entry", () => {
  const once = appendFeeding(ledger, dinner13);
  const twice = appendFeeding(once, { ...dinner13, device: "tablet", via: "quick_care_modal" });
  assert.equal(once.entryCount, 4);
  assert.equal(twice.entryCount, 4);
  assert.equal(flatEntries(twice)["pet_ivory_demo_2026-11-13_dinner"].amountOz, 0.763);
  assert.equal(ledger.entryCount, 3, "original month is not mutated");
});

test("feeding: undo keeps history, and the meal can be logged again", () => {
  const logged = appendFeeding(ledger, dinner13);
  const id = "pet_ivory_demo_2026-11-13_dinner";
  const voided = appendVoid(logged, id, { loggedAt: "2026-11-13T08:05:00-05:00", by: "user_demo_owner", device: "phone" });
  assert.equal(feedingStatus(novPlan, flatEntries(voided), pet.petId, "2026-11-13")[1].fed, false);
  assert.ok(id in flatEntries(voided), "original entry is kept");
  const relogged = appendFeeding(voided, dinner13);
  assert.equal(feedingStatus(novPlan, flatEntries(relogged), pet.petId, "2026-11-13")[1].fed, true);
});

test("feeding: an entry can't go into the wrong month's ledger", () => {
  assert.throws(() => appendFeeding(ledger, { ...dinner13, localDate: "2026-12-01" }));
});

const summaryArgs = (entries: Record<string, LedgerEntry>, asOf: string, pendingMeals = 0, archivedDays: LedgerMonth["archivedDays"] = {}) => ({
  bags: novBags,
  entries,
  plan: novPlan,
  densityOzPerCup: density,
  safetyBufferDays: pet.inventory.safetyBufferDays,
  retailers: pet.retailerPrefs,
  asOf,
  pendingTodayOz: pendingMeals * 0.5 * density,
  archivedDays
});

const only1112 = Object.fromEntries(Object.entries(flatEntries(ledger)).filter(([, e]) => e.localDate === "2026-11-12"));

test("inventory: after both 11/12 meals: 46.47 oz, 30.44 days, run-out 12/12", () => {
  const s = inventorySummary(summaryArgs(only1112, "2026-11-12"));
  assert.equal(s.remainingOz, 46.47);
  assert.equal(s.daysOnHand, 30.44);
  assert.equal(s.runOutDate, "2026-12-12");
});

test("inventory: after 11/13 breakfast: 45.71 oz, 29.94 days, run-out 12/12", () => {
  const s = inventorySummary(summaryArgs(flatEntries(ledger), "2026-11-13", 1));
  assert.equal(s.remainingOz, 45.71);
  assert.equal(s.daysOnHand, 29.94);
  assert.equal(s.runOutDate, "2026-12-12");
});

test("after 11/16 dinner: 9 meals, 41.13 oz, 26.94 days, run-out 12/12", () => {
  const through16 = ledgerThrough(seedLedger, "2026-11-16");
  for (const day of ["2026-11-14", "2026-11-15", "2026-11-16"]) {
    const st = feedingStatus(novPlan, flatEntries(through16), pet.petId, day);
    assert.ok(st.every((x) => x.fed), `${day}: both meals fed`);
  }
  assert.equal(through16.entryCount, 9);
  const s = inventorySummary(summaryArgs(flatEntries(through16), "2026-11-16", 0));
  assert.equal(s.remainingOz, 41.13);
  assert.equal(s.daysOnHand, 26.94);
  assert.equal(s.runOutDate, "2026-12-12");
});

test("after 11/23 dinner: 23 meals, 30.45 oz, 19.95 days, run-out 12/12", () => {
  const through23 = ledgerThrough(seedLedger, "2026-11-23");
  for (let d = 17; d <= 23; d++) {
    const st = feedingStatus(novPlan, flatEntries(through23), pet.petId, `2026-11-${d}`);
    assert.ok(st.every((x) => x.fed), `11/${d}: both meals fed`);
  }
  assert.equal(through23.entryCount, 23);
  const s = inventorySummary(summaryArgs(flatEntries(through23), "2026-11-23", 0));
  assert.equal(s.remainingOz, 30.45);
  assert.equal(s.daysOnHand, 19.95);
  assert.equal(s.runOutDate, "2026-12-12");
});

test("after 11/30 dinner: 37 meals, 19.77 oz, 12.95 days, run-out 12/12", () => {
  for (let d = 24; d <= 30; d++) {
    const st = feedingStatus(novPlan, flatEntries(seedLedger), pet.petId, `2026-11-${d}`);
    assert.ok(st.every((x) => x.fed), `11/${d}: both meals fed`);
  }
  assert.equal(seedLedger.entryCount, 37);
  const s = inventorySummary(summaryArgs(flatEntries(seedLedger), "2026-11-30", 0));
  assert.equal(s.remainingOz, 19.77);
  assert.equal(s.daysOnHand, 12.95);
  assert.equal(s.runOutDate, "2026-12-12");
  assert.deepEqual(s.reorder.map((r) => [r.retailer, r.reorderByDate]),
    [["chewy", "2026-12-06"], ["amazon", "2026-12-07"], ["local-premier", "2026-12-09"]]);
});

const instinct = "bag-2026-12-08-instinct-salmon";
const beef = "bag-2026-11-12-sbf-beef";
const allSeedEntries = () => Object.assign({}, ...Object.values(parts.ledgers).map(flatEntries)) as Record<string, LedgerEntry>;
const dbp = Object.fromEntries(Object.entries(products).map(([k, p]) => [k, p.densityOzPerCup]));

test("seed state on 12/8: 51 meals through 12/7 dinner; beef 9.09 oz + Instinct 272 oz; 47.75 days; run-out 1/23", () => {
  const dec = parts.ledgers["2026-12"];
  assert.equal(dec.entryCount, 14);
  for (let d = 1; d <= 7; d++) {
    const day = `2026-12-0${d}`;
    const st = feedingStatus(planOn(pet.feedingPlan, day) as FeedingPlan, flatEntries(dec), pet.petId, day);
    assert.deepEqual(st.map((x) => [x.fed, x.cups]), [[true, 0.5], [true, 0.5]], `${day}: both 0.5-cup meals fed`);
  }
  const entries = allSeedEntries();
  assert.equal(Object.keys(entries).length, 51);
  assert.ok(Object.values(entries).every((e) => e.bagRef === beef), "every meal through 12/7 came from the beef bag");
  const today = feedingStatus(pet.feedingPlan, entries, pet.petId, "2026-12-08");
  assert.deepEqual(today.map((x) => [x.slot, x.fed, x.cups]), [["breakfast", false, 0.5], ["dinner", false, 1]]);
  const iDensity = products["food-instinct-peakboost-salmon"].densityOzPerCup!;
  const s = inventorySummary({
    bags: pet.inventory.bags, entries, plan: pet.feedingPlan, densityOzPerCup: iDensity, densityByProduct: dbp,
    safetyBufferDays: pet.inventory.safetyBufferDays, retailers: pet.retailerPrefs, asOf: "2026-12-08", pendingTodayOz: 1.5 * iDensity
  });
  assert.equal(s.remainingCups, 71.62);
  assert.equal(s.daysOnHand, 47.75);
  assert.equal(s.runOutDate, "2027-01-23");
  assert.deepEqual(s.reorder.map((r) => [r.retailer, r.reorderByDate]),
    [["chewy", "2027-01-17"], ["amazon", "2027-01-18"], ["local-premier", "2027-01-20"]]);
  const beefOz = inventorySummary(summaryArgs(entries, "2026-12-08")).remainingOz;
  assert.equal(beefOz, 9.09);
  assert.deepEqual(seed.exportSnapshot, {
    ...(seed.exportSnapshot as object),
    asOfLocalDate: "2026-12-08",
    feedingStatus: { breakfast: null, dinner: null },
    openBagsRemainingOz: { [beef]: beefOz, [instinct]: pet.inventory.bags[instinct].sizeOz },
    remainingCups: s.remainingCups,
    daysOfFoodOnHand: s.daysOnHand,
    projectedRunOutDate: s.runOutDate
  });
});

test("food change: new meals log from the newest open bag, and each food's ounces become its own cups", () => {
  assert.equal(activeBag(pet.inventory.bags)?.[0], instinct);
  const beefDone = { ...pet.inventory.bags, [instinct]: { ...pet.inventory.bags[instinct], status: "finished" as const } };
  assert.equal(activeBag(beefDone)?.[0], beef, "a finished bag is never active");
  // 9.09 oz of freeze-dried beef is about 5.95 cups, not the 2.2 cups the same ounces of kibble would be.
  const iDensity = products["food-instinct-peakboost-salmon"].densityOzPerCup!;
  const onlyBeef = { [beef]: pet.inventory.bags[beef] };
  const args = { bags: onlyBeef, entries: allSeedEntries(), plan: pet.feedingPlan, densityOzPerCup: iDensity,
    safetyBufferDays: 3, retailers: {}, asOf: "2026-12-08" };
  assert.equal(inventorySummary({ ...args, densityByProduct: dbp }).remainingCups, 5.95);
  assert.equal(inventorySummary(args).remainingCups, 2.19);
  // The validator checks each meal against the plan for its day and its bag's open date.
  const bad = structuredClone(seed) as Seed & Record<string, any>;
  bad["pets/pet_ivory_demo/ledger/2026-12"].days["2026-12-07"]["pet_ivory_demo_2026-12-07_dinner"].amountCups = 1;
  bad["pets/pet_ivory_demo/ledger/2026-12"].days["2026-12-01"]["pet_ivory_demo_2026-12-01_breakfast"].bagRef = instinct;
  const messages = validateSeed(bad).map((i) => i.message);
  assert.ok(messages.some((m) => m.includes("plan for 2026-12-07 says 0.5")));
  assert.ok(messages.some((m) => m.includes(`logged before bag ${instinct} was opened`)));
});

test("inventory: run-out date doesn't jump during the day", () => {
  const morning = inventorySummary(summaryArgs(only1112, "2026-11-13", 2));
  const midday = inventorySummary(summaryArgs(flatEntries(ledger), "2026-11-13", 1));
  const evening = inventorySummary(summaryArgs(flatEntries(appendFeeding(ledger, dinner13)), "2026-11-13", 0));
  assert.deepEqual([morning.runOutDate, midday.runOutDate, evening.runOutDate], ["2026-12-12", "2026-12-12", "2026-12-12"]);
  assert.deepEqual(
    [morning, midday, evening].map((x) => x.reorder.find((r) => r.retailer === "chewy")!.reorderByDate),
    ["2026-12-06", "2026-12-06", "2026-12-06"]
  );
});

test("inventory: reorder-by dates per retailer (Chewy 12/06, Amazon 12/07, local 12/09)", () => {
  const s = inventorySummary(summaryArgs(flatEntries(ledger), "2026-11-13", 1));
  const byRetailer = Object.fromEntries(s.reorder.map((r) => [r.retailer, [r.reorderPointOz, r.reorderByDate]]));
  assert.deepEqual(byRetailer, {
    chewy: [9.16, "2026-12-06"],
    amazon: [7.63, "2026-12-07"],
    "local-premier": [4.58, "2026-12-09"]
  });
});

test("inventory: a voided feeding gives the food back", () => {
  const logged = appendFeeding(ledger, dinner13);
  const voided = appendVoid(logged, "pet_ivory_demo_2026-11-13_dinner", { loggedAt: "x", by: "u", device: "d" });
  assert.equal(inventorySummary(summaryArgs(flatEntries(logged), "2026-11-13")).remainingOz, 44.95);
  assert.equal(inventorySummary(summaryArgs(flatEntries(voided), "2026-11-13")).remainingOz, 45.71);
});

test("records: status is calculated, and demo parasite records never alert", () => {
  const r = pet.records;
  assert.equal(recordStatus(r["rec-vac-rabies-2025"], "2026-11-13"), "current");
  assert.equal(recordStatus(r["rec-supp-omega3"], "2026-11-13"), "due_soon");
  assert.equal(recordStatus(r["rec-supp-omega3"], "2026-11-14"), "overdue");
  assert.equal(recordStatus(r["rec-parasite-bravecto-2026-08"], "2026-11-13"), "demo");
  const real = { ...r["rec-parasite-bravecto-2026-08"], suppressAlerts: false };
  assert.equal(recordStatus(real, "2026-11-13"), "overdue");
});

test("records: a newer record replaces an older one, so the 2025 exam doesn't alert", () => {
  assert.equal(recordStatus(pet.records["rec-exam-2025"], "2026-11-13"), "overdue");
  assert.equal(replacedBy(pet.records, "rec-exam-2025"), "rec-exam-2026");
  assert.equal(recordStatusIn(pet.records, "rec-exam-2025", "2026-11-13"), "replaced");
  assert.equal(recordStatusIn(pet.records, "rec-exam-2026", "2026-11-13"), "current");
  assert.equal(replacedBy(pet.records, "rec-vac-rabies-2025"), null, "rabies is not replaced by a non-rabies vaccine");
});

test("records: 'is distemper current?' has one answer from the antigen map", () => {
  const s = antigenStatus(pet.records, "CDV", "2026-11-13");
  assert.equal(s.status, "current");
  assert.equal(s.expirationDate, "2027-08-01");
  assert.equal(s.clinicOriginalText, "DA2P-CPV Adult Yearly Booster");
  assert.equal(antigenStatus(pet.records, "FeLV", "2026-11-13").status, "none");
});

test("records: coverage map lists each pest with the record that covers it", () => {
  const map = Object.fromEntries(coverageMap(pet.records, "2026-11-13").map((c) => [c.pest, c.recordId]));
  assert.equal(map.heartworm, "rec-parasite-sentinel-2026-11");
  assert.equal(map.ticks, "rec-parasite-bravecto-2026-08");
  assert.equal(map.adultFleas, "rec-parasite-bravecto-2026-08");
});

test("bands: 21.8 lb → Sentinel 8.1–25 and Bravecto >9.9–22 with an edge warning", () => {
  const sentinel = findBand(bands, "Sentinel Spectrum Chews", 21.8, "2026-09-15", "2026-11-13");
  assert.equal(sentinel.kind, "band");
  if (sentinel.kind === "band") {
    assert.equal(sentinel.bandId, "band-sentinelspectrum-8.1-25");
    assert.equal(sentinel.nearEdge, false);
  }
  const bravecto = findBand(bands, "Bravecto Chews", 21.8, "2026-09-15", "2026-11-13");
  assert.equal(bravecto.kind, "band");
  if (bravecto.kind === "band") {
    assert.equal(bravecto.bandId, "band-bravecto-9.9-22");
    assert.equal(bravecto.nearEdge, true);
    assert.equal(bravecto.edgeDistanceLbs, 0.2);
  }
});

test("bands: 22.0 lb stays in Bravecto's 22-lb band; 22.1 moves up", () => {
  const at22 = findBand(bands, "Bravecto Chews", 22.0, "2026-11-13", "2026-11-13");
  const at221 = findBand(bands, "Bravecto Chews", 22.1, "2026-11-13", "2026-11-13");
  assert.ok(at22.kind === "band" && at22.bandId === "band-bravecto-9.9-22");
  assert.ok(at221.kind === "band" && at221.bandId === "band-bravecto-22-44");
});

test("bands: gaps, out-of-range and stale weights never get a pick", () => {
  assert.deepEqual(findBand(bands, "Sentinel Spectrum Chews", 8.05, "2026-11-13", "2026-11-13"), { kind: "ask_vet", reason: "gap" });
  assert.deepEqual(findBand(bands, "Sentinel Spectrum Chews", 120, "2026-11-13", "2026-11-13"), { kind: "ask_vet", reason: "above_top_band" });
  assert.equal(findBand(bands, "Sentinel Spectrum Chews", 21.8, "2026-06-12", "2026-11-13").kind, "reweigh");
  assert.deepEqual(findBand(bands, "Unknown Product", 21.8, "2026-11-13", "2026-11-13"), { kind: "ask_vet", reason: "no_bands" });
});

test("scales: CBPI and H5M2 scores are calculated from answers", () => {
  const q1 = pet.evaluations["eval-2026-Q1"];
  assert.deepEqual(cbpiScores(q1.cbpi!), { painSeverity: 1, painInterference: 1.17 });
  const q3 = pet.evaluations["eval-2026-Q3"];
  assert.deepEqual(cbpiScores(q3.cbpi!), { painSeverity: 0.5, painInterference: 0.67 });
  assert.deepEqual(h5m2Score(q3.h5m2), { total: 66, max: 70, acceptable: true });
  assert.equal(h5m2Score(q1.h5m2).total, 60);
});

test("allergens: never 'safe' — four honest labels", () => {
  const screen = (text: string, complete = true) => screenIngredients(text, complete, ["chicken"], allergenSynonyms);
  assert.equal(screen("Beef, Beef Heart, Chicken Fat, Kelp").label, "contains listed allergen");
  assert.deepEqual(screen("Beef, Chicken Fat").matched, ["chicken", "chicken fat"]);
  assert.equal(screen("Beef, poultry by product").label, "contains listed allergen");
  assert.equal(screen("Venison, Natural Flavors").label, "possible: unclear ingredient");
  assert.equal(screen("Beef, Beef Liver", false).label, "ingredients incomplete");
  assert.equal(screen("Beef, Beef Liver, Kelp").label, "no listed match");
  assert.deepEqual(screen("Beef, Dried Egg Product").related, ["egg", "dried egg product"]);
  assert.equal(screen("Beef, Dried Egg Product").label, "no listed match", "related terms inform, they don't flag");
  assert.equal(screenIngredients(products["food-sbf-beef"].ingredientsText, false, ["chicken"], allergenSynonyms).label, "ingredients incomplete");
});

test("scale cross-check: seed scores are all in range; no liver, GI or dental checklists remain", () => {
  const byQuarter = Object.fromEntries(
    Object.values(pet.evaluations).map((e) => [`${e.year}-${e.quarter}`, checkEvaluation(e).map((i) => i.message)])
  );
  for (const msgs of Object.values(byQuarter)) {
    assert.ok(!msgs.some((m) => m.includes("must be")), "no out-of-range values");
    assert.ok(!msgs.some((m) => m.includes("quality of life")), "the optional question may be blank");
  }
  for (const e of Object.values(pet.evaluations)) assert.ok(!("observations" in e), "checklists removed");
});

test("scale cross-check: impossible values are errors", () => {
  const q1 = structuredClone(pet.evaluations["eval-2026-Q1"]);
  q1.h5m2.hurt = 11;
  q1.cbpi!.worstPain = 0;
  q1.wsava.bcs = 10;
  const levels = checkEvaluation(q1);
  const errors = levels.filter((i) => i.level === "error").map((i) => i.message);
  assert.equal(errors.length, 2);
  assert.ok(levels.some((i) => i.message.includes("average pain should sit between least and worst")));
});

test("CBPI quality of life: optional, but only the five answers on the form", () => {
  const e = structuredClone(pet.evaluations["eval-2026-Q3"]);
  assert.deepEqual(checkEvaluation(e).filter((i) => i.level === "error"), []);
  e.cbpiQualityOfLife = "veryGood";
  assert.deepEqual(checkEvaluation(e).filter((i) => i.level === "error"), []);
  (e as { cbpiQualityOfLife?: string }).cbpiQualityOfLife = "great";
  assert.equal(checkEvaluation(e).filter((i) => i.level === "error").length, 1);
});

test("pain questionnaire by species: CBPI for dogs, FMPI-sf for cats", () => {
  assert.equal(PAIN_INSTRUMENT.dog, "CBPI");
  assert.equal(PAIN_INSTRUMENT.cat, "FMPI-sf");
  const dogEval = structuredClone(pet.evaluations["eval-2026-Q3"]);
  assert.deepEqual(checkEvaluation(dogEval, "dog").filter((i) => i.level === "error"), []);
  const errs = (e: typeof dogEval, s: "dog" | "cat") => checkEvaluation(e, s).filter((i) => i.level === "error").map((i) => i.message);
  assert.ok(errs(dogEval, "cat").some((m) => m.includes("validated for dogs only")), "CBPI on a cat is refused");
  const catEval = { ...structuredClone(dogEval), cbpi: undefined, cbpiQualityOfLife: undefined };
  assert.deepEqual(errs(catEval, "cat"), [], "a cat with no pain answers yet is fine");
  const withFmpi = { ...catEval, fmpi: { formVersion: "x", items: { "1": 2 } } };
  assert.ok(errs(withFmpi, "dog").some((m) => m.includes("feline questionnaire")), "FMPI-sf on a dog is refused");
  assert.ok(errs({ ...dogEval, cbpi: undefined }, "dog").includes("CBPI answers missing"));
});

test("FMPI-sf: no wording or scale is invented before the official form is loaded", () => {
  assert.equal(FMPI_SF.status, "form-not-loaded");
  assert.equal(FMPI_SF.itemCount, 0);
  assert.match(checkFmpi({ formVersion: "x", items: { "1": 1 } })[0], /form isn't loaded/);
  const loaded = { ...FMPI_SF, status: "loaded" as const, itemCount: 2, answerMin: 0, answerMax: 4 };
  assert.deepEqual(checkFmpi({ formVersion: "x", items: { "1": 0, "2": 4 } }, loaded), []);
  assert.equal(checkFmpi({ formVersion: "x", items: { "1": 5 } }, loaded).length, 2);
});

test("time zone: only real time zone names are accepted", () => {
  for (const ok of ["America/Detroit", "America/New_York", "Europe/London", "UTC"]) assert.ok(isValidTimeZone(ok), ok);
  for (const bad of ["Detroit", "Mars/Olympus_Mons", "", "EST5EDT; drop", 42, undefined]) assert.ok(!isValidTimeZone(bad), String(bad));
  const broken = structuredClone(seed);
  (broken.household as { timezone: string }).timezone = "Detroit";
  assert.ok(validateSeed(broken).some((i) => i.level === "error" && i.where === "household.timezone"));
});

test("archive one-day margin: a day waits until it has ended everywhere", () => {
  // 8 PM in Detroit on 11/29 is 01:00 UTC on 11/30: UTC yesterday is 11/29, so 11/28 is the latest.
  assert.equal(lastArchivableDay(new Date("2026-11-30T01:00:00Z")), "2026-11-28");
  assert.throws(() => archiveDay(ledger, "2026-11-13", { by: "u", exportedAt: "x", today: "2026-11-14", now: "2026-11-14T15:00:00Z" }), /one-day margin/);
  assert.doesNotThrow(() => archiveDay(ledger, "2026-11-12", { by: "u", exportedAt: "x", today: "2026-11-14", now: "2026-11-14T15:00:00Z" }));
});

test("antigens: codes fit the species, and combination names stay within one species", () => {
  const D = seed.dictionaries as { antigens: Record<string, string>; antigenSpecies: Record<string, string[]>; vaccineAliases: Record<string, string[]> };
  assert.deepEqual(D.vaccineAliases.FVRCP, ["FHV-1", "FCV", "FPV"]);
  for (const a of ["DHPP", "DA2PP", "DAPP"]) assert.deepEqual(D.vaccineAliases[a], ["CDV", "CAV-2", "CPV-2", "CPiV"]);
  assert.deepEqual(D.vaccineAliases.DHP, ["CDV", "CAV-2", "CPV-2"], "DHP has no parainfluenza");
  assert.deepEqual(D.antigenSpecies.RABIES, ["dog", "cat"]);
  for (const r of Object.values(pet.records)) for (const a of r.antigens ?? []) assert.ok(D.antigenSpecies[a].includes("dog"), `${a} on Ivory`);
  const wrong = structuredClone(seed);
  const p = wrong[Object.keys(wrong).find((k) => k.startsWith("pets/") && !k.includes("/ledger"))!] as typeof pet;
  p.records["rec-vac-da2pp-2026"].antigens!.push("FCV");
  assert.ok(validateSeed(wrong).some((i) => i.level === "error" && i.message.includes("FCV") && i.message.includes("not a dog antigen")));
});

test("antigens match WSAVA 2016: core sets, non-core parainfluenza, shared rabies and Bordetella", () => {
  const D = seed.dictionaries as { antigenSpecies: Record<string, string[]>; antigenGuidance: Record<string, Record<string, string>> };
  const core = (sp: string) => Object.entries(D.antigenGuidance).filter(([, g]) => g[sp] === "core").map(([a]) => a).sort();
  assert.deepEqual(core("dog"), ["CAV-2", "CDV", "CPV-2"]);
  assert.deepEqual(core("cat"), ["FCV", "FHV-1", "FPV"]);
  assert.equal(D.antigenGuidance.CPiV.dog, "non-core", "parainfluenza is non-core even inside DHPP");
  assert.equal(D.antigenGuidance.FeLV.cat, "non-core");
  assert.deepEqual(D.antigenSpecies.RABIES, ["dog", "cat"]);
  assert.deepEqual(D.antigenSpecies.BORDETELLA, ["dog", "cat"]);
  for (const a of Object.keys(D.antigenSpecies))
    for (const sp of D.antigenSpecies[a]) assert.ok(D.antigenGuidance[a]?.[sp], `${a} has guidance for ${sp}`);
});

test("archiving one past day: entries leave the ledger, food left stays exact", () => {
  const before = inventorySummary(summaryArgs(flatEntries(ledger), "2026-11-13", 1));
  const { month, exported } = archiveDay(ledger, "2026-11-12", { by: "user_demo_owner", exportedAt: "2026-11-16T20:00:00-05:00", today: "2026-11-16" });
  assert.deepEqual(Object.keys(exported.entries), ["pet_ivory_demo_2026-11-12_breakfast", "pet_ivory_demo_2026-11-12_dinner"]);
  assert.ok(!("2026-11-12" in month.days), "the day is removed");
  assert.ok("2026-11-13" in month.days, "other days are untouched");
  assert.equal(month.entryCount, 1);
  assert.deepEqual(month.archivedDays?.["2026-11-12"]?.ozByBag, { "bag-2026-11-12-sbf-beef": 1.526 });
  const after = inventorySummary(summaryArgs(flatEntries(month), "2026-11-13", 1, month.archivedDays));
  assert.equal(after.remainingOz, before.remainingOz);
  assert.equal(after.runOutDate, before.runOutDate);
});

test("archiving: only past days, and an archived day takes no new entries", () => {
  assert.throws(() => archiveDay(ledger, "2026-11-13", { by: "u", exportedAt: "x", today: "2026-11-13" }));
  const { month } = archiveDay(ledger, "2026-11-12", { by: "u", exportedAt: "x", today: "2026-11-16" });
  assert.throws(() => appendFeeding(month, { ...dinner13, localDate: "2026-11-12" }));
});
