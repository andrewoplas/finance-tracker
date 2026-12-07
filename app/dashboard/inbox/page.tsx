import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { manilaToday } from '@/lib/finance/core';
import { loadQuickLook, type QuickLookData } from '@/lib/finance/quick-look-server';
import { QuickLook } from '@/components/review/quick-look';

/** Quick look: one thing to check at a time (entries marked "needs a look", card texts
 * and possible quick-log repeats). Connection setup lives in Settings → Connections. */
export default async function QuickLookPage() {
  const db = await createClient();
  const { data: { user } } = await db.auth.getUser();
  if (!user) redirect('/login');
  let data: QuickLookData | null = null, problem = '';
  try {
    data = await loadQuickLook(db, user.id);
  } catch (error) {
    problem = error instanceof Error ? error.message : 'Please try again in a moment.';
  }
  if (!data) return <section className="ql ql-card ql-end" role="alert">
    <h1>Quick look couldn’t load</h1>
    <p>{problem}</p>
    <div className="ql-actions"><a className="ql-btn ql-btn-lime" href="/dashboard/inbox">Try again</a></div>
  </section>;
  return <QuickLook {...data} today={manilaToday()} />;
}
