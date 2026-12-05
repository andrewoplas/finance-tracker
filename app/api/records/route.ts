import { createClient } from '@/lib/supabase/server';
import { applyRecord, recordInput } from '@/lib/finance/records';
import { InputError, json, readJson } from '@/lib/finance/sms/http';
import { logServerError } from '@/lib/server/log-error';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  if (request.headers.get('origin') !== new URL(request.url).origin) return json({ error: 'Origin rejected' }, 403);
  try {
    const db = await createClient();
    const { data: { user }, error } = await db.auth.getUser();
    if (error || !user) return json({ error: 'Unauthorized' }, 401);
    const input = recordInput.safeParse(await readJson(request));
    if (!input.success) return json({ error: input.error.issues[0]?.message ?? 'Invalid input' }, 400);
    const result = await applyRecord(db, user.id, input.data);
    return json(result.body, result.status);
  } catch (error) {
    if (error instanceof InputError) return json({ error: error.message }, error.status);
    logServerError('records', error);
    return json({ error: 'Could not save. Try again.' }, 503);
  }
}
