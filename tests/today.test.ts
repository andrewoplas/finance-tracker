import test from "node:test";
import assert from "node:assert/strict";
import { daysInMonth, dueLabel, manilaGreeting, previousDay, spendingByTag, totalCentavos, usualPace } from "../lib/finance/today";
import { tagEmoji, NEUTRAL_EMOJI } from "../lib/finance/tag-emoji";
import type { LedgerEntry } from "../lib/finance/core";

test("usual pace averages previous months with spending and scales to the day, centavo-exact", () => {
  const history = [totalCentavos(["10000.00", "5000.01"]), totalCentavos(["14999.99"]), totalCentavos(["20000.00"])];
  assert.deepEqual(history, [1500001, 1499999, 2000000]);
  // average 16,666.666… × 7/31 = 3,763.44086… → ₱3,763.44
  const pace = usualPace({ spent: 300000, history, day: 7, monthDays: 31 });
  assert.equal(pace?.usualToDate, 376344);
  assert.equal(pace?.difference, 300000 - 376344);
  assert.equal(pace?.months, 3);
});

test("usual pace ignores empty months and returns null without history", () => {
  assert.equal(usualPace({ spent: 100, history: [], day: 3, monthDays: 30 }), null);
  assert.equal(usualPace({ spent: 100, history: [0, 0, 0], day: 3, monthDays: 30 }), null);
  const pace = usualPace({ spent: 50000, history: [0, 0, 3000000], day: 15, monthDays: 30 });
  assert.equal(pace?.usualToDate, 1500000);
  assert.equal(pace?.difference, 50000 - 1500000);
  // A finished month compares with the whole usual month.
  assert.equal(usualPace({ spent: 0, history: [3100], day: 40, monthDays: 31 })?.usualToDate, 3100);
});

test("spending by tag ranks tags, counts multi-tag purchases per tag and groups untagged", () => {
  const tags = [{ id: "food", name: "Food" }, { id: "ride", name: "Transportation" }, { id: "gift", name: "Gift" }];
  const row = (amount: string, tag_ids: string[] | undefined, extra: Partial<LedgerEntry> = {}) => ({ id: amount, type: "expense", amount, tag_ids, date: "2026-12-02", report_month: "2026-12", ...extra } as LedgerEntry);
  const entries = [
    row("100.50", ["food"]), row("200.00", ["food", "ride"]), row("50.00", undefined), row("999.00", ["gift"], { type: "income" }),
    row("700.00", ["gift"], { report_month: "2026-11" }), row("400.00", ["gift"], { report_kind: "collection" }), row("10.00", ["missing"]),
  ];
  assert.deepEqual(spendingByTag(entries, "2026-12", tags), [
    { id: "food", name: "Food", amount: 30050 },
    { id: "ride", name: "Transportation", amount: 20000 },
    { id: null, name: "No tag", amount: 6000 },
  ]);
  assert.equal(spendingByTag(entries, "2026-12", tags, 1).length, 1);
});

test("date helpers label upcoming items in plain words", () => {
  assert.equal(daysInMonth("2026-02"), 28);
  assert.equal(daysInMonth("2028-02"), 29);
  assert.equal(previousDay("2026-12-01"), "2026-11-30");
  assert.equal(dueLabel("2026-12-07", "2026-12-07"), "Today");
  assert.equal(dueLabel("2026-12-07", "2026-12-08"), "Tomorrow");
  assert.equal(dueLabel("2026-12-07", "2026-12-10"), "Thursday · in 3 days");
  assert.equal(dueLabel("2026-12-07", "2026-12-15"), "Dec 15 · in 8 days");
  assert.equal(manilaGreeting(new Date("2026-12-07T00:30:00Z")), "morning"); // 8:30 AM Manila
  assert.equal(manilaGreeting(new Date("2026-12-07T06:00:00Z")), "afternoon"); // 2 PM
  assert.equal(manilaGreeting(new Date("2026-12-07T11:00:00Z")), "evening"); // 7 PM
});

test("tag emoji matches keywords case-insensitively with a neutral fallback", () => {
  assert.equal(tagEmoji("Food & Dining"), "🍜");
  assert.equal(tagEmoji("TRANSPORTATION"), "🚗");
  assert.equal(tagEmoji("Utilities"), "💡");
  assert.equal(tagEmoji("subscriptions"), "📺");
  assert.equal(tagEmoji("Apartment"), "🏠");
  assert.equal(tagEmoji("rent"), "🏠");
  assert.equal(tagEmoji("Gift"), "🎁");
  assert.equal(tagEmoji("Health"), "💊");
  assert.equal(tagEmoji("Sports"), "🏸");
  assert.equal(tagEmoji("Office"), "🗂️");
  assert.equal(tagEmoji("Games"), "🎮");
  assert.equal(tagEmoji("Social"), "🥂");
  assert.equal(tagEmoji("Fitness"), "💪");
  assert.equal(tagEmoji("Apparel"), "👕");
  assert.equal(tagEmoji("Motorcycle"), "🏍️");
  assert.equal(tagEmoji("Trip"), "✈️");
  assert.equal(tagEmoji("Income"), "💼");
  assert.equal(tagEmoji("Symph payday"), "💼");
  assert.equal(tagEmoji("Payment"), NEUTRAL_EMOJI);
  assert.equal(tagEmoji("Zzz"), NEUTRAL_EMOJI);
  assert.equal(tagEmoji(""), NEUTRAL_EMOJI);
  assert.equal(tagEmoji(null, "📅"), "📅");
});
