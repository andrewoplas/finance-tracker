"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ZodError } from "zod";
import { minor, type LedgerEntry } from "@/lib/finance/core";
import { commitOperation } from "@/lib/finance/client";
import { isRevisionConflict, reviewedAmend } from "@/lib/finance/amend";
import { activityDayLabel, entryName } from "@/lib/finance/activity";
import { cardKeyAllowed, timeLeftLabel, type QuickLookDuplicate, type QuickLookItem, type QuickLookSms, type QuickLookTransaction } from "@/lib/finance/quick-look";
import { Icon, type IconName } from "@/components/ui/icon";
import { INCOME_ICON, TRANSFER_ICON, UNTAGGED_ICON, tagIcon } from "@/lib/finance/tag-icon";
import { usePublishNeedsLookCount } from "@/components/layout/needs-look-store";
import { TransactionDialog } from "@/components/transactions/transaction-dialog";
import { peso } from "@/components/dashboard/today-view";

type Named = { id: string; name: string };
type Category = { id: string; name: string; type: string };
type Shared = {
  today: string;
  demo: boolean;
  tags: Named[];
  tagsAvailable: boolean;
  categories: Category[];
  accountName: Map<string, string>;
  tagName: Map<string, string>;
  categoryName: Map<string, string>;
};
type Outcome = "done" | "skipped";
const CONFLICT = "This changed somewhere else. Reload to see the latest.";
const clock = (time: string | null | undefined) => time
  ? new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: "UTC" }).format(new Date(`1970-01-01T${time.slice(0, 5)}:00Z`))
  : null;
const money = (amount: string) => peso(minor(amount));

async function post(path: string, body: unknown) {
  const response = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const result = await response.json().catch(() => ({}));
  return { ok: response.ok, status: response.status, error: typeof result.error === "string" ? result.error : "" };
}

/** True when the key press came from somewhere that types or acts on Enter itself. */
function ownsKeys(target: EventTarget | null, key: string) {
  const element = target as HTMLElement | null;
  if (!element || !element.closest) return false;
  if (element.closest("input, textarea, select, [contenteditable=true], [role=dialog]")) return true;
  return key === "Enter" && !!element.closest("button, a, summary");
}

