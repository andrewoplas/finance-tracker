"use client";

import { useEffect, useRef, useState } from "react";
import { decimal, type LedgerEntry } from "@/lib/finance/core";
import { pesoInput } from "@/lib/finance/budget";
import {
  bigBuy, budgetProgress, handPicked, periodDays, stateLabel,
  type BudgetChoice, type BudgetEntry, type BudgetMonth, type SpendingBudget,
} from "@/lib/finance/budget-status";
import { moveDemoEntry } from "@/lib/finance/demo-budgets";
import { moveToBudget } from "@/lib/finance/move-budget";
import { saveRecord } from "@/lib/finance/records-client";
import { shiftMonth } from "@/lib/finance/monthly-navigation";
import { entryName } from "@/lib/finance/activity";
import { Icon } from "@/components/ui/icon";
import { tagIcon } from "@/lib/finance/tag-icon";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { BudgetOptions } from "@/components/transactions/budget-picker";
import { PeriodPicker } from "./period-picker";
import { peso } from "./today-view";

export type BudgetsStatus = "ok" | "missing" | "error" | "loading";
type Named = { id: string; name: string };
type Rule = { tag_ids: string[]; words: string[] };
type Draft = { id?: string; kind: "budget" | "wallet"; name: string; amount: string; period: "monthly" | "yearly"; from_month: string; move_start?: boolean; tag_ids: string[]; words: string[]; category_ids: string[]; more_rules: Rule[] };
/** The category a wallet was limited to is gone: saving it without one would let every category in. */
const lostCategories = (budget: SpendingBudget, known: Named[]) => budget.category_ids.length > 0 && !budget.category_ids.some(id => known.some(c => c.id === id));

