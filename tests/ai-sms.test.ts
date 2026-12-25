import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { makeSmsHandler, State, Parser } from '../lib/finance/ai-sms/http';
import { InputError } from '../lib/finance/sms/http';
import OpenAI from 'openai';
import { Purchase, correctYearRollover, validPurchase, parseWithOpenAI } from '../lib/finance/ai-sms/parser';

const purchase: Purchase = { kind: 'purchase', merchant: 'Synthetic Shop', amount: '12.30', currency: 'PHP', last4: '9999', date: '2026-10-10', time: '13:00' };
const input = { sms: 'Approved PHP12.30 at Synthetic Shop on 10/10 1:00PM using card xxxx9999.', received_at: '2026-10-10T13:01:00+08:00' };
const token = 'synthetic-test-worker-token-32-characters';
function request(id: string, body: { sms: string; received_at?: string } = input, authorization = `Bearer ${token}`) {
  return new Request('http://localhost/api/v1/card-notifications', { method: 'POST', headers: { Authorization: authorization, 'Content-Type': 'application/json', 'Idempotency-Key': id }, body: JSON.stringify(body) });
}
async function fixture(run: (dir: string) => Promise<void>) {
  const dir = await mkdtemp(join(tmpdir(), 'sms-worker-test-'));
  try { await run(dir); } finally { await rm(dir, { recursive: true, force: true }); }
}
const config = (dir: string) => ({ token, stateDir: dir, cards: { '9999': { account: 'Test Card', category: 'Spending' } }, financeOrigin: 'https://example.invalid', financeToken: 'ft_quick_' + 'a'.repeat(64) });

// Shared mock store survives new handler instances, like the database store.
const stores = new Map<string, Map<string, { hash: string; lease: string | null; state: State }>>();
function makeSmsWorker(settings: ReturnType<typeof config>, parse: Parser, fetcher: typeof fetch = fetch) {
  const records = stores.get(settings.stateDir) || new Map();
  stores.set(settings.stateDir, records);
  return makeSmsHandler(settings, parse, async (action, id, hash, lease, state = {}) => {
    let record = records.get(id);
    if (record && record.hash !== hash) throw new InputError(409, 'idempotency_conflict');
    if (action === 'claim') {
      if (record?.state.response) return structuredClone(record.state);
      if (record?.lease) throw new InputError(429, 'busy');
      record ||= { hash, lease: null, state: {} };
      record.lease = lease; records.set(id, record);
      return structuredClone(record.state);
    }
    if (record?.lease !== lease) throw new InputError(409, 'lease_lost');
    if (action === 'release') record.lease = null;
    else record.state = structuredClone(state);
    return structuredClone(record.state);
  }, async request => fetcher(request.url, { method: request.method, headers: request.headers, body: await request.text() }));
}

test('auth and malformed input never invoke AI or Finance', async () => fixture(async dir => {
  let calls = 0;
  const handler = makeSmsWorker(config(dir), async () => { calls++; return purchase; });
  assert.equal((await handler(request(randomUUID(), input, 'Bearer wrong'))).status, 401);
  assert.equal((await handler(request(randomUUID(), { sms: '', received_at: 'bad' }))).status, 400);
  assert.equal(calls, 0);
}));

test('unsupported, ambiguous and unmapped purchases never save', async () => fixture(async dir => {
  let calls = 0;
  for (const p of [{ ...purchase, kind: 'unsupported' as const }, { ...purchase, date: null }, { ...purchase, last4: '1234' }]) {
    const handler = makeSmsWorker(config(dir), async () => p, async () => { calls++; throw new Error('unexpected'); });
    const response = await handler(request(randomUUID()));
    assert.ok([200, 422].includes(response.status));
    assert.equal((await response.json()).persisted, false);
  }
  assert.equal(calls, 0);
}));

test('confirmed save replays from stored receipt; altered request conflicts', async () => fixture(async dir => {
  let parsed = 0, committed = 0;
  const fetcher: typeof fetch = async (_url, init) => {
    const body = JSON.parse(String(init?.body));
    if (body.action === 'preview') return Response.json({ request_id: id, persisted: false, date: purchase.date, digest: 'b'.repeat(64), entry: { amount: '12.30', date: purchase.date, time: '13:00' }, summary: { account: 'Test Card', category: 'Spending' } });
    committed++;
    return Response.json({ id: randomUUID(), transaction_id: transactionId, status: 'recorded', persisted: true, duplicate: false });
  };
  const id = randomUUID(), transactionId = randomUUID();
  let handler = makeSmsWorker(config(dir), async () => { parsed++; return purchase; }, fetcher);
  assert.equal((await handler(request(id))).status, 201);
  handler = makeSmsWorker(config(dir), async () => { throw new Error('must not reparse'); }, fetcher);
  const result = await (await handler(request(id))).json();
  assert.equal(result.transaction_id, transactionId);
  assert.equal((await handler(request(id, { ...input, sms: 'changed' }))).status, 409);
  assert.equal(parsed, 1); assert.equal(committed, 1);
}));

