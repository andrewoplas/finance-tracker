import { linkRoute } from '@/lib/api/link-route';
import { statsLines, statsPeriod, statsWidgetJson, type LinkStats } from '@/lib/finance/stats-link';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET /api/v1/stats/{link}: the Stats page's split, income by category and spending by tag.
 * This month, or `?month=YYYY-MM` or `?year=YYYY`. Names and totals only.
 * `?format=text` returns the spending total, then one line per tag.
 */
export const GET = linkRoute<LinkStats>({
  scope: 'stats', rpc: 'stats_link_totals', unavailable: 'Stats unavailable',
  params: { names: ['month', 'year'], read: statsPeriod, help: 'Only ?month=YYYY-MM or ?year=YYYY, and ?format=text or ?format=json, are accepted' },
  json: statsWidgetJson, text: statsLines,
});
