// Security-rules tests (step H). Run inside the Firestore emulator:
//   npm run test:rules
// Fake users only. Nothing here touches a real Firebase project.
//   alice: owner of household A      bob:  member of household A
//   carol: owner of household B      dave: signed in, not in any household yet
//   anonymous: a vet opening a share link

import { test, before, beforeEach, after } from "node:test";
import { readFileSync } from "node:fs";
import { initializeTestEnvironment, assertFails, assertSucceeds } from "@firebase/rules-unit-testing";
import { doc, getDoc, setDoc, updateDoc, deleteDoc, writeBatch, Timestamp, collection, query, where, getDocs, FieldPath, deleteField } from "firebase/firestore";

const DAY = 86400000;
const now = () => Date.now();
const ts = (ms) => Timestamp.fromMillis(ms);
const dayKey = () => {
  const d = new Date();
  return `${d.getUTCFullYear()}-${d.getUTCMonth() + 1}-${d.getUTCDate()}`;
};
const MONTH = "2026-11";

let env;

before(async () => {
  env = await initializeTestEnvironment({
    projectId: "demo-pet-health",
    firestore: { rules: readFileSync("firestore.rules", "utf8") }
  });
});
after(async () => env.cleanup());

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, "households/hhA"), {
      name: "Household A", timezone: "America/Detroit", zip: "00000", address: "[address]",
      memberIds: ["alice", "bob"], ownerIds: ["alice"],
      roles: { alice: "owner", bob: "member" }, memberNames: { alice: "Alice", bob: "Bob" }, tier: "spark"
    });
    await setDoc(doc(db, "households/hhB"), {
      name: "Household B", timezone: "America/Detroit", memberIds: ["carol"], ownerIds: ["carol"],
      roles: { carol: "owner" }, tier: "spark"
    });
    await setDoc(doc(db, "pets/petA"), { householdId: "hhA", demographics: { callName: "Test pet" }, records: {} });
    await setDoc(doc(db, `pets/petA/ledger/${MONTH}`), ledgerDoc(MONTH, {
      "2026-11-12": { "petA_2026-11-12_breakfast": entry("alice", "2026-11-12", "breakfast") }
    }));
    for (const u of ["alice", "bob", "carol", "dave"]) await setDoc(doc(db, `users/${u}/usage/${dayKey()}`), { count: 5 });
    await setDoc(doc(db, "catalog/products/items/food1"), { brand: "Test brand" });
  });
});

function entry(by, localDate, slot) {
  return { type: "feeding.logged", slot, localDate, loggedAt: `${localDate}T08:00:00-05:00`,
           bagRef: "bag1", amountCups: 0.5, amountOz: 0.763, by, device: "test", via: "button" };
}
function ledgerDoc(month, days, extra = {}) {
  const entryCount = Object.values(days).reduce((n, d) => n + Object.keys(d).length, 0);
  const lastDay = Object.keys(days).at(-1) ?? null;
  const lastEntryId = lastDay ? Object.keys(days[lastDay]).at(-1) : null;
  return { month, entryCount, capacity: 200, days, archivedDays: {}, ...(lastDay ? { lastDay, lastEntryId } : {}), ...extra };
}
const as = (uid) => env.authenticatedContext(uid).firestore();
const anon = () => env.unauthenticatedContext().firestore();

// Adds one ledger entry the way the app will: one batch with the usage counter.
function logMeal(db, uid, { by = uid, slot = "dinner", day = "2026-11-12", month = MONTH, count = 6, entries = 1 } = {}) {
  const id = `petA_${day}_${slot}`;
  const b = writeBatch(db);
  b.update(doc(db, `pets/petA/ledger/${month}`),
    new FieldPath("days", day, id), entry(by, day, slot),
    "entryCount", entries + 1, "lastDay", day, "lastEntryId", id);
  if (count !== null) b.update(doc(db, `users/${uid}/usage/${dayKey()}`), { count });
  return b.commit();
}

