import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { apparel, as, card, food, setup, shift, sports } from "./fixtures/budget-db";
import { bank, other, owner } from "./fixtures/api-db";
import { statsBreakdown, type StatsEntry } from "../lib/finance/stats";
import { statsLines, statsPeriod, statsWidgetJson, type LinkStats } from "../lib/finance/stats-link";

const token = (n: number) => `ft_link_${n.toString(16).padStart(64, "0")}`;
const hash = (value: string) => createHash("sha256").update(value).digest("hex");

test("the stats link gives the Stats page's numbers, for a month or a year", async () => {
  const f = await setup();
  try {
    await as(f.db, owner, () => f.db.query("select manage_spending_link('create',$1::jsonb)", [JSON.stringify({ label: "W", token_hash: hash(token(1)) })]));
    await as(f.db, other, () => f.db.query("select manage_spending_link('create',$1::jsonb)", [JSON.stringify({ label: "T", token_hash: hash(token(2)) })]));
    const raw = async (period: string | null, t = token(1)) => {
      await f.db.exec("set role anon;");
      try { return (await f.db.query<{ r: { error?: string; result?: LinkStats } }>("select stats_link_totals($1,$2) r", [t, period])).rows[0].r; } finally { await f.db.exec("reset role;"); }
    };
    const salary = randomUUID();
    await f.db.query("insert into categories(id,user_id,name,type) values($1,$2,'Salary','income')", [salary, owner]);
    const month = f.now, first = `${month}-01`, year = month.slice(0, 4), inYear = month.endsWith("-01") ? `${year}-02` : `${year}-01`;
    const empty = { total: "0.00", groups: [] };
    assert.deepEqual((await raw(null)).result, { period: month, income: empty, spent: empty });

    await f.add("Secret lunch", "100.5", [food], first);
    await f.add("Shirt and grips", "300.25", [apparel, sports], first);
    await f.add("Mystery", "20", [], first);
    await f.add("Pay", "9000", [food], first, { type: "income", category_id: null });
    const pay = await f.add("Old pay", "500", [], `${inYear}-10`, { type: "income", category_id: null });
    await f.db.query("update transactions set category_id=$1 where id=$2", [salary, pay.id]);
    await f.add("Other month", "70", [food], `${inYear}-10`);
    await f.add("Other year", "999", [food], `${shift(`${year}-01`, -1)}-10`);
    await f.add("To card", "50", [food], first, { type: "transfer", category_id: null, to_account_id: card });
    const gone = await f.add("Mistake", "60", [food], first);
    await f.commit({ action: "reverse", id: gone.id, expected_revision: gone.revision });
    const lent = await f.add("Lent", "600", [food], first, { attribution: "reimbursable", personal_amount: "0" });
    const owed = await f.commit({ action: "create_receivable", transaction_id: lent.id, expected_revision: lent.revision, counterparty: "Sam", amount: "600" }) as { id: string; revision: number };
    await f.commit({ action: "collect_receivable", id: owed.id, expected_revision: owed.revision ?? 1, account_id: bank, amount: "600", date: first });
    const oven = await f.add("Oven", "300", [sports], first, { account_id: card });
    await f.commit({ action: "create_installments", transaction_id: oven.id, expected_revision: oven.revision, count: 3, first_bill_date: first, first_due_date: `${month}-20`, first_report_month: month, reporting_basis: "billing" });

    const tags = (await f.db.query<{ id: string; name: string }>("select id,name from tags where user_id=$1", [owner])).rows;
    const categories = (await f.db.query<{ id: string; name: string }>("select id,name from categories where user_id=$1", [owner])).rows;
    for (const period of [month, inYear, year]) {
      const entries = (await f.db.query<{ entry: StatsEntry }>("select entry from finance_report_rows where user_id=$1 and report_month like $2||'%'", [owner, period])).rows.map(r => ({ ...r.entry, amount: String(r.entry.amount) }));
      const page = statsBreakdown(entries, tags, categories), link = (await raw(period)).result!;
      const cents = (side: LinkStats["spent"]) => ({ total: Math.round(Number(side.total) * 100), rows: side.groups.map(g => [g.name, Math.round(Number(g.amount) * 100)]) });
      for (const tab of ["spent", "income"] as const)
        assert.deepEqual(cents(link[tab]), { total: page[tab].total, rows: page[tab].rows.map(r => [r.name, r.amount]) }, `${period} ${tab}`);
    }
    const now = (await raw(month)).result!;
    assert.deepEqual(now.spent, { total: "1120.75", groups: [{ name: "Food", amount: "700.50" }, { name: "Apparel", amount: "300.25" }, { name: "Sports", amount: "100.00" }, { name: "No tag", amount: "20.00" }] });
    assert.deepEqual(now.income.groups, [{ name: "No category", amount: "9000.00" }]);
    assert.ok((await raw(year)).result!.income.groups.some(g => g.name === "Salary"));
    assert.doesNotMatch(JSON.stringify(await raw(year)), /Secret|Lent|[0-9a-f]{8}-/, "no entry names or ids");

    assert.deepEqual((await raw(month, token(2))).result, { period: month, income: empty, spent: empty }, "another owner sees only their own");
    for (const bad of ["", "26", "2026-13", "2026-1", "1899", "2026-01' or 1=1"]) assert.deepEqual(await raw(bad), { error: "invalid_period" }, bad);
    assert.deepEqual(await raw(null, token(7)), { error: "not_found" });
    await f.db.exec("update spending_links set minute_count=60,minute_start=date_trunc('minute',now()) where label='W'");
    assert.deepEqual(await raw(null), { error: "rate_limited" }, "shares the link's limit");
    await f.db.exec("update spending_links set revoked_at=now() where label='W'");
    assert.deepEqual(await raw(null), { error: "not_found" }, "revoking turns it off");
    await assert.rejects(as(f.db, owner, () => f.db.query("select stats_link_totals($1)", [token(1)])), /permission denied/);
  } finally { await f.db.close(); }
});

