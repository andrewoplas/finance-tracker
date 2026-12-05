import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { financeMcp } from '../lib/mcp/finance-server';
import { financialOperation } from '../lib/finance/operation-service';
import { remoteFinanceMcp, type McpKeyRpc } from '../lib/mcp/remote-finance';
const origin = 'http://127.0.0.1:4317';
const owner = '10000000-0000-4000-8000-000000000001';
const other = '10000000-0000-4000-8000-000000000002';
const bank = '20000000-0000-4000-8000-000000000001';
const foreign = '20000000-0000-4000-8000-000000000002';
test('MCP modern discovery and legacy initialization use validated operations with owner, retry and undo guarantees', async () => {
  const db = new PGlite();
  await db.exec(`create schema auth;create table auth.users(id uuid primary key,raw_user_meta_data jsonb);create role authenticated;create function auth.uid() returns uuid language sql as $$select nullif(current_setting('test.uid',true),'')::uuid$$;`);
  for (const name of ['001_initial_schema','002_add_wallets','003_ledger_integrity','004_financial_operations','005_rebuildable_balances','006_financial_workflows']) await db.exec(await readFile(`supabase/migrations/${name}.sql`,'utf8'));
  await db.exec(`insert into auth.users values('${owner}','{}'),('${other}','{}'); select set_config('test.uid','${owner}',false); insert into accounts(id,user_id,name,type,balance) values('${bank}','${owner}','Synthetic bank','bank',1000),('${foreign}','${other}','Other','bank',1000);`);
  const category = randomUUID();
  await db.query("insert into categories(id,user_id,name,type) values($1,$2,'Food','expense')",[category,owner]);
  let valid = true;
  const endpoint = financeMcp({enabled:true,origin,authenticate: async()=>valid,dispatch:async(request,action)=>{
    if(action==='context')return Response.json({currency:'PHP',owner});
    if(action!=='commit'&&action!=='preview')return Response.json({error:'unavailable'},{status:503});
    return financialOperation(action,await request.json(),request.headers.get('x-finance-preview'),async args=>{
      try { const r = await db.query<{result:unknown}>('select commit_financial_operation($1,$2::jsonb) result',[args.request_id,JSON.stringify(args.operation)]);return {data:r.rows[0].result,error:null}; }
      catch(e){return {data:null,error:{code:'P0001',message:e instanceof Error?e.message:'Rejected'}};}
    });
  }});
  const connect = async(mode:'auto'|'legacy')=>{
    const client = new Client({name:'synthetic-test',version:'1'},{versionNegotiation:{mode}});
    await client.connect(new StreamableHTTPClientTransport(new URL(`${origin}/api/mcp`),{requestInit:{headers:{origin}},fetch:async(input,init)=>endpoint.fetch(new Request(input,init))}));return client;
  };
  const client=await connect('auto');
  try {
    assert.equal(client.getProtocolEra(),'modern');
    const tools=await client.listTools();assert.equal(tools.tools.length,6);
    assert.ok(tools.tools.find(t=>t.name==='finance_commit')?.inputSchema);
    const call=async(name:string,args:Record<string,unknown>)=>client.callTool({name,arguments:args});
    const parse=(r:Awaited<ReturnType<typeof call>>)=>JSON.parse((r.content as {text:string}[])[0].text);
    const payload={request_id:randomUUID(),operation:{action:'create',entries:[{account_id:bank,category_id:category,type:'expense',amount:'25.10',description:'Synthetic meal',date:'2026-10-06',report_month:'2026-10',attribution:'personal',personal_amount:'25.10',review_status:'pending'}]}};
    const preview=parse(await call('finance_preview',payload));assert.equal(preview.persisted,false);
    const args={...payload,digest:preview.digest};
    assert.equal((await call('finance_commit',{...args,digest:'0'.repeat(64)})).isError,true);
    const first=parse(await call('finance_commit',args));assert.equal(first.persisted,true);
    assert.equal(Number((await db.query<{balance:string}>(`select balance from accounts where id='${bank}'`)).rows[0].balance),974.9);
    assert.deepEqual(parse(await call('finance_commit',args)),first);
    assert.equal((await db.query<{n:number}>('select count(*)::int n from transactions')).rows[0].n,1);
    const wrong={...payload,request_id:randomUUID(),operation:{...payload.operation,entries:[{...payload.operation.entries[0],account_id:foreign}]}};
    const wrongPreview=parse(await call('finance_preview',wrong));assert.equal((await call('finance_commit',{...wrong,digest:wrongPreview.digest})).isError,true);
    const row=(await db.query<{id:string;audit:string}>('select t.id,a.id::text audit from transactions t join financial_audit a on a.transaction_id=t.id order by a.id desc limit 1')).rows[0];
    const undo={request_id:randomUUID(),operation:{action:'undo',id:row.id,expected_audit_id:row.audit}};
    const up=parse(await call('finance_preview',undo));assert.equal(parse(await call('finance_commit',{...undo,digest:up.digest})).persisted,true);
    assert.equal(Number((await db.query<{balance:string}>(`select balance from accounts where id='${bank}'`)).rows[0].balance),1000);
    assert.equal((await call('finance_context',{user_id:other})).isError,true);
    assert.equal((await call('finance_search',{month:'2026-99'})).isError,true);
    assert.equal((await call('finance_report',{month:'2026-10'})).isError,true);
    await assert.rejects(()=>call('not_a_tool',{}));
    const badJson = await endpoint.fetch(new Request(`${origin}/api/mcp`,{method:'POST',headers:{origin,'content-type':'application/json',accept:'application/json, text/event-stream'},body:'{'}));
    assert.equal(badJson.status,400);
    assert.equal((await endpoint.fetch(new Request(`${origin}/api/mcp`,{method:'DELETE',headers:{origin}}))).status,405);
    const legacy=await connect('legacy');assert.equal(legacy.getProtocolEra(),'legacy');assert.equal((await legacy.listTools()).tools.length,6);await legacy.close();
    valid=false;await assert.rejects(()=>client.listTools());
  } finally {await client.close();await endpoint.close();await db.close();}
});
test('MCP fails closed for disabled, missing/revoked/unavailable auth and hostile origins',async()=>{
 const req=(headers:Record<string,string>={origin})=>new Request(`${origin}/api/mcp`,{method:'POST',headers:{'content-type':'application/json',...headers},body:'{}'});
 for(const [enabled,authenticate,headers,status] of [
  [false,async()=>true,{origin},404],
  [true,async()=>false,{origin},401],
  [true,async()=>{throw Error('auth offline')},{origin},503],
  [true,async()=>true,{origin:'https://evil.example'},403],
  [true,async()=>true,{},403],
  [true,async()=>true,{origin,authorization:'Bearer not-accepted'},401],
 ] as const){let called=false;const server=financeMcp({enabled,origin,authenticate,dispatch:async()=>{called=true;return Response.json({});}});assert.equal((await server.fetch(req(headers))).status,status);assert.equal(called,false);await server.close();}
});

