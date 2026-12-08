import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_PREFS, deliveryPlan, describePrefs, dueAlertActive, validatePrefs, type NotificationPrefs, type PendingAlert } from "./notifications.ts";

const alerts: PendingAlert[] = [
  { id: "dueDate_heartworm_2026-12-10", kind: "dueDate", title: "Heartworm dose", dueDate: "2026-12-10" },
  { id: "dueDate_rabies_2027-08-01", kind: "dueDate", title: "Rabies vaccine", dueDate: "2027-08-01" },
  { id: "reorder_bag1_2026-12-06", kind: "reorder", title: "Reorder food" },
  { id: "recall_lot_X", kind: "recall", title: "Recall matches your food" }
];
const morning = { date: "2026-12-05", hour: 9, weekday: 6 };
const p = (over: Partial<NotificationPrefs> = {}): NotificationPrefs => ({ ...DEFAULT_PREFS, ...over, kinds: { ...DEFAULT_PREFS.kinds, ...(over.kinds ?? {}) } });

test("defaults are valid", () => assert.deepEqual(validatePrefs(DEFAULT_PREFS), []));

test("master switch off sends nothing, even recalls", () => {
  assert.deepEqual(deliveryPlan(p({ enabled: false }), alerts, morning, { sentIds: [] }).send, []);
});

test("turning off due dates removes only due-date alerts", () => {
  const ids = deliveryPlan(p({ kinds: { dueDate: false } as never, frequency: "asFound" }), alerts, morning, { sentIds: [] }).send.map((a) => a.id);
  assert.deepEqual(ids, ["reorder_bag1_2026-12-06", "recall_lot_X"]);
});

test("due dates wait for the lead window", () => {
  assert.equal(dueAlertActive("2026-12-10", "2026-12-05", 7), true);
  assert.equal(dueAlertActive("2026-12-10", "2026-12-05", 3), false);
  assert.equal(dueAlertActive("2026-12-01", "2026-12-05", 0), true, "overdue still alerts");
  const ids = deliveryPlan(p({ frequency: "asFound", dueLeadDays: 3 }), alerts, morning, { sentIds: [] }).send.map((a) => a.id);
  assert.ok(!ids.includes("dueDate_heartworm_2026-12-10"));
  assert.ok(!ids.includes("dueDate_rabies_2027-08-01"));
});

test("daily summary: held before the chosen hour, sent once after it", () => {
  const early = deliveryPlan(p({ digestHour: 10 }), alerts, morning, { sentIds: [] });
  assert.deepEqual(early.send.map((a) => a.kind), ["recall"], "only the recall skips the wait");
  const on = deliveryPlan(p({ digestHour: 9 }), alerts, morning, { sentIds: [] });
  assert.equal(on.asSummary, true);
  assert.equal(on.send.length, 3);
  const again = deliveryPlan(p({ digestHour: 9 }), alerts, morning, { sentIds: [], lastSummaryDate: "2026-12-05" });
  assert.deepEqual(again.send.map((a) => a.kind), ["recall"]);
});

test("recalls can be held for the summary too", () => {
  assert.deepEqual(deliveryPlan(p({ digestHour: 10, recallsRightAway: false }), alerts, morning, { sentIds: [] }).send, []);
});

test("weekly summary only on the chosen day, at most once a week", () => {
  const sat = p({ frequency: "weekly", weeklyDay: 6, recallsRightAway: false });
  assert.equal(deliveryPlan(sat, alerts, morning, { sentIds: [] }).send.length, 3);
  assert.equal(deliveryPlan(p({ frequency: "weekly", weeklyDay: 1, recallsRightAway: false }), alerts, morning, { sentIds: [] }).send.length, 0);
  assert.equal(deliveryPlan(sat, alerts, morning, { sentIds: [], lastSummaryDate: "2026-12-01" }).send.length, 0);
});

test("an alert is never sent twice", () => {
  const plan = deliveryPlan(p({ frequency: "asFound" }), alerts, morning, { sentIds: ["recall_lot_X", "reorder_bag1_2026-12-06"] });
  assert.deepEqual(plan.send.map((a) => a.id), ["dueDate_heartworm_2026-12-10"]);
});

test("bad values are caught", () => {
  assert.deepEqual(validatePrefs({ ...DEFAULT_PREFS, digestHour: 24, dueLeadDays: 5 as never }), ["digestHour", "dueLeadDays"]);
});

test("plain-language summary", () => {
  assert.equal(describePrefs(p({ enabled: false })), "Notifications are off. Nothing will be sent.");
  assert.match(describePrefs(DEFAULT_PREFS), /one summary each day around 8 AM\. Recalls matching your food come right away\./);
});
