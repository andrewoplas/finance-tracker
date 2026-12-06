import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { financeRestApi } from '../lib/api/finance-api';
import { apiFixture, remote, keyFor, readKey, writeKey, otherKey, revokedKey, owner, other, bank, foreign } from './fixtures/api-db';

// REST API (/api/v1/app/[action]) over the real migrations, as anon with PostgREST-like claims.
const url = (action: string, query = '') => `${remote}/api/v1/app/${action}${query}`;
const get = (key: string | null, action: string, query = '', extra: Record<string, string> = {}) =>
  new Request(url(action, query), { headers: { ...(key ? { authorization: `Bearer ${key}` } : {}), ...extra } });
const post = (key: string | null, action: string, body: unknown, extra: Record<string, string> = {}) =>
  new Request(url(action), { method: 'POST', headers: { 'content-type': 'application/json', ...(key ? { authorization: `Bearer ${key}` } : {}), ...extra }, body: typeof body === 'string' ? body : JSON.stringify(body) });

test('REST API: owner-scoped reads, read key denied commit, preview -> commit, idempotent retry, cross-owner denial and undo', async () => {
  const f = await apiFixture();
  const api = financeRestApi(f.rpc);
  const call = async (request: Request) => { const response = await api(request, new URL(request.url).pathname.split('/').pop()!); return { status: response.status, body: await response.json() }; };
  try {
    const context = await call(get(readKey, 'context'));
    assert.equal(context.status, 200);
    assert.deepEqual(context.body.accounts.map((a: { id: string }) => a.id), [bank]);
    assert.equal((await call(get(readKey, 'context', `?user_id=${other}`))).status, 400);
    assert.equal((await call(get(readKey, 'search', '?month=2026-10&month=2026-11'))).status, 400);
    assert.equal((await call(get(readKey, 'search', '?month=2026-99'))).status, 400);
    assert.equal((await call(get(readKey, 'nope'))).status, 404);

    const payload = { request_id: randomUUID(), operation: { action: 'create', entries: [{ account_id: bank, category_id: f.category, type: 'expense', amount: '25.10', description: 'Synthetic meal', date: '2026-10-06', report_month: '2026-10', attribution: 'personal', personal_amount: '25.10', review_status: 'pending' }] } };
    const preview = await call(post(readKey, 'preview', payload));
    assert.equal(preview.status, 200); assert.equal(preview.body.persisted, false);
    const commitBody = { ...payload, digest: preview.body.digest };
    const denied = await call(post(readKey, 'commit', commitBody));
    assert.equal(denied.status, 403); assert.match(denied.body.error, /read-only/);
    assert.equal(await f.count('transactions'), 0);
    // The database refuses a read key even if the route's early check were skipped.
    assert.deepEqual((await f.rpc({ p_key: readKey, p_action: 'commit', p_args: { request_id: payload.request_id, operation: payload.operation } })).data, { error: 'write_scope_required' });

    assert.equal((await call(post(writeKey, 'preview', commitBody))).status, 400, 'digest only on commit');
    assert.equal((await call(post(writeKey, 'preview', { ...payload, owner }))).status, 400, 'owner ids rejected');
    assert.equal((await call(post(writeKey, 'commit', { ...commitBody, digest: '0'.repeat(64) }))).status, 409);
    assert.equal((await call(post(writeKey, 'commit', { ...payload }))).status, 409, 'commit needs the preview digest');
    const first = await call(post(writeKey, 'commit', commitBody));
    assert.equal(first.status, 200); assert.equal(first.body.persisted, true);
    assert.equal(await f.balance(bank), 974.9);
    assert.deepEqual(await call(post(writeKey, 'commit', commitBody)), first);
    assert.equal(await f.count('transactions'), 1);

    const search = await call(get(readKey, 'search', '?month=2026-10'));
    assert.equal(search.body.items.length, 1);
    assert.equal((await call(get(otherKey, 'search', '?month=2026-10'))).body.items.length, 0);
    assert.equal((await call(get(readKey, 'report', '?month=2026-10'))).status, 200);

    // Neither owner can use the other's account.
    const wrong = { request_id: randomUUID(), operation: { ...payload.operation, entries: [{ ...payload.operation.entries[0], account_id: foreign }] } };
    const wrongPreview = await call(post(writeKey, 'preview', wrong));
    const wrongCommit = await call(post(writeKey, 'commit', { ...wrong, digest: wrongPreview.body.digest }));
    assert.equal(wrongCommit.status, 422); assert.doesNotMatch(wrongCommit.body.error, /Operation rejected/);
    const theirs = { request_id: randomUUID(), operation: payload.operation };
    const theirPreview = await call(post(otherKey, 'preview', theirs));
    assert.equal((await call(post(otherKey, 'commit', { ...theirs, digest: theirPreview.body.digest }))).status, 422);
    assert.equal(await f.balance(foreign), 1000); assert.equal(await f.balance(bank), 974.9);

    const row = (await f.db.query<{ id: string; audit: string }>('select t.id,a.id::text audit from transactions t join financial_audit a on a.transaction_id=t.id order by a.id desc limit 1')).rows[0];
    assert.equal((await call(get(readKey, 'audit', `?id=${row.id}`))).body.items.length, 1);
    assert.equal((await call(get(otherKey, 'audit', `?id=${row.id}`))).body.items.length, 0);
    const undo = { request_id: randomUUID(), operation: { action: 'undo', id: row.id, expected_audit_id: row.audit } };
    const undoPreview = await call(post(writeKey, 'preview', undo));
    assert.equal((await call(post(writeKey, 'commit', { ...undo, digest: undoPreview.body.digest }))).body.persisted, true);
    assert.equal(await f.balance(bank), 1000);
  } finally { await f.endpoint.close(); await f.db.close(); }
});

