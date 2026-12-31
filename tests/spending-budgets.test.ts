import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { bank, foreign, other, otherKey, owner, readKey, remote, writeKey } from "./fixtures/api-db";
import { financeRestApi } from "../lib/api/finance-api";
import type { BudgetMonth } from "../lib/finance/budget-status";
import { monthlyReport, type LedgerEntry } from "../lib/finance/core";

import { apparel, as, card, food, motorcycle, rules, setup, shift, sports, theirs, trip, withRules } from "./fixtures/budget-db";

test("budget rules: each entry lands in at most one budget, the first that fits", async () => {
  const f = await withRules();
  try {
    const cases: [string, string[], string | null][] = [
      ["Marugame", [food], "Eating out"], ["Badminton food", [food], "Eating out"],
      ["Foodpanda wallet top-up", [food], "Foodpanda"], ["FOODPANDA PAY", [], "Foodpanda"],
      ["Badminton queue", [sports], "Badminton"], ["Racket restringing", [sports], "Badminton"], ["Badminton string", [sports], "Badminton"],
      ["Reclub Monthly Supporter", [sports], "Badminton"], ["Racquet Buddies registration", [sports], "Badminton"],
      ["Epic Smasher jersey", [sports], null], ["Astrox Tour Racket", [sports], null], ["Badminton bag", [sports], null],
      ["SHELL DUTERTE", [motorcycle], "Gas"], ["Motoworld", [motorcycle], null], ["Oil change", [motorcycle], null],
      ["Grab ride", [apparel], null], ["Trip dinner", [food, trip], "Trips"], ["Untagged thing", [], null],
      // Two tags that fit: still one budget. A mixed order follows the rules until moved by hand.
      ["Shirts and grips", [apparel, sports], "Badminton"],
    ];
    for (const [name, tags] of cases) await f.add(name, "100", tags, "2027-01-10");
    const landed = await f.landed("2027-01");
    for (const [name, , expected] of cases) assert.equal(landed[name], expected, name);
    const s = await f.status("2027-01");
    assert.equal(s.budgets.reduce((n, b) => n + b.spent, 0) + s.outside.spent, cases.length * 10000, "every entry counts exactly once");
    assert.deepEqual(s.budgets.map(b => b.name), ["Trips", "Foodpanda", "Eating out", "Badminton", "Gas"]);
  } finally { await f.db.close(); }
});

test("budget totals match the monthly report: own share, collections, pending, installments, deleted entries", async () => {
  const f = await withRules();
  try {
    await f.add("Marugame", "870.55", [food], "2027-01-31");
    await f.add("Shared dinner", "1000", [food], "2027-01-05", { attribution: "shared", personal_amount: "400" });
    await f.add("Not checked", "50", [food], "2027-01-06", { review_status: "pending" });
    await f.add("Last year", "999", [food], "2026-12-31");
    await f.add("Next month", "777", [food], "2027-02-01");
    const gone = await f.add("Deleted", "300", [food], "2027-01-07");
    await f.commit({ action: "reverse", id: gone.id, expected_revision: gone.revision });
    // Money back from someone never lowers or raises a budget.
    const lent = await f.add("Lent dinner", "600", [food], "2027-01-08", { attribution: "reimbursable", personal_amount: "0" });
    const receivable = await f.commit({ action: "create_receivable", transaction_id: lent.id, expected_revision: lent.revision, counterparty: "Sam", amount: "600" }) as { id: string; revision: number };
    await f.commit({ action: "collect_receivable", id: receivable.id, expected_revision: receivable.revision ?? 1, account_id: bank, amount: "600", date: "2027-01-09" });
    // Billing installments count in each bill's month and keep the purchase's budget.
    const split = await f.add("Shared oven", "600", [food], "2027-01-02", { account_id: card, attribution: "shared", personal_amount: "300" });
    await f.commit({ action: "create_installments", transaction_id: split.id, expected_revision: split.revision, count: 3, first_bill_date: "2027-02-15", first_due_date: "2027-03-01", first_report_month: "2027-02", reporting_basis: "billing" });
    const phone = await f.add("Restaurant voucher", "900", [food], "2027-01-02", { account_id: card });
    await f.commit({ action: "create_installments", transaction_id: phone.id, expected_revision: phone.revision, count: 3, first_bill_date: "2027-02-15", first_due_date: "2027-03-01", first_report_month: "2027-02", reporting_basis: "billing" });

    for (const month of ["2026-12", "2027-01", "2027-02", "2027-03"]) {
      const s = await f.status(month);
      const rows = (await f.db.query<{ entry: LedgerEntry }>("select entry from finance_report_rows where user_id=$1 and report_month=$2", [owner, month])).rows.map(r => ({ ...r.entry, amount: String(r.entry.amount), personal_amount: String(r.entry.personal_amount) }));
      assert.equal(s.budgets.reduce((n, b) => n + b.spent, 0) + s.outside.spent, monthlyReport(rows, month).personal, month);
    }
    const eating = (s: BudgetMonth) => s.budgets.find(b => b.name === "Eating out")!;
    const january = eating(await f.status("2027-01"));
    assert.equal(january.spent, 87055 + 40000 + 5000);
    assert.equal(january.to_check, 5000);
    const february = await f.status("2027-02");
    assert.equal(eating(february).spent, 77700 + 30000 + 10000);
    const bill = february.entries!.find(e => e.description === "Restaurant voucher")!;
    assert.equal(bill.transaction_id, phone.id); assert.equal(bill.transaction_month, "2027-01"); assert.notEqual(bill.id, phone.id);
    assert.deepEqual((await f.status("2026-12")).budgets, [], "nothing before the start month");
  } finally { await f.db.close(); }
});

