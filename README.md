# Pet Health Tracker

An offline-first PWA centralized for monitoring of a pet's feeding, food inventory, parasite preventative maintenance, vaccine record maintenance, quarterly health scales (for senior pet maintenance) and pet food safety. This is a **template build**: all data is de-identified demo data (`data/seed_template_v3.json`). The full plan is in [`docs/PLAN.md`](docs/PLAN.md).

**Core rule: User logs an event, while the app tracks and calculates everything else. Since devices will eventually cross-sync, nothing should be able to overwrite each other.

```mermaid
flowchart LR
  subgraph Device["On your devices"]
    UI[React PWA] --> Store[Zustand store<br/>derives status & stock]
    Store --> Cache[Offline cache]
  end
  subgraph FS["Firestore · Spark $0"]
    Root[Pet root doc]
    Ledger[Ledger YYYY-MM<br/>append-only]
    Catalog[Catalog + offers]
    Recalls[Recalls]
  end
  subgraph GA["GitHub Actions"]
    Price[priceJob · daily]
    Poll[recallPoller · 3h]
  end
  Cache <--> Root
  Cache <--> Ledger
  Price --> Catalog
  Poll --> Recalls
```

## Where things are

| Path | What it is |
|---|---|
| `src/domain/` | All the logic, with no UI and no dependencies. Every number the app shows comes from here. |
| `src/domain/domain.test.ts` | 38 tests that check the logic against the plan's numbers (46.47 oz, run-out 12/12, Bravecto (flea and tick parasite prevention) band edge, and so on). |
| `src/store/usePetStore.ts` | Zustand store. Screens subscribe to it directly, so nothing is passed through props. |
| `src/components/` | Dashboard cards and the Quick Care modal. |
| `src/styles/tokens.css` | Calm palette and fonts (Bodoni Moda, Jost, Montserrat). |
| `src/lib/firebase.ts` | Firestore setup with offline persistence (Phase 1, not wired in yet). |
| `firestore.rules` | Draft security rules: household-only access, append-only ledger, expiring share links. |
| `scripts/validateSeed.ts` | Phase 0 report: checks the seed against every rule in the plan. |
| `scripts/recallPoller.mjs` | Phase 4 scaffold: queries openFDA and matches catalog brands. Dry run only for now. |
| `.devcontainer/` | Codespaces setup (Node 22, Copilot, Firebase CLI). |
| `.github/workflows/` | CI (tests + build on every push) and the recall poller schedule. |

## First run (in a Codespace)

1. Push this folder to a new GitHub repo (see below), then on GitHub: **Code → Codespaces → Create codespace on main**.
2. The Codespace runs `npm install` for you. Then:

```bash
npm test               # 38 logic tests
npm run validate-seed  # Phase 0 report: 0 errors, 5 placeholder warnings
npm run dev            # opens the app in a preview tab
```

3. Stop the Codespace when you're done (**Codespaces → Stop**) so it doesn't use your free hours.

## Pushing this folder to GitHub

1. On github.com: **New repository** → name it `pet-health-tracker` → **Private** → don't add a README → **Create**.
2. Upload this folder's contents (drag them onto the empty repo page), or from a terminal:

```bash
git remote add origin https://github.com/<your-username>/pet-health-tracker.git
git push -u origin main
```

## Connecting Firebase (Phase 1)

1. In the [Firebase console](https://console.firebase.google.com): **Add project**, keep the **Spark** (free) plan, add a **Web app**.
2. Copy `.env.example` to `.env.local` and paste in the web app's config values.
3. Enable **Firestore** and **Authentication** (Email link or Google).
4. In the Codespace: `firebase login --no-localhost`, then `firebase use --add`.
5. Deploy: `npm run build && firebase deploy`.

## Build status (11/16/26)

Full log with proof for each step: [`docs/PLAN.md` §12](docs/PLAN.md#12-build-log-and-next-coding-steps).

| Step | Status |
|---|---|
| A. Skeleton · B. Data model · C. Calculations · D. Screens · E. Robots | ✅ Done (commits `971b168`, `160e5eb`) |
| F. Firebase project | ⏳ Waiting on owner |
| H. Households (rules) | ✅ Rules + 39 emulator tests (`8c99680`, `a3b5d47`); screens next |
| G. Sign-in · I. Sync | Next |
| Notification settings | In review: PR #2 |
| J–M | Not started |

## Data rules the code enforces

- Feedings use IDs like `pet_ivory_demo_2026-11-13_breakfast`, so logging the same meal twice (or from two phones) creates one entry.
- Undo adds a `__void` entry; the ledger never loses history.
- `expirationDate` = when that dose stops working. Status (current / due soon / overdue / replaced) is calculated, never stored.
- Allergen screening never says "safe". The best result is "no listed match".
- Weight bands: weights within 0.5 lb of a band edge, in a gap, or older than 90 days get "confirm with your vet", never an automatic pick.
- Demo parasite records carry `suppressAlerts: true`, so placeholder dates never raise real alerts.
