import { minor, type LedgerEntry } from "./core";
import { previousDay } from "./today";

/** Newest first: date, then time (entries without a time last within the day), then id. */
export const newestFirst = (a: LedgerEntry, b: LedgerEntry) =>
  b.date.localeCompare(a.date) || (b.time ?? "").localeCompare(a.time ?? "") || a.id.localeCompare(b.id);

/** "Today", "Yesterday", otherwise "Saturday, Dec 5". Dates are YYYY-MM-DD (Manila). */
export function activityDayLabel(date: string, today: string) {
  if (date === today) return "Today";
  if (date === previousDay(today)) return "Yesterday";
  return new Intl.DateTimeFormat("en-US", { weekday: "long", month: "short", day: "numeric", timeZone: "UTC" })
    .format(new Date(`${date}T00:00:00Z`));
}

export type ActivityDay = {
  date: string;
  label: string;
  entries: LedgerEntry[];
  /** Expense total in centavos. */
  spent: number;
  /** Income total in centavos. */
  income: number;
};

/** Groups entries by day, newest day first. Totals skip reversed rows; transfers count toward neither. */
export function groupByDay(entries: LedgerEntry[], today: string): ActivityDay[] {
  const days = new Map<string, ActivityDay>();
  for (const entry of [...entries].sort(newestFirst)) {
    let day = days.get(entry.date);
    if (!day) days.set(entry.date, day = { date: entry.date, label: activityDayLabel(entry.date, today), entries: [], spent: 0, income: 0 });
    day.entries.push(entry);
    if (entry.reversed_at) continue;
    if (entry.type === "expense") day.spent += minor(entry.amount);
    if (entry.type === "income") day.income += minor(entry.amount);
  }
  return [...days.values()];
}

/** What the day header shows on the right: spending, or "+income" when the day has only income. */
export function dayTotal(day: Pick<ActivityDay, "spent" | "income">): { cents: number; kind: "spent" | "income" } | null {
  if (day.spent > 0) return { cents: day.spent, kind: "spent" };
  if (day.income > 0) return { cents: day.income, kind: "income" };
  return null;
}

/** Month summary for the Activity header: spending out, income in, and how many entries. */
export function monthSummary(entries: LedgerEntry[]) {
  let out = 0, income = 0;
  for (const entry of entries) {
    if (entry.reversed_at) continue;
    if (entry.type === "expense") out += minor(entry.amount);
    if (entry.type === "income") income += minor(entry.amount);
  }
  return { out, income, count: entries.length };
}

export type TagChip = { id: string; name: string; spent: number };

/**
 * Tags used this month, ordered by spending (a purchase with several tags counts
 * toward each), then by how often they were used, then by name. Tags only used on
 * income or transfers come after the ones with spending.
 */
export function tagsBySpend(entries: LedgerEntry[], tags: { id: string; name: string }[]): TagChip[] {
  const names = new Map(tags.map(tag => [tag.id, tag.name]));
  const totals = new Map<string, { spent: number; uses: number }>();
  for (const entry of entries) {
    for (const id of new Set(entry.tag_ids ?? [])) {
      if (!names.has(id)) continue;
      const total = totals.get(id) ?? { spent: 0, uses: 0 };
      total.uses += 1;
      if (entry.type === "expense" && !entry.reversed_at) total.spent += minor(entry.amount);
      totals.set(id, total);
    }
  }
  return [...totals]
    .map(([id, total]) => ({ id, name: names.get(id)!, spent: total.spent, uses: total.uses }))
    .sort((a, b) => b.spent - a.spent || b.uses - a.uses || a.name.localeCompare(b.name))
    .map(({ id, name, spent }) => ({ id, name, spent }));
}

/** True when an entry has no tag the user still has. */
export const untagged = (entry: LedgerEntry, tagIds: Set<string>) => !(entry.tag_ids ?? []).some(id => tagIds.has(id));

/**
 * The log bar keeps the typed case. When the whole description was typed in
 * lowercase ("grab home"), the first letter is capitalised ("Grab home");
 * anything with a capital already ("iPhone case", "PLDT") is left alone.
 */
export function capitalizeTyped(description: string) {
  const text = description.trim();
  if (!text || text !== text.toLowerCase() || text === text.toUpperCase()) return description;
  const lead = description.length - description.trimStart().length;
  const first = description.charAt(lead);
  if (first.toUpperCase() === first) return description;
  return description.slice(0, lead) + first.toUpperCase() + description.slice(lead + 1);
}

/** What to show for an entry's name; a stored entry can have an empty one. */
export const entryName = (description: string | null | undefined) => (description ?? "").trim() || "No name";
