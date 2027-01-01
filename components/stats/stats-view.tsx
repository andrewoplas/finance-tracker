"use client";

import { useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { PeriodPicker } from "@/components/dashboard/period-picker";
import { monthYearName } from "@/lib/finance/wrap-up";
import {
  PIE, finePercent, monthOfYear, pieSlices, sliceColors, statsHref, wholePercent, type StatsGroup, type StatsTab,
} from "@/lib/finance/stats";

const money = (cents: number) => new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP" }).format(cents / 100);

/** Month or Year, and the arrows and picker for it. Also shown above the error message. */
export function StatsPeriod({ month, year, today, demo = false }: { month: string; year?: string; today: string; demo?: boolean }) {
  const base = demo ? "/demo" : "/dashboard";
  const tab: StatsTab = useSearchParams().get("tab") === "income" ? "income" : "spent";
  return <div className="wrap-top">
    <h1 className="today-hi">Stats</h1>
    <nav className="stats-span" aria-label="Period length">
      <Link href={statsHref(base, year ? monthOfYear(year, today) : month, tab)} aria-current={year ? undefined : "true"} scroll={false}>Month</Link>
      <Link href={statsHref(base, year ?? month.slice(0, 4), tab)} aria-current={year ? "true" : undefined} scroll={false}>Year</Link>
    </nav>
    <PeriodPicker month={month} selectedYear={year} allowYear hrefFor={period => statsHref(base, period, tab)} />
  </div>;
}

/** Income and spending for a month or a year: a labelled pie and the same split as a ranked list. */
export function StatsView({ month, year, today, stats, demo = false }: {
  month: string; year?: string; today: string; stats: Record<StatsTab, StatsGroup>; demo?: boolean;
}) {
  const base = demo ? "/demo" : "/dashboard";
  const tab: StatsTab = useSearchParams().get("tab") === "income" ? "income" : "spent";
  const group = stats[tab];
  const period = year ?? monthYearName(month);
  const colors = sliceColors(group.rows);

  function choose(next: StatsTab) {
    // Both tabs are already loaded, so this is a local URL change.
    const url = new URL(window.location.href);
    if (next === "income") url.searchParams.set("tab", next); else url.searchParams.delete("tab");
    window.history.replaceState(null, "", url);
  }
  // Activity shows one month at a time, so a whole year has nowhere to link to. The demo's
  // Activity has its own entries, which only match by tag.
  const rowHref = (id: string | null) => {
    if (year || (tab === "income" && !id) || (demo && (tab === "income" || !id))) return null;
    const filter = tab === "income" ? id : id ? `tag:${id}` : "untagged";
    return `${base}?month=${month}&view=transactions&filter=${filter}`;
  };

  return <div className="wrap stats">
    <StatsPeriod month={month} year={year} today={today} demo={demo} />
    <div className="stats-tabs" role="group" aria-label="Show income or spending">
      {(["income", "spent"] as const).map(key => <button key={key} type="button" aria-pressed={tab === key} onClick={() => choose(key)}>
        <span>{key === "income" ? "Income" : "Spent"}</span> <b>{money(stats[key].total)}</b>
      </button>)}
    </div>
    {group.rows.length ? <div className="stats-grid">
      <section className="app-card stats-chart" aria-label="Chart">
        <StatsPie key={`${tab}-${period}`} group={group} colors={colors}
          label={`Pie chart of ${tab === "income" ? "income" : "spending"} for ${period}. The list has the same numbers.`} />
      </section>
      <section className="app-card stats-list" aria-label={tab === "income" ? "Income by category" : "Spending by tag"}>
        <ol className="app-list">{group.rows.map((row, index) => {
          const href = rowHref(row.id);
          const content = <>
            <span className="stats-badge" style={{ background: colors[index] }}>{wholePercent(row.amount, group.total)}</span>
            <span className="app-item-text"><b>{row.name}</b></span>
            <span className="app-amt">{money(row.amount)}</span>
          </>;
          return <li key={row.id ?? "none"}>{href
            ? <Link className="app-item wrap-link-row stats-row" href={href}>{content}</Link>
            : <div className="app-item stats-row">{content}</div>}</li>;
        })}</ol>
      </section>
    </div> : <p className="app-card app-empty stats-empty">No {tab === "income" ? "income" : "spending"} logged for {period}.</p>}
  </div>;
}

function StatsPie({ group, colors, label }: { group: StatsGroup; colors: string[]; label: string }) {
  const [active, setActive] = useState<number | null>(null);
  const slices = pieSlices(group);
  const row = active === null ? null : group.rows[active];
  return <div className="stats-pie"
    // A finger "leaves" when it lifts, so a tap keeps its tooltip until the next tap.
    onPointerLeave={event => { if (event.pointerType === "mouse") setActive(null); }}
    onPointerDown={event => { if (!(event.target as Element).closest(".stats-slice")) setActive(null); }}>
    <svg viewBox={`0 0 ${PIE.width} ${PIE.height}`} role="img" aria-label={label}>
      {slices.map((slice, index) => <path key={index} className="stats-slice" d={slice.path} fill={colors[index]}
        opacity={active === null || active === index ? 1 : 0.45}
        onPointerEnter={() => setActive(index)} onPointerDown={() => setActive(index)} />)}
      {slices.map((slice, index) => slice.label && <g key={index}>
        <path d={slice.label.line} fill="none" stroke={colors[index]} strokeWidth={1.5} strokeLinecap="round" />
        <text x={slice.label.x} y={slice.label.y - 2} textAnchor={slice.label.anchor}>
          <tspan className="stats-pie-name">{slice.label.text}</tspan>
          <tspan className="stats-pie-share" x={slice.label.x} dy={13}>{finePercent(group.rows[index].amount, group.total)}</tspan>
        </text>
      </g>)}
    </svg>
    {row && active !== null && <div className="stats-tip" aria-hidden="true"
      style={{ left: `${(slices[active].x / PIE.width) * 100}%`, top: `${(slices[active].y / PIE.height) * 100}%` }}>
      <b>{money(row.amount)}</b><span>{row.name} · {finePercent(row.amount, group.total)}</span>
    </div>}
  </div>;
}
