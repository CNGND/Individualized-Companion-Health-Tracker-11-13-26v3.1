// Recall poller (Phase 4 scaffold).
//
// What works now:
//   - Queries openFDA food/enforcement for recent pet-food recalls.
//   - Matches them against the brands in the catalog (from the seed file).
//   - Prints results. Writes nothing unless FIREBASE_SERVICE_ACCOUNT is set.
//
// Still to build (see docs/PLAN.md section 7):
//   - Early-warning source: FDA animal & veterinary recalls page / feed.
//   - Writing recalls/{id} to Firestore and re-matching every logged lot.
//
// Results never say "safe". Possible outcomes:
//   "possible match, check your bag" | "brand recall, lot not listed" | "no match found as of <date>"

import { readFile } from "node:fs/promises";

const LOOKBACK_DAYS = 120;

function yyyymmdd(d) {
  return d.toISOString().slice(0, 10).replaceAll("-", "");
}

async function loadBrands() {
  const seed = JSON.parse(await readFile(new URL("../data/seed_template_v3.json", import.meta.url), "utf8"));
  const products = seed["catalog/products"] ?? {};
  return [...new Set(Object.values(products).map((p) => p.brand))];
}

async function fetchRecalls() {
  const to = new Date();
  const from = new Date(to.getTime() - LOOKBACK_DAYS * 86400000);
  const search = `report_date:[${yyyymmdd(from)} TO ${yyyymmdd(to)}] AND (product_description:"dog" OR product_description:"cat" OR product_description:"pet")`;
  const params = new URLSearchParams({ search, limit: "100" });
  if (process.env.OPENFDA_API_KEY) params.set("api_key", process.env.OPENFDA_API_KEY);
  const res = await fetch(`https://api.fda.gov/food/enforcement.json?${params}`);
  if (res.status === 404) return []; // openFDA returns 404 when nothing matches
  if (!res.ok) throw new Error(`openFDA ${res.status}: ${await res.text()}`);
  const body = await res.json();
  return body.results ?? [];
}

function matchBrand(recall, brands) {
  const text = `${recall.recalling_firm ?? ""} ${recall.product_description ?? ""}`.toLowerCase();
  return brands.filter((b) => text.includes(b.toLowerCase()));
}

const brands = await loadBrands();
const recalls = await fetchRecalls();
const asOf = new Date().toISOString().slice(0, 10);
const matches = recalls
  .map((r) => ({ recall: r, brands: matchBrand(r, brands) }))
  .filter((m) => m.brands.length > 0);

console.log(`openFDA pet-food recalls in the last ${LOOKBACK_DAYS} days: ${recalls.length}`);
if (matches.length === 0) {
  console.log(`Catalog brands (${brands.join(", ")}): no match found as of ${asOf}`);
} else {
  for (const m of matches) {
    console.log(
      `brand recall, lot not listed until checked: ${m.brands.join(", ")} | ${m.recall.recall_number} | ${m.recall.classification} | lots: ${m.recall.code_info ?? "n/a"}`
    );
  }
}

if (!process.env.FIREBASE_SERVICE_ACCOUNT) {
  console.log("Dry run: FIREBASE_SERVICE_ACCOUNT not set, nothing written.");
}
