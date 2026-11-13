// Allergen screening (plan section 5). A missing match proves nothing, so the
// result is never "safe".

import type { AllergenSynonyms } from "./types.ts";

export type ScreenLabel =
  | "contains listed allergen"
  | "possible: unclear ingredient"
  | "ingredients incomplete"
  | "no listed match";

export interface ScreenResult {
  label: ScreenLabel;
  matched: string[];
  unclear: string[];
  related: string[];
}

function escape(term: string): string {
  return term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/-/g, "[- ]?");
}

function findTerms(text: string, terms: string[]): string[] {
  return terms.filter((t) => new RegExp(`\\b${escape(t)}s?\\b`, "i").test(text));
}

export function screenIngredients(
  ingredientsText: string,
  ingredientsComplete: boolean,
  allergens: string[],
  synonyms: Record<string, AllergenSynonyms>
): ScreenResult {
  const matched: string[] = [];
  const unclear: string[] = [];
  const related: string[] = [];
  for (const allergen of allergens) {
    const s = synonyms[allergen];
    if (!s) continue;
    matched.push(...findTerms(ingredientsText, s.match));
    unclear.push(...findTerms(ingredientsText, s.unknown));
    related.push(...findTerms(ingredientsText, s.related_optional));
  }
  const uniq = (xs: string[]) => [...new Set(xs)];
  let label: ScreenLabel = "no listed match";
  if (matched.length > 0) label = "contains listed allergen";
  else if (unclear.length > 0) label = "possible: unclear ingredient";
  else if (!ingredientsComplete) label = "ingredients incomplete";
  return { label, matched: uniq(matched), unclear: uniq(unclear), related: uniq(related) };
}
