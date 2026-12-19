import { isReportYear, loadYearReport } from "@/lib/finance/year-report";
import { redirect } from "next/navigation";
import { createClient, getAuthUser } from "@/lib/supabase/server";
import {
  MonthlyOverview,
  type OverviewData,
} from "@/components/dashboard/monthly-overview";
import {
  entrySchema,
  manilaToday,
  monthOnly,
  decimal,
  ledgerRow,
  type LedgerEntry,
} from "@/lib/finance/core";
import type { HistoryRow } from "@/lib/finance/budget";
import { isMissingTable } from "@/lib/finance/records";
import { netWorth } from "@/lib/finance/net-worth";
import { withVerifiedBalance } from "@/lib/finance/balances";
import { shiftMonth } from "@/lib/finance/monthly-navigation";
import { totalCentavos } from "@/lib/finance/today";
import { quickLookSince } from "@/lib/finance/quick-look";
import { loadAllPages } from "@/lib/finance/paged";

type Db = Awaited<ReturnType<typeof createClient>>;
/** Rows per month above which the pace is skipped rather than shown from a partial total. */
const HISTORY_ROW_CAP = 1000;

/** Rows for the three months of budget ideas above which ideas are skipped. */
const IDEAS_ROW_CAP = 5000;
/** Entries (or report rows) in one month above which the month view shows an error, not partial totals. */
const MONTH_ROW_CEILING = 5000;

/** Tag ids and amounts of expense report rows (no collections) in `months`, for the
 * Budget page's ideas. Paged, capped. Fails soft: null on any error or at the cap. */
async function tagHistory(db: Db, userId: string, months: string[]): Promise<HistoryRow[] | null> {
  try {
    const result = await loadAllPages((from, to) => db.from("finance_report_rows")
      .select("report_month,tag_ids:entry->tag_ids,amount:entry->>amount")
      .eq("user_id", userId)
      .in("report_month", months)
      .eq("entry->>type", "expense")
      .neq("entry->>report_kind", "collection")
      .order("report_month").order("entry->>id")
      .range(from, to), IDEAS_ROW_CAP);
    if (result.status !== "ok") return null;
    return result.rows.map(row => ({
      report_month: String(row.report_month),
      tag_ids: Array.isArray(row.tag_ids) ? (row.tag_ids as unknown[]).map(String) : [],
      amount: String(row.amount),
    }));
  } catch {
    return null;
  }
}

/** Expense totals (centavos) for the three months before `month`, for the "usual pace"
 * line. Fetches only the amount of expense report rows (no collections). Fails soft:
 * null on any error or when a month reaches the row cap. */
async function spendingHistory(db: Db, userId: string, month: string, currentMonth: string): Promise<number[] | null> {
  // Only finished months count as "usual": never the current (unfinished) month or later.
  const months = [3, 2, 1].map(back => shiftMonth(month, -back)).filter(previous => previous < currentMonth);
  if (!months.length) return null;
  try {
    const results = await Promise.all(months.map(previous => db.from("finance_report_rows")
      .select("amount:entry->>amount")
      .eq("user_id", userId)
      .eq("report_month", previous)
      .eq("entry->>type", "expense")
      .neq("entry->>report_kind", "collection")
      .limit(HISTORY_ROW_CAP)));
    if (results.some(result => result.error || !result.data || result.data.length >= HISTORY_ROW_CAP)) return null;
    return results.map(result => totalCentavos((result.data ?? []).map(row => String(row.amount))));
  } catch {
    return null;
  }
}

type DashboardRpcRow = {
  id: string;
  revision: number;
  account_id: string;
  tag_ids: string[] | null;
  category_id: string | null;
  wallet_id: string | null;
  type: string;
  amount: string;
  description: string | null;
  date: string;
  time: string | null;
  bill_date: string | null;
  paid_date: string | null;
  report_month: string;
  to_account_id: string | null;
  attribution: string;
  personal_amount: string;
  review_status: string;
};

type DashboardRpcPayload = {
  transactions: DashboardRpcRow[];
  tx_overflow: boolean;
  collection_ids: string[];
  billing_plan_tx_ids: string[];
  installment_entries: LedgerEntry[];
  inst_overflow: boolean;
  categories: { id: string; name: string; type: "income" | "expense" }[];
  tag_budgets: { tag_id: string; amount: string }[];
  tags: { id: string; name: string }[];
  accounts: { id: string; name: string; balance: number | string | null; opening_balance: number | string | null; is_archived: boolean | null }[];
  upcoming_recurring: { id: string; description: string | null; amount: string; next_date: string; type: string }[];
  upcoming_installments: { id: string; due_date: string; remaining: string }[];
  needs_look: number;
  display_name: string | null;
  spending_history: number[] | null;
  ideas_history: HistoryRow[] | null;
};

