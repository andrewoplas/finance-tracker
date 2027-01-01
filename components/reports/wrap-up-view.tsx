import Link from "next/link";
import { PeriodPicker } from "@/components/dashboard/period-picker";
import { MonthlyReflection } from "./monthly-reflection";
import { TrendChart } from "./trend-chart";
import { Icon } from "@/components/ui/icon";
import { tagIcon, UNTAGGED_ICON } from "@/lib/finance/tag-icon";
import { monthYearName, wrapUpHeadline, type LooseEnd, type WhereItWent } from "@/lib/finance/wrap-up";
import { statsHref } from "@/lib/finance/stats";
import type { monthlyReport } from "@/lib/finance/core";

export type WrapUpReport = Pick<ReturnType<typeof monthlyReport>, "month" | "income" | "collected" | "spending" | "personal" | "recoverable" | "net" | "count">;
export type WrapUpData = {
  month: string;
  today: string;
  /** The month and the five before it, oldest first. */
  reports: WrapUpReport[];
  /** Null when tags couldn't load. */
  where: WhereItWent[] | null;
  loose: { items: LooseEnd[]; unchecked: string[] };
  notes: string;
  notesUnavailable?: boolean;
};

const money = (cents: number) => new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP" }).format(cents / 100);
const peso = (cents: number) => new Intl.NumberFormat("en-PH", {
  style: "currency", currency: "PHP", minimumFractionDigits: cents % 100 === 0 ? 0 : 2, maximumFractionDigits: 2,
}).format(cents / 100);

/** Month wrap-up: how the month went, where the money went, a note and the loose ends. */
export function WrapUpView({ data, demo = false }: { data: WrapUpData; demo?: boolean }) {
  const { month, today, reports } = data;
  const base = demo ? "/demo" : "/dashboard";
  const current = reports[reports.length - 1];
  const previous = reports.length > 1 ? reports[reports.length - 2] : null;
  const headline = wrapUpHeadline({ month, today, current, previous });
  const wrapHref = (m: string) => demo ? `/demo?month=${m}&view=reflection` : `/dashboard/reports?month=${m}`;
  const activityHref = (filter: string) => `${base}?month=${month}&view=transactions&filter=${filter}`;
  // Loose-end links point at the app; the demo has its own copies of those pages.
  const looseHref = (href: string) => demo ? href.replace("/dashboard/recurring", "/demo/bills").replace(/^\/dashboard/, "/demo") : href;
  const { items, unchecked } = data.loose;

  return <div className="wrap">
    <div className="wrap-top">
      <p className="today-hi">Month wrap-up</p>
      <PeriodPicker month={month} />
    </div>
    <h1 className="today-headline">
      {headline.lead}{headline.amount && <mark>{headline.amount}</mark>}{headline.tail}
    </h1>
    {headline.sub && <p className="today-sub">{headline.sub}</p>}

    <div className="wrap-grid">
      <div className="wrap-chart-area">
        <TrendChart months={reports.map(r => r.month)} income={reports.map(r => r.income)} spending={reports.map(r => r.spending)} selected={month} />
      </div>

      <section className="app-card wrap-where" aria-labelledby="wrap-where-title">
        <div className="app-card-head"><h2 id="wrap-where-title">Where it went</h2><Link className="app-card-link" href={statsHref(base, month)}>See it all →</Link></div>
        {data.where === null ? <p className="app-empty" role="status">Your tags couldn’t load, so this is hidden for now. Refresh to try again.</p>
          : data.where.length ? <ul className="app-list">{data.where.map(row => <li key={row.id ?? "none"}>
          <Link className="app-item wrap-link-row" href={activityHref(row.id ? `tag:${row.id}` : "untagged")}>
            <Icon className="app-em" name={row.id ? tagIcon(row.name) : UNTAGGED_ICON} />
            <span className="app-item-text"><b>{row.name}</b><small>{row.count} {row.count === 1 ? "entry" : "entries"}</small></span>
            <span className="app-amt">{peso(row.amount)}</span>
          </Link>
        </li>)}</ul> : <p className="app-empty">No spending logged this month.</p>}
      </section>

      <div className="wrap-note-area">
        <MonthlyReflection key={month} month={month} notes={data.notes} unavailable={!!data.notesUnavailable} demo={demo} />
      </div>

      <section className="app-card wrap-loose" aria-labelledby="wrap-loose-title">
        <div className="app-card-head">
          <h2 id="wrap-loose-title">{items.length ? `${items.length} loose ${items.length === 1 ? "end" : "ends"}` : "Loose ends"}</h2>
          {items.length > 0 && <span className="act-pill">before you close it</span>}
        </div>
        {items.length > 0 && <ul className="app-list">{items.map(item => <li key={item.key} className="app-item">
          <Icon className="app-em" name={item.icon} />
          <span className="app-item-text wrap-wrap"><b>{item.title}</b><small>{item.detail}</small></span>
          <Link className="wrap-fix" href={looseHref(item.href)}>Fix<span className="sr-only">: {item.title}</span> <span aria-hidden="true">→</span></Link>
        </li>)}</ul>}
        {unchecked.length > 0 && <p className="app-empty" role="status">Couldn’t check {unchecked.join(", ")} right now. Refresh to try again.</p>}
        {!items.length && !unchecked.length && <p className="app-empty wrap-done">Nothing left to tidy.</p>}
      </section>
    </div>

    <details className="wrap-numbers">
      <summary>See the numbers</summary>
      <div className="wrap-table-wrap" role="region" aria-label="Last six months in numbers" tabIndex={0}>
        <table className="wrap-table">
          <caption className="sr-only">Last six months in Philippine pesos</caption>
          <thead><tr>{["Month", "Earned", "Paid back to you", "Spent", "Your share", "Others’ share", "Kept"].map(h => <th key={h} scope="col">{h}</th>)}</tr></thead>
          <tbody>{[...reports].reverse().map(r => <tr key={r.month} aria-current={r.month === month ? "true" : undefined}>
            <th scope="row"><Link href={wrapHref(r.month)}>{monthYearName(r.month)}</Link></th>
            {[r.income, r.collected, r.spending, r.personal, r.recoverable, r.net].map((n, i) => <td key={i}>{money(n)}</td>)}
          </tr>)}</tbody>
        </table>
      </div>
      <p className="wrap-footnote">
        Kept is what you earned plus what people paid back, minus what you spent. It isn’t what’s in your accounts.
        Moving money between your accounts and paying off a card don’t count as spending.
        Others’ share is spending someone else will pay for, whether or not they’ve paid you back yet.
      </p>
    </details>
  </div>;
}
