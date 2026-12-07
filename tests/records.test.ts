import assert from 'node:assert/strict';
import test from 'node:test';
import { applyRecord, recordInput } from '../lib/finance/records';

const owner = '10000000-0000-4000-8000-000000000001';
const other = '10000000-0000-4000-8000-000000000002';
const cat = '30000000-0000-4000-8000-000000000001';

/** Records every builder call so tests can assert scoping and payloads. */
function fakeDb(opts: { count?: number; rows?: { id: string }[]; error?: { code: string; message: string }; errorOn?: string } = {}) {
  const calls: { table: string; method: string; args: unknown[] }[] = [];
  const from = (table: string) => {
    const failing = opts.error && (!opts.errorOn || opts.errorOn === table);
    const result = { data: failing ? null : opts.rows ?? [{ id: 'row-1' }], error: failing ? opts.error : null, count: opts.count ?? 1 };
    const chain: Record<string, unknown> = {};
    for (const method of ['insert', 'upsert', 'update', 'delete', 'select', 'eq']) {
      chain[method] = (...args: unknown[]) => { calls.push({ table, method, args }); return chain; };
    }
    chain.then = (resolve: (value: unknown) => unknown) => Promise.resolve(result).then(resolve);
    return chain;
  };
  return { db: { from } as never, calls };
}

test('record input keeps money as exact decimal strings and rejects loose numbers', () => {
  assert.equal(recordInput.safeParse({ op: 'budget.create', category_id: cat, amount: '1250.50', period: 'monthly' }).success, true);
  for (const amount of ['1,250', '12.345', '-5', '0', 'abc', 1250]) {
    assert.equal(recordInput.safeParse({ op: 'budget.create', category_id: cat, amount, period: 'monthly' }).success, false, String(amount));
  }
  assert.equal(recordInput.safeParse({ op: 'account.create', name: 'Card', type: 'credit-card', opening_balance: '-1500.25' }).success, true);
  assert.equal(recordInput.safeParse({ op: 'account.create', name: 'Card', type: 'credit-card', opening_balance: null, user_id: other }).success, false, 'owner cannot be supplied');
  assert.equal(recordInput.safeParse({ op: 'recurring.create', account_id: cat, category_id: cat, type: 'transfer', amount: '10', description: null, frequency: 'monthly', next_date: '2026-12-31' }).success, false, 'no recurring transfers');
  assert.equal(recordInput.safeParse({ op: 'recurring.create', account_id: cat, category_id: null, type: 'expense', amount: '10', description: null, frequency: 'monthly', next_date: '2026-12-31' }).success, false, 'expense needs a category');
});

test('writes are owner-scoped and send the exact amount string', async () => {
  const { db, calls } = fakeDb();
  const input = recordInput.parse({ op: 'budget.create', category_id: cat, amount: '1250.50', period: 'monthly' });
  assert.deepEqual((await applyRecord(db, owner, input)).body, { saved: true, id: 'row-1' });
  assert.deepEqual(calls.find(c => c.method === 'eq' && c.table === 'categories')?.args, ['id', cat]);
  assert.ok(calls.some(c => c.table === 'categories' && c.method === 'eq' && c.args[0] === 'user_id' && c.args[1] === owner));
  const insert = calls.find(c => c.method === 'insert')!;
  assert.deepEqual(insert.args[0], { user_id: owner, category_id: cat, period: 'monthly', amount: '1250.50' });

  const del = fakeDb();
  await applyRecord(del.db, owner, recordInput.parse({ op: 'account.delete', id: cat }));
  assert.ok(del.calls.some(c => c.method === 'eq' && c.args[0] === 'user_id' && c.args[1] === owner));
});