/** Quick look: one thing to check at a time, oldest first. */
export function QuickLook({ items, total, older, accounts, tags, tagsAvailable, categories, demo = false, today }: {
  items: QuickLookItem[];
  total: number;
  /** Older pending entries that aren't queued (see quickLookSince). */
  older: number;
  accounts: Named[];
  tags: Named[];
  tagsAvailable: boolean;
  categories: Category[];
  demo?: boolean;
  today: string;
}) {
  const router = useRouter();
  const [position, setPosition] = useState(0);
  const [resolved, setResolved] = useState(0);
  const [skipped, setSkipped] = useState(0);
  const [editing, setEditing] = useState<LedgerEntry | null>(null);
  const [note, setNote] = useState("");
  const shared = useMemo<Shared>(() => ({
    today, demo, tags, tagsAvailable, categories,
    accountName: new Map(accounts.map(a => [a.id, a.name])),
    tagName: new Map(tags.map(t => [t.id, t.name])),
    categoryName: new Map(categories.map(c => [c.id, c.name])),
  }), [today, demo, tags, tagsAvailable, categories, accounts]);
  usePublishNeedsLookCount(Math.max(0, total - resolved));
  const item = items[position];
  const finished = position >= items.length;
  const endHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { if (finished) endHeading.current?.focus(); }, [finished]);
  const base = demo ? "/demo" : "/dashboard";

  function next(outcome: Outcome, message = "") {
    if (outcome === "done") setResolved(n => n + 1); else setSkipped(n => n + 1);
    setNote(message || (demo && outcome === "done" ? "Demo only, nothing was saved." : ""));
    setPosition(n => n + 1);
  }
  // Refresh the server data once the queue is finished so Today's count catches up.
  useEffect(() => { if (finished && resolved && !demo) router.refresh(); }, [finished, resolved, demo, router]);

  const remaining = items.length - position;
  const progress = finished ? "" : `${position + 1} of ${items.length}${timeLeftLabel(remaining) ? ` · ${timeLeftLabel(remaining)}` : ""}`;

  return <div className="ql">
    <h1 className="sr-only">Quick look</h1>
    {demo && <p className="ql-demo">Demo with made-up items. Nothing is saved.</p>}
    {!finished && <div className="ql-progress" aria-hidden="true">
      {items.length <= 12
        ? items.map((entry, index) => <span key={entry.id} className={index <= position ? "ql-seg ql-seg-on" : "ql-seg"} />)
        : <span className="ql-bar"><i style={{ width: `${((position + 1) / items.length) * 100}%` }} /></span>}
    </div>}
    <p className="ql-count" role="status" aria-live="polite">{progress}{note && <span className="sr-only">. {note}</span>}</p>
    {note && !finished && <p className="ql-note" aria-hidden="true">{note}</p>}
    {finished ? <section className="ql-card ql-end" aria-labelledby="ql-end-title">
      <h2 id="ql-end-title" tabIndex={-1} ref={endHeading}>{skipped ? "That’s it for now" : "All clear"}</h2>
      <p>{skipped
        ? `You skipped ${skipped} ${skipped === 1 ? "thing" : "things"}. ${skipped === 1 ? "It stays" : "They stay"} here for next time.`
        : total > items.length ? `More are waiting. Come back to check the next ${Math.min(total - items.length, 50)}.` : "Nothing else needs a look."}</p>
      {older > 0 && <p className="ql-older">{older.toLocaleString("en-PH")} older {older === 1 ? "entry was" : "entries were"} imported without a check. They already count in your totals, so there’s nothing you need to do.</p>}
      <div className="ql-actions">
        <Link className="ql-btn ql-btn-lime" href={`${base}?view=overview`}>Back to Today</Link>
        {(skipped > 0 || total > items.length) && <button type="button" className="ql-btn" onClick={() => window.location.reload()}>Start again</button>}
      </div>
    </section> : item.kind === "transaction" ? <TransactionCard key={item.id} item={item} shared={shared} onNext={next} onEdit={setEditing} />
      : item.kind === "sms" ? <SmsCard key={item.id} item={item} shared={shared} onNext={next} />
      : <DuplicateCard key={item.id} item={item} shared={shared} onNext={next} />}
    {!finished && <p className="ql-keys" aria-hidden="true">Keys: 1–3 pick · ↵ accept · S skip</p>}
    <TransactionDialog
      entry={editing} onClose={() => setEditing(null)}
      onSaved={() => { setEditing(null); next("done", demo ? "" : "Saved."); }}
      categories={categories} accounts={accounts} tags={tags} tagsAvailable={tagsAvailable} demo={demo}
    />
  </div>;
}

/** Shared card frame: icon, a meta line, the title (focused when the card appears), then the question. */
function CardFrame({ icon, meta, title, children, actions, error, conflict }: {
  icon: IconName; meta: string; title: string; children: React.ReactNode; actions: React.ReactNode; error: string; conflict: boolean;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); }, []);
  return <>
    <section className="ql-card" aria-labelledby="ql-title">
      <Icon className="app-em ql-em" name={icon} size={24} />
      <p className="ql-meta">{meta}</p>
      <h2 id="ql-title" className="ql-title" ref={heading} tabIndex={-1}>{title}</h2>
      {children}
      {error && <p className="ql-error" role="alert">{error}{conflict && <> <button type="button" className="ql-link" onClick={() => window.location.reload()}>Reload</button></>}</p>}
    </section>
    <div className="ql-actions">{actions}</div>
  </>;
}

/** Number keys pick a choice, Enter accepts, S skips. Ignored while typing or in a dialog.
 * Held keys never act, and a new card ignores Enter and 1–3 until a key has been released
 * and it has been on screen briefly (see cardKeyAllowed), so nothing is accepted unseen. */
