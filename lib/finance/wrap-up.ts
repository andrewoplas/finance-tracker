import { minor, monthlyReport, type LedgerEntry } from "./core";
import { quickLookSince } from "./quick-look";
import type { IconName } from "../../components/ui/icon";

/* Month wrap-up: the headline sentences, "Where it went" and the loose ends.
 * Amounts are whole centavos. */

export type MonthTotals = Pick<ReturnType<typeof monthlyReport>, "income" | "collected" | "spending" | "net" | "count">;

const peso = (cents: number) => new Intl.NumberFormat("en-PH", {
  style: "currency", currency: "PHP", minimumFractionDigits: cents % 100 === 0 ? 0 : 2, maximumFractionDigits: 2,
}).format(cents / 100);
/** Headline numbers read better in whole pesos; the table keeps the exact amounts. */
const wholePeso = (cents: number) => peso(Math.round(cents / 100) * 100);

export const monthName = (month: string) => new Intl.DateTimeFormat("en-US", { month: "long", timeZone: "UTC" }).format(new Date(`${month}-01T00:00:00Z`));
export const monthYearName = (month: string) => new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${month}-01T00:00:00Z`));

/** `month` and the five months before it, oldest first. */
export function sixMonths(month: string) {
  return Array.from({ length: 6 }, (_, i) => {
    const d = new Date(`${month}-01T00:00:00Z`);
    d.setUTCMonth(d.getUTCMonth() - (5 - i));
    return d.toISOString().slice(0, 7);
  });
}

export type WrapUpHeadline = {
  /** Headline in three parts so the amount can be highlighted: lead + amount + tail. */
  lead: string; amount: string | null; tail: string;
  sub: string;
  /** Spent less than the month before (past months only). */
  celebrate: boolean;
};

/**
 * "You kept ₱X in November." when what came in (earned plus paid back) covers the
 * spending, else "You spent ₱X more than you earned in November." The current month
 * reads in the present tense ("so far"). The sub-line gives the totals and, when the
 * month before has entries, how spending compares with it.
 */
export function wrapUpHeadline({ month, today, current, previous }: {
  month: string; today: string; current: MonthTotals; previous: MonthTotals | null;
}): WrapUpHeadline {
  const name = monthName(month);
  const thisMonth = month === today.slice(0, 7);
  const future = month > today.slice(0, 7);
  if (!current.count) return {
    lead: thisMonth || future ? `Nothing logged for ${name} yet.` : `Nothing logged for ${name}.`,
    amount: null, tail: "", sub: thisMonth ? "Type what you spend in the bar above and it shows up here." : "", celebrate: false,
  };
  const kept = current.net >= 0;
  const amount = wholePeso(Math.abs(current.net));
  const lead = kept ? (thisMonth ? "You’ve kept " : "You kept ") : (thisMonth ? "So far you’ve spent " : "You spent ");
  const tail = kept ? (thisMonth ? ` so far in ${name}.` : ` in ${name}.`) : ` more than you earned in ${name}.`;
  const earned = peso(current.income), spent = peso(current.spending);
  let sub = current.collected
    ? `You${thisMonth ? "’ve" : ""} earned ${earned}, got ${peso(current.collected)} paid back and spent ${spent}${thisMonth ? " so far" : ""}.`
    : `You${thisMonth ? "’ve" : ""} earned ${earned} and spent ${spent}${thisMonth ? " so far" : ""}.`;
  let celebrate = false;
  if (previous?.count) {
    const prevName = monthName(previousMonth(month));
    const difference = current.spending - previous.spending;
    const all = thisMonth ? "all of " : "";
    if (Math.abs(difference) < 100) sub += ` About the same as you spent in ${all}${prevName}.`;
    else sub += ` That’s ${wholePeso(Math.abs(difference))} ${difference < 0 ? "less" : "more"} than you spent in ${all}${prevName}.`;
    celebrate = !thisMonth && !future && difference <= -100;
  }
  return { lead, amount, tail, sub, celebrate };
}

export function previousMonth(month: string) {
  const d = new Date(`${month}-01T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() - 1);
  return d.toISOString().slice(0, 7);
}

