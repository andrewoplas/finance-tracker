import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { remoteFinanceMcp } from '../../lib/mcp/remote-finance';
import type { ApiRpc } from '../../lib/api/finance-api';
export const owner = '10000000-0000-4000-8000-000000000001';
export const other = '10000000-0000-4000-8000-000000000002';
export const bank = '20000000-0000-4000-8000-000000000001';
export const foreign = '20000000-0000-4000-8000-000000000002';

/** Real migrations, two owners, four API keys (read, write, other owner's write, revoked); rpc runs api_request as anon with PostgREST-like claims, one transaction per call. */
export const remote = 'https://finance.example';
export const keyFor = (c: string) => `ft_key_${c.repeat(64)}`;
export const readKey = keyFor('a'), writeKey = keyFor('b'), otherKey = keyFor('c'), revokedKey = keyFor('d');
const supabaseUid = `create function auth.uid() returns uuid language sql stable as $$select coalesce(nullif(current_setting('request.jwt.claim.sub',true),''),(nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'sub'))::uuid$$;`;
export async function apiFixture() {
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
    const r = await db.query<{ r: { id: string } }>('select manage_api_key($1,$2::jsonb) r', ['create', JSON.stringify({ label: `Synthetic ${scope}`, scope, key_hash: createHash('sha256').update(key).digest('hex') })]);
    await db.exec("select set_config('request.jwt.claim.sub','',false)");
    return r.rows[0].r.id;
  };
  const ids = { read: await mint(owner, readKey, 'read'), write: await mint(owner, writeKey, 'write'), other: await mint(other, otherKey, 'write'), revoked: await mint(owner, revokedKey, 'write') };
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [owner]);
  await db.query('select manage_api_key($1,$2::jsonb)', ['revoke', JSON.stringify({ id: ids.revoked })]);
  await db.exec("select set_config('request.jwt.claim.sub','',false)");
  const anonClaims = '{"role":"anon"}';
  let calls = 0;
  // One PostgREST-style transaction per RPC, as the anon role with anon claims.
  const rpc: ApiRpc = async ({ p_key, p_action, p_args }) => {
    calls++;
    await db.exec(`begin;set local role anon;select set_config('request.jwt.claims','${anonClaims}',true);`);
    try {
      const r = await db.query<{ r: unknown }>('select api_request($1,$2,$3::jsonb) r', [p_key, p_action, JSON.stringify(p_args)]);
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
