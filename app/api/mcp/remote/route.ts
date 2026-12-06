import { remoteFinanceMcp } from '@/lib/mcp/remote-finance';
import { anonApiRpc, apiConfigured } from '@/lib/api/anon-rpc';
import { failure } from '@/lib/mcp/finance-server';
import { logConfigError } from '@/lib/server/log-error';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const enabled = () => process.env.FINANCE_MCP_REMOTE_ENABLED === 'true';
const endpoint = remoteFinanceMcp({ get enabled() { return enabled(); }, rpc: anonApiRpc });

async function serve(request: Request) {
  if (enabled() && !apiConfigured()) {
    logConfigError('mcp.remote');
    return failure(503, 'Remote MCP is not configured');
  }
  return endpoint.fetch(request);
}
export const POST = serve;
export const GET = serve;
export const DELETE = serve;
