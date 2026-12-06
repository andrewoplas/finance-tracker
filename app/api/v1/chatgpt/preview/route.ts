import { handleChatGptQuickLog } from '@/lib/finance/quick-log/chatgpt';
import { handleQuickLog } from '@/lib/finance/quick-log/http';
import { API_KEY_BEARER, apiExpenseRpc } from '@/lib/api/expense';
import { anonApiRpc, apiConfigured } from '@/lib/api/anon-rpc';
import { json } from '@/lib/finance/sms/http';
import { logConfigError } from '@/lib/server/log-error';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Requires Authorization: Bearer ft_key_… (an app API key); the key selects the owner.
export function POST(request: Request) {
  if (!apiConfigured()) { logConfigError('chatgpt-quick-log'); return json({ error: 'Expense logging is not configured' }, 503); }
  return handleChatGptQuickLog(request, 'preview', forwarded => handleQuickLog(forwarded, apiExpenseRpc(anonApiRpc), API_KEY_BEARER));
}
