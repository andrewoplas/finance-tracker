"use client";
import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { commitOperation } from "@/lib/finance/client";
import { expenseWriteSchema, manilaToday, minor, type Entry } from "@/lib/finance/core";
import { savedWithUndo } from "@/lib/finance/undo";
import { activeAccounts } from "@/lib/finance/accounts-client";
import { Icon } from "@/components/ui/icon";
import { tagIcon } from "@/lib/finance/tag-icon";
import { previousDay } from "@/lib/finance/today";
import { capitalizeTyped } from "@/lib/finance/activity";
import { expressible, quickLogFallback, quickLogMessages, withAccount, withCategory } from "@/lib/finance/quick-log-messages";

type Named = { id: string; name: string };
type Context = { accounts: Named[]; categories: Named[]; tags: Named[] };
type Preview = { text: string; entry: Entry };
type Problem = { text: string; message: string; pick?: "account" | "category" };

const MIN_LENGTH = 3;
const DEBOUNCE_MS = 300;
const peso = (cents: number) => new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP" }).format(cents / 100);
const manilaClock = () => new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Manila", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date());
const clockLabel = (time: string) => new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: "UTC" }).format(new Date(`1970-01-01T${time.slice(0, 5)}:00Z`));
const dayLabel = (date: string) => {
  const today = manilaToday();
  if (date === today) return "Today";
  if (date === previousDay(today)) return "Yesterday";
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" }).format(new Date(`${date}T00:00:00Z`));
};
const pickMessages: Record<string, string> = {
  account_required: "Which account paid? Pick one.",
  account_ambiguous: "More than one account could fit. Pick the one that paid.",
  category_required: "Which category is this? Pick one.",
  category_ambiguous: "You’ve used different categories for this before. Pick one.",
};
const isMac = () => /mac|iphone|ipad/i.test(navigator.platform || navigator.userAgent);
const noSubscribe = () => () => {};

/** "What did you spend?" — type shorthand, see what will be saved, press Enter.
 * Uses the same server parser as the add sheet and the quick-log skill (expenses only),
 * and saves through the audited create operation with Undo. */