function archive(db, day, { entryCount = 1, newCount = 0, by = "alice" } = {}) {
  return updateDoc(doc(db, `pets/petA/ledger/${MONTH}`),
    new FieldPath("days", day), deleteField(),
    new FieldPath("archivedDays", day), { exportedAt: "2026-11-16T20:00:00Z", exportedBy: by, entryCount, ozByBag: { bag1: 0.763 } },
    "entryCount", newCount, "lastArchivedDay", day);
}

// ---------- Household separation ----------
test("member reads own household's pet; another household cannot", async () => {
  await assertSucceeds(getDoc(doc(as("bob"), "pets/petA")));
  await assertFails(getDoc(doc(as("carol"), "pets/petA")));
  await assertFails(getDoc(doc(anon(), "pets/petA")));
});

test("a user can list the households they belong to, and only those", async () => {
  const q = query(collection(as("bob"), "households"), where("memberIds", "array-contains", "bob"));
  const snap = await assertSucceeds(getDocs(q));
  if (snap.size !== 1) throw new Error(`expected 1 household, got ${snap.size}`);
  await assertFails(getDocs(collection(as("bob"), "households")));
});

// ---------- Rule 2: ledger "by" must match the signed-in user ----------
test("member logs a meal as themselves", async () => {
  await assertSucceeds(logMeal(as("bob"), "bob"));
});
test("member cannot log a meal under someone else's name", async () => {
  await assertFails(logMeal(as("bob"), "bob", { by: "alice" }));
});
test("another household cannot write to this ledger", async () => {
  await assertFails(logMeal(as("carol"), "carol"));
});
test("ledger is append-only: no editing or removing entries", async () => {
  const db = as("alice");
  const b = writeBatch(db);
  b.update(doc(db, `pets/petA/ledger/${MONTH}`), new FieldPath("days", "2026-11-12", "petA_2026-11-12_breakfast", "amountCups"), 5);
  b.update(doc(db, `users/alice/usage/${dayKey()}`), { count: 6 });
  await assertFails(b.commit());
  await assertFails(deleteDoc(doc(db, `pets/petA/ledger/${MONTH}`)));
});

// ---------- Rule 6: per-user limits and size limits ----------
test("writes without the usage counter are refused", async () => {
  await assertFails(logMeal(as("bob"), "bob", { count: null }));
});
test("a user at the daily limit (300) is refused", async () => {
  await env.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), `users/bob/usage/${dayKey()}`), { count: 300 }));
  await assertFails(logMeal(as("bob"), "bob", { count: 301 }));
});
test("a ledger month holds at most 200 entries", async () => {
  await env.withSecurityRulesDisabled((ctx) =>
    setDoc(doc(ctx.firestore(), `pets/petA/ledger/${MONTH}`), ledgerDoc(MONTH, {
      "2026-11-12": { "petA_2026-11-12_breakfast": entry("alice", "2026-11-12", "breakfast") }
    }, { entryCount: 200 })));
  await assertFails(logMeal(as("bob"), "bob", { entries: 200 }));
});

