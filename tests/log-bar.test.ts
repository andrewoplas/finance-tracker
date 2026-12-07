import test from "node:test";
import assert from "node:assert/strict";
import { withAccount, withCategory, quickLogMessages } from "../lib/finance/quick-log-messages";
import { activeAccounts } from "../lib/finance/accounts-client";
import { navPlaces } from "../components/layout/nav-items";

test("picked categories use the parser's quoted syntax without moving a trailing account", () => {
  assert.equal(withCategory("grab 287 rcbc", "Transportation"), 'category:"Transportation" grab 287 rcbc');
  assert.equal(withCategory("exp chosun 1100 Cash", "Food & Dining"), 'exp category:"Food & Dining" chosun 1100 Cash');
  assert.equal(withCategory('lunch 250 category:"Old" Cash', "Food"), 'category:"Food" lunch 250 Cash');
  assert.equal(withCategory("lunch 250 category:Old", "Food"), 'category:"Food" lunch 250');
  assert.equal(withAccount("lunch 250 ", "BPI Savings"), "lunch 250 BPI Savings");
  // Names the syntax can't express are refused, never silently altered.
  assert.equal(withCategory("lunch 250", 'Say "hi"'), null);
  assert.equal(withAccount("lunch 250", 'My "main" card'), null);
  assert.equal(withAccount("lunch 250", "Two  spaces"), null);
});

test("account pickers and defaults skip archived accounts", () => {
  assert.deepEqual(activeAccounts([
    { id: "a", name: "Old card", is_archived: true },
    { id: "b", name: "Cash", is_archived: false },
    { id: "c", name: "GCash", is_archived: null },
  ]), [{ id: "b", name: "Cash" }, { id: "c", name: "GCash" }]);
  assert.deepEqual(activeAccounts(undefined), []);
});

test("every parser error the log bar can see has a plain message", () => {
  for (const code of ["account_required", "account_ambiguous", "category_required", "category_ambiguous", "use_exact_amount_and_full_date", "unsupported_event", "description_required"])
    assert.ok(quickLogMessages[code] && !/ledger|reconcile|attribution/i.test(quickLogMessages[code]), code);
});

test("the four places route to today's existing pages and keep the month", () => {
  const places = navPlaces({ pathname: "/dashboard", view: "transactions", month: "2026-11" });
  assert.deepEqual(places.map(p => [p.name, p.href, p.active]), [
    ["Today", "/dashboard?month=2026-11&view=overview", false],
    ["Activity", "/dashboard?month=2026-11&view=transactions", true],
    ["Budget", "/dashboard?month=2026-11&view=analysis", false],
    ["Bills", "/dashboard/recurring?month=2026-11", false],
  ]);
  assert.equal(navPlaces({ pathname: "/dashboard/recurring", view: null, month: null }).find(p => p.active)?.name, "Bills");
  assert.equal(navPlaces({ pathname: "/dashboard", view: null, month: null }).find(p => p.active)?.name, "Today");
  assert.equal(navPlaces({ pathname: "/demo/plans", view: null, month: null, demo: true }).find(p => p.active)?.name, "Bills");
  assert.equal(navPlaces({ pathname: "/demo/bills", view: null, month: null, demo: true }).find(p => p.active)?.name, "Bills");
  assert.equal(navPlaces({ pathname: "/demo", view: null, month: null, demo: true }).find(p => p.name === "Bills")?.href, "/demo/bills");
  for (const pathname of ["/dashboard/plans", "/dashboard/cards"]) assert.equal(navPlaces({ pathname, view: null, month: null }).find(p => p.active)?.name, "Bills", pathname);
  assert.equal(navPlaces({ pathname: "/dashboard", view: "analysis", month: null }).find(p => p.active)?.name, "Budget");
});
