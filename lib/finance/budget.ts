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

/* ── Budgets by tag (Budget page and Today) ─────────────────────────────────
 * Spending = expense report rows for the month, the same basis as
 * spentByCategory: collections and reversed rows are skipped and card
 * installments count in their billing month. An entry with several tags counts
 * toward each of its budgeted tags; page totals count each entry once.
 * Budgets are monthly and apply to every month. All values are whole centavos. */

type TagRow = Pick<LedgerEntry, 'type' | 'tag_ids' | 'amount' | 'report_month' | 'reversed_at' | 'report_kind'>;
export type TagLimit = { tag_id: string; amount: string };
export type BudgetState = 'ok' | 'careful' | 'paid' | 'over';
export type BudgetLine = { tagId: string; name: string; limit: number; spent: number; state: BudgetState; percent: number };

const counts = (entry: TagRow, month: string) =>
  entry.type === 'expense' && entry.report_month === month && !entry.reversed_at && entry.report_kind !== 'collection';

/** Each budget's state: over the limit, exactly at it ("paid"), at 80% or more ("careful"), otherwise fine. */
export function budgetState(spent: number, limit: number): BudgetState {
  if (spent > limit) return 'over';
  if (spent === limit) return 'paid';
  return spent * 5 >= limit * 4 ? 'careful' : 'ok';
}

/** Spending per tag for a month; a several-tag entry counts toward each tag. */
export function spentByTag(entries: TagRow[], month: string) {
  const spent = new Map<string, number>();
  for (const entry of entries) {
    if (!counts(entry, month)) continue;
    const amount = minor(entry.amount);
    for (const id of new Set(entry.tag_ids ?? [])) spent.set(id, (spent.get(id) ?? 0) + amount);
  }
  return spent;
}

/**
 * The month against the tag budgets. Budgets for tags that no longer exist are skipped.
 * `spent` counts each entry once when it has at least one budgeted tag; `outside`
 * covers this month's spending with no budgeted tag (untagged and tagged-but-unbudgeted).
 */
export function budgetSummary(entries: TagRow[], month: string, budgets: TagLimit[], tags: { id: string; name: string }[]) {
  const names = new Map(tags.map(tag => [tag.id, tag.name]));
  const limits = new Map<string, number>();
  for (const budget of budgets) if (names.has(budget.tag_id)) limits.set(budget.tag_id, minor(String(budget.amount)));
  const byTag = spentByTag(entries, month);
  const lines: BudgetLine[] = [...limits].map(([tagId, limit]) => {
    const spent = byTag.get(tagId) ?? 0;
    return { tagId, name: names.get(tagId)!, limit, spent, state: budgetState(spent, limit), percent: limit ? spent / limit : 0 };
  }).sort((a, b) => b.limit - a.limit || a.name.localeCompare(b.name));
  let spent = 0;
  const outside = { total: 0, count: 0, untaggedTotal: 0, untaggedCount: 0 };
  for (const entry of entries) {
    if (!counts(entry, month)) continue;
    const amount = minor(entry.amount);
    const ids = (entry.tag_ids ?? []).filter(id => names.has(id));
    if (ids.some(id => limits.has(id))) { spent += amount; continue; }
    outside.total += amount; outside.count += 1;
    if (!ids.length) { outside.untaggedTotal += amount; outside.untaggedCount += 1; }
  }
  const planned = lines.reduce((sum, line) => sum + line.limit, 0);
  return { lines, planned, spent, left: planned - spent, outside };
}

/** Rounds centavos up to the next ₱100, at least ₱100. */
export function roundUpToHundred(cents: number) {
  return Math.max(10000, Math.ceil(cents / 10000) * 10000);
}

/**
 * What can be spent per day for the rest of the month: what's left of the budgets
 * divided by the days left (today included), rounded down to whole pesos.
 */
export function dailyAllowance({ planned, spent, today }: { planned: number; spent: number; today: string }) {
  const monthDays = new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)), 0)).getUTCDate();
  const daysLeft = Math.max(1, monthDays - Number(today.slice(8, 10)) + 1);
  const left = planned - spent;
  return { left, daysLeft, perDay: Math.floor(Math.max(0, left) / daysLeft / 100) * 100 };
}

