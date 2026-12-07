import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { BillsView } from '@/components/bills/bills-view'
import { manilaToday } from '@/lib/finance/core'
import { installmentPlans, type BillItem } from '@/lib/finance/bills'

/** Bills and paydays (URL kept as /dashboard/recurring). */
export default async function RecurringPage() {
  const db = await createClient()
  const { data: { user } } = await db.auth.getUser()
  if (!user) redirect('/login')
  const today = manilaToday()

  const [recurring, balances, plans] = await Promise.all([
    db.from('recurring_transactions')
      .select('id,description,amount,type,frequency,next_date,next_time,is_active,anchor_day,account:accounts(name),category:categories(name)')
      .eq('user_id', user.id)
      .order('next_date')
      .limit(501),
    // Card installments: every item of each plan (paid ones too, for the progress bar).
    db.from('installment_balances').select('plan_id,due_date,amount,remaining').eq('user_id', user.id).order('due_date').limit(2001),
    db.from('installment_plans').select('id,purchase:transactions(description)').eq('user_id', user.id).limit(501),
  ])

  const error = recurring.error ? 'Your bills couldn’t load. Please try again in a moment.'
    : (recurring.data?.length ?? 0) > 500 ? 'Too many repeating bills to show here, so none are shown rather than a partial list.' : undefined
  const items: BillItem[] = error ? [] : (recurring.data ?? []).map(row => ({
    id: row.id,
    description: row.description,
    amount: String(row.amount),
    type: row.type,
    frequency: row.frequency,
    next_date: row.next_date,
    next_time: row.next_time,
    is_active: row.is_active !== false,
    anchor_day: row.anchor_day,
    account: (row.account as { name?: string } | null)?.name ?? null,
    category: (row.category as { name?: string } | null)?.name ?? null,
  }))
  const installmentsLoaded = !balances.error && !plans.error && (balances.data?.length ?? 0) <= 2000 && (plans.data?.length ?? 0) <= 500
  const names = new Map((plans.data ?? []).map(plan => [plan.id, (plan.purchase as { description?: string | null } | null)?.description ?? '']))
  const installments = installmentsLoaded ? installmentPlans(balances.data ?? [], names) : null

  return <BillsView items={items} installments={installments} today={today} error={error} />
}
