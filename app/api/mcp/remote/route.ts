import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { remoteFinanceMcp } from '@/lib/mcp/remote-finance';
import { failure } from '@/lib/mcp/finance-server';
import { logConfigError } from '@/lib/server/log-error';
import type { Database } from '@/types/supabase';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Anon key only, no session: the database resolves the owner from the MCP key hash.
let db: SupabaseClient<Database> | null = null;
const endpoint = remoteFinanceMcp({
  get enabled() { return process.env.FINANCE_MCP_REMOTE_ENABLED === 'true'; },
  rpc: async args => {
    db ??= createClient<Database>(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
    const { data, error } = await db.rpc('mcp_request', args);
    return { data, error };
  },
});

async function serve(request: Request) {
  if (process.env.FINANCE_MCP_REMOTE_ENABLED === 'true' && (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY)) {
    logConfigError('mcp.remote');
    return failure(503, 'Remote MCP is not configured');
  }
  return endpoint.fetch(request);
}
export const POST = serve;
export const GET = serve;
export const DELETE = serve;
