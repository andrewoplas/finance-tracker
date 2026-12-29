"use client";

import { useEffect, useState } from "react";
import type { BudgetChoice, BudgetChoices } from "@/lib/finance/budget-status";
import { demoBudgetChoices } from "@/lib/finance/demo-budgets";

/** Budgets, then wallets, then none, for any "Counts in" select. */
export function BudgetOptions({ budgets }: { budgets: BudgetChoices["budgets"] }) {
  const group = (kind: "budget" | "wallet") => budgets.filter(b => b.kind === kind).map(b => <option key={b.id} value={b.id}>{b.name}</option>);
  const wallets = group("wallet");
  return <>
    {wallets.length ? <><optgroup label="Budgets">{group("budget")}</optgroup><optgroup label="Wallets">{wallets}</optgroup></> : group("budget")}
    <option value="none">None</option>
  </>;
}

/**
 * Which budget or wallet an entry counts in. Left alone it sends nothing, so an
 * edit keeps the stored choice. Hidden when there are no budgets or they can't load.
 */
export function BudgetPicker({ month, id, value, demo, className, onChange, children }: {
  month: string; id?: string; value: BudgetChoice | undefined; demo: boolean; className: string;
  onChange: (choice: BudgetChoice) => void;
  children: React.ReactNode;
}) {
  const [loaded, setLoaded] = useState<{ key: string; data: BudgetChoices } | null>(null);
  const valid = /^\d{4}-(0[1-9]|1[0-2])$/.test(month), key = `${month}:${id ?? ""}`;
  useEffect(() => {
    if (demo || !valid) return;
    const controller = new AbortController();
    fetch(`/api/finance/budget-choices?month=${month}${id ? `&id=${id}` : ""}`, { cache: "no-store", signal: controller.signal })
      .then(response => response.ok ? response.json() : null)
      .then(data => { if (data) setLoaded({ key, data }); })
      .catch(() => undefined);
    return () => controller.abort();
  }, [demo, valid, month, id, key]);
  const data = demo ? demoBudgetChoices(id) : loaded?.key === key ? loaded.data : null;
  const picked = value ?? data?.choice ?? "auto";
  if (!data || (!data.budgets.length && picked === "auto")) return null;
  const auto = data.choice !== "auto" || data.counts_in === undefined ? null : data.budgets.find(b => b.id === data.counts_in)?.name ?? "none";
  // A pick that isn't running in this month stays visible, never shown as Automatic.
  const missing = !["auto", "none"].includes(picked) && !data.budgets.some(b => b.id === picked);
  return <label className={className}>{children}
    <select className="txe-value" value={picked} onChange={event => onChange(event.target.value)}>
      {missing && <option value={picked} disabled>Not running that month: counts nowhere</option>}
      <option value="auto">Automatic{auto ? ` (${auto})` : ""}</option>
      <BudgetOptions budgets={data.budgets} />
    </select>
  </label>;
}
