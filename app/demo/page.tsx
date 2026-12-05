import { MonthlyOverview } from "@/components/dashboard/monthly-overview";
import { demoEntries, demoCategories } from "@/lib/finance/demo";
import { isReportYear } from "@/lib/finance/year-report";
import { monthOnly } from "@/lib/finance/core";
import Link from "next/link";
import { navPlaces } from "@/components/layout/nav-items";
export default async function DemoPage({
  searchParams,
}: {
  searchParams: Promise<{ year?: string; month?: string; view?: string; filter?: string }>;
}) {
  const query = await searchParams;
  const year = isReportYear(query.year) && (!query.view || query.view === "overview") ? query.year : undefined;
  const month = monthOnly.safeParse(query.month).success
    ? query.month!
    : "2026-10";
  return (
    <div className="demo-shell">
      <aside className="demo-sidebar">
        <Link className="demo-logo" href="/demo">Finance</Link>
        <nav aria-label="Main navigation">
          {navPlaces({ pathname: "/demo", view: query.view ?? null, month, demo: true }).map(place => (
            <Link key={place.name} className={place.active ? "active" : ""} aria-current={place.active ? "page" : undefined} href={place.href}><place.icon size={18} aria-hidden="true" /> {place.name}</Link>
          ))}
        </nav>
        <div className="sidebar-note"><small>Synthetic preview<br/>No account connected</small><Link href="/login">Sign in</Link></div>
      </aside>
      <main>
        <MonthlyOverview
          year={year} key={year ?? month} view={["overview", "transactions", "analysis", "reflection"].includes(query.view ?? "") ? query.view : "overview"} initialFilter={query.filter}
          demo
          month={month}
          data={{
            netWorth: { status: "ready", assets: 5500000, debts: 1200000, total: 4300000, accountCount: 2, unknownCount: 0 },
            entries: demoEntries(month),
            reportEntries: year ? Array.from({ length: 12 }, (_, i) => demoEntries(`${year}-${String(i + 1).padStart(2, "0")}`).map(entry => ({ ...entry, id: `${entry.id}-${i}` }))).flat() : undefined,
            categories: demoCategories,
            accounts: [
              {
                id: "10000000-0000-4000-8000-000000000001",
                name: "Everyday account",
              },
            ],
            commitments: [
              {
                id: "1",
                description: "Internet",
                amount: "1699",
                next_date: `${month}-25`,
              },
              {
                id: "2",
                description: "Music subscription",
                amount: "149",
                next_date: `${month}-28`,
              },
            ],
            loadedAt: "Demo",
          }}
        />
      </main>

    </div>
  );
}