test("a yearly budget adds up January to the month viewed and lists the year's entries", async () => {
  const f = await withRules();
  try {
    await f.add("Old trip", "5000", [trip], "2026-12-30");
    await f.add("Flights", "20000", [trip], "2027-02-10");
    await f.add("Hotel", "15000.50", [trip], "2027-06-30");
    await f.add("June lunch", "200", [food], "2027-06-01");
    const spent = async (month: string) => (await f.status(month)).budgets.find(b => b.name === "Trips")!.spent;
    assert.deepEqual([await spent("2027-01"), await spent("2027-02"), await spent("2027-05"), await spent("2027-06"), await spent("2027-12"), await spent("2028-01")], [0, 2000000, 2000000, 3500050, 3500050, 0]);
    // June lists its own entries and the year's trips, not other earlier entries.
    assert.deepEqual((await f.status("2027-06")).entries!.map(e => e.description), ["Hotel", "June lunch", "Flights"]);
    assert.deepEqual((await f.status("2027-07")).outside, { spent: 0, to_check: 0, count: 0 });
  } finally { await f.db.close(); }
});

test("changing or archiving a budget never changes earlier months", async () => {
  const f = await setup();
  try {
    const last = shift(f.now, -1), next = shift(f.now, 1);
    const values = { name: "Eating out", amount: "10000", period: "monthly", tag_ids: [food], words: [] };
    const id = await f.save({ ...values, from_month: last });
    await f.add("Lunch", "100", [food], `${last}-10`); await f.add("Socks", "50", [apparel], `${last}-11`);
    await f.add("Lunch now", "200", [food], `${f.now}-01`); await f.add("Socks now", "70", [apparel], `${f.now}-01`);
    const before = await f.status(last);
    await assert.rejects(f.save({ ...values, id, amount: "1", from_month: last }), /Past months/);
    await f.save({ ...values, id, name: "Meals", amount: "12000", tag_ids: [food, apparel], from_month: f.now });
    const [past, current] = [await f.status(last), await f.status(f.now)];
    assert.deepEqual({ ...past, budgets: past.budgets.map(b => ({ ...b, name: "Eating out" })) }, before);
    assert.deepEqual([current.budgets[0].amount, current.budgets[0].spent], [1200000, 27000]);
    // A later change waits for its month; changing this month again replaces it from here on.
    await f.save({ ...values, id, name: "Meals", amount: "15000", from_month: next });
    assert.deepEqual([(await f.status(f.now)).budgets[0].amount, (await f.status(next)).budgets[0].amount], [1200000, 1500000]);
    await f.save({ ...values, id, name: "Meals", amount: "9000", from_month: f.now });
    assert.deepEqual([(await f.status(f.now)).budgets[0].amount, (await f.status(next)).budgets[0].amount], [900000, 1500000], "a change set for later stays");
    // Changing a budget that hasn't started, from a later month, keeps its first month.
    const early = await f.save({ name: "Early", amount: "5", period: "monthly", tag_ids: [], words: ["yyy"], from_month: next });
    await f.save({ id: early, name: "Early", amount: "8", period: "monthly", tag_ids: [], words: ["yyy"], from_month: shift(next, 1) });
    const amounts = async (month: string) => (await f.status(month)).budgets.filter(b => b.name === "Early").map(b => [b.amount, b.starts]);
    assert.deepEqual([await amounts(next), await amounts(shift(next, 1))], [[[500, next]], [[800, next]]]);
    await assert.rejects(f.save({ id: early, name: "Early", amount: "9", period: "monthly", tag_ids: [], words: ["yyy"], from_month: f.now }), /starts later/);
    await assert.rejects(f.save({ ...values, id, name: "Meals", from_month: next, move_start: true }), /already started/);
    await assert.rejects(f.save({ id: early, name: "Early", amount: "5", period: "monthly", tag_ids: [], words: ["yyy"], from_month: last, move_start: true }), /Past months/);
    await f.archive(early);
    // Its start can be moved on purpose.
    const later = await f.save({ name: "Later", amount: "5", period: "monthly", tag_ids: [], words: ["zzz"], from_month: next });
    await f.save({ id: later, name: "Later", amount: "5", period: "monthly", tag_ids: [], words: ["zzz"], from_month: shift(next, 1), move_start: true });
    assert.deepEqual((await f.status(next)).budgets.map(b => b.name), ["Meals"]);

    await f.archive(id);
    assert.deepEqual((await f.status(f.now)).budgets, []);
    assert.equal((await f.status(last)).budgets[0].spent, 10000);
    await assert.rejects(f.save({ ...values, id, from_month: f.now }), /unavailable/);
    await assert.rejects(f.archive(id), /unavailable/);
    await f.save({ ...values, name: "Meals", from_month: f.now }); // the name is free again
  } finally { await f.db.close(); }
});

