"use client";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { minor, type LedgerEntry } from "@/lib/finance/core";
import { dayTotal, entryName, groupByDay, monthSummary, tagsBySpend, untagged } from "@/lib/finance/activity";
import { Icon } from "@/components/ui/icon";
import { INCOME_ICON, TRANSFER_ICON, UNTAGGED_ICON, tagIcon } from "@/lib/finance/tag-icon";
import { wrapUpHref } from "@/components/layout/nav-items";
import { TransactionInspector } from "@/components/transactions/transaction-inspector";
import { TransactionDialog } from "@/components/transactions/transaction-dialog";
import { AllMonthsSearch } from "@/components/transactions/all-months-search";
import { PeriodPicker } from "./period-picker";
import { peso } from "./today-view";

type Named = { id: string; name: string };
const WIDE = "(min-width: 1100px)";
const subscribeWide = (listener: () => void) => {
  const query = window.matchMedia(WIDE);
  query.addEventListener("change", listener);
  return () => query.removeEventListener("change", listener);
};
const monthTitle = (month: string, today: string) => new Intl.DateTimeFormat("en-US", {
  month: "long", year: month.slice(0, 4) === today.slice(0, 4) ? undefined : "numeric", timeZone: "UTC",
}).format(new Date(`${month}-01T00:00:00Z`));
const clock = (time: string | null | undefined) => time
  ? new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: "UTC" }).format(new Date(`1970-01-01T${time.slice(0, 5)}:00Z`))
  : null;
const MAX_TAG_CHIPS = 5;

/** Activity: one month of entries grouped by day, filtered by tag, with an editor
 * beside the list on wide screens and in a dialog otherwise. */