// ---------- Archiving one past day ----------
test("an owner archives one past day; other days stay", async () => {
  await env.withSecurityRulesDisabled((ctx) =>
    setDoc(doc(ctx.firestore(), `pets/petA/ledger/${MONTH}`), ledgerDoc(MONTH, {
      "2026-11-12": { "petA_2026-11-12_breakfast": entry("alice", "2026-11-12", "breakfast") },
      "2026-11-13": { "petA_2026-11-13_breakfast": entry("bob", "2026-11-13", "breakfast") }
    })));
  await assertSucceeds(archive(as("alice"), "2026-11-12", { entryCount: 1, newCount: 1 }));
  const snap = await getDoc(doc(as("alice"), `pets/petA/ledger/${MONTH}`));
  if (!snap.data().days["2026-11-13"] || snap.data().days["2026-11-12"]) throw new Error("wrong day archived");
});
test("members who aren't owners can't archive", async () => {
  await assertFails(archive(as("bob"), "2026-11-12", { by: "bob" }));
});
test("an archive must report the day's true entry count", async () => {
  await assertFails(archive(as("alice"), "2026-11-12", { entryCount: 2, newCount: -1 }));
});
test("today can't be archived", async () => {
  const d = new Date();
  const today = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
  const month = today.slice(0, 7);
  await env.withSecurityRulesDisabled((ctx) =>
    setDoc(doc(ctx.firestore(), `pets/petA/ledger/${month}`), ledgerDoc(month, { [today]: { [`petA_${today}_breakfast`]: entry("alice", today, "breakfast") } })));
  const db = as("alice");
  await assertFails(updateDoc(doc(db, `pets/petA/ledger/${month}`),
    new FieldPath("days", today), deleteField(),
    new FieldPath("archivedDays", today), { exportedAt: "x", exportedBy: "alice", entryCount: 1, ozByBag: {} },
    "entryCount", 0, "lastArchivedDay", today));
});
test("one-day margin: UTC yesterday can't be archived yet", async () => {
  const y = new Date(Date.now() - 864e5);
  const day = `${y.getUTCFullYear()}-${String(y.getUTCMonth() + 1).padStart(2, "0")}-${String(y.getUTCDate()).padStart(2, "0")}`;
  const month = day.slice(0, 7);
  await env.withSecurityRulesDisabled((ctx) =>
    setDoc(doc(ctx.firestore(), `pets/petA/ledger/${month}`), ledgerDoc(month, { [day]: { [`petA_${day}_breakfast`]: entry("alice", day, "breakfast") } })));
  await assertFails(updateDoc(doc(as("alice"), `pets/petA/ledger/${month}`),
    new FieldPath("days", day), deleteField(),
    new FieldPath("archivedDays", day), { exportedAt: "x", exportedBy: "alice", entryCount: 1, ozByBag: {} },
    "entryCount", 0, "lastArchivedDay", day));
});
test("an archived day takes no new entries", async () => {
  await env.withSecurityRulesDisabled((ctx) =>
    setDoc(doc(ctx.firestore(), `pets/petA/ledger/${MONTH}`), {
      ...ledgerDoc(MONTH, { "2026-11-13": { "petA_2026-11-13_breakfast": entry("alice", "2026-11-13", "breakfast") } }),
      archivedDays: { "2026-11-12": { exportedAt: "x", exportedBy: "alice", entryCount: 2, ozByBag: { bag1: 1.526 } } }
    }));
  await assertFails(logMeal(as("bob"), "bob", { day: "2026-11-12" }));
  await assertSucceeds(logMeal(as("bob"), "bob", { day: "2026-11-13" }));
});
test("a month doc can be deleted only once every day is archived", async () => {
  await assertFails(deleteDoc(doc(as("alice"), `pets/petA/ledger/${MONTH}`)));
  await env.withSecurityRulesDisabled((ctx) =>
    setDoc(doc(ctx.firestore(), `pets/petA/ledger/${MONTH}`), { ...ledgerDoc(MONTH, {}), archivedDays: { "2026-11-12": { exportedAt: "x", exportedBy: "alice", entryCount: 1, ozByBag: {} } } }));
  await assertSucceeds(deleteDoc(doc(as("alice"), `pets/petA/ledger/${MONTH}`)));
});

// ---------- Notification preferences ----------
const PREFS = { enabled: true, kinds: { dueDate: false, reorder: true, recall: true }, frequency: "weekly",
  digestHour: 18, weeklyDay: 0, dueLeadDays: 3, recallsRightAway: true };
