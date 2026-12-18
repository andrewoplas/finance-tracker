import { test } from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { readFile } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import { formatSpendingTotal } from "../lib/finance/spending-link";

const owner = "10000000-0000-4000-8000-000000000001",
  other = "10000000-0000-4000-8000-000000000002";
const bank = "20000000-0000-4000-8000-000000000001",
  foreign = "20000000-0000-4000-8000-000000000003";
const MIGRATION = "supabase/migrations/20261218000000_spending_links.sql";
const token = (n: number) => `ft_link_${n.toString(16).padStart(64, "0")}`;
const hash = (t: string) => createHash("sha256").update(t).digest("hex");
const manila = (offsetDays = 0) => {
  const d = new Date(Date.now() + 8 * 3600_000 + offsetDays * 86400_000);
  return d.toISOString().slice(0, 10);
};

test("spending link: month-to-date expenses, report rules, owner isolation, revocation, rate limit", async () => {
  const db = new PGlite();
  try {
    await db.exec(`create schema auth;create table auth.users(id uuid primary key,raw_user_meta_data jsonb);create role authenticated;create role anon;create role service_role;create function auth.uid() returns uuid language sql as $$select nullif(current_setting('test.uid',true),'')::uuid$$;`);
    for (const name of ["001_initial_schema", "002_add_wallets", "003_ledger_integrity", "004_financial_operations", "005_rebuildable_balances", "006_financial_workflows"])
      await db.exec(await readFile(`supabase/migrations/${name}.sql`, "utf8"));
    const sql = await readFile(MIGRATION, "utf8");
    await db.exec(sql);
    await db.exec(sql); // safe to apply twice
    await db.exec(`insert into auth.users values('${owner}','{}'),('${other}','{}');
      insert into accounts(id,user_id,name,type,balance) values('${bank}','${owner}','Bank','bank',100000),('${foreign}','${other}','Other','bank',100000);`);

    const today = manila(), month = today.slice(0, 7);
    const lastMonth = new Date(Date.UTC(+month.slice(0, 4), +month.slice(5, 7) - 2, 15)).toISOString().slice(0, 10);
    const tomorrow = manila(1);
    const run = async (who: string, operation: unknown) => {
      await db.query("select set_config('test.uid',$1,false)", [who]);
      return (await db.query<{ r: { id: string; revision: number }[] }>("select commit_financial_operation($1,$2::jsonb) r", [randomUUID(), JSON.stringify(operation)])).rows[0].r;
    };
    const entry = (amount: string, date: string, extra = {}) => ({
      account_id: bank, category_id: null, wallet_id: null, type: "expense", amount, description: "Test", date,
      report_month: date.slice(0, 7), attribution: "personal", personal_amount: "0", review_status: "reviewed", to_account_id: null, ...extra,
    });
    await run(owner, { action: "create", entries: [entry("100.25", today), entry("50", today), entry("1000", lastMonth),
      entry("300", today, { type: "income" })] });
    const [reversed] = await run(owner, { action: "create", entries: [entry("700", today)] });
    await run(owner, { action: "reverse", id: reversed.id, expected_revision: reversed.revision });
    // Later this month: not spent yet, so not in the total (skipped on the last day of a month).
    if (tomorrow.slice(0, 7) === month) await run(owner, { action: "create", entries: [entry("999", tomorrow)] });
    await run(other, { action: "create", entries: [{ ...entry("5000", today), account_id: foreign }] });
    // A card purchase billed next month still counts today (regular bill_date is not a spend date).
    const nextMonth = new Date(Date.UTC(+month.slice(0, 4), +month.slice(5, 7), 5)).toISOString().slice(0, 10);
    await run(owner, { action: "create", entries: [entry("200", today, { bill_date: nextMonth })] });
    // A collection is never spending.
    const [collected] = await run(owner, { action: "create", entries: [entry("80", today)] });
    await db.query("insert into workflow_transactions(transaction_id,user_id,kind) values($1,$2,'collection')", [collected.id, owner]);
    // Billing-basis installment: the purchase drops out; items count by bill date up to today.
    const [purchase] = await run(owner, { action: "create", entries: [entry("100", today)] });
    const plan = (await db.query<{ id: string }>("insert into installment_plans(user_id,transaction_id,reporting_basis) values($1,$2,'billing') returning id", [owner, purchase.id])).rows[0].id;
    await db.query("insert into installment_items(user_id,plan_id,sequence,bill_date,due_date,report_month,amount,personal_amount) values($1,$2,1,$3,$3,$4,40,0)", [owner, plan, today, month]);
    if (tomorrow.slice(0, 7) === month)
      await db.query("insert into installment_items(user_id,plan_id,sequence,bill_date,due_date,report_month,amount,personal_amount) values($1,$2,2,$3,$3,$4,60,0)", [owner, plan, tomorrow, month]);

    await db.query("insert into spending_links(user_id,label,token_hash) values($1,'Widget',$2),($3,'Theirs',$4)", [owner, hash(token(1)), other, hash(token(2))]);
    await db.exec("grant usage on schema public to anon; set role anon;");
    const call = async (t: string | null) => (await db.query<{ r: Record<string, unknown> }>("select spending_link_month_expenses($1) r", [t])).rows[0].r;

    assert.deepEqual(await call(token(1)), { result: { month, through: today, expenses: "390.25", count: 4 } });
    assert.equal((await call(token(2)) as { result: { expenses: string } }).result.expenses, "5000.00");
    for (const bad of [null, "nope", token(3), "ft_key_" + "0".repeat(64)]) assert.deepEqual(await call(bad), { error: "not_found" }, String(bad));
    // anon cannot read the table or manage links.
    await assert.rejects(db.query("select * from spending_links"), /permission denied/);
    await assert.rejects(db.query("select manage_spending_link('list')"), /permission denied/);

    await db.exec("reset role;");
    await db.query("update spending_links set minute_count=60,minute_start=date_trunc('minute',now()) where label='Widget'");
    assert.deepEqual(await call(token(1)), { error: "rate_limited" });
    await db.query("update spending_links set revoked_at=now() where label='Widget'");
    assert.deepEqual(await call(token(1)), { error: "not_found" });

    // Owner management: list hides revoked links, create caps at 5, revoke is owner-only.
    await db.exec(`grant usage on schema public to authenticated; select set_config('test.uid','${owner}',false); set role authenticated;`);
    assert.deepEqual(await db.query("select manage_spending_link('list') r").then(r => r.rows[0]), { r: [] });
    for (let i = 10; i < 15; i++) await db.query("select manage_spending_link('create',$1::jsonb)", [JSON.stringify({ label: `L${i}`, token_hash: hash(token(i)) })]);
    await assert.rejects(db.query("select manage_spending_link('create',$1::jsonb)", [JSON.stringify({ label: "Sixth", token_hash: hash(token(20)) })]), /Revoke an unused link/);
    await assert.rejects(db.query("select manage_spending_link('create',$1::jsonb)", [JSON.stringify({ label: "x", token_hash: "short" })]), /Invalid link/);
    await db.exec(`select set_config('test.uid','${other}',false);`);
    const theirs = (await db.query<{ r: { id: string }[] }>("select manage_spending_link('list') r")).rows[0].r[0].id;
    await db.exec(`select set_config('test.uid','${owner}',false);`);
    await assert.rejects(db.query("select manage_spending_link('revoke',$1::jsonb)", [JSON.stringify({ id: theirs })]), /Link unavailable/);
    await assert.rejects(db.query("select * from spending_links"), /permission denied/);
  } finally { await db.close(); }
});

test("spending totals format as pesos", () => {
  assert.equal(formatSpendingTotal("0.00"), "₱0.00");
  assert.equal(formatSpendingTotal("12345.6"), "₱12,345.60");
  assert.equal(formatSpendingTotal("1234567.89"), "₱1,234,567.89");
  assert.equal(formatSpendingTotal("-5"), "−₱5.00");
});
