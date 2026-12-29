import { withVerifiedBalance } from "@/lib/finance/balances";
import { budgetChoices, budgetFilter, budgetsReply } from "@/lib/finance/budget-status";
import { createClient, getAuthUser } from "@/lib/supabase/server";
import { financialOperation } from "@/lib/finance/operation-service";
import {
  manilaToday,
  monthlyReport,
  monthOnly,
  ledgerRow,
  type LedgerEntry,
} from "@/lib/finance/core";
import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Json } from "@/types/supabase";
import { z } from "zod";
import { logConfigError, logServerError } from "@/lib/server/log-error";

const json = (body: unknown, status = 200) =>
  NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
export async function GET(
  request: Request,
  context: { params: Promise<{ action: string }> },
) {
  try {
    return await handleGet(request, context);
  } catch (error) {
    logServerError("finance.get", error);
    return json({ error: "Finance data unavailable" }, 503);
  }
}

async function handleGet(
  request: Request,
  context: { params: Promise<{ action: string }> },
) {
  if (
    !process.env.NEXT_PUBLIC_SUPABASE_URL ||
    !process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  ) {
    logConfigError("finance");
    return json({ error: "Database not configured" }, 503);
  }
  const db = await createClient();
  const user = await getAuthUser(db);
  if (!user) return json({ error: "Unauthorized" }, 401);
  const { action } = await context.params;
  const url = new URL(request.url);
  // Generic loaders below pick the table at runtime, so they use the untyped client.
  const untyped = db as unknown as SupabaseClient;
  if (action === "context") {
    const results = await Promise.all([
      db.from("accounts").select("*").eq("user_id", user.id),
      db.from("categories").select("*").eq("user_id", user.id),
      db.from("wallets").select("*").eq("user_id", user.id),
    ] as const);
    const failedContext = results.find((r) => r.error);
    if (failedContext) {
      logServerError("finance.context", failedContext.error);
      return json({ error: "Context unavailable" }, 503);
    }
    const tags = await db.from("tags").select("id,name").eq("user_id", user.id).order("name").limit(501);
    return json({
      tags: !tags.error && (tags.data?.length ?? 0)<=500 ? tags.data : [],
      tagsAvailable: !tags.error && (tags.data?.length ?? 0)<=500,
      timezone: "Asia/Manila",
      currency: "PHP",
      today: manilaToday(),
      accounts: results[0].data?.map((account) => withVerifiedBalance(account)),
      categories: results[1].data,
      wallets: results[2].data?.map((wallet) => withVerifiedBalance(wallet)),
      integration:
        "Session-authenticated API; no external connector configured",
    });
  }
  if (action === "workspace") {
    // Only what the Plans page (installments and balance matching) shows.
    const [accounts, transactions, plans, items, payments, reconciliations] = await Promise.all([
      db.from("accounts").select("id,name,type,balance,opening_balance,revision,is_archived").eq("user_id", user.id).limit(1001),
      db.from("transactions")
        .select("id,revision,account_id,tag_ids,category_id,wallet_id,type,amount,description,date,time,bill_date,paid_date,report_month,to_account_id,attribution,personal_amount,review_status")
        .eq("user_id", user.id).limit(1001),
      db.from("installment_plans").select("id,transaction_id,reporting_basis,revision").eq("user_id", user.id).limit(1001),
      db.from("installment_balances").select("id,plan_id,sequence,bill_date,due_date,report_month,amount,paid,remaining").eq("user_id", user.id).limit(1001),
      db.from("installment_payments").select("id,item_id,transaction_id").eq("user_id", user.id).limit(1001),
      db.from("balance_reconciliations").select("id,as_of_date,reason,before_row,after_row,created_at")
        .eq("user_id", user.id).order("created_at", { ascending: false }).limit(10),
    ] as const);
    const responses = [accounts, transactions, plans, items, payments, reconciliations];
    const failedWorkspace = responses.find((r) => r.error);
    if (failedWorkspace) {
      logServerError("finance.workspace", failedWorkspace.error);
      return json({ error: "Workflow data unavailable. Check the reviewed migrations." }, 503);
    }
    if (responses.some((r) => (r.data?.length ?? 0) > 1000))
      return json({ error: "Workspace exceeds this view's limit; no partial data returned." }, 422);
    return json({
      accounts: accounts.data!.map((account) => withVerifiedBalance(account)),
      transactions: transactions.data,
      installment_plans: plans.data,
      installment_balances: items.data,
      installment_payments: payments.data,
      balance_reconciliations: reconciliations.data,
    });
  }
  if (action === "find") {
    // Search descriptions across every month; a narrow, capped result list.
    const query = z.string().trim().min(2).max(100).safeParse(url.searchParams.get("q"));
    if (!query.success) return json({ error: "Type at least 2 characters" }, 400);
    // PostgREST turns `*` into `%` in ilike, so a literal `*` becomes `_` (one character).
    const pattern = `%${query.data.replace(/[\\%_]/g, (c) => `\\${c}`).replace(/\*/g, "_")}%`;
    const { data, error } = await db
      .from("transactions")
      .select("id,date,report_month,description,amount,type,account_id")
      .eq("user_id", user.id)
      .ilike("description", pattern)
      .order("date", { ascending: false })
      .limit(51);
    if (error) {
      logServerError("finance.find", error);
      return json({ error: "Search unavailable" }, 503);
    }
    return json({ items: data.slice(0, 50).map(ledgerRow), more: data.length > 50 });
  }
  if (action === "audit") {
    const id = z.uuid().safeParse(url.searchParams.get("id"));
    if (!id.success) return json({ error: "Invalid transaction id" }, 400);
    const { data, error } = await db
      .from("financial_audit")
      .select("*")
      .eq("user_id", user.id)
      .eq("transaction_id", id.data)
      .order("id", { ascending: false })
      .limit(25);
    if (error) logServerError("finance.audit", error);
    return error
      ? json({ error: "Audit unavailable" }, 503)
      : json({ items: data });
  }
  if (action === "budgets") {
    const month = monthOnly.safeParse(url.searchParams.get("month"));
    if (!month.success) return json({ error: "Valid month required" }, 400);
    const filter = budgetFilter.optional().safeParse(url.searchParams.get("budget") ?? undefined);
    if (!filter.success) return json({ error: "budget must be a budget id or none" }, 400);
    const { data, error } = await db.rpc("budget_month_status", { p_owner: user.id, p_month: month.data, p_entries: !!filter.data });
    if (error) {
      logServerError("finance.budgets", error);
      return json({ error: "Budgets unavailable; migration may be required" }, 503);
    }
    const reply = budgetsReply(data, manilaToday(), filter.data);
    return reply ? json(reply) : json({ error: "No such budget in this month" }, 404);
  }
  if (action === "budget-choices") {
    // The entry form's "Counts in" picker: small reply, app session only.
    const month = monthOnly.safeParse(url.searchParams.get("month"));
    const id = z.uuid().optional().safeParse(url.searchParams.get("id") ?? undefined);
    if (!month.success || !id.success) return json({ error: "Valid month and entry required" }, 400);
    const [status, stored] = await Promise.all([
      db.rpc("budget_month_status", { p_owner: user.id, p_month: month.data, p_entries: !!id.data }),
      id.data ? db.from("transactions").select("id,budget_mode,budget_id").eq("user_id", user.id).eq("id", id.data).maybeSingle() : null,
    ]);
    const error = status.error ?? stored?.error;
    if (error) {
      logServerError("finance.budget-choices", error);
      return json({ error: "Budgets unavailable" }, 503);
    }
    return json(budgetChoices(status.data, stored?.data ?? null));
  }
  if (action === "search" || action === "report") {
    const month = monthOnly.safeParse(url.searchParams.get("month"));
    if (!month.success) return json({ error: "Valid month required" }, 400);
    const { data, error } = await untyped
      .from(action === "report" ? "finance_report_rows" : "transactions")
      .select("*")
      .eq("user_id", user.id)
      .eq("report_month", month.data)
      .limit(1001);
    if (error) logServerError(`finance.${action}`, error);
    if (error)
      return json(
        { error: "Ledger unavailable; migration may be required" },
        503,
      );
    if (data.length > 1000)
      return json(
        {
          error:
            "Month exceeds supported report size; no partial totals returned",
        },
        422,
      );
    const entries = data
      .map((row) => (action === "report" ? row.entry : row))
      .map((t) => ({
        ...t,
        amount: String(t.amount),
        personal_amount: String(t.personal_amount),
      })) as LedgerEntry[];
    return json(
      action === "report"
        ? monthlyReport(entries, month.data)
        : { items: entries, complete: true },
    );
  }
  return json({ error: "Unknown contract" }, 404);
}
export async function POST(
  request: Request,
  context: { params: Promise<{ action: string }> },
) {
  if (
    !process.env.NEXT_PUBLIC_SUPABASE_URL ||
    !process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  ) {
    logConfigError("finance");
    return json({ error: "Database not configured" }, 503);
  }
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin)
    return json({ error: "Origin rejected" }, 403);
  const db = await createClient();
  const user = await getAuthUser(db);
  if (!user) return json({ error: "Unauthorized" }, 401);
  const { action } = await context.params;
  if (!["preview", "commit", "retro"].includes(action))
    return json({ error: "Unknown contract" }, 404);
  const text = await request.text();
  if (text.length > 100000) return json({ error: "Request too large" }, 413);
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return json({ error: "Invalid JSON" }, 400);
  }
  if (action === "retro") {
    const parsed = z
      .object({ month: monthOnly, notes: z.string().max(5000) })
      .strict()
      .safeParse(body);
    if (!parsed.success) return json({ error: "Invalid plan" }, 400);
    const { error } = await db.from("retro_plans").upsert({
      user_id: user.id,
      ...parsed.data,
      updated_at: new Date().toISOString(),
    });
    if (error) logServerError("finance.retro", error);
    return error
      ? json({ error: "Could not save plan" }, 503)
      : json({ saved: true });
  }
  return financialOperation(action, body, request.headers.get("x-finance-preview"),
    async args => { const result = await db.rpc("commit_financial_operation", args as { request_id: string; operation: Json }); return {data: result.data, error: result.error}; },
  );
}
