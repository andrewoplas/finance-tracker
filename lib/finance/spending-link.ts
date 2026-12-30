/** "12345.6" → "₱12,345.60". Amounts arrive as exact decimal strings from the database. */
export function formatSpendingTotal(amount: string) {
  const [whole, cents = ''] = amount.replace(/^-/, '').split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${amount.startsWith('-') ? '−' : ''}₱${grouped}.${cents.padEnd(2, '0').slice(0, 2)}`;
}

export type LinkKind = 'spending' | 'budgets';
/** A link token's two addresses: the month's total, and budgets with wallets. */
export const widgetUrl = (origin: string, token: string, kind: LinkKind) => `${origin}/api/v1/${kind}/${token}`;
