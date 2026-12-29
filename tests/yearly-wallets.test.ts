import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { other, otherKey, owner, readKey, writeKey } from "./fixtures/api-db";
import { as, card, food, motorcycle, setup, shift, sports, theirs, trip } from "./fixtures/budget-db";
import { bigBuy, budgetChoices, budgetMonthSchema, handPicked, hasBudgetRule, walletJson, widgetJson, type BudgetEntry, type SpendingBudget } from "../lib/finance/budget-status";

const tag = (n: number) => `40000000-0000-4000-8000-0000000001${n}`;
const names = ["Gift", "Entertainment", "Social", "Health", "Apparel2", "Utilities", "Apartment", "Transportation", "Others"] as const;
const T = Object.fromEntries(names.map((name, i) => [name, tag(10 + i)])) as Record<(typeof names)[number], string>;

/** The four monthly budgets and four wallets, saved wallets first to show that order doesn't matter between kinds. */
async function withWallets(from = "2027-01") {
  const f = await setup(), ids: Record<string, string> = {}, fixed = randomUUID();
  for (const name of names) await f.db.query("insert into tags(id,user_id,name) values($1,$2,$3)", [T[name], owner, name]);
  await f.db.query("insert into categories(id,user_id,name,type) values($1,$2,'Fixed Expenses','expense')", [fixed, owner]);
  const wallet = (name: string, amount: string, tag_ids: string[], more_rules: unknown[] = []) => ({ kind: "wallet", name, amount, period: "yearly", from_month: from, tag_ids, words: [], category_ids: [f.category], more_rules });
  const budget = (name: string, amount: string, tag_ids: string[], words: string[]) => ({ name, amount, period: "monthly", from_month: from, tag_ids, words });
  const all: Record<string, unknown>[] = [
    wallet("You and Langga", "115000", [trip, T.Entertainment, T.Social], [{ tag_ids: [T.Gift], words: ["Langga"] }, { tag_ids: [T.Others], words: ["ticket"] }]),
    wallet("Family and friends", "30000", [T.Gift]),
    wallet("You", "150000", [T.Health, T.Apparel2, T.Utilities, T.Apartment, T.Others, sports]),
    { ...wallet("Buffer", "100000", []), category_ids: [] },
    budget("Foodpanda", "3000", [], ["foodpanda"]), budget("Eating out", "10000", [food], []),
    budget("Badminton", "5000", [sports], ["queue", "court"]), budget("Gas", "500", [motorcycle], ["shell"]),
  ];
  // Past months take monthly budgets only before wallets exist.
  if (from < f.now) all.reverse();
  for (const values of all) ids[String(values.name)] = await f.save(values);
  return { ...f, ids, fixed, wallet };
}

test("wallet defaults: monthly budgets first, then one wallet, fixed expenses never", async () => {
  const f = await withWallets();
  try {
    const cases: [string, string[], string | null, object?][] = [
      ["Iloilo trip", [trip], "You and Langga"], ["Prime Tickets", [T.Entertainment], "You and Langga"], ["Ticketmaster", [T.Others], "You and Langga"], ["Bus ticket", [T.Transportation], null], ["Traffic ticket", [motorcycle], null],
      ["Derma gift for LANGGA", [T.Gift], "You and Langga"], ["Gift mama", [T.Gift], "Family and friends"],
      ["Trip dinner", [trip, food], "Eating out"], ["Langga birthday cake", [food], "Eating out"], ["Badminton queue", [sports], "Badminton"],
      ["Tour Racket", [sports], "You"], ["Facial", [T.Health], "You"], ["Globe load", [T.Utilities], "You"], ["Bath towels", [T.Apartment], "You"],
      ["Langga allowance", [T.Gift], null, { category_id: f.fixed }], ["PLDT", [T.Utilities], null, { category_id: f.fixed }], ["Rent", [T.Apartment], null, { category_id: f.fixed }],
      ["Grab ride", [T.Transportation], null], ["Motoworld", [motorcycle], null], ["Shell", [motorcycle], "Gas"], ["Untagged", [], null],
    ];
    for (const [name, tags, , more] of cases) await f.add(name, "100", tags, "2027-01-10", more);
    const landed = await f.landed("2027-01");
    for (const [name, , expected] of cases) assert.equal(landed[name], expected, name);
    const s = await f.status("2027-01");
    assert.equal(s.budgets.reduce((n, b) => n + b.spent, 0) + s.outside.spent, cases.length * 10000, "each entry counts once");
    assert.deepEqual(s.budgets.map(b => [b.kind, b.name]).slice(3, 6), [["budget", "Gas"], ["wallet", "You and Langga"], ["wallet", "Family and friends"]], "budgets are listed first");
    assert.deepEqual(s.budgets.filter(handPicked).map(b => b.name), ["Buffer"]);
  } finally { await f.db.close(); }
});

