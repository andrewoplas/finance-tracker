import { budgetJson, budgetLines, walletJson, type SpendingBudget } from '@/lib/finance/budget-status';
import { linkRoute } from '@/lib/api/link-route';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Result = { month: string; through: string; budgets: Pick<SpendingBudget, 'name' | 'kind' | 'period' | 'amount' | 'spent' | 'to_check'>[] };

/**
 * GET /api/v1/budgets/{link}: this month's budgets and the year's wallets, ready for a widget. Names and
 * totals only. `?format=text` returns one line per budget ("Gas: ₱245.78 left").
 */
export const GET = linkRoute<Result>({
  scope: 'budgets', rpc: 'budget_link_status', unavailable: 'Budgets unavailable',
  json: ({ month, through, budgets }) => ({ month, through, currency: 'PHP', 
    budgets: budgets.filter(b => b.kind !== 'wallet').map(b => budgetJson(b, month, through)),
    yearly_wallets: budgets.filter(b => b.kind === 'wallet').map(b => walletJson(b, month, through)),
  }),
  text: ({ budgets }) => budgetLines(budgets),
});
