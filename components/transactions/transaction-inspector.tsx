"use client";
import { useId, useState } from "react";
import { ZodError } from "zod";
import { expenseWriteSchema, manilaToday, type LedgerEntry } from "@/lib/finance/core";
import { commitOperation } from "@/lib/finance/client";
import type { Operation } from "@/lib/finance/contracts";
import { reviewedAmend, writableEntry, isRevisionConflict } from "@/lib/finance/amend";
import { Icon } from "@/components/ui/icon";
import { tagIcon } from "@/lib/finance/tag-icon";
import { BudgetPicker } from "./budget-picker";
type Audit = {
  id: string | number;
  before_row: Record<string, unknown> | null;
  after_row: Record<string, unknown> | null;
  created_at: string;
};
type Named = { id: string; name: string };
const errorText = (e: unknown, fallback: string) => {
  if (e instanceof ZodError) return e.issues.map(issue => issue.message).join(". ");
  const message = e instanceof Error ? e.message : fallback;
  return isRevisionConflict(message) ? "This changed somewhere else. Reload to see the latest." : message;
};

/**
 * Adds (create mode) or edits one ledger entry. Edit mode is the same form in the
 * Activity side panel and in the dialog: name, amount, tags, account and when up
 * front; category, report month, split, history and delete under "More". Every
 * save is an audited amend with a revision check, and marks the entry reviewed.
 */