export function ActivityView({
  month, today, entries, setEntries, tags, tagsAvailable, accounts, categories, demo, needsLook, onNotice, onChanged,
}: {
  month: string;
  today: string;
  entries: LedgerEntry[];
  setEntries: (update: (entries: LedgerEntry[]) => LedgerEntry[]) => void;
  tags: Named[];
  tagsAvailable: boolean;
  accounts: Named[];
  categories: { id: string; name: string; type?: string }[];
  demo: boolean;
  needsLook: number;
  onNotice: (message: string) => void;
  /** Called after a save so the page can reload its server data (totals, the "needs a look" count). */
  onChanged: () => void;
}) {
  const search = useSearchParams();
  const wide = useSyncExternalStore(subscribeWide, () => window.matchMedia(WIDE).matches, () => false);
  // The filter lives in the URL (Today's tag links and Budget's category rows set it), so Back and reload keep it.
  const filter = search.get("filter") ?? "all";
  const [searchText, setSearchText] = useState(() => search.get("q") ?? "");
  const [accountFilter, setAccountFilter] = useState("");
  const [typeFilter, setTypeFilter] = useState("");
  const [moreOpen, setMoreOpen] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [allMonthsRun, setAllMonthsRun] = useState(0);
  const searchInput = useRef<HTMLInputElement>(null);
  const panelTitle = useRef<HTMLHeadingElement>(null);
  const opener = useRef<HTMLButtonElement | null>(null);

  const tagIds = useMemo(() => new Set(tags.map(tag => tag.id)), [tags]);
  const tagName = useMemo(() => new Map(tags.map(tag => [tag.id, tag.name])), [tags]);
  const accountName = useMemo(() => new Map(accounts.map(account => [account.id, account.name])), [accounts]);
  const categoryName = useMemo(() => new Map(categories.map(category => [category.id, category.name])), [categories]);
  const ranked = useMemo(() => tagsBySpend(entries, tags), [entries, tags]);
  const chipTags = ranked.slice(0, MAX_TAG_CHIPS);
  const moreTags = ranked.slice(MAX_TAG_CHIPS);
  const hasUntagged = entries.some(t => t.type === "expense" && untagged(t, tagIds));
  const pendingCount = entries.filter(t => t.review_status === "pending").length;
  const summary = monthSummary(entries);

  const needle = searchText.trim().toLowerCase();
  const visible = entries.filter(t =>
    (!needle || `${t.description} ${t.amount} ${accountName.get(t.account_id) ?? ""} ${categoryName.get(t.category_id ?? "") ?? ""} ${(t.tag_ids ?? []).map(id => tagName.get(id) ?? "").join(" ")}`.toLowerCase().includes(needle)) &&
    (!accountFilter || t.account_id === accountFilter) && (!typeFilter || t.type === typeFilter) &&
    (filter === "all" ? true
      : filter === "pending" ? t.review_status === "pending"
      : filter === "untagged" ? t.type === "expense" && untagged(t, tagIds)
      : filter.startsWith("tag:") ? (t.tag_ids ?? []).includes(filter.slice(4))
      : t.category_id === filter));
  const days = groupByDay(visible, today);
  const filtered = filter !== "all" || !!needle || !!accountFilter || !!typeFilter;
  const hiddenActive = [accountFilter, typeFilter, moreTags.some(tag => filter === `tag:${tag.id}`) ? filter : ""].filter(Boolean).length;
  const categoryFilter = filter !== "all" && filter !== "pending" && filter !== "untagged" && !filter.startsWith("tag:") ? filter : null;
  const selected = selectedId ? entries.find(t => t.id === selectedId) ?? null : null;
  const panelOpen = wide && !!selected;
  const base = demo ? "/demo" : "/dashboard";

  useEffect(() => { if (panelOpen) panelTitle.current?.focus(); }, [panelOpen, selectedId]);

  function choose(next: string) {
    // A local URL change: no server round trip.
    const url = new URL(window.location.href);
    if (next === "all") url.searchParams.delete("filter"); else url.searchParams.set("filter", next);
    window.history.replaceState(null, "", url);
  }
  function clearFilters() {
    choose("all"); setSearchText(""); setAccountFilter(""); setTypeFilter("");
  }
  function open(entry: LedgerEntry, button: HTMLButtonElement) {
    opener.current = button;
    setSelectedId(entry.id);
  }
  function close() {
    setSelectedId(null);
    const button = opener.current;
    requestAnimationFrame(() => button?.focus());
  }
  function saved(updated: LedgerEntry | null, previousId: string) {
    setEntries(items => updated ? items.map(t => (t.id === updated.id ? updated : t)) : items.filter(t => t.id !== previousId));
    onNotice(demo ? "Updated in this demo view only." : "Saved.");
    onChanged();
  }
  function searchAllMonths() {
    searchInput.current?.focus();
    if (searchText.trim().length >= 2) setAllMonthsRun(n => n + 1);
  }

  const chip = (value: string, label: React.ReactNode, key = value) =>
    <button type="button" key={key} className="act-chip" aria-pressed={filter === value} onClick={() => choose(filter === value && value !== "all" ? "all" : value)}>{label}</button>;
  const iconFor = (t: LedgerEntry) => {
    if (t.type === "transfer") return TRANSFER_ICON;
    const first = (t.tag_ids ?? []).map(id => tagName.get(id)).find(Boolean);
    // Untagged income looks like Today (income icon); only untagged spending gets the question mark.
    return first ? tagIcon(first) : t.type === "income" ? INCOME_ICON : UNTAGGED_ICON;
  };

  return <div className="act">
    <header className="act-head">
      <div className="act-title">
        <h1>{monthTitle(month, today)}</h1>
        <p className="act-sub">
          {peso(summary.out)} out · {peso(summary.income)} in · {summary.count} {summary.count === 1 ? "entry" : "entries"}
          {needsLook > 0 && <> · <Link href={`${base}/inbox?month=${month}`}>{needsLook} {needsLook === 1 ? "needs" : "need"} a quick look →</Link></>}
        </p>
      </div>
      <div className="act-controls">
        <PeriodPicker month={month} />
        <button type="button" className="app-pill-link" onClick={searchAllMonths}>Search all months<Icon name="Search" size={16} className="ml-1.5" /></button>
        <Link className="app-pill-link" href={wrapUpHref(month, demo)}>Month wrap-up →</Link>
      </div>
    </header>

    <div className="act-filters">
      <div className="act-chips" role="group" aria-label="Show">
        {chip("all", "All")}
        {chipTags.map(tag => chip(`tag:${tag.id}`, <><Icon name={tagIcon(tag.name)} size={16} />{tag.name}</>))}
        {hasUntagged && chip("untagged", <><Icon name={UNTAGGED_ICON} size={16} />No tag</>)}
        {pendingCount > 0 && chip("pending", <><Icon name="Eye" size={16} />Needs a look</>)}
        {categoryFilter && <button type="button" className="act-chip" aria-pressed="true" onClick={() => choose("all")}>
          Category: {categoryName.get(categoryFilter) ?? "Unknown"}<Icon name="X" size={14} /><span className="sr-only">, remove filter</span>
        </button>}
        <button type="button" className="act-chip act-chip-more" aria-expanded={moreOpen} aria-controls="act-more" onClick={() => setMoreOpen(value => !value)}>
          More{hiddenActive > 0 && <span className="act-chip-count">{hiddenActive}<span className="sr-only"> active</span></span>} <span aria-hidden="true">▾</span>
        </button>
      </div>
      <label className="act-search"><span className="sr-only">Search {monthTitle(month, today)}</span>
        <input ref={searchInput} type="search" placeholder={`Search ${monthTitle(month, today)}…`} value={searchText} onChange={event => setSearchText(event.target.value)} />
      </label>
    </div>
    {moreOpen && <div id="act-more" className="act-more">
      {moreTags.length > 0 && <div className="act-chips" role="group" aria-label="More tags">
        {moreTags.map(tag => chip(`tag:${tag.id}`, <><Icon name={tagIcon(tag.name)} size={16} />{tag.name}</>))}
      </div>}
      <div className="act-more-fields">
        <label>Account<select value={accountFilter} onChange={event => setAccountFilter(event.target.value)}>
          <option value="">All accounts</option>{accounts.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
        </select></label>
        <label>Type<select value={typeFilter} onChange={event => setTypeFilter(event.target.value)}>
          <option value="">Everything</option><option value="expense">Spending</option><option value="income">Income</option><option value="transfer">Transfers</option>
        </select></label>
        <button type="button" className="act-clear" disabled={!filtered} onClick={clearFilters}>Clear filters</button>
      </div>
    </div>}
    {!demo && <AllMonthsSearch query={searchText} accounts={accountName} runSignal={allMonthsRun} />}
    <p className="sr-only" role="status" aria-live="polite">{filtered ? `${visible.length} ${visible.length === 1 ? "entry" : "entries"} shown` : ""}</p>

    <div className={`act-layout${panelOpen ? " act-layout-panel" : ""}`}>
      <div className="act-list">
        {days.map(day => {
          const total = dayTotal(day);
          return <section className="act-day" key={day.date} aria-labelledby={`day-${day.date}`}>
            <div className="act-day-head">
              <h2 id={`day-${day.date}`}>{day.label}</h2>
              {total && <span className={total.kind === "income" ? "app-in" : undefined}>{total.kind === "income" ? "+" : ""}{peso(total.cents)}<span className="sr-only">{total.kind === "income" ? " income" : " spent"}</span></span>}
            </div>
            <ul className="act-rows">{day.entries.map(t => <li key={t.id}>
              <button type="button" className="act-row" aria-current={selectedId === t.id && panelOpen ? "true" : undefined}
                onClick={event => open(t, event.currentTarget)}>
                <Icon className="app-em" name={iconFor(t)} />
                <span className="act-row-text">
                  <b>{entryName(t.description)}</b>
                  <small>
                    {[clock(t.time), accountName.get(t.account_id) ?? "Account"].filter(Boolean).join(" · ")}
                    {t.review_status === "pending" && <> <span className="act-pill">needs a look</span></>}
                  </small>
                </span>
                <span className={`act-amt act-amt-${t.type}`}>
                  {t.type === "income" ? "+" : ""}{peso(minor(t.amount))}
                  {t.type === "transfer" && <span className="sr-only"> moved between accounts</span>}
                </span>
              </button>
            </li>)}</ul>
          </section>;
        })}
        {!days.length && <div className="act-empty">
          <p>{filtered ? "Nothing matches these filters." : `Nothing logged in ${monthTitle(month, today)} yet. Type it in the bar above.`}</p>
          {filtered && <button type="button" className="app-pill-link" onClick={clearFilters}>Clear filters</button>}
        </div>}
      </div>
      {panelOpen && selected && <aside className="act-panel" aria-labelledby="act-panel-title"
        onKeyDown={event => { if (event.key === "Escape" && !event.defaultPrevented) { event.preventDefault(); close(); } }}>
        <div className="act-panel-head">
          <h2 id="act-panel-title" ref={panelTitle} tabIndex={-1}>{entryName(selected.description)}</h2>
          <button type="button" className="act-panel-close" aria-label="Close details" onClick={close}><Icon name="X" size={18} /></button>
        </div>
        <TransactionInspector
          key={`${selected.id}-${selected.revision}`}
          entry={selected} accounts={accounts} categories={categories} tags={tags} tagsAvailable={tagsAvailable} demo={demo}
          onCancel={close}
          onSaved={updated => saved(updated, selected.id)}
        />
      </aside>}
    </div>
    <TransactionDialog
      entry={!wide ? selected : null}
      onClose={close}
      onSaved={updated => { if (selected) saved(updated, selected.id); close(); }}
      categories={categories} accounts={accounts} tags={tags} tagsAvailable={tagsAvailable} demo={demo}
    />
  </div>;
}
