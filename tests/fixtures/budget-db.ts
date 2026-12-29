import { randomUUID } from "node:crypto";
import { apiFixture, bank, other, owner } from "./api-db";
import { budgetMonthSchema, type BudgetMonth } from "../../lib/finance/budget-status";

const tag = (n: number) => `40000000-0000-4000-8000-00000000000${n}`;
export const [food, sports, motorcycle, trip, apparel, theirs] = [1, 2, 3, 4, 5, 9].map(tag);
export const card = "20000000-0000-4000-8000-000000000003";
type Fixture = Awaited<ReturnType<typeof apiFixture>>;

/** Runs as a signed-in user, the way PostgREST does. */
export async function as<T>(db: Fixture["db"], user: string, run: () => Promise<T>) {
  await db.exec(`select set_config('request.jwt.claim.sub','${user}',false);set role authenticated;`);
  try { return await run(); } finally { await db.exec("reset role;select set_config('request.jwt.claim.sub','',false);"); }
}
export const shift = (month: string, by: number) => new Date(Date.UTC(+month.slice(0, 4), +month.slice(5, 7) - 1 + by, 1)).toISOString().slice(0, 7);

export async function setup() {
  const f = await apiFixture();
  const { db } = f;
  // Supabase grants these to signed-in users by default; row-level security limits the rows.
  await db.exec("grant select on transactions,workflow_transactions,installment_plans,installment_items to authenticated;");
  await db.query("insert into accounts(id,user_id,name,type,balance) values($1,$2,'Card','credit-card',0)", [card, owner]);
  for (const [id, name, user] of [[food, "Food", owner], [sports, "Sports", owner], [motorcycle, "Motorcycle", owner], [trip, "Trip (Total)", owner], [apparel, "Apparel", owner], [theirs, "Food", other]])
    await db.query("insert into tags(id,user_id,name) values($1,$2,$3)", [id, user, name]);
  const save = (values: Record<string, unknown>, user = owner) => as(db, user, async () =>
    (await db.query<{ id: string }>("select save_spending_budget($1::jsonb) id", [JSON.stringify(values)])).rows[0].id);
  const archive = (id: string, user = owner) => as(db, user, () => db.query("select archive_spending_budget($1)", [id]));
  const commit = (operation: unknown, user = owner) => as(db, user, async () =>
    (await db.query<{ r: unknown }>("select commit_financial_operation($1,$2::jsonb) r", [randomUUID(), JSON.stringify(operation)])).rows[0].r);
  const entry = (description: string, amount: string, tags: string[], date: string, more = {}) => ({
    account_id: bank, category_id: f.category, wallet_id: null, type: "expense", amount, description, date, report_month: date.slice(0, 7),
    bill_date: null, paid_date: null, to_account_id: null, attribution: "personal", personal_amount: "0", review_status: "reviewed", tag_ids: tags, ...more,
  });
  const add = async (...args: Parameters<typeof entry>) => {
    const row = (await commit({ action: "create", entries: [entry(...args)] }) as { id: string; revision: number }[])[0];
    return { ...row, entry: entry(...args) };
  };
  const status = async (month: string, user = owner): Promise<BudgetMonth> => as(db, user, async () =>
    budgetMonthSchema.parse((await db.query<{ r: unknown }>("select budget_month_status($1,$2,true) r", [user, month])).rows[0].r));
  /** Which budget each entry of a month landed in, by name. */
  const landed = async (month: string) => {
    const s = await status(month), names = new Map(s.budgets.map(b => [b.id, b.name]));
    return Object.fromEntries(s.entries!.map(e => [e.description, e.budget_id ? names.get(e.budget_id) : null]));
  };
  const today = (await db.query<{ d: string }>("select to_char(now() at time zone 'Asia/Manila','YYYY-MM') d")).rows[0].d;
  return { ...f, save, archive, commit, entry, add, status, landed, now: today };
}
export const rules = (from_month: string) => [
  { name: "Trips", amount: "80000", period: "yearly", tag_ids: [trip], words: [], from_month },
  { name: "Foodpanda", amount: "3000", period: "monthly", tag_ids: [], words: ["Foodpanda", "grabfood", "grab food"], from_month },
  { name: "Eating out", amount: "10000", period: "monthly", tag_ids: [food], words: [], from_month },
  { name: "Badminton", amount: "5000", period: "monthly", tag_ids: [sports], words: ["queue", "court", "training", "coaching", "string", "grip", "reclub", "registration"], from_month },
  { name: "Gas", amount: "500", period: "monthly", tag_ids: [motorcycle], words: ["shell", "petron", "caltex", "seaoil", "gas", "fuel"], from_month },
];
export async function withRules(from = "2027-01") {
  const f = await setup(), ids: Record<string, string> = {};
  for (const budget of rules(from)) ids[budget.name] = await f.save(budget);
  return { ...f, ids };
}