const isMissingRpc = (error: { code?: string } | null | undefined) =>
  !!error && (error.code === "PGRST202" || error.code === "42883");

function parseLedgerRow(t: {
  id: string; revision: number; account_id: string; tag_ids: string[] | null; category_id: string | null;
  wallet_id: string | null; type: string; amount: number | string; description: string | null; date: string;
  time: string | null; bill_date: string | null; paid_date: string | null; report_month: string;
  to_account_id: string | null; attribution: string; personal_amount: number | string; review_status: string;
}): LedgerEntry {
  return {
    ...entrySchema.parse({
      account_id: t.account_id,
      tag_ids: t.tag_ids ?? undefined,
      category_id: t.category_id,
      wallet_id: t.wallet_id,
      type: t.type,
      amount: String(t.amount),
      description: t.description || "Transaction",
      date: t.date,
      time: t.time ?? null,
      bill_date: t.bill_date,
      paid_date: t.paid_date,
      report_month: t.report_month,
      to_account_id: t.to_account_id,
      attribution: t.attribution,
      personal_amount: String(t.personal_amount),
      review_status: t.review_status,
    }),
    // Kept empty when there's no name, so an edit never saves the placeholder.
    description: t.description ?? "",
    id: t.id,
    revision: t.revision,
  } as LedgerEntry;
}