test("the stats address takes one month or one year, nothing else", async () => {
  const read = (query: string) => statsPeriod(new URLSearchParams(query));
  assert.deepEqual([read(""), read("month=2026-12"), read("year=2026&format=text")], [{}, { p_period: "2026-12" }, { p_period: "2026" }]);
  for (const bad of ["month=2026", "year=2026-12", "month=2026-13", "year=1899", "month=", "month=2026-01&year=2026", "year=2025&year=2026"]) assert.equal(read(bad), null, bad);
  process.env.NEXT_PUBLIC_SUPABASE_URL ??= "http://127.0.0.1:1"; process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??= "test";
  const { GET } = await import("../app/api/v1/stats/[token]/route");
  const status = async (t: string, query = "") => (await GET(new Request(`https://x.example/api/v1/stats/${t}${query}`), { params: Promise.resolve({ token: t }) })).status;
  assert.deepEqual([await status("nope"), await status(token(1), "?month=2026"), await status(token(1), "?owner=1")], [404, 400, 400]);
});

test("the widget shape adds percents and ready-made amounts, and text lists spending only", () => {
  const stats: LinkStats = { period: "2026-12", income: { total: "0.00", groups: [] }, spent: { total: "12400.00", groups: [{ name: "Food", amount: "12390.00" }, { name: "No tag", amount: "10.00" }] } };
  assert.deepEqual(statsWidgetJson(stats), {
    period: "2026-12", currency: "PHP", income: { total: "0.00", formatted: "₱0.00", groups: [] },
    spent: { total: "12400.00", formatted: "₱12,400.00", groups: [
      { name: "Food", amount: "12390.00", percent: 99.9, formatted: "₱12,390.00" }, { name: "No tag", amount: "10.00", percent: 0.1, formatted: "₱10.00" }] },
  });
  const exact: LinkStats = { ...stats, spent: { total: "1000.08", groups: [{ name: "Food", amount: "375.03" }] } };
  assert.match(statsLines(exact), /\(38%\)/, "rounds like the Stats page");
  assert.equal(statsLines(stats), "Spent ₱12,400.00\nFood: ₱12,390.00 (100%)\nNo tag: ₱10.00 (<1%)");
});
