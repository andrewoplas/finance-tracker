"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { MoreHorizontal } from "lucide-react";
import { toast } from "sonner";
import { commitOperation } from "@/lib/finance/client";
import { saveRecord } from "@/lib/finance/records-client";
import type { NetWorth } from "@/lib/finance/net-worth";
import {
  CHECK_REASON, STARTING_REASON, accountKind, centsWords, movementAfter, toCents, balanceOperation, balanceWords, isCard, observedBalance, plainSaveError, saveSummary,
  type CardMonth,
} from "@/lib/finance/balance-setup";
import { peso } from "@/components/dashboard/today-view";
import { PeriodPicker } from "@/components/dashboard/period-picker";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { AddAccountButton } from "./add-account-button";
import { createClient } from "@/lib/supabase/client";
import { loadAllPages } from "@/lib/finance/paged";
import { EditAccountDialog } from "./edit-account-dialog";
import type { AccountType } from "@/types/database";

export type AccountRow = { id: string; name: string; type: AccountType; balance: string | null; is_archived: boolean; revision: number };

const monthLong = (month: string) => new Intl.DateTimeFormat("en-US", { month: "long", timeZone: "UTC" }).format(new Date(`${month}-01T00:00:00Z`));
const DEMO_NOTE = "Demo only. Nothing is saved.";
const shortDay = (date: string) => new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" }).format(new Date(`${date}T00:00:00Z`));

