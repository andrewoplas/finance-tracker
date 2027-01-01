import { StatsView } from "@/components/stats/stats-view";
import { manilaToday, monthOnly } from "@/lib/finance/core";
import { demoTags, demoWrapUpEntries } from "@/lib/finance/demo";
import { monthOfYear, statsBreakdown } from "@/lib/finance/stats";
import { isReportYear } from "@/lib/finance/year-report";

const salary = { id: "20000000-0000-4000-8000-000000000009", name: "Salary" };

/** Demo Stats: made-up entries, nothing dated after today. */
export default async function DemoStatsPage({ searchParams }: { searchParams: Promise<{ month?: string; year?: string }> }) {
  const query = await searchParams;
  const today = manilaToday();
  const year = isReportYear(query.year) ? query.year : undefined;
  const month = year ? monthOfYear(year, today) : monthOnly.safeParse(query.month).success ? query.month! : today.slice(0, 7);
  const months = year ? Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, "0")}`) : [month];
  const entries = months.flatMap(demoWrapUpEntries).filter(entry => entry.date <= today)
    .map(entry => entry.type === "income" ? { ...entry, category_id: salary.id } : entry);
  return <>
    <div className="demo-banner"><span><b>Demo</b> · Made-up numbers. Nothing is saved.</span></div>
    <StatsView demo month={month} year={year} today={today} stats={statsBreakdown(entries, demoTags, [salary])} />
  </>;
}
