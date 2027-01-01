import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/types/supabase';
import { apiConfigured } from '@/lib/api/anon-rpc';
import type { LinkKind } from '@/lib/finance/spending-link';
import { logConfigError, logServerError } from '@/lib/server/log-error';

// Anon key, no session: the link token alone selects the owner in the database.
let db: SupabaseClient<Database> | null = null;
const headers = {
  'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex',
  'Access-Control-Allow-Origin': '*',
};
const reply = (body: unknown, status: number, extra: Record<string, string> = {}) =>
  Response.json(body, { status, headers: { ...headers, ...extra } });

/** A public GET for a secret link: one of its three addresses, as JSON or `?format=text`. */
export function linkRoute<Result>({ scope, rpc, unavailable, json, text, params }: {
  scope: LinkKind; rpc: 'spending_link_month_expenses' | 'budget_link_status' | 'stats_link_totals'; unavailable: string;
  json: (result: Result) => unknown; text: (result: Result) => string;
  /** Query parameters besides `format`. `read` turns them into RPC arguments, or null when they're wrong. */
  params?: { names: string[]; read: (params: URLSearchParams) => { p_period?: string } | null; help: string };
}) {
  return async (request: Request, context: { params: Promise<{ token: string }> }) => {
    if (!apiConfigured()) { logConfigError(`api.${scope}`); return reply({ error: 'This link is not available' }, 503); }
    const url = new URL(request.url);
    const format = url.searchParams.get('format');
    const args = params ? params.read(url.searchParams) : {};
    if (!args || [...url.searchParams.keys()].some(name => name !== 'format' && !params?.names.includes(name)) || (format !== null && format !== 'text' && format !== 'json'))
      return reply({ error: params?.help ?? 'Only ?format=text or ?format=json is accepted' }, 400);
    const { token } = await context.params;
    if (!/^ft_link_[a-f0-9]{64}$/.test(token)) return reply({ error: 'Link not found or revoked' }, 404);
    try {
      db ??= createClient<Database>(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      });
      const { data, error } = await db.rpc(rpc, { p_token: token, ...args });
      if (error) { logServerError(`api.${scope}`, { name: 'RpcError', code: error.code }); return reply({ error: unavailable }, 503); }
      const value = (data ?? {}) as { error?: string; result?: Result };
      if (value.error === 'rate_limited') return reply({ error: 'Too many requests; retry in a minute' }, 429, { 'Retry-After': '60' });
      if (!value.result) return reply({ error: 'Link not found or revoked' }, 404);
      if (format === 'text') return new Response(text(value.result), { headers: { ...headers, 'Content-Type': 'text/plain; charset=utf-8' } });
      return reply(json(value.result), 200);
    } catch (error) {
      logServerError(`api.${scope}`, error);
      return reply({ error: unavailable }, 503);
    }
  };
}
