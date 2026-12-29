import { test } from "node:test";
import assert from "node:assert/strict";
import { moveToBudget } from "../lib/finance/move-budget";
import type { BudgetEntry } from "../lib/finance/budget-status";
import type { LedgerEntry } from "../lib/finance/core";

const id = "30000000-0000-4000-8000-000000000001", account = "20000000-0000-4000-8000-000000000001", category = "50000000-0000-4000-8000-000000000001";
const budget = "70000000-0000-4000-8000-000000000001";
const target: BudgetEntry = { id, transaction_id: id, transaction_month: "2027-01", date: "2027-01-10", description: "Grips", amount: 10000, budget_id: null, choice: "auto", to_check: true };
const entry = {
  id, revision: 3, account_id: account, tag_ids: [], category_id: category, wallet_id: null, type: "expense", amount: "100.00", description: "Grips",
  date: "2027-01-10", time: null, bill_date: null, paid_date: null, report_month: "2027-01", to_account_id: null, attribution: "personal", personal_amount: "0", review_status: "pending",
} as LedgerEntry;

/** Answers search with `items` and records each committed operation. */
async function withFetch(items: unknown[], run: (sent: { action: string; id: string; expected_revision: number; entry: Record<string, unknown> }[]) => Promise<void>, failure?: string) {
  const sent: never[] = [], real = globalThis.fetch;
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    if (String(url).startsWith("/api/finance/search?month=2027-01")) return Response.json({ items });
    (sent as unknown[]).push(JSON.parse(String(init?.body)).operation);
    return failure ? Response.json({ error: failure }, { status: 409 }) : Response.json({ result: {} });
  }) as typeof fetch;
  try { await run(sent); } finally { globalThis.fetch = real; }
}

test("moving an entry sends the budget and changes nothing else", async () => {
  await withFetch([], async sent => {
    assert.equal(await moveToBudget(target, budget, [entry]), null);
    const { id: entryId, revision, ...rest } = entry;
    assert.deepEqual([sent[0].action, sent[0].id, sent[0].expected_revision], ["amend", entryId, revision]);
    assert.deepEqual(sent[0].entry, { ...rest, budget });
    assert.equal(await moveToBudget(target, "none", [entry]), null);
    assert.equal(sent[1].entry.budget, "none");
  });
});

test("an entry from another month is looked up first, without its read-only columns", async () => {
  const row = { ...entry, amount: 100, personal_amount: 0, user_id: account, created_at: "x", budget_mode: "auto", budget_id: null, is_recurring: false };
  await withFetch([row], async sent => {
    assert.equal(await moveToBudget(target, "auto", []), null);
    assert.equal(sent[0].entry.budget, "auto"); assert.equal(sent[0].entry.amount, "100"); assert.equal("user_id" in sent[0].entry, false);
  });
  await withFetch([], async sent => { assert.match(await moveToBudget(target, "auto", []) ?? "", /changed somewhere else/); assert.equal(sent.length, 0); });
});

test("an entry that can't be saved yet explains why", async () => {
  await withFetch([], async sent => {
    assert.match(await moveToBudget(target, budget, [{ ...entry, category_id: null }]) ?? "", /category/);
    assert.match(await moveToBudget(target, budget, [{ ...entry, description: "" }]) ?? "", /name/);
    assert.equal(sent.length, 0);
  });
  await withFetch([], async () => assert.match(await moveToBudget(target, budget, [entry]) ?? "", /Reload/), "Revision conflict");
});