test("a wallet runs January to December, a pick beats every rule, and undo brings it back", async () => {
  const f = await withWallets();
  try {
    await f.add("Old facial", "900", [T.Health], "2026-12-31");
    await f.add("Facial", "3000", [T.Health], "2027-01-01");
    const phone = await f.add("iPhone", "59980", [T.Gift], "2027-03-05");
    const lunch = await f.add("Lunch", "500", [food], "2027-03-06");
    await f.add("Shared hotel", "8000", [trip], "2027-12-31", { attribution: "shared", personal_amount: "4000" });
    const spent = async (month: string) => Object.fromEntries((await f.status(month)).budgets.filter(b => b.spent).map(b => [b.name, b.spent / 100]));
    assert.deepEqual(await spent("2027-02"), { You: 3000 });
    assert.deepEqual(await spent("2027-03"), { "Eating out": 500, "Family and friends": 59980, You: 3000 });
    const amend = (row: typeof phone, budget: string) => f.commit({ action: "amend", id: row.id, expected_revision: row.revision, entry: { ...row.entry, budget } });
    await amend(phone, f.ids.Buffer); await amend(lunch, f.ids["You and Langga"]);
    assert.deepEqual(await spent("2027-03"), { Buffer: 59980, "You and Langga": 500, You: 3000 });
    assert.deepEqual(await spent("2027-12"), { Buffer: 59980, "You and Langga": 4500, You: 3000 });
    assert.deepEqual(await spent("2028-01"), {}, "full again in January");
    // A purchase billed by month keeps its category, so each bill reaches the wallet.
    const chair = await f.add("Chair", "900", [T.Health], "2027-04-01", { account_id: card });
    await f.commit({ action: "create_installments", transaction_id: chair.id, expected_revision: chair.revision, count: 3, first_bill_date: "2027-05-15", first_due_date: "2027-06-01", first_report_month: "2027-05", reporting_basis: "billing" });
    assert.deepEqual([(await spent("2027-04")).You, (await spent("2027-05")).You, (await spent("2027-07")).You], [3000, 3300, 3900]);
    const audit = (await f.db.query<{ id: string }>("select id::text from financial_audit where transaction_id=$1 order by id desc limit 1", [phone.id])).rows[0].id;
    await f.commit({ action: "undo", id: phone.id, expected_audit_id: audit });
    assert.equal((await spent("2027-03"))["Family and friends"], 59980);
  } finally { await f.db.close(); }
});

