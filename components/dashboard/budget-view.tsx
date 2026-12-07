"use client";

import { useEffect, useRef, useState } from "react";
import { MoreHorizontal } from "lucide-react";
import { decimal, type LedgerEntry } from "@/lib/finance/core";
import {
  budgetIdeas, budgetSummary, pesoInput,
  type HistoryRow, type TagLimit,
} from "@/lib/finance/budget";
import { saveRecord } from "@/lib/finance/records-client";
import { tagEmoji } from "@/lib/finance/tag-emoji";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { MonthlyLink } from "./monthly-link";
import { PeriodPicker } from "./period-picker";
import { budgetWords, peso } from "./today-view";

export type BudgetsStatus = "ok" | "missing" | "error";
type Named = { id: string; name: string };

/** Rounded to whole pesos for "about" wording. */
const aboutPeso = (cents: number) => peso(Math.round(cents / 100) * 100);
const monthTitle = (month: string, today: string) => new Intl.DateTimeFormat("en-US", {
  month: "long", year: month.slice(0, 4) === today.slice(0, 4) ? undefined : "numeric", timeZone: "UTC",
}).format(new Date(`${month}-01T00:00:00Z`));

/** Budget: monthly limits per tag, how this month is going, and ideas from spending. */
export function BudgetView({
  month, today, entries, tags, budgets: initialBudgets, status, history, historyMonths, demo, onNotice, onChanged,
}: {
  month: string;
  today: string;
  /** Report rows for the month (installments in their billing month). */
  entries: LedgerEntry[];
  tags: Named[];
  budgets: TagLimit[];
  status: BudgetsStatus;
  /** Expense rows of the three months before `month`; null when they couldn't load. */
  history: HistoryRow[] | null;
  historyMonths: string[];
  demo: boolean;
  onNotice: (message: string) => void;
  onChanged: () => void;
}) {
  const [budgets, setBudgets] = useState(initialBudgets);
  useEffect(() => { setBudgets(initialBudgets); }, [initialBudgets]);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // Where focus goes when a row menu closes: the amount field or the remove confirm,
  // instead of Radix returning it to the menu button.
  const focusAfterMenu = useRef<string | null>(null);
  const focusMenu = (tagId: string) => requestAnimationFrame(() => document.getElementById(`bud-menu-${tagId}`)?.focus());
  const base = demo ? "/demo" : "/dashboard";
  const title = monthTitle(month, today);
  const isPast = month < today.slice(0, 7);
  const summary = budgetSummary(entries, month, budgets, tags);
  const ideas = history ? budgetIdeas({ entries, month, history, historyMonths, budgets, tags }) : { ideas: [], raises: [] };
  const budgeted = new Set(summary.lines.map(line => line.tagId));
  const free = tags.filter(tag => !budgeted.has(tag.id)).sort((a, b) => a.name.localeCompare(b.name));
  const canWrite = status === "ok";

  async function save(tagId: string, amount: string | null, done?: () => void) {
    setError("");
    if (busy) return;
    const name = tags.find(tag => tag.id === tagId)?.name ?? "This tag";
    if (amount === null) {
      if (demo) { setBudgets(list => list.filter(b => b.tag_id !== tagId)); onNotice("Removed in this demo view only."); done?.(); return; }
      setBusy(true);
      const failure = await saveRecord({ op: "tagBudget.remove", tag_id: tagId });
      setBusy(false);
      if (failure) { setError(failure); return; }
      setBudgets(list => list.filter(b => b.tag_id !== tagId));
      onNotice(`${name} budget removed.`);
    } else {
      if (demo) {
        setBudgets(list => [...list.filter(b => b.tag_id !== tagId), { tag_id: tagId, amount }]);
        onNotice("Saved in this demo view only."); done?.(); return;
      }
      setBusy(true);
      const failure = await saveRecord({ op: "tagBudget.set", tag_id: tagId, amount });
      setBusy(false);
      if (failure) { setError(failure); return; }
      setBudgets(list => [...list.filter(b => b.tag_id !== tagId), { tag_id: tagId, amount }]);
      onNotice(`${name} budget saved.`);
    }
    done?.();
    onChanged();
  }

  const sentence = !summary.lines.length ? null
    : summary.left >= 0
      ? <>You planned {peso(summary.planned)} and {isPast ? "spent" : "have spent"} {peso(summary.spent)}. <b>{peso(summary.left)} {isPast ? "was" : "is"} left.</b></>
      : <>You planned {peso(summary.planned)} and {isPast ? "spent" : "have spent"} {peso(summary.spent)}. <b className="bud-over">You{isPast ? " were" : "’re"} {peso(-summary.left)} over.</b></>;

  return <div className="act bud">
    <header className="act-head">
      <div className="act-title">
        <h1>{title} budget</h1>
        {sentence && <p className="act-sub">{sentence}</p>}
      </div>
      <div className="act-controls">
        <PeriodPicker month={month} />
        {canWrite && <button type="button" className="txe-btn txe-btn-ink" aria-expanded={adding} onClick={() => { setAdding(value => !value); setError(""); }}>+ New budget</button>}
      </div>
    </header>

    {status === "missing" && <p className="bud-note" role="status">Budgets need a one-time database update before you can set them.</p>}
    {status === "error" && <p className="bud-note" role="alert">Your budgets couldn’t load. Please try again in a moment.</p>}
    {error && <p className="bud-error" role="alert">{error}</p>}

    {adding && canWrite && <NewBudget tags={free} busy={busy} onCancel={() => setAdding(false)}
      onSave={(tagId, amount) => save(tagId, amount, () => setAdding(false))} base={base} />}

    {summary.lines.length > 0 && <ul className="bud-rows" aria-label={`${title} budgets`}>
      {summary.lines.map(line => <li key={line.tagId} className="bud-row-item">
        <div className={`bud-row bud-${line.state}`}>
          <span className="app-em" aria-hidden="true">{tagEmoji(line.name)}</span>
          <span className="bud-name">
            <MonthlyLink loadedMonth={month} href={`${base}?month=${month}&view=transactions&filter=tag:${line.tagId}`}><b>{line.name}</b></MonthlyLink>
            <small>{peso(line.spent)} of {peso(line.limit)}</small>
          </span>
          <span className="bud-track" aria-hidden="true"><i style={{ width: `${Math.min(100, line.percent * 100)}%` }} /></span>
          <span className="bud-words">{budgetWords(line)}</span>
          {canWrite ? <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button type="button" id={`bud-menu-${line.tagId}`} className="bud-menu" aria-label={`Change or remove the ${line.name} budget`}><MoreHorizontal size={18} aria-hidden="true" /></button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="app-menu" onCloseAutoFocus={event => {
              const target = focusAfterMenu.current;
              if (!target) return;
              event.preventDefault();
              focusAfterMenu.current = null;
              requestAnimationFrame(() => { const el = document.getElementById(target) as HTMLInputElement | null; el?.focus(); el?.select?.(); });
            }}>
              <DropdownMenuItem onSelect={() => { focusAfterMenu.current = `bud-amount-${line.tagId}`; setEditing(line.tagId); setRemoving(null); setError(""); }}>Change amount</DropdownMenuItem>
              <DropdownMenuItem variant="destructive" onSelect={() => { focusAfterMenu.current = `bud-remove-${line.tagId}`; setRemoving(line.tagId); setEditing(null); setError(""); }}>Remove</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu> : <span />}
        </div>
        {editing === line.tagId && <AmountForm id={`bud-amount-${line.tagId}`} label={`New monthly amount for ${line.name}`} initial={decimal(line.limit).replace(/\.00$/, "")} busy={busy}
          onCancel={() => { setEditing(null); focusMenu(line.tagId); }} onSave={amount => save(line.tagId, amount, () => { setEditing(null); focusMenu(line.tagId); })} />}
        {removing === line.tagId && <div className="bud-confirm" role="group" aria-label={`Remove the ${line.name} budget`}>
          <p>Remove the {line.name} budget? Your entries stay as they are.</p>
          <button type="button" id={`bud-remove-${line.tagId}`} className="txe-btn txe-btn-danger" disabled={busy} onClick={() => save(line.tagId, null, () => setRemoving(null))}>Remove</button>
          <button type="button" className="txe-btn" onClick={() => { setRemoving(null); focusMenu(line.tagId); }}>Keep it</button>
        </div>}
      </li>)}
    </ul>}

    {!summary.lines.length && status !== "error" && <div className="act-empty bud-empty">
      <p>{status === "missing" ? "Once that’s done, pick a tag and a monthly amount to see how each month is going." : tags.length ? "No budgets yet. Pick a tag and a monthly amount to see how each month is going." : "Budgets work by tag. Tag a few entries first, then set a monthly amount for each tag."}</p>
      {canWrite && tags.length > 0 && !adding && <button type="button" className="app-pill-link" onClick={() => setAdding(true)}>+ New budget</button>}
    </div>}

    <div className="bud-grid">
      <section className="app-card" aria-labelledby="bud-ideas-title">
        <div className="app-card-head"><h2 id="bud-ideas-title">Ideas from your spending</h2></div>
        {ideas.ideas.length || ideas.raises.length ? <ul className="app-list">
          {ideas.ideas.map(idea => <li key={idea.tagId} className="app-item">
            <span className="app-em" aria-hidden="true">{tagEmoji(idea.name)}</span>
            <span className="app-item-text"><b>{idea.name} has no budget</b>
              <small>{idea.thisMonth > 0 ? `You spent ${peso(idea.thisMonth)} on it ${isPast ? `in ${title}` : "this month"}` : `Nothing on it ${isPast ? `in ${title}` : "this month"} yet`}</small>
              <small className="bud-reason">{idea.basis === "typical" ? `A typical month is about ${aboutPeso(idea.typical)}` : isPast ? `Based on ${title}` : "Based on this month so far"}</small></span>
            {canWrite && <button type="button" className="ql-btn bud-idea-btn" disabled={busy} onClick={() => save(idea.tagId, decimal(idea.suggested))}>Set {peso(idea.suggested)}</button>}
          </li>)}
          {ideas.raises.map(raise => <li key={raise.tagId} className="app-item">
            <span className="app-em" aria-hidden="true">{tagEmoji(raise.name)}</span>
            <span className="app-item-text"><b>{raise.name} goes over most months</b>
              <small>Over budget in {raise.overMonths} of the last 3 months</small>
              <small className="bud-reason">A typical month is about {aboutPeso(raise.typical)}</small></span>
            {canWrite && <button type="button" className="ql-btn bud-idea-btn" disabled={busy} onClick={() => save(raise.tagId, decimal(raise.suggested))}>Raise to {peso(raise.suggested)}</button>}
          </li>)}
        </ul> : <p className="app-empty">{history ? "No ideas right now. They show up when a tag without a budget has spending." : "Ideas couldn’t load this time."}</p>}
      </section>

      <section className="app-card" aria-labelledby="bud-outside-title">
        <div className="app-card-head"><h2 id="bud-outside-title">Not in any budget</h2></div>
        <OutsideBudget outside={summary.outside} hasBudgets={summary.lines.length > 0} isPast={isPast}
          href={`${base}?month=${month}&view=transactions&filter=untagged`} month={month} />
      </section>
    </div>
  </div>;
}

