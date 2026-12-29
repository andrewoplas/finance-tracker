import { z } from 'zod';
import { financialOperation } from '../finance/operation-service';
import { withVerifiedBalance } from '../finance/balances';
import { budgetFilter, budgetsReply } from '../finance/budget-status';
import { manilaToday, monthlyReport, monthOnly, type LedgerEntry } from '../finance/core';
import { InputError, readJson } from '../finance/sms/http';
import { logServerError } from '@/lib/server/log-error';
import type { Json } from '@/types/supabase';

/** One call to public.api_request(p_key, p_action, p_args) with the anon key and no session. */
export type ApiRpc = (args: { p_key: string; p_action: string; p_args: Json }) =>
  Promise<{ data: unknown; error: { code?: string; message?: string } | null }>;

// Tolerates exactly one duplicated prefix in case a client adds `Bearer ` to a value that already has it.
const KEY = /^Bearer (?:Bearer )?(ft_key_[a-f0-9]{64})$/;
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
/** The ft_key_ API key from `Authorization: Bearer …`, or null. */
export const apiKeyFrom = (request: Request) => request.headers.get('authorization')?.match(KEY)?.[1] ?? null;
const keyOf = apiKeyFrom;
const codes: Record<string, [number, string]> = {
  unauthorized: [401, 'API key is missing, invalid, expired or revoked'],
  rate_limited: [429, 'API key rate limit reached; retry in a minute'],
  write_scope_required: [403, 'This API key is read-only. Use a write-scope key to commit.'],
  invalid_input: [400, 'Invalid request'],
};
type Outcome = { ok: true; result: unknown } | { ok: false; status: number; message: string; code: string };

async function call(rpc: ApiRpc, key: string, action: string, args: Json = {}): Promise<Outcome> {
  const { data, error } = await rpc({ p_key: key, p_action: action, p_args: args });
  if (error) return { ok: false, status: 503, message: 'Finance data unavailable', code: error.code ?? 'rpc' };
  const value = data && typeof data === 'object' ? data as Record<string, unknown> : {};
  if (typeof value.error === 'string') {
    const [status, message] = codes[value.error] ?? [503, 'Finance data unavailable'];
    return { ok: false, status, message, code: value.error };
  }
  if (!('result' in value)) return { ok: false, status: 503, message: 'Finance data unavailable', code: 'shape' };
  return { ok: true, result: value.result };
}
const rejected = (outcome: Extract<Outcome, { ok: false }>) => {
  if (outcome.status === 503) logServerError('api.rpc', { name: 'RpcError', code: outcome.code });
  const response = json({ error: outcome.message }, outcome.status);
  if (outcome.status === 429) response.headers.set('Retry-After', '60');
  return response;
};
type Row = Record<string, unknown>;
const rows = (value: unknown) => (Array.isArray(value) ? value as Row[] : []);
const ledger = (entries: Row[]) => entries.map(t => ({
  ...t, amount: String(t.amount), personal_amount: String(t.personal_amount),
})) as LedgerEntry[];

/**
 * Same contracts as /api/finance/[action] for the seven operations, shared by MCP and
 * REST. The owner comes only from the bearer key, resolved by public.api_request.
 * Commit keeps financialOperation's validation and preview digest check; the
 * database then runs commit_financial_operation as the key owner.
 */
export function apiDispatch(rpc: ApiRpc) {
  return async (request: Request, action: string): Promise<Response> => {
    const key = keyOf(request);
    if (!key) return json({ error: codes.unauthorized[1] }, 401);
    try {
      if (request.method === 'GET') {
        const url = new URL(request.url);
        if (action === 'context') {
          const outcome = await call(rpc, key, 'context');
          if (!outcome.ok) return rejected(outcome);
          const value = outcome.result as Record<string, Row[]>;
          const tags = rows(value.tags);
          return json({
            tags: tags.length <= 500 ? tags : [],
            tagsAvailable: tags.length <= 500,
            timezone: 'Asia/Manila',
            currency: 'PHP',
            today: manilaToday(),
            accounts: rows(value.accounts).map(a => withVerifiedBalance(a as Row & { balance: unknown; opening_balance: unknown })),
            categories: rows(value.categories),
            wallets: rows(value.wallets).map(w => withVerifiedBalance(w as Row & { balance: unknown; opening_balance: unknown })),
            integration: 'API key; the key selects the owner',
          });
        }
        if (action === 'audit') {
          const id = z.uuid().safeParse(url.searchParams.get('id'));
          if (!id.success) return json({ error: 'Invalid transaction id' }, 400);
          const outcome = await call(rpc, key, 'audit', { id: id.data });
          return outcome.ok ? json({ items: rows(outcome.result) }) : rejected(outcome);
        }
        if (action === 'budgets') {
          const month = monthOnly.safeParse(url.searchParams.get('month'));
          if (!month.success) return json({ error: 'Valid month required' }, 400);
          const filter = budgetFilter.optional().safeParse(url.searchParams.get('budget') ?? undefined);
          if (!filter.success) return json({ error: 'budget must be a budget id or none' }, 400);
          const outcome = await call(rpc, key, 'budgets', { month: month.data, entries: !!filter.data });
          if (!outcome.ok) return rejected(outcome);
          const reply = budgetsReply(outcome.result, manilaToday(), filter.data);
          return reply ? json(reply) : json({ error: 'No such budget in this month' }, 404);
        }
        if (action === 'search' || action === 'report') {
          const month = monthOnly.safeParse(url.searchParams.get('month'));
          if (!month.success) return json({ error: 'Valid month required' }, 400);
          const outcome = await call(rpc, key, action, { month: month.data });
          if (!outcome.ok) return rejected(outcome);
          const data = rows(outcome.result);
          if (data.length > 1000)
            return json({ error: 'Month exceeds supported report size; no partial totals returned' }, 422);
          const entries = ledger(data);
          return json(action === 'report' ? monthlyReport(entries, month.data) : { items: entries, complete: true });
        }
        return json({ error: 'Unknown contract' }, 404);
      }
      if (action !== 'preview' && action !== 'commit') return json({ error: 'Unknown contract' }, 404);
      const text = await request.text();
      if (text.length > 100000) return json({ error: 'Request too large' }, 413);
      let body: unknown;
      try { body = JSON.parse(text); } catch { return json({ error: 'Invalid JSON' }, 400); }
      return await financialOperation(action, body, request.headers.get('x-finance-preview'), async args => {
        const { data, error } = await rpc({ p_key: key, p_action: 'commit', p_args: args as unknown as Json });
        // Database errors (owner, revision, idempotency) pass through exactly as in the cookie path.
        if (error) return { data: null, error: { code: error.code ?? 'rpc', message: error.message ?? 'rpc failure' } };
        const value = data && typeof data === 'object' ? data as Record<string, unknown> : {};
        if ('result' in value) return { data: value.result, error: null };
        // The operation itself failed (nothing written): hand financialOperation the same
        // code/message the cookie path gets, so the client sees identical errors.
        if (value.error === 'operation_failed')
          return { data: null, error: { code: String(value.code ?? 'rpc'), message: typeof value.message === 'string' ? value.message : 'operation failed' } };
        // Key failures surface as a rejected operation; nothing was written.
        const known = typeof value.error === 'string' ? codes[value.error] : undefined;
        return { data: null, error: known ? { code: 'P0001', message: known[1] } : { code: 'shape', message: 'unexpected response' } };
      });
    } catch (error) {
      logServerError('api.dispatch', error);
      return json({ error: 'Finance data unavailable' }, 503);
    }
  };
}