test('foreign references, missing rows and unique names are rejected', async () => {
  const foreign = fakeDb({ count: 0 });
  const result = await applyRecord(foreign.db, owner, recordInput.parse({ op: 'budget.create', category_id: cat, amount: '10', period: 'monthly' }));
  assert.equal(result.status, 422);
  assert.ok(!foreign.calls.some(c => c.method === 'insert'));
  assert.equal((await applyRecord(fakeDb({ rows: [] }).db, owner, recordInput.parse({ op: 'budget.delete', id: cat }))).status, 404);
  const dup = await applyRecord(fakeDb({ error: { code: '23505', message: 'duplicate' } }).db, owner, recordInput.parse({ op: 'tag.create', name: 'Food' }));
  assert.deepEqual(dup.body, { error: 'That name is already used' });
});

const tag = '40000000-0000-4000-8000-000000000001';

test('tag budgets: exact amounts, owner-checked tag, upsert per owner and tag, owner-scoped removal', async () => {
  assert.equal(recordInput.safeParse({ op: 'tagBudget.set', tag_id: tag, amount: '8000' }).success, true);
  for (const amount of ['0', '-1', '1,000', '12.345', 8000, '10000000000']) {
    assert.equal(recordInput.safeParse({ op: 'tagBudget.set', tag_id: tag, amount }).success, false, String(amount));
  }
  assert.equal(recordInput.safeParse({ op: 'tagBudget.set', tag_id: tag, amount: '1', user_id: other }).success, false, 'owner cannot be supplied');
  assert.equal(recordInput.safeParse({ op: 'tagBudget.remove', tag_id: 'not-a-uuid' }).success, false);

  const { db, calls } = fakeDb();
  assert.deepEqual((await applyRecord(db, owner, recordInput.parse({ op: 'tagBudget.set', tag_id: tag, amount: '1250.50' }))).body, { saved: true, id: 'row-1' });
  assert.ok(calls.some(c => c.table === 'tags' && c.method === 'eq' && c.args[0] === 'id' && c.args[1] === tag));
  assert.ok(calls.some(c => c.table === 'tags' && c.method === 'eq' && c.args[0] === 'user_id' && c.args[1] === owner));
  const upsert = calls.find(c => c.method === 'upsert')!;
  assert.equal(upsert.table, 'tag_budgets');
  assert.deepEqual(upsert.args, [{ user_id: owner, tag_id: tag, amount: '1250.50' }, { onConflict: 'user_id,tag_id' }]);

  const foreign = fakeDb({ count: 0 });
  assert.equal((await applyRecord(foreign.db, owner, recordInput.parse({ op: 'tagBudget.set', tag_id: tag, amount: '10' }))).status, 422);
  assert.ok(!foreign.calls.some(c => c.method === 'upsert'));

  const removal = fakeDb();
  await applyRecord(removal.db, owner, recordInput.parse({ op: 'tagBudget.remove', tag_id: tag }));
  assert.ok(removal.calls.some(c => c.table === 'tag_budgets' && c.method === 'delete'));
  assert.ok(removal.calls.some(c => c.method === 'eq' && c.args[0] === 'tag_id' && c.args[1] === tag));
  assert.ok(removal.calls.some(c => c.method === 'eq' && c.args[0] === 'user_id' && c.args[1] === owner));
  assert.equal((await applyRecord(fakeDb({ rows: [] }).db, owner, recordInput.parse({ op: 'tagBudget.remove', tag_id: tag }))).status, 404);
});

test('tag budget writes return a plain message before the table exists', async () => {
  const missing = { code: 'PGRST205', message: "Could not find the table 'public.tag_budgets' in the schema cache" };
  for (const input of [{ op: 'tagBudget.set', tag_id: tag, amount: '10' }, { op: 'tagBudget.remove', tag_id: tag }]) {
    const result = await applyRecord(fakeDb({ error: missing, errorOn: 'tag_budgets' }).db, owner, recordInput.parse(input));
    assert.deepEqual(result, { status: 503, body: { error: 'Budgets need a one-time database update before they can be saved.' } });
  }
});