// Remote bearer mode: real migrations, anon role with PostgREST-like claims, official client.
const remote = 'https://finance.example';
const keyFor = (c: string) => `ft_mcp_${c.repeat(64)}`;
const readKey = keyFor('a'), writeKey = keyFor('b'), otherKey = keyFor('c'), revokedKey = keyFor('d');
const supabaseUid = `create function auth.uid() returns uuid language sql stable as $$select coalesce(nullif(current_setting('request.jwt.claim.sub',true),''),(nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'sub'))::uuid$$;`;
async function remoteFixture() {
  const db = new PGlite();
  await db.exec(`create schema auth;create table auth.users(id uuid primary key,raw_user_meta_data jsonb);create role authenticated;create role anon;create role service_role;${supabaseUid}`);
  for (const file of (await readdir('supabase/migrations')).filter(f => f.endsWith('.sql') && f !== '20261012020000_recurring_cron.sql').sort())
    await db.exec(await readFile(`supabase/migrations/${file}`, 'utf8'));
  await db.exec(`grant usage on schema public to anon,authenticated;insert into auth.users values('${owner}','{}'),('${other}','{}');
    insert into accounts(id,user_id,name,type,balance) values('${bank}','${owner}','Synthetic bank','bank',1000),('${foreign}','${other}','Other','bank',1000);`);
  const category = randomUUID();
  await db.query("insert into categories(id,user_id,name,type) values($1,$2,'Food','expense')", [category, owner]);
  const mint = async (user: string, key: string, scope: 'read' | 'write') => {
    await db.query("select set_config('request.jwt.claim.sub',$1,false)", [user]);
    const r = await db.query<{ r: { id: string } }>('select manage_mcp_key($1,$2::jsonb) r', ['create', JSON.stringify({ label: `Synthetic ${scope}`, scope, key_hash: createHash('sha256').update(key).digest('hex') })]);
    await db.exec("select set_config('request.jwt.claim.sub','',false)");
    return r.rows[0].r.id;
  };
  const ids = { read: await mint(owner, readKey, 'read'), write: await mint(owner, writeKey, 'write'), other: await mint(other, otherKey, 'write'), revoked: await mint(owner, revokedKey, 'write') };
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [owner]);
  await db.query('select manage_mcp_key($1,$2::jsonb)', ['revoke', JSON.stringify({ id: ids.revoked })]);
  await db.exec("select set_config('request.jwt.claim.sub','',false)");
  const anonClaims = '{"role":"anon"}';
  let calls = 0;
  // One PostgREST-style transaction per RPC, as the anon role with anon claims.
  const rpc: McpKeyRpc = async ({ p_key, p_action, p_args }) => {
    calls++;
    await db.exec(`begin;set local role anon;select set_config('request.jwt.claims','${anonClaims}',true);`);
    try {
      const r = await db.query<{ r: unknown }>('select mcp_request($1,$2,$3::jsonb) r', [p_key, p_action, JSON.stringify(p_args)]);
      const after = await db.query<{ sub: string | null; claims: string | null }>("select current_setting('request.jwt.claim.sub',true) sub,current_setting('request.jwt.claims',true) claims");
      assert.equal(after.rows[0].claims, anonClaims, 'claims restored after the call');
      assert.ok(!after.rows[0].sub, 'sub claim restored after the call');
      await db.exec('commit');
      return { data: r.rows[0].r, error: null };
    } catch (error) {
      await db.exec('rollback');
      const e = error as { code?: string; message?: string };
      return { data: null, error: { code: e.code, message: e.message } };
    }
  };
  const endpoint = remoteFinanceMcp({ enabled: true, rpc });
  const connect = async (key: string | null, mode: 'auto' | 'legacy' = 'auto') => {
    const client = new Client({ name: 'synthetic-grok', version: '1' }, { versionNegotiation: { mode } });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${remote}/api/mcp/remote`), {
      requestInit: { headers: key ? { authorization: `Bearer ${key}` } : {} },
      fetch: async (input, init) => endpoint.fetch(new Request(input, init)),
    }));
    return client;
  };
  const balance = async (id: string) => Number((await db.query<{ balance: string }>('select balance from accounts where id=$1', [id])).rows[0].balance);
  const count = async (table: string) => (await db.query<{ n: number }>(`select count(*)::int n from ${table}`)).rows[0].n;
  return { db, category, ids, rpc, endpoint, connect, balance, count, calls: () => calls };
}
const text = (r: unknown) => JSON.parse(((r as { content: { text: string }[] }).content)[0].text);

test('remote MCP: bearer discovery, read scope, preview/commit, idempotent retry, owner isolation and undo', async () => {
  const f = await remoteFixture();
  const reader = await f.connect(readKey), writer = await f.connect(writeKey);
  try {
    assert.equal(reader.getProtocolEra(), 'modern');
    const tools = await reader.listTools();
    assert.deepEqual(tools.tools.map(t => t.name).sort(), ['finance_audit', 'finance_commit', 'finance_context', 'finance_preview', 'finance_report', 'finance_search']);
    const legacy = await f.connect(writeKey, 'legacy');
    assert.equal(legacy.getProtocolEra(), 'legacy'); assert.equal((await legacy.listTools()).tools.length, 6); await legacy.close();

    // Reads are owner-scoped by the key alone.
    const context = text(await reader.callTool({ name: 'finance_context', arguments: {} }));
    assert.deepEqual(context.accounts.map((a: { id: string }) => a.id), [bank]);
    assert.equal(context.categories[0].id, f.category);
    assert.equal((await reader.callTool({ name: 'finance_context', arguments: { user_id: other } })).isError, true);

    // Read key: preview allowed, commit denied with nothing written.
    const payload = { request_id: randomUUID(), operation: { action: 'create', entries: [{ account_id: bank, category_id: f.category, type: 'expense', amount: '25.10', description: 'Synthetic meal', date: '2026-10-06', report_month: '2026-10', attribution: 'personal', personal_amount: '25.10', review_status: 'pending' }] } };
    const preview = text(await reader.callTool({ name: 'finance_preview', arguments: payload }));
    assert.equal(preview.persisted, false);
    const args = { ...payload, digest: preview.digest };
    const denied = await reader.callTool({ name: 'finance_commit', arguments: args });
    assert.equal(denied.isError, true); assert.match(text(denied).error, /read-only/);
    assert.equal(await f.count('transactions'), 0);

    // Write key: digest must match, then commit; retry returns the same result without duplicates.
    assert.equal((await writer.callTool({ name: 'finance_commit', arguments: { ...args, digest: '0'.repeat(64) } })).isError, true);
    const first = text(await writer.callTool({ name: 'finance_commit', arguments: args }));
    assert.equal(first.persisted, true);
    assert.equal(await f.balance(bank), 974.9);
    assert.deepEqual(text(await writer.callTool({ name: 'finance_commit', arguments: args })), first);
    assert.equal(await f.count('transactions'), 1);
    const conflict = await writer.callTool({ name: 'finance_commit', arguments: { ...args, operation: { ...payload.operation, entries: [{ ...payload.operation.entries[0], amount: '30.00', personal_amount: '30.00' }] }, digest: text(await writer.callTool({ name: 'finance_preview', arguments: { ...payload, operation: { ...payload.operation, entries: [{ ...payload.operation.entries[0], amount: '30.00', personal_amount: '30.00' }] } } })).digest } });
    assert.equal(conflict.isError, true); assert.equal(await f.count('transactions'), 1);

    // Reads see the committed entry for this owner only.
    const search = text(await reader.callTool({ name: 'finance_search', arguments: { month: '2026-10' } }));
    assert.equal(search.items.length, 1); assert.equal(search.items[0].amount, '25.1');
    const report = await reader.callTool({ name: 'finance_report', arguments: { month: '2026-10' } });
    assert.equal(report.isError, false);
    const otherReader = await f.connect(otherKey);
    assert.equal(text(await otherReader.callTool({ name: 'finance_search', arguments: { month: '2026-10' } })).items.length, 0);

    // The key owner cannot touch another owner's account, and vice versa.
    const wrong = { request_id: randomUUID(), operation: { ...payload.operation, entries: [{ ...payload.operation.entries[0], account_id: foreign }] } };
    const wrongPreview = text(await writer.callTool({ name: 'finance_preview', arguments: wrong }));
    const wrongCommit = await writer.callTool({ name: 'finance_commit', arguments: { ...wrong, digest: wrongPreview.digest } });
    assert.equal(wrongCommit.isError, true);
    // Same P0001 message the cookie path returns, not the generic fallback.
    const wrongError = text(wrongCommit).error as string;
    assert.ok(wrongError.length > 0 && !/Operation rejected/.test(wrongError), wrongError);
    assert.equal(await f.balance(foreign), 1000);
    const theirs = { request_id: randomUUID(), operation: { ...payload.operation, entries: [{ ...payload.operation.entries[0], account_id: bank }] } };
    const theirPreview = text(await otherReader.callTool({ name: 'finance_preview', arguments: theirs }));
    assert.equal((await otherReader.callTool({ name: 'finance_commit', arguments: { ...theirs, digest: theirPreview.digest } })).isError, true);
    assert.equal(await f.balance(bank), 974.9); assert.equal(await f.count('transactions'), 1);

    // Audit (owner only) then a revision-safe undo restores the balance.
    const row = (await f.db.query<{ id: string; audit: string }>('select t.id,a.id::text audit from transactions t join financial_audit a on a.transaction_id=t.id order by a.id desc limit 1')).rows[0];
    assert.equal(text(await reader.callTool({ name: 'finance_audit', arguments: { id: row.id } })).items.length, 1);
    assert.equal(text(await otherReader.callTool({ name: 'finance_audit', arguments: { id: row.id } })).items.length, 0);
    await otherReader.close();
    const undo = { request_id: randomUUID(), operation: { action: 'undo', id: row.id, expected_audit_id: row.audit } };
    const undoPreview = text(await writer.callTool({ name: 'finance_preview', arguments: undo }));
    assert.equal(text(await writer.callTool({ name: 'finance_commit', arguments: { ...undo, digest: undoPreview.digest } })).persisted, true);
    assert.equal(await f.balance(bank), 1000);
    assert.ok((await f.db.query<{ last_used_at: string | null }>('select last_used_at from mcp_keys where id=$1', [f.ids.write])).rows[0].last_used_at);
  } finally { await reader.close(); await writer.close(); await f.endpoint.close(); await f.db.close(); }
});

test('remote MCP fails closed: missing, wrong, revoked, expired and rate-limited keys, hostile Origin, anon table access', async () => {
  const f = await remoteFixture();
  try {
    const req = (headers: Record<string, string>) => new Request(`${remote}/api/mcp/remote`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers }, body: '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}' });
    const bearer = (key: string) => ({ authorization: `Bearer ${key}` });
    for (const [headers, status] of [
      [{}, 401],
      [{ authorization: 'Bearer ft_quick_' + 'a'.repeat(64) }, 401],
      [{ authorization: `Basic ${writeKey}` }, 401],
      [bearer(keyFor('e')), 401],
      [bearer(revokedKey), 401],
      [{ ...bearer(writeKey), origin: 'https://evil.example' }, 403],
    ] as const) {
      const response = await f.endpoint.fetch(req(headers));
      assert.equal(response.status, status, JSON.stringify(headers).slice(0, 40));
      if (status === 401) assert.equal(response.headers.get('www-authenticate'), 'Bearer');
    }
    await assert.rejects(() => f.connect(revokedKey));
    await assert.rejects(() => f.connect(null));
    assert.equal((await f.endpoint.fetch(req({ ...bearer(writeKey), origin: remote }))).status, 200);

    await f.db.query("update mcp_keys set expires_at=now()-interval '1 second' where id=$1", [f.ids.read]);
    assert.equal((await f.endpoint.fetch(req(bearer(readKey)))).status, 401);

    await f.db.query("update mcp_keys set minute_start=date_trunc('minute',now()),minute_count=120 where id=$1", [f.ids.write]);
    const limited = await f.endpoint.fetch(req(bearer(writeKey)));
    assert.equal(limited.status, 429); assert.equal(limited.headers.get('retry-after'), '60');
    // A key's direct RPC call is limited too, so bypassing the route gains nothing.
    assert.deepEqual((await f.rpc({ p_key: writeKey, p_action: 'context', p_args: {} })).data, { error: 'rate_limited' });

    // Failing commits still count: 150 rejected commits stop at the limit, then rate_limited.
    await f.db.query("update mcp_keys set minute_count=0,day_count=0 where id=$1", [f.ids.write]);
    const failing = { request_id: '', operation: { action: 'create', entries: [{ account_id: foreign, category_id: f.category, type: 'expense', amount: '1.00', description: 'Synthetic', date: '2026-10-06', report_month: '2026-10', attribution: 'personal', personal_amount: '1.00', review_status: 'pending' }] } };
    const outcomes: Record<string, number> = {};
    for (let i = 0; i < 150; i++) {
      const r = await f.rpc({ p_key: writeKey, p_action: 'commit', p_args: { ...failing, request_id: randomUUID() } });
      assert.equal(r.error, null, 'failures are returned, not raised');
      const d = r.data as { error: string; code?: string; message?: string };
      outcomes[d.error] = (outcomes[d.error] ?? 0) + 1;
      if (d.error === 'operation_failed') { assert.equal(d.code, 'P0001'); assert.ok(d.message); }
    }
    assert.deepEqual(outcomes, { operation_failed: 120, rate_limited: 30 });
    const counters = (await f.db.query<{ minute_count: number; day_count: number }>('select minute_count,day_count from mcp_keys where id=$1', [f.ids.write])).rows[0];
    assert.deepEqual(counters, { minute_count: 120, day_count: 120 });
    assert.equal(await f.count('transactions'), 0); assert.equal(await f.count('financial_requests'), 0);
    assert.equal((await f.endpoint.fetch(req(bearer(writeKey)))).status, 429);
    await f.db.query("update mcp_keys set minute_count=0,day_count=0 where id=$1", [f.ids.write]);

    // One duplicated Bearer prefix (a client prefixing a value that already has it) is accepted; more is not.
    assert.equal((await f.endpoint.fetch(req({ authorization: `Bearer Bearer ${writeKey}` }))).status, 200);
    assert.equal((await f.endpoint.fetch(req({ authorization: `Bearer Bearer Bearer ${writeKey}` }))).status, 401);
    assert.equal((await f.endpoint.fetch(req({ authorization: `Bearer  ${writeKey}` }))).status, 401);
    const doubled = await f.connect(`Bearer ${writeKey}`);
    assert.equal((await doubled.listTools()).tools.length, 6); await doubled.close();

    const disabled = remoteFinanceMcp({ enabled: false, rpc: async () => { throw Error('not called'); } });
    assert.equal((await disabled.fetch(req(bearer(writeKey)))).status, 404); await disabled.close();

    // Anon can reach only mcp_request: no key table, key management or direct commit.
    await f.db.exec(`begin;set local role anon;select set_config('request.jwt.claims','{"role":"anon"}',true);`);
    try {
      await assert.rejects(f.db.query('select * from mcp_keys'), /permission denied/);
    } finally { await f.db.exec('rollback'); }
    for (const sql of ["select manage_mcp_key('list')", "select commit_financial_operation(gen_random_uuid(),'{}'::jsonb)"]) {
      await f.db.exec('begin;set local role anon;');
      try { await assert.rejects(f.db.query(sql), /permission denied/); } finally { await f.db.exec('rollback'); }
    }
    // A wrong key never reaches the counters of a real key; the owner is never taken from arguments.
    assert.deepEqual((await f.rpc({ p_key: keyFor('f'), p_action: 'context', p_args: {} })).data, { error: 'unauthorized' });
    await f.db.query("update mcp_keys set minute_count=0 where id=$1", [f.ids.write]);
    assert.deepEqual((await f.rpc({ p_key: writeKey, p_action: 'context', p_args: { user_id: other } })).data, { error: 'invalid_input' });
  } finally { await f.endpoint.close(); await f.db.close(); }
});

test('remote MCP route returns 404 unless FINANCE_MCP_REMOTE_ENABLED is true', async () => {
  const previous = process.env.FINANCE_MCP_REMOTE_ENABLED;
  delete process.env.FINANCE_MCP_REMOTE_ENABLED;
  try {
    const route = await import('../app/api/mcp/remote/route');
    const response = await route.POST(new Request(`${remote}/api/mcp/remote`, { method: 'POST', headers: { authorization: `Bearer ${writeKey}`, 'content-type': 'application/json' }, body: '{}' }));
    assert.equal(response.status, 404);
    process.env.FINANCE_MCP_REMOTE_ENABLED = 'false';
    assert.equal((await route.GET(new Request(`${remote}/api/mcp/remote`))).status, 404);
  } finally {
    if (previous === undefined) delete process.env.FINANCE_MCP_REMOTE_ENABLED; else process.env.FINANCE_MCP_REMOTE_ENABLED = previous;
  }
});
