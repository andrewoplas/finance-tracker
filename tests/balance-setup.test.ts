import assert from 'node:assert/strict';
import test from 'node:test';
import { accountKind, movementAfter, toCents, balanceInput, balanceOperation, balanceWords, cardMonths, observedBalance, plainSaveError, saveSummary } from '../lib/finance/balance-setup';
import { operationSchema } from '../lib/finance/contracts';
import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';

const peso = (cents: number) => `₱${(cents / 100).toFixed(2)}`;

test('typed balances become exact decimal strings; zero and negatives are allowed', () => {
  assert.equal(balanceInput('₱18,450.00'), '18450.00');
  assert.equal(balanceInput(' 1250.5 '), '1250.5');
  assert.equal(balanceInput('0'), '0');
  assert.equal(balanceInput('0.00'), '0');
  assert.equal(balanceInput('-1,200'), '-1200');
  assert.equal(balanceInput('-₱0'), '0');
  for (const bad of ['', 'abc', '1.234', '01', '--5', '1e5', '₱']) assert.equal(balanceInput(bad), null, bad);
});

test('what you owe on a card is recorded as a negative balance; other accounts keep their sign', () => {
  assert.equal(observedBalance('5,000', 'credit-card'), '-5000');
  assert.equal(observedBalance('0', 'credit-card'), '0');
  // A card you've overpaid: typing a negative "owe" amount is a positive (credit) balance.
  assert.equal(observedBalance('-300', 'credit-card'), '300');
  assert.equal(observedBalance('18450.75', 'bank'), '18450.75');
  assert.equal(observedBalance('-200', 'cash'), '-200');
  assert.equal(observedBalance('x', 'credit-card'), null);
});

test('the balance operation is the audited reconcile_balance, valid against the contract', () => {
  const op = balanceOperation({ id: '10000000-0000-4000-8000-000000000001', revision: 4 }, '-5000', '2026-12-08', '');
  assert.deepEqual(op, { action: 'reconcile_balance', id: '10000000-0000-4000-8000-000000000001', target_type: 'account', expected_revision: 4, as_of_date: '2026-12-08', observed_balance: '-5000', reason: 'Starting balance' });
  assert.equal(operationSchema.safeParse(op).success, true);
  assert.equal((balanceOperation({ id: op.id, revision: 1 }, '0', '2026-12-08', ' Statement Nov ', 'Checked against my bank') as { reason: string }).reason, 'Statement Nov');
  assert.equal((balanceOperation({ id: op.id, revision: 1 }, '0', '2026-12-08', 'ok', 'Checked against my bank') as { reason: string }).reason, 'Checked against my bank');
});

test('balance words: cards say owed, unknown stays unknown', () => {
  assert.equal(balanceWords('-12500.5', 'credit-card', peso), '₱12500.50 owed');
  assert.equal(balanceWords('300', 'credit-card', peso), '₱300.00 credit');
  assert.equal(balanceWords('0', 'credit-card', peso), 'Nothing owed');
  assert.equal(balanceWords('48250.75', 'bank', peso), '₱48250.75');
  assert.equal(balanceWords('-20', 'cash', peso), '−₱20.00');
  assert.equal(balanceWords(null, 'bank', peso), null);
  assert.deepEqual(accountKind('savings'), { icon: 'Plant', label: 'savings' });
});

test('save results are reported plainly, including partial success', () => {
  assert.equal(saveSummary(2, []), '2 saved.');
  assert.equal(saveSummary(2, [{ name: 'Cash', reason: plainSaveError('Balance changed: refresh before reconciling') }]),
    '2 saved, 1 couldn’t be saved: Cash (it changed somewhere else, so refresh and try again).');
  assert.equal(saveSummary(0, [{ name: 'Card', reason: plainSaveError('Failed to fetch') }]), '1 couldn’t be saved: Card (couldn’t reach the server, so check your connection and try again).');
  assert.equal(plainSaveError('Account unavailable'), 'that account isn’t available anymore');
});

