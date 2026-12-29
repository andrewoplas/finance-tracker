import { z } from "zod";
import { amountSchema, decimal, monthOnly } from "./core";
import { formatSpendingTotal } from "./spending-link";
import { daysInMonth } from "./today";

/**
 * Budgets as the database works them out (public.budget_month_status): which
 * budget each entry counts in and what each one adds up to. The app, REST API,
 * MCP and widget links all read that result; this file only turns it into
 * progress, states and API shapes. Amounts are whole centavos.
 */
const cents = z.number().int();
const totals = { spent: cents, to_check: cents, count: z.number().int() };
const ruleRow = z.object({ tag_ids: z.array(z.string()), words: z.array(z.string()) });
const budgetRow = z.object({
  id: z.string(), name: z.string(),
  /** A wallet is a yearly budget for several kinds of spending. Not an account: no money is in it. */
  kind: z.enum(["budget", "wallet"]).default("budget"),
  period: z.enum(["monthly", "yearly"]), amount: cents,
  /** Month the current amount and rule began, and the budget's first month. */
  from_month: z.string(), starts: z.string(), tag_ids: z.array(z.string()), words: z.array(z.string()),
  /** Only entries in these categories (empty: any), and other ways in besides tag_ids and words. */
  category_ids: z.array(z.string()).default([]), more_rules: z.array(ruleRow).default([]), ...totals,
});
const budgetEntry = z.object({
  id: z.string(),
  /** The ledger row to amend: the purchase itself for a card installment. */
  transaction_id: z.string(), transaction_month: z.string(),
  date: z.string(), description: z.string(), amount: cents,
  budget_id: z.string().nullable(), choice: z.enum(["auto", "manual", "none"]), to_check: z.boolean(),
});
export const budgetMonthSchema = z.object({
  month: monthOnly, budgets: z.array(budgetRow), outside: z.object(totals),
  /** Only when asked for: this month's expenses, plus the year's earlier ones in a yearly budget. */
  entries: z.array(budgetEntry).nullable(),
});
export type BudgetMonth = z.infer<typeof budgetMonthSchema>;
export type SpendingBudget = z.infer<typeof budgetRow>;
export type BudgetEntry = z.infer<typeof budgetEntry>;
/** What an entry's `budget` field accepts: the rules, no budget, or a budget id. */
export type BudgetChoice = "auto" | "none" | (string & {});

/** What saving a budget takes, from the Budget page, the API and MCP. With an `id`
 * it changes that budget from `from_month` on; `move_start` moves the first month
 * of one that hasn't begun. */
export const budgetFields = {
  id: z.uuid().optional().describe("Leave out for a new budget; give it to change that budget"),
  kind: z.enum(["budget", "wallet"]).optional().describe("wallet: a yearly amount for several kinds of spending, only a number, not an account. Send it for every wallet, new or changed. Set once"),
  name: z.string().trim().min(1).max(60),
  amount: amountSchema, period: z.enum(["monthly", "yearly"]),
  from_month: monthOnly.describe("First month these values apply to, until the next change already saved. A change can't reach into a past month"),
  move_start: z.boolean().optional().describe("Only with an id, for a budget that hasn't begun: move its first month to from_month"),
  tag_ids: z.array(z.uuid()).max(50).describe("An entry must have one of these tags; empty means any. Give at least one tag or word"),
  words: z.array(z.string().trim().min(1).max(60)).max(50).describe("The entry's name must contain one of these; empty means any. Give at least one tag or word"),
  category_ids: z.array(z.uuid()).max(50).optional().describe("Only entries in these categories; empty means any. Left out of a change, it stays"),
  more_rules: z.array(z.object({
    tag_ids: z.array(z.uuid()).max(50), words: z.array(z.string().trim().min(1).max(60)).max(50),
  }).strict().refine(rule => rule.tag_ids.length + rule.words.length > 0, "Each extra rule needs a tag or a word")).max(10).optional()
    .describe("Other ways in: an entry that fits any one of these also counts. Left out of a change, they stay"),
};
/** A wallet may have no rule: it then only holds entries picked by hand. */
export const hasBudgetRule = (value: { kind?: string; tag_ids: string[]; words: string[] }) => value.kind === "wallet" || value.tag_ids.length + value.words.length > 0;
/** A wallet nothing enters by itself, like a buffer for big buys. */
export const handPicked = (value: Pick<SpendingBudget, "kind" | "tag_ids" | "words" | "more_rules">) =>
  value.kind === "wallet" && value.tag_ids.length + value.words.length + value.more_rules.length === 0;
