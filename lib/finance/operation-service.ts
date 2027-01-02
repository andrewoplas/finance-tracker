import { requestSchema } from './contracts';
import { createHash } from 'node:crypto';
import { logServerError } from "@/lib/server/log-error";
const json = (body: unknown, status = 200) => Response.json(body, {status, headers: {'Cache-Control':'no-store'}});
const warning = (operation: { action: string; id?: string }) =>
  operation.action === "save_budget" ? operation.id
    ? "This replaces the amount, period, tags and words from from_month until the next change already saved for a later month, which stays. A new name shows in every month. Read the later months with the budgets operation before saying how long it lasts."
    : "This adds a new budget from from_month on. Check the year: a past month is allowed and changes what that month shows."
  : operation.action === "archive_budget" ? "The budget stops from this month and can't be brought back; a new one can take its name. Earlier months keep it."
  : "Confirm account, dates, allocation and amount before committing. Ownership and revisions are checked atomically at commit.";
/**
 * Whether the database answered and refused, so nothing was saved. Anything else (no code, a dropped
 * connection, a shutdown, an unreadable reply) leaves it unknown: the save may have gone through.
 */
const refused = (code: string) => (/^[0-9A-Z]{5}$/.test(code) && !/^(08|53|57|58|XX)/.test(code)) || /^PGRST[12]/.test(code);
export type CommitFinancial = (args: {request_id: string; operation: unknown}) => Promise<{data: unknown; error: {code: string; message: string} | null}>;
export async function financialOperation(action: string, body: unknown, previewDigest: string | null, commit: CommitFinancial) {
  const parsed = requestSchema.safeParse(body);
  if (!parsed.success)
    return json(
      { error: "Invalid financial operation", issues: parsed.error.flatten() },
      400,
    );
  const payload = parsed.data;
  // Canonical validated payload is identical for preview and commit. Preview performs no writes.
  const digest = createHash("sha256")
    .update(JSON.stringify(payload.operation))
    .digest("hex");
  if (action === "preview")
    return json({
      request_id: payload.request_id,
      operation: payload.operation,
      digest,
      warnings: [
        warning(payload.operation),
      ],
      persisted: false,
    });
  if (previewDigest !== digest)
    return json(
      { error: "Preview this exact operation before committing" },
      409,
    );
  const { data, error } = await commit({
    request_id: payload.request_id,
    operation: payload.operation,
  });
  if (error && !["P0001", "40001"].includes(error.code)) logServerError("finance.operation", error);
  if (error && !refused(error.code))
    return json({ error: "Couldn’t confirm that this saved. Send the same request again: it won’t save twice." }, 503);
  if (error)
    return json(
      {
        error: ["P0001", "40001"].includes(error.code)
          ? error.message
          : "Operation rejected. Check references and idempotency key; database migration may be required.",
      },
      error.code === "40001" ? 409 : 422,
    );
  return json({ result: data, persisted: true });
}
