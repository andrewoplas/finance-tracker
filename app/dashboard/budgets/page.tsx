import { PlanningTabs } from "@/components/layout/planning-tabs";
import { createClient } from '@/lib/supabase/server'
import { PageHeading } from '@/components/layout/page-heading'
import { BudgetList } from '@/components/budgets/budget-list'
import { AddBudgetButton } from '@/components/budgets/add-budget-button'
import { redirect } from 'next/navigation'
import { spentByCategory } from '@/lib/finance/budget'
import { manilaToday, type LedgerEntry } from '@/lib/finance/core'

export default async function BudgetsPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')

  // Get budgets with categories
  const { data: budgets } = await supabase
    .from('budgets')
    .select(`
      *,
      category:categories(name, icon, color)
    `)
    .eq('user_id', user.id)

  // Same calculation as the Overview spending plan: this Manila report month,
  // including card installments billed this month.
  const month = manilaToday().slice(0, 7)
  const { data: rows, error } = await supabase
    .from('finance_report_rows')
    .select('entry')
    .eq('user_id', user.id)
    .eq('report_month', month)
    .limit(1001)
  if (error || !rows || rows.length > 1000) {
    return <div className="surface" role="alert"><h2>Budgets could not load</h2><p>This month&apos;s spending did not load completely, so no totals are shown.</p><a className="text-button" href="/dashboard/budgets">Retry</a></div>
  }
  const spentCents = spentByCategory((rows ?? []).map(row => row.entry as unknown as LedgerEntry), month)
  const spent = Object.fromEntries([...spentCents].map(([id, cents]) => [id, cents / 100]))

  return (
    <div className="brand-page space-y-6">
      <PlanningTabs />
      <PageHeading title="Budgets" description="Set a spending limit for each category and see how the month is going." action={<AddBudgetButton />} />

      <BudgetList budgets={budgets || []} spentByCategory={spent} />
    </div>
  )
}