const monthTitle = (month: string, today: string) => new Intl.DateTimeFormat("en-US", {
  month: "long", year: month.slice(0, 4) === today.slice(0, 4) ? undefined : "numeric", timeZone: "UTC",
}).format(new Date(`${month}-01T00:00:00Z`));
const fullMonth = (month: string) => new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${month}-01T00:00:00Z`));
const shortDay = (date: string) => new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" }).format(new Date(`${date}T00:00:00Z`));
const leftWords = (left: number) => left < 0 ? `${peso(-left)} over` : `${peso(left)} left`;
const OUTSIDE = "outside";

/** Budget: what's left in each budget this month, the entries behind each number, and
 * a way to move one that landed in the wrong place. */
export function BudgetView({ month, today, entries, tags, categories, budgets, status, demo, onNotice, onChanged }: {
  month: string;
  today: string;
  /** The month's ledger entries, used to save a move without another request. */
  entries: LedgerEntry[];
  tags: Named[];
  categories: (Named & { type?: string })[];
  budgets: BudgetMonth | null;
  status: BudgetsStatus;
  demo: boolean;
  onNotice: (message: string) => void;
  onChanged: () => void;
}) {
  const [data, setData] = useState(budgets);
  const [loaded, setLoaded] = useState(budgets);
  if (loaded !== budgets) { setLoaded(budgets); setData(budgets); }
  const [open, setOpen] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [needsCategory, setNeedsCategory] = useState(false);
  const [archiving, setArchiving] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const current = today.slice(0, 7);
  const title = monthTitle(month, today);
  const all = data?.budgets ?? [];
  const rows = all.filter(b => b.kind === "budget"), wallets = all.filter(b => b.kind === "wallet");
  const buffer = wallets.find(handPicked);
  const year = month.slice(0, 4);
  // Big buys that fell into a wallet by the rules: the buffer may be the better place.
  const tagNames = new Map(tags.map(tag => [tag.id, tag.name]));
  const bigBuys = (wallet: SpendingBudget) => buffer ? (data?.entries ?? []).filter(e => bigBuy(e, wallet, tagNames)) : [];
  const canWrite = status === "ok";
  const opened = open === OUTSIDE ? null : all.find(b => b.id === open) ?? null;
  const { day, total } = periodDays("monthly", month, today);
  // A change to a running budget starts this month, or in a later month being viewed.
  const changeFrom = month > current ? month : current;

  async function record(input: Parameters<typeof saveRecord>[0], done: string) {
    setBusy(true); setError("");
    const failure = await saveRecord(input);
    setBusy(false);
    if (failure) { setError(failure); return; }
    setDraft(null); setArchiving(null);
    onNotice(done); onChanged();
  }
  function save(values: Draft) {
    if (demo) {
      const amount = Math.round(Number(values.amount) * 100);
      setData(value => value && ({
        ...value, budgets: values.id
          ? value.budgets.map(b => b.id === values.id ? { ...b, ...values, id: b.id, amount } : b)
          : [...value.budgets, { ...values, id: crypto.randomUUID(), starts: values.from_month, amount, spent: 0, to_check: 0, count: 0 }],
      }));
      setDraft(null); onNotice("Saved in this demo view only."); return;
    }
    void record({ op: "spendingBudget.save", ...values }, `${values.name} ${values.kind} saved.`);
  }
  function archive(budget: SpendingBudget) {
    if (demo) {
      setData(value => value && ({ ...value, budgets: value.budgets.filter(b => b.id !== budget.id) }));
      setArchiving(null); onNotice("Archived in this demo view only."); return;
    }
    void record({ op: "spendingBudget.archive", id: budget.id }, `${budget.name} ${budget.kind} archived. Earlier months keep it.`);
  }
  async function move(entry: BudgetEntry, choice: BudgetChoice) {
    if (demo) { setData(value => value && budgets && moveDemoEntry(value, budgets, entry.id, choice)); return; }
    setBusy(true); setError("");
    const failure = await moveToBudget(entry, choice, entries);
    setBusy(false);
    if (failure) { setError(failure); return; }
    onNotice(`${entryName(entry.description)} moved.`); onChanged();
  }
  // An ordinary change can't reach back before the budget's own first month.
  const starts = draft?.id && !draft.move_start ? all.find(b => b.id === draft.id)?.starts : undefined;
  const earliest = starts && starts > current ? starts : current;
  const create = (kind: Draft["kind"]) => { setNeedsCategory(false); setDraft({
    kind, name: "", amount: "", period: kind === "wallet" ? "yearly" : "monthly", from_month: changeFrom, tag_ids: [], words: [], more_rules: [],
    // Wallets are for flexible spending, so bills logged under a fixed category stay out.
    category_ids: kind === "wallet" ? categories.filter(c => c.type !== "income" && !/fixed/i.test(c.name)).map(c => c.id) : [],
  }); };
  const edit = (budget: SpendingBudget) => {
    setError(""); setArchiving(null);
    setNeedsCategory(lostCategories(budget, categories));
    // Before a budget begins, changing its first version edits the start itself.
    const beforeStart = budget.starts > current && budget.from_month === budget.starts;
    setDraft({
      id: budget.id, kind: budget.kind, category_ids: budget.category_ids.filter(id => categories.some(c => c.id === id)), more_rules: budget.more_rules, name: budget.name, amount: decimal(budget.amount).replace(/\.00$/, ""), period: budget.period,
      from_month: beforeStart ? budget.starts : changeFrom, move_start: beforeStart, tag_ids: budget.tag_ids, words: budget.words,
    });
  };

  const budgetList = (list: SpendingBudget[], label: string) => <ul className="bud-rows" aria-label={label}>
      {list.map(budget => <li key={budget.id} className="bud-row-item">
        <div className="bud-card">
          <button type="button" className="bud-open" onClick={() => { setError(""); setOpen(budget.id); }}>
            <BudgetSummary budget={budget} month={month} today={today} bigBuys={bigBuys(budget).length} />
          </button>
          {canWrite && month >= current && <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button type="button" className="bud-menu" aria-label={`Change or archive the ${budget.name} ${budget.kind}`}><span className="row-menu-dots" aria-hidden="true">⋯</span></button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="app-menu">
              <DropdownMenuItem onSelect={() => edit(budget)}>Change</DropdownMenuItem>
              <DropdownMenuItem variant="destructive" onSelect={() => { setError(""); setArchiving(budget.id); }}>Archive</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>}
        </div>
        {archiving === budget.id && <div className="bud-confirm" role="group" aria-label={`Archive the ${budget.name} ${budget.kind}`}>
          <p>Archive {budget.name}? It stops from {fullMonth(current)}. Earlier months keep it, and your entries stay as they are.</p>
          <button type="button" autoFocus className="txe-btn txe-btn-danger" disabled={busy} onClick={() => archive(budget)}>Archive</button>
          <button type="button" className="txe-btn" onClick={() => setArchiving(null)}>Keep it</button>
        </div>}
      </li>)}
    </ul>;

  return <div className="act bud">
    <header className="act-head">
      <div className="act-title">
        <h1>{title} budget</h1>
        <p className="act-sub">{month === current ? `Day ${day} of ${total}` : month < current ? "This month is finished" : "This month hasn’t started"}</p>
      </div>
      <div className="act-controls">
        <PeriodPicker month={month} />
        {canWrite && <button type="button" className="txe-btn txe-btn-ink" onClick={() => { setError(""); create("budget"); }}>+ New budget</button>}
      </div>
    </header>

    {status === "loading" && <p className="app-empty" role="status">Loading your budgets…</p>}
    {status === "missing" && <p className="bud-note" role="status">Budgets need a one-time database update before you can set them.</p>}
    {status === "error" && <p className="bud-note" role="alert">Your budgets couldn’t load. Please try again in a moment.</p>}
    {error && !draft && !open && <p className="bud-error" role="alert">{error}</p>}

    {rows.length > 0 && budgetList(rows, `${title} budgets`)}

    {status === "ok" && !rows.length && <div className="act-empty bud-empty">
      <p>No budgets in {title}. Add one for something you spend on every week.</p>
    </div>}

    {rows.length > 1 && <p className="bud-hint">When an entry fits two budgets, it counts in the one higher on this list.</p>}

    {status === "ok" && <section className="bud-wallets" aria-labelledby="bud-wallets-title">
      <div className="bud-wallets-head">
        <div><h2 id="bud-wallets-title">Wallets for {year}</h2>
          <p>Amounts you set for the year. Not money in an account.</p></div>
        <button type="button" className="txe-btn" onClick={() => { setError(""); create("wallet"); }}>+ New wallet</button>
      </div>
      {wallets.length > 0 ? <>{budgetList(wallets, `Wallets for ${year}`)}
        <p className="bud-hint">The mark on the bar is where even spending would be by now. Monthly budgets count first, then wallets.</p></>
        : <p className="bud-hint">A wallet starts full in January and goes down with each buy. Good for trips, gifts and other things that don’t come every month.</p>}
    </section>}

    {data && all.length > 0 && data.outside.count > 0 && <button type="button" className="bud-outside-row" onClick={() => { setError(""); setOpen(OUTSIDE); }}>
      <span>Not in a budget{wallets.length > 0 && " or wallet"}</span><span className="app-amt">{peso(data.outside.spent)}</span><Icon name="ChevronRight" size={16} />
    </button>}

    <Dialog open={open === OUTSIDE || !!opened} onOpenChange={value => { if (!value) { setOpen(null); setError(""); } }}>
      <DialogContent className="bud-dialog">
        <DialogHeader>
          <DialogTitle>{opened ? opened.name : `Not in a budget${wallets.length ? " or wallet" : ""}`}</DialogTitle>
          <DialogDescription>{opened
            ? `${peso(opened.spent)} spent of ${peso(opened.amount)} ${opened.period === "yearly" ? `in ${month.slice(0, 4)}, up to ${title}` : `in ${title}`}. ${leftWords(opened.amount - opened.spent)}.`
            : `${peso(data?.outside.spent ?? 0)} in ${title}. Move an entry if it belongs in one.`}</DialogDescription>
        </DialogHeader>
        {error && <p className="bud-error" role="alert">{error}</p>}
        <EntryList entries={data?.entries ? data.entries.filter(e => e.budget_id === (opened?.id ?? null)) : null}
          budgets={all} busy={busy} canMove={canWrite} onMove={move}
          buffer={buffer} big={new Set(opened ? bigBuys(opened).map(e => e.id) : [])} />
      </DialogContent>
    </Dialog>

    <Dialog open={!!draft} onOpenChange={value => { if (!value) { setDraft(null); setError(""); } }}>
      <DialogContent className="bud-dialog">
        <DialogHeader>
          <DialogTitle>{draft?.id ? `Change ${all.find(b => b.id === draft.id)?.name ?? draft.kind}` : `New ${draft?.kind ?? "budget"}`}</DialogTitle>
          <DialogDescription>{draft?.move_start ? `This ${draft.kind} hasn’t started yet.` : draft?.id ? "Earlier months stay the same." : draft?.kind === "wallet" ? "A yearly amount to spend down. It isn’t an account, and no money moves." : "Entries are matched by tag, by words in their name, or both."}</DialogDescription>
        </DialogHeader>
        {draft && <BudgetForm key={draft.id ?? "new"} draft={draft} tags={tags} categories={categories} needsCategory={needsCategory} busy={busy} failure={error} earliest={earliest}
          started={!!draft.id && !draft.move_start}
          onSave={save} onCancel={() => setDraft(null)} />}
      </DialogContent>
    </Dialog>
  </div>;
}

/** Name, state, what's left and the bar, with a mark for how far through the period it is. */
function BudgetSummary({ budget, month, today, bigBuys }: { budget: SpendingBudget; month: string; today: string; bigBuys: number }) {
  const { left, state, percentUsed, percentElapsed } = budgetProgress(budget, month, today);
  // Even spending means nothing for a buffer that waits for big buys.
  const running = percentElapsed > 0 && percentElapsed < 100 && !handPicked(budget);
  return <span className={`bud-sum bud-${state}`}>
    <Icon className="app-em" name={tagIcon(budget.name)} />
    <span className="bud-sum-head">
      <b>{budget.name}{budget.kind === "budget" && budget.period === "yearly" && <small> · {month.slice(0, 4)}</small>}</b>
      <span className="bud-state">{stateLabel[state]}</span>
    </span>
    <span className="bud-sum-numbers">
      <strong>{leftWords(left)}</strong>
      <span>{peso(budget.spent)} of {peso(budget.amount)}</span>
    </span>
    <span className="bud-gauge" aria-hidden="true">
      <span className="bud-track"><i style={{ width: `${Math.min(100, percentUsed)}%` }} /></span>
      {running && <span className="bud-now" style={{ left: `${percentElapsed}%` }} />}
    </span>
    <span className="sr-only">, {percentUsed}% used{running ? `, ${percentElapsed}% through the ${budget.period === "yearly" ? "year" : "month"}` : ""}</span>
    {budget.to_check > 0 && <small className="bud-check">Includes {peso(budget.to_check)} to check</small>}
    {bigBuys > 0 && <small className="bud-check">{bigBuys} big {bigBuys === 1 ? "buy" : "buys"} to look at</small>}
    {handPicked(budget) && <small className="bud-check">Only what you pick by hand</small>}
  </span>;
}

function EntryList({ entries, budgets, busy, canMove, onMove, buffer, big }: {
  buffer?: SpendingBudget; big: Set<string>;
  entries: BudgetEntry[] | null; budgets: SpendingBudget[]; busy: boolean; canMove: boolean; onMove: (entry: BudgetEntry, choice: BudgetChoice) => void;
}) {
  if (!entries) return <p className="app-empty" role="status">Loading entries…</p>;
  if (!entries.length) return <p className="app-empty">Nothing here yet.</p>;
  return <ul className="app-list bud-entries">{entries.map(entry => <li key={entry.id}>
    <span className="app-item-text"><b>{entryName(entry.description)}</b>
      <small>{[shortDay(entry.date), entry.to_check && "to check", entry.choice !== "auto" && "moved by you"].filter(Boolean).join(" · ")}</small></span>
    <span className="app-amt">{peso(entry.amount)}</span>
    {canMove && <label className="bud-move"><span>Counts in</span>
      <select aria-label={`Budget for ${entryName(entry.description)}`} disabled={busy}
        value={entry.choice === "auto" ? "auto" : entry.choice === "none" ? "none" : entry.budget_id ?? "gone"}
        onChange={event => onMove(entry, event.target.value)}>
        {entry.choice === "manual" && !entry.budget_id && <option value="gone" disabled>A budget that’s not running</option>}
        <option value="auto">Automatic{entry.choice === "auto" ? ` (${budgets.find(b => b.id === entry.budget_id)?.name ?? "none"})` : ""}</option>
        <BudgetOptions budgets={budgets} />
      </select>
    </label>}
    {canMove && buffer && big.has(entry.id) && <p className="bud-big">Big buy? <button type="button" disabled={busy} onClick={() => onMove(entry, buffer.id)}>Use {buffer.name}</button></p>}
  </li>)}</ul>;
}

function BudgetForm({ draft, tags, categories, needsCategory, busy, failure, started, earliest, onSave, onCancel }: {
  draft: Draft; tags: Named[]; categories: (Named & { type?: string })[]; needsCategory: boolean; busy: boolean; failure: string; started: boolean; earliest: string; onSave: (draft: Draft) => void; onCancel: () => void;
}) {
  const [values, setValues] = useState(draft);
  const [words, setWords] = useState(draft.words.join(", "));
  const [more, setMore] = useState(draft.more_rules.map(rule => ({ tag: rule.tag_ids[0] ?? "", tags: rule.tag_ids, words: rule.words.join(", ") })));
  const wallet = draft.kind === "wallet";
  const setRule = (index: number, change: Partial<(typeof more)[number]>) => setMore(list => list.map((rule, i) => i === index ? { ...rule, ...change } : rule));
  const [problem, setProblem] = useState("");
  const name = useRef<HTMLInputElement>(null);
  useEffect(() => { name.current?.focus(); }, []);
  const set = (change: Partial<Draft>) => setValues(value => ({ ...value, ...change }));
  const months = Array.from({ length: 12 }, (_, i) => shiftMonth(earliest, i));
  const choices = months.includes(values.from_month) ? months : [values.from_month, ...months].sort();
  return <form className="bud-edit" onSubmit={event => {
    event.preventDefault();
    const split = (text: string) => text.split(",").map(word => word.trim()).filter(Boolean);
    const amount = pesoInput(values.amount), list = split(words);
    const rules = more.map(rule => ({ tag_ids: rule.tags, words: split(rule.words) })).filter(rule => rule.tag_ids.length + rule.words.length > 0);
    if (!values.name.trim()) return setProblem(`Give the ${draft.kind} a name.`);
    if (!amount) return setProblem("Type an amount above zero, like 8000 or 1250.50.");
    if (needsCategory && !values.category_ids.length) return setProblem("This wallet’s category was deleted. Choose which categories count.");
    if (!wallet && !values.tag_ids.length && !list.length) return setProblem("Choose a tag or type a word, so entries can be matched.");
    setProblem("");
    onSave({ ...values, name: values.name.trim(), amount, words: list, more_rules: rules });
  }}>
    <label className="workflow-field">Name<input ref={name} maxLength={60} value={values.name} placeholder={wallet ? "You and Langga" : "Eating out"} onChange={event => set({ name: event.target.value })} /></label>
    <div className="bud-edit-pair">
      <label className="workflow-field">Amount (₱)<input inputMode="decimal" autoComplete="off" value={values.amount} placeholder="8000" onChange={event => set({ amount: event.target.value })} /></label>
      {!wallet && <label className="workflow-field">For each<select value={values.period} onChange={event => set({ period: event.target.value as Draft["period"] })}><option value="monthly">Month</option><option value="yearly">Year</option></select></label>}
    </div>
    <fieldset className="bud-edit-tags"><legend>What counts: tags</legend>
      <div className="tag-options">{tags.map(tag => {
        const on = values.tag_ids.includes(tag.id);
        return <button type="button" key={tag.id} aria-pressed={on} onClick={() => set({ tag_ids: on ? values.tag_ids.filter(id => id !== tag.id) : [...values.tag_ids, tag.id] })}>
          <Icon name={on ? "Check" : tagIcon(tag.name)} size={14} />{tag.name}</button>;
      })}</div>
    </fieldset>
    <label className="workflow-field">Only if the name has one of these words (optional)
      <input value={words} placeholder="queue, court, training" autoCapitalize="none" onChange={event => setWords(event.target.value)} />
      <small className="muted">Separate words with commas. With no tag chosen, the words match any entry.</small></label>
    {(wallet || more.length > 0) && <fieldset className="bud-edit-tags"><legend>Also counts (optional)</legend>
      {more.map((rule, index) => <div key={index} className="bud-rule">
        <select aria-label="Tag" value={rule.tag} onChange={event => setRule(index, { tag: event.target.value, tags: event.target.value ? [event.target.value] : [] })}>
          <option value="">Any tag</option>{tags.map(tag => <option key={tag.id} value={tag.id}>{tag.name}{rule.tag === tag.id && rule.tags.length > 1 ? ` or ${rule.tags.length - 1} more` : ""}</option>)}</select>
        <input aria-label="Words in the name" value={rule.words} placeholder="with these words" autoCapitalize="none" onChange={event => setRule(index, { words: event.target.value })} />
        <button type="button" className="bud-menu" aria-label="Remove this rule" onClick={() => setMore(list => list.filter((_, i) => i !== index))}><Icon name="X" size={16} /></button>
      </div>)}
      {more.length < 10 && <button type="button" className="txe-btn" onClick={() => setMore(list => [...list, { tag: "", tags: [], words: "" }])}>+ Add a rule</button>}
    </fieldset>}
    {wallet && <fieldset className="bud-edit-tags"><legend>Only in these categories</legend>
      <div className="tag-options">{categories.filter(c => c.type !== "income").map(category => {
        const on = values.category_ids.includes(category.id);
        return <button type="button" key={category.id} aria-pressed={on} onClick={() => set({ category_ids: on ? values.category_ids.filter(id => id !== category.id) : [...values.category_ids, category.id] })}>
          {on && <Icon name="Check" size={14} />}{category.name}</button>;
      })}</div>
      <small className="muted">None chosen means any category. With no tags, words or rules at all, only entries you pick by hand count.</small>
    </fieldset>}
    <label className="workflow-field">{started ? "Applies from" : "Starts in"}
      <select value={values.from_month} onChange={event => set({ from_month: event.target.value })}>{choices.map(m => <option key={m} value={m}>{fullMonth(m)}</option>)}</select></label>
    {(problem || failure) && <p className="bud-error" role="alert">{problem || failure}</p>}
    <div className="bud-form-actions">
      <button type="submit" className="txe-btn txe-btn-ink" disabled={busy}>{busy ? "Saving…" : `Save ${draft.kind}`}</button>
      <button type="button" className="txe-btn" onClick={onCancel}>Cancel</button>
    </div>
  </form>;
}