const failure = (status: number, message: string) => json({ error: message }, status);

/**
 * Shared gate for API-key surfaces (MCP and REST): 403 for a
 * foreign browser Origin (Grok and HTTP clients send none), 401 without a
 * `Bearer ft_key_…`, then the database checks the key (401/429/503).
 * Returns a rejection Response, or the key's scope when the request may proceed.
 */
export async function gateApiKey(request: Request, rpc: ApiRpc): Promise<Response | { scope: 'read' | 'write' }> {
  const origin = request.headers.get('origin');
  if (origin && origin !== new URL(request.url).origin) return failure(403, 'Origin rejected');
  const key = keyOf(request);
  if (!key) {
    const response = failure(401, codes.unauthorized[1]);
    response.headers.set('WWW-Authenticate', 'Bearer');
    return response;
  }
  let outcome: Outcome;
  try { outcome = await call(rpc, key, 'authenticate'); }
  catch (error) { logServerError('api.auth', error); return failure(503, 'Authentication unavailable'); }
  if (outcome.ok) {
    const scope = (outcome.result as { scope?: unknown } | null)?.scope;
    if (scope === 'read' || scope === 'write') return { scope };
    logServerError('api.auth', { name: 'ShapeError' });
    return failure(503, 'Authentication unavailable');
  }
  const response = rejected(outcome);
  if (outcome.status === 401) response.headers.set('WWW-Authenticate', 'Bearer');
  return response;
}

const readArgs: Record<string, string[]> = { context: [], search: ['month'], report: ['month'], budgets: ['month', 'budget'], audit: ['id'] };

/**
 * REST API for HTTP-action assistants: GET /api/v1/app/{context,search,report,budgets,audit}
 * (query parameters) and POST /api/v1/app/{preview,commit} (JSON; commit carries
 * the preview `digest`). Same gate, dispatch, validation and write path as MCP.
 */
export function financeRestApi(rpc: ApiRpc) {
  const dispatch = apiDispatch(rpc);
  return async (request: Request, action: string): Promise<Response> => {
    const gate = await gateApiKey(request, rpc);
    if (gate instanceof Response) return gate;
    const headers = new Headers({ authorization: request.headers.get('authorization')!, 'content-type': 'application/json' });
    if (request.method === 'GET') {
      const allowed = readArgs[action];
      if (!allowed) return json({ error: 'Unknown contract' }, 404);
      const url = new URL(request.url);
      const names = [...url.searchParams.keys()];
      if (names.some(name => !allowed.includes(name)) || new Set(names).size !== names.length)
        return json({ error: `Unknown or repeated query parameter; ${action} accepts ${allowed.join(', ') || 'none'}` }, 400);
      return dispatch(new Request(url, { method: 'GET', headers }), action);
    }
    if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
    if (action !== 'preview' && action !== 'commit') return json({ error: 'Unknown contract' }, 404);
    // Early, clear refusal; api_request enforces the same scope in the database.
    if (action === 'commit' && gate.scope !== 'write') return json({ error: codes.write_scope_required[1] }, 403);
    let body: unknown;
    try { body = await readJson(request, 100000); }
    catch (error) {
      if (error instanceof InputError) return json({ error: error.message }, error.status);
      throw error;
    }
    if (body && typeof body === 'object' && !Array.isArray(body) && 'digest' in body) {
      const { digest, ...rest } = body as Record<string, unknown>;
      if (action !== 'commit' || typeof digest !== 'string') return json({ error: 'digest belongs only on commit' }, 400);
      headers.set('x-finance-preview', digest);
      body = rest;
    }
    return dispatch(new Request(request.url, { method: 'POST', headers, body: JSON.stringify(body) }), action);
  };
}