test("budgets are owner-only and validated", async () => {
  const f = await withRules();
  try {
    const good = { name: "New", amount: "10", period: "monthly", tag_ids: [food], words: [], from_month: "2027-01" };
    for (const [change, message] of [
      [{ name: " " }, /name/], [{ amount: "0" }, /amount/], [{ amount: "1.234" }, /amount/], [{ period: "weekly" }, /monthly or yearly/], [{ from_month: "2027-13" }, /start month/],
      [{ tag_ids: [], words: [" "] }, /tag or type a word/], [{ tag_ids: [theirs] }, /your tags/], [{ name: "gas" }, /already have/],
    ] as [object, RegExp][]) await assert.rejects(f.save({ ...good, ...change }), message, JSON.stringify(change));
    await assert.rejects(f.save({ ...good, id: f.ids.Gas, tag_ids: [theirs] }, other), /unavailable/);
    await assert.rejects(f.archive(f.ids.Gas, other), /unavailable/);
    await f.add("Shell", "100", [motorcycle], "2027-01-03");
    // Another signed-in user sees nothing, even when asking with this owner's id.
    const spied = await as(f.db, other, async () => (await f.db.query<{ r: BudgetMonth }>("select budget_month_status($1,'2027-01',true) r", [owner])).rows[0].r);
    assert.deepEqual([spied.budgets, spied.entries], [[], []]);
    await as(f.db, other, async () => {
      for (const table of ["spending_budgets", "spending_budget_versions"]) assert.equal((await f.db.query(`select * from ${table}`)).rows.length, 0, table);
    });
    await as(f.db, owner, async () => {
      for (const sql of ["insert into spending_budgets(user_id,name) values($1,'x')", "update spending_budget_versions set amount=1 where user_id=$1", "delete from spending_budgets where user_id=$1"])
        await assert.rejects(f.db.query(sql, [owner]), /permission denied/, sql);
    });
    await f.db.exec("set role anon;");
    for (const sql of ["select * from spending_budgets", `select budget_month_status('${owner}','2027-01',true)`, "select save_spending_budget('{}')", "select finance_private.claim_spending_link('x','budgets')"])
      await assert.rejects(f.db.query(sql), /permission denied/, sql);
    await f.db.exec("reset role;");
  } finally { await f.db.close(); }
});

