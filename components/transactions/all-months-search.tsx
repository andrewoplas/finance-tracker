"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { manilaToday, minor } from "@/lib/finance/core";
import { activityDayLabel } from "@/lib/finance/activity";

type Hit = { id: string; date: string; report_month: string; description: string | null; amount: string; type: string; account_id: string };
const money = (amount: string) => {
  const cents = minor(amount);
  return new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP", minimumFractionDigits: cents % 100 ? 2 : 0 }).format(cents / 100);
};

/** Searches descriptions across every month (the search box filters only the loaded month).
 * Runs when its button is pressed, or when `runSignal` changes (Activity's "Search all months"). */
export function AllMonthsSearch({ query, accounts, runSignal = 0 }: { query: string; accounts: Map<string, string>; runSignal?: number }) {
  const [state, setState] = useState<{ query: string; items: Hit[]; more: boolean } | null>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const trimmed = query.trim();
  const handled = useRef(runSignal);
  const run = useCallback(async () => {
    setBusy(true); setError("");
    try {
      const response = await fetch(`/api/finance/find?q=${encodeURIComponent(trimmed)}`, { cache: "no-store" });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "Search isn’t available right now.");
      setState({ query: trimmed, items: body.items, more: body.more });
    } catch (e) { setError(e instanceof Error ? e.message : "Search isn’t available right now."); }
    finally { setBusy(false); }
  }, [trimmed]);
  useEffect(() => {
    if (runSignal === handled.current) return;
    handled.current = runSignal;
    if (trimmed.length >= 2) void run();
  }, [runSignal, trimmed, run]);
  if (trimmed.length < 2) return null;
  const current = state?.query === trimmed ? state : null;
  const today = manilaToday();
  return <div className="all-months-search">
    {!current && <button type="button" className="act-link-button" onClick={run} disabled={busy}>{busy ? "Searching every month…" : `Search every month for “${trimmed}”`}</button>}
    {error && <p role="alert" className="muted">{error}</p>}
    {current && <section aria-label="Results from every month" className="app-card all-months-results">
      <h3 aria-live="polite">Every month · {current.items.length}{current.more ? "+" : ""} {current.items.length === 1 ? "match" : "matches"}</h3>
      {!current.items.length && <p className="muted">Nothing with that name in any month.</p>}
      <ul className="app-list">{current.items.map(hit => <li key={hit.id}>
        <Link className="app-item all-months-hit" href={`/dashboard?month=${hit.report_month}&view=transactions&q=${encodeURIComponent(trimmed)}`}>
          <span className="app-item-text"><b>{hit.description || "Entry"}</b><small>{activityDayLabel(hit.date, today)}{hit.date.slice(0, 4) !== today.slice(0, 4) ? `, ${hit.date.slice(0, 4)}` : ""}{accounts.has(hit.account_id) ? ` · ${accounts.get(hit.account_id)}` : ""}</small></span>
          <span className={`app-amt${hit.type === "income" ? " app-in" : hit.type === "transfer" ? " act-amt-transfer" : ""}`}>{hit.type === "income" ? "+" : ""}{money(hit.amount)}</span>
        </Link>
      </li>)}</ul>
      {current.more && <p className="muted">Showing the 50 most recent. Add more words to narrow it down.</p>}
    </section>}
  </div>;
}
