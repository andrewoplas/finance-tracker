import { financeToolHandler } from './finance-server';
import { apiDispatch, gateApiKey, type ApiRpc } from '../api/finance-api';

/**
 * Remote bearer MCP. Disabled unless explicitly enabled (404). Every HTTP request
 * must carry `Authorization: Bearer ft_key_…`; the key is checked (and rate
 * limited) in the database before the SDK sees the request. Tools dispatch to
 * the same handler as the REST API.
 */
export function remoteFinanceMcp(deps: { enabled: boolean; rpc: ApiRpc }) {
  const handler = financeToolHandler(apiDispatch(deps.rpc), null);
  return {
    close: handler.close,
    async fetch(request: Request) {
      const gate = await gateApiKey(request, deps.enabled, deps.rpc);
      if (gate instanceof Response) return gate;
      const response = await handler.fetch(request);
      response.headers.set('Cache-Control', 'no-store');
      return response;
    },
  };
}
