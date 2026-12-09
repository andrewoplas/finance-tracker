import { pesoInput } from "./budget";
import type { Operation } from "./contracts";
import type { IconName } from "../../components/ui/icon";

/* Setting and checking account balances (Accounts page).
 *
 * Both use the audited `reconcile_balance` operation. The database takes the
 * balance as of the end of `as_of_date`, works out the starting point from the
 * entries already logged, and records the change in balance_reconciliations. It
 * never creates income or spending.
 *
 * Signs: an account balance carries its own sign. Credit cards hold what you owe as
 * a negative balance (spending on the card lowers it), so the "what you owe" amount
 * typed for a card is sent negated: owing ₱5,000 is a balance of -5000. */

export type AccountKind = "cash" | "bank" | "e-wallet" | "credit-card" | "savings" | "investment";

const kinds: Record<AccountKind, { icon: IconName; label: string }> = {
  cash: { icon: "Wallet", label: "cash" },
  bank: { icon: "Archive", label: "bank" },
  "credit-card": { icon: "CreditCard", label: "credit card" },
  "e-wallet": { icon: "Tablet", label: "e-wallet" },
  savings: { icon: "Plant", label: "savings" },
  investment: { icon: "TrendingUp", label: "investment" },
};
/** Icon and label for an account type. The icon comes from the type, never from the
 * stored `accounts.icon` value (older rows hold emoji there). */
export const accountKind = (type: string) => kinds[type as AccountKind] ?? { icon: "Archive" as IconName, label: "account" };
export const isCard = (type: string) => type === "credit-card";

/**
 * A typed balance ("₱18,450", "-1,200.50", "0") as an exact decimal string, or null
 * when it isn't an amount. Zero and negatives are allowed (an overdrawn account, or
 * a card you've overpaid).
 */
export function balanceInput(text: string): string | null {
  const cleaned = text.replace(/[₱,\s]/g, "").replace(/^php/i, "");
  const negative = cleaned.startsWith("-");
  const unsigned = negative ? cleaned.slice(1) : cleaned;
  if (/^0(\.0{1,2})?$/.test(unsigned)) return "0";
  const value = pesoInput(unsigned);
  return value === null ? null : `${negative ? "-" : ""}${value}`;
}

/** The balance to record. For a card the typed amount is what you owe, so it's negated. */
export function observedBalance(typed: string, type: string): string | null {
  const value = balanceInput(typed);
  if (value === null || !isCard(type) || value === "0") return value;
  return value.startsWith("-") ? value.slice(1) : `-${value}`;
}

/** A signed decimal string ("-1200.5") as whole centavos, or null. */
export function toCents(value: string | number | null): number | null {
  if (value === null) return null;
  const text = String(value);
  const negative = text.startsWith("-");
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(negative ? text.slice(1) : text);
  if (!match) return null;
  const cents = Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
  return Number.isSafeInteger(cents) ? (negative ? -cents : cents) : null;
}

/** Balance words: "₱X owed" / "₱X credit" / "Nothing owed" for cards, else the signed amount. */
export function centsWords(cents: number, type: string, format: (cents: number) => string): string {
  const size = Math.abs(cents);
  if (isCard(type)) return cents < 0 ? `${format(size)} owed` : cents ? `${format(size)} credit` : "Nothing owed";
  return `${cents < 0 ? "−" : ""}${format(size)}`;
}

/** Balance words for a list row; null when the balance isn't set. */
export function balanceWords(balance: string | number | null, type: string, format: (cents: number) => string): string | null {
  const cents = toCents(balance);
  return cents === null ? null : centsWords(cents, type, format);
}

/**
 * Net movement on an account from entries dated after a balance's as-of date, the same
 * way the database rebuilds a balance: income on the account adds, any other entry on
 * it (spending, transfer out) subtracts, and a transfer into it adds. Whole centavos.
 */
export function movementAfter(rows: { type: string; amount: string | number; account_id: string; to_account_id: string | null }[], accountId: string): number {
  let total = 0;
  for (const row of rows) {
    const amount = toCents(row.amount) ?? 0;
    if (row.account_id === accountId) total += row.type === "income" ? amount : -amount;
    else if (row.type === "transfer" && row.to_account_id === accountId) total += amount;
  }
  return total;
}

export const STARTING_REASON = "Starting balance";
export const CHECK_REASON = "Checked against my bank";

/** One audited balance change. A reason shorter than 3 characters (the minimum) falls back to `fallback`. */
export function balanceOperation(account: { id: string; revision: number }, observed: string, date: string, reason: string, fallback = STARTING_REASON): Operation {
  return {
    action: "reconcile_balance", id: account.id, target_type: "account", expected_revision: account.revision,
    as_of_date: date, observed_balance: observed, reason: reason.trim().length >= 3 ? reason.trim().slice(0, 500) : fallback,
  };
}

/** A save error in plain words. */
export function plainSaveError(message: string | undefined): string {
  const text = message ?? "";
  if (/changed|refresh/i.test(text)) return "it changed somewhere else, so refresh and try again";
  if (/unavailable/i.test(text)) return "that account isn’t available anymore";
  if (/decimal|amount/i.test(text)) return "the amount doesn’t look right";
  if (/fetch|network|connection|failed to/i.test(text)) return "couldn’t reach the server, so check your connection and try again";
  return "something went wrong, so try again in a moment";
}

/** "2 saved." / "2 saved, 1 couldn't be saved: Cash (reason)." */
export function saveSummary(saved: number, failures: { name: string; reason: string }[]): string {
  const parts: string[] = [];
  if (saved) parts.push(`${saved} saved`);
  if (failures.length) parts.push(`${failures.length} couldn’t be saved: ${failures.map(f => `${f.name} (${f.reason})`).join("; ")}`);
  return parts.length ? `${parts.join(", ")}.` : "Nothing to save. Type an amount first.";
}

export type CardMonth = { id: string; name: string; purchases: number; installments: number; payments: number };
type CardRow = { account_id: string | null; to_account_id: string | null; type: string | null; amount: string | number | null; report_kind: string | null };

/**
 * What each card did in a report month (the same basis as the old Cards page):
 * purchases, installments billed, and payments or refunds onto the card. Charged this
 * month = purchases + installments. Whole centavos.
 */
export function cardMonths(rows: CardRow[], cards: { id: string; name: string }[]): CardMonth[] {
  const byId = new Map(cards.map(card => [card.id, { ...card, purchases: 0, installments: 0, payments: 0 }]));
  for (const row of rows) {
    const amount = Math.round(Number(row.amount) * 100);
    if (!Number.isSafeInteger(amount)) continue;
    const spentOn = row.account_id ? byId.get(row.account_id) : undefined;
    if (spentOn && row.type === "expense") {
      if (row.report_kind === "installment") spentOn.installments += amount; else spentOn.purchases += amount;
    }
    const paidTo = row.type === "transfer" ? (row.to_account_id ? byId.get(row.to_account_id) : undefined) : row.type === "income" ? spentOn : undefined;
    if (paidTo) paidTo.payments += amount;
  }
  return [...byId.values()];
}
