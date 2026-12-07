"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import type { NetWorth } from "@/lib/finance/net-worth";
import { SpendingInsights } from "./spending-insights";
import { PlanningTabs } from "@/components/layout/planning-tabs";
import { MonthlyLink } from "./monthly-link";
import {PeriodPicker} from "./period-picker";
import {activityDateLabel, activityTimeLabel} from "@/lib/finance/date-label";
import { useRouter, useSearchParams } from "next/navigation";
import { TransactionDialog } from "@/components/transactions/transaction-dialog";
import {
  ArrowDownLeft,
  ArrowRight,
  ArrowUpRight,
  ChevronRight,
  CircleHelp,
  X,
} from "lucide-react";
import { minor, manilaToday, type LedgerEntry } from "@/lib/finance/core";
import { spentByCategory } from "@/lib/finance/budget";
import { TodayView, type Upcoming } from "./today-view";
import { ActivityView } from "./activity-view";
import { entryName, newestFirst } from "@/lib/finance/activity";
import { usePublishNeedsLookCount } from "@/components/layout/needs-look-store";
import { wrapUpHref } from "@/components/layout/nav-items";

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
  commitments: {
    id: string;
    description: string;
    amount: string;
    next_date: string;
  }[];
  accounts: { id: string; name: string }[];
  error?: string;
  partial?: string;
  loadedAt: string;
  retro?: string;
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
};
const money = (cents: number) =>
  new Intl.NumberFormat("en-PH", {
    style: "currency",
    currency: "PHP",
    maximumFractionDigits: 2,
  }).format(cents / 100);