test("a person saves their own notification choices", async () => {
  await assertSucceeds(setDoc(doc(as("bob"), "users/bob"), { displayName: "Bob", notificationPrefs: PREFS }));
});
test("nobody can change someone else's notification choices", async () => {
  await assertFails(setDoc(doc(as("alice"), "users/bob"), { displayName: "Bob", notificationPrefs: { ...PREFS, enabled: false } }));
});
test("notification choices must be valid values", async () => {
  await assertFails(setDoc(doc(as("bob"), "users/bob"), { notificationPrefs: { ...PREFS, digestHour: 25 } }));
  await assertFails(setDoc(doc(as("bob"), "users/bob"), { notificationPrefs: { ...PREFS, frequency: "every5min" } }));
  await assertFails(setDoc(doc(as("bob"), "users/bob"), { notificationPrefs: { ...PREFS, phone: "000" } }));
});
// ---------- Strict field lists and real time zones ----------
test("a pet can't carry a field outside its list", async () => {
  const db = as("alice");
  const b = writeBatch(db);
  b.update(doc(db, "pets/petA"), { ownerPhone: "000-000-0000" });
  b.update(doc(db, `users/alice/usage/${dayKey()}`), { count: 6 });
  await assertFails(b.commit());
  const ok = writeBatch(db);
  ok.update(doc(db, "pets/petA"), { "demographics.callName": "Test pet 2" });
  ok.update(doc(db, `users/alice/usage/${dayKey()}`), { count: 6 });
  await assertSucceeds(ok.commit());
});
test("a household needs a real time zone name", async () => {
  const hh = (tz) => ({ name: "New home", timezone: tz, memberIds: ["dave"], ownerIds: ["dave"], roles: { dave: "owner" } });
  await assertFails(setDoc(doc(as("dave"), "households/hhC"), hh("Detroit")));
  await assertFails(setDoc(doc(as("dave"), "households/hhD"), hh("not a zone; drop table")));
  const { timezone, ...noZone } = hh("x");
  await assertFails(setDoc(doc(as("dave"), "households/hhE"), noZone));
  await assertSucceeds(setDoc(doc(as("dave"), "households/hhF"), hh("America/Detroit")));
});

// ---------- Rule 8 under real data: unlisted places inside listed ones ----------
test("an unlisted folder under a pet is denied", async () => {
  await assertFails(getDoc(doc(as("alice"), "pets/petA/photos/p1")));
  await assertFails(setDoc(doc(as("alice"), "pets/petA/photos/p1"), { note: "x" }));
});
test("an unlisted folder under a household is denied", async () => {
  await assertFails(getDoc(doc(as("alice"), "households/hhA/notes/n1")));
  await assertFails(setDoc(doc(as("alice"), "households/hhA/notes/n1"), { note: "x" }));
});
test("an unlisted folder under your own profile is denied", async () => {
  await assertFails(getDoc(doc(as("alice"), "users/alice/secrets/s1")));
  await assertFails(setDoc(doc(as("alice"), "users/alice/secrets/s1"), { note: "x" }));
});

// ---------- Rule 3: pets can't change household ----------
test("nobody can move a pet to another household", async () => {
  for (const uid of ["alice", "bob"]) {
    const db = as(uid);
    const b = writeBatch(db);
    b.update(doc(db, "pets/petA"), { householdId: "hhB" });
    b.update(doc(db, `users/${uid}/usage/${dayKey()}`), { count: 6 });
    await assertFails(b.commit());
  }
});

// ---------- Rule 1: membership ----------
test("only owners can add or remove other members", async () => {
  await assertFails(updateDoc(doc(as("bob"), "households/hhA"), { memberIds: ["alice", "bob", "dave"], "roles.dave": "member" }));
  await assertFails(updateDoc(doc(as("bob"), "households/hhA"), { memberIds: ["bob"], ownerIds: ["bob"], roles: { bob: "owner" } }));
  await assertSucceeds(updateDoc(doc(as("alice"), "households/hhA"), { memberIds: ["alice"], roles: { alice: "owner" }, memberNames: { alice: "Alice" } }));
});
test("a member can remove only themselves", async () => {
  await assertSucceeds(updateDoc(doc(as("bob"), "households/hhA"), { memberIds: ["alice"], roles: { alice: "owner" }, memberNames: { alice: "Alice" } }));
});
test("the last owner cannot leave without handing over ownership", async () => {
  await assertFails(updateDoc(doc(as("alice"), "households/hhA"), { memberIds: ["bob"], ownerIds: [], roles: { bob: "member" }, memberNames: { bob: "Bob" } }));
});