function OutsideBudget({ outside, hasBudgets, isPast, href, month }: {
  outside: { total: number; count: number; untaggedTotal: number; untaggedCount: number };
  hasBudgets: boolean; isPast: boolean; href: string; month: string;
}) {
  const entries = (n: number) => `${n} ${n === 1 ? "entry" : "entries"}`;
  const when = isPast ? "that month" : "this month";
  if (!outside.count) return <p className="app-empty">{hasBudgets ? `Everything spent ${when} is in a budget.` : `No spending ${when} yet.`}</p>;
  const tagged = outside.count - outside.untaggedCount;
  const text = !tagged ? `${peso(outside.total)} across ${entries(outside.count)} has no tag yet.`
    : !outside.untaggedCount ? `${peso(outside.total)} across ${entries(outside.count)} is tagged, but those tags have no budget.`
    : `${peso(outside.total)} across ${entries(outside.count)} isn’t in a budget. ${peso(outside.untaggedTotal)} of it (${entries(outside.untaggedCount)}) has no tag yet.`;
  return <>
    <p className="bud-outside">{text}</p>
    {outside.untaggedCount > 0 && <MonthlyLink loadedMonth={month} className="bud-tag-link" href={href}>
      Tag {outside.untaggedCount === 1 ? "it" : "them"}<span aria-hidden="true"> →</span>
    </MonthlyLink>}
  </>;
}