export function TransactionInspector({
  entry,
  categories,
  demo,
  onSaved,
  onCancel,
  creating = false,
  accounts = [],
  tags = [],
  tagsAvailable = false,
}: {
  tags?: Named[];
  tagsAvailable?: boolean;
  creating?: boolean;
  accounts?: Named[];
  entry: LedgerEntry;
  categories: { id: string; name: string; type?: string }[];
  demo: boolean;
  /** `created` is the raw create result, so callers can offer Undo. */
  onSaved: (entry: LedgerEntry | null, created?: unknown) => void;
  onCancel?: () => void;
}) {
  const formId = useId();
  const [draft, setDraft] = useState(() => ({ ...entry, time: entry.time ?? (creating && entry.date === manilaToday() ? new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Manila", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date()) : null) })),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState(""),
    [history, setHistory] = useState<Audit[] | null>(null),
    [confirmation, setConfirmation] = useState<"reverse" | "undo" | null>(null);
  const change = (key: string, value: string | null) =>
    setDraft((d) => ({ ...d, [key]: value }));
  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMessage("");
    try {
      if (creating) {
        const parsed = expenseWriteSchema.parse({ ...writableEntry(draft), review_status: "reviewed" });
        if (demo) { onSaved({ ...parsed, id: draft.id, revision: 1 }); return; }
        const response = await commitOperation({ action: "create", entries: [parsed] });
        if (response.error) throw response.error;
        onSaved(null, response.result);
        return;
      }
      // An entry stored without a name is shown empty; never save a placeholder in its place.
      if (!(draft.description ?? "").trim()) { setMessage("Give this entry a name before saving."); return; }
      // The draft carries the loaded revision, so a change made elsewhere is rejected, not overwritten.
      const operation = reviewedAmend(draft);
      if (demo) {
        onSaved({ ...operation.entry, id: entry.id, revision: entry.revision + 1 });
        return;
      }
      const response = await commitOperation(operation);
      if (response.error) throw response.error;
      const result = response.result as { revision: number };
      onSaved({ ...operation.entry, id: entry.id, revision: result.revision });
    } catch (e) {
      setMessage(errorText(e, "Could not save"));
    } finally {
      setBusy(false);
    }
  }
  async function loadHistory() {
    setBusy(true);
    try {
      const r = await fetch(`/api/finance/audit?id=${entry.id}`, {
        cache: "no-store",
      });
      const value = await r.json();
      if (!r.ok) throw new Error(value.error);
      setHistory(value.items);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Could not load history");
    } finally {
      setBusy(false);
    }
  }
  async function correct() {
    if (!confirmation) return;
    setBusy(true);
    setMessage("");
    try {
      const operation: Operation =
        confirmation === "reverse"
          ? {
              action: "reverse",
              id: entry.id,
              expected_revision: entry.revision,
            }
          : {
              action: "undo",
              id: entry.id,
              expected_audit_id: String(history?.[0]?.id),
            };
      const response = await commitOperation(operation);
      if (response.error) throw response.error;
      window.location.reload();
    } catch (e) {
      setMessage(errorText(e, "Correction rejected"));
    } finally {
      setBusy(false);
    }
  }
  const field = (
    key:
      | "description"
      | "amount"
      | "date"
      | "time"
      | "report_month"
      | "bill_date"
      | "paid_date"
      | "personal_amount",
    label: string,
    type = "text",
  ) => (
    <label className={`workflow-field ${key === "amount" ? creating ? "entry-amount" : "inspector-amount" : ""}`}>
      {label}
      <input
        type={type}
        step={key === "time" ? "any" : undefined}
        inputMode={key === "amount" || key === "personal_amount" ? "decimal" : undefined}
        value={draft[key] ?? ""}
        onChange={(e) =>
          change(
            key,
            (key === "bill_date" || key === "paid_date" || key === "time") && !e.target.value
              ? null
              : e.target.value,
          )
        }
        required={key !== "bill_date" && key !== "paid_date" && key !== "time"}
      />
    </label>
  );
  const selectedTags = tags.filter(tag => (draft.tag_ids ?? []).includes(tag.id));
  const toggleTag = (id: string) => setDraft(d => {
    const ids = d.tag_ids ?? [];
    return { ...d, tag_ids: ids.includes(id) ? ids.filter(other => other !== id) : [...ids, id] };
  });
  const tagButtons = <div className="tag-options" role="group" aria-label="Tags">
    {tags.length ? tags.map(tag => {
      const selected = (draft.tag_ids ?? []).includes(tag.id);
      return <button type="button" key={tag.id} aria-pressed={selected} onClick={() => toggleTag(tag.id)}>
        {selected ? <Icon name="Check" size={14} /> : <Icon name={tagIcon(tag.name)} size={14} />}{tag.name}
      </button>;
    }) : <p className="muted">Add tags in Settings.</p>}
  </div>;
  const categoryOptions = <>
    <option value="" disabled>Choose a category</option>
    {categories.filter(category => !category.type || category.type === draft.type).map(category => <option key={category.id} value={category.id}>{category.name}</option>)}
  </>;
  const attributionOptions = (plain: boolean) => <>
    <option value="personal">{plain ? "No, it’s all mine" : "Personal"}</option>
    <option value="shared">{plain ? "Yes, we split it" : "Shared"}</option>
    <option value="reimbursable">{plain ? "Someone will pay me back" : "Reimbursable"}</option>
  </>;

  if (creating) {
    const tagPicker = tagsAvailable ? <details className="inspector-section tag-editor">
      <summary><span>Tags</span><span className="inspector-summary-value">{selectedTags.length ? selectedTags.slice(0, 2).map(tag => tag.name).join(", ") + (selectedTags.length > 2 ? ` +${selectedTags.length - 2}` : "") : "None"}</span><Icon name="ChevronDown" size={16} /></summary>
      {tagButtons}
    </details> : <p className="muted">Tags unavailable. Existing tags will be preserved.</p>;
    const reportMonth = /^\d{4}-(0[1-9]|1[0-2])$/.test(draft.report_month)
      ? new Intl.DateTimeFormat("en", { month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${draft.report_month}-01T00:00:00Z`))
      : "Choose month";
    return <div><div>
      <form id={formId} className="workflow-form amount-first-form" onSubmit={save}
        onInvalidCapture={event => { const section = (event.target as HTMLElement).closest("details"); if (section) section.open = true; }}>
        <p className="muted">Manual entry{demo ? " · Changes stay in this demo" : ""}</p>
        <div className="entry-type-switch" aria-label="Transaction type">{(["expense","income"] as const).map(type=><button type="button" key={type} aria-pressed={draft.type===type} onClick={()=>setDraft(d=>({...d,type,category_id:null,attribution:"personal",personal_amount:"0.00"}))}>{type==="expense"?"Expense":"Income"}</button>)}</div>
        {field("amount", "Amount (PHP)")}
        <label className="workflow-field">Account<select value={draft.account_id} onChange={event => change("account_id", event.target.value)}>{accounts.map(account => <option key={account.id} value={account.id}>{account.name}</option>)}</select></label>
        {field("description", "Description")}
        <div>
          {field("date", "Transaction date", "date")}
          {field("time", "Time (Manila, optional)", "time")}
        </div>
        {draft.type === "expense" && <label className="workflow-field">Category (required)<select required value={draft.category_id ?? ""} onChange={event => change("category_id", event.target.value || null)}>{categoryOptions}</select></label>}
        {tagPicker}
        {draft.type === "expense" && <BudgetPicker month={draft.report_month} value={draft.budget} demo={demo} className="workflow-field" onChange={budget => change("budget", budget)}>Counts in</BudgetPicker>}
        <details className="inspector-section">
          <summary><span>Dates & reporting</span><span className="inspector-summary-value">{reportMonth}{draft.bill_date || draft.paid_date ? " · Billing dates set" : ""}</span><Icon name="ChevronDown" size={16} /></summary>
          <div className="inspector-section-content">
            {field("report_month", "Report month", "month")}
            <div className="inspector-field-row">{field("bill_date", "Bill date (optional)", "date")}{field("paid_date", "Paid date (optional)", "date")}</div>
          </div>
        </details>
        {draft.type === "expense" && <>
          <label className="workflow-field">Whose expense?<select value={draft.attribution} onChange={event => change("attribution", event.target.value)}>{attributionOptions(false)}</select></label>
          {draft.attribution !== "personal" && field("personal_amount", "Your personal share (PHP)")}
        </>}
        {message && <div role="alert" className="notice">{message}</div>}
        <button type="submit" className="solid-button" disabled={busy}>{busy ? "Saving…" : "Save transaction"}</button>
      </form>
    </div></div>;
  }

  const accountChoices = accounts.some(account => account.id === draft.account_id) ? accounts : [{ id: draft.account_id, name: "This account" }, ...accounts];
  const tagSummary = selectedTags.length
    ? <><Icon name={tagIcon(selectedTags[0].name)} size={16} /> {selectedTags.map(tag => tag.name).join(", ")}</>
    : <span className="txe-placeholder">No tag yet</span>;
  const kind = draft.type === "expense" ? null : draft.type === "income" ? "Income" : "Transfer between your accounts";
  const linkedNote = "Installment purchases and settlements are managed in Plans.";
  return (
    <div className="transaction-editor txe">
      <div className="inspector-scroll txe-scroll">
        <form id={formId} className="txe-form" onSubmit={save}
          onInvalidCapture={event => { const section = (event.target as HTMLElement).closest("details"); if (section) section.open = true; }}>
          <label className="txe-amount"><span className="sr-only">Amount in pesos</span>
            <span aria-hidden="true">₱</span>
            <input value={draft.amount} inputMode="decimal" required onChange={e => change("amount", e.target.value)} autoComplete="off" />
          </label>
          {kind && <p className={`txe-kind txe-kind-${draft.type}`}>{kind}</p>}
          <div className="txe-rows">
            <label className="txe-row"><span className="txe-label">Name</span>
              <input className="txe-value" value={draft.description ?? ""} maxLength={300} placeholder="Add a name" onChange={e => change("description", e.target.value)} autoComplete="off" />
            </label>
            {tagsAvailable ? <details className="txe-row txe-disclosure">
              <summary><span className="txe-value">{tagSummary}</span><span className="txe-label">Tags<Icon name="ChevronDown" size={14} /></span></summary>
              {tagButtons}
            </details> : <p className="txe-row txe-static"><span className="txe-value muted">Tags couldn’t load. Existing tags are kept.</span></p>}
            {draft.type === "expense" && <BudgetPicker month={entry.report_month} id={entry.id} value={draft.budget} demo={demo} className="txe-row" onChange={budget => change("budget", budget)}><span className="txe-label">Counts in</span></BudgetPicker>}
            <label className="txe-row"><span className="txe-label">{draft.type === "expense" ? "Paid with" : draft.type === "income" ? "Went to" : "From"}</span>
              <select className="txe-value" value={draft.account_id} onChange={event => change("account_id", event.target.value)}>
                {accountChoices.map(account => <option key={account.id} value={account.id}>{account.name}</option>)}
              </select>
            </label>
            <div className="txe-row txe-when" role="group" aria-labelledby={`${formId}-when`}>
              <span className="txe-label" id={`${formId}-when`}>When</span>
              <span className="txe-value txe-when-fields">
                <input type="date" aria-label="Date" required value={draft.date} onChange={e => change("date", e.target.value)} />
                <input type="time" aria-label="Time (optional)" step="any" value={draft.time ?? ""} onChange={e => change("time", e.target.value || null)} />
              </span>
            </div>
          </div>
          <details className="txe-more">
            <summary>More<Icon name="ChevronDown" size={16} /></summary>
            <div className="txe-more-body">
              {draft.type === "expense" && <label className="workflow-field">Category<select required value={draft.category_id ?? ""} onChange={event => change("category_id", event.target.value || null)}>{categoryOptions}</select></label>}
              <label className="workflow-field">Counts toward
                <input type="month" required value={draft.report_month} onChange={e => change("report_month", e.target.value)} />
                <small className="muted">The month this shows up in your totals.</small>
              </label>
              <div className="inspector-field-row">{field("bill_date", "Bill date (optional)", "date")}{field("paid_date", "Paid date (optional)", "date")}</div>
              {draft.type === "expense" && <>
                <label className="workflow-field">Split with someone<select value={draft.attribution} onChange={event => change("attribution", event.target.value)}>{attributionOptions(true)}</select></label>
                {draft.attribution !== "personal" && field("personal_amount", "Your share (₱)")}
              </>}
              {!demo && <div className="txe-history">
                <h3>History</h3>
                <p className="muted">Every change is kept. {linkedNote}</p>
                {!history && <button type="button" disabled={busy} className="text-button" onClick={loadHistory}>Show the latest change</button>}
                {history && (history.length === 0 ? <p className="muted">No changes since it was added.</p> : <>
                  <dl>
                    <div><dt>Before</dt><dd>{String(history[0].before_row?.description ?? "Not recorded")} · {String(history[0].before_row?.amount ?? "—")}</dd></div>
                    <div><dt>After</dt><dd>{String(history[0].after_row?.description ?? "Deleted")} · {String(history[0].after_row?.amount ?? "—")}</dd></div>
                  </dl>
                  <p className="muted">Changed {new Intl.DateTimeFormat("en-PH", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Manila" }).format(new Date(history[0].created_at))}</p>
                  <button type="button" disabled={busy} className="text-button" onClick={() => setConfirmation("undo")}>Undo the latest change</button>
                </>)}
              </div>}
              {!demo && <button type="button" disabled={busy} className="txe-delete" onClick={() => setConfirmation("reverse")}>Delete</button>}
              {confirmation && <div className="txe-confirm" role="alertdialog" aria-label={confirmation === "reverse" ? "Delete this entry?" : "Undo the latest change?"}>
                <p>{confirmation === "reverse"
                  ? "Delete this entry? It leaves your totals, and History keeps a copy."
                  : "Go back to how it was before the latest change? If it changed again since, this won’t go through."}</p>
                <div className="txe-confirm-actions">
                  <button type="button" disabled={busy} className="txe-btn txe-btn-danger" onClick={correct}>{confirmation === "reverse" ? "Yes, delete it" : "Yes, undo it"}</button>
                  <button type="button" className="txe-btn" onClick={() => setConfirmation(null)}>Keep it</button>
                </div>
              </div>}
            </div>
          </details>
          {demo && <p className="muted">Changes stay in this demo.</p>}
          {message && <div role="alert" className="notice">{message}</div>}
        </form>
      </div>
      <div className="inspector-footer txe-footer">
        {entry.review_status === "pending" ? <p className="txe-note">Saving clears “needs a look”.</p> : <span />}
        <div className="txe-footer-actions">
          {onCancel && <button type="button" className="inspector-cancel" disabled={busy} onClick={onCancel}>Cancel</button>}
          <button type="submit" form={formId} className="txe-btn txe-btn-ink" disabled={busy}>{busy ? "Saving…" : "Save"}</button>
        </div>
      </div>
    </div>
  );
}