function useCardKeys({ pick, accept, skip }: { pick: (index: number) => void; accept: () => void; skip: () => void }) {
  const handlers = useRef({ pick, accept, skip });
  useEffect(() => { handlers.current = { pick, accept, skip }; });
  useEffect(() => {
    const shownAt = performance.now();
    let keyUpSinceShown = false;
    const onKeyUp = () => { keyUpSinceShown = true; };
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || ownsKeys(event.target, event.key)) return;
      if (document.querySelector("[role=dialog]")) return;
      const shortcut = (event.key >= "1" && event.key <= "3") || event.key === "Enter" || event.key === "s" || event.key === "S";
      if (!shortcut) return;
      event.preventDefault();
      if (!cardKeyAllowed({ key: event.key, repeat: event.repeat, keyUpSinceShown, msSinceShown: performance.now() - shownAt })) return;
      if (event.key === "Enter") handlers.current.accept();
      else if (event.key === "s" || event.key === "S") handlers.current.skip();
      else handlers.current.pick(Number(event.key) - 1);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("keyup", onKeyUp);
    return () => { window.removeEventListener("keydown", onKey); window.removeEventListener("keyup", onKeyUp); };
  }, []);
}

/** Expense categories with the usual one first. */
function categoryOrder(categories: Category[], guess: string | null) {
  const expense = categories.filter(c => c.type === "expense");
  return guess ? [...expense.filter(c => c.id === guess), ...expense.filter(c => c.id !== guess)] : expense;
}

