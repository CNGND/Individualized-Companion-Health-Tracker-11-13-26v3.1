# Pet Health & Wellbeing Tracker — Implementation Plan v3.3

> v3.2 changes (11/16/26): the feeding log is grouped by day, so one past day can be archived; a lockfile pins package versions; liver, GI and dental checklists are removed; the CBPI overall quality-of-life question is optional; per-person notification settings are in review (PR #2); meals are logged through 11/16 dinner
>
> v3.1 changes: calm  UI palette (seafoam, sage, amber, lilac), Bodoni Moda + Jost fonts, meal split 0.5 / 0.5 cup, Sentinel Spectrum (heartworm parasite preventative maintenance) + Bravecto (flea and tick parasite preventative maintenance) placeholders, a hosting stack of (Firebase Spark + GitHub Actions), and the GitHub/Copilot toolchain

A template-ready, multi-pet (dogs and cats) health companion for an average household. Ivory, a Miniature American Eskimo, is the demo patient. The build contains no real personal data : every owner, clinic and microchip identifier is a placeholder.
What changed from v2: the app moves from a single-pet `localStorage` dashboard to a synced, offline-first PWA. It gets an append-only ledger, data derived from events instead of stored counters, product-level clinical records, and honest price and recall pipelines.

---

## 0. Decisions log (confirmed)

| # | Decision | Replaces in v2 |
|---|---|---|
| D1 | **Web-first PWA**, installable, offline-first. No native builds, no Playwright, no scraping. | Desktop-first 1440px dashboard |
| D2 | **Firebase Spark plan: Firestore with offline persistence, Auth, Hosting, FCM. Scheduled jobs run in GitHub Actions, not Cloud Functions. | `localStorage` only |
| D2b | Toolchain: GitHub repo + Codespaces + Copilot as the coding assistant. Claude Whiteboard for architecture.
| D3 | App meant for dogs and cats from day one. Species decides the vaccine dictionary, scales and weight bands.
| D4 | Template, no PII in the build. Seed data is flagged `isDemoSeed: true` and never syncs as real data. | Hardcoded clinic records |
| D5 | Breed is free text (`breedText`). | AKC/TICA picklists |
| D6 | Sex status: intact male, intact female, neutered male, spayed female, unknown
| D7 | `expirationDate` = when the efficacy of that dose ends (vaccine immunity window, med coverage window, supplement daily dose). The package's own expiry is a separate field, `lotExpirationDate`. | Field meant three things |
| D8 | **Record status is calculated** (`current` / `due_soon` / `overdue`) from `expirationDate` vs. today. It is never stored. | Stored `status` |
| D9 | Removed from the build: numeric Liver/GI/Dental scores and (11/16) the Liver/GI/Dental checklists, since most owners don't track them, all v2 recall entries and FDA references, Amazon ASIN and unverified URLs, "Eskimo copper sensitivity" alert (no established breed link) | — |
| D10 | Q1 2026 weight = 22.0 lbs on both 3/10 and 3/20 | 21.9 / 22.0 mismatch |
| D11 | Weights are one series. Evaluations point to a weight entry (`weightRef`) and do not copy it. | Weights stored twice |
| D12 | Allergens live on one pet-level `allergenProfile`** | `chickenAvoided` on every evaluation |
| D13 | No v2 converter. v2 data was moved into the v3.1 seed by hand (11/12–11/13). | Planned v2 → v3 importer |
| D14 | Timeline follows the coding order (steps A–M), with commit IDs as evidence | Phase/week plan |
| D15 | Archive by day, not by month. Ledger entries grouped by day; archived days keep per-bag ounces. | Whole-month archive |
| D17 | Notifications are customizable per person (types, lead time, as-found / daily / weekly, master off) | One fixed schedule for everyone |
| D16 | Lockfile (`package-lock.json`) generated on GitHub, so installs are repeatable | Versions could drift |
| D18 | Archive margin of one day, checked in UTC | Archive by household time zone (rules can't convert zones) |
| D19 | Antigens carry their species; combination names expand within one species; FVR renamed FHV-1 | One shared antigen list |
| D20 | Food on hand is counted in cups across every open bag, each with its own food's density; new meals log from the newest open bag; the replaced feeding plan is kept as `feedingPlan.previous` (12/8) | One open bag, one density |

---

## 1. What the app does

- **Dossier**: demographics, allergen profile, clinic contacts (placeholders), current weight, next-due items.
- **Clinical charting**: vaccines, exams, labs, medications, **parasite prevention (flea/tick, heartworm)**, supplements. Each stores product name, manufacturer, lot number, lot expiry, date given and expiration date.
- **Quarterly scales**: H5M2, CBPI, WSAVA BCS/MCS.
- **Nutrition**: food catalog, allergen screening, price comparison by zip and Autoship, FDA recall watch matched to your logged lots.
- **Feeding and inventory**: meal check-off, a bag ledger, days on hand, and reorder alerts set per retailer.
- **Sharing**: a one-page vet PDF and time-limited share links. Records import from clinic PDFs and emails.

---

## 2. Architecture

```
┌──────────────────────────── DEVICES (phone · tablet · laptop) ────────────────────────────┐
│  React PWA (Vite)  ──►  Zustand store (one subscription per screen)  ──►  Firestore SDK    │
│  touch-first UI          selectors: feedingStatus, inventory, due-soon    offline cache +  │
│  Quick Care modal        derived from root doc + current ledger month     queued writes    │
└───────────────────────────────────────────────┬────────────────────────────────────────────┘
                                                │ sync (both directions)
┌──────────────────────────────────── FIRESTORE ┴────────────────────────────────────────────┐
│ PER HOUSEHOLD / PET (owner writes)              │ SHARED (server writes only)              │
│  households/{hh}           members, roles, zip  │  catalog/products/{id}   ingredients     │
│  pets/{pet}                ROOT DOC (maps by id)│  catalog/offers/{id}     price+source+TTL│
│    demographics, allergenProfile, records,      │  recalls/{id}            FDA-sourced     │
│    weights, evaluations, feedingPlan, inventory │  dictionaries/*          antigens, bands,│
│  pets/{pet}/ledger/{YYYY-MM}  append-only, ~200 │                          allergen synonyms│
│  pets/{pet}/imports/{id}      clinic PDF drafts │  shares/{token}          expiring links  │
└───────────────────────────────────────────────┬────────────────────────────────────────────┘
                                                │ triggers + schedules
┌──────────────── SCHEDULED JOBS (GitHub Actions) + CLIENT SELECTORS ┴───────────────────────┐
│ client: reconcileInventoryHistory          priceJob (daily)        recallPoller (every 3h) │
│ notifier (FCM, email, ICS feed)             pdfExport / shareLinks  importExtractor        │
│ duplicateDetector + mergeProfiles           openFDAConfirm (weekly) lotRematch (on change) │
└─────────────────────────────────────────────────────────────────────────────────────────────┘
```

### 2.1 Aggregate-root rules applied

- **`pets/{pet}` root doc**: everything the dashboard loads at once. Records, weights and evaluations are **maps keyed by ID, not arrays**. Each edit then touches one field path (`records.rec-vac-rabies-2025.lotNumber`), so two offline devices can't overwrite each other's changes.
- **Ledger** is the exception to the single-root rule. It is append-only and grows without limit, so it's split into monthly docs and loaded only on the log screen. Inside each month, entries are grouped by day (`days.{YYYY-MM-DD}.{entryId}`), so one day can be archived on its own (§9b). When a month passes 200 entries, it spills into `2026-11-b`.
- **Shared data** (prices, recalls, dictionaries) is the same for every pet, so it lives outside the pet doc.
- **Concurrency boundary**: `imports/` is written by the extraction worker while the owner edits the root doc, so it stays a separate doc.

### 2.2 Write-safety rules (preventing sync overwrites)

1. Use maps keyed by ID; never rewrite a whole array.
2. Use deterministic event IDs: `{petId}_{localDate}_{slot}`. Two devices tapping "fed" create **one** record.
3. Events are immutable. A correction is a new `feeding.voided` or `record.amended` event that points to the original.
4. Nothing derived is stored: no remaining-oz counter, no fed-today boolean, no record status.
5. The reconciler runs server-side on ledger writes, because Firestore transactions fail while offline.
6. Every record carries  (seed, owner, clinic import) and `confirmedByOwner`.

### 2.3 Where each job runs

Every number the app displays is calculated on the client from the root doc plus the ledger. So `reconcileInventoryHistory` is a **client-side selector**, not a server trigger, and the only jobs that need a server are the scheduled ones:

| Job | Runs on | Schedule | Notes |
|---|---|---|---|
| Inventory / feeding status / due dates | Client (Zustand selectors) | On every change | No server needed |
| Auto-archive audit entries | Client write to ledger | On every log action | Deterministic IDs keep it idempotent |
| `recallPoller` | GitHub Actions cron | Every 3h | Writes to Firestore with a service-account key stored as a repo secret |
| `openFDAConfirm` + `lotRematch` | GitHub Actions cron | Weekly + after poller changes | — |
| `priceJob` | GitHub Actions cron | Daily | Manual entry works without it |
| Reminder push (FCM send) | GitHub Actions cron | Hourly | Delivery is approximate (Actions cron can run late). **Follows each person's notification settings** (§10.1). |
| Share-link expiry | Firestore security rules | — | Rule: `request.time < resource.data.expiresAt` |
| Vet PDF | Client (pdf-lib) | On demand | — |
| Clinic PDF extraction | Deferred to phase 6 | — | Needs an AI API key; decide then |

**Upgrade path:** if hourly reminders aren't precise enough, or you want server triggers, switch to Firebase Blaze. It needs a card, but its Cloud Functions no-cost tier (2M invocations a month) means this app would very likely stay at $0. Set a $1 budget alert first.

---

## 3. Feeding, inventory and the fed-today fix

### 3.1 Replacing `morningFedToday` / `eveningFedToday`

The booleans go stale at midnight and can't tell "fed" apart from "not synced yet". Instead:

```
feedingStatus(pet, today) =
  for slot in feedingPlan.slots:
    eventId = `${petId}_${today}_${slot}`          // today = local date in household timezone
    status[slot] = ledger[currentMonth].entries[eventId] ? "fed" : "not yet"
```

- **Stays current**: it's recalculated on every ledger change and at local midnight in the household timezone, not the device's.
- **Survives backup**: a backup writes `exportSnapshot.feedingStatus` with `asOfLocalDate` and `timezone`. On restore:
  - Same local day: show the snapshot as-is.
  - Later day: show "last logged 11/12" and recalculate from the restored ledger. The old day's fed state never carries over.
- **Pending sync**: an event written offline shows as "fed · syncing" until the server confirms it.

### 3.2 Inventory derivation (seed state)

| Field | Value |
|---|---|
| Open bag | Shepherd Boy Farms Beef, 48 oz, opened 2026-11-12, lot `[LOT FROM BAG]` |
| Ration | **0.5 cup AM + 0.5 cup PM = 1.0 cup/day ≈ 1.53 oz/day** |
| Logged 11/12 | breakfast 0.5 cup + dinner 0.5 cup = 1.53 oz |
| Remaining (derived) | 48 − 1.53 = **46.47 oz** |
| Days on hand | 46.47 ÷ 1.53 = **30.44 days** |
| Projected run-out | **2026-12-12** |
| Unopened bags | 0 |

**11/13 update:** breakfast logged → **45.71 oz** left, **29.94 days** of food, run-out still **2026-12-12**, Chewy reorder still by **12/06**. The run-out date holds steady through the day because food for meals not yet logged today is set aside before counting days.

**11/16 update:** both meals logged for 11/14, 11/15 and 11/16 (9 meals in all) → **41.13 oz** left, **26.94 days** of food, run-out still **2026-12-12**. Reorder by: Chewy **12/06**, Amazon **12/07**, local store **12/09**.

**11/23 update:** both meals logged 11/17 through 11/23 (23 meals in all) → **30.45 oz** left, **19.95 days** of food, run-out still **2026-12-12**. Reorder by: Chewy **12/06**, Amazon **12/07**, local store **12/09**.

**11/30 update:** both meals logged 11/24 through 11/30 (37 meals in all) → **19.77 oz** left, **12.95 days** of food, run-out still **2026-12-12**. Reorder by: Chewy **12/06**, Amazon **12/07**, local store **12/09**.

**12/8 update (food change):** both meals logged 12/1 through 12/7 from the beef bag at 0.5 cup each (51 meals in all; December has its own ledger month) → **9.09 oz** of beef left. The beef was backordered before it could be reordered, so from **12/8** Ivory eats **Instinct PeakBoost+ High-Protein Recipe with Real Salmon** (17 lb = **272 oz** bag, lot `8165795-01`), and the plan changes to **0.5 cup AM + 1.0 cup PM = 1.5 cups/day** for her activity level. The rest of the beef is mixed in until it runs out (expected 12/12), then that bag is marked finished. As of 12/8 before breakfast: **71.62 cups** of food across both bags, **47.75 days**, run-out **2027-01-23**. Reorder by: Chewy **1/17**, Amazon **1/18**, local store **1/20**. The previous plan (0.5 + 0.5 cup, 11/12–12/7) is kept in `feedingPlan.previous`, so past meals are still checked against the amounts fed then.

**12/15 update (Instinct only):** for simplicity, only Instinct is logged from 12/8. The beef bag is marked finished at the end of 12/7, and any beef mixed in after that isn't tracked. Instinct density is set to the label value, **4.14 oz/cup** (411 kcal/cup ÷ 3,500 kcal/kg = 117 g), so a 0.5 cup breakfast is 2.07 oz and a 1.0 cup dinner is 4.14 oz (6.21 oz/day). Both meals logged 12/8 through 12/15 dinner (67 meals in all) → **222.32 oz = 53.7 cups** left, **35.8 days**, run-out **2027-01-19**. Reorder by: Chewy **1/13**, Amazon **1/14**, local store **1/16**.

Remaining stock is always `sum(bag.sizeOz) − sum(ledger feeding oz for those bags)`. The oz-per-cup density is stored per product (Beef ≈ 1.53 oz/cup, taken from v2's 1.5 cups = 2.29 oz), because recipes differ. Instinct PeakBoost+ Salmon = **4.14 oz/cup** (owner-confirmed 12/15), worked out from the label's calorie statement: 411 kcal/cup ÷ 3,500 kcal/kg = 117.4 g per cup. Replace it with a kitchen-scale weight of one level cup if that differs.

When more than one bag is open, food on hand is counted in **cups**: each bag's ounces become cups with its own food's density, then days = cups left ÷ cups per day. (9.09 oz of freeze-dried beef is about 5.95 cups; the same ounces of kibble would be about 2.2 cups.) With one food this gives the same answer as ounces ÷ ounces per day. New meals are logged from the newest open bag.

### 3.3 Reorder point per retailer

`reorderPointOz = (retailer.leadTimeDays + safetyBufferDays) × dailyRationOz` (worked in cups when more than one food is open, then shown in ounces of the active food)

| Retailer | Lead time | Buffer | Reorder point | Reorder-by date (seed) |
|---|---|---|---|---|
| Chewy | 3 days | 3 days | 9.16 oz | ~12/06 |
| Amazon | 2 days | 3 days | 7.63 oz | ~12/07 |
| Local pickup | 0 days | 3 days | 4.58 oz | ~12/09 |

The alert recommends **the cheapest offer that can still arrive before run-out**, not simply the cheapest offer.

---

## 4. Clinical records

### 4.1 Record shape (all categories)

`category · clinicOriginalText · antigens[] (vaccines) · productName · manufacturer · lotNumber · lotExpirationDate · dateGiven · expirationDate · dose · route · clinicRef  · notes`

### 4.2 Vaccine normalization

- Clinic text (DA2PP, DHPP, DAPP, DA2P-CPV, a custom SKU) maps to a set of antigens (`CDV, CAV-2, CPV-2, CPiV`). **The original clinic text is always kept** next to the mapped version.
- **Antigen names checked against the WSAVA 2016 vaccination guidelines** (Day et al., *J Small Anim Pract* 57, Tables 1 and 3). Each antigen carries its species (rabies and Bordetella fit dogs and cats). **The app doesn't label antigens core or non-core (removed 12/8):** the vet's plan and local law decide which vaccines a pet gets, and the vaccines screen lists only antigens the pet has records for. The source is kept in `dictionaries.antigenSource`.
- "Is distemper current?" = is any record containing `CDV` past its `expirationDate`?
- Unknown text goes to an owner-review queue and is never guessed.
- Cat dictionary: FVRCP → FVR, FCV, FPV; FeLV; rabies.
- Seed correction: the 4-way Lepto serovars are Canicola, Grippotyphosa, Icterohaemorrhagiae, Pomona. v2 listed hardjo.

### 4.3 Parasite prevention and weight-band dosing

- Category `parasite_prevention` with coverage flags: heartworm, intestinal worms, tapeworms, adult fleas, flea eggs/larvae, ticks. Each product may also list per-pest exceptions.
- A **coverage map** shows each pest and which record covers it until when. A gap (e.g. ticks after a Bravecto dose lapses) is flagged even when other products are current.
- Weight is editable. The app finds the label's weight band for the **current weight** and the **weight at dosing**. Bands store inclusive/exclusive edges, because labels use ">9.9" vs "8.1".
- Seed placeholders:

| Product | Given | Covers | Expires | Band for 21.8 lbs |
|---|---|---|---|---|
| Sentinel Spectrum Chews | 11/10/26 | Heartworm, intestinal worms, tapeworms, flea eggs (no adult fleas, no ticks) | 12/10/26 | 8.1–25 lbs |
| Bravecto Chews | 08/10/26 | Fleas + ticks 12 weeks; lone star tick 8 weeks | 11/02/26 (lone star 10/05/26), placeholder dates only | >9.9–22 lbs |

- **Band-edge warning:** 21.8 lbs is 0.2 lb under Bravecto's 22-lb edge, and the Q1 weight was exactly 22.0. Within 0.5 lb of an edge, the app asks you to confirm the band with your vet before the next dose.
- **No band → no pick.** Weights in a gap (Sentinel 8.0–8.1), above the top band, or older than 90 days show "confirm with your vet" or "re-weigh."
- The app shows which band applies. It never tells the owner to change a prescribed dose.
- Cat products ship with **empty** band tables until filled in from a real label.

### 4.4 Quarterly scales

- **H5M2**: 7 domains rated 0–10, total out of 70, with ≥35 as the acceptable-quality-of-life line.
- **CBPI (dogs only)**: pain severity (mean of 4 items) and pain interference (mean of 6 items), calculated and never typed in. CBPI is validated for dogs, so it's refused for cats. The form's last question, **overall quality of life** (Poor, Fair, Good, Very Good, Excellent), is **optional** on each quarterly check-in and isn't part of either score.
- **FMPI-sf (cats only)**: the Feline Musculoskeletal Pain Index, short form, replaces CBPI for cats. It's copyrighted by NC State University, must be used exactly as published, and needs an NC State license for commercial use. The build holds no question wording or guessed scale: cat pain answers stay unavailable until the official form is obtained and loaded (11/23).
- **WSAVA**: BCS out of 9, and MCS (normal, mild, moderate, marked).
- **Views**: a quarterly trend view and a scale-by-scale wizard, as in v2.
- **Cross-check of the seed (11/16):** every H5M2 total (63, 60, 63, 66) and CBPI score recalculates exactly to the v2 values, and every item is in range. Weights and BCS 5/9 agree. The code now runs `checkEvaluation()` on every evaluation. Findings:
  - The CBPI's overall quality-of-life question isn't recorded in any past quarter. It's optional (11/16), so a blank answer isn't a warning.
  - CBPI was validated for dogs with chronic pain (osteoarthritis, bone cancer). For a dog without that diagnosis it's useful for tracking trends, not as a diagnosis.
  - H5M2: sources differ on whether the line is "35 or more" or "over 35". A total of exactly 35 is flagged as borderline.

---

## 5. Allergen and sensitivity engine

- The pet's `allergenProfile` holds each allergen, its severity, its source (owner-reported or vet-diagnosed) and a start date.
- Matching runs the food's full ingredient text against the synonym list:
  - **match**: chicken, chicken meal/fat/broth/liver, poultry…
  - **unknown**: natural flavor, animal fat, animal digest, meat meal
  - **related (optional)**: egg, turkey, duck
- The result is one of four labels, never "safe":
  - `contains listed allergen`
  - `possible: unclear ingredient`
  - `no listed match`
  - `ingredients incomplete` (when `ingredientsComplete: false`)

---

## 6. Price pipeline

```
sources ──► priceJob (daily) ──► catalog/offers/{id}
  1. Amazon Creators API (once eligible)
  2. Chewy affiliate feed (if approved)
  3. Paid product-data provider (if needed)
  4. Manual entry (owner, in-app)
```

- Every offer stores `price, sizeOz, pricePerOz, autoship (bool), region, source, fetchedAt, expireAt`.
- **TTL is 24 hours.** The UI checks `fetchedAt` itself, because Firestore's TTL deletion can lag. Stale prices show greyed out with their age.
- **Region**: the household zip, entered by the owner. GPS is optional and only fills in the zip. National APIs return national prices, so `region: "US-national"`. Local stores and pickup prices come from manual or provider entries tagged `zip:XXXXX`.
- **Autoship** is a separate offer row, not a note.
- When sources disagree on the same day, the order is: manual (owner-verified) > API > feed > provider. The others are kept for history.
- Seed offers are all `isPlaceholder: true` and `url: null`.

---

## 7. Recall watch

```
recallPoller (every 3h): FDA animal & veterinary recalls page / RSS ─► recalls/{id} (status: early)
openFDAConfirm (weekly): food/enforcement ─► same recall, status: classified, class I/II/III
on any recall create/change ─► lotRematch: every open/unopened bag in every pet whose brand matches
```

- Matching is brand + product name, fuzzy, then lot code as free text.
- Results, never "safe":
  - `possible match, check your bag`
  - `brand recall, lot not listed`
  - `no match found as of {date}`
- A "check your bag" result asks for a photo of the lot/date panel, which is stored on the bag.
- Lot numbers are captured when a bag is opened; the Quick Care modal prompts for them.
- Recalls start **empty**. No seeded or simulated notices.

---

## 8. Clinic integration

**Into the app**: upload a clinic PDF, image or forwarded email.
1. Extraction drafts the records.
2. The draft is normalized (antigen map, dates, products).
3. The owner reviews a side-by-side of source page and draft, then confirms.
4. Confirmed records get `provenance.source = clinic_import` plus the file hash.

**Out to the clinic**:
- **One-page vet PDF**: demographics, allergen profile, current vaccines by antigen, parasite prevention status, last labs, weight trend, latest scale scores.
- **Share link**: signed token, expiry (24h / 7d / 30d), revocable, view log, read-only, works on any device.

Every share is started by the owner and recorded in the ledger as a `share.created` / `share.viewed` / `share.revoked` event.

---

## 9. Duplicate profiles and merging

- **Detect**: same microchip number (strong match), or same species + DOB + similar name (candidate). Owner email and phone are hints only.
- **Merge**:
  - The survivor pet takes the union of records, deduplicated on `antigens + dateGiven + productName`.
  - Conflicts (same field, different values) go to an owner review list. Nothing is overwritten silently.
  - Both versions of clinic original text are kept.
  - The merged profile is tombstoned for 30 days, and a `profile.merged` ledger event allows undo.
- **Seed result**: no duplicate pet profiles found. The duplicated weight data was merged into one series (D11).

---

## 9b. Two users, one household: sign-in, limits and rules

### How two people share one household
1. **Alice** signs in (Firebase Auth) and creates the household. She is its first **owner**.
2. Alice creates a **single-use invite** (a random 20+ character code, expiring within 7 days, with role `member` or `owner`) and sends it as a link.
3. **Bob** signs in with his own account and opens the link. In one batch, the app adds Bob to `memberIds` and marks the invite used. The rules accept the batch only if the invite exists, is unused and unexpired, and grants the role Bob is claiming.
4. From then on, both read the same pet doc and ledger through live listeners. A meal Bob logs appears on Alice's phone within seconds when online, or after reconnecting.
5. If both tap "fed" for the same meal, the deterministic ID (`{petId}_{date}_{slot}`) means the second write sees the entry already exists. One entry is kept, credited to whoever logged first.

### What App Check does
App Check proves a request comes from **your genuine app on your own web address**, not from a script that copied your Firebase config.
- On the web it uses **reCAPTCHA Enterprise**, which scores how risky each visit looks. It's invisible: the user never sees a puzzle.
- The app trades that score for a short-lived App Check token and attaches it to every Firestore request.
- With enforcement on, requests without a valid token are rejected. So are requests from any app or platform you haven't registered.
- **What it can't do:** stop a real, signed-in user who abuses the real app. That's why the per-user limits below exist.
- **Free plan details:** the first 10,000 reCAPTCHA assessments a month are free. On Spark, only 4 of the 11 score levels are available (0.1, 0.3, 0.7, 0.9), which is enough for "allow" or "block."

### Per-user limits (rules enforce these; no server needed)
- Every counted write (pet doc, ledger) must be batched with `users/{uid}/usage/{UTC day}` going up by exactly 1. The rules refuse it past **300 a day**.
- **Reads can't be limited by rules**, because a read can't write a counter. They're protected by App Check, the offline cache and quota alerts. A per-user read limit needs a server (Blaze).
- Size limits per write are set in `LIMITS()` at the top of `firestore.rules`:
  - 200 entries per ledger month
  - 500 records, 200 evaluations and 1,000 weights per pet
  - 20 members per household
  - 80-character names
  - 14-day share links and 7-day invites

  Raise them there if the project moves to Blaze.

### When a member deletes their account or leaves
- **Meal entries belong to the household, not the person**, so they stay for the remaining members. An entry keeps only the user ID in `by`. Once the person's name is removed from `memberNames`, the app shows "former member."
- **Finding the remaining members:** the app queries `households where memberIds array-contains me`, which the rules allow only for your own households. Each household doc lists the remaining `memberIds` and `ownerIds`, so no email lookup is needed.
- The leaving user writes a `retention/{theirUid}` doc with `decision: "pending"` in the same step. The next time a remaining **owner** opens the app, it asks: **Keep** the former member's past entries, or **Archive** them.
  - **Vet links can carry the full vaccine history** (`vaccineHistory`), older and replaced doses included, so a vet can compare and trace back.
  - **The 11 allowed places.** Everything else is refused (rule 8), and each place has a strict list of fields:
    1. `users/{uid}`: your profile (and, with PR #2, notification settings)
    2. `users/{uid}/usage/{day}`: your daily write counter (rule 6)
    3. `households/{hh}`: members, roles, name and a real time zone name (e.g. `America/Detroit`)
    4. `households/{hh}/invites/{code}`: single-use invites (rule 1)
    5. `households/{hh}/retention/{uid}`: the keep/archive decision for a former member's meals
    6. `pets/{petId}`: the pet's record (11 fields: petId, householdId, demographics, clinics, records, evaluations, weights, feedingPlan, inventory, allergenProfile, retailerPrefs)
    7. `pets/{petId}/ledger/{month}`: the meal log, grouped by day (rule 2)
    8. `shares/{token}`: expiring vet links (rules 4 and 5)
    9. `catalog/...`: products and prices (read-only; written by GitHub Actions)
    10. `recalls/{id}`: FDA recall records (read-only)
    11. `dictionaries/{id}`: antigens with their species, vaccine combination names, weight bands, allergen synonyms (read-only)
  - **Unlisted folders inside listed places are refused too** (tested: a pet's `photos`, a household's `notes`, a profile's `secrets`).
  - **Archive works one day at a time.** Each month doc groups entries by day (`days["2026-11-12"]`). An owner exports a past day to a file, and that day leaves the month doc. Its summary (entry count, ounces fed from each bag) is kept in `archivedDays`, so food-left math stays exact even for a bag that's still open. Single entries are never removed. Today can't be archived, and an archived day takes no new entries. **One-day margin:** the rules can't convert time zones, so a day can be archived only when it is before UTC yesterday, which means it has ended in every time zone on Earth.
- **Storage reality:** one entry is about 300 bytes, so a year of two meals a day is about 220 KB against the free 1 GiB. Archiving is about tidiness and privacy, not space.
- **The last owner must hand over ownership before leaving.** The rules refuse a household with no owners. If nobody else is left, the household is deleted.

### Rules in `firestore.rules`, each proven by a test in `tests/firestore.rules.test.mjs`
1. Only owners invite or remove members; members may remove only themselves.
2. Every ledger entry's `by` must match the signed-in user. The ledger is append-only, one entry per write.
3. A pet's `householdId` can never change.
4. Share links last at most 14 days. Owners can revoke early, or extend to at most 14 days from now. A revoked link can never reopen.
5. Share links hold a fixed list of fields and never carry zip code or address.
6. Size limits on every write, set per tier in `LIMITS()`, plus the per-user daily write limit.
7. Demo data is never written: any ID containing "demo", or any document with `isDemoSeed: true`, is refused.
8. Anything not explicitly allowed is denied.

### Testing it without a second real person
The CI job `rules` starts the Firestore emulator on GitHub's computer and runs the tests as fake users:
- **Alice:** owner
- **Bob:** member
- **Carol:** another household
- **Dave:** new invitee
- **Anonymous vet**

No real accounts or data are involved. The same command works in a Codespace: `npm run test:rules`.

---

## 10. Notifications and calendar

- **Notification settings (footer → Notifications), per person, stored in `users/{uid}.notificationPrefs`:**
  - Master switch: off means nothing is sent at all.
  - Each alert type on/off: due dates, reorder reminders, food recalls.
  - Due dates start alerting on the due date, or 1, 3, 7 or 14 days before (default 7).
  - How often: as soon as found (next hourly check), a daily summary at a chosen hour, or a weekly summary on a chosen day (default daily, 8 AM).
  - "Send matching recalls right away" (default on) lets recalls skip the summary wait.
  - An alert is never sent twice. Due dates always show in the app, whatever is chosen.
  - Logic: `src/domain/notifications.ts` (`deliveryPlan`), 10 tests. Rules check every field.
- **FCM web push** on Android and desktop. On **iPhone it works only after "Add to Home Screen"**, so onboarding includes an install step with a check that it worked.
- **Fallbacks**: email digests, and a **subscribable ICS calendar feed** (due dates, reorder-by dates, monthly prevention doses), since a web app can't write to the phone's calendar.
- Alerts are scheduled server-side, so they fire even when the app is closed.

---

## 11. Design system — calm palette

Light, airy surfaces, with each status color in two strengths: a **soft tint** for fills and a **deep shade** for text and icons. Every text pair below passes WCAG AA (4.5:1).

| Token | Hex | Role |
|---|---|---|
| `canvas` Sage Mist | `#EEF2EB` | Page background |
| `surface` | `#FAFBF8` | Cards, sheets |
| `ink` Deep Moss | `#2C3A33` | Body text, headings (10.5 on canvas) |
| `sage` Muted Sage | `#A3B59B` | Decorative only: dividers, illustration (1.9, not for text or controls) |
| `sage-deep` | `#4F6248` | Secondary text, input borders (5.8 on canvas) |
| `seafoam` / `seafoam-deep` | `#8FD1BE` / `#2D6B5C` | **Healthy / current** (deep: 5.5 on canvas) |
| `amber` / `amber-deep` | `#E8B062` / `#7A4E12` | **Par, reorder, due soon** (deep: 6.3 on canvas) |
| `lilac` / `lilac-deep` | `#CDBFE6` / `#56428A` | **Clinical actions, due dates, primary buttons** (white on lilac-deep: 8.3) |
| `rose` / `rose-deep` | `#F2D4D7` / `#8E3B46` | **Overdue, recall match** (deep: 6.5 on canvas) |

**Rules**
- Status chips use a soft tint fill with `ink` text and a deep-shade icon. Deep text on its own tint (e.g. amber-deep on amber, 3.7) falls short of 4.5, so it isn't used.
- Deep shades are for text on `canvas` / `surface` only.
- Primary button: `lilac-deep` fill, white text.
- Status never depends on color alone; each has an icon and a word ("Current", "Reorder by 12/06", "Overdue").
- **Fonts** (all free, Google Fonts): **Bodoni Moda** for display headings, **Jost** for body and labels, **Montserrat** light with `tabular-nums` for doses, dates and prices.
- **Layout**: mobile-first at 375px, 44px minimum touch targets, a bottom tab bar on phones, and the Quick Care modal one tap from anywhere. Scales up to 1440px.

---

## 12. Build log and next coding steps

The timeline follows the **actual order of the coding work**. Finished steps list the GitHub commit that holds the work, so every "done" can be checked. A step counts as done only when its proof passes.

| Step | What gets coded | Proof | Status 11/16/26 |
|---|---|---|---|
| **A. Project skeleton** | Config files, Codespaces setup, the package list | CI installs 432 packages on a fresh computer | ✅ Done: commit `971b168`; exact installs from the lockfile since `dfba78f` |
| **B. Data model + sample** | Data types, de-identified v3.1 seed, hand-built data check | 0 errors, 4 expected placeholder warnings (5 since 12/8: the new food's ingredient list isn't entered yet) | ✅ Done: `971b168`, updated `160e5eb` (11/13 breakfast); log grouped by day in `a3b5d47` |
| **C. Calculations** | Feeding status, food left, reorder dates, record status, antigen lookup, weight bands, CBPI/H5M2, allergen screen | 22 of 22 tests pass (37 of 37 now, including archiving with a one-day margin, the logged meals, the 12/8 food change, time zones, WSAVA-checked antigens and species-specific pain questionnaires) | ✅ Done: `971b168`, run-out fix `160e5eb`, archive by day `a3b5d47` |
| **D. Screens (one device)** | Dashboard, Quick Care, calm palette, phone layout | App builds; phone-size screen check | ✅ Done: `971b168` (saves on this device only) |
| **E. Robots** | CI recipe + recall-poller recipe (GitHub Actions) | Green runs on GitHub | ✅ Done: CI green on every push since `3701422`; poller ran once (dry run) |
| **F. Firebase project** | You create the project; the app gets connected and published | App opens at a real web address | ⏳ Waiting on you |
| **G. Sign-in** | Login screen, Firebase Auth | You sign in on phone and laptop | Not started |
| **H. Households** | Household + members, invites, security rules, rule tests in the emulator | Test user B is denied Ivory's data; test user A is allowed | Rules + emulator tests in CI: `8c99680`, `3701422`; day archiving `a3b5d47` (39 of 39 pass, including field lists, time zones, unlisted paths and vaccine history on vet links). App screens not started |
| **I. Sync** | Move data from this device into Firestore | A meal logged in airplane mode shows up on the laptop | Not started |
| **J. Entry forms + scanning** | Add vaccine, weight, scales, new bag (lot); barcode + photo-text helpers; Zod checks on every save | A new record shows the right status | Not started |
| **K. Charts, prices, recalls** | Trend charts, price entry, saved recalls + lot match | A test recall flags the open bag | Not started |
| **L. Alerts + vet sharing** | Push alerts, calendar feed, vet PDF, expiring links | A vet opens the link; revoke stops it | Notification settings in review (PR #2: 47 logic, 42 rules tests). Sending not started |
| **M. Automation + vet trial** | Automatic prices, clinic PDF import, duplicate merge; 1–2 vets try it | A clinic PDF becomes records with no retyping | Not started |

**Dropped:** the v2 → v3 converter. Your v2 data was moved into the v3.1 seed by hand on 11/12–11/13 with corrections (§0), and the old app is no longer the record. A future v2 export can be moved the same way, by hand.

**Changed from the original plan:** Zod schemas were replaced in step B by a hand-built data check, because packages couldn't be installed in the build environment. Zod is planned for step J, where it will check every record a person saves.

---

## 13. Tradeoffs and edge cases to settle before the whiteboard

1. **Daily ration dropped from 1.5 to 1.0 cup.** The confirmed split is 0.5 + 0.5. If Ivory still gets 1.5 cups total, there's an untracked 0.5 cup (a midday meal or toppers) that needs its own slot. Otherwise the run-out date will be too late. **12/8:** the plan is now 0.5 + 1.0 = 1.5 cups/day, with both slots tracked.
2. **Free tier limits.** The Spark plan + GitHub Actions stack is $0, but Actions cron jobs can start late. Scheduled workflows in public repos are paused after 60 days with no repo activity. Private repos get a monthly minutes allowance. If the repo is public, keep the service-account key in a secret, never in code.
3. **Creators API eligibility** depends on an Amazon Associates account with qualifying sales. Until then Amazon is manual entry. Monetized affiliate links also need an FTC disclosure in the app.
4. **Zip-level pricing is mostly manual.** National APIs give national prices. True local prices come only from manual entry, a provider, or the store.
5. **Zip is quasi-identifying.** Store it on the household and keep it out of share links and PDFs.
6. **Supplement efficacy vs. bottle expiry.** Under D7 a daily supplement's `expirationDate` is the next day. The bottle's printed date is `lotExpirationDate`. Confirm this matches what you meant.
7. **Weight-band gaps and stale weights** (§4.3). Decide the staleness window (90 days proposed).
8. **Multiple open bags and rotation** (beef/fish/venison). The Quick Care modal must ask which bag when more than one is open, and density must be filled in per recipe. **12/8:** for now meals log from the newest open bag, and a bag being mixed in stays open until it's marked finished. **12/15:** Ivory's beef bag is marked finished; only Instinct is tracked. Asking which bag, or splitting one meal across two bags, is still to build.
9. **Extraction privacy.** Sending clinic PDFs to an AI extraction service moves records off your Firebase project. Decide on consent wording, and whether extraction runs only on the owner's request.
10. **State records rules.** Owner-initiated sharing is the model. Check Michigan's rules on veterinary record release before any clinic pilot. (Not legal advice.)
11. **Polling the FDA page.** Prefer FDA's RSS/feed endpoints over parsing HTML, and poll politely. If the format changes, the weekly openFDA check is the safety net.
12. **Demo seed isolation.** `isDemoSeed: true` data needs a visible "demo" banner and a one-tap "clear demo / start my pet" so placeholders never mix with real records.
13. **Placeholder parasite dates are demo data, not Ivory's real history.** Demo mode must not raise overdue alerts from seed records. Alerts start only once real doses are logged.
14. **Merges across households** (co-owners at two addresses). Out of scope for v1: one pet belongs to one household, and other households get invites.
15. **Accessibility of the palette** . These rules are hard constraints in the design tokens, not guidelines.

---

*Companion file: `seed_template_v3.json`.*
