import { financeRestApi } from '@/lib/api/finance-api';
import { anonApiRpc, apiConfigured } from '@/lib/api/anon-rpc';
import { json } from '@/lib/finance/sms/http';
import { logConfigError, logServerError } from '@/lib/server/log-error';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
type Context = { params: Promise<{ action: string }> };

// Off (404) unless FINANCE_API_ENABLED is exactly "true", mirroring remote MCP.
const enabled = () => process.env.FINANCE_API_ENABLED === 'true';
const api = financeRestApi({ get enabled() { return enabled(); }, rpc: anonApiRpc });

async function serve(request: Request, context: Context) {
  if (enabled() && !apiConfigured()) { logConfigError('api.rest'); return json({ error: 'Finance API is not configured' }, 503); }
  try { return await api(request, (await context.params).action); }
  catch (error) { logServerError('api.rest', error); return json({ error: 'Finance data unavailable' }, 503); }
}
export const GET = serve;
export const POST = serve;
