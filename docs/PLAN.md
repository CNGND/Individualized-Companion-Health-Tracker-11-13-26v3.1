# Pet Health & Wellbeing Tracker — Implementation Plan v3.1.1

> **v3.1 changes:** calm palette (seafoam, sage, amber, lilac), Bodoni Moda + Jost, meal split 0.5 / 0.5 cup, Sentinel Spectrum + Bravecto placeholders in place of NexGard PLUS, a $0 hosting stack (Firebase Spark + GitHub Actions), and the GitHub/Copilot toolchain.

A template-ready, multi-pet (dogs and cats) health companion for an average household. Ivory, a Miniature American Eskimo, is the demo patient. The build contains **no real personal data**: every owner, clinic and microchip identifier is a placeholder, and companion file `seed_template_v3.json` holds the de-identified seed.

What changed from v2: the app moves from a single-pet `localStorage` dashboard to a synced, offline-first PWA. It gets an append-only ledger, data derived from events instead of stored counters, product-level clinical records, and honest price and recall pipelines.

---

## 0. Decisions log (confirmed)

| # | Decision | Replaces in v2 |
|---|---|---|
| D1 | **Web-first PWA**, installable, offline-first. No native builds, no Playwright, no scraping. | Desktop-first 1440px dashboard |
| D2 | **Firebase Spark plan ($0, no card)**: Firestore with offline persistence, Auth, Hosting, FCM. **Scheduled jobs run in GitHub Actions**, not Cloud Functions (see §2.3). | `localStorage` only |
| D2b | **Toolchain**: GitHub repo + Codespaces (cloud dev box) + Copilot as the coding assistant. Claude Whiteboard for architecture. | — |
| D3 | **Dogs and cats from day one.** Species decides the vaccine dictionary, scales and weight bands. | Dog-only, Ivory-hardcoded |
| D4 | **Template, no PII in the build.** Seed data is flagged `isDemoSeed: true` and never syncs as real data. | Hardcoded clinic records |
| D5 | **Breed is free text** (`breedText`). No AKC or TICA list. | AKC/TICA picklists |
| D6 | **Sex status**: intact male, intact female, neutered male, spayed female, unknown | Spayed/neutered only |
| D7 | **`expirationDate` = when the efficacy of that dose ends** (vaccine immunity window, med coverage window, supplement daily dose). The package's own expiry is a separate field, `lotExpirationDate`. | Field meant three things |
| D8 | **Record status is calculated** (`current` / `due_soon` / `overdue`) from `expirationDate` vs. today. It is never stored. | Stored `status` |
| D9 | **Removed from the build**: numeric Liver/GI/Dental scores, all v2 recall entries and FDA references, Amazon ASIN and unverified URLs, "Eskimo copper sensitivity" alert (no established breed link) | — |
| D10 | **Q1 2026 weight** = 22.0 lbs on both 3/10 and 3/20 | 21.9 / 22.0 mismatch |
| D11 | **Weights are one series.** Evaluations point to a weight entry (`weightRef`) and do not copy it. | Weights stored twice |
| D12 | **Allergens live on one pet-level `allergenProfile`** | `chickenAvoided` on every evaluation |

---

## 1. What the app does

- **Dossier**: demographics, allergen profile, clinic contacts (placeholders), current weight, next-due items.
- **Clinical charting**: vaccines, exams, labs, medications, **parasite prevention (flea/tick, heartworm)**, supplements. Each stores product name, manufacturer, lot number, lot expiry, date given and expiration date.
- **Quarterly scales**: H5M2, CBPI, WSAVA BCS/MCS, plus **unscored** liver, GI and dental observation checklists.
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
- **Ledger** is the exception to the single-root rule. It is append-only and grows without limit, so it's split into monthly docs and loaded only on the log screen. When a month passes 200 entries, it spills into `2026-11-b`.
- **Shared data** (prices, recalls, dictionaries) is the same for every pet, so it lives outside the pet doc.
- **Concurrency boundary**: `imports/` is written by the extraction worker while the owner edits the root doc, so it stays a separate doc.

### 2.2 Write-safety rules (preventing sync overwrites)

1. Use maps keyed by ID; never rewrite a whole array.
2. Use deterministic event IDs: `{petId}_{localDate}_{slot}`. Two devices tapping "fed" create **one** record.
3. Events are immutable. A correction is a new `feeding.voided` or `record.amended` event that points to the original.
4. Nothing derived is stored: no remaining-oz counter, no fed-today boolean, no record status.
5. The reconciler runs server-side on ledger writes, because Firestore transactions fail while offline.
6. Every record carries `provenance` (seed, owner, clinic import) and `confirmedByOwner`.

