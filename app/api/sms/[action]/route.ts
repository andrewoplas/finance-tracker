import { createHash, randomBytes } from 'node:crypto';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { credentialInput, reviewInput, readJson, json, InputError } from '@/lib/finance/sms/http';
import { logServerError } from '@/lib/server/log-error';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
type Context = {params:Promise<{action:string}>};
const unavailable = () => json({error:'SMS inbox is not activated or is temporarily unavailable.'},503);
export async function GET(_request: Request, context: Context) {
  const {action} = await context.params;
  if (action !== 'workspace') return json({error:'Unknown action'},404);
  try {
    const db = await createClient();
    const {data:{user},error:authError} = await db.auth.getUser();
    if (authError || !user) return json({error:'Unauthorized'},401);
    // Settings shows only the keys and the cards they can be tied to; purchases are checked in Quick look.
    const [keys,accounts] = await Promise.all([
      db.rpc('manage_card_sms_credential',{p_action:'list'}),
      db.from('accounts').select('id,name').eq('user_id',user.id).eq('type','credit-card').eq('is_archived',false),
    ]);
    const failed = [keys,accounts].find(result=>result.error);
    if (failed) { logServerError('sms.workspace',failed.error); return unavailable(); }
    return json({keys:keys.data,accounts:accounts.data});
  } catch (error) { logServerError('sms.workspace',error); return unavailable(); }
}
export async function POST(request: Request, context: Context) {
  // Session management and review are same-origin browser actions only.
  if (request.headers.get('origin') !== new URL(request.url).origin) return json({error:'Origin rejected'},403);
  try {
    const db = await createClient();
    const {data:{user},error:authError} = await db.auth.getUser();
    if (authError || !user) return json({error:'Unauthorized'},401);
    const {action} = await context.params;
    const body = await readJson(request,8192);
    if (action === 'create-key') {
      const parsed = credentialInput.safeParse(body);
      if (!parsed.success) return json({error:'Confirm the card mapping and inbox-only access before creating a key.'},400);
      const token = `ft_sms_${randomBytes(32).toString('hex')}`;
      const {acknowledged,...settings} = parsed.data; void acknowledged;
      const {data,error} = await db.rpc('manage_card_sms_credential',{p_action:'create',p_values:{...settings,token_hash:createHash('sha256').update(token).digest('hex')}});
      if (error) return json({error:error.code==='P0001' ? error.message : 'Could not create the key. Check that SMS ingestion is activated.'},422);
      // Show once; the plaintext key is not stored in the app, database, or logs.
      return json({...(data as Record<string,unknown>),token},201);
    }
    if (action === 'revoke-key') {
      const parsed = z.object({id:z.uuid()}).strict().safeParse(body);
      if (!parsed.success) return json({error:'Invalid key'},400);
      const {data,error} = await db.rpc('manage_card_sms_credential',{p_action:'revoke',p_values:parsed.data});
      return error ? json({error:'Could not revoke the key'},422) : json(data);
    }
    if (action === 'review') {
      const parsed = reviewInput.safeParse(body);
      if (!parsed.success) return json({error:'Check the review fields'},400);
      const value = parsed.data;
      const {data,error} = await db.rpc('review_card_sms',{p_id:value.id,p_revision:value.revision,p_action:value.action,p_values:value.values ?? {}});
      if (error) return json({error:['P0001','40001'].includes(error.code) ? error.message : 'Review rejected. Check the date, category, tags and personal share.'},error.code==='40001' ? 409 : 422);
      return json(data);
    }
    return json({error:'Unknown action'},404);
  } catch(error) {
    if (error instanceof InputError) return json({error:error.message},error.status);
    logServerError('sms.manage',error);
    return unavailable();
  }
}
