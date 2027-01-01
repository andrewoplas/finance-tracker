import { widgetJson } from "./budget-status";
import { statsWidgetJson } from "./stats-link";

/** Examples on /docs, built from the code that answers the real requests. Amounts are made up. */
export const widgetExample = widgetJson({
  month: "2027-01", through: "2027-01-15",
  budgets: [
    { name: "Eating out", kind: "budget", period: "monthly", amount: 1_000_000, spent: 420_000, to_check: 25_000 },
    { name: "Travel", kind: "wallet", period: "yearly", amount: 6_000_000, spent: 1_250_000, to_check: 0 },
  ],
});

export const statsExample = statsWidgetJson({
  period: "2026-12",
  income: { total: "45000.00", groups: [{ name: "Salary", amount: "45000.00" }] },
  spent: { total: "12400.00", groups: [{ name: "Food", amount: "6200.00" }, { name: "Utilities", amount: "4200.00" }, { name: "No tag", amount: "2000.00" }] },
});

export const budgetChangeExample = {
  request_id: "<new-uuid>",
  operation: {
    action: "save_budget", id: "<budget-uuid>", name: "Eating out", amount: "12000", period: "monthly",
    from_month: "2027-03", tag_ids: ["<tag-uuid>"], words: [],
  },
};

export const walletExample = {
  request_id: "<new-uuid>",
  operation: {
    action: "save_budget", kind: "wallet", name: "Travel", amount: "60000", period: "yearly",
    from_month: "2027-01", tag_ids: ["<tag-uuid>"], words: [], category_ids: ["<category-uuid>"],
    more_rules: [{ tag_ids: [], words: ["airfare"] }],
  },
};