test("saving wallets: validated, kind fixed, and what a change leaves out stays", async () => {
  const f = await withWallets("2026-01");
  try {
    const read = async (month = f.now) => (await f.status(month)).budgets.find(b => b.name === "You and Langga")!;
    const before = await read(), next = shift(f.now, 1);
    // The Budget page and older callers may not send the new fields.
    await f.save({ id: before.id, name: before.name, amount: "120000", period: "yearly", tag_ids: before.tag_ids, words: [], from_month: next });
    const after = await read(next);
    assert.deepEqual([after.amount, after.kind, after.more_rules, after.category_ids], [12000000, "wallet", before.more_rules, before.category_ids]);
    assert.equal((await read()).amount, 11500000, "this month keeps its amount");
    await f.save({ id: before.id, name: before.name, amount: "120000", period: "yearly", tag_ids: before.tag_ids, words: [], more_rules: [], category_ids: [], from_month: next });
    assert.deepEqual([(await read(next)).more_rules, (await read(next)).category_ids], [[], []], "sending them empty clears them");

    // A field left out comes from the version in force that month, not a later one.
    await f.save({ id: before.id, name: before.name, amount: "121000", period: "yearly", tag_ids: before.tag_ids, words: [], from_month: f.now });
    assert.deepEqual((await read()).more_rules, before.more_rules);

    // A monthly budget can't be added to months the wallets already counted; this month is fine.
    const late = { name: "Clothes", amount: "10", period: "monthly", tag_ids: [T.Apparel2], words: [] };
    await assert.rejects(f.save({ ...late, from_month: shift(f.now, -1) }), /Past months/);
    await f.save({ ...late, from_month: f.now });

    // Deleting a category leaves the wallet editable, and never widens it by itself.
    const gone = randomUUID(), foreignCategory = randomUUID();
    await f.db.query("insert into categories(id,user_id,name,type) values($1,$2,'Hobby','expense'),($3,$4,'Theirs','expense')", [gone, owner, foreignCategory, other]);
    const hobby = await f.save({ ...f.wallet("Hobby", "10", [food]), category_ids: [gone] });
    await f.db.query("delete from categories where id=$1", [gone]);
    await f.save({ id: hobby, name: "Hobby", amount: "20", period: "yearly", tag_ids: [food], words: [], from_month: f.now });
    assert.deepEqual((await f.status(f.now)).budgets.find(b => b.id === hobby)!.category_ids, [gone]);
    await f.db.exec("set role anon;");
    await assert.rejects(f.db.query("select budget_rule_fits('{}','{}','{}','x')"), /permission denied/);
    await f.db.exec("reset role;");

    const good = f.wallet("New", "10", [food]);
    for (const [change, message] of [
      [{ period: "monthly" }, /whole year/], [{ kind: "account" }, /budget or a wallet/], [{ more_rules: [{ tag_ids: [], words: [" "] }] }, /tag or a word/],
      [{ more_rules: [{ tag_ids: [randomUUID()], words: [] }] }, /your tags/], [{ category_ids: [randomUUID()] }, /your categories/], [{ category_ids: [foreignCategory] }, /your categories/], [{ more_rules: [{ tag_ids: [theirs], words: [] }] }, /your tags/], [{ more_rules: Array(11).fill({ tag_ids: [], words: ["x"] }) }, /Too many/],
      [{ kind: "budget", tag_ids: [] }, /tag or type a word/], [{ id: before.id, kind: "budget", from_month: next }, /can’t become/],
    ] as [object, RegExp][]) await assert.rejects(f.save({ ...good, ...change }), message, JSON.stringify(change));
    assert.equal(hasBudgetRule({ kind: "wallet", tag_ids: [], words: [] }), true);
    assert.equal(hasBudgetRule({ tag_ids: [], words: [] }), false);
  } finally { await f.db.close(); }
});

test("API, MCP and widget: wallets sit beside budgets, never among them", async () => {
  const f = await withWallets();
  try {
    const facial = await f.add("Facial", "3000", [T.Health], "2027-01-05");
    const reader = await f.connect(readKey), writer = await f.connect(writeKey), stranger = await f.connect(otherKey);
    const run = async (client: typeof reader, name: string, args: Record<string, unknown>) => {
      const r = await client.callTool({ name, arguments: args }), raw = (r.content as { text: string }[])[0].text;
      return { error: !!r.isError, value: raw.startsWith("{") ? JSON.parse(raw) : { error: raw } };
    };
    const { value } = await run(reader, "finance_budgets", { month: "2027-01" });
    assert.deepEqual(value.budgets.map((b: { name: string }) => b.name), ["Foodpanda", "Eating out", "Badminton", "Gas"]);
    assert.deepEqual(value.yearly_wallets.map((w: { name: string }) => w.name), ["You and Langga", "Family and friends", "You", "Buffer"]);
    const you = value.yearly_wallets[2];
    assert.deepEqual([you.kind, you.spent, you.left, typeof you.left_if_even, you.count], ["wallet", "3000.00", "147000.00", "string", 1]);
    assert.deepEqual((await run(stranger, "finance_budgets", { month: "2027-01" })).value.yearly_wallets, []);
    const commit = async (operation: object) => {
      const p = (await run(writer, "finance_preview", { request_id: randomUUID(), operation })).value;
      return run(writer, "finance_commit", { request_id: p.request_id, operation: p.operation, digest: p.digest });
    };
    assert.equal((await commit({ action: "amend", id: facial.id, expected_revision: facial.revision, entry: { ...facial.entry, budget: f.ids.Buffer } })).error, false);
    assert.deepEqual((await run(reader, "finance_budgets", { month: "2027-01", budget: f.ids.Buffer })).value.entries.map((e: { chosen_by: string }) => e.chosen_by), ["you"]);
    // Changing the buffer, which has no rule, works from what the read returned.
    const buffer = value.yearly_wallets[3];
    assert.equal((await commit({ action: "save_budget", id: buffer.id, kind: "wallet", name: "Buffer", amount: "90000", period: "yearly", from_month: "2027-01", tag_ids: buffer.tag_ids, words: buffer.words })).error, false);
    await reader.close(); await writer.close(); await stranger.close();

    const token = `ft_link_${"9".repeat(64)}`;
    await as(f.db, owner, () => f.db.query("select manage_spending_link('create',$1::jsonb)", [JSON.stringify({ label: "W", scope: "budgets", token_hash: createHash("sha256").update(token).digest("hex") })]));
    await f.db.exec("update spending_budget_versions set from_month='2026-01'; set role anon;");
    const link = (await f.db.query<{ r: { result: { budgets: Record<string, unknown>[] } } }>("select budget_link_status($1) r", [token])).rows[0].r.result;
    await f.db.exec("reset role;");
    assert.deepEqual(link.budgets.find(b => b.name === "Buffer") && Object.keys(link.budgets.find(b => b.name === "Buffer")!).sort(), ["amount", "kind", "name", "period", "spent", "to_check"]);
    assert.doesNotMatch(JSON.stringify(link), /[0-9a-f]{8}-[0-9a-f]{4}|ticket/);
  } finally { await f.db.close(); }
});

