import assert from 'node:assert/strict';
import test from 'node:test';
import { loadAllPages } from '../lib/finance/paged';

/** A fake table of `total` rows served in `.range()` pages, recording each request. */
function table(total: number, failAt?: number) {
  const calls: [number, number][] = [];
  const fetch = async (from: number, to: number) => {
    calls.push([from, to]);
    if (failAt === from) return { data: null, error: { message: 'boom' } };
    return { data: Array.from({ length: Math.max(0, Math.min(to, total - 1) - from + 1) }, (_, i) => from + i), error: null };
  };
  return { calls, fetch };
}

test('two full pages and a short page load every row, in order', async () => {
  const t = table(2345);
  const result = await loadAllPages(t.fetch, 20000);
  assert.equal(result.status, 'ok');
  assert.deepEqual(result.status === 'ok' && [result.rows.length, result.rows[0], result.rows[2344]], [2345, 0, 2344]);
  assert.deepEqual(t.calls, [[0, 999], [1000, 1999], [2000, 2999]]);
});

test('an exact multiple of 1,000 asks once more and gets an empty page', async () => {
  const t = table(2000);
  const result = await loadAllPages(t.fetch, 20000);
  assert.equal(result.status === 'ok' && result.rows.length, 2000);
  assert.deepEqual(t.calls, [[0, 999], [1000, 1999], [2000, 2999]]);
  const empty = await loadAllPages(table(0).fetch, 20000);
  assert.deepEqual(empty, { status: 'ok', rows: [] });
});

test('more rows than the ceiling is "too-many", never a partial list; exactly the ceiling is fine', async () => {
  assert.deepEqual(await loadAllPages(table(5001).fetch, 5000), { status: 'too-many' });
  const exact = await loadAllPages(table(5000).fetch, 5000);
  assert.equal(exact.status === 'ok' && exact.rows.length, 5000);
});

test('a page that fails part-way is an error, not the rows so far', async () => {
  assert.deepEqual(await loadAllPages(table(3500, 2000).fetch, 20000), { status: 'error' });
  assert.deepEqual(await loadAllPages(async () => { throw new Error('network'); }, 20000), { status: 'error' });
});
