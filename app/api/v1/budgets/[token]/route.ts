import { budgetJson, budgetLines, type SpendingBudget } from '@/lib/finance/budget-status';
import { linkRoute } from '@/lib/api/link-route';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Result = { month: string; through: string; budgets: Pick<SpendingBudget, 'name' | 'period' | 'amount' | 'spent' | 'to_check'>[] };

/**
 * GET /api/v1/budgets/{link}: this month's budgets, ready for a widget. Names and
 * totals only. `?format=text` returns one line per budget ("Gas: ₱245.78 left").
 */
export const GET = linkRoute<Result>({
  scope: 'budgets', rpc: 'budget_link_status', unavailable: 'Budgets unavailable',
  json: ({ month, through, budgets }) => ({ month, through, currency: 'PHP', budgets: budgets.map(b => budgetJson(b, month, through)) }),
  text: ({ budgets }) => budgetLines(budgets),
});
