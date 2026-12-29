import { z } from 'zod';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/types/supabase';
import { amountSchema, dateOnly, monthOnly } from './core';
import { logServerError } from '@/lib/server/log-error';

/**
 * Settings-style records (accounts, categories, tags, budgets, recurring
 * schedules, profile) are written here on the server, never from the browser.
 * Amounts stay exact decimal strings end to end; Postgres casts them to numeric.
 * Every query is scoped to the signed-in owner in addition to row-level security.
 */
const id = z.uuid();
const name = z.string().trim().min(1).max(60);
const icon = z.string().trim().min(1).max(16).nullable().optional();
const signedAmount = z.string().regex(/^-?(0|[1-9]\d{0,9})(\.\d{1,2})?$/, 'Use a decimal with at most two places');
const accountType = z.enum(['cash', 'bank', 'e-wallet', 'credit-card', 'savings', 'investment']);

export const recordInput = z.discriminatedUnion('op', [
  z.object({ op: z.literal('account.create'), name, type: accountType, icon, opening_balance: signedAmount.nullable() }).strict(),
  z.object({ op: z.literal('account.update'), id, name, type: accountType, icon }).strict(),
  z.object({ op: z.literal('account.archive'), id, archived: z.boolean() }).strict(),
  z.object({ op: z.literal('account.delete'), id }).strict(),
  z.object({ op: z.literal('category.create'), name, type: z.enum(['income', 'expense']), icon }).strict(),
  z.object({ op: z.literal('category.delete'), id }).strict(),
  z.object({ op: z.literal('tag.create'), name }).strict(),
  z.object({ op: z.literal('budget.create'), category_id: id, amount: amountSchema, period: z.enum(['weekly', 'monthly', 'yearly']) }).strict(),
  z.object({ op: z.literal('budget.delete'), id }).strict(),
  // Monthly limit per tag (Budget page). One per tag: setting again changes the amount.
  z.object({ op: z.literal('tagBudget.set'), tag_id: id, amount: amountSchema }).strict(),
  z.object({ op: z.literal('tagBudget.remove'), tag_id: id }).strict(),
  // Named budgets (Budget page). Saving one with an id changes it from `from_month` on;
  // `move_start` moves the first month of one that hasn't begun.
  z.object({
    op: z.literal('spendingBudget.save'), id: id.optional(), name, amount: amountSchema, period: z.enum(['monthly', 'yearly']),
    from_month: monthOnly, move_start: z.boolean().optional(), tag_ids: z.array(id).max(50), words: z.array(z.string().trim().min(1).max(60)).max(50),
  }).strict().refine(v => v.tag_ids.length + v.words.length > 0, 'Choose a tag or type a word, so entries can be matched'),
  z.object({ op: z.literal('spendingBudget.archive'), id }).strict(),
  z.object({
    op: z.literal('recurring.create'), account_id: id, category_id: id.nullable(),
    // Recurring transfers have no destination column and would fail when posted.
    type: z.enum(['income', 'expense']),
    amount: amountSchema, description: z.string().trim().max(300).nullable(),
    frequency: z.enum(['daily', 'weekly', 'monthly', 'yearly', 'semimonthly']), next_date: dateOnly,
  }).strict().refine(v => v.type !== 'expense' || v.category_id !== null, 'Choose a category for this expense'),
  z.object({ op: z.literal('recurring.toggle'), id, active: z.boolean() }).strict(),
  z.object({ op: z.literal('recurring.delete'), id }).strict(),
  z.object({ op: z.literal('profile.update'), display_name: z.string().trim().max(80) }).strict(),
]);
export type RecordInput = z.infer<typeof recordInput>;
type Db = SupabaseClient<Database>;
export type RecordResult = { status: number; body: { saved: true; id?: string } | { error: string } };

const ok = (rowId?: string): RecordResult => ({ status: 200, body: rowId ? { saved: true, id: rowId } : { saved: true } });
const rejected = (error: string, status = 422): RecordResult => ({ status, body: { error } });

/** Confirms a referenced row belongs to the owner before linking to it. */
async function owns(db: Db, table: 'accounts' | 'categories' | 'tags', rowId: string, userId: string) {
  const { count, error } = await db.from(table).select('id', { count: 'exact', head: true }).eq('id', rowId).eq('user_id', userId);
  if (error) throw error;
  return count === 1;
}

/** Turns a Supabase write result into a response, counting affected rows. */
function written(scope: string, result: { error: { code?: string; message?: string } | null; data?: { id: string }[] | null }, failure: string): RecordResult {
  if (result.error) {
    if (result.error.code === '23505') return rejected('That name is already used');
    if (result.error.code === '23503') return rejected(failure);
    logServerError(`records.${scope}`, result.error);
    return rejected(failure);
  }
  if (result.data && result.data.length === 0) return rejected('Not found', 404);
  return ok(result.data?.[0]?.id);
}

/** True when the tag_budgets table isn't there yet (its migration hasn't been applied). */
export function isMissingTable(error: { code?: string; message?: string } | null | undefined) {
  return !!error && (error.code === '42P01' || error.code === 'PGRST205' || (/tag_budgets/.test(error.message ?? '') && /does not exist|could not find/i.test(error.message ?? '')));
}
const BUDGETS_NEED_UPDATE = 'Budgets need a one-time database update before they can be saved.';

