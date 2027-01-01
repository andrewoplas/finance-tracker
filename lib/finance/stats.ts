import { minor, type LedgerEntry } from "./core";

/* Stats: one month or one year of income and spending, split into groups that add up
 * to the total. Amounts are whole centavos. */

export type StatsTab = "spent" | "income";
/** `id` is a tag for spending and a category for income; null when the entry has neither. */
export type StatsRow = { id: string | null; name: string; amount: number };
export type StatsGroup = { total: number; rows: StatsRow[] };
export type StatsEntry = Pick<LedgerEntry, "type" | "amount" | "tag_ids" | "category_id" | "reversed_at" | "report_kind">;
type Named = { id: string; name: string };

/**
 * Spending by tag and income by category, biggest first. Totals use the same basis as
 * `monthlyReport`: no transfers, reversed entries or money paid back. Each entry counts
 * once, under its first tag that still exists, so the rows always add up to the total.
 */
export function statsBreakdown(entries: StatsEntry[], tags: Named[], categories: Named[]): Record<StatsTab, StatsGroup> {
  const tagNames = new Map(tags.map(tag => [tag.id, tag.name]));
  const categoryNames = new Map(categories.map(category => [category.id, category.name]));
  const spent = new Map<string | null, number>(), income = new Map<string | null, number>();
  for (const entry of entries) {
    if (entry.reversed_at || entry.report_kind === "collection" || entry.type === "transfer") continue;
    const groups = entry.type === "expense" ? spent : income;
    const id = entry.type === "expense"
      ? (entry.tag_ids ?? []).find(tag => tagNames.has(tag)) ?? null
      : entry.category_id && categoryNames.has(entry.category_id) ? entry.category_id : null;
    groups.set(id, (groups.get(id) ?? 0) + minor(entry.amount));
  }
  const group = (amounts: Map<string | null, number>, names: Map<string, string>, none: string): StatsGroup => {
    const rows = [...amounts]
      .map(([id, amount]) => ({ id, name: id ? names.get(id)! : none, amount }))
      .filter(row => row.amount > 0)
      .sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name));
    return { total: rows.reduce((sum, row) => sum + row.amount, 0), rows };
  };
  return { spent: group(spent, tagNames, "No tag"), income: group(income, categoryNames, "No category") };
}

/** `period` is YYYY-MM or YYYY. Spending is the default tab, so only income is in the URL. */
export function statsHref(base: string, period: string, tab: StatsTab = "spent") {
  return `${base}/stats?${period.length === 4 ? "year" : "month"}=${period}${tab === "income" ? "&tab=income" : ""}`;
}

/** The month to open when leaving the year view: this month for this year, otherwise December. */
export const monthOfYear = (year: string, today: string) => year === today.slice(0, 4) ? today.slice(0, 7) : `${year}-12`;

/** "22%" for the list, "<1%" rather than "0%" for a small amount. */
export function wholePercent(amount: number, total: number) {
  const percent = Math.round((amount / total) * 100);
  return percent < 1 ? "<1%" : `${percent}%`;
}
export const finePercent = (amount: number, total: number) => `${((amount / total) * 100).toFixed(1)}%`;

/* Slice colours by rank, in an order where neighbours stay apart for full-colour and
 * colour-blind readers on both card backgrounds (checked with the dataviz validator,
 * including last next to first). #131313 text on each is at least 4.5:1. */
export const SLICE_COLORS = ["#f0695c", "#2ba79a", "#c98a12", "#4a9bd9", "#e069a8", "#8aa832", "#9a7fe0"];
export const NO_GROUP_COLOR = "#9aa3a5";

/** One colour per row. Colours repeat after seven, but never on slices that touch. */
export function sliceColors(rows: Pick<StatsRow, "id">[]) {
  const last = rows.length - 1;
  return rows.map((row, index) => {
    if (row.id === null) return NO_GROUP_COLOR;
    // The last slice also touches the first one.
    const slot = index === last && index > 0 && index % SLICE_COLORS.length === 0 ? 3 : index % SLICE_COLORS.length;
    return SLICE_COLORS[slot];
  });
}

export const PIE = { width: 360, height: 300, cx: 180, cy: 150, r: 78 };
const LABEL_HEIGHT = 30, LABEL_MIN_SHARE = 0.02;

export type PieSlice = {
  path: string;
  /** Middle of the slice, for the tooltip. */
  x: number; y: number;
  /** Name and percent outside the pie, with a line to the slice. Null for thin slices. */
  label: { text: string; x: number; y: number; anchor: "start" | "end"; line: string } | null;
};

// Rounded so the server and the browser write the same path.
const round = (value: number) => Math.round(value * 100) / 100;

