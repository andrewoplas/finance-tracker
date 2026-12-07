import { MonthlyOverview } from "@/components/dashboard/monthly-overview";
import { demoEntries, demoCategories, demoTags, demoTagBudgets, demoBudgetHistory, demoWrapUpEntries, demoAccounts } from "@/lib/finance/demo";
import { looseEnds, sixMonths, whereItWent } from "@/lib/finance/wrap-up";
import { isReportYear } from "@/lib/finance/year-report";
import { manilaToday, monthOnly, monthlyReport } from "@/lib/finance/core";
import { shiftMonth } from "@/lib/finance/monthly-navigation";
import { demoQuickLookItems } from "@/lib/finance/demo-quick-look";

export default async function DemoPage({
  searchParams,
}: {
  searchParams: Promise<{ year?: string; month?: string; view?: string; filter?: string }>;
}) {
  const query = await searchParams;
  const year = isReportYear(query.year) && (!query.view || query.view === "overview") ? query.year : undefined;
  const today = manilaToday();
  const month = monthOnly.safeParse(query.month).success
    ? query.month!
    : today.slice(0, 7);
  // The demo month follows the calendar, so nothing dated after today shows up yet.
  const entries = demoEntries(month).filter(entry => entry.date <= today);
  const upcoming = [
    { id: "1", description: "Payday", amount: "55000", next_date: `${shiftMonth(today.slice(0, 7), 1)}-01`, type: "income" },
    { id: "2", description: "Internet bill", amount: "1699", next_date: `${today.slice(0, 7)}-25`, type: "expense" },
    { id: "3", description: "Music subscription", amount: "149", next_date: `${today.slice(0, 7)}-28`, type: "expense" },
    { id: "4", description: "Card installment", amount: "2500", next_date: `${today.slice(0, 7)}-18`, type: "expense", kind: "installment" as const },
  ].filter(item => item.next_date >= today).sort((a, b) => a.next_date.localeCompare(b.next_date));
  const ideaMonths = [1, 2, 3].map(back => shiftMonth(month, -back));
  // Month wrap-up (view=reflection): six made-up months, nothing dated after today.
  const wrapMonths = sixMonths(month);
  const wrapEntries = wrapMonths.flatMap(m => demoWrapUpEntries(m).filter(entry => entry.date <= today));
  const wrapUp = {
    month, today, reports: wrapMonths.map(m => monthlyReport(wrapEntries, m)),
    where: whereItWent(wrapEntries, month, demoTags),
    loose: looseEnds({
      month, today, waitingTexts: 0, overdueBills: 0,
      pendingInMonth: wrapEntries.filter(entry => entry.report_month === month && entry.review_status === "pending").length,
      unsetBalances: demoAccounts().filter(account => !account.is_archived && account.opening_balance === null).length,
    }),
    notes: "",
  };
  return (
    <MonthlyOverview
      year={year} key={year ?? month} view={["overview", "transactions", "analysis", "reflection"].includes(query.view ?? "") ? query.view : "overview"}
      demo
      month={month}
      data={{
        netWorth: { status: "ready", assets: 5500000, debts: 1200000, total: 4300000, accountCount: 2, unknownCount: 0 },
        entries,
        reportEntries: year ? Array.from({ length: 12 }, (_, i) => demoEntries(`${year}-${String(i + 1).padStart(2, "0")}`).map(entry => ({ ...entry, id: `${entry.id}-${i}` }))).flat() : undefined,
        categories: demoCategories,
        tags: demoTags,
        tagsAvailable: true,
        accounts: [
          {
            id: "10000000-0000-4000-8000-000000000001",
            name: "Everyday account",
          },
        ],
        tagBudgets: demoTagBudgets,
        budgetsStatus: "ok",
        ideasHistory: demoBudgetHistory(ideaMonths),
        ideaMonths,
        upcoming,
        spendingHistory: [3, 2, 1].map(back => monthlyReport(demoEntries(shiftMonth(month, -back)), shiftMonth(month, -back)).spending),
        needsLook: demoQuickLookItems(today).length,
        today,
        now: new Date().toISOString(),
        loadedAt: "Demo",
        wrapUp,
      }}
    />
  );
}
