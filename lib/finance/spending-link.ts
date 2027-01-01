/** "12345.6" → "₱12,345.60". Amounts arrive as exact decimal strings from the database. */
export function formatSpendingTotal(amount: string) {
  const [whole, cents = ''] = amount.replace(/^-/, '').split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${amount.startsWith('-') ? '−' : ''}₱${grouped}.${cents.padEnd(2, '0').slice(0, 2)}`;
}

export type LinkKind = 'spending' | 'budgets' | 'stats';
/** A link token's three addresses: the month's total, budgets with wallets, and the Stats split. */
export const widgetUrl = (origin: string, token: string, kind: LinkKind) => `${origin}/api/v1/${kind}/${token}`;
