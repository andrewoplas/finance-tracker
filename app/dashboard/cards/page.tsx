import Link from 'next/link'
import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { PageHeading } from '@/components/layout/page-heading'
import { withVerifiedBalance } from '@/lib/finance/balances'
import { manilaToday, minor, monthOnly, type LedgerEntry } from '@/lib/finance/core'

const BillsBackLink = () => <Link className="app-back-link" href="/dashboard/recurring">← Bills</Link>
const money = (cents: number) => new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP' }).format(cents / 100)
const monthLabel = (month: string) => new Intl.DateTimeFormat('en', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${month}-01T00:00:00Z`))

/** Credit card view by report month: what each card charged this month, split
 * into purchases, installments billed and payments/refunds. There is no
 * statement closing day in the schema, so the report month stands in for the
 * statement period. */
export default async function CardsPage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const query = await searchParams
  const month = monthOnly.safeParse(query.month).success ? query.month! : manilaToday().slice(0, 7)
  const db = await createClient()
  const { data: { user } } = await db.auth.getUser()
  if (!user) redirect('/login')
  const [cards, rows] = await Promise.all([
    db.from('accounts').select('id,name,balance,opening_balance,is_archived').eq('user_id', user.id).eq('type', 'credit-card').order('name').limit(100),
    db.from('finance_report_rows').select('entry').eq('user_id', user.id).eq('report_month', month).limit(1001),
  ])
  if (cards.error || rows.error || !rows.data || rows.data.length > 1000) {
    return <div className="brand-page"><BillsBackLink /><div className="surface" role="alert"><h2>Cards could not load</h2><p>No partial card totals are shown.</p><a className="text-button" href="/dashboard/cards">Retry</a></div></div>
  }
  const entries = rows.data.map(row => row.entry as unknown as LedgerEntry & { to_account_id?: string | null })
  const active = (cards.data ?? []).filter(card => !card.is_archived)
  const statements = active.map(card => {
    const charges = entries.filter(e => e.account_id === card.id && e.type === 'expense' && e.report_kind !== 'installment')
    const installments = entries.filter(e => e.account_id === card.id && e.type === 'expense' && e.report_kind === 'installment')
    const credits = entries.filter(e => (e.type === 'transfer' && e.to_account_id === card.id) || (e.type === 'income' && e.account_id === card.id))
    const sum = (list: LedgerEntry[]) => list.reduce((n, e) => n + minor(String(e.amount)), 0)
    const verified = withVerifiedBalance(card)
    return { card, verified, charges, installments, credits, chargeTotal: sum(charges), installmentTotal: sum(installments), creditTotal: sum(credits) }
  })
  return <div className="brand-page cards-page">
    <BillsBackLink />
    <PageHeading title="Cards" description={`What each credit card charged in ${monthLabel(month)}. Uses the report month as the statement period.`} />
    <form className="report-month-picker" method="GET"><label className="workflow-field">Month<input type="month" name="month" defaultValue={month} required /></label><button className="solid-button">View month</button></form>
    {!statements.length && <p className="empty-copy">No credit card accounts yet. <Link className="text-button" href="/dashboard/accounts">Add one in Accounts</Link></p>}
    {statements.map(s => <section key={s.card.id} className="surface card-statement" aria-labelledby={`card-${s.card.id}`}>
      <div className="card-statement-heading">
        <h2 id={`card-${s.card.id}`}>{s.card.name}</h2>
        <span className="muted">{s.verified.balance === null ? 'Balance unknown' : String(s.verified.balance).startsWith('-') ? `${money(minor(String(s.verified.balance).slice(1)))} owed` : `${money(minor(String(s.verified.balance)))} credit`}</span>
      </div>
      <dl className="card-statement-totals">
        <div><dt>Purchases</dt><dd>{money(s.chargeTotal)}</dd></div>
        <div><dt>Installments billed</dt><dd>{money(s.installmentTotal)}</dd></div>
        <div><dt>Payments & credits</dt><dd>{money(s.creditTotal)}</dd></div>
        <div><dt>Charged this month</dt><dd><b>{money(s.chargeTotal + s.installmentTotal)}</b></dd></div>
      </dl>
      {[...s.charges, ...s.installments].length > 0 && <details><summary>{s.charges.length + s.installments.length} items</summary><ul className="card-statement-items">
        {[...s.charges, ...s.installments].sort((a, b) => (b.bill_date ?? b.date).localeCompare(a.bill_date ?? a.date)).map(e => <li key={e.id}>
          <span><b>{e.description || 'Transaction'}</b><small>{e.report_kind === 'installment' ? `Installment · billed ${e.bill_date ?? e.date}` : e.date}</small></span>
          <span>{money(minor(String(e.amount)))}</span>
        </li>)}
      </ul></details>}
    </section>)}
  </div>
}
