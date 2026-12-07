import { minor } from "./core";
import { daysBetween } from "./today";

export type Frequency = "daily" | "weekly" | "semimonthly" | "monthly" | "yearly";
export type BillItem = {
  id: string;
  description: string | null;
  amount: string;
  type: "income" | "expense" | "transfer";
  frequency: Frequency;
  next_date: string;
  next_time?: string | null;
  is_active: boolean;
  account?: string | null;
  category?: string | null;
  anchor_day?: number | null;
};

/** One payment expressed per month: weekly ×52/12, semimonthly ×2, daily ×365/12, yearly ÷12. Whole centavos. */
export function monthlyEquivalent(cents: number, frequency: Frequency) {
  switch (frequency) {
    case "daily": return Math.round((cents * 365) / 12);
    case "weekly": return Math.round((cents * 52) / 12);
    case "semimonthly": return cents * 2;
    case "yearly": return Math.round(cents / 12);
    default: return cents;
  }
}

/** Paydays and bills per month, from active schedules only (transfers are neither). */
export function monthlyTotals(items: Pick<BillItem, "amount" | "type" | "frequency" | "is_active">[]) {
  const totals = { income: 0, bills: 0, incomeCount: 0, billCount: 0 };
  for (const item of items) {
    if (!item.is_active || item.type === "transfer") continue;
    const value = monthlyEquivalent(minor(String(item.amount)), item.frequency);
    if (item.type === "income") { totals.income += value; totals.incomeCount += 1; }
    else { totals.bills += value; totals.billCount += 1; }
  }
  return totals;
}

/** Plain frequency words for a row ("monthly", "1st and 15th"). */
export function frequencyLabel(frequency: Frequency) {
  return frequency === "semimonthly" ? "1st and 15th" : frequency;
}

/** The date after `date` for a schedule; mirrors public.advance_recurring_date. */
export function nextOccurrence(date: string, frequency: Frequency, anchor?: number | null) {
  const d = new Date(`${date}T00:00:00Z`);
  const iso = (value: Date) => value.toISOString().slice(0, 10);
  if (frequency === "daily") return iso(new Date(d.valueOf() + 86_400_000));
  if (frequency === "weekly") return iso(new Date(d.valueOf() + 7 * 86_400_000));
  const year = d.getUTCFullYear(), month = d.getUTCMonth(), day = d.getUTCDate();
  if (frequency === "semimonthly") return day < 15 ? iso(new Date(Date.UTC(year, month, 15))) : iso(new Date(Date.UTC(year, month + 1, 1)));
  const target = new Date(Date.UTC(year, month + (frequency === "yearly" ? 12 : 1), 1));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  return iso(new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth(), Math.min(anchor ?? day, lastDay))));
}

/**
 * Bills still to come in today's month: every occurrence of each active expense
 * schedule dated this month from its next date on (an overdue one this month is
 * included, since it hasn't logged yet). Whole centavos.
 */
export function billsLeftThisMonth(items: BillItem[], today: string) {
  const month = today.slice(0, 7);
  let total = 0;
  for (const item of items) {
    if (!item.is_active || item.type !== "expense") continue;
    const cents = minor(String(item.amount));
    let date = item.next_date;
    for (let guard = 0; date.slice(0, 7) <= month && guard < 800; guard++) {
      if (date.slice(0, 7) === month) total += cents;
      date = nextOccurrence(date, item.frequency, item.anchor_day);
    }
  }
  return total;
}

export type BillGroup = { key: string; title: string; items: BillItem[]; out: number; in: number };

/**
 * Active schedules on a timeline by next date: Overdue, This week (today + 6 days),
 * Later in <month>, Next month (the first `nextMonthLimit`), then Later for the rest.
 * Empty groups are left out.
 */
export function billTimeline(items: BillItem[], today: string, nextMonthLimit = 5): BillGroup[] {
  const active = items.filter(item => item.is_active).sort((a, b) => a.next_date.localeCompare(b.next_date) || (a.next_time ?? "").localeCompare(b.next_time ?? "") || a.id.localeCompare(b.id));
  const month = today.slice(0, 7);
  const next = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 1)).toISOString().slice(0, 7);
  const monthName = (value: string) => new Intl.DateTimeFormat("en-US", { month: "long", timeZone: "UTC" }).format(new Date(`${value}-01T00:00:00Z`));
  const groups: BillGroup[] = [
    { key: "overdue", title: "Overdue", items: [], out: 0, in: 0 },
    { key: "week", title: "This week", items: [], out: 0, in: 0 },
    { key: "month", title: `Later in ${monthName(month)}`, items: [], out: 0, in: 0 },
    { key: "next", title: "Next month", items: [], out: 0, in: 0 },
    { key: "later", title: "Later", items: [], out: 0, in: 0 },
  ];
  const [overdue, week, rest, nextMonth, later] = groups;
  for (const item of active) {
    const days = daysBetween(today, item.next_date);
    const group = days < 0 ? overdue : days <= 6 ? week : item.next_date.slice(0, 7) === month ? rest
      : item.next_date.slice(0, 7) === next && nextMonth.items.length < nextMonthLimit ? nextMonth : later;
    group.items.push(item);
    if (item.type === "income") group.in += minor(String(item.amount));
    else if (item.type === "expense") group.out += minor(String(item.amount));
  }
  return groups.filter(group => group.items.length);
}

/** "today", "tomorrow", "in 3 days", "2 days late". */
export function whenLabel(today: string, date: string) {
  const days = daysBetween(today, date);
  if (days === 0) return "today";
  if (days === 1) return "tomorrow";
  if (days < 0) return `${-days} ${days === -1 ? "day" : "days"} late`;
  return `in ${days} days`;
}

export type InstallmentRow = { plan_id: string | null; due_date: string | null; amount: number | string | null; remaining: number | string | null };
export type InstallmentPlanSummary = { id: string; name: string; total: number; left: number; endsOn: string; nextDue: string | null };

/** Rounds a numeric column (number or decimal string) to whole centavos. */
const cents = (value: number | string | null) => Math.round(Number(value ?? 0) * 100);

/**
 * Active card installment plans (something left to pay), with what's left, the plan
 * total, the last due date and the next unpaid due date. Biggest balance first.
 */
export function installmentPlans(rows: InstallmentRow[], names: Map<string, string>): InstallmentPlanSummary[] {
  const plans = new Map<string, InstallmentPlanSummary>();
  for (const row of rows) {
    if (!row.plan_id || !row.due_date) continue;
    const plan = plans.get(row.plan_id) ?? { id: row.plan_id, name: names.get(row.plan_id) || "Card purchase", total: 0, left: 0, endsOn: row.due_date, nextDue: null };
    plan.total += cents(row.amount);
    const left = Math.max(0, cents(row.remaining));
    plan.left += left;
    if (row.due_date > plan.endsOn) plan.endsOn = row.due_date;
    if (left > 0 && (!plan.nextDue || row.due_date < plan.nextDue)) plan.nextDue = row.due_date;
    plans.set(row.plan_id, plan);
  }
  return [...plans.values()].filter(plan => plan.left > 0).sort((a, b) => b.left - a.left || a.name.localeCompare(b.name));
}