test('unknown commit outcome retains identical payload across restart', async () => fixture(async dir => {
  const id = randomUUID();
  const bodies: string[] = [];
  const fetcher: typeof fetch = async (_url, init) => {
    const body = JSON.parse(String(init?.body));
    if (body.action === 'preview') return Response.json({ request_id: id, persisted: false, date: purchase.date, digest: 'b'.repeat(64), entry: { amount: '12.30', date: purchase.date, time: '13:00:00' }, summary: { account: 'Test Card', category: 'Spending' } });
    bodies.push(String(init?.body));
    if (bodies.length === 1) throw new Error('timeout after upstream save');
    return Response.json({ id: randomUUID(), transaction_id: randomUUID(), status: 'recorded', persisted: true, duplicate: true });
  };
  let handler = makeSmsWorker(config(dir), async () => purchase, fetcher);
  assert.equal((await handler(request(id))).status, 503);
  handler = makeSmsWorker(config(dir), async () => { throw new Error('unexpected reparse'); }, fetcher);
  assert.equal((await handler(request(id))).status, 200);
  assert.equal(bodies.length, 2); assert.equal(bodies[0], bodies[1]);
}));

test('preview reinterpretation prevents a commit', async () => fixture(async dir => {
  let commits = 0;
  const handler = makeSmsWorker(config(dir), async () => purchase, async (_url, init) => {
    const body = JSON.parse(String(init?.body));
    if (body.action === 'commit') commits++;
    return Response.json({ persisted: false, entry: { amount: '999.00' } });
  });
  assert.equal((await handler(request(randomUUID()))).status, 422);
  assert.equal(commits, 0);
}));

test('a leased request rejects concurrent retries before another parse', async () => fixture(async dir => {
  let release!: () => void;
  let entered!: () => void;
  const started = new Promise<void>(r => { entered = r; });
  const wait = new Promise<void>(r => { release = r; });
  const handler = makeSmsWorker(config(dir), async () => { entered(); await wait; return { ...purchase, kind: 'unsupported' }; });
  const id = randomUUID();
  const first = handler(request(id));
  await started;
  assert.equal((await handler(request(id))).status, 429);
  release(); await first;
}));

test('date/time, currency, and exact positive amount are checked outside AI', () => {
  assert.equal(validPurchase(purchase, input), true);
  assert.equal(validPurchase(purchase, { sms: input.sms }), true);
  assert.equal(validPurchase({ ...purchase, date: '2026-10-09' }, { ...input, received_at: '2026-10-14T13:01:00+08:00' }), false);
  assert.equal(validPurchase({ ...purchase, time: null }, input), false);
  assert.equal(validPurchase({ ...purchase, currency: 'USD' }, input), false);
  assert.equal(validPurchase({ ...purchase, amount: '0.00' }, input), false);
  assert.equal(validPurchase({ ...purchase, merchant: 'Invented merchant' }, input), false);
  assert.equal(validPurchase({ ...purchase, amount: '777.00' }, input), false);
  assert.equal(validPurchase({ ...purchase, last4: '1111' }, input), false);
});

test('OpenAI uses the cheap model and strict bounded output; incomplete and conflicting classifications fail closed', async () => {
  let output: unknown = purchase, status = 'completed';
  const client = { responses: { create: async (body: Record<string, unknown>) => {
    assert.equal(body.model, 'gpt-6-luna');
    const sent = JSON.parse(body.input as string);
    assert.equal(sent.current_year, new Intl.DateTimeFormat('en', { timeZone: 'Asia/Manila', year: 'numeric' }).format(new Date()));
    assert.equal(body.store, false); assert.equal(body.max_output_tokens, 1000);
    assert.deepEqual(body.reasoning, { effort: 'none' });
    assert.equal(body.tools, undefined);
    const text = body.text as { format: { strict: boolean } };
    assert.equal(text.format.strict, true);
    return { status, output_text: JSON.stringify(output) };
  } } } as unknown as OpenAI;
  assert.deepEqual(await parseWithOpenAI(input, client), purchase);
  assert.deepEqual(await parseWithOpenAI({ sms: input.sms }, client), purchase);
  output = { ...purchase, kind: 'unsupported' };
  await assert.rejects(parseWithOpenAI(input, client), /ai_classification_conflict/);
  status = 'incomplete';
  await assert.rejects(parseWithOpenAI(input, client), /ai_unavailable/);
});

