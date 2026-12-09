"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { minor, manilaToday } from "@/lib/finance/core";
import { commitOperation } from "@/lib/finance/client";
import { saveRecord } from "@/lib/finance/records-client";
import {
  billTimeline, billsLeftThisMonth, frequencyLabel, monthlyTotals, nextOccurrence, whenLabel,
  type BillItem, type InstallmentPlanSummary,
} from "@/lib/finance/bills";
import { Icon } from "@/components/ui/icon";
import { BILL_ICON, INCOME_ICON, tagIcon } from "@/lib/finance/tag-icon";
import { peso } from "@/components/dashboard/today-view";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { AddRecurringButton } from "@/components/recurring/add-recurring-button";

const weekday = (date: string) => new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone: "UTC" }).format(new Date(`${date}T00:00:00Z`));
const monthYear = (date: string) => new Intl.DateTimeFormat("en-US", { month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${date}T00:00:00Z`));
const shortDate = (date: string) => new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" }).format(new Date(`${date}T00:00:00Z`));

/** Name first: the description, falling back to the category, then a plain word. */
export const billName = (item: BillItem) => item.description?.trim() || item.category || (item.type === "income" ? "Payday" : "Bill");
export const billIcon = (item: BillItem) => item.type === "income" ? INCOME_ICON : tagIcon(item.description, null) ?? tagIcon(item.category, BILL_ICON);

/** Bills and paydays: active schedules on a timeline, monthly totals and card installments. */
export function BillsView({ items: initialItems, installments, today, demo = false, error }: {
  items: BillItem[];
  /** Active installment plans; null when they couldn't load. */
  installments: InstallmentPlanSummary[] | null;
  today: string;
  demo?: boolean;
  error?: string;
}) {
  const router = useRouter();
  const [items, setItems] = useState(initialItems);
  // Take the server's copy after each refresh (a logged bill comes back with its next date).
  useEffect(() => { setItems(initialItems); }, [initialItems]);
  const [busy, setBusy] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const inFlight = useRef(new Set<string>());
  const focusAfterMenu = useRef<string | null>(null);
  const focusMenu = (id: string) => requestAnimationFrame(() => document.getElementById(`bill-menu-${id}`)?.focus());
  const base = demo ? "/demo" : "/dashboard";
  const groups = billTimeline(items, today);
  const paused = items.filter(item => !item.is_active);
  const active = items.filter(item => item.is_active);
  const toCome = billsLeftThisMonth(items, today);
  const totals = monthlyTotals(items);
  const paydayNames = [...new Set(active.filter(item => item.type === "income").map(billName))].join(", ");

  async function act(item: BillItem, action: "post" | "toggle" | "delete") {
    if (demo) { toast.message("Demo only. Sign in to change your bills."); setDeleting(null); return; }
    // One action per schedule at a time, so a second "Log it now" can't post the same date twice.
    if (inFlight.current.has(item.id)) return;
    inFlight.current.add(item.id);
    setBusy(item.id);
    let failure: string | null = null;
    if (action === "post") {
      const { error } = await commitOperation({ action: "post_recurring", id: item.id, expected_next_date: item.next_date, date: manilaToday() });
      failure = error ? error.message : null;
    } else if (action === "toggle") {
      failure = await saveRecord({ op: "recurring.toggle", id: item.id, active: !item.is_active });
    } else {
      failure = await saveRecord({ op: "recurring.delete", id: item.id });
    }
    inFlight.current.delete(item.id);
    setBusy(null);
    setDeleting(null);
    if (failure) { toast.error(failure); return; }
    // Move the row on right away; the refresh below confirms it from the server.
    if (action === "post") setItems(list => list.map(row => row.id === item.id ? { ...row, next_date: nextOccurrence(row.next_date, row.frequency, row.anchor_day ?? Number(row.next_date.slice(8, 10))) } : row));
    if (action === "toggle") setItems(list => list.map(row => row.id === item.id ? { ...row, is_active: !row.is_active } : row));
    if (action === "delete") setItems(list => list.filter(row => row.id !== item.id));
    toast.success(action === "post" ? `${billName(item)} logged` : action === "toggle" ? (item.is_active ? "Paused" : "Resumed") : "Deleted");
    router.refresh();
  }

  const row = (item: BillItem) => {
    const amount = minor(String(item.amount));
    const meta = [item.is_active ? whenLabel(today, item.next_date) : `was due ${shortDate(item.next_date)}`, frequencyLabel(item.frequency), item.account].filter(Boolean).join(" · ");
    return <li key={item.id}>
      <div className={`bill-row${item.is_active ? "" : " bill-paused"}`}>
        <span className="bill-day" aria-hidden="true"><b>{Number(item.next_date.slice(8, 10))}</b><small>{weekday(item.next_date)}</small></span>
        <Icon className="app-em" name={billIcon(item)} />
        <span className="app-item-text">
          <b>{billName(item)}</b>
          <small><span className="sr-only">{shortDate(item.next_date)}, </span>{meta}</small>
        </span>
        <span className={`app-amt${item.type === "income" ? " app-in" : ""}`}>{item.type === "income" ? "+" : ""}{peso(amount)}<span className="sr-only">{item.type === "income" ? " in" : " out"}</span></span>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button type="button" id={`bill-menu-${item.id}`} className="bud-menu" disabled={busy === item.id} aria-label={`Manage ${billName(item)}`}><span className="row-menu-dots" aria-hidden="true">⋯</span></button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="app-menu" onCloseAutoFocus={event => {
            const target = focusAfterMenu.current;
            if (!target) return;
            event.preventDefault();
            focusAfterMenu.current = null;
            requestAnimationFrame(() => document.getElementById(target)?.focus());
          }}>
            {item.is_active && <DropdownMenuItem disabled={busy === item.id} onSelect={() => act(item, "post")}>Log it now</DropdownMenuItem>}
            <DropdownMenuItem onSelect={() => act(item, "toggle")}>{item.is_active ? "Pause" : "Resume"}</DropdownMenuItem>
            <DropdownMenuItem variant="destructive" onSelect={() => { focusAfterMenu.current = `bill-delete-${item.id}`; setDeleting(item.id); }}>Delete</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {deleting === item.id && <div className="bud-confirm" role="group" aria-label={`Delete ${billName(item)}`}>
        <p>Delete {billName(item)}? Entries it already logged stay.</p>
        <button type="button" id={`bill-delete-${item.id}`} className="txe-btn txe-btn-danger" disabled={busy === item.id} onClick={() => act(item, "delete")}>Delete</button>
        <button type="button" className="txe-btn" onClick={() => { setDeleting(null); focusMenu(item.id); }}>Keep it</button>
      </div>}
    </li>;
  };

  return <div className="act bills">
    <header className="act-head">
      <div className="act-title">
        <h1>Bills and paydays</h1>
        {!error && <p className="act-sub">
          {toCome ? `${peso(toCome)} in bills still to come this month.` : "No more bills this month."}
          {active.length > 0 && " They log themselves when due."}
        </p>}
      </div>
      <div className="act-controls">
        <AddRecurringButton demo={demo} />
      </div>
    </header>

    {error ? <p className="bud-note" role="alert">{error}</p> : <div className="bills-grid">
      <div className="bills-timeline">
        {groups.map(group => <section key={group.key} aria-labelledby={`bills-${group.key}`}>
          <div className="act-day-head">
            <h2 id={`bills-${group.key}`}>{group.key === "overdue" ? <span className="bills-overdue">Overdue</span> : group.title}</h2>
            <span>{[group.out ? `${peso(group.out)} out` : "", group.in ? `${peso(group.in)} in` : ""].filter(Boolean).join(" · ")}</span>
          </div>
          <ul className="act-rows bills-rows">{group.items.map(row)}</ul>
        </section>)}
        {!active.length && <div className="act-empty">
          <p>{paused.length ? "Everything is paused." : "No bills or paydays yet. Add the ones that repeat, like rent, internet or your salary, and they’ll log themselves when due."}</p>
        </div>}
        {paused.length > 0 && <details className="bills-paused">
          <summary>Paused <span className="act-chip-count">{paused.length}</span></summary>
          <ul className="act-rows bills-rows">{paused.map(row)}</ul>
        </details>}
      </div>

      <div className="bills-side">
        <section className="app-card" aria-labelledby="bills-month-title">
          <div className="app-card-head"><h2 id="bills-month-title">Each month</h2></div>
          <ul className="app-list">
            <li className="app-item">
              <Icon className="app-em" name={INCOME_ICON} />
              <span className="app-item-text"><b>Paydays</b><small>{paydayNames || "None yet"}</small></span>
              <span className="app-amt app-in">+{peso(totals.income)}</span>
            </li>
            <li className="app-item">
              <Icon className="app-em" name="Receipt" />
              <span className="app-item-text"><b>Bills</b><small>{totals.billCount ? `${totals.billCount} that repeat` : "None yet"}</small></span>
              <span className="app-amt">{peso(totals.bills)}</span>
            </li>
          </ul>
          <p className="app-card-foot">Weekly and yearly ones are counted as a monthly average.</p>
        </section>

        <section className="app-card" aria-labelledby="bills-cards-title">
          <div className="app-card-head"><h2 id="bills-cards-title">Card installments</h2></div>
          {installments === null ? <p className="app-empty">Card installments couldn’t load this time.</p>
            : installments.length ? <ul className="bills-plans">{installments.map(plan => <li key={plan.id}>
              <p><b>{plan.name}</b> · {peso(plan.left)} left · ends {monthYear(plan.endsOn)}</p>
              <span className="bud-track bills-plan-track" aria-hidden="true"><i style={{ width: `${plan.total ? Math.min(100, ((plan.total - plan.left) / plan.total) * 100) : 0}%` }} /></span>
              <small>{peso(plan.total - plan.left)} of {peso(plan.total)} paid{plan.nextDue ? ` · next due ${shortDate(plan.nextDue)}` : ""}</small>
            </li>)}</ul>
            : <p className="app-empty">No card purchases split into installments.</p>}
          <p className="bills-links">
            <Link href={`${base}/plans`}>Split a card purchase →</Link>
            <Link href={`${base}/accounts#cards`}>This month on your cards →</Link>
          </p>
        </section>
      </div>
    </div>}
  </div>;
}
