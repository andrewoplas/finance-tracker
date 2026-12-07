import { minor, type LedgerEntry } from "./core";

/** Number of days in a YYYY-MM month. */
export function daysInMonth(month: string) {
  return new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();
}

/** Sums report-row amounts (decimal strings) into exact centavos. */
export function totalCentavos(amounts: string[]) {
  return amounts.reduce((sum, amount) => sum + minor(amount), 0);
}

/**
 * How this month's spending compares with the usual pace.
 * usual = average spending of the previous months that have any spending
 * × (day / days in month), rounded to the nearest centavo.
 * `history` holds each previous month's total in centavos (months with zero are ignored,
 * so a new user with one month of history is compared with that one month).
 * Returns null when there is no history to compare with.
 */
export function usualPace({ spent, history, day, monthDays }: { spent: number; history: number[]; day: number; monthDays: number }) {
  const months = history.filter(total => total > 0);
  if (!months.length || monthDays < 1 || day < 1) return null;
  const through = Math.min(day, monthDays);
  const sum = months.reduce((total, value) => total + value, 0);
  const usualToDate = Math.round((sum * through) / (months.length * monthDays));
  return { usualToDate, difference: spent - usualToDate, day: through, months: months.length };
}

export type TagSpend = { id: string | null; name: string; amount: number };

/**
 * Top tags by expense amount for a report month. A purchase with several tags counts
 * toward each of them (matching the Activity tag filter); untagged purchases form "No tag".
 * Collections and reversed rows are skipped, like the rest of the month's totals.
 */
export function spendingByTag(entries: LedgerEntry[], month: string, tags: { id: string; name: string }[], limit = 3): TagSpend[] {
  const names = new Map(tags.map(tag => [tag.id, tag.name]));
  const totals = new Map<string | null, number>();
  for (const entry of entries) {
    if (entry.type !== "expense" || entry.report_month !== month || entry.reversed_at || entry.report_kind === "collection") continue;
    const amount = minor(entry.amount);
    const ids = [...new Set((entry.tag_ids ?? []).filter(id => names.has(id)))];
    if (!ids.length) totals.set(null, (totals.get(null) ?? 0) + amount);
    for (const id of ids) totals.set(id, (totals.get(id) ?? 0) + amount);
  }
  return [...totals]
    .map(([id, amount]) => ({ id, name: id ? names.get(id)! : "No tag", amount }))
    .filter(row => row.amount > 0)
    .sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name))
    .slice(0, limit);
}

/** Whole days from `today` to `date` (both YYYY-MM-DD). */
export function daysBetween(today: string, date: string) {
  return Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
}

/** "Today", "Tomorrow", "Thursday · in 3 days" or "Dec 15 · in 8 days". */
export function dueLabel(today: string, date: string) {
  const days = daysBetween(today, date);
  if (days <= 0) return "Today";
  if (days === 1) return "Tomorrow";
  const day = new Date(`${date}T00:00:00Z`);
  const name = days < 7
    ? new Intl.DateTimeFormat("en-US", { weekday: "long", timeZone: "UTC" }).format(day)
    : new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" }).format(day);
  return `${name} · in ${days} days`;
}

/** Previous day as YYYY-MM-DD. */
export function previousDay(date: string) {
  return new Date(Date.parse(`${date}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
}

/** "morning" | "afternoon" | "evening" for an instant, in Manila time. */
export function manilaGreeting(now: Date) {
  const hour = Number(new Intl.DateTimeFormat("en-US", { hour: "numeric", hourCycle: "h23", timeZone: "Asia/Manila" }).format(now));
  return hour < 12 ? "morning" : hour < 18 ? "afternoon" : "evening";
}