function AmountForm({ id, label, initial = "", busy, onSave, onCancel }: {
  id?: string; label: string; initial?: string; busy: boolean; onSave: (amount: string) => void; onCancel: () => void;
}) {
  const [value, setValue] = useState(initial);
  const [invalid, setInvalid] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { input.current?.focus(); input.current?.select(); }, []);
  return <form className="bud-form" onSubmit={event => {
    event.preventDefault();
    const amount = pesoInput(value);
    setInvalid(!amount);
    if (amount) onSave(amount);
  }}>
    <label className="bud-field"><span>{label}</span>
      <span className="bud-amount"><span aria-hidden="true">₱</span>
        <input ref={input} id={id} inputMode="decimal" autoComplete="off" value={value} aria-invalid={invalid || undefined}
          onChange={event => setValue(event.target.value)} onKeyDown={event => { if (event.key === "Escape") onCancel(); }} placeholder="0" /></span>
    </label>
    {invalid && <p className="bud-error" role="alert">Type an amount above zero, like 8000 or 1250.50.</p>}
    <div className="bud-form-actions">
      <button type="submit" className="txe-btn txe-btn-ink" disabled={busy}>{busy ? "Saving…" : "Save"}</button>
      <button type="button" className="txe-btn" onClick={onCancel}>Cancel</button>
    </div>
  </form>;
}

