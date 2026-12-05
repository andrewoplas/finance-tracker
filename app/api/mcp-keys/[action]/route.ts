import { createHash, randomBytes } from 'node:crypto';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { json, readJson, InputError } from '@/lib/finance/sms/http';
import { logServerError } from '@/lib/server/log-error';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
type Context = { params: Promise<{ action: string }> };
const unavailable = () => json({ error: 'MCP keys are not activated or are temporarily unavailable.' }, 503);

// Signed-in owner only. Keys are shown once at creation; only their SHA-256 hash is stored.
export async function GET(_request: Request, context: Context) {
  if ((await context.params).action !== 'list') return json({ error: 'Unknown action' }, 404);
  try {
    const db = await createClient(); const { data: { user }, error } = await db.auth.getUser();
    if (error || !user) return json({ error: 'Unauthorized' }, 401);
    const keys = await db.rpc('manage_mcp_key', { p_action: 'list' });
    if (keys.error) { logServerError('mcp-keys.list', keys.error); return unavailable(); }
    return json({ keys: keys.data });
  } catch (error) { logServerError('mcp-keys.list', error); return unavailable(); }
}
export async function POST(request: Request, context: Context) {
  if (request.headers.get('origin') !== new URL(request.url).origin) return json({ error: 'Origin rejected' }, 403);
  try {
    const db = await createClient(); const { data: { user }, error: authError } = await db.auth.getUser();
    if (authError || !user) return json({ error: 'Unauthorized' }, 401);
    const body = await readJson(request), { action } = await context.params;
    if (action === 'create-key') {
      const parsed = z.object({ label: z.string().trim().min(1).max(60), scope: z.enum(['read', 'write']), acknowledged: z.literal(true) }).strict().safeParse(body);
      if (!parsed.success) return json({ error: 'Approve this access before creating a key' }, 400);
      const token = `ft_mcp_${randomBytes(32).toString('hex')}`;
      const { data, error } = await db.rpc('manage_mcp_key', { p_action: 'create', p_values: { label: parsed.data.label, scope: parsed.data.scope, key_hash: createHash('sha256').update(token).digest('hex') } });
      return error ? json({ error: 'Could not create key; check activation and unused keys' }, 422) : json({ ...(data as Record<string, unknown>), token }, 201);
    }
    if (action === 'revoke-key') {
      const parsed = z.object({ id: z.uuid() }).strict().safeParse(body);
      if (!parsed.success) return json({ error: 'Invalid key' }, 400);
      const { data, error } = await db.rpc('manage_mcp_key', { p_action: 'revoke', p_values: parsed.data });
      return error ? json({ error: 'Could not revoke key' }, 422) : json(data);
    }
    return json({ error: 'Unknown action' }, 404);
  } catch (error) {
    if (error instanceof InputError) return json({ error: error.message }, error.status);
    logServerError('mcp-keys.manage', error); return unavailable();
  }
}
