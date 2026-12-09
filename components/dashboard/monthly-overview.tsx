"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import type { NetWorth } from "@/lib/finance/net-worth";
import { SpendingInsights } from "./spending-insights";
import { MonthlyLink } from "./monthly-link";
import {PeriodPicker} from "./period-picker";
import {activityDateLabel, activityTimeLabel} from "@/lib/finance/date-label";
import { useRouter, useSearchParams } from "next/navigation";
import { TransactionDialog } from "@/components/transactions/transaction-dialog";
import { minor, manilaToday, type LedgerEntry } from "@/lib/finance/core";
import type { HistoryRow, TagLimit } from "@/lib/finance/budget";
import { TodayView, type Upcoming } from "./today-view";
import { BudgetView, type BudgetsStatus } from "./budget-view";
import { ActivityView } from "./activity-view";
import { entryName, newestFirst } from "@/lib/finance/activity";
import { usePublishNeedsLookCount } from "@/components/layout/needs-look-store";
import { wrapUpHref } from "@/components/layout/nav-items";
import { WrapUpView, type WrapUpData } from "@/components/reports/wrap-up-view";
import { Icon } from "@/components/ui/icon";

export type OverviewData = {
  netWorth?: NetWorth;
  /** Items waiting in Quick look: pending entries in every month plus the card-text and
   * quick-log inboxes (sources that fail to load are left out). */
  needsLook?: number | null;
  tags?: { id: string; name: string }[];
  tagsAvailable?: boolean;
  entries: LedgerEntry[];
  reportEntries?: LedgerEntry[];
  categories: { id: string; name: string; amount: string }[];
  transactionCategories?: { id: string; name: string; type?: string }[];
  /** Monthly limits per tag; empty when there are none or they couldn't load. */
  tagBudgets?: TagLimit[];
  /** "missing" before the tag budgets migration is applied. */
  budgetsStatus?: BudgetsStatus;
  /** Budget extras: expense rows of the three months before this one (null when unavailable). */
  ideasHistory?: HistoryRow[] | null;
  ideaMonths?: string[];
  /** True when the page loaded Budget's extras; a local switch from another view refetches them. */
  budgetLoaded?: boolean;
  accounts: { id: string; name: string }[];
  error?: string;
  partial?: string;
  loadedAt: string;
  /** Today view extras (month views only). */
  displayName?: string | null;
  upcoming?: Upcoming[];
  /** Spending totals (centavos) of the three previous months; null when unavailable. */
  spendingHistory?: number[] | null;
  /** Manila date and the instant the page was built, so server and browser agree. */
  today?: string;
  now?: string;
  /** True when the page loaded Today's extras; a local switch from another view refetches them. */
  todayLoaded?: boolean;
  /** Month wrap-up for the demo (the app has its own page at /dashboard/reports). */
  wrapUp?: WrapUpData;
};
const money = (cents: number) =>
  new Intl.NumberFormat("en-PH", {
    style: "currency",
    currency: "PHP",
    maximumFractionDigits: 2,
  }).format(cents / 100);