test("moving an entry: audited, kept by later edits, undone, and never to someone else's budget", async () => {
  const f = await withRules();
  try {
    const row = await f.add("Shirts and grips", "2739", [apparel, sports], "2027-01-10");
    const amend = async (revision: number, change: object) => f.commit({ action: "amend", id: row.id, expected_revision: revision, entry: { ...row.entry, ...change } }) as Promise<{ revision: number }>;
    const now = async () => (await f.landed("2027-01"))["Shirts and grips"];
    assert.equal(await now(), "Badminton");
    let { revision } = await amend(row.revision, { budget: "none" });
    assert.equal(await now(), null);
    ({ revision } = await amend(revision, { budget: f.ids.Gas }));
    assert.equal(await now(), "Gas");
    ({ revision } = await amend(revision, { amount: "2000" })); // an ordinary edit keeps the choice
    assert.equal(await now(), "Gas");
    ({ revision } = await amend(revision, { budget: "auto" }));
    assert.equal(await now(), "Badminton");
    const undo = async () => {
      const audit = (await f.db.query<{ id: string }>("select id::text from financial_audit where transaction_id=$1 order by id desc limit 1", [row.id])).rows[0].id;
      await f.commit({ action: "undo", id: row.id, expected_audit_id: audit });
    };
    await undo();
    assert.equal(await now(), "Gas", "undo restores the hand-picked budget");

    const foreignBudget = await f.save({ name: "Theirs", amount: "1", period: "monthly", tag_ids: [theirs], words: [], from_month: "2027-01" }, other);
    const current = (await f.db.query<{ revision: number }>("select revision from transactions where id=$1", [row.id])).rows[0].revision;
    await assert.rejects(amend(current, { budget: foreignBudget }), /Choose one of your budgets/);

    // Deleting an entry saved before budgets existed, then undoing it.
    const old = await f.add("Old entry", "10", [food], "2027-01-02");
    await f.commit({ action: "reverse", id: old.id, expected_revision: old.revision });
    await f.db.query("update financial_audit set before_row=before_row-'budget_mode'-'budget_id' where transaction_id=$1 and before_row is not null", [old.id]);
    const audit = (await f.db.query<{ id: string }>("select id::text from financial_audit where transaction_id=$1 order by id desc limit 1", [old.id])).rows[0].id;
    await f.commit({ action: "undo", id: old.id, expected_audit_id: audit });
    assert.equal((await f.landed("2027-01"))["Old entry"], "Eating out");
    // Changing one budget keeps the order that decides which one wins.
    await f.add("Foodpanda order", "5", [food], "2027-01-03");
    await f.save({ ...rules("2027-01")[1], id: f.ids.Foodpanda, amount: "3500" });
    assert.equal((await f.landed("2027-01"))["Foodpanda order"], "Foodpanda");
    // Income can't carry a budget.
    const pay = await f.commit({ action: "create", entries: [f.entry("Pay", "10", [], "2027-01-02", { type: "income", category_id: null, budget: f.ids.Gas })] }) as { budget_mode: string }[];
    assert.equal(pay[0].budget_mode, "auto");
  } finally { await f.db.close(); }
});

