"use client";
import { useState } from "react";
import Link from "next/link";
import { minor } from "@/lib/finance/core";

type Hit = { id: string; date: string; report_month: string; description: string | null; amount: string; type: string; account_id: string };
const money = (amount: string) => new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP" }).format(minor(amount) / 100);

/** Searches descriptions across every month (the filter above only covers the loaded month). */
export function AllMonthsSearch({ query, accounts }: { query: string; accounts: Map<string, string> }) {
  const [state, setState] = useState<{ query: string; items: Hit[]; more: boolean } | null>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const trimmed = query.trim();
  if (trimmed.length < 2) return null;
  async function run() {
    setBusy(true); setError("");
    try {
      const response = await fetch(`/api/finance/find?q=${encodeURIComponent(trimmed)}`, { cache: "no-store" });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "Search unavailable");
      setState({ query: trimmed, items: body.items, more: body.more });
    } catch (e) { setError(e instanceof Error ? e.message : "Search unavailable"); }
    finally { setBusy(false); }
  }
  const current = state?.query === trimmed ? state : null;
  return <div className="all-months-search">
    {!current && <button type="button" className="text-button" onClick={run} disabled={busy}>{busy ? "Searching…" : `Search all months for “${trimmed}”`}</button>}
    {error && <p role="alert" className="muted">{error}</p>}
    {current && <section aria-label="Results from all months">
      <h3>All months · {current.items.length}{current.more ? "+" : ""} {current.items.length === 1 ? "match" : "matches"}</h3>
      {!current.items.length && <p className="muted">No descriptions match in any month.</p>}
      <ul>{current.items.map(hit => <li key={hit.id}>
        <Link href={`/dashboard?month=${hit.report_month}&view=transactions&q=${encodeURIComponent(trimmed)}`}>
          <span><b>{hit.description || "Transaction"}</b><small>{hit.date}{accounts.has(hit.account_id) ? ` · ${accounts.get(hit.account_id)}` : ""}</small></span>
          <span className={`value-${hit.type}`}>{hit.type === "expense" ? "−" : ""}{money(hit.amount)}</span>
        </Link>
      </li>)}</ul>
      {current.more && <p className="muted">Showing the 50 most recent. Add more words to narrow it down.</p>}
    </section>}
  </div>;
}
