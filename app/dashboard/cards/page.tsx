import { redirect } from 'next/navigation'
import { monthOnly } from '@/lib/finance/core'

/** The per-card month summary now lives on Accounts ("This month on your cards"). */
export default async function CardsPage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const query = await searchParams
  redirect(`/dashboard/accounts${monthOnly.safeParse(query.month).success ? `?month=${query.month}` : ''}#cards`)
}
