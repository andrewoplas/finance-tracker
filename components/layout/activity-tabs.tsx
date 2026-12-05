"use client";
import { usePathname, useSearchParams } from 'next/navigation';
import { MonthlyLink } from '@/components/dashboard/monthly-link';

/** Activity has two views: every transaction, and one queue of things to review
 * (SMS purchases, quick-log duplicates and ledger entries marked Needs review). */
export function ActivityTabs({ demo = false }: { demo?: boolean }) {
  const path = usePathname(), search = useSearchParams(), base = demo ? '/demo' : '/dashboard';
  const month = search.get('month');
  const links = [
    { label: 'Transactions', href: `${base}?${month ? `month=${month}&` : ''}view=transactions`, active: path === base },
    { label: 'To review', href: `${base}/inbox${month ? `?month=${month}` : ''}`, active: path.endsWith('/inbox') },
  ];
  return <nav className="workspace-tabs destination-tabs activity-tabs" aria-label="Activity sections">{links.map(link => <MonthlyLink key={link.label} href={link.href} aria-current={link.active ? 'page' : undefined}>{link.label}</MonthlyLink>)}</nav>;
}
