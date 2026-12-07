import { minor, type Entry, type LedgerEntry } from "./core";

/** Quick look shows at most this many items per visit, oldest first. */
export const QUICK_LOOK_CAP = 50;

type Base = { id: string; /** ISO instant used for oldest-first ordering. */ at: string };
/** A ledger entry marked "needs a look" (review_status pending). */
export type QuickLookTransaction = Base & {
  kind: "transaction";
  entry: LedgerEntry;
  /** Up to three tag ids to offer when the entry has no tags. */
  suggestions: string[];
  /** True when the first suggestion comes from other entries with the same name. */
  matchedBefore: boolean;
  /** Category to use when an expense has none yet. */
  categoryGuess: string | null;
};
/** A purchase text from the card SMS inbox, not yet in the ledger. */
export type QuickLookSms = Base & {
  kind: "sms";
  revision: number;
  account_id: string;
  last4: string;
  merchant: string;
  amount: string;
  /** Purchase date read from the text; null when it could not be worked out safely. */
  date: string | null;
  possibleDuplicate: boolean;
  categoryGuess: string | null;
  /** Up to three tag ids, from past entries with this merchant name, then the most-used tags. */
  suggestions: string[];
  matchedBefore: boolean;
};
/** A quick-log entry held back because it looked like one already logged. */
export type QuickLookDuplicate = Base & {
  kind: "duplicate";
  revision: number;
  entry: Entry;
  match: { description: string; amount: string; date: string; time: string | null } | null;
};
export type QuickLookItem = QuickLookTransaction | QuickLookSms | QuickLookDuplicate;

/** Manila wall-clock date and time of a ledger entry as an ISO instant. */
export function entryInstant(entry: Pick<Entry, "date" | "time">) {
  const time = entry.time ? entry.time.slice(0, 8).padEnd(8, ":00") : "00:00:00";
  const value = Date.parse(`${entry.date}T${time}+08:00`);
  return Number.isNaN(value) ? `${entry.date}T00:00:00.000Z` : new Date(value).toISOString();
}

const kindOrder = { transaction: 0, sms: 1, duplicate: 2 } as const;
/** One queue from every source: oldest first, capped. Ties keep a stable order. */
export function mergeQueue(items: QuickLookItem[], cap = QUICK_LOOK_CAP): QuickLookItem[] {
  const time = (item: QuickLookItem) => { const value = Date.parse(item.at); return Number.isNaN(value) ? Infinity : value; };
  return [...items]
    .sort((a, b) => time(a) - time(b) || kindOrder[a.kind] - kindOrder[b.kind] || a.id.localeCompare(b.id))
    .slice(0, cap);
}

const normal = (text: string) => text.trim().toLowerCase();

/** Tag ids ordered by how many rows use them; ties go to the one seen first (rows come newest first). */
function rankTags(rows: (readonly string[] | null | undefined)[], valid: Set<string>) {
  const counts = new Map<string, { uses: number; first: number }>();
  rows.forEach((ids, index) => {
    for (const id of new Set(ids ?? [])) {
      if (!valid.has(id)) continue;
      const count = counts.get(id);
      if (count) count.uses += 1; else counts.set(id, { uses: 1, first: index });
    }
  });
  return [...counts].sort(([, a], [, b]) => b.uses - a.uses || a.first - b.first).map(([id]) => id);
}

/**
 * Tag suggestions for an untagged entry: first the tags most used on the user's other
 * entries with the same description (case-insensitive), then the user's most-used tags.
 */
export function tagSuggestions({ description, sameDescription, recentTagIds, validTagIds, limit = 3 }: {
  description: string;
  sameDescription: { description: string | null; tag_ids: readonly string[] | null }[];
  recentTagIds: (readonly string[] | null)[];
  validTagIds: Set<string>;
  limit?: number;
}): string[] {
  const target = normal(description);
  const matching = sameDescription.filter(row => normal(row.description ?? "") === target).map(row => row.tag_ids);
  return [...new Set([...rankTags(matching, validTagIds), ...rankTags(recentTagIds, validTagIds)])].slice(0, limit);
}