test('SMS-only request saves and retries without a receipt timestamp', async () => fixture(async dir => {
  const id = randomUUID();
  let parsed = 0, committed = 0;
  const handler = makeSmsWorker(config(dir), async incoming => {
    assert.equal(incoming.received_at, undefined);
    parsed++; return purchase;
  }, async (_url, init) => {
    const body = JSON.parse(String(init?.body));
    if (body.action === 'preview') { assert.equal(body.text.startsWith('description:"Synthetic Shop" '), true); return Response.json({ request_id: id, persisted: false, date: purchase.date, digest: 'b'.repeat(64), entry: { amount: purchase.amount, date: purchase.date, time: purchase.time }, summary: { account: 'Test Card', category: 'Spending' } }); }
    committed++;
    return Response.json({ id: randomUUID(), transaction_id: randomUUID(), status: 'recorded', persisted: true, duplicate: false });
  });
  const body = { sms: input.sms };
  assert.equal((await handler(request(id, body))).status, 201);
  assert.equal((await (await handler(request(id, body))).json()).duplicate, true);
  assert.equal(parsed, 1); assert.equal(committed, 1);
}));

function automaticRequest(body: { sms: string; received_at?: string }) {
  const req = request(randomUUID(), body);
  req.headers.delete('Idempotency-Key');
  return req;
}

test('server-generated IDs replay saves and preserve uncertain commits across handler restarts', async () => fixture(async dir => {
  let parsed = 0, id = '', failCommit = true;
  const commits: string[] = [];
  const fetcher: typeof fetch = async (_url, init) => {
    const forwardedId = new Headers(init?.headers).get('Idempotency-Key')!;
    assert.equal(z.uuid().safeParse(forwardedId).success, true);
    if (id) assert.equal(forwardedId, id);
    id = forwardedId;
    const body = JSON.parse(String(init?.body));
    if (body.action === 'preview') return Response.json({ request_id: id, persisted: false, date: purchase.date, digest: 'b'.repeat(64), entry: { amount: purchase.amount, date: purchase.date, time: purchase.time }, summary: { account: 'Test Card', category: 'Spending' } });
    commits.push(String(init?.body));
    if (failCommit) { failCommit = false; throw new Error('unknown commit outcome'); }
    return Response.json({ id: randomUUID(), transaction_id: randomUUID(), status: 'recorded', persisted: true, duplicate: true });
  };
  const body = { sms: input.sms };
  let handler = makeSmsWorker(config(dir), async () => { parsed++; return purchase; }, fetcher);
  assert.equal((await handler(automaticRequest(body))).status, 503);
  handler = makeSmsWorker(config(dir), async () => { throw new Error('must not reparse'); }, fetcher);
  assert.equal((await handler(automaticRequest(body))).status, 200);
  assert.equal((await (await handler(automaticRequest(body))).json()).duplicate, true);
  assert.equal(commits.length, 2); assert.equal(commits[0], commits[1]); assert.equal(parsed, 1);
  // Same SMS with changed optional context must not silently create a new save.
  assert.equal((await handler(automaticRequest(input))).status, 409);
}));

test('different SMS texts get separate automatic IDs; invalid supplied IDs never parse', async () => fixture(async dir => {
  let parsed = 0;
  const handler = makeSmsWorker(config(dir), async () => { parsed++; return { kind: 'unsupported', merchant: null, amount: null, currency: null, last4: null, date: null, time: null }; });
  for (const sms of ['Promo one', 'Promo two']) {
    assert.equal((await handler(automaticRequest({ sms }))).status, 200);
    assert.equal((await (await handler(automaticRequest({ sms }))).json()).duplicate, true);
  }
  const malformed = automaticRequest({ sms: 'Promo three' });
  malformed.headers.set('Idempotency-Key', 'not-a-uuid');
  assert.equal((await handler(malformed)).status, 400);
  assert.equal(parsed, 2);
}));

test('RCBC cafe purchase with a branch number and security footer passes independent validation', () => {
  const sms = "Your transaction at WORKPLACE CAFE RAMOS 2 on 10/11 6:14PM for PHP655.00 using your Card ending in xxxx2004 is approved. If you don't recognize this transaction, call 0288881888 immediately. You can also lock your Card using the RCBC Pulz app to prevent unauthorized transactions.";
  const extracted: Purchase = { kind: 'purchase', merchant: 'WORKPLACE CAFE RAMOS 2', amount: '655.00', currency: 'PHP', last4: '2004', date: '2026-10-11', time: '18:14' };
  assert.equal(validPurchase(extracted, { sms }), true);
});