test("read API and MCP: spent and left per budget, entries on request, moving through preview then commit", async () => {
  const f = await withRules();
  try {
    const shell = await f.add("Shell", "450", [motorcycle], "2027-01-03");
    await f.add("Marugame", "12000.50", [food], "2027-01-04", { review_status: "pending" });
    await f.add("Motoworld", "90", [motorcycle], "2027-01-04");
    const api = financeRestApi(f.rpc);
    const get = async (query: string, key = readKey) => {
      const r = await api(new Request(`${remote}/api/v1/app/budgets?${query}`, { headers: { authorization: `Bearer ${key}` } }), "budgets");
      return { status: r.status, body: await r.json() };
    };
    const { status, body } = await get("month=2027-01");
    assert.equal(status, 200);
    const by = (name: string) => body.budgets.find((b: { name: string }) => b.name === name);
    assert.deepEqual({ amount: by("Gas").amount, spent: by("Gas").spent, left: by("Gas").left, state: by("Gas").state, count: by("Gas").count, used: by("Gas").percent_used }, { amount: "500.00", spent: "450.00", left: "50.00", state: "close", count: 1, used: 90 });
    assert.deepEqual([by("Eating out").left, by("Eating out").state, by("Eating out").to_check, by("Eating out").formatted.left], ["-2000.50", "over", "12000.50", "−₱2,000.50"]);
    assert.deepEqual([by("Trips").period, by("Trips").left], ["yearly", "80000.00"]);
    assert.deepEqual(body.not_in_a_budget, { spent: "90.00", to_check: "0.00", count: 1 });
    assert.equal("entries" in body, false);
    assert.deepEqual((await get(`month=2027-01&budget=${f.ids.Gas}`)).body.entries.map((e: { transaction_id: string; description: string; amount: string; chosen_by: string }) => [e.transaction_id, e.description, e.amount, e.chosen_by]), [[shell.id, "Shell", "450.00", "rules"]]);
    assert.deepEqual((await get("month=2027-01&budget=none")).body.entries.map((e: { description: string }) => e.description), ["Motoworld"]);
    assert.deepEqual((await get("month=2027-01", otherKey)).body.budgets, []);
    for (const [query, code] of [["month=2027-1", 400], ["month=0000-05", 400], ["month=2027-01&budget=x", 400], ["month=2027-01&owner=1", 400], [`month=2027-01&budget=${randomUUID()}`, 404]] as const) assert.equal((await get(query)).status, code, query);

    const writer = await f.connect(writeKey), reader = await f.connect(readKey);
    const run = async (client: typeof writer, name: string, args: Record<string, unknown>) => {
      const r = await client.callTool({ name, arguments: args });
      return { error: !!r.isError, value: JSON.parse((r.content as { text: string }[])[0].text) };
    };
    assert.equal((await run(reader, "finance_budgets", { month: "2027-01" })).value.budgets.length, 5);
    const request = { request_id: randomUUID(), operation: { action: "amend", id: shell.id, expected_revision: shell.revision, entry: { ...shell.entry, budget: "none" } } };
    const preview = await run(writer, "finance_preview", request);
    assert.equal(preview.value.operation.entry.budget, "none");
    const payload = { ...request, operation: preview.value.operation, digest: preview.value.digest };
    assert.equal((await run(reader, "finance_commit", payload)).error, true, "a read key can't move it");
    assert.equal((await run(writer, "finance_commit", payload)).error, false);
    assert.equal((await run(writer, "finance_commit", payload)).error, false, "the same request can be retried");
    const moved = (await run(reader, "finance_budgets", { month: "2027-01", budget: "none" })).value;
    assert.deepEqual(moved.entries.filter((e: { chosen_by: string }) => e.chosen_by === "you").map((e: { description: string }) => e.description), ["Shell"]);
    assert.equal(moved.budgets.find((b: { name: string }) => b.name === "Gas").spent, "0.00");
    await writer.close(); await reader.close();
  } finally { await f.db.close(); }
});