export function LogBar({ demo = false }: { demo?: boolean }) {
  const router = useRouter();
  const inputId = useId();
  const input = useRef<HTMLInputElement>(null);
  const [text, setText] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [context, setContext] = useState<Context | null>(null);
  const contextRequested = useRef(false);
  const seq = useRef(0);
  const controller = useRef<AbortController | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const shortcut = useSyncExternalStore(noSubscribe, () => (isMac() ? "⌘K" : "Ctrl K"), () => "⌘K");

  const query = text.trim();
  const current = preview && preview.text === query ? preview : null;
  const ready = !!current && !loading && !saving;
  const currentProblem = problem && problem.text === query ? problem : null;
  const open = query.length >= MIN_LENGTH && (!!preview || !!currentProblem || loading);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === "k") {
        event.preventDefault();
        input.current?.focus();
        input.current?.select();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener("keydown", onKey); controller.current?.abort(); window.clearTimeout(timer.current); };
  }, []);

  function loadContext() {
    if (demo || contextRequested.current) return;
    contextRequested.current = true;
    fetch("/api/finance/context", { cache: "no-store" })
      .then(async response => {
        const data = await response.json();
        if (!response.ok) throw new Error();
        setContext({
          accounts: activeAccounts(data.accounts),
          categories: (data.categories ?? []).filter((c: Named & { type?: string }) => c.type === "expense").map(({ id, name }: Named) => ({ id, name })),
          tags: (data.tags ?? []).map(({ id, name }: Named) => ({ id, name })),
        });
      })
      .catch(() => { contextRequested.current = false; });
  }

  function cancelPending() {
    window.clearTimeout(timer.current);
    timer.current = undefined;
    controller.current?.abort();
    seq.current += 1;
  }

  async function runPreview(value: string) {
    cancelPending();
    const id = seq.current;
    if (value.length < MIN_LENGTH) { setLoading(false); return; }
    if (demo) {
      setLoading(false);
      setProblem({ text: value, message: "This is a demo, so nothing is read or saved. Logging works after you sign in." });
      return;
    }
    const abort = new AbortController();
    controller.current = abort;
    setLoading(true);
    try {
      const { data, error } = await createClient().rpc("preview_quick_log", { p_text: value }).abortSignal(abort.signal);
      if (id !== seq.current) return;
      if (error) {
        setPreview(null);
        setProblem({ text: value, message: error.code === "PGRST202" || error.code === "42883"
          ? "Quick logging isn’t switched on yet. Use “Add income or fill a form” for now."
          : "Couldn’t read that right now. Try again in a moment." });
        return;
      }
      const result = (data ?? {}) as Record<string, unknown>;
      if (typeof result.error === "string") {
        const pick = result.error === "account_required" || result.error === "account_ambiguous" ? "account" as const
          : result.error === "category_required" || result.error === "category_ambiguous" ? "category" as const : undefined;
        setPreview(null);
        setProblem({ text: value, pick, message: (pick && pickMessages[result.error]) || quickLogMessages[result.error] || quickLogFallback });
        return;
      }
      // No time typed: a purchase logged for today gets the current Manila time, like the add form.
      const date = typeof result.date === "string" ? result.date : "";
      const time = result.time ?? (date === manilaToday() ? manilaClock() : null);
      // The parser keeps the typed case; an all-lowercase name is saved with a capital first letter.
      const description = typeof result.description === "string" ? capitalizeTyped(result.description) : result.description;
      const parsed = expenseWriteSchema.safeParse({ ...result, time, description });
      if (!parsed.success || parsed.data.type !== "expense") {
        setPreview(null);
        setProblem({ text: value, message: quickLogFallback });
        return;
      }
      setProblem(null);
      setPreview({ text: value, entry: parsed.data });
    } catch {
      if (id !== seq.current) return;
      setPreview(null);
      setProblem({ text: value, message: "No connection. Check your internet and try again." });
    } finally {
      if (id === seq.current) setLoading(false);
    }
  }

  function change(value: string) {
    setText(value);
    setSaveError("");
    const next = value.trim();
    cancelPending();
    if (next.length < MIN_LENGTH) { setLoading(false); return; }
    if (demo) { void runPreview(next); return; }
    setLoading(true); // the shown preview is stale until the new one arrives
    timer.current = window.setTimeout(() => void runPreview(next), DEBOUNCE_MS);
  }

  function clear() {
    cancelPending();
    setText(""); setPreview(null); setProblem(null); setLoading(false); setSaveError("");
  }

  function choose(next: string) {
    setText(next);
    void runPreview(next.trim());
    input.current?.focus();
  }

  async function save() {
    if (demo) { void runPreview(query); return; }
    if (!current || !ready) {
      // Enter before the fresh preview is on screen: read it now (or let the
      // in-flight read finish) and never save. The status says "Reading…";
      // pressing Enter again once the preview shows saves it.
      if (saving) return;
      if (timer.current !== undefined || (!loading && !currentProblem && query.length >= MIN_LENGTH)) void runPreview(query);
      return;
    }
    const entry = current.entry;
    setSaving(true);
    setSaveError("");
    const { error, result } = await commitOperation({ action: "create", entries: [entry] });
    setSaving(false);
    if (error) {
      // Keep the preview: Enter again retries with the same request key.
      setSaveError(`Couldn’t save it yet. ${error.message}`);
      return;
    }
    savedWithUndo(`Logged ${entry.description} · ${peso(minor(entry.amount))}`, result, () => router.refresh());
    clear();
    router.refresh();
  }

  function openForm() {
    const params = new URLSearchParams(window.location.search);
    params.set("entry", "1");
    router.push(`${window.location.pathname}?${params}`, { scroll: false });
  }

  const shown = preview?.entry;
  // Tags without a known name (context not loaded yet) are left out rather than shown as "Tag".
  const names = (ids: string[] | undefined, list: Named[] | undefined) => (ids ?? []).flatMap(id => list?.find(item => item.id === id)?.name ?? []);
  const tagNames = shown ? names(shown.tag_ids, context?.tags) : [];
  const categoryName = shown?.category_id ? context?.categories.find(c => c.id === shown.category_id)?.name : undefined;
  const accountName = shown ? context?.accounts.find(a => a.id === shown.account_id)?.name ?? "Account" : "";
  const allChoices = currentProblem?.pick === "account" ? context?.accounts : currentProblem?.pick === "category" ? context?.categories : undefined;
  // Names the parser syntax can't express are not offered; the form handles them.
  const choices = allChoices?.filter(item => expressible(item.name));
  const someHidden = !!allChoices && allChoices.length > (choices?.length ?? 0);
  const status = saving ? "Saving…" : saveError ? saveError : loading ? "Reading…" : currentProblem ? currentProblem.message
    : current && shown ? `${shown.description}, ${peso(minor(shown.amount))}. Press Enter to log it.` : "";

  return <section className="log-bar-wrap" aria-label="Log spending">
    <div className={`log-bar${open ? " log-bar-open" : ""}`}>
      <form className="log-bar-row" onSubmit={event => { event.preventDefault(); void save(); }}>
        <span className="log-bar-plus" aria-hidden="true">＋</span>
        <label htmlFor={inputId} className="sr-only">What did you spend?</label>
        <div className="log-bar-field">
          {!text && <span className="log-bar-placeholder" aria-hidden="true">What did you spend? <em>try “lunch 250” or “grab 287 rcbc”</em></span>}
          <input
            ref={input} id={inputId} value={text} maxLength={300} autoComplete="off" spellCheck={false} enterKeyHint="done"
            readOnly={saving} aria-describedby={`${inputId}-status`}
            onFocus={loadContext}
            onChange={event => change(event.target.value)}
            onKeyDown={event => {
              if (event.key === "Escape") { event.preventDefault(); clear(); }
              // A held Enter must not save again (or save the next preview) on auto-repeat.
              else if (event.key === "Enter" && event.repeat) event.preventDefault();
            }}
          />
        </div>
        <span className="log-bar-keys" aria-hidden="true">{open ? "↵ save · esc clear" : shortcut}</span>
        <button type="submit" className={`log-bar-submit${!demo && !ready ? " log-bar-submit-waiting" : ""}`} disabled={saving}>
          {saving ? "Saving…" : "Log it"}
        </button>
      </form>
      {open && <div className="log-preview">
        {currentProblem ? <div className="log-problem">
          <p>{currentProblem.message}</p>
          {currentProblem.pick && (choices?.length
            ? <div className="log-chips" role="group" aria-label={currentProblem.pick === "account" ? "Pick an account" : "Pick a category"}>
              {choices.map(item => <button type="button" key={item.id} className="log-chip log-chip-line"
                onClick={() => { const next = currentProblem.pick === "account" ? withAccount(text, item.name) : withCategory(text, item.name); if (next) choose(next); }}>
                {currentProblem.pick === "category" && <Icon name={tagIcon(item.name)} size={16} />}{item.name}
              </button>)}
            </div>
            : !context && <p className="log-hint">{currentProblem.pick === "account" ? "Add the account name at the end, e.g. “lunch 250 Cash”." : "Add it like category:\"Food & Dining\"."}</p>)}
          {currentProblem.pick && someHidden && <p className="log-hint">Not listed? Use the form for this one. <button type="button" className="log-bar-link" onClick={openForm}>Open the form</button></p>}
        </div> : shown ? <div className={current && !loading ? "" : "log-preview-stale"} aria-busy={loading}>
          <div className="log-preview-head">
            <Icon className="app-em app-em-lg" name={tagIcon(tagNames[0] ?? categoryName ?? shown.description)} size={24} />
            <div>
              <div className="log-preview-title">{shown.description} · {peso(minor(shown.amount))}</div>
              <div className="log-hint">Expense · {dayLabel(shown.date).toLowerCase()}{shown.time ? `, ${clockLabel(shown.time)}` : ""}</div>
            </div>
          </div>
          <div className="log-chips">
            <span className="log-hint">Filled in for you:</span>
            {tagNames.map((name, i) => <span key={`${name}-${i}`} className="log-chip log-chip-sug"><Icon name={tagIcon(name)} size={16} />{name}</span>)}
            {categoryName && !tagNames.length && <span className="log-chip log-chip-line"><span className="sr-only">Category: </span>{!tagNames.length && <Icon name={tagIcon(categoryName)} size={16} />}{categoryName}</span>}
            <span className="log-chip log-chip-line"><Icon name="CreditCard" size={16} /><span className="sr-only">Account: </span>{accountName}</span>
            <span className="log-chip log-chip-line"><Icon name="Calendar" size={16} /><span className="sr-only">Date: </span>{dayLabel(shown.date)}</span>
          </div>
          {saveError ? <p className="log-error" role="alert">{saveError} Press Enter to try again.</p>
            : <p className="log-hint">Press Enter to log it, or Esc to clear. To change something, edit the text or use the form.</p>}
        </div> : <p className="log-hint">Reading…</p>}
      </div>}
    </div>
    <p id={`${inputId}-status`} className="sr-only" role="status" aria-live="polite">{status}</p>
    <div className="log-bar-foot">
      <button type="button" className="log-bar-link" onClick={openForm}>Add income or fill a form</button>
    </div>
  </section>;
}