test('REST API fails closed: missing, wrong, revoked, expired keys, hostile Origin, body limit', async () => {
  const f = await apiFixture();
  const api = financeRestApi(f.rpc);
  try {
    for (const [request, status] of [
      [get(null, 'context'), 401],
      [get(keyFor('e'), 'context'), 401],
      [new Request(url('context'), { headers: { authorization: `Bearer ft_quick_${'a'.repeat(64)}` } }), 401],
      [get(revokedKey, 'context'), 401],
      [get(writeKey, 'context', '', { origin: 'https://evil.example' }), 403],
      [post(writeKey, 'preview', 'x'.repeat(100001)), 413],
      [post(writeKey, 'preview', '{', {}), 400],
      [new Request(url('preview'), { method: 'PUT', headers: { authorization: `Bearer ${writeKey}` } }), 405],
    ] as const) {
      const response = await api(request, new URL(request.url).pathname.split('/').pop()!);
      assert.equal(response.status, status, `${request.method} ${status}`);
      if (status === 401) assert.equal(response.headers.get('www-authenticate'), 'Bearer');
    }
    await f.db.query("update api_keys set expires_at=now()-interval '1 second' where id=$1", [f.ids.read]);
    assert.equal((await api(get(readKey, 'context'), 'context')).status, 401);
  } finally { await f.endpoint.close(); await f.db.close(); }
});

test('REST creates income and credits the account only once after approval', async () => {
  const f = await apiFixture();
  const api = financeRestApi(f.rpc);
  try {
    const entry = { type: 'income', description: 'Synthetic salary', amount: '350.50', account_id: bank, date: '2026-12-07', report_month: '2026-12' };
    const payload = { request_id: randomUUID(), operation: { action: 'create', entries: [entry] } };
    const previewResponse = await api(post(writeKey, 'preview', payload), 'preview');
    assert.equal(previewResponse.status, 200);
    const { request_id, operation, digest, persisted } = await previewResponse.json();
    assert.equal(persisted, false);
    assert.equal(await f.count('transactions'), 0);

    const commit = { request_id, operation, digest };
    const save = () => api(post(writeKey, 'commit', commit), 'commit');
    const first = await save();
    assert.equal(first.status, 200);
    const receipt = await first.json();
    assert.equal(receipt.persisted, true);
    assert.deepEqual(await (await save()).json(), receipt);
    assert.equal(await f.balance(bank), 1350.50);
    const rows = await f.db.query('select type, description from transactions');
    assert.deepEqual(rows.rows, [{ type: 'income', description: 'Synthetic salary' }]);
  } finally { await f.endpoint.close(); await f.db.close(); }
});