export type HistoryRow = { report_month: string; tag_ids: string[] | null; amount: string };
export type BudgetIdea = {
  tagId: string; name: string; suggested: number; thisMonth: number;
  /** Median monthly spend over the three months (months with none count as 0). */
  typical: number;
  /** What the suggestion is based on: a typical month, or this month so far. */
  basis: 'typical' | 'thisMonth';
};
export type BudgetRaise = { tagId: string; name: string; limit: number; suggested: number; typical: number; overMonths: number };

/** Median of whole centavos; with an even count, the midpoint rounded up. */
export function median(values: number[]) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b), mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : Math.ceil((sorted[mid - 1] + sorted[mid]) / 2);
}

/**
 * Ideas from spending. `history` holds expense rows (no collections) of the three
 * full months before `month`, listed in `historyMonths`. A typical month is the
 * median of those months' spending (a month with none counts as 0), so one big
 * purchase doesn't set the budget.
 * - New budgets: up to `max` tags with no budget and spending this month or in a
 *   typical month. Suggested = the typical month rounded up to ₱100; when that is 0,
 *   this month so far rounded up to ₱100 (at least ₱100). Most spent this month first.
 * - Raises: budgets that went over in at least 2 of the 3 months, suggesting the
 *   typical month rounded up to ₱100 when it is above the current limit.
 */
export function budgetIdeas({ entries, month, history, historyMonths, budgets, tags, max = 3 }: {
  entries: TagRow[]; month: string; history: HistoryRow[]; historyMonths: string[];
  budgets: TagLimit[]; tags: { id: string; name: string }[]; max?: number;
}) {
  const names = new Map(tags.map(tag => [tag.id, tag.name]));
  const limits = new Map(budgets.filter(b => names.has(b.tag_id)).map(b => [b.tag_id, minor(String(b.amount))]));
  const thisMonth = spentByTag(entries, month);
  const perMonth = new Map<string, Map<string, number>>();
  const months = new Set(historyMonths);
  for (const row of history) {
    if (!months.has(row.report_month)) continue;
    const amount = minor(String(row.amount));
    for (const id of new Set(row.tag_ids ?? [])) {
      if (!names.has(id)) continue;
      const byMonth = perMonth.get(id) ?? new Map<string, number>();
      byMonth.set(row.report_month, (byMonth.get(row.report_month) ?? 0) + amount);
      perMonth.set(id, byMonth);
    }
  }
  const monthly = (id: string) => historyMonths.map(m => perMonth.get(id)?.get(m) ?? 0);
  const typicalOf = (id: string) => median(monthly(id));
  const ideas: BudgetIdea[] = [...new Set([...thisMonth.keys(), ...perMonth.keys()])]
    .filter(id => names.has(id) && !limits.has(id))
    .map(id => {
      const typical = typicalOf(id), now = thisMonth.get(id) ?? 0;
      const basis: BudgetIdea['basis'] = typical > 0 ? 'typical' : 'thisMonth';
      return { tagId: id, name: names.get(id)!, typical, thisMonth: now, basis, suggested: roundUpToHundred(typical > 0 ? typical : now) };
    })
    .filter(idea => idea.typical > 0 || idea.thisMonth > 0)
    .sort((a, b) => b.thisMonth - a.thisMonth || b.typical - a.typical || a.name.localeCompare(b.name))
    .slice(0, max);
  const raises: BudgetRaise[] = [...limits].flatMap(([id, limit]) => {
    const overMonths = monthly(id).filter(value => value > limit).length;
    const typical = typicalOf(id), suggested = roundUpToHundred(typical);
    return overMonths >= 2 && suggested > limit ? [{ tagId: id, name: names.get(id)!, limit, suggested, typical, overMonths }] : [];
  }).sort((a, b) => b.overMonths - a.overMonths || a.name.localeCompare(b.name));
  return { ideas, raises };
}

/** Typed peso amount ("₱8,000", "1250.5") as an exact decimal string, or null when it isn't a positive amount. */
export function pesoInput(text: string): string | null {
  const value = text.replace(/[₱,\s]/g, '').replace(/^php/i, '');
  if (!/^(0|[1-9]\d{0,9})(\.\d{1,2})?$/.test(value)) return null;
  return minor(value) > 0 ? value : null;
}
