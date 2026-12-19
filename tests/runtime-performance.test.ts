import { test } from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { readdir, readFile } from "node:fs/promises";
import { monthlyReport, type LedgerEntry } from "../lib/finance/core";
import { whereItWent } from "../lib/finance/wrap-up";
import { budgetIdeas, type HistoryRow } from "../lib/finance/budget";

const SKIP = new Set(["20261012020000_recurring_cron.sql"]);
const owner = "10000000-0000-4000-8000-000000000001";
const other = "10000000-0000-4000-8000-000000000002";
const acctCash = "20000000-0000-4000-8000-000000000001";
const acctOther = "20000000-0000-4000-8000-000000000002";
const catFood = "30000000-0000-4000-8000-000000000001";
const catSalary = "30000000-0000-4000-8000-000000000002";
const tagDining = "40000000-0000-4000-8000-000000000001";
const tagCoffee = "40000000-0000-4000-8000-000000000002";

async function createTestDb() {
  const db = new PGlite();
  await db.exec(
    `create schema auth;create table auth.users(id uuid primary key,raw_user_meta_data jsonb);create role authenticated;create role anon;create role service_role;create function auth.uid() returns uuid language sql as $$select nullif(current_setting('test.uid',true),'')::uuid$$;`,
  );
  const files = (await readdir("supabase/migrations"))
    .filter((f) => f.endsWith(".sql") && !SKIP.has(f))
    .sort();
  for (const file of files) {
    await db.exec(await readFile(`supabase/migrations/${file}`, "utf8"));
  }
  return db;
}

