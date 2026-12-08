// Types for the v3 data model. Mirrors data/seed_template_v3.json.
// Maps are keyed by ID (never arrays) so offline edits touch one field path each.

export type Species = "dog" | "cat";
export type SexStatus = "intact_male" | "intact_female" | "neutered_male" | "spayed_female" | "unknown";
export type RecordCategory =
  | "vaccine"
  | "exam"
  | "lab"
  | "medication"
  | "parasite_prevention"
  | "supplement";

export interface Provenance {
  source: "seed" | "owner" | "clinic_import";
  confirmedByOwner: boolean;
}

export interface ClinicalRecord {
  category: RecordCategory;
  clinicOriginalText?: string;
  antigens?: string[];
  productName?: string;
  manufacturer?: string;
  lotNumber?: string;
  lotExpirationDate?: string | null;
  dateGiven: string;
  /** When the efficacy of this dose ends (plan D7). */
  expirationDate: string;
  dose?: string;
  route?: string;
  frequency?: string;
  slot?: string;
  coverage?: Record<string, boolean>;
  coverageExceptions?: { pest: string; expirationDate: string }[];
  weightBandRef?: string;
  weightAtDosingRef?: string;
  suppressAlerts?: boolean;
  provenance: Provenance;
  notes?: string;
}

export interface WeightEntry {
  date: string;
  weightLbs: number;
  bcs: number | null;
  source: string;
}

export interface CbpiAnswers {
  worstPain: number;
  leastPain: number;
  averagePain: number;
  currentPain: number;
  generalActivity: number;
  enjoymentOfLife: number;
  abilityToRise: number;
  abilityToWalk: number;
  abilityToRun: number;
  abilityToClimbStairs: number;
}

export interface H5m2Answers {
  hurt: number;
  hunger: number;
  hydration: number;
  hygiene: number;
  happiness: number;
  mobility: number;
  moreGoodDays: number;
}

/** FMPI-sf answers keyed by item number ("1", "2", ...). Wording comes only from the official form. */
export interface FmpiAnswers { formVersion: string; items: Record<string, number> }

export type CbpiQualityOfLife = "poor" | "fair" | "good" | "veryGood" | "excellent";

export interface Evaluation {
  year: number;
  quarter: "Q1" | "Q2" | "Q3" | "Q4";
  evaluationDate: string;
  evaluatedBy: string;
  h5m2: H5m2Answers;
  /** Dogs only: Canine Brief Pain Inventory (validated for dogs). */
  cbpi?: CbpiAnswers;
  /** Cats only: Feline Musculoskeletal Pain Index, short form. See FMPI_SF in scales.ts. */
  fmpi?: FmpiAnswers;
  wsava: { bcs: number; mcs: "normal" | "mild" | "moderate" | "marked"; weightRef: string };
  /** CBPI's last question, optional: overall quality of life. Not part of either pain score. */
  cbpiQualityOfLife?: CbpiQualityOfLife;
  notes?: string;
}

export interface FeedingSlot {
  cups: number;
  targetLocalTime: string;
}

export interface FeedingPlan {
  dailyRationCups: number;
  slots: Record<string, FeedingSlot>;
  note?: string;
  /** First local day this plan applies to. */
  effectiveFrom?: string;
  /** The plan it replaced, kept so past days can be checked against the amounts fed then. */
  previous?: { effectiveFrom: string; until: string; dailyRationCups: number; slots: Record<string, FeedingSlot>; note?: string };
}

export interface Bag {
  productRef: string;
  sizeOz: number;
  openedDate: string | null;
  lotNumber: string;
  bestByDate: string;
  status: "open" | "unopened" | "finished";
  notes?: string;
}

export interface LedgerEntry {
  type: string;
  slot?: string;
  localDate: string;
  loggedAt: string;
  bagRef?: string;
  amountCups?: number;
  amountOz?: number;
  by: string;
  device: string;
  via: string;
  /** For "*.voided" entries: the entry being voided. */
  refId?: string;
}

/** What is kept when a day is archived: enough to keep food-left math exact. */
export interface ArchivedDay {
  exportedAt: string;
  exportedBy: string;
  entryCount: number;
  /** Ounces fed from each bag that day (voided feedings excluded). */
  ozByBag: Record<string, number>;
}

/**
 * One document per month. Entries are grouped by day so a single day can be
 * archived (exported, then removed) without touching the rest of the month.
 */
export interface LedgerMonth {
  month: string;
  entryCount: number;
  capacity: number;
  days: Record<string, Record<string, LedgerEntry>>;
  archivedDays?: Record<string, ArchivedDay>;
  lastDay?: string;
  lastEntryId?: string;
}

export interface WeightBand {
  product: string;
  species: Species;
  minLbs: number;
  maxLbs: number;
  minInclusive: boolean;
  maxInclusive: boolean;
}

export interface Product {
  brand: string;
  name: string;
  species: Species[];
  format: string;
  ingredientsText: string;
  ingredientsComplete: boolean;
  densityOzPerCup: number | null;
  sizesOz: number[];
}

export interface Offer {
  productRef: string;
  retailer: string;
  sizeOz: number;
  price: number;
  autoship: boolean;
  region: string;
  source: "creators_api" | "affiliate_feed" | "data_provider" | "manual";
  fetchedAt: string;
  expireAt: string;
  url: string | null;
  isPlaceholder?: boolean;
}

export interface AllergenSynonyms {
  match: string[];
  unknown: string[];
  related_optional: string[];
}

export interface Pet {
  petId: string;
  householdId: string;
  demographics: {
    callName: string;
    fullName: string;
    species: Species;
    breedText: string;
    sexStatus: SexStatus;
    sexStatusOptions: SexStatus[];
    dateOfBirth: string;
    coatColor: string;
    microchipNumber: string;
    currentWeightRef: string;
  };
  clinics: Record<string, Record<string, string>>;
  allergenProfile: Record<string, { allergen: string; severity: string; source: string; since: string; notes?: string }>;
  records: Record<string, ClinicalRecord>;
  weights: Record<string, WeightEntry>;
  evaluations: Record<string, Evaluation>;
  feedingPlan: FeedingPlan;
  inventory: { bags: Record<string, Bag>; unopenedBags: number; safetyBufferDays: number };
  retailerPrefs: Record<string, { leadTimeDays: number; autoship: boolean }>;
}

export interface Seed {
  schemaVersion: string;
  meta: { isDemoSeed: boolean; containsRealPII: boolean; [k: string]: unknown };
  household: { householdId: string; timezone: string; zip: string; [k: string]: unknown };
  [path: string]: unknown;
}
