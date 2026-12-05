import { MonthlyReflection } from "@/components/reports/monthly-reflection";
import { TrendChart } from "@/components/reports/trend-chart";
import { MonthClose, type CloseItem } from "@/components/reports/month-close";
import { monthOnly } from "@/lib/finance/core";
import { PageHeading } from "@/components/layout/page-heading";
import { createClient } from "@/lib/supabase/server";
import {
  manilaToday,
  monthlyReport,
  type LedgerEntry,
} from "@/lib/finance/core";
import Link from "next/link";
import { redirect } from 'next/navigation'
const money = (minor: number) =>
  new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP" }).format(
    minor / 100,
  );
export default async function ReportsPage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const query = await searchParams;
  const month = monthOnly.safeParse(query.month).success ? query.month! : manilaToday().slice(0, 7);
  const months = Array.from({ length: 6 }, (_, i) => {
    const d = new Date(`${month}-01T00:00:00Z`);
    d.setUTCMonth(d.getUTCMonth() - i);
    return d.toISOString().slice(0, 7);
  });
  const db = await createClient();
  const {
    data: { user },
  } = await db.auth.getUser();
  if (!user) redirect('/login');
  const today = manilaToday();
  const [{ data, error }, reflection, pending, quickInbox, smsInbox, accounts, overdue] = await Promise.all([
    db
    .from("finance_report_rows")
    .select("entry")
    .eq("user_id", user.id)
    .gte("report_month", months[5])
    .lte("report_month", month)
    .limit(1001),
    db.from('retro_plans').select('notes').eq('user_id', user.id).eq('month', month).maybeSingle(),
    // Month-close checks: head-only counts and a narrow account read.
    db.from('transactions').select('id', { count: 'exact', head: true }).eq('user_id', user.id).eq('report_month', month).eq('review_status', 'pending'),
    db.from('quick_log_inbox').select('id', { count: 'exact', head: true }).eq('user_id', user.id).eq('state', 'needs_review'),
    db.from('card_sms_inbox').select('id', { count: 'exact', head: true }).eq('user_id', user.id).eq('state', 'needs_review'),
    db.from('accounts').select('opening_balance').eq('user_id', user.id).eq('is_archived', false).limit(1001),
    db.from('recurring_transactions').select('id', { count: 'exact', head: true }).eq('user_id', user.id).eq('is_active', true).lt('next_date', today),
  ]);
  if (error || !data || data.length > 1000)
    return (
      <div className="surface" role="alert">
        <h2>Reports unavailable</h2>
        <p>
          We could not load a complete ledger. No partial or zero totals are
          shown.
        </p>
        <a className="text-button" href="/dashboard/reports">
          Retry
        </a>
      </div>
    );
  const entries = data
    .map((row) => row.entry as unknown as Record<string, unknown>)
    .map((t) => ({
      ...t,
      amount: String(t.amount),
      personal_amount: String(t.personal_amount),
    })) as LedgerEntry[];
  const trend = [...months].reverse();
  const reports = trend.map((m) => monthlyReport(entries, m));
  const unknownBalances = accounts.error ? null : (accounts.data ?? []).filter((a) => a.opening_balance === null).length;
  const inboxCount = quickInbox.error || smsInbox.error ? null : (quickInbox.count ?? 0) + (smsInbox.count ?? 0);
  const closeItems: CloseItem[] = [
    { label: 'Review ledger entries', done: pending.error ? null : pending.count === 0, detail: pending.error ? 'Could not check' : `${pending.count ?? 0} marked Needs review in ${month}`, href: `/dashboard?month=${month}&view=transactions&filter=pending` },
    { label: 'Clear the To review queue', done: inboxCount === null ? null : inboxCount === 0, detail: inboxCount === null ? 'Could not check' : `${inboxCount} SMS or quick-log items waiting`, href: '/dashboard/inbox' },
    { label: 'Match account balances', done: unknownBalances === null ? null : unknownBalances === 0, detail: unknownBalances === null ? 'Could not check' : unknownBalances ? `${unknownBalances} with an unknown opening balance` : 'Every active account has a known balance', href: '/dashboard/plans#reconcile' },
    { label: 'Catch up recurring payments', done: overdue.error ? null : overdue.count === 0, detail: overdue.error ? 'Could not check' : `${overdue.count ?? 0} active schedules overdue`, href: '/dashboard/recurring' },
    { label: 'Write a reflection', done: reflection.error ? null : !!reflection.data?.notes?.trim(), detail: reflection.error ? 'Could not check' : reflection.data?.notes?.trim() ? 'Saved for this month' : 'A few lines on how the month went', href: '#reflection' },
  ];
  return (
    <div className="brand-page">
      <PageHeading title="Monthly review" description="Totals, the six-month trend, your reflection and a checklist to close the month." />
      <form className="report-month-picker" method="GET"><label className="workflow-field">Report month<input type="month" name="month" defaultValue={month} required /></label><button className="solid-button">View month</button></form>
      <MonthClose month={month} items={closeItems} />
      <TrendChart months={trend} income={reports.map((r) => r.income)} spending={reports.map((r) => r.spending)} />
      <div id="reflection" />
      <MonthlyReflection key={month} month={month} notes={reflection.data?.notes ?? ''} unavailable={!!reflection.error} />
      <div className="surface report-surface">
        <div className="report-table-wrap" role="region" aria-label="Six-month finance report" tabIndex={0}>
        <table className="report-table">
          <caption className="sr-only">Monthly report totals in Philippine pesos</caption>
          <thead>
            <tr>
              {[
                "Month",
                "Earned income",
                "Collections",
                "Spending",
                "Personal share",
                "Allocated to others",
                "Net report amount*",
              ].map((h) => (
                <th key={h} scope="col">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {months.map((month) => {
              const r = monthlyReport(entries, month);
              return (
                <tr key={month}>
                  <td>
                    <Link
                      className="text-button"
                      href={`/dashboard?month=${month}`}
                    >
                      {month}
                    </Link>
                  </td>
                  {[
                    r.income,
                    r.collected,
                    r.spending,
                    r.personal,
                    r.recoverable,
                    r.net,
                  ].map((n, i) => (
                    <td key={i}>{money(n)}</td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
        </div>
        <p className="muted">
          *Income plus collected reimbursements minus spending on report-month
          basis; this is not a bank balance or a paid-date cashflow statement.
          Transfers and card settlements are excluded from spending. Allocated
          shares do not imply reimbursement has been collected.
        </p>
      </div>
    </div>
  );
}
