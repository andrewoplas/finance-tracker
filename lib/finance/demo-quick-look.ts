import { demoCategories, demoTags } from "./demo";
import { entryInstant, mergeQueue, type QuickLookItem } from "./quick-look";
import { previousDay } from "./today";
import type { LedgerEntry } from "./core";

const account = "10000000-0000-4000-8000-000000000001";
const card = "10000000-0000-4000-8000-000000000003";
export const demoQuickLookAccounts = [{ id: account, name: "Everyday account" }, { id: card, name: "Demo card" }];
const category = (name: string) => demoCategories.find(c => c.name === name)!.id;
const tag = (name: string) => demoTags.find(t => t.name === name)!.id;

/** Made-up Quick look items for the demo, dated relative to today. Nothing is saved. */
export function demoQuickLookItems(today: string): QuickLookItem[] {
  const yesterday = previousDay(today), twoDaysAgo = previousDay(yesterday), threeDaysAgo = previousDay(twoDaysAgo);
  const entry = (n: number, values: Partial<LedgerEntry>): LedgerEntry => ({
    id: `31000000-0000-4000-8000-00000000000${n}`, revision: 1, account_id: account, category_id: category("Home"), wallet_id: null,
    type: "expense", amount: "100.00", description: "Entry", date: today, time: null, report_month: today.slice(0, 7),
    bill_date: null, paid_date: null, to_account_id: null, attribution: "personal", personal_amount: "0.00",
    review_status: "pending", tag_ids: [], ...values,
  });
  const internet = entry(1, { description: "PLDT", amount: "1699.00", date: threeDaysAgo, time: "09:12" });
  const dinner = entry(2, { description: "Dinner with team", amount: "2400.00", date: twoDaysAgo, time: "20:40", category_id: category("Dining"), tag_ids: [tag("Food")], attribution: "reimbursable", personal_amount: "800.00" });
  return mergeQueue([
    { kind: "transaction", id: internet.id, at: entryInstant(internet), entry: internet, suggestions: [tag("Utilities"), tag("Subscriptions"), tag("Apartment")], matchedBefore: true, categoryGuess: null },
    { kind: "transaction", id: dinner.id, at: entryInstant(dinner), entry: dinner, suggestions: [], matchedBefore: false, categoryGuess: null },
    { kind: "sms", id: "51000000-0000-4000-8000-000000000001", at: entryInstant({ date: yesterday, time: "18:05" }), revision: 1, account_id: card, last4: "1234",
      merchant: "FRESH MART", amount: "1245.50", date: yesterday, possibleDuplicate: false, categoryGuess: category("Groceries"),
      suggestions: [tag("Food"), tag("Apartment"), tag("Utilities")], matchedBefore: true },
    { kind: "sms", id: "51000000-0000-4000-8000-000000000002", at: entryInstant({ date: today, time: "08:30" }), revision: 1, account_id: card, last4: "1234",
      merchant: "CITY RIDES", amount: "287.00", date: null, possibleDuplicate: true, categoryGuess: null,
      suggestions: [tag("Transportation"), tag("Food")], matchedBefore: false },
    { kind: "duplicate", id: "61000000-0000-4000-8000-000000000001", at: entryInstant({ date: today, time: "12:45" }), revision: 1,
      entry: { account_id: account, category_id: category("Dining"), wallet_id: null, type: "expense", amount: "250.00", description: "Lunch", date: today, time: "12:40",
        report_month: today.slice(0, 7), bill_date: null, paid_date: null, to_account_id: null, attribution: "personal", personal_amount: "0.00", review_status: "reviewed", tag_ids: [tag("Food")] },
      match: { description: "Lunch", amount: "250.00", date: today, time: "12:31" } },
  ]);
}