export default async function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<{ year?: string; month?: string; view?: string; filter?: string }>;
}) {
  const query = await searchParams;
  const year = isReportYear(query.year) && (!query.view || query.view === "overview") ? query.year : undefined;
  const month = monthOnly.safeParse(query.month).success
    ? query.month!
    : manilaToday().slice(0, 7);
  if (query.view === "reflection") redirect(`/dashboard/reports?month=${month}`);
  // Today-only extras (pace history, greeting name) load only for the Today view,
  // and the Budget page's three-month history only for Budget.
  const todayView = !year && (!query.view || query.view === "overview");
  const budgetView = !year && query.view === "analysis";
  const ideaMonths = [1, 2, 3].map(back => shiftMonth(month, -back));
  const data: OverviewData = {
    entries: [],
    categories: [],
    accounts: [],
    loadedAt: new Date().toISOString(),
  };
  data.now = data.loadedAt;
  data.today = manilaToday();
  try {
    const db = await createClient();
    const user = await getAuthUser(db);
    if (!user) throw new Error("Sign in to load your overview.");
    if (year) {
      // Fast single-round-trip RPC path: returns month rows once and aggregates
    // 3-month pace & budget-idea histories in SQL. Falls back to individual
    // queries if the migration hasn't been applied yet.
    const rpcView = todayView ? "overview" : budgetView ? "analysis" : "transactions";
    const rpc = await db.rpc("dashboard_month_payload", {
      p_month: month,
      p_today: data.today!,
      p_view: rpcView,
    });
    if (!rpc.error && rpc.data && typeof rpc.data === "object") {
      const p = rpc.data as unknown as DashboardRpcPayload;
      if (p.tx_overflow || p.inst_overflow)
        throw new Error(
          "This month has too many transactions to show here, so we’re not showing partial totals.",
        );
      if (p.accounts.length > 1000)
        throw new Error("Too many accounts to show here, so we’re not showing a partial net worth.");
      const parsedEntries = p.transactions.map(parseLedgerRow);
      const collectionIds = new Set(p.collection_ids ?? []);
      const billingPlanIds = new Set(p.billing_plan_tx_ids ?? []);
      data.entries = parsedEntries;
      data.reportEntries = [
        ...parsedEntries
          .filter((e) => !billingPlanIds.has(e.id))
          .map((e) => ({
            ...e,
            report_kind: (collectionIds.has(e.id) ? "collection" : "transaction") as LedgerEntry["report_kind"],
          })),
        ...(p.installment_entries ?? []),
      ];
      data.transactionCategories = p.categories;
      data.categories = p.categories.filter(c => c.type === "expense").map((c) => ({ ...c, amount: decimal(0) }));
      data.tagBudgets = p.tag_budgets.length > 500 ? [] : p.tag_budgets;
      data.budgetsStatus = "ok";
      data.budgetLoaded = budgetView;
      data.ideasHistory = budgetView ? (p.ideas_history ?? []) : null;
      data.ideaMonths = ideaMonths;
      data.accounts = p.accounts.map(({ id, name }) => ({ id, name }));
      data.netWorth = netWorth(p.accounts.map((account) => ({ ...withVerifiedBalance(account), is_archived: !!account.is_archived })));
      data.needsLook = p.needs_look ?? 0;
      data.tags = p.tags.length > 500 ? [] : p.tags;
      data.tagsAvailable = p.tags.length <= 500;
      data.todayLoaded = todayView;
      data.displayName = p.display_name?.trim().split(/\s+/)[0] || null;
      data.spendingHistory = todayView && month <= data.today!.slice(0, 7) ? p.spending_history : null;
      data.upcoming = [
        ...(p.upcoming_recurring ?? []).map((c) => ({
          id: c.id,
          description: c.description || "Scheduled item",
          amount: String(c.amount),
          next_date: c.next_date,
          type: c.type,
        })),
        ...(p.upcoming_installments ?? []).flatMap((item) => item.id && item.due_date ? [{
          id: item.id,
          description: "Card installment",
          amount: String(item.remaining),
          next_date: item.due_date,
          type: "expense",
          kind: "installment" as const,
        }] : []),
      ]
        .sort((a, b) => a.next_date.localeCompare(b.next_date))
        .slice(0, 4);
      if (!data.tagsAvailable) data.partial = "Tags could not load. Please try again shortly.";
      return <MonthlyOverview year={year} key={year ?? month} view={["overview", "transactions", "analysis", "reflection"].includes(query.view ?? "") ? query.view : "overview"} month={month} data={data} />;
    }
    if (rpc.error && !isMissingRpc(rpc.error))
      throw new Error("Your transactions couldn’t load. Please try again in a moment.");

    const [categories, accounts, rows, recent, tags] = await Promise.all([
        db.from("categories").select("id,name,type").eq("user_id", user.id),
        db.from("accounts").select("id,name").eq("user_id", user.id).limit(1001),
        loadYearReport(async offset => {
          const result = await db.from("finance_report_rows")
            .select("entry", { count: offset === 0 ? "exact" : undefined })
            .eq("user_id", user.id).gte("report_month", `${year}-01`).lte("report_month", `${year}-12`)
            .order("report_month").order("entry->>id").range(offset, offset + 999);
          return { rows: (result.data ?? []).map(row => row.entry) as LedgerEntry[], count: result.count, error: !!result.error };
        }),
        db.from("transactions").select("id,revision,account_id,tag_ids,category_id,wallet_id,type,amount,description,date,time,bill_date,paid_date,report_month,to_account_id,attribution,personal_amount,review_status").eq("user_id", user.id)
          .gte("report_month", `${year}-01`).lte("report_month", `${year}-12`)
          .order("date", { ascending: false }).order("time", { ascending: false, nullsFirst: false }).order("id").limit(5),
        db.from("tags").select("id,name").eq("user_id", user.id).limit(501),
      ]);
      if (recent.error || categories.error || accounts.error || !accounts.data || accounts.data.length > 1000) throw new Error("The yearly overview could not load completely.");
      data.transactionCategories = categories.data ?? [];
      data.reportEntries = rows;
      data.entries = (recent.data ?? []).map(ledgerRow) as LedgerEntry[];
      data.tags = !tags.error && (tags.data?.length ?? 0) <= 500 ? tags.data ?? [] : [];
      data.tagsAvailable = !tags.error && (tags.data?.length ?? 0) <= 500;
      data.accounts = accounts.data.map(({ id, name }) => ({ id, name }));
      return <MonthlyOverview key={year} year={year} month={month} data={data} />;
    }

    // Fast single-round-trip RPC path: returns month rows once and aggregates
    // 3-month pace & budget-idea histories in SQL. Falls back to individual
    // queries if the migration hasn't been applied yet.
    const rpcView = todayView ? "overview" : budgetView ? "analysis" : "transactions";
    const rpc = await db.rpc("dashboard_month_payload", {
      p_month: month,
      p_today: data.today!,
      p_view: rpcView,
    });
    if (!rpc.error && rpc.data && typeof rpc.data === "object") {
      const p = rpc.data as unknown as DashboardRpcPayload;
      if (p.tx_overflow || p.inst_overflow)
        throw new Error(
          "This month has too many transactions to show here, so we’re not showing partial totals.",
        );
      if (p.accounts.length > 1000)
        throw new Error("Too many accounts to show here, so we’re not showing a partial net worth.");
      const parsedEntries = p.transactions.map(parseLedgerRow);
      const collectionIds = new Set(p.collection_ids ?? []);
      const billingPlanIds = new Set(p.billing_plan_tx_ids ?? []);
      data.entries = parsedEntries;
      data.reportEntries = [
        ...parsedEntries
          .filter((e) => !billingPlanIds.has(e.id))
          .map((e) => ({
            ...e,
            report_kind: (collectionIds.has(e.id) ? "collection" : "transaction") as LedgerEntry["report_kind"],
          })),
        ...(p.installment_entries ?? []),
      ];
      data.transactionCategories = p.categories;
      data.categories = p.categories.filter(c => c.type === "expense").map((c) => ({ ...c, amount: decimal(0) }));
      data.tagBudgets = p.tag_budgets.length > 500 ? [] : p.tag_budgets;
      data.budgetsStatus = "ok";
      data.budgetLoaded = budgetView;
      data.ideasHistory = budgetView ? (p.ideas_history ?? []) : null;
      data.ideaMonths = ideaMonths;
      data.accounts = p.accounts.map(({ id, name }) => ({ id, name }));
      data.netWorth = netWorth(p.accounts.map((account) => ({ ...withVerifiedBalance(account), is_archived: !!account.is_archived })));
      data.needsLook = p.needs_look ?? 0;
      data.tags = p.tags.length > 500 ? [] : p.tags;
      data.tagsAvailable = p.tags.length <= 500;
      data.todayLoaded = todayView;
      data.displayName = p.display_name?.trim().split(/\s+/)[0] || null;
      data.spendingHistory = todayView && month <= data.today!.slice(0, 7) ? p.spending_history : null;
      data.upcoming = [
        ...(p.upcoming_recurring ?? []).map((c) => ({
          id: c.id,
          description: c.description || "Scheduled item",
          amount: String(c.amount),
          next_date: c.next_date,
          type: c.type,
        })),
        ...(p.upcoming_installments ?? []).flatMap((item) => item.id && item.due_date ? [{
          id: item.id,
          description: "Card installment",
          amount: String(item.remaining),
          next_date: item.due_date,
          type: "expense",
          kind: "installment" as const,
        }] : []),
      ]
        .sort((a, b) => a.next_date.localeCompare(b.next_date))
        .slice(0, 4);
      if (!data.tagsAvailable) data.partial = "Tags could not load. Please try again shortly.";
      return <MonthlyOverview year={year} key={year ?? month} view={["overview", "transactions", "analysis", "reflection"].includes(query.view ?? "") ? query.view : "overview"} month={month} data={data} />;
    }
    if (rpc.error && !isMissingRpc(rpc.error))
      throw new Error("Your transactions couldn’t load. Please try again in a moment.");

    const [
      transactions,
      categories,
      tagBudgets,
      commitments,
      accounts,
      reporting,
      installments,
      tags,
      quickInbox,
      smsInbox,
      pendingAll,
      profile,
      history,
      ideasHistory,
    ] = await Promise.all([
      // The month's entries and report rows load in pages of 1,000 (the API's per-request
      // cap) with a stable order, so a busy month is never silently cut off.
      loadAllPages((from, to) => db
        .from("transactions")
        .select("id,revision,account_id,tag_ids,category_id,wallet_id,type,amount,description,date,time,bill_date,paid_date,report_month,to_account_id,attribution,personal_amount,review_status")
        .eq("user_id", user.id)
        .eq("report_month", month)
        .order("date", { ascending: false })
        .order("id")
        .range(from, to), MONTH_ROW_CEILING),
      db
        .from("categories")
        .select("id,name,type")
        .eq("user_id", user.id),
      // Fails soft: before the tag budgets migration the table doesn't exist yet.
      db.from("tag_budgets").select("tag_id,amount").eq("user_id", user.id).limit(501),
      db
        .from("recurring_transactions")
        .select("id,description,amount,next_date,type")
        .eq("user_id", user.id)
        .eq("is_active", true)
        .gte("next_date", manilaToday())
        .order("next_date")
        .limit(4),
      db.from("accounts").select("id,name,balance,opening_balance,is_archived").eq("user_id", user.id).limit(1001),
      loadAllPages((from, to) => db
        .from("finance_report_rows")
        .select("entry")
        .eq("user_id", user.id)
        .eq("report_month", month)
        .order("entry->>id")
        .range(from, to), MONTH_ROW_CEILING),
      db
        .from("installment_balances")
        .select("id,due_date,remaining")
        .eq("user_id", user.id)
        .gt("remaining", 0)
        .gte("due_date", manilaToday())
        .order("due_date")
        .limit(4),
      db.from("tags").select("id,name").eq("user_id", user.id).order("name").limit(501),
      // Head-only counts for Quick look (same sources as its queue); either inbox may not be activated.
      db.from("quick_log_inbox").select("id", { count: "exact", head: true }).eq("user_id", user.id).eq("state", "needs_review"),
      db.from("card_sms_inbox").select("id", { count: "exact", head: true }).eq("user_id", user.id).eq("state", "needs_review"),
      db.from("transactions").select("id", { count: "exact", head: true }).eq("user_id", user.id).eq("review_status", "pending").gte("date", quickLookSince(data.today!)),
      // Today: greeting name and the "usual pace" comparison. Both are optional.
      todayView ? db.from("profiles").select("display_name").eq("id", user.id).maybeSingle() : null,
      todayView && month <= data.today!.slice(0, 7) ? spendingHistory(db, user.id, month, data.today!.slice(0, 7)) : null,
      budgetView ? tagHistory(db, user.id, ideaMonths) : null,
    ]);
    if (
      reporting.status === "error" ||
      transactions.status === "error" ||
      categories.error ||
      accounts.error
    )
      throw new Error(
        "Your transactions couldn’t load. Please try again in a moment.",
      );
    if (transactions.status !== "ok" || reporting.status !== "ok")
      throw new Error(
        "This month has too many transactions to show here, so we’re not showing partial totals.",
      );
    if (accounts.data.length > 1000) throw new Error("Too many accounts to show here, so we’re not showing a partial net worth.");
    data.entries = transactions.rows.map(parseLedgerRow);
    data.transactionCategories = categories.data;
    data.categories = categories.data.filter(c => c.type === "expense").map((c) => ({ ...c, amount: decimal(0) }));
    // Tag budgets fail soft to "no budgets"; the Budget page explains a missing table.
    data.tagBudgets = tagBudgets.error || (tagBudgets.data?.length ?? 0) > 500 ? [] : (tagBudgets.data ?? []).map(b => ({ tag_id: b.tag_id, amount: String(b.amount) }));
    data.budgetsStatus = !tagBudgets.error ? "ok" : isMissingTable(tagBudgets.error) ? "missing" : "error";
    data.budgetLoaded = budgetView;
    data.ideasHistory = ideasHistory;
    data.ideaMonths = ideaMonths;
    data.reportEntries = reporting.rows.map((r) => r.entry) as unknown as LedgerEntry[];
    data.accounts = accounts.data.map(({ id, name }) => ({ id, name }));
    data.netWorth = netWorth(accounts.data.map((account) => ({ ...withVerifiedBalance(account), is_archived: !!account.is_archived })));
    // Quick look skips a source that fails to load, so the count does too.
    data.needsLook = [pendingAll, quickInbox, smsInbox].reduce((sum, result) => sum + (result.error ? 0 : result.count ?? 0), 0);
    data.tags = tags.error || (tags.data?.length ?? 0)>500 ? [] : tags.data ?? [];
    data.tagsAvailable = !tags.error && (tags.data?.length ?? 0)<=500;
    data.todayLoaded = todayView;
    data.displayName = !profile || profile.error ? null : profile.data?.display_name?.trim().split(/\s+/)[0] || null;
    data.spendingHistory = history;
    // Coming up: recurring bills and paydays merged by date with card installment dues.
    data.upcoming = [
      ...(commitments.data ?? []).map((c) => ({
        id: c.id,
        description: c.description || "Scheduled item",
        amount: String(c.amount),
        next_date: c.next_date,
        type: c.type,
      })),
      ...(installments.data ?? []).flatMap((item) => item.id && item.due_date ? [{
        id: item.id,
        description: "Card installment",
        amount: String(item.remaining),
        next_date: item.due_date,
        type: "expense",
        kind: "installment" as const,
      }] : []),
    ]
      .sort((a, b) => a.next_date.localeCompare(b.next_date))
      .slice(0, 4);
    if (commitments.error || installments.error)
      data.partial =
        "Your spending loaded, but upcoming bills couldn’t. That part may be incomplete.";
    if (!data.tagsAvailable) data.partial = [data.partial, "Tags could not load. Please try again shortly."].filter(Boolean).join(" ");
  } catch (error) {
    data.error =
      error instanceof Error ? error.message : "Could not load overview.";
  }
  return <MonthlyOverview year={year} key={year ?? month} view={["overview", "transactions", "analysis", "reflection"].includes(query.view ?? "") ? query.view : "overview"} month={month} data={data} />;
}