/** Accounts: net worth, the set-your-balances step, every account in a list, and this month on your cards. */
export function AccountsView({ accounts, worth, cards, month, today, setup = false, demo = false }: {
  accounts: AccountRow[];
  worth: NetWorth;
  /** Per-card month summary; null when it couldn't load. */
  cards: CardMonth[] | null;
  month: string;
  today: string;
  /** Opened from "Set your balances" (?setup=1): the step starts with its first amount focused. */
  setup?: boolean;
  demo?: boolean;
}) {
  const router = useRouter();
  const active = accounts.filter(a => !a.is_archived);
  const archived = accounts.filter(a => a.is_archived);
  const unknown = active.filter(a => a.balance === null);
  const [later, setLater] = useState(false);
  const [form, setForm] = useState<{ id: string; mode: "set" | "check" } | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [editing, setEditing] = useState<AccountRow | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [result, setResult] = useState("");
  const resultRef = useRef<HTMLParagraphElement>(null);
  const focusAfterMenu = useRef<string | null>(null);
  const focusMenu = (id: string) => requestAnimationFrame(() => document.getElementById(`account-menu-${id}`)?.focus());
  const base = demo ? "/demo" : "/dashboard";

  // "Not now" folds the step into a one-line reminder until the next visit.
  function notNow() {
    setLater(true);
    if (setup) router.replace(`${base}/accounts${month !== today.slice(0, 7) ? `?month=${month}` : ""}`, { scroll: false });
    requestAnimationFrame(() => document.getElementById("accounts-title")?.focus());
  }
  const showSetup = unknown.length > 0 && !later;

  function announce(message: string) {
    setResult(message);
    requestAnimationFrame(() => resultRef.current?.focus());
  }

  async function act(account: AccountRow, action: "archive" | "delete") {
    if (demo) { toast.message(DEMO_NOTE); setDeleting(null); return; }
    setBusy(account.id);
    const error = action === "archive"
      ? await saveRecord({ op: "account.archive", id: account.id, archived: !account.is_archived })
      : await saveRecord({ op: "account.delete", id: account.id });
    setBusy(null);
    setDeleting(null);
    if (error) { toast.error(error); focusMenu(account.id); return; }
    toast.success(action === "delete" ? `${account.name} deleted` : account.is_archived ? `${account.name} is back` : `${account.name} archived`);
    router.refresh();
    requestAnimationFrame(() => document.getElementById("accounts-title")?.focus());
  }

  const row = (account: AccountRow) => {
    const kind = accountKind(account.type);
    const words = balanceWords(account.balance, account.type, peso);
    const open = form?.id === account.id;
    return <li key={account.id}>
      <div className={`acc-row${account.is_archived ? " bill-paused" : ""}`}>
        <span className="app-em" aria-hidden="true">{kind.emoji}</span>
        <span className="app-item-text"><b>{account.name}</b><small>{kind.label}</small></span>
        {words !== null ? <span className={`app-amt${account.balance?.startsWith("-") ? "" : isCard(account.type) ? " app-in" : ""}`}>{words}</span>
          : account.is_archived ? <span className="acc-unknown">not set</span>
          : <button type="button" className="txe-btn acc-set" aria-expanded={open && form?.mode === "set"}
            onClick={() => { setForm(open ? null : { id: account.id, mode: "set" }); setDeleting(null); }}>Set balance<span className="sr-only"> for {account.name}</span></button>}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button type="button" id={`account-menu-${account.id}`} className="bud-menu" disabled={busy === account.id} aria-label={`Manage ${account.name}`}><MoreHorizontal size={18} aria-hidden="true" /></button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="app-menu" onCloseAutoFocus={event => {
            const target = focusAfterMenu.current;
            if (!target) return;
            event.preventDefault();
            focusAfterMenu.current = null;
            requestAnimationFrame(() => document.getElementById(target)?.focus());
          }}>
            {!account.is_archived && <DropdownMenuItem onSelect={() => {
              focusAfterMenu.current = `balance-amount-${account.id}`;
              setDeleting(null);
              setForm({ id: account.id, mode: account.balance === null ? "set" : "check" });
            }}>{account.balance === null ? "Set balance" : "Check balance"}</DropdownMenuItem>}
            {!account.is_archived && <DropdownMenuItem onSelect={() => setEditing(account)}>Edit</DropdownMenuItem>}
            <DropdownMenuItem onSelect={() => act(account, "archive")}>{account.is_archived ? "Bring back" : "Archive"}</DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onSelect={() => { focusAfterMenu.current = `account-delete-${account.id}`; setForm(null); setDeleting(account.id); }}>Delete</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {open && <BalanceForm account={account} mode={form.mode} today={today} demo={demo}
        onClose={saved => { setForm(null); if (saved) { router.refresh(); } focusMenu(account.id); }} />}
      {deleting === account.id && <div className="bud-confirm" role="group" aria-label={`Delete ${account.name}`}>
        <p>Delete {account.name}? Only an account with no entries can be deleted. Archive it if it has some.</p>
        <button type="button" id={`account-delete-${account.id}`} className="txe-btn txe-btn-danger" disabled={busy === account.id} onClick={() => act(account, "delete")}>Delete</button>
        <button type="button" className="txe-btn" onClick={() => { setDeleting(null); focusMenu(account.id); }}>Keep it</button>
      </div>}
    </li>;
  };

  const worthLine = worth.status === "ready" ? <>Net worth: <b>{peso(worth.total)}</b></>
    : worth.status === "empty" ? "Add an account to see your net worth."
    : `Set ${worth.unknownCount} ${worth.unknownCount === 1 ? "balance" : "balances"} to see your net worth.`;

  return <div className="act accounts">
    <header className="act-head">
      <div className="act-title">
        <h1 id="accounts-title" tabIndex={-1}>Accounts</h1>
        <p className="act-sub">{worthLine}{worth.status === "ready" && worth.debts > 0 && <span className="acc-worth-detail"> · {peso(worth.assets)} in accounts, {peso(worth.debts)} owed</span>}</p>
      </div>
      <div className="act-controls"><AddAccountButton demo={demo} /></div>
    </header>

    <p ref={resultRef} tabIndex={-1} className={result ? "acc-result" : "sr-only"} role="status" aria-live="polite">{result}</p>

    {showSetup && <SetBalances accounts={unknown} today={today} demo={demo} focusFirst={setup}
      onNotNow={notNow} onDone={(message, refresh) => { announce(message); if (refresh) router.refresh(); }} />}
    {!showSetup && unknown.length > 0 && <p className="acc-later">
      {unknown.length} {unknown.length === 1 ? "balance isn’t" : "balances aren’t"} set yet.{" "}
      <button type="button" className="act-link-button" onClick={() => { setLater(false); requestAnimationFrame(() => document.getElementById("setup-title")?.focus()); }}>Set them now</button>
    </p>}

    <section aria-labelledby="accounts-list-title" className="acc-section">
      <h2 id="accounts-list-title" className="sr-only">Your accounts</h2>
      {active.length ? <ul className="act-rows acc-rows">{active.map(row)}</ul>
        : <div className="act-empty"><p>No accounts yet. Add your bank, cash, cards and e-wallets to see what you have.</p></div>}
      {archived.length > 0 && <details className="bills-paused">
        <summary>Archived <span className="act-chip-count">{archived.length}</span></summary>
        <ul className="act-rows acc-rows">{archived.map(row)}</ul>
      </details>}
    </section>

    {(cards === null || cards.length > 0) && <section className="app-card acc-cards" id="cards" aria-labelledby="acc-cards-title">
      <div className="app-card-head acc-cards-head">
        <h2 id="acc-cards-title">{month === today.slice(0, 7) ? "This month on your cards" : `${monthLong(month)} on your cards`}</h2>
        <PeriodPicker month={month} />
      </div>
      {cards === null ? <p className="app-empty" role="status">Your card totals couldn’t load, so none are shown. Refresh to try again.</p>
        : <ul className="app-list">{cards.map(card => <li key={card.id} className="app-item">
          <span className="app-em" aria-hidden="true">💳</span>
          <span className="app-item-text acc-wrap"><b>{card.name}</b><small>{[card.installments ? `${peso(card.installments)} in installments` : "no installments", card.payments ? `${peso(card.payments)} paid` : "nothing paid yet"].join(" · ")}</small></span>
          <span className="app-amt">{peso(card.purchases + card.installments)}<span className="acc-charged"> charged</span></span>
        </li>)}</ul>}
      <p className="app-card-foot">Charged counts purchases and installments billed in {monthLong(month)}. Payments move money, so they aren’t spending.</p>
    </section>}

    {editing && <EditAccountDialog account={editing} demo={demo} open onOpenChange={value => { if (!value) { const id = editing.id; setEditing(null); focusMenu(id); } }} />}
  </div>;
}