test("even spending, big buys and the entry picker", () => {
  const wallet = { id: "w", name: "You", kind: "wallet", period: "yearly", amount: 36500_00, spent: 4000_00, to_check: 0, count: 1, from_month: "2027-01", starts: "2027-01", tag_ids: ["health"], words: [], category_ids: [], more_rules: [] } as SpendingBudget;
  const json = walletJson(wallet, "2027-01", "2027-01-31");
  assert.deepEqual([json.left, json.left_if_even, json.formatted.left_if_even, json.percent_elapsed], ["32500.00", "33400.00", "₱33,400.00", 8]);
  const entry = { id: "e", transaction_id: "t", transaction_month: "2027-01", date: "2027-01-02", description: "Desk", amount: 5000_00, budget_id: "w", choice: "auto", to_check: false } as BudgetEntry;
  const tags = new Map([["health", "Health"], ["trip", "Trip (Total)"]]);
  assert.equal(bigBuy(entry, wallet, tags), true);
  for (const [e, w] of [[{ amount: 4999_99 }, {}], [{ choice: "manual" }, {}], [{ budget_id: "x" }, {}], [{}, { tag_ids: ["trip"] }], [{}, { kind: "budget" }]] as [Partial<BudgetEntry>, Partial<SpendingBudget>][])
    assert.equal(bigBuy({ ...entry, ...e }, { ...wallet, ...w }, tags), false, JSON.stringify([e, w]));
  const month = { month: "2027-01", budgets: [wallet], outside: { spent: 0, to_check: 0, count: 0 }, entries: [entry] };
  assert.deepEqual(budgetChoices(month, { id: "t", budget_mode: "auto", budget_id: null }), { budgets: [{ id: "w", name: "You", kind: "wallet" }], choice: "auto", counts_in: "w" });
  // The entry's own stored pick decides, even when this month's list doesn't show the entry.
  const elsewhere = budgetChoices(month, { id: "other", budget_mode: "manual", budget_id: "gone" });
  assert.deepEqual([elsewhere.choice, elsewhere.counts_in], ["gone", undefined]);
  assert.equal(budgetChoices(month, null).choice, "auto");
  const widget = widgetJson({ month: "2027-01", through: "2027-01-31", budgets: [wallet, { ...wallet, name: "Gas", kind: "budget", period: "monthly" }] });
  assert.deepEqual([widget.budgets.map(b => b.name), widget.yearly_wallets.map(w => [w.name, w.left_if_even])], [["Gas"], [["You", "33400.00"]]]);
  // Before the wallets migration the database sends none of the new fields.
  const { kind, category_ids, more_rules, ...old } = wallet; void kind; void category_ids; void more_rules;
  assert.deepEqual(budgetMonthSchema.parse({ ...month, budgets: [old] }).budgets[0], { ...wallet, kind: "budget" });
});