test("MCP sets budgets: add, one-month change, archive, all through preview then commit", async () => {
  const f = await withRules();
  try {
    const writer = await f.connect(writeKey), reader = await f.connect(readKey), stranger = await f.connect(otherKey);
    const run = async (client: typeof writer, name: string, args: Record<string, unknown>) => {
      const r = await client.callTool({ name, arguments: args });
      const raw = (r.content as { text: string }[])[0].text;
      return { error: !!r.isError, value: raw.startsWith("{") ? JSON.parse(raw) : { error: raw } };
    };
    const prepare = async (operation: object) => {
      const { error, value } = await run(reader, "finance_preview", { request_id: randomUUID(), operation });
      assert.equal(error, false, JSON.stringify(value));
      return { request_id: value.request_id, operation: value.operation, digest: value.digest };
    };
    const commit = async (operation: object, client = writer) => run(client, "finance_commit", await prepare(operation));
    const budget = async (name: string, month: string) => (await run(reader, "finance_budgets", { month })).value.budgets.find((b: { name: string }) => b.name === name);

    // Add: nothing is saved by a preview or a read key, and a retry doesn't add a second one.
    const coffee = { action: "save_budget", name: "Coffee", amount: "1500", period: "monthly", from_month: "2027-01", tag_ids: [], words: ["Starbucks"] };
    const payload = await prepare(coffee);
    const refused = await run(reader, "finance_commit", payload);
    assert.equal(refused.error, true); assert.match(refused.value.error, /read-only/);
    assert.equal(await budget("Coffee", "2027-01"), undefined);
    const saved = await run(writer, "finance_commit", payload);
    assert.equal(saved.error, false, JSON.stringify(saved.value));
    assert.deepEqual((await run(writer, "finance_commit", payload)).value, saved.value);
    const id = saved.value.result.budget_id;
    const read = await budget("Coffee", "2027-01");
    assert.deepEqual([read.id, read.amount, read.from_month, read.starts, read.tag_ids, read.words], [id, "1500.00", "2027-01", "2027-01", [], ["starbucks"]]);

    // A change built from what finance_budgets returned: March only, other months and the rule stay.
    const eating = await budget("Eating out", "2027-01");
    const same = { action: "save_budget", id: eating.id, name: eating.name, period: eating.period, tag_ids: eating.tag_ids, words: eating.words };
    assert.equal((await commit({ ...same, amount: "15000", from_month: "2027-03" })).error, false);
    assert.equal((await commit({ ...same, amount: eating.amount, from_month: "2027-04" })).error, false);
    for (const [m, amount] of [["2027-02", "10000.00"], ["2027-03", "15000.00"], ["2027-04", "10000.00"]]) assert.equal((await budget("Eating out", m)).amount, amount, m);
    assert.deepEqual((await budget("Eating out", "2027-03")).tag_ids, [food]);

    // Refusals say why and save nothing.
    for (const [change, message] of [
      [{ ...coffee, name: "coffee" }, /already have a budget with that name/],
      [{ ...coffee, name: "Tea", tag_ids: [theirs] }, /one of your tags/],
      [{ ...coffee, id, from_month: "2020-01" }, /Past months/],
    ] as const) {
      const r = await commit(change);
      assert.equal(r.error, true); assert.match(r.value.error, message);
    }
    for (const operation of [{ ...coffee, words: [] }, { ...coffee, amount: "0" }, { ...coffee, user_id: other }, { action: "archive_budget" }])
      assert.equal((await run(writer, "finance_preview", { request_id: randomUUID(), operation })).error, true, JSON.stringify(operation));

    // Another owner's key can't change or archive it.
    for (const operation of [{ ...coffee, id }, { action: "archive_budget", id }]) {
      const r = await commit(operation, stranger);
      assert.equal(r.error, true); assert.match(r.value.error, /Budget unavailable/);
    }
    assert.equal((await budget("Coffee", "2027-01")).amount, "1500.00");
    const archived = await commit({ action: "archive_budget", id });
    assert.deepEqual(archived.value.result, { budget_id: id, archived_from: f.now });
    assert.equal(await budget("Coffee", "2027-01"), undefined);
    await writer.close(); await reader.close(); await stranger.close();
  } finally { await f.db.close(); }
});