function CategoryChoice({ value, guess, categories, onChange, label, keyed }: {
  value: string; guess: string | null; categories: Category[]; onChange: (id: string) => void; label: string; keyed: boolean;
}) {
  const ordered = categoryOrder(categories, guess);
  return <div className="ql-question">
    <h3>{label}</h3>
    <div className="ql-chips" role="group" aria-label={label}>
      {ordered.slice(0, 8).map((category, index) => <button type="button" key={category.id} className="ql-chip" aria-pressed={value === category.id} onClick={() => onChange(category.id)}>
        <Icon name={tagIcon(category.name)} size={16} />{category.name}{category.id === guess && <span className="ql-chip-note"> · usual</span>}{keyed && index < 3 && <span className="sr-only"> (key {index + 1})</span>}
      </button>)}
    </div>
    {ordered.length > 8 && <label className="ql-select">Other categories<select value={ordered.slice(0, 8).some(c => c.id === value) ? "" : value} onChange={event => event.target.value && onChange(event.target.value)}>
      <option value="">Choose…</option>{ordered.slice(8).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
    </select></label>}
  </div>;
}

/** "What was this for?": suggested tags (keys 1–3), any other tag, or explicitly no tag. `null` means no tag. */
function TagQuestion({ name, suggestions, matchedBefore, value, onChange, shared }: {
  name: string; suggestions: string[]; matchedBefore: boolean; value: string | null; onChange: (id: string | null) => void; shared: Shared;
}) {
  const [picking, setPicking] = useState(false);
  const choices = value && !suggestions.includes(value) ? [...suggestions, value] : suggestions;
  return <div className="ql-question">
    <h3>What was this for?</h3>
    <div className="ql-chips" role="group" aria-label="Tag">
      {choices.map((id, index) => <button type="button" key={id} className="ql-chip" aria-pressed={value === id} onClick={() => onChange(id)}>
        <Icon name={tagIcon(shared.tagName.get(id))} size={16} />{shared.tagName.get(id)}{index === 0 && suggestions[0] === id && <span className="ql-chip-note"> · my guess</span>}{index < 3 && <span className="sr-only"> (key {index + 1})</span>}
      </button>)}
      <button type="button" className="ql-chip ql-chip-line" aria-expanded={picking} onClick={() => setPicking(open => !open)}>Something else…</button>
      <button type="button" className="ql-chip ql-chip-line" aria-pressed={value === null} onClick={() => onChange(null)}>No tag</button>
    </div>
    {picking && <div className="ql-chips ql-picker" role="group" aria-label="All tags">
      {shared.tags.length ? shared.tags.map(other => <button type="button" key={other.id} className="ql-chip ql-chip-line" aria-pressed={value === other.id} onClick={() => { onChange(other.id); setPicking(false); }}>
        <Icon name={tagIcon(other.name)} size={16} />{other.name}
      </button>) : <p className="ql-hint">No tags yet. Add them in Settings.</p>}
    </div>}
    {matchedBefore && value && value === suggestions[0] && <p className="ql-hint">You’ve tagged “{name}” as {shared.tagName.get(value)} before.</p>}
  </div>;
}

function TransactionCard({ item, shared, onNext, onEdit }: { item: QuickLookTransaction; shared: Shared; onNext: (outcome: Outcome, message?: string) => void; onEdit: (entry: LedgerEntry) => void }) {
  const entry = item.entry;
  const name = entryName(entry.description);
  const unnamed = !entry.description.trim();
  const existingTags = (entry.tag_ids ?? []).filter(id => shared.tagName.has(id));
  // Only untagged spending asks for a tag; income and transfers just get "Looks right".
  const asksTag = shared.tagsAvailable && !existingTags.length && entry.type === "expense";
  const needsCategory = entry.type === "expense" && !entry.category_id;
  const [tag, setTag] = useState<string | null>(asksTag ? item.suggestions[0] ?? null : null);
  const [category, setCategory] = useState(item.categoryGuess ?? "");
  const [confirmingRemove, setConfirmingRemove] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(""), [conflict, setConflict] = useState(false);
  const ready = !unnamed && (!needsCategory || !!category);

  async function run(operation: () => ReturnType<typeof commitOperation>, message: string) {
    if (busy) return;
    setBusy(true); setError(""); setConflict(false);
    try {
      if (shared.demo) { onNext("done"); return; }
      const { error: failure } = await operation();
      if (failure) throw failure;
      onNext("done", message);
    } catch (e) {
      const text = e instanceof ZodError ? e.issues[0]?.message ?? "Something’s missing." : e instanceof Error ? e.message : "";
      if (isRevisionConflict(text)) { setConflict(true); setError(CONFLICT); }
      else setError(e instanceof ZodError ? `${text}.`.replace(/\.\.$/, ".") : "Couldn’t save that. Check your connection and try again.");
    } finally { setBusy(false); }
  }
  function accept() {
    if (unnamed) { setError("This entry has no name yet. Use Edit to add one."); return; }
    if (!ready) { setError("Pick a category first."); return; }
    const changes = { ...(asksTag && tag ? { tag_ids: [...(entry.tag_ids ?? []), tag] } : {}), ...(needsCategory ? { category_id: category } : {}) };
    void run(async () => commitOperation(reviewedAmend(entry, changes)), "Saved.");
  }
  function remove() {
    void run(async () => commitOperation({ action: "reverse", id: entry.id, expected_revision: entry.revision }), `Removed ${name}.`);
  }
  useCardKeys({
    pick: index => {
      if (asksTag) { if (item.suggestions[index]) setTag(item.suggestions[index]); }
      else if (needsCategory) { const choice = categoryOrder(shared.categories, item.categoryGuess)[index]; if (choice) setCategory(choice.id); }
    },
    accept: () => { if (confirmingRemove) remove(); else accept(); },
    skip: () => onNext("skipped"),
  });

  const account = shared.accountName.get(entry.account_id) ?? "Account";
  const when = [activityDayLabel(entry.date, shared.today), clock(entry.time)].filter(Boolean).join(", ");
  const firstTag = existingTags[0] ? shared.tagName.get(existingTags[0]) : null;
  const primary = asksTag && tag ? `Yes, ${shared.tagName.get(tag)}` : "Looks right";
  return <CardFrame
    icon={entry.type === "transfer" ? TRANSFER_ICON : firstTag ? tagIcon(firstTag) : entry.type === "income" ? INCOME_ICON : UNTAGGED_ICON}
    meta={`${when} · ${entry.type === "income" ? "to" : "paid with"} ${account}`}
    title={`${name} · ${entry.type === "income" ? "+" : ""}${money(entry.amount)}`}
    error={error} conflict={conflict}
    actions={confirmingRemove ? <>
      <p className="ql-confirm">Remove {name} · {money(entry.amount)} from your records? History keeps a copy.</p>
      <button type="button" className="ql-btn" onClick={() => setConfirmingRemove(false)} disabled={busy}>Keep it</button>
      <button type="button" className="ql-btn ql-btn-danger" onClick={remove} disabled={busy}>{busy ? "Removing…" : "Yes, remove it ↵"}</button>
    </> : <>
      <button type="button" className="ql-btn" onClick={() => onNext("skipped")} disabled={busy}>Skip for now</button>
      <button type="button" className="ql-btn" onClick={() => setConfirmingRemove(true)} disabled={busy}>This isn’t mine</button>
      <button type="button" className="ql-btn" onClick={() => onEdit(entry)} disabled={busy}>Edit</button>
      <button type="button" className="ql-btn ql-btn-lime" onClick={accept} disabled={busy} aria-disabled={!ready}>{busy ? "Saving…" : <>{primary} <span aria-hidden="true">↵</span></>}</button>
    </>}>
    {asksTag ? <TagQuestion name={name} suggestions={item.suggestions} matchedBefore={item.matchedBefore} value={tag} onChange={setTag} shared={shared} />
      : <div className="ql-question">
      <h3>Does this look right?</h3>
      <p className="ql-facts">
        {existingTags.map(id => <span key={id} className="ql-chip ql-chip-static"><Icon name={tagIcon(shared.tagName.get(id))} size={16} />{shared.tagName.get(id)}</span>)}
        {entry.category_id && <span className="ql-chip ql-chip-static">{shared.categoryName.get(entry.category_id) ?? "Category"}</span>}
        {entry.attribution !== "personal" && <span className="ql-chip ql-chip-static">{entry.attribution === "shared" ? "Split" : "Paid back later"} · your share {money(entry.personal_amount)}</span>}
      </p>
    </div>}
    {unnamed && <p className="ql-hint">This entry has no name yet. Use Edit to add one.</p>}
    {needsCategory && <CategoryChoice value={category} guess={item.categoryGuess} categories={shared.categories} onChange={setCategory} label="Which category?" keyed={!asksTag} />}
  </CardFrame>;
}

function SmsCard({ item, shared, onNext }: { item: QuickLookSms; shared: Shared; onNext: (outcome: Outcome, message?: string) => void }) {
  const asksTag = shared.tagsAvailable;
  const [tag, setTag] = useState<string | null>(item.suggestions[0] ?? null);
  const [category, setCategory] = useState(item.categoryGuess ?? "");
  const [changing, setChanging] = useState(!item.categoryGuess);
  const [date, setDate] = useState(item.date ?? "");
  const [confirmingDuplicate, setConfirmingDuplicate] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(""), [conflict, setConflict] = useState(false);
  const ready = !!category && /^\d{4}-\d{2}-\d{2}$/.test(date);

  async function send(action: "record" | "dismiss", confirmDistinct = false) {
    if (busy) return;
    if (action === "record" && !ready) { setError(!date ? "Add the date of the purchase first." : "Pick a category first."); return; }
    if (action === "record" && item.possibleDuplicate && !confirmDistinct) { setConfirmingDuplicate(true); return; }
    setBusy(true); setError(""); setConflict(false);
    try {
      if (shared.demo) { onNext("done"); return; }
      const result = await post("/api/sms/review", {
        id: item.id, revision: item.revision, action,
        ...(action === "record" ? { values: {
          date, report_month: date.slice(0, 7), category_id: category, tag_ids: asksTag && tag ? [tag] : [], attribution: "personal",
          personal_amount: item.amount, confirm_distinct: confirmDistinct,
        } } : {}),
      });
      if (result.ok) { onNext("done", action === "record" ? `Added ${item.merchant}.` : "Done."); return; }
      if (/possible duplicate/i.test(result.error)) { setConfirmingDuplicate(true); return; }
      if (result.status === 409 || isRevisionConflict(result.error)) { setConflict(true); setError(CONFLICT); return; }
      setError(action === "record" ? "Couldn’t add it. Check the date and category, then try again." : "Couldn’t do that just now. Try again in a moment.");
    } catch {
      setError("Couldn’t reach Finance. Check your connection and try again.");
    } finally { setBusy(false); }
  }
  useCardKeys({
    pick: index => {
      if (asksTag) { if (item.suggestions[index]) setTag(item.suggestions[index]); }
      else if (changing) { const choice = categoryOrder(shared.categories, item.categoryGuess)[index]; if (choice) setCategory(choice.id); }
    },
    accept: () => void send("record", confirmingDuplicate),
    skip: () => onNext("skipped"),
  });
  const account = shared.accountName.get(item.account_id) ?? "Card";
  return <CardFrame
    icon="CreditCard"
    meta={`From a card text · ${account} ending ${item.last4}${item.date ? ` · ${activityDayLabel(item.date, shared.today)}` : ""}`}
    title={`${item.merchant} · ${money(item.amount)}`}
    error={error} conflict={conflict}
    actions={confirmingDuplicate ? <>
      <p className="ql-confirm">This looks like one already in your records. Add it anyway?</p>
      <button type="button" className="ql-btn" onClick={() => setConfirmingDuplicate(false)} disabled={busy}>Go back</button>
      <button type="button" className="ql-btn ql-btn-lime" onClick={() => void send("record", true)} disabled={busy}>{busy ? "Adding…" : "Yes, it’s separate ↵"}</button>
    </> : <>
      <button type="button" className="ql-btn" onClick={() => onNext("skipped")} disabled={busy}>Skip for now</button>
      <button type="button" className="ql-btn" onClick={() => void send("dismiss")} disabled={busy}>Not a purchase</button>
      <button type="button" className="ql-btn ql-btn-lime" onClick={() => void send("record")} disabled={busy} aria-disabled={!ready}>{busy ? "Adding…" : <>Add it <span aria-hidden="true">↵</span></>}</button>
    </>}>
    {!item.date && <label className="ql-select">The text didn’t say the full date. When was it?
      <input type="date" value={date} max={shared.today} onChange={event => setDate(event.target.value)} required />
    </label>}
    {item.possibleDuplicate && <p className="ql-hint">It might already be in your records. You’ll be asked before it’s added.</p>}
    {asksTag && <TagQuestion name={item.merchant} suggestions={item.suggestions} matchedBefore={item.matchedBefore} value={tag} onChange={setTag} shared={shared} />}
    {changing
      ? <CategoryChoice value={category} guess={item.categoryGuess} categories={shared.categories} onChange={setCategory} label="Which category?" keyed={!asksTag} />
      : <p className="ql-hint">Category: <b>{shared.categoryName.get(category)}</b>, what you usually use on this card. <button type="button" className="ql-link" onClick={() => setChanging(true)}>Change</button></p>}
  </CardFrame>;
}

function DuplicateCard({ item, shared, onNext }: { item: QuickLookDuplicate; shared: Shared; onNext: (outcome: Outcome, message?: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(""), [conflict, setConflict] = useState(false);
  async function send(action: "record" | "dismiss") {
    if (busy) return;
    setBusy(true); setError(""); setConflict(false);
    try {
      if (shared.demo) { onNext("done"); return; }
      const result = await post("/api/quick-log/review", { id: item.id, revision: item.revision, action, confirm_distinct: action === "record" });
      if (result.ok) { onNext("done", action === "record" ? `Added ${item.entry.description}.` : "Dropped the repeat."); return; }
      if (result.status === 409) { setConflict(true); setError(CONFLICT); return; }
      setError("Couldn’t do that just now. Try again in a moment.");
    } catch {
      setError("Couldn’t reach Finance. Check your connection and try again.");
    } finally { setBusy(false); }
  }
  useCardKeys({ pick: () => {}, accept: () => void send("dismiss"), skip: () => onNext("skipped") });
  const e = item.entry;
  const account = shared.accountName.get(e.account_id) ?? "Account";
  return <CardFrame
    icon="Copy"
    meta={`${activityDayLabel(e.date, shared.today)}${e.time ? `, ${clock(e.time)}` : ""} · ${account}`}
    title={`${e.description} · ${money(e.amount)}`}
    error={error} conflict={conflict}
    actions={<>
      <button type="button" className="ql-btn" onClick={() => onNext("skipped")} disabled={busy}>Skip for now</button>
      <button type="button" className="ql-btn" onClick={() => void send("record")} disabled={busy}>It’s a separate expense</button>
      <button type="button" className="ql-btn ql-btn-lime" onClick={() => void send("dismiss")} disabled={busy}>{busy ? "Working…" : <>Yes, drop it <span aria-hidden="true">↵</span></>}</button>
    </>}>
    <div className="ql-question">
      <h3>Did you log this twice?</h3>
      {item.match ? <p className="ql-match">Already logged: <b>{item.match.description} · {money(item.match.amount)}</b>{item.match.time ? `, ${clock(item.match.time)}` : ""}</p>
        : <p className="ql-hint">Something with the same name, amount and day is already logged or waiting.</p>}
      <p className="ql-hint">Dropping it doesn’t touch what’s already logged.</p>
    </div>
  </CardFrame>;
}
