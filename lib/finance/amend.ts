import { expenseWriteSchema, type Entry, type LedgerEntry } from "./core";
import type { Operation } from "./contracts";

/** The entry fields a write accepts: everything except the row's identity and read-only report fields. */
export function writableEntry(entry: LedgerEntry): Entry {
  const { id, revision, report_kind: reportKind, reversed_at: reversed, ...values } = entry;
  void id; void revision; void reportKind; void reversed;
  return values;
}

/**
 * An audited amend that also marks the entry reviewed. The revision check makes a
 * change made elsewhere in the meantime fail instead of being overwritten.
 * Throws a ZodError when the result is not a valid write (e.g. an expense without a category).
 */
export function reviewedAmend(entry: LedgerEntry, changes: Partial<Entry> = {}): Extract<Operation, { action: "amend" }> {
  return {
    action: "amend",
    id: entry.id,
    expected_revision: entry.revision,
    entry: expenseWriteSchema.parse({ ...writableEntry(entry), ...changes, review_status: "reviewed" }),
  };
}

/** True when a write was rejected because the row changed since it was loaded. */
export const isRevisionConflict = (message: string) => /revision conflict|inbox item changed/i.test(message);
