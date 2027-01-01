import test from "node:test";
import assert from "node:assert/strict";
import { monthlyReport, type LedgerEntry } from "../lib/finance/core";
import { demoTags, demoWrapUpEntries } from "../lib/finance/demo";
import {
  NO_GROUP_COLOR, PIE, SLICE_COLORS, finePercent, monthOfYear, pieSlices, sliceColors, statsBreakdown, statsHref, labelWidth, wholePercent,
  type StatsEntry, type StatsGroup,
} from "../lib/finance/stats";

const tags = [{ id: "food", name: "Food" }, { id: "gift", name: "Gift" }];
const categories = [{ id: "pay", name: "Salary" }];
const entry = (over: Partial<StatsEntry>): StatsEntry => ({ type: "expense", amount: "100", tag_ids: [], category_id: null, ...over });
const group = (...amounts: number[]): StatsGroup => ({
  total: amounts.reduce((a, b) => a + b, 0), rows: amounts.map((amount, i) => ({ id: `t${i}`, name: `Long tag name ${i}`, amount })),
});

test("each expense counts once, under its first tag that still exists", () => {
  const { spent } = statsBreakdown([
    entry({ amount: "100.10", tag_ids: ["food", "gift"] }),
    entry({ amount: "250.20", tag_ids: ["deleted", "gift"] }),
    entry({ amount: "50", tag_ids: ["deleted"] }),
    entry({ amount: "0.05" }),
  ], tags, categories);
  assert.deepEqual(spent, { total: 40035, rows: [
    { id: "gift", name: "Gift", amount: 25020 }, { id: "food", name: "Food", amount: 10010 }, { id: null, name: "No tag", amount: 5005 },
  ] });
});

test("income splits by category and ignores its tags", () => {
  const { income } = statsBreakdown([
    entry({ type: "income", amount: "900", category_id: "pay", tag_ids: ["food"] }), entry({ type: "income", amount: "10", category_id: "gone" }),
  ], tags, categories);
  assert.deepEqual(income.rows.map(row => [row.name, row.amount]), [["Salary", 90000], ["No category", 1000]]);
});

test("totals match the month wrap-up: no transfers, reversed entries or money paid back", () => {
  const base = demoWrapUpEntries("2026-09");
  const entries = [...base, { ...base[2], id: "r", reversed_at: "2026-09-04" }, { ...base[0], id: "c", report_kind: "collection" }] as LedgerEntry[];
  const report = monthlyReport(entries, "2026-09"), stats = statsBreakdown(entries, demoTags, []);
  assert.equal(stats.spent.total, report.spending);
  assert.equal(stats.income.total, report.income);
});

test("links keep the period and tab, and leaving a year opens a sensible month", () => {
  assert.equal(statsHref("/dashboard", "2026-09"), "/dashboard/stats?month=2026-09");
  assert.equal(statsHref("/demo", "2026", "income"), "/demo/stats?year=2026&tab=income");
  assert.equal(monthOfYear("2027", "2027-01-02"), "2027-01");
  assert.equal(monthOfYear("2026", "2027-01-02"), "2026-12");
});

test("small shares never read as zero in the list", () => {
  assert.equal(wholePercent(1, 1000), "<1%");
  assert.equal(wholePercent(220, 1000), "22%");
  assert.equal(finePercent(184, 1000), "18.4%");
});

test("touching slices never share a colour, including the last and the first", () => {
  for (let count = 2; count <= 30; count++) {
    const colors = sliceColors(group(...Array(count).fill(1)).rows);
    colors.forEach((color, i) => assert.notEqual(color, colors[(i + 1) % count], `${count} slices, slice ${i}`));
  }
  assert.deepEqual(sliceColors([{ id: "a" }, { id: null }]), [SLICE_COLORS[0], NO_GROUP_COLOR]);
});

test("pie labels stay inside the drawing and never overlap", () => {
  for (const amounts of [[1], [1, 1], [50, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3], Array(18).fill(1), [22, 18.4, 11.4, 8.8, 8, 6.6, 5.2, 4.4, 3.4, 2.8, 2.4, 2, 1.5, 1.5, 1]]) {
    const slices = pieSlices(group(...amounts));
    assert.equal(slices.length, amounts.length);
    assert.ok(slices.every(slice => !/NaN/.test(slice.path)));
    for (const side of ["start", "end"]) {
      const ys = slices.flatMap(slice => slice.label?.anchor === side ? [slice.label.y] : []).sort((a, b) => a - b);
      ys.forEach((y, i) => {
        assert.ok(y >= 15 && y <= PIE.height - 15);
        if (i) assert.ok(y - ys[i - 1] >= 29.9);
      });
    }
  }
});

test("long names are shortened to the space beside the pie", () => {
  for (const name of ["HOUSEHOLD MAINTENANCE", "GROCERIES & HOUSEHOLD", "Gas & Commute Money", "MMMMMMMMMMMMMMM", "家庭用品と食料品の買い物"]) {
    for (const amounts of [[45, 40, 15], [40, 30, 15, 15], Array(18).fill(1)]) {
      const pie = group(...amounts);
      pie.rows.forEach(row => { row.name = name; });
      for (const { label } of pieSlices(pie)) if (label) {
        const width = labelWidth(label.text);
        assert.ok(label.anchor === "start" ? label.x + width <= PIE.width : label.x - width >= 0, `${label.text} at ${label.x}`);
      }
    }
  }
  assert.equal(pieSlices({ total: 1, rows: [{ id: "a", name: "Food", amount: 1 }] })[0].label?.text, "Food");
});

test("slices under 2% have no label; the list still shows them", () => {
  const slices = pieSlices(group(99, 1));
  assert.ok(slices[0].label);
  assert.equal(slices[1].label, null);
});