test("only owners create invites", async () => {
  const invite = { role: "member", createdBy: "bob", expiresAt: ts(now() + 6 * DAY), usedBy: null };
  await assertFails(setDoc(doc(as("bob"), "households/hhA/invites/abcdefghijklmnopqrstuvwx"), invite));
  await assertSucceeds(setDoc(doc(as("alice"), "households/hhA/invites/abcdefghijklmnopqrstuvwx"), { ...invite, createdBy: "alice" }));
});

async function seedInvite(code, expiresMs, usedBy = null) {
  await env.withSecurityRulesDisabled((ctx) =>
    setDoc(doc(ctx.firestore(), `households/hhA/invites/${code}`), { role: "member", createdBy: "alice", expiresAt: ts(expiresMs), usedBy }));
}
function redeem(db, code) {
  const b = writeBatch(db);
  b.update(doc(db, "households/hhA"), { memberIds: ["alice", "bob", "dave"], "roles.dave": "member", "memberNames.dave": "Dave", lastJoinCode: code });
  b.update(doc(db, `households/hhA/invites/${code}`), { usedBy: "dave" });
  return b.commit();
}
test("a new user joins with a valid invite", async () => {
  await seedInvite("validinvitecode000000001", now() + 5 * DAY);
  await assertSucceeds(redeem(as("dave"), "validinvitecode000000001"));
});
test("expired or used invites, or no invite, are refused", async () => {
  await seedInvite("expiredinvitecode0000001", now() - DAY);
  await assertFails(redeem(as("dave"), "expiredinvitecode0000001"));
  await seedInvite("usedinvitecode0000000001", now() + DAY, "someone");
  await assertFails(redeem(as("dave"), "usedinvitecode0000000001"));
  await assertFails(updateDoc(doc(as("dave"), "households/hhA"), { memberIds: ["alice", "bob", "dave"], "roles.dave": "member" }));
});
test("an invite can't make someone an owner when it says member", async () => {
  await seedInvite("roleinvitecode0000000001", now() + DAY);
  const db = as("dave");
  const b = writeBatch(db);
  b.update(doc(db, "households/hhA"), { memberIds: ["alice", "bob", "dave"], ownerIds: ["alice", "dave"], "roles.dave": "owner", lastJoinCode: "roleinvitecode0000000001" });
  b.update(doc(db, "households/hhA/invites/roleinvitecode0000000001"), { usedBy: "dave" });
  await assertFails(b.commit());
});

// ---------- Leaving: past meals stay; remaining owners decide ----------
test("a leaving member's past meal entries stay readable to remaining members", async () => {
  await assertSucceeds(updateDoc(doc(as("bob"), "households/hhA"), { memberIds: ["alice"], roles: { alice: "owner" }, memberNames: { alice: "Alice" } }));
  const snap = await assertSucceeds(getDoc(doc(as("alice"), `pets/petA/ledger/${MONTH}`)));
  if (!snap.data().days["2026-11-12"]["petA_2026-11-12_breakfast"]) throw new Error("entry missing");
  await assertFails(getDoc(doc(as("bob"), `pets/petA/ledger/${MONTH}`)));
});
test("owners record a keep/archive decision for a former member", async () => {
  await env.withSecurityRulesDisabled((ctx) =>
    setDoc(doc(ctx.firestore(), "households/hhA/retention/bob"), { formerMember: "bob", leftAt: ts(now()), decision: "pending" }));
  await assertFails(updateDoc(doc(as("carol"), "households/hhA/retention/bob"), { decision: "archive", decidedBy: "carol" }));
  await assertSucceeds(updateDoc(doc(as("alice"), "households/hhA/retention/bob"), { decision: "keep", decidedBy: "alice" }));
});

// ---------- Rules 4 and 5: share links ----------
const snapshot = { petName: "Test pet", species: "dog", vaccinesByAntigen: {}, generatedAt: "2026-11-16" };
const TOKEN = "s".repeat(40);
const share = (days, extra = {}) => ({ householdId: "hhA", petId: "petA", createdBy: "alice", createdAt: ts(now()),
  expiresAt: ts(now() + days * DAY), revoked: false, snapshot, ...extra });

