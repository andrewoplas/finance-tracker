"use client";

import Link from "next/link";
import { MonthlyLink } from "./monthly-link";
import { PeriodPicker } from "./period-picker";
import { minor, type LedgerEntry } from "@/lib/finance/core";
import type { NetWorth } from "@/lib/finance/net-worth";
import { spendingInsights } from "@/lib/finance/spending-insights";
import { daysInMonth, dueLabel, manilaGreeting, previousDay, spendingByTag, usualPace } from "@/lib/finance/today";
import { Icon } from "@/components/ui/icon";
import { BILL_ICON, INCOME_ICON, UNTAGGED_ICON, tagIcon } from "@/lib/finance/tag-icon";
import { dailyAllowance } from "@/lib/finance/budget";
import { budgetProgress, type BudgetMonth } from "@/lib/finance/budget-status";
import { entryName } from "@/lib/finance/activity";
import { statsHref } from "@/lib/finance/stats";
import { wrapUpHref } from "@/components/layout/nav-items";

export type Upcoming = { id: string; description: string; amount: string; next_date: string; type: string; kind?: "installment" };

/** Whole pesos without decimals ("₱287"); otherwise two decimals ("₱287.50"). */
export const peso = (cents: number) => new Intl.NumberFormat("en-PH", {
  style: "currency", currency: "PHP", minimumFractionDigits: cents % 100 === 0 ? 0 : 2, maximumFractionDigits: 2,
}).format(cents / 100);
/** Headline numbers read better in whole pesos; the exact amounts stay in the cards. */
const wholePeso = (cents: number) => peso(Math.round(cents / 100) * 100);
const monthLong = (month: string) => new Intl.DateTimeFormat("en-US", { month: "long", timeZone: "UTC" }).format(new Date(`${month}-01T00:00:00Z`));
const longDate = (date: string) => new Intl.DateTimeFormat("en-US", { weekday: "long", month: "short", day: "numeric", timeZone: "UTC" }).format(new Date(`${date}T00:00:00Z`));
const clock = (time: string | null | undefined) => time ? new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: "UTC" }).format(new Date(`1970-01-01T${time.slice(0, 5)}:00Z`)) : null;

