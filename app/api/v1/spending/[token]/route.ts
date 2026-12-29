import { formatSpendingTotal } from '@/lib/finance/spending-link';
import { linkRoute } from '@/lib/api/link-route';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Result = { month: string; through: string; expenses: string; count: number };

/**
 * GET /api/v1/spending/{link}: this month's expense total so far, in PHP.
 * `?format=text` returns just "₱12,345.67" for widgets.
 */
export const GET = linkRoute<Result>({
  scope: 'spending', rpc: 'spending_link_month_expenses', unavailable: 'Spending total unavailable',
  json: result => ({ ...result, currency: 'PHP', formatted: formatSpendingTotal(result.expenses) }),
  text: result => formatSpendingTotal(result.expenses),
});