test("owner creates a link of up to 14 days; longer is refused", async () => {
  await assertSucceeds(setDoc(doc(as("alice"), `shares/${TOKEN}`), share(13.9)));
  await assertFails(setDoc(doc(as("alice"), `shares/${"t".repeat(40)}`), share(15)));
});
test("a link can carry the full vaccine history, older doses included", async () => {
  const vaccineHistory = [
    { given: "2025-08-01", expires: "2026-08-01", antigens: ["CDV", "CAV-2", "CPV-2", "CPiV"], clinicText: "DA2PP", status: "replaced" },
    { given: "2026-08-01", expires: "2027-08-01", antigens: ["CDV", "CAV-2", "CPV-2", "CPiV"], clinicText: "DA2PP", status: "current" }
  ];
  await assertSucceeds(setDoc(doc(as("alice"), `shares/${TOKEN}`), share(7, { snapshot: { ...snapshot, vaccineHistory } })));
});
test("members who aren't owners can't create links", async () => {
  await assertFails(setDoc(doc(as("bob"), `shares/${TOKEN}`), { ...share(7), createdBy: "bob" }));
});
test("a link can never carry zip code or address", async () => {
  await assertFails(setDoc(doc(as("alice"), `shares/${TOKEN}`), share(7, { snapshot: { ...snapshot, zip: "00000" } })));
  await assertFails(setDoc(doc(as("alice"), `shares/${TOKEN}`), share(7, { snapshot: { ...snapshot, address: "x" } })));
  await assertFails(setDoc(doc(as("alice"), `shares/${TOKEN}`), share(7, { zip: "00000" })));
});
test("a vet opens a valid link without signing in; not after revoke or expiry", async () => {
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, "shares/validlink"), share(7));
    await setDoc(doc(db, "shares/revokedlink"), share(7, { revoked: true }));
    await setDoc(doc(db, "shares/expiredlink"), share(-1));
  });
  await assertSucceeds(getDoc(doc(anon(), "shares/validlink")));
  await assertFails(getDoc(doc(anon(), "shares/revokedlink")));
  await assertFails(getDoc(doc(anon(), "shares/expiredlink")));
});
test("owner revokes early or extends to at most 14 days from now; a revoked link stays closed", async () => {
  await env.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), `shares/${TOKEN}`), share(2)));
  await assertSucceeds(updateDoc(doc(as("alice"), `shares/${TOKEN}`), { expiresAt: ts(now() + 13.9 * DAY) }));
  await assertFails(updateDoc(doc(as("alice"), `shares/${TOKEN}`), { expiresAt: ts(now() + 20 * DAY) }));
  await assertSucceeds(updateDoc(doc(as("alice"), `shares/${TOKEN}`), { revoked: true }));
  await assertFails(updateDoc(doc(as("alice"), `shares/${TOKEN}`), { revoked: false }));
});

// ---------- Rule 7: demo data never reaches the real database ----------
test("demo IDs and demo-flagged data are refused", async () => {
  const db = as("alice");
  const withUsage = (ref, data) => {
    const b = writeBatch(db);
    b.set(ref, data);
    b.update(doc(db, `users/alice/usage/${dayKey()}`), { count: 6 });
    return b.commit();
  };
  await assertFails(withUsage(doc(db, "pets/pet_ivory_demo"), { householdId: "hhA" }));
  await assertFails(withUsage(doc(db, "pets/petX"), { householdId: "hhA", isDemoSeed: true }));
  await assertFails(setDoc(doc(db, "households/hh_demo_001"), { memberIds: ["alice"], ownerIds: ["alice"], roles: { alice: "owner" } }));
  await assertSucceeds(withUsage(doc(db, "pets/petX"), { householdId: "hhA" }));
});

// ---------- Rule 8: deny by default; shared data is read-only ----------
test("unknown collections are denied; shared catalog is read-only", async () => {
  await assertFails(setDoc(doc(as("alice"), "anything/x"), { a: 1 }));
  await assertFails(getDoc(doc(as("alice"), "anything/x")));
  await assertSucceeds(getDoc(doc(as("alice"), "catalog/products/items/food1")));
  await assertFails(setDoc(doc(as("alice"), "catalog/products/items/food1"), { brand: "x" }));
});
