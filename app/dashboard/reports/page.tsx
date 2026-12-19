import { redirect } from "next/navigation";
import { createClient, getAuthUser } from "@/lib/supabase/server";
import { manilaToday, monthOnly, monthlyReport, type LedgerEntry } from "@/lib/finance/core";
import { looseEnds, sixMonths, whereItWent, type WhereItWent } from "@/lib/finance/wrap-up";
import { WrapUpView } from "@/components/reports/wrap-up-view";
import { PeriodPicker } from "@/components/dashboard/period-picker";
import { loadAllPages } from "@/lib/finance/paged";
import { quickLookSince } from "@/lib/finance/quick-look";
import { shiftMonth } from "@/lib/finance/monthly-navigation";

/** Six months of report rows above which no totals are shown (rather than partial ones). */
const ROW_CEILING = 20000;

type WrapUpRpcPayload = {
  reports: ReturnType<typeof monthlyReport>[];
  where: WhereItWent[] | null;
  notes: string;
  loose: {
    pending_in_month: number | null;
    waiting_texts: number | null;
    unset_balances: number | null;
    overdue_bills: number | null;
  };
};

const isMissingRpc = (error: { code?: string } | null | undefined) =>
  !!error && (error.code === "PGRST202" || error.code === "42883");

/** Month wrap-up (URL kept as /dashboard/reports?month=YYYY-MM). */
export default async function WrapUpPage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const query = await searchParams;
  const today = manilaToday();
  const month = monthOnly.safeParse(query.month).success ? query.month! : today.slice(0, 7);
  const months = sixMonths(month);
  const db = await createClient();
  const user = await getAuthUser(db);
  if (!user) redirect("/login");

  // Fast single-round-trip RPC path: aggregates 6 months of totals and the active
  // month's top tags in SQL. Falls back to paged queries if the migration isn't applied.
  const rpc = await db.rpc("wrap_up_summary", { p_month: month, p_today: today });
  if (!rpc.error && rpc.data && typeof rpc.data === "object") {
    const p = rpc.data as unknown as WrapUpRpcPayload;
    return <WrapUpView data={{
      month, today,
      reports: p.reports,
      where: p.where,
      loose: looseEnds({
        month, today,
        pendingInMonth: p.loose.pending_in_month,
        waitingTexts: p.loose.waiting_texts,
        unsetBalances: p.loose.unset_balances,
        overdueBills: p.loose.overdue_bills,
      }),
      notes: p.notes ?? "",
      notesUnavailable: false,
    }} />;
  }
  if (rpc.error && !isMissingRpc(rpc.error)) return <div className="wrap">
    <div className="wrap-top"><p className="today-hi">Month wrap-up</p><PeriodPicker month={month} /></div>
    <section className="app-card wrap-error" role="alert">
      <h2>Your wrap-up couldn’t load</h2>
      <p>We’re not showing zeros in place of your real numbers.</p>
      <a className="txe-btn txe-btn-ink" href={`/dashboard/reports?month=${month}`}>Try again</a>
    </section>
  </div>;
  const [rows, tags, reflection, pending, quickInbox, smsInbox, unset, overdue] = await Promise.all([
    // Only the fields the totals and "Where it went" need, in pages of 1,000 (the API's
    // per-request cap) with a stable order, so no row is silently left out.
    loadAllPages(
      (from, to) => db.from("finance_report_rows")
        .select("report_month,type:entry->>type,amount:entry->>amount,personal_amount:entry->>personal_amount,attribution:entry->>attribution,report_kind:entry->>report_kind,tag_ids:entry->tag_ids")
        .eq("user_id", user.id).gte("report_month", months[0]).lte("report_month", month)
        .order("report_month").order("entry->>id").range(from, to),
      ROW_CEILING),
    db.from("tags").select("id,name").eq("user_id", user.id).limit(501),
    db.from("retro_plans").select("notes").eq("user_id", user.id).eq("month", month).maybeSingle(),
    // Loose ends: head-only counts.
    // In Quick look's range, count what Quick look shows (by entry date); before that, what Activity's "needs a look" filter shows (by month).
    month >= quickLookSince(today).slice(0, 7)
      ? db.from("transactions").select("id", { count: "exact", head: true }).eq("user_id", user.id).eq("review_status", "pending").gte("date", `${month}-01`).lt("date", `${shiftMonth(month, 1)}-01`)
      : db.from("transactions").select("id", { count: "exact", head: true }).eq("user_id", user.id).eq("report_month", month).eq("review_status", "pending"),
    db.from("quick_log_inbox").select("id", { count: "exact", head: true }).eq("user_id", user.id).eq("state", "needs_review"),
    db.from("card_sms_inbox").select("id", { count: "exact", head: true }).eq("user_id", user.id).eq("state", "needs_review"),
    db.from("accounts").select("id", { count: "exact", head: true }).eq("user_id", user.id).eq("is_archived", false).is("opening_balance", null),
    db.from("recurring_transactions").select("id", { count: "exact", head: true }).eq("user_id", user.id).eq("is_active", true).lt("next_date", today),
  ]);
  if (rows.status !== "ok") return <div className="wrap">
    <div className="wrap-top"><p className="today-hi">Month wrap-up</p><PeriodPicker month={month} /></div>
    <section className="app-card wrap-error" role="alert">
      <h2>Your wrap-up couldn’t load</h2>
      <p>{rows.status === "too-many" ? "There are too many entries in these six months to add up here, so no totals are shown rather than wrong ones." : "We’re not showing zeros in place of your real numbers."}</p>
      <a className="txe-btn txe-btn-ink" href={`/dashboard/reports?month=${month}`}>Try again</a>
    </section>
  </div>;
  const entries = rows.rows.map(row => ({
    type: row.type, report_month: row.report_month, report_kind: row.report_kind, attribution: row.attribution,
    amount: String(row.amount), personal_amount: row.personal_amount == null ? "0.00" : String(row.personal_amount),
    tag_ids: Array.isArray(row.tag_ids) ? row.tag_ids as string[] : [],
  })) as unknown as LedgerEntry[];
  const reports = months.map(m => monthlyReport(entries, m));
  const inbox = quickInbox.error || smsInbox.error ? null : (quickInbox.count ?? 0) + (smsInbox.count ?? 0);
  return <WrapUpView data={{
    month, today, reports,
    // Without tag names every entry would look untagged, so show nothing rather than that.
    where: tags.error || (tags.data?.length ?? 0) > 500 ? null : whereItWent(entries, month, tags.data ?? []),
    loose: looseEnds({
      month, today,
      pendingInMonth: pending.error ? null : pending.count ?? 0,
      waitingTexts: inbox,
      unsetBalances: unset.error ? null : unset.count ?? 0,
      overdueBills: overdue.error ? null : overdue.count ?? 0,
    }),
    notes: reflection.data?.notes ?? "",
    notesUnavailable: !!reflection.error,
  }} />;
}