test("the spending link adds this month's income, counted like the monthly report", async () => {
  const f = await setup();
  try {
    const token = `ft_link_${"7".repeat(64)}`, income = { type: "income", category_id: null };
    await as(f.db, owner, () => f.db.query("select manage_spending_link('create',$1::jsonb)", [JSON.stringify({ label: "W", token_hash: createHash("sha256").update(token).digest("hex") })]));
    const call = async () => {
      await f.db.exec("set role anon;");
      try { return (await f.db.query<{ r: { result: Record<string, unknown> } }>("select spending_link_month_expenses($1) r", [token])).rows[0].r.result; } finally { await f.db.exec("reset role;"); }
    };
    const first = `${f.now}-01`;
    await f.add("Lunch", "100.25", [food], first);
    assert.deepEqual([(await call()).expenses, (await call()).count, (await call()).income], ["100.25", 1, "0.00"]);
    await f.add("Pay", "1234.5", [], first, { ...income, review_status: "pending" });
    await f.add("Old pay", "900", [], `${shift(f.now, -1)}-15`, income);
    await f.add("Next pay", "800", [], `${shift(f.now, 1)}-01`, income);
    await f.add("To card", "700", [], first, { type: "transfer", category_id: null, to_account_id: card });
    const gone = await f.add("Mistake", "60", [], first, income);
    await f.commit({ action: "reverse", id: gone.id, expected_revision: gone.revision });
    const lent = await f.add("Lent dinner", "600", [food], first, { attribution: "reimbursable", personal_amount: "0" });
    const owed = await f.commit({ action: "create_receivable", transaction_id: lent.id, expected_revision: lent.revision, counterparty: "Sam", amount: "600" }) as { id: string; revision: number };
    await f.commit({ action: "collect_receivable", id: owed.id, expected_revision: owed.revision ?? 1, account_id: bank, amount: "600", date: first });
    const result = await call();
    assert.deepEqual(Object.keys(result).sort(), ["categories", "count", "expenses", "income", "month", "through"]);
    assert.deepEqual([result.expenses, result.count, result.income], ["700.25", 2, "1234.50"]);
    const rows = (await f.db.query<{ entry: LedgerEntry }>("select entry from finance_report_rows where user_id=$1 and report_month=$2", [owner, f.now])).rows.map(r => ({ ...r.entry, amount: String(r.entry.amount), personal_amount: String(r.entry.personal_amount) }));
    assert.equal(monthlyReport(rows, f.now).income, 123450, "the monthly report agrees");
    // A payday dated later this month isn't income yet.
    const last = new Date(Date.UTC(+f.now.slice(0, 4), +f.now.slice(5, 7), 0)).toISOString().slice(0, 10);
    if (last > String(result.through)) {
      await f.add("Payday", "500", [], last, income);
      assert.equal((await call()).income, "1234.50");
    }
  } finally { await f.db.close(); }
});

test("the spending link splits the month's expenses by tag, each entry once", async () => {
  const f = await setup();
  try {
    const token = `ft_link_${"6".repeat(64)}`, first = `${f.now}-01`;
    await as(f.db, owner, () => f.db.query("select manage_spending_link('create',$1::jsonb)", [JSON.stringify({ label: "W", token_hash: createHash("sha256").update(token).digest("hex") })]));
    const call = async () => {
      await f.db.exec("set role anon;");
      try { return (await f.db.query<{ r: { result: { expenses: string; count: number; income: string; categories: { name: string; amount: string }[] } } }>("select spending_link_month_expenses($1) r", [token])).rows[0].r.result; } finally { await f.db.exec("reset role;"); }
    };
    assert.deepEqual((await call()).categories, []);
    await f.add("Pay", "9000", [food], first, { type: "income", category_id: null });
    assert.deepEqual((await call()).categories, [], "income is never a category");
    await f.add("Lunch", "100.5", [food], first); await f.add("Dinner", "200", [food], first);
    await f.add("Shirt and grips", "300.5", [apparel, sports], first); // two tags: the first one only
    await f.add("Mystery", "20", [], first);
    await f.add("Old", "999", [motorcycle], `${shift(f.now, -1)}-10`);
    await f.add("Card payment", "50", [food], first, { type: "transfer", category_id: null, to_account_id: card });
    const result = await call();
    assert.deepEqual(result.categories, [{ name: "Apparel", amount: "300.50" }, { name: "Food", amount: "300.50" }, { name: "Uncategorized", amount: "20.00" }]);
    assert.deepEqual([result.expenses, result.count, result.income], ["621.00", 4, "9000.00"]);
    assert.equal(result.categories.reduce((n, c) => n + Math.round(Number(c.amount) * 100), 0), 62100, "together they are the expenses");

    for (let i = 0; i < 9; i++) {
      const id = randomUUID();
      await f.db.query("insert into tags(id,user_id,name) values($1,$2,$3)", [id, owner, `Tag ${i}`]);
      await f.add(`Buy ${i}`, String(1000 + i), [id], first);
    }
    const many = (await call()).categories;
    assert.deepEqual(many.map(c => c.name), [8, 7, 6, 5, 4, 3, 2, 1].map(i => `Tag ${i}`), "the 8 highest");
    assert.doesNotMatch(JSON.stringify(many), /Buy|Lunch|[0-9a-f]{8}-/, "no entry names or ids");
  } finally { await f.db.close(); }
});

