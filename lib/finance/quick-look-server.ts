import type { createClient } from "@/lib/supabase/server";
import { entrySchema, ledgerRow, manilaToday, type Entry, type LedgerEntry } from "./core";
import {
  QUICK_LOOK_CAP, categoryByAccount, quickLookSince, entryInstant, exactIlikePatterns, findDuplicateMatch, hasSameDescriptionTag, mergeQueue, tagSuggestions,
  type QuickLookDuplicate, type QuickLookItem, type QuickLookSms, type QuickLookTransaction,
} from "./quick-look";
import { logServerError } from "@/lib/server/log-error";

type Db = Awaited<ReturnType<typeof createClient>>;
type Named = { id: string; name: string };
export type QuickLookData = {
  items: QuickLookItem[];
  /** Everything waiting, including what's past the cap (same count as Today's card). */
  total: number;
  /** Older entries still marked pending (e.g. imported history); counted, never queued. */
  older: number;
  accounts: Named[];
  tags: Named[];
  tagsAvailable: boolean;
  categories: { id: string; name: string; type: string }[];
};

const LEDGER_COLUMNS = "id,revision,account_id,tag_ids,category_id,wallet_id,type,amount,description,date,time,bill_date,paid_date,report_month,to_account_id,attribution,personal_amount,review_status";
/** Rows read to rank suggestions; enough history to be useful, small enough to stay quick. */
const SAME_NAME_ROWS = 1000, RECENT_TAG_ROWS = 500, ACCOUNT_CATEGORY_ROWS = 1000, MATCH_ROWS = 200;

/**
 * Loads the Quick look queue: entries marked "needs a look" (every month), card texts and
 * held-back quick logs, oldest first, capped. An inbox that fails to load is left out; the
 * page only fails when the user's own entries can't load. Suggestions use one query each
 * for the whole queue, never one per card.
 */