/** True when `tagSuggestions` would lead with a tag from entries with the same description. */
export function hasSameDescriptionTag(description: string, rows: { description: string | null; tag_ids: readonly string[] | null }[], validTagIds: Set<string>) {
  const target = normal(description);
  return rows.some(row => normal(row.description ?? "") === target && (row.tag_ids ?? []).some(id => validTagIds.has(id)));
}

/** The category used most on each account's past expenses (ties go to the most recent). */
export function categoryByAccount(rows: { account_id: string; category_id: string | null }[], validCategoryIds: Set<string>) {
  const byAccount = new Map<string, (string[])[]>();
  for (const row of rows) {
    if (!row.category_id || !validCategoryIds.has(row.category_id)) continue;
    const list = byAccount.get(row.account_id) ?? [];
    list.push([row.category_id]);
    byAccount.set(row.account_id, list);
  }
  return new Map([...byAccount].map(([account, list]) => [account, rankTags(list, validCategoryIds)[0]]));
}

/**
 * Patterns for PostgREST's `ilike(any)` that match each description exactly, ignoring case:
 * LIKE wildcards are escaped and every value is quoted for the array literal.
 * (PostgREST also reads `*` as a wildcard, so callers must still compare the rows they get back.)
 */
export function exactIlikePatterns(descriptions: string[]) {
  const unique = [...new Set(descriptions.map(normal).filter(Boolean))];
  return unique.map(text => `"${text.replace(/[\\%_]/g, char => `\\${char}`).replace(/[\\"]/g, char => `\\${char}`)}"`);
}

/** The already-logged expense a held-back quick-log entry most likely repeats. */
export function findDuplicateMatch<T extends { account_id: string; amount: string | number; date: string; description: string | null }>(entry: Entry, candidates: T[]): T | null {
  const amount = minor(entry.amount);
  return candidates.find(row => row.account_id === entry.account_id && row.date === entry.date
    && minor(String(row.amount)) === amount && normal(row.description ?? "") === normal(entry.description)) ?? null;
}

/** About ten seconds a card: "about a minute left", "under a minute left", "about 3 minutes left". */
export function timeLeftLabel(remaining: number) {
  if (remaining <= 0) return "";
  const seconds = remaining * 10;
  if (seconds < 45) return "under a minute left";
  const minutes = Math.round(seconds / 60);
  return minutes <= 1 ? "about a minute left" : `about ${minutes} minutes left`;
}

/** A card must be on screen this long before Enter or 1–3 act on it. */
export const CARD_ARM_MS = 400;

/**
 * Whether a Quick look shortcut may act. Held keys (auto-repeat) never act, so holding
 * Enter can't accept cards nobody has seen. Enter and 1–3 also wait until a key has been
 * released since the card appeared and the card has been shown for CARD_ARM_MS.
 */
export function cardKeyAllowed({ key, repeat, keyUpSinceShown, msSinceShown }: {
  key: string; repeat: boolean; keyUpSinceShown: boolean; msSinceShown: number;
}) {
  if (repeat) return false;
  if (key === "s" || key === "S") return true;
  return keyUpSinceShown && msSinceShown >= CARD_ARM_MS;
}

/**
 * Quick look only asks about entries dated from the first day of the previous month
 * (Manila date `today`, YYYY-MM-DD), so this month and last month. Older entries still
 * marked pending (e.g. imported history) already count in totals and aren't queued.
 */
export function quickLookSince(today: string) {
  const year = Number(today.slice(0, 4)), month = Number(today.slice(5, 7));
  return month === 1 ? `${year - 1}-12-01` : `${year}-${String(month - 1).padStart(2, "0")}-01`;
}
