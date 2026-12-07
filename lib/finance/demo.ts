import type { LedgerEntry } from "./core";
const account = "10000000-0000-4000-8000-000000000001";
const categories = [
  "Groceries",
  "Dining",
  "Transport",
  "Home",
  "Subscriptions",
];
export const demoCategories = categories.map((name, i) => ({
  id: `20000000-0000-4000-8000-00000000000${i}`,
  name,
  amount: ["6000", "4000", "2500", "14000", "1500"][i],
}));
export const demoTags = ["Food", "Transportation", "Utilities", "Apartment", "Subscriptions"].map((name, i) => ({
  id: `40000000-0000-4000-8000-00000000000${i}`,
  name,
}));
// Tag per demo row (index into demoTags), so Today's "by tag" card has something to show.
const rowTags: (number | null)[] = [null, 3, 0, 0, 1, 4, 0, 0, 2, 0, 1, 0, null];
export function demoEntries(month: string): LedgerEntry[] {
  return [
    ["01", "Monthly salary", "55000", "income", null],
    ["02", "Apartment rent", "12000", "expense", 3],
    ["03", "Weekend groceries", "2340.50", "expense", 0],
    ["05", "Lunch with friends", "1250", "expense", 1],
    ["06", "Ride home", "285", "expense", 2],
    ["08", "Music subscription", "149", "expense", 4],
    ["10", "Fresh market", "1875.25", "expense", 0],
    ["12", "Coffee & catch-up", "460", "expense", 1],
    ["14", "Internet bill", "1699", "expense", 3],
    ["16", "Dinner with team", "2400", "expense", 1],
    ["18", "Train card top-up", "500", "expense", 2],
    ["20", "Weekly groceries", "1980", "expense", 0],
    ["21", "Move to savings", "8000", "transfer", null],
  ].map(([day, description, amount, type, category], i) => ({
    id: `30000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
    revision: 1,
    account_id: account,
    category_id: category === null ? null : demoCategories[Number(category)].id,
    tag_ids: rowTags[i] === null ? [] : [demoTags[rowTags[i]!].id],
    wallet_id: null,
    type: type as LedgerEntry["type"],
    amount: String(amount),
    description: String(description),
    date: `${month}-${day}`,
    report_month: month,
    bill_date: null,
    paid_date: null,
    to_account_id:
      type === "transfer" ? "10000000-0000-4000-8000-000000000002" : null,
    attribution: i === 9 ? "reimbursable" : "personal",
    personal_amount: i === 9 ? "800.00" : "0.00",
    review_status: i === 9 || i === 11 ? "pending" : "reviewed",
  }));
}
/** Demo monthly limits per tag: Food, Transportation, Apartment and Subscriptions
 * (Utilities is left without one so "Ideas from your spending" has something to say). */
export const demoTagBudgets = [
  { tag_id: demoTags[0].id, amount: "12000" },
  { tag_id: demoTags[1].id, amount: "350" },
  { tag_id: demoTags[3].id, amount: "12000" },
  { tag_id: demoTags[4].id, amount: "120" },
];
/** The demo's three months of history for budget ideas, in the shape the server loads. */
export function demoBudgetHistory(months: string[]) {
  return months.flatMap(month => demoEntries(month)
    .filter(entry => entry.type === "expense")
    .map(entry => ({ report_month: month, tag_ids: entry.tag_ids ?? [], amount: entry.amount })));
}
/** Demo bills and paydays around `today` (YYYY-MM-DD), for the demo Bills page. */
export function demoBills(today: string) {
  const day = (offset: number) => new Date(Date.parse(`${today}T00:00:00Z`) + offset * 86_400_000).toISOString().slice(0, 10);
  const month = today.slice(0, 7);
  const nextMonth = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 1)).toISOString().slice(0, 7);
  const thisMonthOr = (dd: string, fallback: number) => `${month}-${dd}` > today ? `${month}-${dd}` : day(fallback);
  const row = (id: number, description: string, amount: string, type: "income" | "expense", frequency: "weekly" | "semimonthly" | "monthly" | "yearly", next_date: string, account: string, is_active = true) =>
    ({ id: `50000000-0000-4000-8000-${String(id).padStart(12, "0")}`, description, amount, type, frequency, next_date, is_active, account, category: null, next_time: null, anchor_day: null });
  return [
    row(1, "Payday", "27500", "income", "semimonthly", thisMonthOr("15", 7), "Everyday account"),
    row(2, "Internet bill", "1699", "expense", "monthly", day(3), "Everyday account"),
    row(3, "Music subscription", "149", "expense", "monthly", day(5), "Everyday account"),
    row(4, "Apartment rent", "12000", "expense", "monthly", `${nextMonth}-02`, "Everyday account"),
    row(5, "Water", "450", "expense", "monthly", thisMonthOr("26", 18), "Cash"),
    row(6, "Gym", "1500", "expense", "monthly", thisMonthOr("22", 14), "Everyday account"),
    row(7, "Car insurance", "18000", "expense", "yearly", `${nextMonth}-20`, "Everyday account"),
    row(8, "Streaming", "549", "expense", "monthly", day(12), "Everyday account", false),
  ];
}
/** A made-up card installment plan for the demo Bills page. */
export function demoInstallments(today: string) {
  const end = new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)) + 7, 18)).toISOString().slice(0, 10);
  const next = new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 1, 18)).toISOString().slice(0, 10);
  return [{ id: "60000000-0000-4000-8000-000000000001", name: "Laptop", total: 3000000, left: 2000000, endsOn: end, nextDue: next }];
}
/** Demo entries for the month wrap-up: the usual month plus one bigger purchase that
 * changes from month to month, so the six-month chart has some shape. */
export function demoWrapUpEntries(month: string): LedgerEntry[] {
  const extra = [3200, 0, 7400, 1500, 21800, 2600, 4900, 900, 12500, 3100, 6800, 18400][Number(month.slice(5, 7)) - 1];
  const base = demoEntries(month);
  if (!extra) return base;
  return [...base, { ...base[2], id: "30000000-0000-4000-8000-999999999999", description: "New headphones", amount: String(extra), tag_ids: [], date: `${month}-09`, review_status: "reviewed" }];
}
/** Made-up accounts for the demo Accounts page: two balances set, two still to set. */
export function demoAccounts() {
  const row = (n: number, name: string, type: "cash" | "bank" | "credit-card" | "e-wallet" | "savings" | "investment", balance: string | null, is_archived = false) =>
    ({ id: `10000000-0000-4000-8000-00000000000${n}`, name, type, balance, opening_balance: balance === null ? null : "0", is_archived, revision: 1 });
  return [
    row(1, "Everyday account", "bank", "48250.75"),
    row(2, "Savings", "savings", "120000"),
    row(3, "Cash", "cash", null),
    row(4, "Travel card", "credit-card", null),
    row(5, "Old e-wallet", "e-wallet", "0", true),
  ];
}
