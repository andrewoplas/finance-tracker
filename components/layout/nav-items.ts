import { ArrowLeftRight, BarChart3, Home, Target, type LucideIcon } from 'lucide-react';

export type NavPlace = { name: string; href: string; icon: LucideIcon; active: boolean };

/** The four main places, shared by the desktop sidebar and the mobile tab bar.
 * Settings, Accounts and sign-out are secondary and live outside this list. */
export function navPlaces({ pathname, view, month, demo = false }: { pathname: string; view: string | null; month: string | null; demo?: boolean }): NavPlace[] {
  const base = demo ? '/demo' : '/dashboard';
  const monthParam = month ? `month=${month}&` : '';
  const onBase = pathname === base;
  return [
    { name: 'Home', href: `${base}?${monthParam}view=overview`, icon: Home, active: onBase && (!view || !['transactions', 'analysis', 'reflection'].includes(view)) },
    { name: 'Activity', href: `${base}?${monthParam}view=transactions`, icon: ArrowLeftRight, active: (onBase && view === 'transactions') || pathname === `${base}/inbox` },
    { name: 'Plan', href: `${base}?${monthParam}view=analysis`, icon: Target, active: (onBase && view === 'analysis') || ['plans', 'budgets', 'recurring', 'cards'].some(p => pathname === `${base}/${p}`) },
    { name: 'Review', href: demo ? `${base}?${monthParam}view=reflection` : `/dashboard/reports${month ? `?month=${month}` : ''}`, icon: BarChart3, active: pathname.endsWith('/reports') || (onBase && view === 'reflection') },
  ];
}