test("widget links: budget names and totals only, one token for both addresses, revocable and rate limited", async () => {
  const f = await setup();
  try {
    for (const budget of rules(f.now)) await f.save(budget);
    await f.add("Secret lunch place", "250.25", [food], `${f.now}-01`);
    await f.add("Theirs", "1", [], `${f.now}-01`, { account_id: foreign }).catch(() => undefined);
    const token = (n: number) => `ft_link_${n.toString(16).padStart(64, "0")}`;
    const create = (n: number, scope?: string) => as(f.db, owner, () => f.db.query("select manage_spending_link('create',$1::jsonb)", [JSON.stringify({ label: `L${n}`, token_hash: createHash("sha256").update(token(n)).digest("hex"), ...(scope ? { scope } : {}) })]));
    await create(1); await create(2, "budgets");
    await assert.rejects(create(3, "everything"), /Invalid link/);
    const listed = await as(f.db, owner, async () => (await f.db.query<{ r: { label: string; scope: string }[] }>("select manage_spending_link('list') r")).rows[0].r);
    assert.deepEqual(Object.fromEntries(listed.map(l => [l.label, l.scope])), { L1: "spending", L2: "budgets" });
    const call = async (fn: string, t: string) => {
      await f.db.exec("set role anon;");
      try { return (await f.db.query<{ r: { error?: string; result?: { budgets: Record<string, unknown>[]; expenses: string } } }>(`select ${fn}($1) r`, [t])).rows[0].r; } finally { await f.db.exec("reset role;"); }
    };
    const value = await call("budget_link_status", token(2));
    assert.deepEqual(value.result!.budgets.find(b => b.name === "Eating out"), { name: "Eating out", kind: "budget", period: "monthly", amount: 1000000, spent: 25025, to_check: 0 });
    assert.doesNotMatch(JSON.stringify(value), /Secret lunch|queue|[0-9a-f]{8}-[0-9a-f]{4}/, "no entry names, matching words or ids");
    assert.equal((await call("spending_link_month_expenses", token(1))).result!.expenses, "250.25");
    // Any link opens both addresses, including ones made for the month's total only.
    assert.deepEqual((await call("budget_link_status", token(1))).result, value.result);
    assert.equal((await call("spending_link_month_expenses", token(2))).result!.expenses, "250.25");
    assert.deepEqual(await call("budget_link_status", token(7)), { error: "not_found" });
    await f.db.exec("update spending_links set minute_count=60,minute_start=date_trunc('minute',now()) where label='L2'");
    assert.deepEqual(await call("budget_link_status", token(2)), { error: "rate_limited" });
    assert.deepEqual(await call("spending_link_month_expenses", token(2)), { error: "rate_limited" }, "one limit for both");
    await f.db.exec("update spending_links set revoked_at=now() where label='L2'");
    assert.deepEqual(await call("spending_link_month_expenses", token(2)), { error: "not_found" }, "revoking turns off both");
    assert.deepEqual(await call("budget_link_status", token(2)), { error: "not_found" });
  } finally { await f.db.close(); }
});