export async function loadQuickLook(db: Db, userId: string): Promise<QuickLookData> {
  const since = quickLookSince(manilaToday());
  const [pending, sms, quick, accounts, tags, categories, older] = await Promise.all([
    db.from("transactions").select(LEDGER_COLUMNS, { count: "exact" }).eq("user_id", userId).eq("review_status", "pending").gte("date", since)
      .order("date").order("time", { nullsFirst: true }).order("id").limit(QUICK_LOOK_CAP),
    db.from("card_sms_inbox").select("id,account_id,last4,merchant,amount,received_at,transaction_date,possible_duplicate,revision", { count: "exact" })
      .eq("user_id", userId).eq("state", "needs_review").order("created_at").limit(QUICK_LOOK_CAP),
    db.from("quick_log_inbox").select("id,entry,revision,created_at", { count: "exact" })
      .eq("user_id", userId).eq("state", "needs_review").order("created_at").limit(QUICK_LOOK_CAP),
    db.from("accounts").select("id,name").eq("user_id", userId).limit(1001),
    db.from("tags").select("id,name").eq("user_id", userId).order("name").limit(501),
    db.from("categories").select("id,name,type").eq("user_id", userId).order("name"),
    db.from("transactions").select("id", { count: "exact", head: true }).eq("user_id", userId).eq("review_status", "pending").lt("date", since),
  ]);
  if (pending.error || accounts.error || categories.error) throw new Error("Your entries couldn’t load. Please try again in a moment.");
  if (sms.error) logServerError("quick-look.sms", sms.error);
  if (quick.error) logServerError("quick-look.quick-log", quick.error);
  const tagsAvailable = !tags.error && (tags.data?.length ?? 0) <= 500;
  const tagList = tagsAvailable ? tags.data ?? [] : [];
  const validTags = new Set(tagList.map(tag => tag.id));
  const expenseCategories = new Set((categories.data ?? []).filter(c => c.type === "expense").map(c => c.id));

  const entries: LedgerEntry[] = (pending.data ?? []).flatMap(row => {
    const { id, revision, ...values } = ledgerRow(row);
    // A stored entry may have no name; it is kept empty (shown as a placeholder) so it's never saved back as one.
    const parsed = entrySchema.safeParse({ ...values, description: values.description || "Entry", time: values.time ?? null });
    return parsed.success ? [{ ...parsed.data, description: values.description ?? "", id, revision }] : [];
  });
  const smsRows = sms.error ? [] : sms.data ?? [];
  const quickRows = (quick.error ? [] : quick.data ?? []).flatMap(row => {
    const parsed = entrySchema.safeParse(row.entry);
    return parsed.success ? [{ ...row, entry: parsed.data }] : [];
  });

  const untaggedEntries = tagsAvailable ? entries.filter(entry => !(entry.tag_ids ?? []).some(id => validTags.has(id))) : [];
  const needCategory = [...new Set([
    ...smsRows.map(row => row.account_id),
    ...entries.filter(entry => entry.type === "expense" && !entry.category_id).map(entry => entry.account_id),
  ])];
  const tagSms = tagsAvailable ? smsRows : [];
  const patterns = exactIlikePatterns([...untaggedEntries.map(entry => entry.description), ...tagSms.map(row => row.merchant)]);
  const matchDates = [...new Set(quickRows.map(row => row.entry.date))];
  const none = Promise.resolve(null);
  // Second round: only the lookups this queue needs, each one query for every card.
  const [sameName, recentTags, accountCategories, matches] = await Promise.all([
    patterns.length ? db.from("transactions").select("description,tag_ids").eq("user_id", userId).filter("tag_ids", "neq", "{}")
      .ilikeAnyOf("description", patterns).order("date", { ascending: false }).limit(SAME_NAME_ROWS) : none,
    untaggedEntries.length || tagSms.length ? db.from("transactions").select("tag_ids").eq("user_id", userId).filter("tag_ids", "neq", "{}")
      .order("date", { ascending: false }).limit(RECENT_TAG_ROWS) : none,
    needCategory.length ? db.from("transactions").select("account_id,category_id").eq("user_id", userId).eq("type", "expense")
      .in("account_id", needCategory).not("category_id", "is", null).order("date", { ascending: false }).limit(ACCOUNT_CATEGORY_ROWS) : none,
    matchDates.length ? db.from("transactions").select("id,account_id,description,amount,date,time").eq("user_id", userId).eq("type", "expense")
      .in("date", matchDates).order("date").limit(MATCH_ROWS) : none,
  ]);
  // Suggestions are a nicety: a failed lookup just means fewer of them.
  const sameNameRows = sameName && !sameName.error ? sameName.data ?? [] : [];
  const recentTagIds = recentTags && !recentTags.error ? (recentTags.data ?? []).map(row => row.tag_ids) : [];
  const categoryGuess = categoryByAccount(accountCategories && !accountCategories.error ? accountCategories.data ?? [] : [], expenseCategories);
  const matchRows = matches && !matches.error ? (matches.data ?? []).map(row => ({ ...row, amount: String(row.amount) })) : [];
  for (const failed of [sameName, recentTags, accountCategories, matches]) if (failed?.error) logServerError("quick-look.suggestions", failed.error);

  const suggest = (description: string) => ({
    suggestions: tagSuggestions({ description, sameDescription: sameNameRows, recentTagIds, validTagIds: validTags }),
    matchedBefore: hasSameDescriptionTag(description, sameNameRows, validTags),
  });
  const transactionItems: QuickLookTransaction[] = entries.map(entry => {
    // Only untagged spending asks "What was this for?"; income and transfers just get checked.
    const tagged = !untaggedEntries.includes(entry) || entry.type !== "expense";
    return {
      kind: "transaction", id: entry.id, at: entryInstant(entry), entry,
      ...(tagged ? { suggestions: [], matchedBefore: false } : suggest(entry.description)),
      categoryGuess: entry.type === "expense" && !entry.category_id ? categoryGuess.get(entry.account_id) ?? null : null,
    };
  });
  const smsItems: QuickLookSms[] = smsRows.map(row => ({
    kind: "sms", id: row.id, at: row.received_at, revision: row.revision, account_id: row.account_id, last4: row.last4,
    merchant: row.merchant, amount: Number(row.amount).toFixed(2), date: row.transaction_date, possibleDuplicate: row.possible_duplicate,
    categoryGuess: categoryGuess.get(row.account_id) ?? null,
    ...(tagsAvailable ? suggest(row.merchant) : { suggestions: [], matchedBefore: false }),
  }));
  const duplicateItems: QuickLookDuplicate[] = quickRows.map(row => {
    const match = findDuplicateMatch(row.entry as Entry, matchRows);
    return {
      kind: "duplicate", id: row.id, at: row.created_at, revision: row.revision, entry: row.entry,
      match: match ? { description: match.description ?? "Entry", amount: match.amount, date: match.date, time: match.time } : null,
    };
  });
  return {
    items: mergeQueue([...transactionItems, ...smsItems, ...duplicateItems]),
    total: (pending.count ?? entries.length) + (sms.error ? 0 : sms.count ?? smsRows.length) + (quick.error ? 0 : quick.count ?? quickRows.length),
    older: older.error ? 0 : older.count ?? 0,
    accounts: (accounts.data ?? []).map(({ id, name }) => ({ id, name })),
    tags: tagList,
    tagsAvailable,
    categories: categories.data ?? [],
  };
}
