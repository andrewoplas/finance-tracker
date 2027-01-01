import { redirect } from "next/navigation";
import { StatsPeriod, StatsView } from "@/components/stats/stats-view";
import { createClient, getAuthUser } from "@/lib/supabase/server";
import { manilaToday, monthOnly } from "@/lib/finance/core";
import { loadAllPages } from "@/lib/finance/paged";
import { monthOfYear, statsBreakdown, statsHref, type StatsEntry } from "@/lib/finance/stats";
import { isReportYear } from "@/lib/finance/year-report";

/** Entries in the period above which no totals are shown (rather than partial ones). */
const ROW_CEILING = 20000;
/** The API's per-request cap. A full page of names may be cut off, so it counts as a failure. */
const NAME_LIMIT = 1000;

/** Stats: /dashboard/stats?month=YYYY-MM or ?year=YYYY, with &tab=income for income. */
export default async function StatsPage({ searchParams }: { searchParams: Promise<{ month?: string; year?: string; tab?: string }> }) {
  const query = await searchParams;
  const today = manilaToday();
  const year = isReportYear(query.year) ? query.year : undefined;
  const month = year ? monthOfYear(year, today) : monthOnly.safeParse(query.month).success ? query.month! : today.slice(0, 7);
  const db = await createClient();
  const user = await getAuthUser(db);
  if (!user) redirect("/login");

  const [rows, tags, categories] = await Promise.all([
    // Only income and spending, and only the fields the split needs, in a stable order.
    loadAllPages(
      (from, to) => db.from("finance_report_rows")
        .select("type:entry->>type,amount:entry->>amount,category_id:entry->>category_id,tag_ids:entry->tag_ids")
        .eq("user_id", user.id)
        .gte("report_month", year ? `${year}-01` : month).lte("report_month", year ? `${year}-12` : month)
        .in("entry->>type", ["income", "expense"]).neq("entry->>report_kind", "collection")
        .order("report_month").order("entry->>id").range(from, to),
      ROW_CEILING),
    db.from("tags").select("id,name").eq("user_id", user.id).limit(NAME_LIMIT),
    db.from("categories").select("id,name").eq("user_id", user.id).eq("type", "income").limit(NAME_LIMIT),
  ]);
  // Without the names everything would look untagged, so show nothing rather than that.
  const named = !tags.error && !categories.error && tags.data.length < NAME_LIMIT && categories.data.length < NAME_LIMIT;
  if (rows.status !== "ok" || !named) return <div className="wrap stats">
    <StatsPeriod month={month} year={year} today={today} />
    <section className="app-card wrap-error" role="alert">
      <h2>Your stats couldn’t load</h2>
      <p>{rows.status === "too-many" ? "There are too many entries here to add up, so no totals are shown rather than wrong ones." : "We’re not showing zeros in place of your real numbers."}</p>
      <a className="txe-btn txe-btn-ink" href={statsHref("/dashboard", year ?? month, query.tab === "income" ? "income" : "spent")}>Try again</a>
    </section>
  </div>;
  const entries = rows.rows.map(row => ({
    type: row.type, amount: String(row.amount), category_id: row.category_id,
    tag_ids: Array.isArray(row.tag_ids) ? row.tag_ids : [],
  })) as StatsEntry[];
  return <StatsView month={month} year={year} today={today} stats={statsBreakdown(entries, tags.data, categories.data)} />;
}
