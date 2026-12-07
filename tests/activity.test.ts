import test from "node:test";
import assert from "node:assert/strict";
import { activityDayLabel, capitalizeTyped, dayTotal, entryName, groupByDay, monthSummary, tagsBySpend } from "../lib/finance/activity";
import { reviewedAmend, isRevisionConflict } from "../lib/finance/amend";
import type { LedgerEntry } from "../lib/finance/core";

const account = "10000000-0000-4000-8000-000000000001";
const category = "20000000-0000-4000-8000-000000000001";
const tag = (n: number) => `40000000-0000-4000-8000-00000000000${n}`;
let seq = 0;
function entry(values: Partial<LedgerEntry>): LedgerEntry {
  seq += 1;
  return {
    id: `30000000-0000-4000-8000-${String(seq).padStart(12, "0")}`, revision: 1, account_id: account, category_id: category,
    wallet_id: null, type: "expense", amount: "100", description: "Thing", date: "2026-12-07", time: null,
    report_month: "2026-12", bill_date: null, paid_date: null, to_account_id: null, attribution: "personal",
    personal_amount: "0.00", review_status: "reviewed", tag_ids: [], ...values,
  };
}

test("day labels read Today, Yesterday, then the weekday and date", () => {
  assert.equal(activityDayLabel("2026-12-07", "2026-12-07"), "Today");
  assert.equal(activityDayLabel("2026-12-06", "2026-12-07"), "Yesterday");
  assert.equal(activityDayLabel("2026-12-05", "2026-12-07"), "Saturday, Dec 5");
  // Across a month boundary.
  assert.equal(activityDayLabel("2026-11-30", "2026-12-01"), "Yesterday");
});

test("days group newest first with spending and income totals, centavo-exact", () => {
  const rows = [
    entry({ date: "2026-12-05", amount: "1700", time: "09:00" }),
    entry({ date: "2026-12-07", amount: "287.50", time: "18:01" }),
    entry({ date: "2026-12-07", amount: "12.25", time: "08:00" }),
    entry({ date: "2026-12-07", amount: "99", reversed_at: "2026-12-07T10:00:00Z" }),
    entry({ date: "2026-12-04", type: "income", amount: "40000", category_id: null }),
    entry({ date: "2026-12-03", type: "transfer", amount: "500", to_account_id: "10000000-0000-4000-8000-000000000002", category_id: null }),
  ];
  const days = groupByDay(rows, "2026-12-07");
  assert.deepEqual(days.map(d => [d.date, d.label, d.spent, d.income, d.entries.length]), [
    ["2026-12-07", "Today", 29975, 0, 3],
    ["2026-12-05", "Saturday, Dec 5", 170000, 0, 1],
    ["2026-12-04", "Friday, Dec 4", 0, 4000000, 1],
    ["2026-12-03", "Thursday, Dec 3", 0, 0, 1],
  ]);
  // Within a day: latest time first, untimed last.
  assert.deepEqual(days[0].entries.map(e => e.amount), ["287.50", "12.25", "99"]);
  assert.deepEqual(days.map(dayTotal), [
    { cents: 29975, kind: "spent" }, { cents: 170000, kind: "spent" }, { cents: 4000000, kind: "income" }, null,
  ]);
  // A day with both shows its spending.
  assert.deepEqual(dayTotal({ spent: 100, income: 5000 }), { cents: 100, kind: "spent" });
  assert.deepEqual(monthSummary(rows), { out: 199975, income: 4000000, count: 6 });
});

test("tag chips are ordered by spending, then use, and skip deleted tags", () => {
  const tags = [1, 2, 3, 4].map(n => ({ id: tag(n), name: `Tag ${n}` }));
  const rows = [
    entry({ amount: "100", tag_ids: [tag(1)] }),
    entry({ amount: "500", tag_ids: [tag(2), tag(1)] }),
    entry({ amount: "50", tag_ids: [tag(3)] }),
    entry({ type: "income", amount: "9000", category_id: null, tag_ids: [tag(4)] }),
    entry({ amount: "800", tag_ids: ["40000000-0000-4000-8000-000000000099"] }),
  ];
  assert.deepEqual(tagsBySpend(rows, tags).map(t => [t.name, t.spent]), [
    ["Tag 1", 60000], ["Tag 2", 50000], ["Tag 3", 5000], ["Tag 4", 0],
  ]);
});

test("an all-lowercase description gets a capital first letter; typed capitals are kept", () => {
  assert.equal(capitalizeTyped("grab home"), "Grab home");
  assert.equal(capitalizeTyped("ñandu shop"), "Ñandu shop");
  assert.equal(capitalizeTyped("iPhone case"), "iPhone case");
  assert.equal(capitalizeTyped("PLDT"), "PLDT");
  assert.equal(capitalizeTyped("Lunch"), "Lunch");
  assert.equal(capitalizeTyped("7-eleven"), "7-eleven");
  assert.equal(capitalizeTyped(""), "");
});

test("a reviewed amend keeps the row's fields, applies changes and checks the revision", () => {
  const row = entry({ review_status: "pending", revision: 4, tag_ids: [], time: "18:01" });
  const operation = reviewedAmend(row, { tag_ids: [tag(1)] });
  assert.equal(operation.action, "amend");
  assert.equal(operation.id, row.id);
  assert.equal(operation.expected_revision, 4);
  assert.equal(operation.entry.review_status, "reviewed");
  assert.deepEqual(operation.entry.tag_ids, [tag(1)]);
  assert.equal(operation.entry.time, "18:01");
  assert.equal("id" in operation.entry, false);
  // An expense without a category can't be written.
  assert.throws(() => reviewedAmend(entry({ category_id: null })));
  assert.ok(isRevisionConflict("Revision conflict"));
  assert.ok(isRevisionConflict("Inbox item changed"));
  assert.ok(!isRevisionConflict("Possible duplicate: confirm this is a separate purchase"));
});

test("an entry saved without a name shows a placeholder", () => {
  assert.equal(entryName(""), "No name");
  assert.equal(entryName("  "), "No name");
  assert.equal(entryName(null), "No name");
  assert.equal(entryName("Grab"), "Grab");
});