test('a year-end purchase handled after midnight keeps the year it happened in', () => {
  const now = Date.parse('2027-01-01T00:05:00+08:00');
  const sms = 'Approved PHP12.30 at Synthetic Shop on 12/31 11:50PM using card xxxx9999.';
  const parsed: Purchase = { ...purchase, date: '2027-12-31', time: '23:50' };
  assert.equal(correctYearRollover(parsed, { sms }, now).date, '2026-12-31');
  assert.equal(correctYearRollover(parsed, { sms, received_at: '2026-12-31T23:51:00+08:00' }, now).date, '2026-12-31');
  assert.equal(correctYearRollover({ ...parsed, date: '2027-01-01', time: '00:02' }, { sms }, now).date, '2027-01-01');
});

test('other future dates and stated years are left for review, never moved back', () => {
  const now = Date.parse('2026-10-11T12:00:00+08:00');
  const future: Purchase = { ...purchase, date: '2026-11-10' };
  assert.equal(correctYearRollover(future, { sms: input.sms }, now), future);
  const newYear = Date.parse('2027-01-01T00:05:00+08:00');
  const stated: Purchase = { ...purchase, date: '2027-12-31', time: '23:50' };
  for (const date of ['12/31/2027', '12/31/27', '31/12/2027', '12 / 31 / 2027', '2027-12-31', '2027/12/31', '31-Dec-2027', '31-DEC-27',
    '31 Dec 27', '31 Dec 2027', "Dec 31 '27", 'Dec 31, 2027', 'Dec 31st, 2027', '31st of December 2027', '31.12.2027', '12-31-27', '12/31 (2027)', '31–12–2027', '12/31, year 2027']) {
    assert.equal(correctYearRollover(stated, { sms: `Approved PHP12.30 at Synthetic Shop on ${date} 11:50PM using card xxxx9999.` }, newYear), stated, date);
  }
});

test('a shop name, amount or time that looks like a year does not block the correction', () => {
  const now = Date.parse('2027-01-01T00:05:00+08:00');
  for (const merchant of ['7 ELEVEN 2027', 'STORE 12 2027', 'KM 24 STORE 1234', 'JOLLIBEE 4 2024', 'SM 12-31-27', 'SHOP 2027']) {
    const sms = `Your transaction at ${merchant} on 12/31 11:50PM for PHP2027.00 using your Card ending in xxxx2027 is approved.`;
    const parsed: Purchase = { ...purchase, merchant, amount: '2027.00', last4: '2027', date: '2027-12-31', time: '23:50' };
    assert.equal(correctYearRollover(parsed, { sms }, now).date, '2026-12-31', merchant);
  }
  for (const [amount, shown] of [['1231.27', '1,231.27'], ['1231.27', '1231.27'], ['27.50', '27.50'], ['2027.00', '2,027.00']]) {
    const parsed: Purchase = { ...purchase, amount, date: '2027-12-31', time: '23:50' };
    assert.equal(correctYearRollover(parsed, { sms: `Synthetic Shop on 12/31 ${shown} PHP using card xxxx2027.` }, now).date, '2026-12-31', shown);
  }
  assert.equal(correctYearRollover({ ...purchase, date: '2027-12-31', time: '23:50' }, { sms: 'Approved PHP12.30 at Synthetic Shop on 12/31 11:50PM 2027.' }, now).date, '2027-12-31');
  // The day can equal the two-digit year.
  const day: Purchase = { ...purchase, date: '2029-12-29', time: '13:00' };
  assert.equal(correctYearRollover(day, { sms: 'Approved PHP12.30 at Synthetic Shop on 12/29 1:00PM.' }, Date.parse('2029-01-01T00:05:00+08:00')).date, '2028-12-29');
});

test('the handler checkpoints and forwards the corrected year', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2027-01-01T00:05:00+08:00') });
  await fixture(async dir => {
    const texts: string[] = [];
    const handler = makeSmsWorker(config(dir), async () => ({ ...purchase, date: '2027-12-31', time: '23:50' }), async (_url, init) => {
      texts.push(JSON.parse(String(init?.body)).text);
      return Response.json({ error: 'stop after preview' }, { status: 422 });
    });
    await handler(request(randomUUID(), { sms: 'Approved PHP12.30 at Synthetic Shop on 12/31 11:50PM using card xxxx9999.', received_at: '2026-12-31T23:51:00+08:00' }));
    assert.equal(texts.length, 1);
    assert.ok(texts[0].includes(' 2026-12-31 '));
  });
});