export function TodayView({
  month, today, now, displayName, entries, reportEntries, tags, accounts, categories, upcoming, history,
  netWorth, needsLook, demo, onOpen, budgets = null,
}: {
  month: string; today: string; now: string; displayName?: string | null;
  entries: LedgerEntry[]; reportEntries: LedgerEntry[];
  tags: { id: string; name: string }[]; accounts: { id: string; name: string }[]; categories: { id: string; name: string }[];
  upcoming: Upcoming[]; history: number[] | null; netWorth?: NetWorth; needsLook: number; demo: boolean;
  onOpen: (entry: LedgerEntry) => void;
  /** The month's budgets; null when there are none to show. */
  budgets?: BudgetMonth | null;
}) {
  const base = demo ? "/demo" : "/dashboard";
  const isCurrent = month === today.slice(0, 7);
  const isFuture = month > today.slice(0, 7);
  const monthName = monthLong(month);
  const spent = spendingInsights(reportEntries, month, today).total;
  const monthDays = daysInMonth(month);
  const pace = history && !isFuture ? usualPace({ spent, history, day: isCurrent ? Number(today.slice(8, 10)) : monthDays, monthDays }) : null;
  const nowDate = new Date(now);
  const greeting = `Good ${Number.isNaN(nowDate.valueOf()) ? "day" : manilaGreeting(nowDate)}${displayName ? `, ${displayName}` : ""}`;
  const accountName = new Map(accounts.map(a => [a.id, a.name]));
  const tagName = new Map(tags.map(t => [t.id, t.name]));
  const categoryName = new Map(categories.map(c => [c.id, c.name]));
  const expenseTotal = (rows: LedgerEntry[]) => rows.filter(t => t.type === "expense").reduce((n, t) => n + minor(t.amount), 0);
  const byTime = (a: LedgerEntry, b: LedgerEntry) => b.date.localeCompare(a.date) || (b.time ?? "").localeCompare(a.time ?? "") || a.id.localeCompare(b.id);
  const yesterday = previousDay(today);
  const todays = entries.filter(t => t.date === today && t.type !== "transfer").sort(byTime);
  const yesterdaySpent = yesterday.slice(0, 7) === month ? expenseTotal(entries.filter(t => t.date === yesterday)) : null;
  const recent = isCurrent ? todays : [...entries].filter(t => t.type !== "transfer").sort(byTime).slice(0, 3);
  const topTags = spendingByTag(reportEntries, month, tags);
  const activityHref = `${base}?month=${month}&view=transactions`;
  const iconFor = (t: LedgerEntry) => t.type === "income" ? INCOME_ICON : tagIcon((t.tag_ids ?? []).map(id => tagName.get(id)).find(Boolean) ?? categoryName.get(t.category_id ?? "") ?? t.description);
  const paceLine = pace && (Math.abs(pace.difference) < 100
    ? isCurrent ? `That’s right on your usual pace by day ${pace.day}.` : "That’s about your usual month."
    : isCurrent ? `That’s ${wholePeso(Math.abs(pace.difference))} ${pace.difference < 0 ? "under" : "over"} your usual pace by day ${pace.day}.`
      : `That’s ${wholePeso(Math.abs(pace.difference))} ${pace.difference < 0 ? "under" : "over"} your usual month.`);
  const worth = netWorth?.status === "ready" ? `Net worth: ${peso(netWorth.total)}` : null;
  // Monthly budgets only: a yearly one says nothing about what to spend today.
  const monthly = (budgets?.budgets ?? []).filter(b => b.period === "monthly");
  const budget = { planned: monthly.reduce((n, b) => n + b.amount, 0), spent: monthly.reduce((n, b) => n + b.spent, 0) };
  const hasBudgets = monthly.length > 0;
  const allowance = hasBudgets && isCurrent ? dailyAllowance({ planned: budget.planned, spent: budget.spent, today }) : null;
  const budgetHref = `${base}?month=${month}&view=analysis`;

  return <div className="today">
    <div className="today-top">
      <p className="today-hi">{greeting} · {longDate(today)}</p>
      <PeriodPicker month={month} allowYear />
    </div>
    {allowance ? <>
      <h1 className="today-headline">
        {allowance.left >= 0 ? <>You can spend <mark>{peso(allowance.perDay)} a day</mark> for the rest of {monthName}.</>
          : <>You’re <mark>{peso(-allowance.left)} over</mark> your budgets this month.</>}
      </h1>
      <p className="today-sub">
        {allowance.left >= 0 ? `${peso(allowance.left)} left of your ${peso(budget.planned)} budgets` : `${peso(budget.spent)} spent of your ${peso(budget.planned)} budgets`}
        {" · "}{allowance.daysLeft} {allowance.daysLeft === 1 ? "day" : "days"} to go
      </p>
      <p className="today-sub today-sub-2">You’ve spent {peso(spent)} in all so far.{paceLine ? ` ${paceLine}` : ""}</p>
    </> : <>
      <h1 className="today-headline">
        {isCurrent ? <>You’ve spent <mark>{wholePeso(spent)}</mark> so far in {monthName}.</>
          : isFuture ? spent ? <>{monthName} has <mark>{wholePeso(spent)}</mark> logged so far.</> : <>Nothing logged for {monthName} yet.</>
          : <>In {monthName} you spent <mark>{wholePeso(spent)}</mark>.</>}
      </h1>
      {paceLine && <p className="today-sub">{paceLine}</p>}
      {isCurrent && !hasBudgets && <p className="today-sub today-sub-2"><MonthlyLink loadedMonth={month} className="today-budget-link" href={budgetHref}>Set a budget to see what you can spend each day →</MonthlyLink></p>}
    </>}

    <div className="today-grid">
      <div className="today-col">
        <section className="app-card today-o1" aria-labelledby="today-card-title">
          <div className="app-card-head">
            <h2 id="today-card-title">{isCurrent ? "Today" : `Latest in ${monthName}`}</h2>
            {isCurrent && <span className="app-amt">{peso(expenseTotal(todays))} spent</span>}
          </div>
          {recent.length ? <ul className="app-list">{recent.map(t => <li key={t.id}>
            <button type="button" className="app-item" onClick={() => onOpen(t)}>
              <Icon className="app-em" name={iconFor(t)} />
              <span className="app-item-text"><b>{entryName(t.description)}</b><small>{[isCurrent ? clock(t.time) : new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" }).format(new Date(`${t.date}T00:00:00Z`)), accountName.get(t.account_id)].filter(Boolean).join(" · ")}</small></span>
              <span className={`app-amt${t.type === "income" ? " app-in" : ""}`}>{t.type === "income" ? "+" : ""}{peso(minor(t.amount))}</span>
            </button>
          </li>)}</ul> : <p className="app-empty">{isCurrent ? "Nothing logged yet today. Type it in the bar above." : "Nothing logged this month."}</p>}
          <p className="app-card-foot">
            {isCurrent && !!yesterdaySpent && <>Yesterday you spent {peso(yesterdaySpent)} · </>}
            <MonthlyLink loadedMonth={month} href={activityHref}>See all activity →</MonthlyLink>
          </p>
        </section>

        {hasBudgets ? <section className="app-card today-o3" aria-labelledby="tags-card-title">
          <div className="app-card-head">
            <h2 id="tags-card-title">How your budgets are doing</h2>
            <MonthlyLink loadedMonth={month} className="app-card-link" href={budgetHref}>All budgets →</MonthlyLink>
          </div>
          <ul className="today-budgets">{monthly.slice(0, 6).map(line => {
            const { left, state, percentUsed } = budgetProgress(line, month, today);
            return <li key={line.id} className={`bud-${state}`}>
              <div className="app-row">
                <span><Icon name={tagIcon(line.name)} size={16} /> {line.name}</span>
                <span className="app-amt today-budget-words">{left < 0 ? `${peso(-left)} over` : `${peso(left)} left`}{state === "close" ? " · close" : ""}</span>
              </div>
              <span className="bud-track" aria-hidden="true"><i style={{ width: `${Math.min(100, percentUsed)}%` }} /></span>
              <small>of {peso(line.amount)}</small>
            </li>;
          })}</ul>
        </section> : <section className="app-card today-o3" aria-labelledby="tags-card-title">
          <div className="app-card-head">
            <h2 id="tags-card-title">{isCurrent ? "This month by tag" : `${monthName} by tag`}</h2>
          </div>
          {topTags.length ? <ul className="tag-spend">{topTags.map(row => <li key={row.id ?? "none"}>
            <div className="app-row">
              {row.id ? <MonthlyLink loadedMonth={month} href={`${activityHref}&filter=tag:${row.id}`}><Icon name={tagIcon(row.name)} size={16} /> {row.name}</MonthlyLink>
                : <span><Icon name={UNTAGGED_ICON} size={16} /> {row.name}</span>}
              <span className="app-amt">{peso(row.amount)}</span>
            </div>
            <div className="app-track" aria-hidden="true"><i style={{ width: `${spent ? Math.max(2, Math.min(100, (row.amount / spent) * 100)) : 0}%` }} /></div>
          </li>)}</ul> : <p className="app-empty">No spending yet this month.</p>}
        </section>}
      </div>

      <div className="today-col">
        {needsLook > 0 && <section className="app-card app-card-feature today-o2" aria-labelledby="look-card-title">
          <div className="app-card-head">
            <h2 id="look-card-title">{needsLook} {needsLook === 1 ? "thing needs" : "things need"} a quick look</h2>
            <Link className="app-btn-lime" href={`${base}/inbox?month=${month}`}>Start<span className="sr-only"> checking them</span></Link>
          </div>
          <p>Check the tag, account or amount. One tap each.</p>
        </section>}

        <section className="app-card today-o4" aria-labelledby="upcoming-card-title">
          <div className="app-card-head">
            <h2 id="upcoming-card-title">Coming up</h2>
            <Link className="app-card-link" href={demo ? `/demo/bills?month=${month}` : `/dashboard/recurring?month=${month}`}>All bills →</Link>
          </div>
          {upcoming.length ? <ul className="app-list">{upcoming.slice(0, 3).map(item => <li key={item.id} className="app-item">
            <Icon className="app-em" name={item.type === "income" ? INCOME_ICON : item.kind === "installment" ? "CreditCard" : tagIcon(item.description, BILL_ICON)} />
            <span className="app-item-text"><b>{item.description}</b><small>{dueLabel(today, item.next_date)}{item.kind === "installment" ? " · due on your card" : item.type === "income" ? "" : " · logs itself"}</small></span>
            <span className={`app-amt${item.type === "income" ? " app-in" : ""}`}>{item.type === "income" ? "+" : ""}{peso(minor(item.amount))}</span>
          </li>)}</ul> : <p className="app-empty">Nothing scheduled. Add your regular bills and paydays to see them here.</p>}
        </section>

        <p className="today-links today-o5">
          {worth ? <span>{worth}</span> : !demo && <Link href="/dashboard/accounts?setup=1">Set your balances to see net worth →</Link>}
          {(worth || !demo) && <span aria-hidden="true"> · </span>}
          <Link href={statsHref(base, month)}>Stats →</Link>
          <span aria-hidden="true"> · </span>
          <Link href={wrapUpHref(month, demo)}>Month wrap-up →</Link>
        </p>
      </div>
    </div>
  </div>;
}
