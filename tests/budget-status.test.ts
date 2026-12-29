import { test } from "node:test";
import assert from "node:assert/strict";
import { budgetJson, budgetLines, budgetProgress, periodDays, progressState } from "../lib/finance/budget-status";
import { recordInput } from "../lib/finance/records";
import { linkRoute } from "../lib/api/link-route";

test("budget states: on track, close from 80%, over only above the amount", () => {
  assert.deepEqual([0, 7999, 8000, 10000, 10001].map(spent => progressState(spent, 10000)), ["on_track", "on_track", "close", "close", "over"]);
});

test("how far through the month or year", () => {
  assert.deepEqual(periodDays("monthly", "2027-01", "2027-01-15"), { total: 31, day: 15 });
  assert.deepEqual(periodDays("monthly", "2027-02", "2027-03-01"), { total: 28, day: 28 });
  assert.deepEqual(periodDays("monthly", "2027-04", "2027-03-01"), { total: 30, day: 0 });
  assert.deepEqual(periodDays("yearly", "2027-01", "2027-01-15"), { total: 365, day: 15 });
  assert.deepEqual(periodDays("yearly", "2027-02", "2027-06-15"), { total: 365, day: 59 });
  assert.deepEqual(periodDays("yearly", "2026-12", "2027-06-15"), { total: 365, day: 365 });
  assert.deepEqual(periodDays("yearly", "2027-01", "2026-12-30"), { total: 365, day: 0 });
  assert.deepEqual(periodDays("yearly", "2028-12", "2028-12-31"), { total: 366, day: 366 });
  assert.equal(budgetProgress({ period: "monthly", amount: 1000000, spent: 420000 }, "2027-01", "2027-01-15").percentUsed, 42);
});

test("the widget's JSON and text", () => {
  const eating = { name: "Eating out", period: "monthly" as const, amount: 1000000, spent: 420000, to_check: 0 };
  assert.deepEqual(budgetJson(eating, "2027-01", "2027-01-15"), {
    name: "Eating out", period: "monthly", amount: "10000.00", spent: "4200.00", left: "5800.00", to_check: "0.00",
    percent_used: 42, percent_elapsed: 48, state: "on_track", formatted: { amount: "₱10,000.00", spent: "₱4,200.00", left: "₱5,800.00" },
  });
  assert.equal(budgetLines([eating, { ...eating, name: "Gas", amount: 50000, spent: 60050 }]), "Eating out: ₱5,800.00 left\nGas: ₱100.50 over");
});

test("saving a budget needs a tag or a word, and never an owner id", () => {
  const good = { op: "spendingBudget.save", name: "Gas", amount: "500", period: "monthly", from_month: "2027-01", tag_ids: [], words: ["shell"] };
  assert.equal(recordInput.safeParse(good).success, true);
  for (const change of [{ words: [] }, { amount: "0" }, { period: "weekly" }, { from_month: "2027-1" }, { user_id: "x" }]) assert.equal(recordInput.safeParse({ ...good, ...change }).success, false, JSON.stringify(change));
});

test("link routes refuse bad addresses before reaching the database", async () => {
  process.env.NEXT_PUBLIC_SUPABASE_URL ??= "http://127.0.0.1:1"; process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??= "test";
  const get = linkRoute({ scope: "budgets", rpc: "budget_link_status", unavailable: "no", json: value => value, text: () => "" });
  const call = async (token: string, query = "") => (await get(new Request(`https://x.example/api/v1/budgets/${token}${query}`), { params: Promise.resolve({ token }) })).status;
  assert.equal(await call("nope"), 404);
  assert.equal(await call(`ft_link_${"0".repeat(64)}`, "?month=2027-01"), 400);
});
