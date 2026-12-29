import { createHash, randomBytes } from 'node:crypto';
import { z } from 'zod';
import { createClient, getAuthUser } from '@/lib/supabase/server';
import { json, readJson, InputError } from '@/lib/finance/sms/http';
import { logServerError } from '@/lib/server/log-error';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
type Context = { params: Promise<{ action: string }> };
const unavailable = () => json({ error: 'Spending links are temporarily unavailable.' }, 503);

// Signed-in owner only. A link is shown once at creation; only its SHA-256 hash is stored.
export async function GET(_request: Request, context: Context) {
  if ((await context.params).action !== 'list') return json({ error: 'Unknown action' }, 404);
  try {
    const db = await createClient(); const user = await getAuthUser(db);
    if (!user) return json({ error: 'Unauthorized' }, 401);
    const links = await db.rpc('manage_spending_link', { p_action: 'list' });
    if (links.error) { logServerError('spending-links.list', links.error); return unavailable(); }
    return json({ links: links.data });
  } catch (error) { logServerError('spending-links.list', error); return unavailable(); }
}
export async function POST(request: Request, context: Context) {
  if (request.headers.get('origin') !== new URL(request.url).origin) return json({ error: 'Origin rejected' }, 403);
  try {
    const db = await createClient(); const user = await getAuthUser(db);
    if (!user) return json({ error: 'Unauthorized' }, 401);
    const body = await readJson(request), { action } = await context.params;
    if (action === 'create') {
      const parsed = z.object({ label: z.string().trim().min(1).max(60), scope: z.enum(['spending', 'budgets']).default('spending') }).strict().safeParse(body);
      if (!parsed.success) return json({ error: 'Give the link a name' }, 400);
      const token = `ft_link_${randomBytes(32).toString('hex')}`;
      const { data, error } = await db.rpc('manage_spending_link', { p_action: 'create', p_values: { label: parsed.data.label, scope: parsed.data.scope, token_hash: createHash('sha256').update(token).digest('hex') } });
      if (error) {
        const full = error.message?.includes('Revoke an unused link');
        if (!full) logServerError('spending-links.create', error);
        return full ? json({ error: 'You can have up to 5 links. Revoke one first.' }, 422) : unavailable();
      }
      return json({ ...(data as Record<string, unknown>), token }, 201);
    }
    if (action === 'revoke') {
      const parsed = z.object({ id: z.uuid() }).strict().safeParse(body);
      if (!parsed.success) return json({ error: 'Invalid link' }, 400);
      const { data, error } = await db.rpc('manage_spending_link', { p_action: 'revoke', p_values: parsed.data });
      return error ? json({ error: 'Could not revoke link' }, 422) : json(data);
    }
    return json({ error: 'Unknown action' }, 404);
  } catch (error) {
    if (error instanceof InputError) return json({ error: error.message }, error.status);
    logServerError('spending-links.manage', error); return unavailable();
  }
}
