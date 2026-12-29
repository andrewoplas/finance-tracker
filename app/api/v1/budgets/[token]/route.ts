import { budgetLines, widgetJson } from '@/lib/finance/budget-status';
import { linkRoute } from '@/lib/api/link-route';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET /api/v1/budgets/{link}: this month's budgets and the year's wallets, ready for a
 * widget. Names and totals only. `?format=text` returns one line each ("Gas: ₱245.78 left").
 */
export const GET = linkRoute<Parameters<typeof widgetJson>[0]>({
  scope: 'budgets', rpc: 'budget_link_status', unavailable: 'Budgets unavailable',
  json: widgetJson, text: ({ budgets }) => budgetLines(budgets),
});
