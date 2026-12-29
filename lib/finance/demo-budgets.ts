import { handPicked, type BudgetChoice, type BudgetChoices, type BudgetEntry, type BudgetMonth, type SpendingBudget } from "./budget-status";
import { minor, type LedgerEntry } from "./core";
import { demoEntries, demoTags } from "./demo";

const id = (n: number) => `70000000-0000-4000-8000-00000000000${n}`;
const budget = (n: number, name: string, amount: number, tag_ids: string[], words: string[], kind: "budget" | "wallet" = "budget"): SpendingBudget => ({
  id: id(n), name, kind, period: kind === "wallet" ? "yearly" : "monthly", amount: amount * 100, from_month: "2026-01", starts: "2026-01",
  tag_ids, words, category_ids: [], more_rules: [], spent: 0, to_check: 0, count: 0,
});
const demoBudgets: SpendingBudget[] = [
  budget(1, "Groceries", 6000, [], ["groceries", "market"]),
  budget(2, "Eating out", 3000, [demoTags[0].id], []),
  budget(3, "Transportation", 750, [demoTags[1].id], []),
  budget(4, "Home and bills", 60000, [demoTags[2].id, demoTags[3].id], [], "wallet"),
  budget(5, "Fun and gifts", 24000, [demoTags[4].id], ["ticket"], "wallet"),
  budget(6, "Buffer", 50000, [], [], "wallet"),
];

/** Adds up a demo month again after its entries were matched or moved. */
function totalled(month: string, budgets: SpendingBudget[], entries: BudgetEntry[]): BudgetMonth {
  const sum = (budgetId: string | null) => entries.filter(e => e.budget_id === budgetId).reduce((t, e) =>
    ({ spent: t.spent + e.amount, to_check: t.to_check + (e.to_check ? e.amount : 0), count: t.count + 1 }), { spent: 0, to_check: 0, count: 0 });
  return { month, budgets: budgets.map(b => ({ ...b, ...sum(b.id) })), outside: sum(null), entries };
}

// Demo only: the app's matching lives in the database (budget_month_status).
const demoMatch = (budgets: SpendingBudget[], description: string, tagIds: string[]) => budgets.find(b => !handPicked(b) &&
  (!b.tag_ids.length || b.tag_ids.some(tag => tagIds.includes(tag))) && (!b.words.length || b.words.some(word => description.toLowerCase().includes(word))))?.id ?? null;

export function demoBudgetMonth(month: string, entries: LedgerEntry[]): BudgetMonth {
  const rows: BudgetEntry[] = entries.filter(e => e.type === "expense").map(e => ({
    id: e.id, transaction_id: e.id, transaction_month: month, date: e.date, description: e.description,
    amount: minor(e.attribution === "personal" ? e.amount : e.personal_amount),
    budget_id: demoMatch(demoBudgets, e.description, e.tag_ids ?? []), choice: "auto", to_check: e.review_status === "pending",
  }));
  return totalled(month, demoBudgets, rows.sort((a, b) => b.date.localeCompare(a.date)));
}

/** Moves one entry in the demo view; "auto" returns it to where `original` had it. */
export function moveDemoEntry(value: BudgetMonth, original: BudgetMonth, entryId: string, choice: BudgetChoice): BudgetMonth {
  const entries = (value.entries ?? []).map((e): BudgetEntry => e.id !== entryId ? e
    : choice === "none" ? { ...e, choice: "none", budget_id: null }
    : choice === "auto" ? { ...e, choice: "auto", budget_id: original.entries?.find(row => row.id === entryId)?.budget_id ?? null }
    : { ...e, choice: "manual", budget_id: choice });
  return totalled(value.month, value.budgets, entries);
}

/** The entry form's choices in the demo. */
export function demoBudgetChoices(entryId?: string): BudgetChoices {
  const entry = demoEntries("2026-01").find(e => e.id === entryId);
  return {
    budgets: demoBudgets.map(({ id: budgetId, name, kind }) => ({ id: budgetId, name, kind })), choice: "auto",
    counts_in: entry ? demoMatch(demoBudgets, entry.description, entry.tag_ids ?? []) : undefined,
  };
}