export const BUDGET_RULE_NEEDED = "Choose a tag or type a word, so entries can be matched";

/** From ₱5,000, a buy the rules put in a wallet may belong in the buffer instead. */
const BIG_BUY = 500_000;
/** Trip wallets expect big buys, so they never ask. */
export function bigBuy(entry: BudgetEntry, wallet: SpendingBudget, tagNames: Map<string, string>) {
  return wallet.kind === "wallet" && entry.budget_id === wallet.id && entry.choice === "auto" && entry.amount >= BIG_BUY
    && !wallet.tag_ids.some(id => /\b(trips?|travel)\b/i.test(tagNames.get(id) ?? ""));
}

export type BudgetProgressState = "on_track" | "close" | "over";
export const stateLabel: Record<BudgetProgressState, string> = { on_track: "On track", close: "Close", over: "Over" };

/** Over above the amount, close from 80% of it (including exactly at it), otherwise on track. */
export function progressState(spent: number, amount: number): BudgetProgressState {
  if (spent > amount) return "over";
  return spent * 5 >= amount * 4 ? "close" : "on_track";
}

const dayOfYear = (date: string) =>
  Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${date.slice(0, 4)}-01-01T00:00:00Z`)) / 86_400_000) + 1;

/** Days gone and total days of the period, seen from `month`: today while it runs, the
 * end of `month` once it has passed, and zero before it starts. */
export function periodDays(period: "monthly" | "yearly", month: string, today: string) {
  const current = today.slice(0, 7);
  if (period === "monthly") {
    const total = daysInMonth(month);
    return { total, day: month === current ? Number(today.slice(8, 10)) : month < current ? total : 0 };
  }
  const total = dayOfYear(`${month.slice(0, 4)}-12-31`);
  if (month.slice(0, 4) > today.slice(0, 4)) return { total, day: 0 };
  return { total, day: dayOfYear(month < current ? `${month}-${daysInMonth(month)}` : today) };
}

export function budgetProgress(budget: Pick<SpendingBudget, "period" | "amount" | "spent">, month: string, today: string) {
  const { day, total } = periodDays(budget.period, month, today);
  return {
    left: budget.amount - budget.spent,
    state: progressState(budget.spent, budget.amount),
    percentUsed: Math.round((budget.spent / budget.amount) * 100),
    percentElapsed: Math.round((day / total) * 100),
    /** What would be left if spending were even through the period. */
    leftIfEven: budget.amount - Math.round(budget.amount * day / total),
  };
}

const peso = (value: number) => formatSpendingTotal(decimal(value));
type Totals = Pick<SpendingBudget, "name" | "period" | "amount" | "spent" | "to_check">;
/** One budget in the shape the API, MCP and widget links return. */
export function budgetJson(budget: Totals, month: string, today: string) {
  const progress = budgetProgress(budget, month, today);
  return {
    name: budget.name, period: budget.period,
    amount: decimal(budget.amount), spent: decimal(budget.spent), left: decimal(progress.left), to_check: decimal(budget.to_check),
    percent_used: progress.percentUsed, percent_elapsed: progress.percentElapsed, state: progress.state,
    formatted: { amount: peso(budget.amount), spent: peso(budget.spent), left: peso(progress.left) },
  };
}

/** A wallet in the same shape, plus what would be left with even spending through the year. */
export function walletJson(wallet: Totals, month: string, today: string) {
  const { formatted, ...rest } = budgetJson(wallet, month, today), even = budgetProgress(wallet, month, today).leftIfEven;
  return { ...rest, left_if_even: decimal(even), formatted: { ...formatted, left_if_even: peso(even) } };
}

/** `budget` on the read API: a budget or wallet id, or "none" for spending outside every budget. */
export const budgetFilter = z.union([z.uuid(), z.literal("none")]);

/** The read API's reply for a month. With `filter`, also lists that budget's entries; null when there is no such budget. */
export function budgetsReply(value: unknown, today: string, filter?: string) {
  const status = budgetMonthSchema.parse(value);
  if (filter && filter !== "none" && !status.budgets.some(b => b.id === filter)) return null;
  const { outside } = status;
  // The rule in force, so a change can send back what should stay.
  const rule = (b: SpendingBudget) => ({ from_month: b.from_month, starts: b.starts, tag_ids: b.tag_ids, words: b.words, category_ids: b.category_ids, more_rules: b.more_rules });
  return {
    month: status.month, today, currency: "PHP",
    budgets: status.budgets.filter(b => b.kind === "budget").map(b => ({ id: b.id, ...budgetJson(b, status.month, today), count: b.count, ...rule(b) })),
    // Not "wallets": the context read already uses that name for the old balance wallets.
    yearly_wallets: status.budgets.filter(b => b.kind === "wallet").map(b => ({ id: b.id, kind: b.kind, ...walletJson(b, status.month, today), count: b.count, ...rule(b) })),
    not_in_a_budget: { spent: decimal(outside.spent), to_check: decimal(outside.to_check), count: outside.count },
    ...(filter ? {
      entries: (status.entries ?? []).filter(e => e.budget_id === (filter === "none" ? null : filter)).map(e => ({
        id: e.id, transaction_id: e.transaction_id, date: e.date, description: e.description, amount: decimal(e.amount),
        chosen_by: e.choice === "auto" ? "rules" : "you", to_check: e.to_check,
      })),
    } : {}),
  };
}

/** One line per budget, for widgets that only show text. */
export function budgetLines(budgets: Totals[]) {
  return budgets.map(b => b.spent > b.amount
    ? `${b.name}: ${peso(b.spent - b.amount)} over`
    : `${b.name}: ${peso(b.amount - b.spent)} left`).join("\n");
}

/**
 * Where one entry counts now, and where it could: for the picker on the entry form.
 * `stored` is the choice kept on the entry itself, which its month's list may not
 * show (a card purchase billed by month appears in the months of its bills).
 */
export function budgetChoices(value: unknown, stored: { id: string; budget_mode: string; budget_id: string | null } | null) {
  const { budgets, entries } = budgetMonthSchema.parse(value);
  return {
    budgets: budgets.map(({ id, name, kind }) => ({ id, name, kind })),
    choice: (stored?.budget_mode === "manual" ? stored.budget_id! : stored?.budget_mode === "none" ? "none" : "auto") as BudgetChoice,
    /** Null when it counts nowhere, left out when this month can't tell. */
    counts_in: stored ? entries?.find(e => e.transaction_id === stored.id)?.budget_id : undefined,
  };
}
export type BudgetChoices = ReturnType<typeof budgetChoices>;

type LinkTotals = Totals & Pick<SpendingBudget, "kind">;
/** What a budgets widget link returns: names and totals, wallets apart from budgets. */
export function widgetJson({ month, through, budgets }: { month: string; through: string; budgets: LinkTotals[] }) {
  return {
    month, through, currency: "PHP",
    budgets: budgets.filter(b => b.kind !== "wallet").map(b => budgetJson(b, month, through)),
    yearly_wallets: budgets.filter(b => b.kind === "wallet").map(b => walletJson(b, month, through)),
  };
}