function NewBudget({ tags, busy, onSave, onCancel, base }: {
  tags: Named[]; busy: boolean; onSave: (tagId: string, amount: string) => void; onCancel: () => void; base: string;
}) {
  const [tagId, setTagId] = useState(tags[0]?.id ?? "");
  const [value, setValue] = useState("");
  const [invalid, setInvalid] = useState(false);
  if (!tags.length) return <div className="app-card bud-new">
    <p className="app-empty">Every tag already has a budget. Add more tags in <a className="ql-link" href={base === "/demo" ? "/login" : "/dashboard/settings"}>Settings</a>.</p>
    <button type="button" className="txe-btn" onClick={onCancel}>Close</button>
  </div>;
  return <form className="app-card bud-new" aria-label="New budget" onSubmit={event => {
    event.preventDefault();
    const amount = pesoInput(value);
    setInvalid(!amount);
    if (amount && tagId) onSave(tagId, amount);
  }}>
    <h2>New budget</h2>
    <div className="bud-new-fields">
      <label className="bud-field"><span>Tag</span>
        <select value={tagId} onChange={event => setTagId(event.target.value)}>
          {tags.map(tag => <option key={tag.id} value={tag.id}>{tagEmoji(tag.name)} {tag.name}</option>)}
        </select>
      </label>
      <label className="bud-field"><span>Each month</span>
        <span className="bud-amount"><span aria-hidden="true">₱</span>
          <input inputMode="decimal" autoComplete="off" value={value} aria-invalid={invalid || undefined} placeholder="8000"
            onChange={event => setValue(event.target.value)} /></span>
      </label>
    </div>
    {invalid && <p className="bud-error" role="alert">Type an amount above zero, like 8000 or 1250.50.</p>}
    <div className="bud-form-actions">
      <button type="submit" className="txe-btn txe-btn-ink" disabled={busy}>{busy ? "Saving…" : "Save budget"}</button>
      <button type="button" className="txe-btn" onClick={onCancel}>Cancel</button>
    </div>
  </form>;
}
