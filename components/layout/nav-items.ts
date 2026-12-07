export type NavPlace = { name: string; href: string; emoji: string; active: boolean; badge?: boolean };

/** The four main places, shared by the desktop sidebar and the mobile tab bar.
 * Accounts, Settings and sign-out are secondary and live outside this list. */
export function navPlaces({ pathname, view, month, demo = false }: { pathname: string; view: string | null; month: string | null; demo?: boolean }): NavPlace[] {
  const base = demo ? '/demo' : '/dashboard';
  const monthParam = month ? `month=${month}&` : '';
  const monthQuery = month ? `?month=${month}` : '';
  const onBase = pathname === base;
  return [
    { name: 'Today', emoji: '☀️', href: `${base}?${monthParam}view=overview`, active: onBase && (!view || !['transactions', 'analysis', 'reflection'].includes(view)) },
    { name: 'Activity', emoji: '🧾', badge: true, href: `${base}?${monthParam}view=transactions`, active: (onBase && view === 'transactions') || pathname === `${base}/inbox` || pathname === `${base}/transactions` },
    { name: 'Budget', emoji: '🎯', href: `${base}?${monthParam}view=analysis`, active: (onBase && view === 'analysis') || pathname === `${base}/budgets` },
    // Installments (plans) and Cards are reached from Bills.
    { name: 'Bills', emoji: '📅', href: `${base}/${demo ? 'bills' : 'recurring'}${monthQuery}`, active: [demo ? 'bills' : 'recurring', 'plans', 'cards'].some(p => pathname === `${base}/${p}`) },
  ];
}

/** Month wrap-up (the old Review page). The demo keeps its in-page reflection view. */
export function wrapUpHref(month: string | null, demo = false) {
  return demo ? `/demo?${month ? `month=${month}&` : ''}view=reflection` : `/dashboard/reports${month ? `?month=${month}` : ''}`;
}
