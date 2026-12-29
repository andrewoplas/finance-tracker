import { createMcpHandler, McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { requestSchema } from '../finance/contracts';
import { monthOnly } from '../finance/core';
import { budgetFilter } from '../finance/budget-status';
import { logServerError } from '@/lib/server/log-error';

export type FinanceDispatch = (request: Request, action: string) => Promise<Response>;
export type McpDependencies = {
  enabled: boolean;
  origin: string;
  authenticate: (request: Request) => Promise<boolean>;
  dispatch: FinanceDispatch;
};
export const failure = (status: number, message: string) => Response.json(
  { error: message }, { status, headers: { 'Cache-Control': 'no-store' } },
);

/**
 * The seven finance tools over the official SDK, stateless, 100 KB bodies. Each tool
 * call becomes a Request handed to `dispatch` (no outbound HTTP). The caller's
 * gate authenticates before this handler runs; `dispatch` re-checks identity.
 * `origin` is the base for the synthetic dispatch URL (null: the request's own).
 */
export function financeToolHandler(dispatch: FinanceDispatch, origin: string | null) {
  return createMcpHandler(({ requestInfo }) => {
    const server = new McpServer({ name: 'personal-finance', version: '0.1.0' });
    async function invoke(action: string, args: Record<string, unknown>, write = false) {
      const url = new URL(`/api/finance/${action}`, origin ?? requestInfo?.url);
      const headers = new Headers(requestInfo?.headers);
      headers.delete('content-length');
      headers.set('content-type', 'application/json');
      const { digest, ...body } = args;
      if (typeof digest === 'string') headers.set('x-finance-preview', digest);
      else headers.delete('x-finance-preview');
      if (!write) for (const [key, value] of Object.entries(args)) url.searchParams.set(key, String(value));
      try {
        // Direct handler dispatch: no outbound request, token forwarding, or service-role client.
        const response = await dispatch(new Request(url, {
          method: write ? 'POST' : 'GET', headers,
          ...(write ? { body: JSON.stringify(body) } : {}),
        }), action);
        const value = await response.json();
        return { content: [{ type: 'text' as const, text: JSON.stringify(value) }], isError: !response.ok };
      } catch (error) {
        logServerError('mcp.tool', error);
        return { content: [{ type: 'text' as const, text: 'Finance service unavailable. No successful commit is confirmed; retry with the same request ID.' }], isError: true };
      }
    }
    const reads = [
      ['finance_context', 'context', 'Read owned accounts, wallets, categories, tags and Manila date context.', z.object({}).strict()],
      ['finance_search', 'search', 'Read complete bounded ledger activity for one report month.', z.object({ month: monthOnly }).strict()],
      ['finance_report', 'report', 'Deterministic monthly report; transfers and collections are distinct from earned income.', z.object({ month: monthOnly }).strict()],
      ['finance_budgets', 'budgets', 'Spent and left for each budget in a month (yearly budgets: January up to that month), and for each of the year\'s wallets in yearly_wallets. A wallet is only a yearly number to spend down, not an account; an entry counts in one place, a monthly budget before a wallet. Send kind "wallet" with every save_budget for a wallet. Pass budget (an id from this tool, or "none") to also list the entries counted in it. To move an entry, amend it with "budget" set to a budget id, "none" or "auto". To add or change a budget, use save_budget with every field: copy the ones that stay from here, and pass its id or it is a new budget. A change lasts until the next one already saved; a month where from_month is that same month has its own change. For one month only, first read the next month: if it has no change of its own, save the new values for the one month, then the old values from the next; if it has one, save only the first. To stop a budget, use archive_budget. All of these go through finance_preview then finance_commit. A budget that starts later only shows from its first month.', z.object({ month: monthOnly, budget: budgetFilter.optional() }).strict()],
      ['finance_audit', 'audit', 'Read owned transaction history needed to select a revision-safe undo.', z.object({ id: z.uuid() }).strict()],
    ] as const;
    for (const [name, action, description, inputSchema] of reads) server.registerTool(name, {
      description, inputSchema, annotations: { readOnlyHint: true, openWorldHint: false },
    }, async (args: Record<string, unknown>) => invoke(action, args));
    server.registerTool('finance_preview', {
      description: 'Validate and preview an operation without writes. Covers create, amend, reverse, undo, budgets (save_budget, archive_budget), staged import and settlement workflows. Show the result to the user before commit. Digest is integrity, not user consent.',
      inputSchema: requestSchema, annotations: { readOnlyHint: true, openWorldHint: false },
    }, async args => invoke('preview', args, true));
    server.registerTool('finance_commit', {
      description: 'Commit the exact previewed operation only after user authorization. Preserve request_id on ambiguous outcomes/retries. Owner checks, revisions, audit, rollback and undo are enforced by the shared database operation.',
      inputSchema: requestSchema.extend({ digest: z.string().regex(/^[a-f0-9]{64}$/) }).strict(),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    }, async args => invoke('commit', args, true));
    return server;
  }, { legacy: 'stateless', responseMode: 'auto', maxRequestBodySize: 100000, maxSubscriptions: 0 });
}

/** Local session adapter only. Never accepts bearer tokens or creates sessions. */
export function financeMcp(deps: McpDependencies) {
  const handler = financeToolHandler(deps.dispatch, deps.origin);
  return {
    close: handler.close,
    async fetch(request: Request) {
      if (!deps.enabled) return failure(404, 'MCP is disabled');
      let configured: URL;
      try { configured = new URL(deps.origin); } catch { return failure(503, 'Local MCP origin is not configured'); }
      if (!['127.0.0.1', 'localhost', '[::1]'].includes(configured.hostname) || configured.origin !== deps.origin)
        return failure(503, 'Only an explicit localhost origin is supported');
      if (new URL(request.url).origin !== deps.origin || request.headers.get('origin') !== deps.origin)
        return failure(403, 'Origin rejected');
      if (request.headers.has('authorization')) return failure(401, 'Bearer authentication is not configured');
      try {
        if (!await deps.authenticate(request)) return failure(401, 'Authenticated app session required');
      } catch (error) { logServerError('mcp.auth', error); return failure(503, 'Authentication unavailable'); }
      const response = await handler.fetch(request);
      response.headers.set('Cache-Control', 'no-store');
      return response;
    },
  };
}