export type WhereItWent = { id: string | null; name: string; amount: number; count: number };

/**
 * Top tags by spending for the month, on the same basis as the month's totals
 * (report month, no reversed rows or collections). An entry with several tags counts
 * toward each; entries without a known tag are grouped as "No tag".
 */
export function whereItWent(entries: Pick<LedgerEntry, "type" | "tag_ids" | "amount" | "report_month" | "reversed_at" | "report_kind">[],
  month: string, tags: { id: string; name: string }[], limit = 3): WhereItWent[] {
  const names = new Map(tags.map(tag => [tag.id, tag.name]));
  const totals = new Map<string | null, { amount: number; count: number }>();
  const add = (id: string | null, amount: number) => {
    const row = totals.get(id) ?? { amount: 0, count: 0 };
    row.amount += amount; row.count += 1;
    totals.set(id, row);
  };
  for (const entry of entries) {
    if (entry.type !== "expense" || entry.report_month !== month || entry.reversed_at || entry.report_kind === "collection") continue;
    const amount = minor(entry.amount);
    const ids = [...new Set((entry.tag_ids ?? []).filter(id => names.has(id)))];
    if (!ids.length) add(null, amount);
    for (const id of ids) add(id, amount);
  }
  return [...totals]
    .map(([id, row]) => ({ id, name: id ? names.get(id)! : "No tag", ...row }))
    .filter(row => row.amount > 0)
    .sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name))
    .slice(0, limit);
}

export type LooseEnd = { key: string; icon: IconName; title: string; detail: string; href: string };

/**
 * The open items from closing a month, in plain words. A count of null means the
 * check couldn't run; it is reported separately and never counted as done.
 */
export function looseEnds({ month, today, pendingInMonth, waitingTexts, unsetBalances, overdueBills }: {
  month: string; today: string;
  /** Entries marked "needs a look": dated in this month when the month is in Quick look's
   * range (see below), else with this report month (what Activity's filter shows). */
  pendingInMonth: number | null;
  /** Card texts and quick logs waiting in Quick look (not tied to a month). */
  waitingTexts: number | null;
  /** Active accounts whose balance isn't set. */
  unsetBalances: number | null;
  /** Active bills and paydays whose date has passed. */
  overdueBills: number | null;
}): { items: LooseEnd[]; unchecked: string[] } {
  const items: LooseEnd[] = [], unchecked: string[] = [];
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  // Quick look lists entries dated from the 1st of last month on (quickLookSince, since
  // 63554e0); older months' entries are fixed from Activity's "needs a look" filter.
  const inQuickLook = month >= quickLookSince(today).slice(0, 7);
  if (pendingInMonth === null) unchecked.push("entries that need a look");
  else if (pendingInMonth > 0) items.push({
    key: "pending", icon: "Eye",
    title: `${plural(pendingInMonth, "entry needs", "entries need")} a quick look`,
    detail: "check the tag, account or amount",
    href: inQuickLook ? "/dashboard/inbox" : `/dashboard?month=${month}&view=transactions&filter=pending`,
  });
  if (waitingTexts === null) unchecked.push("card texts and quick logs");
  else if (waitingTexts > 0) items.push({
    key: "texts", icon: "MessageSquare",
    title: `${plural(waitingTexts, "card text or quick log is", "card texts or quick logs are")} waiting`,
    detail: "save or skip each one", href: "/dashboard/inbox",
  });
  if (unsetBalances === null) unchecked.push("account balances");
  else if (unsetBalances > 0) items.push({
    key: "balances", icon: "Wallet",
    title: `${plural(unsetBalances, "account balance isn’t", "account balances aren’t")} set`,
    detail: "so your net worth is a guess", href: "/dashboard/accounts?setup=1",
  });
  if (overdueBills === null) unchecked.push("bills");
  else if (overdueBills > 0) items.push({
    key: "bills", icon: "Calendar",
    title: `${plural(overdueBills, "bill is", "bills are")} overdue`,
    detail: "they didn’t log themselves; log them from Bills", href: "/dashboard/recurring",
  });
  return { items, unchecked };
}
