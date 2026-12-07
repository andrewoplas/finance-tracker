import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { manilaToday, monthOnly } from '@/lib/finance/core'
import { netWorth } from '@/lib/finance/net-worth'
import { cardMonths } from '@/lib/finance/balance-setup'
import { loadAllPages } from '@/lib/finance/paged'
import { AccountsView, type AccountRow } from '@/components/accounts/accounts-view'

/** Accounts: net worth, every account's balance, setting balances, and this month on your cards. */
export default async function AccountsPage({ searchParams }: { searchParams: Promise<{ month?: string; setup?: string }> }) {
  const query = await searchParams
  const today = manilaToday()
  const month = monthOnly.safeParse(query.month).success ? query.month! : today.slice(0, 7)
  const db = await createClient()
  const { data: { user } } = await db.auth.getUser()
  if (!user) redirect('/login')

  // Both in parallel: the month's report rows (narrow fields) feed "This month on your cards".
  const [accounts, report] = await Promise.all([
    db.from('accounts')
      .select('id,name,type,balance,opening_balance,is_archived,revision')
      .eq('user_id', user.id)
      .order('created_at', { ascending: true })
      .limit(501),
    // In pages of 1,000 (the API's per-request cap) so card totals never come from a cut-off list.
    loadAllPages((from, to) => db.from('finance_report_rows')
      .select('account_id:entry->>account_id,to_account_id:entry->>to_account_id,type:entry->>type,amount:entry->>amount,report_kind:entry->>report_kind')
      .eq('user_id', user.id).eq('report_month', month)
      .order('entry->>id').range(from, to), 5000),
  ])
  if (accounts.error || accounts.data.length > 500) return <div className="act accounts">
    <div className="act-head"><div className="act-title"><h1>Accounts</h1></div></div>
    <p className="bud-note" role="alert">Your accounts couldn’t load, so no balances are shown rather than zeros. <a href="/dashboard/accounts">Try again</a></p>
  </div>

  const rows: AccountRow[] = accounts.data.map(a => ({
    id: a.id, name: a.name, type: a.type, revision: a.revision, is_archived: !!a.is_archived,
    // A balance is only real once it has been set (opening_balance known).
    balance: a.opening_balance == null || a.balance == null ? null : String(a.balance),
  }))
  const cards = rows.filter(a => a.type === 'credit-card' && !a.is_archived)
  const cardSummary = report.status === 'ok' ? cardMonths(report.rows, cards) : null

  return <AccountsView accounts={rows} worth={netWorth(accounts.data.map(a => ({ ...a, is_archived: !!a.is_archived })))}
    cards={cardSummary} month={month} today={today} setup={query.setup === '1'} />
}
