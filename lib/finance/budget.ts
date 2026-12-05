import { minor, type LedgerEntry } from './core';

/**
 * The one budget calculation used by Overview (spending plan) and Budgets.
 * Spent = expense report rows for the report month (so card installments count
 * in their billing month), excluding reversed rows and reimbursement
 * collections. All values are whole centavos.
 */
export function spentByCategory(entries: Pick<LedgerEntry, 'type' | 'category_id' | 'amount' | 'report_month' | 'reversed_at' | 'report_kind'>[], month: string) {
  const spent = new Map<string, number>();
  for (const entry of entries) {
    if (entry.type !== 'expense' || entry.report_month !== month || entry.reversed_at || entry.report_kind === 'collection' || !entry.category_id) continue;
    spent.set(entry.category_id, (spent.get(entry.category_id) ?? 0) + minor(entry.amount));
  }
  return spent;
}

type BudgetRow = { category_id: string; amount: number | string; period: string; start_date: string | null };

/** Monthly limit per category for `month`: monthly budgets that have started by then. */
export function monthlyLimits(budgets: BudgetRow[], month: string) {
  const limits = new Map<string, number>();
  for (const budget of budgets) {
    if (budget.period !== 'monthly' || (budget.start_date && budget.start_date > `${month}-01`)) continue;
    limits.set(budget.category_id, (limits.get(budget.category_id) ?? 0) + minor(String(budget.amount)));
  }
  return limits;
}