/** Turns a budget function's result into a response. Its own messages (P0001) are written for the user. */
function called(scope: string, { error }: { error: { code?: string; message?: string } | null }, failure: string): RecordResult {
  if (!error) return ok();
  if (error.code === 'P0001' && error.message) return rejected(error.message);
  if (error.code === 'PGRST202' || error.code === '42883') return rejected(BUDGETS_NEED_UPDATE, 503);
  logServerError(`records.${scope}`, error);
  return rejected(failure);
}

export async function applyRecord(db: Db, userId: string, input: RecordInput): Promise<RecordResult> {
  switch (input.op) {
    case 'account.create':
      return written('account.create', await db.from('accounts').insert({
        user_id: userId, name: input.name, type: input.type, icon: input.icon ?? null,
        // numeric accepts the exact decimal string; the cast to number is type-only.
        balance: (input.opening_balance ?? '0') as unknown as number,
        opening_balance_unknown: input.opening_balance === null,
      }).select('id'), 'Could not create the account');
    case 'account.update':
      return written('account.update', await db.from('accounts').update({ name: input.name, type: input.type, icon: input.icon ?? null })
        .eq('id', input.id).eq('user_id', userId).select('id'), 'Could not update the account');
    case 'account.archive':
      return written('account.archive', await db.from('accounts').update({ is_archived: input.archived })
        .eq('id', input.id).eq('user_id', userId).select('id'), 'Could not update the account');
    case 'account.delete':
      return written('account.delete', await db.from('accounts').delete().eq('id', input.id).eq('user_id', userId).select('id'),
        'Could not delete. Archive accounts with history instead.');
    case 'category.create':
      return written('category.create', await db.from('categories').insert({ user_id: userId, name: input.name, type: input.type, icon: input.icon ?? null }).select('id'),
        'Could not add the category');
    case 'category.delete':
      return written('category.delete', await db.from('categories').delete().eq('id', input.id).eq('user_id', userId).select('id'),
        'Could not delete the category');
    case 'tag.create':
      return written('tag.create', await db.from('tags').insert({ user_id: userId, name: input.name }).select('id'), 'Could not save the tag');
    case 'budget.create':
      if (!await owns(db, 'categories', input.category_id, userId)) return rejected('Choose one of your categories');
      return written('budget.create', await db.from('budgets').insert({
        user_id: userId, category_id: input.category_id, period: input.period,
        amount: input.amount as unknown as number,
      }).select('id'), 'Could not create the budget');
    case 'budget.delete':
      return written('budget.delete', await db.from('budgets').delete().eq('id', input.id).eq('user_id', userId).select('id'), 'Could not delete the budget');
    case 'tagBudget.set': {
      if (!await owns(db, 'tags', input.tag_id, userId)) return rejected('Choose one of your tags');
      const result = await db.from('tag_budgets').upsert({
        user_id: userId, tag_id: input.tag_id, amount: input.amount as unknown as number,
      }, { onConflict: 'user_id,tag_id' }).select('id');
      if (isMissingTable(result.error)) return rejected(BUDGETS_NEED_UPDATE, 503);
      return written('tagBudget.set', result, 'Could not save the budget');
    }
    case 'tagBudget.remove': {
      const result = await db.from('tag_budgets').delete().eq('tag_id', input.tag_id).eq('user_id', userId).select('id');
      if (isMissingTable(result.error)) return rejected(BUDGETS_NEED_UPDATE, 503);
      return written('tagBudget.remove', result, 'Could not remove the budget');
    }
    case 'spendingBudget.save': {
      const { op, ...values } = input; void op;
      return called('spendingBudget.save', await db.rpc('save_spending_budget', { p_values: values }), 'Could not save the budget');
    }
    case 'spendingBudget.archive':
      return called('spendingBudget.archive', await db.rpc('archive_spending_budget', { p_id: input.id }), 'Could not archive the budget');
    case 'recurring.create':
      if (!await owns(db, 'accounts', input.account_id, userId)) return rejected('Choose one of your accounts');
      if (input.category_id && !await owns(db, 'categories', input.category_id, userId)) return rejected('Choose one of your categories');
      return written('recurring.create', await db.from('recurring_transactions').insert({
        user_id: userId, account_id: input.account_id, category_id: input.category_id, type: input.type,
        amount: input.amount as unknown as number, description: input.description || null,
        frequency: input.frequency, next_date: input.next_date, is_active: true,
      }).select('id'), 'Could not add the recurring transaction');
    case 'recurring.toggle':
      return written('recurring.toggle', await db.from('recurring_transactions').update({ is_active: input.active })
        .eq('id', input.id).eq('user_id', userId).select('id'), 'Could not update the schedule');
    case 'recurring.delete':
      return written('recurring.delete', await db.from('recurring_transactions').delete().eq('id', input.id).eq('user_id', userId).select('id'),
        'Could not delete the schedule');
    case 'profile.update':
      return written('profile.update', await db.from('profiles').update({ display_name: input.display_name || null })
        .eq('id', userId).select('id'), 'Could not update the profile');
  }
}
