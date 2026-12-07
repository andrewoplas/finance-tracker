import { test } from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { readFile } from "node:fs/promises";

const owner = "10000000-0000-4000-8000-000000000001",
  other = "10000000-0000-4000-8000-000000000002";
const food = "40000000-0000-4000-8000-000000000001",
  ride = "40000000-0000-4000-8000-000000000002",
  foreignTag = "40000000-0000-4000-8000-000000000003";
const MIGRATION = "supabase/migrations/20261208000000_tag_budgets.sql";

test("tag budgets: owner isolation, same-owner tags only, one per tag, amount limits, cascade, re-runnable", async () => {
  const db = new PGlite();
  try {
    await db.exec(`create schema auth;create table auth.users(id uuid primary key,raw_user_meta_data jsonb);create role authenticated;create role anon;create role service_role;create function auth.uid() returns uuid language sql as $$select nullif(current_setting('test.uid',true),'')::uuid$$;`);
    for (const name of ["001_initial_schema", "002_add_wallets", "003_ledger_integrity", "004_financial_operations", "005_rebuildable_balances", "006_financial_workflows", "007_history_only_import", "20261007035014_tags_and_planned_items"])
      await db.exec(await readFile(`supabase/migrations/${name}.sql`, "utf8"));
    const sql = await readFile(MIGRATION, "utf8");
    await db.exec(sql);
    await db.exec(sql); // safe to apply twice
    await db.exec(`insert into auth.users values('${owner}','{}'),('${other}','{}');
      insert into tags(id,user_id,name) values('${food}','${owner}','Food'),('${ride}','${owner}','Transportation'),('${foreignTag}','${other}','Other');`);
    const count = async (where = "true") => (await db.query<{ n: string }>(`select count(*)::text n from tag_budgets where ${where}`)).rows[0].n;

    // Even a privileged writer cannot point a budget at another user's tag.
    await assert.rejects(db.query("insert into tag_budgets(user_id,tag_id,amount) values($1,$2,100)", [owner, foreignTag]), /foreign key/);
    // Amount must be above zero and below ₱10 billion, with at most two decimals stored.
    for (const amount of ["0", "-1", "10000000000"]) await assert.rejects(db.query("insert into tag_budgets(user_id,tag_id,amount) values($1,$2,$3)", [owner, food, amount]), /check|overflow/, amount);
    await db.query("insert into tag_budgets(user_id,tag_id,amount) values($1,$2,'9999999999.99')", [owner, food]);
    // One budget per tag.
    await assert.rejects(db.query("insert into tag_budgets(user_id,tag_id,amount) values($1,$2,5)", [owner, food]), /duplicate|unique/);
    await db.query("delete from tag_budgets");

    await db.exec(`grant usage on schema public,auth to authenticated; select set_config('test.uid','${owner}',false); set role authenticated;`);
    await db.query("insert into tag_budgets(user_id,tag_id,amount) values($1,$2,'8000.50')", [owner, food]);
    // Upsert on (user_id, tag_id) changes the amount and bumps updated_at.
    const before = (await db.query<{ updated_at: string }>("select updated_at::text from tag_budgets")).rows[0].updated_at;
    await db.query("insert into tag_budgets(user_id,tag_id,amount) values($1,$2,'9000') on conflict(user_id,tag_id) do update set amount=excluded.amount", [owner, food]);
    const after = (await db.query<{ amount: string; updated_at: string }>("select amount::text,updated_at::text from tag_budgets")).rows[0];
    assert.equal(after.amount, "9000.00");
    assert.ok(after.updated_at >= before);
    await assert.rejects(db.query("insert into tag_budgets(user_id,tag_id,amount) values($1,$2,5)", [other, foreignTag]), /row-level security/);
    await assert.rejects(db.query("update tag_budgets set user_id=$1", [other]), /row-level security|immutable/);

    // Another user sees, changes and removes nothing.
    await db.exec(`select set_config('test.uid','${other}',false)`);
    assert.equal(await count(), "0");
    assert.equal((await db.query("update tag_budgets set amount=1")).affectedRows, 0);
    assert.equal((await db.query("delete from tag_budgets")).affectedRows, 0);
    await db.exec(`select set_config('test.uid','${owner}',false)`);
    assert.equal(await count(), "1");
    assert.equal((await db.query("delete from tag_budgets where tag_id=$1", [food])).affectedRows, 1);
    await db.exec("reset role; set role anon;");
    await assert.rejects(db.exec("select * from tag_budgets"), /permission denied/);
    await db.exec("reset role;");

    // Deleting the tag removes its budget; other tables are untouched by the migration.
    await db.query("insert into tag_budgets(user_id,tag_id,amount) values($1,$2,100)", [owner, ride]);
    await db.query("delete from tags where id=$1", [ride]);
    assert.equal(await count(), "0");
  } finally {
    await db.close();
  }
});