test("dashboard_month_payload and wrap_up_summary match JS report logic and enforce owner isolation", async () => {
  const db = await createTestDb();
  try {
    await db.exec(`
      insert into auth.users values
        ('${owner}', '{"display_name":"Drew Mendoza"}'),
        ('${other}', '{"display_name":"Someone Else"}');
      select set_config('test.uid', '${owner}', false);
      insert into accounts(id, user_id, name, type, balance, opening_balance) values
        ('${acctCash}', '${owner}', 'Cash', 'cash', 10000, 10000),
        ('${acctOther}', '${other}', 'Other Cash', 'cash', 5000, 5000);
      insert into categories(id, user_id, name, type) values
        ('${catFood}', '${owner}', 'Food', 'expense'),
        ('${catSalary}', '${owner}', 'Salary', 'income');
      insert into tags(id, user_id, name) values
        ('${tagDining}', '${owner}', 'Dining'),
        ('${tagCoffee}', '${owner}', 'Coffee');
      insert into retro_plans(user_id, month, notes) values
        ('${owner}', '2026-10', 'Good month');
    `);

    const commit = async (key: string, operation: unknown) =>
      (
        await db.query<{ result: unknown }>(
          "select commit_financial_operation($1, $2::jsonb) as result",
          [key, JSON.stringify(operation)],
        )
      ).rows[0].result;

    // Seed 3 previous months (Jul, Aug, Sep) and current month (Oct)
    await commit("50000000-0000-4000-8000-000000000001", {
      action: "create",
      entries: [
        {
          account_id: acctCash, category_id: catFood, wallet_id: null,
          type: "expense", amount: "100.00", description: "July lunch",
          date: "2026-07-10", report_month: "2026-07", tag_ids: [tagDining],
          attribution: "personal", personal_amount: "0.00", review_status: "reviewed", to_account_id: null,
        },
        {
          account_id: acctCash, category_id: catFood, wallet_id: null,
          type: "expense", amount: "200.50", description: "August dinner",
          date: "2026-08-12", report_month: "2026-08", tag_ids: [tagDining, tagCoffee],
          attribution: "personal", personal_amount: "0.00", review_status: "reviewed", to_account_id: null,
        },
        {
          account_id: acctCash, category_id: catFood, wallet_id: null,
          type: "expense", amount: "300.00", description: "September brunch",
          date: "2026-09-15", report_month: "2026-09", tag_ids: [tagDining],
          attribution: "personal", personal_amount: "0.00", review_status: "pending", to_account_id: null,
        },
        {
          account_id: acctCash, category_id: catSalary, wallet_id: null,
          type: "income", amount: "1500.00", description: "Payday",
          date: "2026-10-01", report_month: "2026-10",
          attribution: "personal", personal_amount: "0.00", review_status: "reviewed", to_account_id: null,
        },
        {
          account_id: acctCash, category_id: catFood, wallet_id: null,
          type: "expense", amount: "250.25", description: "October lunch",
          date: "2026-10-05", report_month: "2026-10", tag_ids: [tagDining],
          attribution: "shared", personal_amount: "125.00", review_status: "pending", to_account_id: null,
        },
        {
          account_id: acctCash, category_id: catFood, wallet_id: null,
          type: "expense", amount: "80.00", description: "Untagged snack",
          date: "2026-10-06", report_month: "2026-10",
          attribution: "personal", personal_amount: "0.00", review_status: "reviewed", to_account_id: null,
        },
      ],
    });

    // Seed another owner's transaction to verify isolation
    await db.exec(`select set_config('test.uid', '${other}', false);`);
    await commit("50000000-0000-4000-8000-000000000002", {
      action: "create",
      entries: [
        {
          account_id: acctOther, category_id: null, wallet_id: null,
          type: "income", amount: "9999.00", description: "Other owner income",
          date: "2026-10-02", report_month: "2026-10",
          attribution: "personal", personal_amount: "0.00", review_status: "pending", to_account_id: null,
        },
      ],
    });

    // Switch back to owner as authenticated role
    await db.exec(`
      grant usage on schema public, auth to authenticated;
      grant select on all tables in schema public to authenticated;
      set role authenticated;
      select set_config('test.uid', '${owner}', false);
    `);

    // 1. Test dashboard_month_payload for overview
    const overview = (
      await db.query<{ res: Record<string, unknown> }>(
        "select dashboard_month_payload('2026-10', '2026-10-15'::date, 'overview') as res",
      )
    ).rows[0].res;
    assert.equal(overview.display_name, "Drew Mendoza");
    assert.equal((overview.transactions as unknown[]).length, 3);
    assert.equal(overview.tx_overflow, false);
    assert.equal(overview.needs_look, 2); // Sep pending + Oct pending
    assert.deepEqual(overview.spending_history, [10000, 20050, 30000]);
    assert.equal(overview.ideas_history, null);

    // 2. Test dashboard_month_payload for analysis (Budget view)
    const analysis = (
      await db.query<{ res: Record<string, unknown> }>(
        "select dashboard_month_payload('2026-10', '2026-10-15'::date, 'analysis') as res",
      )
    ).rows[0].res;
    assert.equal(analysis.spending_history, null);
    const ideasHistory = analysis.ideas_history as HistoryRow[];
    const computedIdeas = budgetIdeas({
      entries: [],
      month: "2026-10",
      history: ideasHistory,
      historyMonths: ["2026-09", "2026-08", "2026-07"],
      budgets: [],
      tags: [
        { id: tagDining, name: "Dining" },
        { id: tagCoffee, name: "Coffee" },
      ],
    });
    assert.equal(computedIdeas.ideas[0]?.name, "Dining");
    assert.equal(computedIdeas.ideas[0]?.typical, 20050);

    // 3. Test wrap_up_summary matches JS monthlyReport & whereItWent
    const wrapUp = (
      await db.query<{ res: {
        reports: ReturnType<typeof monthlyReport>[];
        where: { id: string | null; name: string; amount: number; count: number }[];
        notes: string;
        loose: { pending_in_month: number; waiting_texts: number; unset_balances: number; overdue_bills: number };
      } }>("select wrap_up_summary('2026-10', '2026-10-15'::date) as res")
    ).rows[0].res;

    const rawReportRows = (
      await db.query<{ entry: LedgerEntry }>(
        "select entry from finance_report_rows where report_month >= '2026-05' and report_month <= '2026-10'",
      )
    ).rows.map((r) => r.entry);

    const expectedReports = ["2026-05", "2026-06", "2026-07", "2026-08", "2026-09", "2026-10"].map(
      (m) => monthlyReport(rawReportRows, m),
    );
    assert.deepEqual(wrapUp.reports, expectedReports);
    assert.deepEqual(
      wrapUp.where,
      whereItWent(rawReportRows, "2026-10", [
        { id: tagDining, name: "Dining" },
        { id: tagCoffee, name: "Coffee" },
      ]),
    );
    assert.equal(wrapUp.notes, "Good month");
    assert.equal(wrapUp.loose.pending_in_month, 1);
    assert.equal(wrapUp.loose.waiting_texts, 0);
    assert.equal(wrapUp.loose.unset_balances, 0);
    assert.equal(wrapUp.loose.overdue_bills, 0);

    // 4. Test typed columns on finance_report_rows
    const typedRows = (
      await db.query<{ entry_id: string; entry_type: string; report_kind: string }>(
        "select entry_id, entry_type, report_kind from finance_report_rows where report_month = '2026-10' and entry_type = 'expense' order by entry_id",
      )
    ).rows;
    assert.equal(typedRows.length, 2);
    assert.ok(typedRows.every((r) => r.entry_type === "expense" && r.report_kind === "transaction"));

    // 5. Unauthenticated call is rejected
    await db.exec(`select set_config('test.uid', '', false);`);
    await assert.rejects(() =>
      db.query("select dashboard_month_payload('2026-10', '2026-10-15'::date, 'overview')"),
    );
    await assert.rejects(() =>
      db.query("select wrap_up_summary('2026-10', '2026-10-15'::date)"),
    );
  } finally {
    await db.close();
  }
});