/** Inline form under an account: set a balance that isn't known yet, or check one against a statement. */
function BalanceForm({ account, mode, today, demo, onClose }: {
  account: AccountRow; mode: "set" | "check"; today: string; demo: boolean; onClose: (saved: boolean) => void;
}) {
  const card = isCard(account.type);
  const [amount, setAmount] = useState(""), [date, setDate] = useState(today), [reason, setReason] = useState("");
  const [error, setError] = useState(""), [busy, setBusy] = useState(false);
  const observed = amount.trim() ? observedBalance(amount, account.type) : null;
  // What changes, shown before saving. The database keeps entries dated after the as-of
  // date on top of the typed balance, so load their net movement (none in the demo).
  const [moved, setMoved] = useState<{ date: string; cents: number | null } | null>(null);
  useEffect(() => {
    if (demo || !date) return;
    let live = true;
    loadAllPages((from, to) => createClient().from("transactions")
      .select("type,amount,account_id,to_account_id")
      .or(`account_id.eq.${account.id},to_account_id.eq.${account.id}`)
      .gt("date", date).order("date").order("id").range(from, to), 20000)
      .then(result => { if (live) setMoved({ date, cents: result.status === "ok" ? movementAfter(result.rows, account.id) : null }); });
    return () => { live = false; };
  }, [demo, date, account.id]);
  const later = demo ? 0 : moved?.date === date ? moved.cents : undefined;
  const observedCents = observed === null ? null : toCents(observed);
  const after = observedCents === null || later === undefined || later === null ? null : observedCents + later;
  const nowCents = toCents(account.balance);
  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (after === null && observed !== null) { setError(later === null ? "Couldn’t work out the new balance. Refresh and try again." : "Still working out the new balance…"); return; }
    if (observed === null) { setError(amount.trim() ? "Type an amount like 18,450 or 18450.50." : "Type an amount first."); return; }
    if (!date || date > today) { setError("Pick today or an earlier date."); return; }
    if (demo) { toast.message(DEMO_NOTE); onClose(false); return; }
    setBusy(true); setError("");
    const { error: failure } = await commitOperation(balanceOperation(account, observed, date, mode === "set" ? STARTING_REASON : reason, mode === "set" ? STARTING_REASON : CHECK_REASON));
    setBusy(false);
    if (failure) { setError(`Couldn’t save: ${plainSaveError(failure.message)}.`); return; }
    toast.success(`${account.name} updated`);
    onClose(true);
  }
  const label = card ? "What you owe" : "What’s in it";
  return <form className="bud-form acc-form" onSubmit={save} aria-label={`${mode === "set" ? "Set" : "Check"} the balance of ${account.name}`}>
    <p className="acc-form-hint">{mode === "set" ? `Type what’s in ${account.name} right now${card ? " (what you owe on it)" : ""}.`
      : `Type the balance from your statement or app${card ? " (what you owe)" : ""}. Only the balance changes; no spending or income is added.`}</p>
    <label className="bud-field">{label}{mode === "check" ? " on that date" : " right now"}
      <span className="bud-amount"><span aria-hidden="true">₱</span>
        <input id={`balance-amount-${account.id}`} inputMode="decimal" autoComplete="off" value={amount} autoFocus
          onChange={event => { setAmount(event.target.value); setError(""); }} aria-invalid={error ? true : undefined}
          aria-describedby={error ? `balance-error-${account.id}` : undefined} placeholder={card ? "you owe…" : "0.00"} />
      </span>
    </label>
    {mode === "check" && <>
      <label className="bud-field">As of
        <input type="date" className="acc-date" value={date} max={today} onChange={event => { setDate(event.target.value); setError(""); }} />
      </label>
      <label className="bud-field acc-reason">Note (optional)
        <input className="acc-text" value={reason} maxLength={500} onChange={event => setReason(event.target.value)} placeholder={CHECK_REASON} />
      </label>
    </>}
    <p className="acc-preview" aria-live="polite">
      {observed === null ? "" : after === null ? (later === null ? "Couldn’t work out the new balance. Refresh and try again." : "Working out the new balance…")
        : <>Now: <b>{nowCents === null ? "not set" : centsWords(nowCents, account.type, peso)}</b> → After: <b>{centsWords(after, account.type, peso)}</b></>}
      {observed !== null && date < today && <span className="acc-preview-note"> Entries logged after {shortDay(date)} are added on top{later ? ` (${later > 0 ? "+" : "−"}${peso(Math.abs(later))})` : ""}.</span>}
    </p>
    <div className="bud-form-actions">
      <button type="submit" className="txe-btn txe-btn-ink" disabled={busy || after === null}>{busy ? "Saving…" : "Save"}</button>
      <button type="button" className="txe-btn" disabled={busy} onClick={() => onClose(false)}>Cancel</button>
    </div>
    {error && <p className="bud-error acc-form-error" id={`balance-error-${account.id}`} role="alert">{error}</p>}
  </form>;
}