/** Generous width of one character in the labels' bold 12px system font. */
const charWidth = (char: string) =>
  /[ilj.,'’|! ]/.test(char) ? 4 : /[frt()-]/.test(char) ? 5.5 : /[mwMW@%&…]/.test(char) ? 11.5 : /[A-Z]/.test(char) ? 9
    : /[\u0000-\u024f]/.test(char) ? 7.5 : 15;
export const labelWidth = (text: string) => [...text].reduce((sum, char) => sum + charWidth(char), 0);

/** Shortens a name with "…" until it fits. */
function fitLabel(name: string, room: number) {
  if (labelWidth(name) <= room) return name;
  const chars = [...name];
  while (chars.length > 1 && labelWidth(`${chars.join("").trimEnd()}…`) > room) chars.pop();
  return `${chars.join("").trimEnd()}…`;
}

/** Moves labels (top to bottom) apart by as little as possible: a crowded group spreads
 * evenly around where it wants to be, instead of pushing everything one way. */
function spreadLabels(wanted: number[], top: number, bottom: number) {
  const groups: { sum: number; count: number }[] = [];
  wanted.forEach((y, index) => {
    groups.push({ sum: y - index * LABEL_HEIGHT, count: 1 });
    for (let last = groups.pop()!; ; ) {
      const previous = groups.at(-1);
      if (!previous || previous.sum / previous.count <= last.sum / last.count) { groups.push(last); break; }
      groups.pop();
      last = { sum: previous.sum + last.sum, count: previous.count + last.count };
    }
  });
  const highest = bottom - (wanted.length - 1) * LABEL_HEIGHT;
  return groups.flatMap(group => Array<number>(group.count).fill(Math.min(highest, Math.max(top, group.sum / group.count))))
    .map((start, index) => start + index * LABEL_HEIGHT);
}

/** Pie slices clockwise from the top, with labels spread out so they don't overlap. */
export function pieSlices({ total, rows }: StatsGroup): PieSlice[] {
  const { cx, cy, r, width, height } = PIE;
  const point = (angle: number, radius: number) => ({ x: round(cx + radius * Math.sin(angle)), y: round(cy - radius * Math.cos(angle)) });
  let before = 0;
  const slices = rows.map(row => {
    const start = (before / total) * 2 * Math.PI;
    before += row.amount;
    const end = (before / total) * 2 * Math.PI, mid = (start + end) / 2;
    const a = point(start, r), b = point(end, r), m = point(mid, r);
    // Two arcs through the middle, so one slice can be the whole circle.
    const path = rows.length === 1
      ? `M${a.x} ${a.y}A${r} ${r} 0 0 1 ${m.x} ${m.y}A${r} ${r} 0 0 1 ${b.x} ${b.y}Z`
      : `M${cx} ${cy}L${a.x} ${a.y}A${r} ${r} 0 0 1 ${m.x} ${m.y}A${r} ${r} 0 0 1 ${b.x} ${b.y}Z`;
    return { row, mid, path, share: row.amount / total, centre: point(mid, r * 0.62) };
  });
  const labels = new Map<StatsRow, PieSlice["label"]>();
  for (const right of [true, false]) {
    const top = LABEL_HEIGHT / 2, bottom = height - LABEL_HEIGHT / 2;
    const side = slices
      .filter(slice => slice.share >= LABEL_MIN_SHARE && (slice.mid <= Math.PI) === right)
      .sort((a, b) => b.share - a.share).slice(0, Math.floor(height / LABEL_HEIGHT))
      .map(slice => ({ slice, y: Math.min(bottom, Math.max(top, point(slice.mid, r + 26).y)) }))
      // Slices in the same spot keep their order around the circle, so lines don't cross.
      .sort((a, b) => a.y - b.y || (right ? 1 : -1) * (a.slice.mid - b.slice.mid));
    const spread = spreadLabels(side.map(item => item.y), top, bottom);
    for (const [index, { slice }] of side.entries()) {
      const y = spread[index];
      // Follow the circle: labels near the top and bottom sit closer to the middle.
      const nearest = Math.max(0, Math.abs(y - cy) - LABEL_HEIGHT / 2), reach = r + 14;
      const from = point(slice.mid, r + 1), bend = point(slice.mid, r + 14);
      // Never closer in than its own slice, so the line doesn't cross the text.
      const away = Math.max(34, Math.abs(bend.x - cx) + 10, Math.sqrt(Math.max(0, reach ** 2 - nearest ** 2)) + 12);
      const sign = right ? 1 : -1, x = round(cx + sign * away);
      labels.set(slice.row, {
        text: fitLabel(slice.row.name, width / 2 - away),
        x, y: round(y), anchor: right ? "start" : "end",
        line: `M${from.x} ${from.y}Q${bend.x} ${bend.y} ${round(x - sign * 5)} ${round(y)}`,
      });
    }
  }
  return slices.map(({ row, path, centre }) => ({ path, ...centre, label: labels.get(row) ?? null }));
}