### 2.3 Where each job runs ($0 stack)

Every number the app displays is calculated on the client from the root doc plus the ledger. So `reconcileInventoryHistory` is a **client-side selector**, not a server trigger, and the only jobs that need a server are the scheduled ones:

| Job | Runs on | Schedule | Notes |
|---|---|---|---|
| Inventory / feeding status / due dates | Client (Zustand selectors) | On every change | No server needed |
| Auto-archive audit entries | Client write to ledger | On every log action | Deterministic IDs keep it idempotent |
| `recallPoller` | GitHub Actions cron | Every 3h | Writes to Firestore with a service-account key stored as a repo secret |
| `openFDAConfirm` + `lotRematch` | GitHub Actions cron | Weekly + after poller changes | — |
| `priceJob` | GitHub Actions cron | Daily | Manual entry works without it |
| Reminder push (FCM send) | GitHub Actions cron | Hourly | Delivery is approximate (Actions cron can run late) |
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

Remaining stock is always `sum(bag.sizeOz) − sum(ledger feeding oz for those bags)`. The oz-per-cup density is stored per product (Beef ≈ 1.53 oz/cup, taken from v2's 1.5 cups = 2.29 oz), because recipes differ.

### 3.3 Reorder point per retailer

`reorderPointOz = (retailer.leadTimeDays + safetyBufferDays) × dailyRationOz`

| Retailer | Lead time | Buffer | Reorder point | Reorder-by date (seed) |
|---|---|---|---|---|
| Chewy | 3 days | 3 days | 9.16 oz | ~12/06 |
| Amazon | 2 days | 3 days | 7.63 oz | ~12/07 |
| Local pickup | 0 days | 3 days | 4.58 oz | ~12/09 |

The alert recommends **the cheapest offer that can still arrive before run-out**, not simply the cheapest offer.

---

## 4. Clinical records

### 4.1 Record shape (all categories)

`category · clinicOriginalText · antigens[] (vaccines) · productName · manufacturer · lotNumber · lotExpirationDate · dateGiven · expirationDate · dose · route · clinicRef · provenance · notes`

### 4.2 Vaccine normalization

- Clinic text (DA2PP, DHPP, DAPP, DA2P-CPV, a custom SKU) maps to a set of antigens (`CDV, CAV-2, CPV-2, CPI`). **The original clinic text is always kept** next to the mapped version.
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
- **CBPI**: pain severity (mean of 4 items) and pain interference (mean of 6 items), calculated and never typed in.
- **WSAVA**: BCS out of 9, and MCS (normal, mild, moderate, marked).
- **Liver / GI / Dental**: observation checklists only. Gum color, jaundice and toxin exposure; Purina fecal score (1–7) and vomiting; periodontal stage (0–4), calculus and gingivitis. **No composite score.** Labeled "owner observations."
- **Views**: a quarterly trend view and a scale-by-scale wizard, as in v2.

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

## 10. Notifications and calendar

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

## 12. Build timeline (about 10–15 hrs/week, solo)

Each step ends with **proof**: something you can see or click that shows the step works, not just "the code is written." A step is finished only when every item in its proof column passes.

| Step | Weeks | What you'll have | Proof it works | Status (11/13/26) |
|---|---|---|---|---|
| **1. Workshop** | 0 | A home for the code on GitHub, a cloud computer to build on (Codespaces), and a robot that checks every change (CI) | ① GitHub shows a green check after each change. ② The app opens at a real web address (Firebase Hosting). | ① Done: green check on 11/13, with 432 packages installed, all tests passing and the app built in 1.6 s. ② Not yet: no Firebase project. |
| **2. Rulebook** | 1–2 | The app's data rules, Ivory's de-identified sample records, and every calculation, with tests | ① The data check finds 0 errors. ② Every test passes. ③ The old v2 backup converts to the new format, with a report of what changed. | ① Done: 0 errors, 4 warnings (placeholder lot, 3 incomplete ingredient lists). ② Done: 22 of 22. ③ Not yet: converter not built. |
| **3. App on your phone** | 3–6 | Screens you can tap, sign-in, households, and the same data on every device | ① It installs to the home screen. ② You sign in. ③ A meal logged offline on the phone appears on the laptop after reconnecting, with nothing lost. | Screens done and checked in a phone-sized browser. Sign-in, households and sync not started. |
| **4. Feeding diary** | 7–10 | A permanent meal log; food left, run-out and reorder dates update on their own | ① Two taps on the same meal (two phones) make one entry. ② Undo keeps the history. ③ The day resets at local midnight. ④ The run-out date holds steady all day. | ①②④ proven in tests. ③ proven for the household timezone. Needs step 3's sync to be real across devices. |
| **5. Health records** | 11–14 | Vaccines by disease, parasite coverage, weight-band checks, quarterly scores and charts | ① "Is distemper current?" gets one answer, whatever each clinic called the shot. ② Bravecto shows the band-edge warning at 21.8 lb. ③ Q1–Q3 scores match the hand calculation. | ①②③ proven in tests and shown on screen. Adding and editing records and trend charts not started. |
| **6. Food safety** | 15–18 | Allergen check, prices with source and date, and the recall watch | ① A test recall naming the open bag's brand shows "possible match, check your bag". ② The recall check runs by itself. ③ Prices older than 24 hours show as stale. | ② Running: first scheduled run 11/13 found 3 pet-food recalls and no Shepherd Boy Farms match (dry run, nothing saved). Allergen check proven in tests. ① ③ not started. |
| **7. Reminders + sharing** | 19–22 | Phone alerts, a calendar feed, a one-page vet PDF, share links | ① An alert arrives with the app closed. ② A vet opens the link on their own phone. ③ The link stops working after you revoke it. | Not started. |
| **8. Automation** | 23–28 | Automatic prices, clinic PDF import, duplicate-profile merge | ① A real clinic PDF becomes records with no retyping. ② A merge can be undone. | Not started. |
| **9. Vet trial** | later | 1–2 vets try the PDF and the share link | Their feedback, written down | Not started. |

**Where the build stands (11/13/26):** step 1 is half done, step 2 two-thirds done, step 3 screens only. The next three tasks, in order: create the Firebase project and publish to a web address (finishes step 1), build the v2 converter (finishes step 2), then add sign-in and sync (step 3).

---

## 13. Tradeoffs and edge cases to settle before the whiteboard

1. **Daily ration dropped from 1.5 to 1.0 cup.** The confirmed split is 0.5 + 0.5. If Ivory still gets 1.5 cups total, there's an untracked 0.5 cup (a midday meal or toppers) that needs its own slot. Otherwise the run-out date will be too late.
2. **Free tier limits.** The Spark plan + GitHub Actions stack is $0, but Actions cron jobs can start late. Scheduled workflows in public repos are paused after 60 days with no repo activity. Private repos get a monthly minutes allowance. If the repo is public, keep the service-account key in a secret, never in code.
3. **Creators API eligibility** depends on an Amazon Associates account with qualifying sales. Until then Amazon is manual entry. Monetized affiliate links also need an FTC disclosure in the app.
4. **Zip-level pricing is mostly manual.** National APIs give national prices. True local prices come only from manual entry, a provider, or the store.
5. **Zip is quasi-identifying.** Store it on the household and keep it out of share links and PDFs.
6. **Supplement efficacy vs. bottle expiry.** Under D7 a daily supplement's `expirationDate` is the next day. The bottle's printed date is `lotExpirationDate`. Confirm this matches what you meant.
7. **Weight-band gaps and stale weights** (§4.3). Decide the staleness window (90 days proposed).
8. **Multiple open bags and rotation** (beef/fish/venison). The Quick Care modal must ask which bag when more than one is open, and density must be filled in per recipe.
9. **Extraction privacy.** Sending clinic PDFs to an AI extraction service moves records off your Firebase project. Decide on consent wording, and whether extraction runs only on the owner's request.
10. **State records rules.** Owner-initiated sharing is the model. Check Michigan's rules on veterinary record release before any clinic pilot. (Not legal advice.)
11. **Polling the FDA page.** Prefer FDA's RSS/feed endpoints over parsing HTML, and poll politely. If the format changes, the weekly openFDA check is the safety net.
12. **Demo seed isolation.** `isDemoSeed: true` data needs a visible "demo" banner and a one-tap "clear demo / start my pet" so placeholders never mix with real records.
13. **Placeholder parasite dates are demo data, not Ivory's real history.** Demo mode must not raise overdue alerts from seed records. Alerts start only once real doses are logged.
14. **Merges across households** (co-owners at two addresses). Out of scope for v1: one pet belongs to one household, and other households get invites.
15. **Accessibility of the palette** (§11). These rules are hard constraints in the design tokens, not guidelines.

---

*Companion file: `seed_template_v3.json`.*
