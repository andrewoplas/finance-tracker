import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/types/supabase';
import { apiConfigured } from '@/lib/api/anon-rpc';
import { formatSpendingTotal } from '@/lib/finance/spending-link';
import { logConfigError, logServerError } from '@/lib/server/log-error';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
type Context = { params: Promise<{ token: string }> };

// Anon key, no session: the link token alone selects the owner in the database.
let db: SupabaseClient<Database> | null = null;
const headers = {
  'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex',
  'Access-Control-Allow-Origin': '*',
};
const reply = (body: unknown, status: number, extra: Record<string, string> = {}) =>
  Response.json(body, { status, headers: { ...headers, ...extra } });

/**
 * GET /api/v1/spending/{link}: this month's expense total so far, in PHP.
 * `?format=text` returns just "₱12,345.67" for widgets.
 */
export async function GET(request: Request, context: Context) {
  if (!apiConfigured()) { logConfigError('api.spending'); return reply({ error: 'Spending link is not available' }, 503); }
  const url = new URL(request.url);
  const format = url.searchParams.get('format');
  if ([...url.searchParams.keys()].some(name => name !== 'format') || (format !== null && format !== 'text' && format !== 'json'))
    return reply({ error: 'Only ?format=text or ?format=json is accepted' }, 400);
  const { token } = await context.params;
  if (!/^ft_link_[a-f0-9]{64}$/.test(token)) return reply({ error: 'Link not found or revoked' }, 404);
  try {
    db ??= createClient<Database>(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
    const { data, error } = await db.rpc('spending_link_month_expenses', { p_token: token });
    if (error) { logServerError('api.spending', { name: 'RpcError', code: error.code }); return reply({ error: 'Spending total unavailable' }, 503); }
    const value = (data ?? {}) as { error?: string; result?: { month: string; through: string; expenses: string; count: number } };
    if (value.error === 'rate_limited') return reply({ error: 'Too many requests; retry in a minute' }, 429, { 'Retry-After': '60' });
    if (!value.result) return reply({ error: 'Link not found or revoked' }, 404);
    const formatted = formatSpendingTotal(value.result.expenses);
    if (format === 'text') return new Response(formatted, { headers: { ...headers, 'Content-Type': 'text/plain; charset=utf-8' } });
    return reply({ ...value.result, currency: 'PHP', formatted }, 200);
  } catch (error) {
    logServerError('api.spending', error);
    return reply({ error: 'Spending total unavailable' }, 503);
  }
}
