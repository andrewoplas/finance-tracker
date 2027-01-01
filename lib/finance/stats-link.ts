import { minor } from './core';
import { isNavigableMonth } from './monthly-navigation';
import { formatSpendingTotal } from './spending-link';
import { finePercent, wholePercent } from './stats';

type Side = { total: string; groups: { name: string; amount: string }[] };
/** What `stats_link_totals` returns. Amounts are exact decimal strings, biggest group first. */
export type LinkStats = { period: string; income: Side; spent: Side };

/** The period in the address: none means this month; null means the address is wrong. */
export function statsPeriod(params: URLSearchParams): { p_period?: string } | null {
  const months = params.getAll('month'), years = params.getAll('year');
  if (months.length + years.length > 1) return null;
  if (months.length) return isNavigableMonth(months[0]) ? { p_period: months[0] } : null;
  if (years.length) return isNavigableMonth(`${years[0]}-01`) ? { p_period: years[0] } : null;
  return {};
}

const side = ({ total, groups }: Side) => ({
  total, formatted: formatSpendingTotal(total),
  groups: groups.map(({ name, amount }) => ({
    name, amount, percent: parseFloat(finePercent(minor(amount), minor(total))), formatted: formatSpendingTotal(amount),
  })),
});

export const statsWidgetJson = ({ period, income, spent }: LinkStats) =>
  ({ period, currency: 'PHP', income: side(income), spent: side(spent) });

/** "Spent ₱12,345.60", then "Food: ₱6,200.00 (50%)" per tag. Spending only, like the other addresses. */
export const statsLines = ({ spent }: LinkStats) => [
  `Spent ${formatSpendingTotal(spent.total)}`,
  ...spent.groups.map(({ name, amount }) => `${name}: ${formatSpendingTotal(amount)} (${wholePercent(minor(amount), minor(spent.total))})`),
].join('\n');