test('card month: purchases, installments billed and payments per card', () => {
  const card = { id: 'c1', name: 'RCBC' }, other = { id: 'c2', name: 'Zed' };
  const rows = [
    { account_id: 'c1', to_account_id: null, type: 'expense', amount: '1000.10', report_kind: 'transaction' },
    { account_id: 'c1', to_account_id: null, type: 'expense', amount: '250', report_kind: 'installment' },
    { account_id: 'bank', to_account_id: 'c1', type: 'transfer', amount: '500', report_kind: 'transaction' },
    { account_id: 'c1', to_account_id: null, type: 'income', amount: '20', report_kind: 'transaction' },
    { account_id: 'bank', to_account_id: null, type: 'expense', amount: '999', report_kind: 'transaction' },
  ];
  assert.deepEqual(cardMonths(rows, [card, other]), [
    { id: 'c1', name: 'RCBC', purchases: 100010, installments: 25000, payments: 52000 },
    { id: 'c2', name: 'Zed', purchases: 0, installments: 0, payments: 0 },
  ]);
});

test('setting a card balance from "what you owe" stores a negative balance and adds no income or spending', async () => {
  const owner = '10000000-0000-4000-8000-000000000001', card = '20000000-0000-4000-8000-000000000002', bank = '20000000-0000-4000-8000-000000000001';
  const db = new PGlite();
  try {
    await db.exec(`create schema auth;create table auth.users(id uuid primary key,raw_user_meta_data jsonb);create role authenticated;create function auth.uid() returns uuid language sql as $$select nullif(current_setting('test.uid',true),'')::uuid$$;`);
    for (const name of ['001_initial_schema', '002_add_wallets', '003_ledger_integrity', '004_financial_operations', '005_rebuildable_balances', '006_financial_workflows', '007_history_only_import'])
      await db.exec(await readFile(`supabase/migrations/${name}.sql`, 'utf8'));
    await db.exec(`insert into auth.users values('${owner}','{}');select set_config('test.uid','${owner}',false);insert into accounts(id,user_id,name,type,balance) values('${bank}','${owner}','Bank','bank',1000),('${card}','${owner}','Card','credit-card',0);`);
    const run = async (operation: unknown) => (await db.query<{ result: unknown }>('select commit_financial_operation($1,$2::jsonb) as result', [randomUUID(), JSON.stringify(operation)])).rows[0].result;
    const row = async (sql: string) => (await db.query<Record<string, string>>(sql)).rows[0];
    // A purchase already logged on the card today.
    await run({ action: 'create', entries: [{ account_id: card, category_id: null, wallet_id: null, type: 'expense', amount: '1200', description: 'Groceries', date: '2026-12-08', report_month: '2026-12', attribution: 'personal', personal_amount: '0', review_status: 'reviewed', to_account_id: null }] });
    const before = await row(`select count(*)::text as n, coalesce(sum(amount),0)::text as total from transactions`);
    const revision = Number((await row(`select revision::text from accounts where id='${card}'`)).revision);
    await run(balanceOperation({ id: card, revision }, observedBalance('5,000', 'credit-card')!, '2026-12-08', ''));
    const after = await row(`select balance::text, opening_balance::text from accounts where id='${card}'`);
    assert.equal(after.balance, '-5000.00');
    // The starting point is worked out from what's already logged: -5000 + 1200 spent = -3800.
    assert.equal(after.opening_balance, '-3800.00');
    assert.deepEqual(await row(`select count(*)::text as n, coalesce(sum(amount),0)::text as total from transactions`), before);
    assert.equal((await row(`select reason from balance_reconciliations where target_id='${card}' and source='reconciliation'`)).reason, 'Starting balance');
    // A second save with the old revision is refused instead of overwriting.
    await assert.rejects(() => run(balanceOperation({ id: card, revision }, '-10', '2026-12-08', '')), /Balance changed/);
  } finally {
    await db.close();
  }
});

test('entries after the as-of date move the balance the way the database rebuilds it', () => {
  const acct = 'a1';
  const rows = [
    { type: 'expense', amount: '100.25', account_id: acct, to_account_id: null },
    { type: 'income', amount: '1000', account_id: acct, to_account_id: null },
    { type: 'transfer', amount: '300', account_id: acct, to_account_id: 'b2' },
    { type: 'transfer', amount: '50', account_id: 'b2', to_account_id: acct },
    { type: 'expense', amount: '999', account_id: 'b2', to_account_id: null },
  ];
  assert.equal(movementAfter(rows, acct), 64975);
  assert.equal(toCents('-12500.5'), -1250050);
  assert.equal(toCents(48250.75), 4825075);
  assert.equal(toCents(null), null);
  assert.equal(toCents('abc'), null);
});
