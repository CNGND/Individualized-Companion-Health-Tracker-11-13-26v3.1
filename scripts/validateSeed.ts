// Phase 0 validation report: `npm run validate-seed`.
import { readFileSync } from "node:fs";
import { validateSeed } from "../src/domain/seed.ts";
import type { Seed } from "../src/domain/types.ts";

const path = process.argv[2] ?? new URL("../data/seed_template_v3.json", import.meta.url);
const seed = JSON.parse(readFileSync(path, "utf8")) as Seed;
const issues = validateSeed(seed);
const errors = issues.filter((i) => i.level === "error");
const warnings = issues.filter((i) => i.level === "warning");

console.log(`Seed schema ${seed.schemaVersion}: ${errors.length} error(s), ${warnings.length} warning(s)`);
for (const i of issues) console.log(`  ${i.level === "error" ? "ERROR" : "warn "}  ${i.where}: ${i.message}`);
process.exit(errors.length > 0 ? 1 : 0);