const monthName = (month: string) =>
  new Intl.DateTimeFormat("en", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${month}-01T00:00:00Z`));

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
  const [busy, setBusy] = useState(false);
  const [notes, setNotes] = useState(data.retro ?? "");
  useEffect(() => { setEntries(data.entries); }, [data.entries]);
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
  const spentCents = spentByCategory(reportEntries, month);
  const spendingCategories = data.categories.map((c) => ({
    ...c,
    spent: spentCents.get(c.id) ?? 0,
  }));
  const base = demo ? "/demo" : "/dashboard";
  async function savePlan() {
    if (demo) {
      setNotice("Reflection saved for this demo view only.");
      return;
    }
    setBusy(true);
    try {
      const response = await fetch("/api/finance/retro", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ month, notes }),
      });
      setNotice(
        response.ok
          ? "Monthly reflection saved."
          : "Could not save. Your draft is still here.",
      );
    } catch {
      setNotice("Connection failed. Your draft is still here.");
    } finally {
      setBusy(false);
    }
  }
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
            Sign in <ArrowRight size={14} />
          </Link>
        </div>
      )}
      {!((isToday || view === "transactions") && !data.error) && <header className="overview-header">
        <h1>{view === "transactions" ? "Activity" : view === "analysis" ? "Budget" : view === "reflection" ? "Month wrap-up" : isToday ? "Today" : "Your year"}</h1>
        <div className="overview-controls">
          {view === "transactions" && <Link className="app-pill-link" href={wrapUpHref(month, demo)}>Month wrap-up →</Link>}
          <PeriodPicker month={month} selectedYear={year} allowYear={view === "overview"} />
        </div>
      </header>}
      {view === "analysis" && <PlanningTabs demo={demo} />}
      {notice && (
        <div role="status" className="notice">
          {notice}
          <button
            aria-label="Dismiss notification"
            onClick={() => setNotice("")}
          >
            <X size={16} />
          </button>
        </div>
      )}
      {data.error ? (
        <section className="surface unavailable" role="alert">
          <CircleHelp />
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
            netWorth={data.netWorth} needsLook={needsLook} demo={demo} onOpen={setSelected}
          />}
          {view === "overview" && year && <SpendingInsights tags={data.tags} year={year} entries={reportEntries} month={month} today={manilaToday()} budget={budget} categories={transactionCategories} planHref={demo ? `/demo?month=${month}&view=analysis` : `/dashboard/budgets?month=${month}`} />}
          {view === "analysis" && <div className="analysis-view">
            <section className="surface categories-panel">
              <div className="section-heading">
                <h2>Where it went</h2>
                {!demo && (
                  <Link href="/dashboard/budgets">
                    Manage plan <ArrowRight size={14} />
                  </Link>
                )}
              </div>
              <div className="category-head">
                <span>CATEGORY</span>
                <span>SPENT / PLAN</span>
              </div>
              {spendingCategories.length ? (
                spendingCategories.map((c, i) => (
                  <button
                    className="category-row"
                    key={c.id}
                    onClick={() => {
                      window.history.pushState(null, "", route("transactions", c.id));
                    }}
                  >
                    <div>
                      <span>
                        <i
                          style={{
                            background: [
                              "var(--chart-2)",
                              "var(--chart-4)",
                              "var(--warning)",
                              "var(--chart-3)",
                              "var(--chart-1)",
                            ][i % 5],
                          }}
                        />
                        {c.name}
                      </span>
                      <span>
                        <b>{money(c.spent)}</b>{" "}
                        <small>
                          /{" "}
                          {minor(c.amount) ? money(minor(c.amount)) : "No plan"}
                        </small>
                      </span>
                    </div>
                    <p className="budget-remaining">{minor(c.amount) ? `${money(Math.abs(minor(c.amount)-c.spent))} ${c.spent>minor(c.amount)?"over plan":"remaining"} of ${money(minor(c.amount))}` : "No budget set"}</p>
                    <div className="category-track" role="progressbar" aria-label={`${c.name} budget used`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={minor(c.amount)?Math.min(100,Math.round(c.spent/minor(c.amount)*100)):0}>
                      <span
                        style={{
                          width: `${minor(c.amount) ? Math.min(100, (c.spent / minor(c.amount)) * 100) : 0}%`,
                          background:
                            c.spent > minor(c.amount) && minor(c.amount) > 0
                              ? "var(--expense)"
                              : undefined,
                        }}
                      />
                    </div>
                  </button>
                ))
              ) : (
                <p className="empty-copy">
                  No categories yet. Your actual spending will appear here once
                  transactions are categorized.
                </p>
              )}
            </section>
            <section className="surface commitments-panel">
              <div className="section-heading">
                <h2>Coming up</h2>
                <span className="soft-badge">Commitments</span>
              </div>
              <p className="muted">
                Scheduled amounts, not additional spending.
              </p>
              {data.commitments.length ? (
                data.commitments.slice(0, 4).map((c) => (
                  <div className="commitment" key={c.id}>
                    <div className="date-tile">
                      <small>
                        {monthName(c.next_date.slice(0, 7)).slice(0, 3)}
                      </small>
                      <b>{c.next_date.slice(-2)}</b>
                    </div>
                    <span>
                      <b>{c.description}</b>
                      <small>Scheduled · not yet posted</small>
                    </span>
                    <strong>{money(minor(c.amount))}</strong>
                  </div>
                ))
              ) : (
                <p className="empty-copy">No upcoming commitments recorded.</p>
              )}
              {(
                <Link className="text-button" href={`${base}/plans?month=${month}`}>
                  Manage installments <ArrowRight size={14} />
                </Link>
              )}

            </section>
          </div>}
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
              <MonthlyLink loadedMonth={month} href={route("transactions")}>See all <ChevronRight size={14}/></MonthlyLink>
            </div>
            {days.map(date => <div className="transaction-day" key={date}><h3>{activityDateLabel(date)}</h3><div className="transaction-group">{shown.filter(t => t.date === date).map(t => (
                <button
                  className="activity-row"
                  key={t.id}
                  onClick={() => setSelected(t)}
                >
                  <span className={`activity-icon ${t.type}`}>
                    {t.type === "income" ? (
                      <ArrowDownLeft size={17} />
                    ) : t.type === "transfer" ? (
                      <ArrowRight size={17} />
                    ) : (
                      <ArrowUpRight size={17} />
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
                  <ChevronRight size={15} />
                </button>
              ))}</div></div>)}
            {!shown.length && <p className="empty-copy">No transactions in this view.</p>}
          </section>}
          {view === "reflection" && <section className="surface reflection">
            <div>
              <div className="eyebrow">MONTHLY REFLECTION</div>
              <h2>What will you carry into next month?</h2>
              <p className="muted">
                Keep a small, practical plan alongside your actual spending.
              </p>
            </div>
            <label className="sr-only" htmlFor="reflection">
              Monthly reflection
            </label>
            <textarea
              id="reflection"
              value={notes}
              maxLength={5000}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="One thing that worked. One thing to adjust."
            />
            <button className="solid-button" disabled={busy} onClick={savePlan}>
              Save reflection
            </button>
          </section>}
          {!isToday && <footer className="overview-footer">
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