export function MonthlyOverview({
  month,
  year,
  data,
  demo = false,
  view: initialView = "overview",
}: {
  month: string;
  year?: string;
  data: OverviewData;
  demo?: boolean;
  view?: string;
}) {
  const router = useRouter();
  const search = useSearchParams();
  const requestedView = search.get("view") ?? initialView;
  const view = ["overview", "transactions", "analysis", "reflection"].includes(requestedView) ? requestedView : "overview";
  const [entries, setEntries] = useState(data.entries);
  const [selected, setSelected] = useState<LedgerEntry | null>(null);
  const [notice, setNotice] = useState("");
  // Take the server's copy after each refresh (adjusting state during render, not in an effect).
  const [loadedEntries, setLoadedEntries] = useState(data.entries);
  if (loadedEntries !== data.entries) { setLoadedEntries(data.entries); setEntries(data.entries); }
  useEffect(() => {
    if (!demo) return;
    const added = (event: Event) => {
      const entry = (event as CustomEvent<LedgerEntry>).detail;
      if (entry.report_month === month) setEntries(current => [entry, ...current]);
      setNotice("Saved in this demo view only.");
    };
    window.addEventListener("finance-demo-entry", added);
    return () => window.removeEventListener("finance-demo-entry", added);
  }, [demo, month]);
  const reportEntries = data.reportEntries ?? entries;
  const budget = data.categories.reduce((n, c) => n + minor(c.amount), 0);
  const needsLook = year || data.error ? 0 : data.needsLook ?? 0;
  usePublishNeedsLookCount(needsLook);
  const today = data.today ?? manilaToday();
  const isToday = view === "overview" && !year;
  // Views switch in place (no server request); Today's extras are only loaded for
  // Today, so fetch them once when arriving here from Activity or Budget.
  useEffect(() => { if (isToday && !demo && !data.error && data.todayLoaded === false) router.refresh(); }, [isToday, demo, data.error, data.todayLoaded, router]);
  const isBudget = view === "analysis" && !year;
  useEffect(() => { if (isBudget && !demo && !data.error && data.budgetLoaded === false) router.refresh(); }, [isBudget, demo, data.error, data.budgetLoaded, router]);
  const base = demo ? "/demo" : "/dashboard";
  const transactionCategories = data.transactionCategories ?? data.categories;
  // The year view lists its five latest entries; Activity has its own list.
  const shown = [...entries].sort(newestFirst).slice(0, 5);
  const afterChange = () => { if (!demo) router.refresh(); };
  const days = [...new Set(shown.map(t => t.date))];
  const route = (nextView: string, nextFilter = "all") => `${base}?month=${month}&view=${nextView}&filter=${nextFilter}`;
  return (
    <div className="overview">
      {demo && (
        <div className="demo-banner">
          <span>
            <b>Demo</b> · Made-up numbers. Nothing is saved.
          </span>
          <Link href="/login">
            Sign in <Icon name="ArrowRight" size={14} />
          </Link>
        </div>
      )}
      {!((isToday || view === "transactions" || isBudget || (view === "reflection" && data.wrapUp)) && !data.error) && <header className="overview-header">
        <h1>{view === "transactions" ? "Activity" : view === "analysis" ? "Budget" : view === "reflection" ? "Month wrap-up" : isToday ? "Today" : "Your year"}</h1>
        <div className="overview-controls">
          {view === "transactions" && <Link className="app-pill-link" href={wrapUpHref(month, demo)}>Month wrap-up →</Link>}
          <PeriodPicker month={month} selectedYear={year} allowYear={view === "overview"} />
        </div>
      </header>}
      {notice && (
        <div role="status" className="notice">
          {notice}
          <button
            aria-label="Dismiss notification"
            onClick={() => setNotice("")}
          >
            <Icon name="X" size={16} />
          </button>
        </div>
      )}
      {data.error ? (
        <section className="surface unavailable" role="alert">
          <Icon name="CircleQuestionMark" size={24} />
          <h2>Your numbers couldn’t load</h2>
          <p>{data.error}</p>
          <p>We’re not showing zeros in place of your real numbers.</p>
          <a className="solid-button" href={year ? `${base}?year=${year}` : `${base}?month=${month}`}>
            Try again
          </a>
        </section>
      ) : (
        <>
          {data.partial && (
            <div role="alert" className="notice">
              {data.partial}
            </div>
          )}
          {isToday && <TodayView
            month={month} today={today} now={data.now ?? data.loadedAt} displayName={data.displayName}
            entries={entries} reportEntries={reportEntries} tags={data.tags ?? []} accounts={data.accounts}
            categories={transactionCategories} upcoming={data.upcoming ?? []} history={data.spendingHistory ?? null}
            budgets={data.tagBudgets ?? []}
            netWorth={data.netWorth} needsLook={needsLook} demo={demo} onOpen={setSelected}
          />}
          {view === "overview" && year && <SpendingInsights tags={data.tags} year={year} entries={reportEntries} month={month} today={manilaToday()} budget={budget} categories={transactionCategories} planHref={`${base}?month=${month}&view=analysis`} />}
          {isBudget && <BudgetView
            month={month} today={today} entries={reportEntries} tags={data.tags ?? []}
            budgets={data.tagBudgets ?? []} status={data.budgetsStatus ?? "ok"}
            history={data.ideasHistory ?? null} historyMonths={data.ideaMonths ?? []}
            demo={demo} onNotice={setNotice} onChanged={afterChange}
          />}
          {view === "transactions" && <ActivityView
            month={month} today={today} entries={entries} setEntries={setEntries}
            tags={data.tags ?? []} tagsAvailable={data.tagsAvailable ?? demo} accounts={data.accounts}
            categories={transactionCategories} demo={demo} needsLook={needsLook}
            onNotice={setNotice} onChanged={afterChange}
          />}
          {view === "overview" && year && <section className="surface activity-panel" id="activity">
            <div className="section-heading">
              <div>
                <h2>Latest</h2>
              </div>
              <MonthlyLink loadedMonth={month} href={route("transactions")}>See all <Icon name="ChevronRight" size={14} /></MonthlyLink>
            </div>
            {days.map(date => <div className="transaction-day" key={date}><h3>{activityDateLabel(date)}</h3><div className="transaction-group">{shown.filter(t => t.date === date).map(t => (
                <button
                  className="activity-row"
                  key={t.id}
                  onClick={() => setSelected(t)}
                >
                  <span className={`activity-icon ${t.type}`}>
                    {t.type === "income" ? (
                      <Icon name="ArrowDownLeft" size={18} />
                    ) : t.type === "transfer" ? (
                      <Icon name="ArrowRight" size={18} />
                    ) : (
                      <Icon name="ArrowUpRight" size={18} />
                    )}
                  </span>
                  <span className="activity-title">
                    <b>{entryName(t.description)}</b>
                    {!!t.tag_ids?.length && <span className="transaction-tags">{t.tag_ids.map(id => <span key={id}>#{data.tags?.find(tag=>tag.id===id)?.name ?? "Tag"}</span>)}</span>}
                    <small>
                      {transactionCategories.find(c=>c.id===t.category_id)?.name ?? (t.type==="transfer"?"Transfer":"Uncategorized")} · {data.accounts.find((a) => a.id === t.account_id)?.name ??
                        "Account"} · {activityTimeLabel(t.time)}
                    </small>
                  </span>
                  <span className="activity-category">
                    {t.type === "transfer"
                      ? "Transfer · not counted as spending"
                      : (transactionCategories.find((c) => c.id === t.category_id)
                          ?.name ?? "Uncategorized")}
                  </span>
                  {t.review_status === "pending" && (
                    <span className="pending-dot" aria-label="Needs a quick look" />
                  )}
                  <strong className={`value-${t.type}`}>
                    {t.type === "income" ? "+" : t.type === "expense" ? "−" : ""}
                    {money(minor(t.amount))}
                  </strong>
                  <Icon name="ChevronRight" size={16} />
                </button>
              ))}</div></div>)}
            {!shown.length && <p className="empty-copy">No transactions in this view.</p>}
          </section>}
          {view === "reflection" && (data.wrapUp ? <WrapUpView key={month} data={data.wrapUp} demo={demo} />
            : <p className="app-empty">The month wrap-up has its own page. <Link href={wrapUpHref(month, demo)}>Open it →</Link></p>)}
          {!isToday && view !== "reflection" && <footer className="overview-footer">
            <span>Amounts in pesos · Manila time</span>
            <span>Transfers between your accounts don’t count as spending</span>
          </footer>}
        </>
      )}
      {view !== "transactions" && <TransactionDialog
        entry={selected}
        onClose={() => setSelected(null)}
        categories={transactionCategories}
        accounts={data.accounts}
        tags={data.tags ?? []}
        tagsAvailable={data.tagsAvailable ?? demo}
        demo={demo}
        onSaved={(updated) => {
          const id = selected?.id;
          setEntries((items) =>
            updated
              ? items.map((t) => (t.id === updated.id ? updated : t))
              : items.filter((t) => t.id !== id),
          );
          setSelected(null);
          setNotice(demo ? "Updated in this demo view only." : "Changes saved.");
          afterChange();
        }}
      />}
    </div>
  );
}