/** "What's in each account right now?": one amount per account whose balance isn't set. */
function SetBalances({ accounts, today, demo, focusFirst, onNotNow, onDone }: {
  accounts: AccountRow[]; today: string; demo: boolean; focusFirst: boolean;
  onNotNow: () => void; onDone: (message: string, refresh: boolean) => void;
}) {
  const [values, setValues] = useState<Record<string, string>>({});
  const [skipped, setSkipped] = useState<Set<string>>(new Set());
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const toggleSkip = (id: string) => setSkipped(current => {
    const next = new Set(current);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  async function save() {
    const filled = accounts.filter(a => !skipped.has(a.id) && (values[a.id] ?? "").trim());
    const invalid: Record<string, string> = {};
    for (const account of filled) if (observedBalance(values[account.id], account.type) === null) invalid[account.id] = "Type an amount like 18,450 or 18450.50.";
    setErrors(invalid);
    if (Object.keys(invalid).length) {
      requestAnimationFrame(() => document.getElementById(`setup-${Object.keys(invalid)[0]}`)?.focus());
      return;
    }
    if (!filled.length) { onDone("Nothing to save yet. Type an amount, or choose Not now.", false); return; }
    if (demo) { onDone(`${DEMO_NOTE} In your own account, ${filled.length} ${filled.length === 1 ? "balance" : "balances"} would be set.`, false); return; }
    setBusy(true);
    let saved = 0;
    const failures: { name: string; reason: string }[] = [];
    // One audited operation per account, one at a time, each dated today (Manila).
    for (const account of filled) {
      const { error } = await commitOperation(balanceOperation(account, observedBalance(values[account.id], account.type)!, today, STARTING_REASON));
      if (error) failures.push({ name: account.name, reason: plainSaveError(error.message) });
      else saved++;
    }
    setBusy(false);
    // Refresh either way: saved rows drop out, and failed ones pick up the latest revision for a retry.
    onDone(saveSummary(saved, failures), true);
  }

  return <section className="app-card acc-setup" aria-labelledby="setup-title">
    <p className="today-hi">One-time setup</p>
    <h2 id="setup-title" className="acc-setup-title" tabIndex={-1}>What’s in each account <mark>right now</mark>?</h2>
    <p className="today-sub">Check your banking app and type what you see. From here on, your entries keep them up to date, and you get a real net worth. Setting a balance doesn’t add any spending or income.</p>
    <ul className="acc-setup-rows">{accounts.map((account, index) => {
      const card = isCard(account.type), kind = accountKind(account.type);
      const value = values[account.id] ?? "", isSkipped = skipped.has(account.id);
      const ok = !isSkipped && value.trim() !== "" && observedBalance(value, account.type) !== null;
      return <li key={account.id} className={isSkipped ? "acc-skipped" : undefined}>
        <span className="app-em" aria-hidden="true">{kind.emoji}</span>
        <span className="app-item-text acc-wrap"><b>{account.name}</b><small>{kind.label}{card ? " · type what you owe" : ""}</small></span>
        <span className="acc-setup-input">
          <label className="sr-only" htmlFor={`setup-${account.id}`}>{card ? `What you owe on ${account.name}` : `What’s in ${account.name}`}</label>
          <span className="bud-amount"><span aria-hidden="true">₱</span>
            <input id={`setup-${account.id}`} inputMode="decimal" autoComplete="off" value={value} autoFocus={focusFirst && index === 0} disabled={isSkipped || busy}
              placeholder={card ? "you owe…" : "0.00"} aria-invalid={errors[account.id] ? true : undefined}
              aria-describedby={errors[account.id] ? `setup-error-${account.id}` : undefined}
              onChange={event => { setValues(v => ({ ...v, [account.id]: event.target.value })); setErrors(current => { const next = { ...current }; delete next[account.id]; return next; }); }} />
          </span>
          {errors[account.id] && <small className="bud-error" id={`setup-error-${account.id}`}>{errors[account.id]}</small>}
        </span>
        {ok ? <span className="acc-ok" aria-label="Ready to save">Set ✓</span>
          : <button type="button" className="act-link-button acc-skip" aria-pressed={isSkipped} disabled={busy} onClick={() => toggleSkip(account.id)}>
            {isSkipped ? "Skipped" : "Skip"}<span className="sr-only"> {account.name}</span></button>}
      </li>;
    })}</ul>
    <div className="acc-setup-foot">
      <p>You can do this later from Accounts.</p>
      <div className="bud-form-actions">
        <button type="button" className="txe-btn" disabled={busy} onClick={onNotNow}>Not now</button>
        <button type="button" className="txe-btn acc-save" disabled={busy} onClick={save}>{busy ? "Saving…" : "Save balances"}</button>
      </div>
    </div>
  </section>;
}
