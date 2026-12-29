import type { BudgetChoice, BudgetEntry } from "./budget-status";
import { commitOperation } from "./client";
import { entrySchema, ledgerRow, type LedgerEntry } from "./core";
import { isRevisionConflict, writableEntry } from "./amend";

const fields = Object.keys(entrySchema.shape);

/** A row from /api/finance/search with only what a write accepts, plus its id and revision. */
export function searchedEntry(row: Record<string, unknown>): LedgerEntry {
  const entry = ledgerRow(row as { amount: number | string; personal_amount?: number | string | null }) as Record<string, unknown>;
  return Object.fromEntries([...fields, "id", "revision"].filter(key => key in entry).map(key => [key, entry[key]])) as unknown as LedgerEntry;
}

/**
 * Puts one entry in a budget through the audited amend, changing nothing else (an
 * entry still to check stays that way). Entries from an earlier month, like the
 * year's other trips, are fetched first. Returns an error message or null.
 */
export async function moveToBudget(target: BudgetEntry, choice: BudgetChoice, loaded: LedgerEntry[]): Promise<string | null> {
  try {
    let entry = loaded.find(row => row.id === target.transaction_id);
    if (!entry) {
      const response = await fetch(`/api/finance/search?month=${target.transaction_month}`, { cache: "no-store" });
      const body = await response.json();
      if (!response.ok) return body.error ?? "Could not load this entry. Try again.";
      const row = (body.items as Record<string, unknown>[]).find(item => item.id === target.transaction_id);
      if (!row) return "This entry changed somewhere else. Reload to see the latest.";
      entry = searchedEntry(row);
    }
    if (!entry.description?.trim()) return "Give this entry a name in Activity first, then move it.";
    if (entry.type === "expense" && !entry.category_id) return "Choose a category for this entry in Activity first, then move it.";
    const { error } = await commitOperation({ action: "amend", id: entry.id, expected_revision: entry.revision, entry: { ...writableEntry(entry), budget: choice } });
    if (!error) return null;
    return isRevisionConflict(error.message) ? "This changed somewhere else. Reload to see the latest." : error.message;
  } catch {
    return "Could not move it. Check your connection and try again.";
  }
}
