import { redirect } from 'next/navigation'
import { monthOnly } from '@/lib/finance/core'

/** The old Budgets page: budgets now live on the Budget page (by tag). Keeps the month. */
export default async function BudgetsPage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const { month } = await searchParams
  redirect(`/dashboard?${monthOnly.safeParse(month).success ? `month=${month}&` : ''}view=analysis`)
}
