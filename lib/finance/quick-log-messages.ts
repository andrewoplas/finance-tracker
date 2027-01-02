/** Plain-language messages for the quick-log parser's error codes
 * (finance_private.parse_quick_log). Shared by the log bar and the add sheet. */
export const quickLogMessages: Record<string, string> = {
  account_required: "Which account paid? Add its name at the end, e.g. “lunch 250 Cash”.",
  account_ambiguous: "More than one account could fit. Add the exact account name at the end.",
  category_required: "Which category is this? Add it like category:\"Food & Dining\".",
  category_ambiguous: "You’ve used different categories for this before. Add one like category:\"Name\".",
  category_unavailable_or_ambiguous: "That category isn’t one of yours.",
  tag_unavailable_or_ambiguous: "That tag isn’t one of yours.",
  tag_ambiguous: "Use each tag once.",
  amount_required: "Add an amount, e.g. “lunch 250”.",
  amount_ambiguous: "Use just one amount.",
  invalid_amount: "Use a peso amount with at most two decimals.",
  invalid_date: "Use a full date like 2026-12-05, not one in the future.",
  date_ambiguous: "Use just one date.",
  invalid_time: "Use a time like 14:30.",
  time_ambiguous: "Use just one time.",
  use_exact_amount_and_full_date: "Write the amount as a plain number (250 or 250.50). Leave the date out for today, or use a full date like 2026-12-05.",
  description_required: "Add what it was for, e.g. “lunch 250”.",
  unsupported_event: "This logs everyday spending only. Use the form for income. Transfers and card payments can’t be added here.",
  currency_not_supported: "Only pesos are supported.",
  unauthorized: "You’re signed out. Sign in again to log spending.",
  invalid_input: "Type what you spent, e.g. “lunch 250 Cash”.",
};

export const quickLogFallback = "Couldn’t read that. Try “what amount account”, e.g. “lunch 250 Cash”.";

/** Whether a category or account name can be written in the parser's syntax.
 * Quoted values cannot contain a double quote, and runs of spaces are collapsed. */
export function expressible(name: string) {
  return !!name.trim() && !name.includes('"') && !/\s{2,}|^\s|\s$/.test(name);
}

/** Adds a category choice in the parser's own syntax, just after an optional
 * exp/expense/log prefix so a trailing account name stays at the end.
 * Returns null for a name the syntax can't express (never strips characters). */
export function withCategory(text: string, category: string): string | null {
  if (!expressible(category)) return null;
  const cleaned = text.trim()
    .replace(/(^| )category:"[^"]*"(?= |$)/i, " ")
    .replace(/(^| )category:\S+/i, " ")
    .replace(/\s+/g, " ").trim();
  const token = `category:"${category}"`;
  const prefix = /^(exp|expense|log) /i.exec(cleaned)?.[0] ?? "";
  return `${prefix}${token} ${cleaned.slice(prefix.length)}`.trim();
}

/** Adds an account choice as the exact name at the end, where the parser looks for it. */
export function withAccount(text: string, account: string): string | null {
  if (!expressible(account)) return null;
  return `${text.trim()} ${account}`;
}
