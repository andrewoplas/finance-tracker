import type { QuickRpc } from '../finance/quick-log/http';
import type { ApiRpc } from './finance-api';

/** API keys for the expense shorthand endpoints (one duplicated Bearer prefix tolerated). */
export const API_KEY_BEARER = /^Bearer (?:Bearer )?(ft_key_[a-f0-9]{64})$/;

/**
 * Adapts handleQuickLog's submit_quick_log call to public.api_request, which runs
 * the same quick-log body for the key's owner (preview: read or write key;
 * commit: write key) with receipts namespaced by the key.
 */
export const apiExpenseRpc = (rpc: ApiRpc): QuickRpc => ({ p_token, p_request_id, p_text, p_action, p_date, p_digest }) => rpc({
  p_key: p_token,
  p_action: p_action === 'commit' ? 'expense_commit' : 'expense_preview',
  p_args: { request_id: p_request_id, text: p_text, ...(p_date ? { date: p_date } : {}), ...(p_digest ? { digest: p_digest } : {}) },
});
