import assert from 'node:assert/strict';
import test from 'node:test';
import { budgetIdeas, budgetState, budgetSummary, dailyAllowance, monthlyLimits, pesoInput, roundUpToHundred, spentByCategory, spentByTag } from '../lib/finance/budget';

const food = 'food', fun = 'fun';
const row = (over: Record<string, unknown>) => ({ type: 'expense' as const, category_id: food, amount: '100.10', report_month: '2026-12', reversed_at: null, report_kind: 'transaction' as const, ...over });

test('spent counts report-month expenses only, in exact centavos', () => {
  const spent = spentByCategory([
    row({}), row({ amount: '0.20' }),
    row({ report_kind: 'installment', amount: '50' }),
    row({ report_month: '2026-11' }),
    row({ reversed_at: '2026-12-02' }),
    row({ report_kind: 'collection' }),
    row({ type: 'income' }),
    row({ category_id: null }),
    row({ category_id: fun, amount: '5' }),
  ] as never, '2026-12');
  assert.deepEqual([...spent], [[food, 15030], [fun, 500]]);
});

test('monthly limits ignore other periods and budgets that start later', () => {
  const limits = monthlyLimits([
    { category_id: food, amount: 5000, period: 'monthly', start_date: null },
    { category_id: food, amount: '0.50', period: 'monthly', start_date: '2026-12-01' },
    { category_id: food, amount: 999, period: 'weekly', start_date: null },
    { category_id: fun, amount: 100, period: 'monthly', start_date: '2027-01-01' },
  ], '2026-12');
  assert.deepEqual([...limits], [[food, 500050]]);
});

const tags = [{ id: 'food', name: 'Food' }, { id: 'ride', name: 'Transportation' }, { id: 'gift', name: 'Gift' }, { id: 'subs', name: 'Subscriptions' }];
const tagged = (amount: string, tag_ids: string[], over: Record<string, unknown> = {}) =>
  ({ type: 'expense' as const, tag_ids, amount, report_month: '2026-12', reversed_at: null, report_kind: 'transaction' as const, ...over });

test('budget state: green under 80%, careful from 80%, paid only when exactly at the limit, then over', () => {
  assert.equal(budgetState(0, 100000), 'ok');
  assert.equal(budgetState(79999, 100000), 'ok');
  assert.equal(budgetState(80000, 100000), 'careful');
  assert.equal(budgetState(99999, 100000), 'careful');
  assert.equal(budgetState(100000, 100000), 'paid');
  assert.equal(budgetState(100001, 100000), 'over');
});

test('spending by tag counts a several-tag entry toward each tag, skipping collections, other months and income', () => {
  const spent = spentByTag([
    tagged('100.10', ['food']), tagged('0.20', ['food', 'ride']), tagged('5', ['food', 'food']),
    tagged('50', ['food'], { report_kind: 'installment' }),
    tagged('999', ['food'], { report_kind: 'collection' }), tagged('999', ['food'], { report_month: '2026-11' }),
    tagged('999', ['food'], { type: 'income' }), tagged('999', ['food'], { reversed_at: '2026-12-02' }),
  ] as never, '2026-12');
  assert.deepEqual([...spent], [['food', 15530], ['ride', 20]]);
});

test('budget summary counts each entry once in the total and splits out spending with no budgeted tag', () => {
  const summary = budgetSummary([
    tagged('100', ['food', 'ride']), // both budgeted: once in the total, toward each line
    tagged('40', ['food', 'gift']), // one budgeted tag is enough
    tagged('25.50', ['gift']), // tagged but no budget
    tagged('10', []), // no tag
    tagged('7', ['deleted-tag']), // unknown tag counts as no tag
  ] as never, '2026-12', [
    { tag_id: 'food', amount: '140' }, { tag_id: 'ride', amount: '50.00' }, { tag_id: 'deleted-tag', amount: '1' },
  ], tags);
  assert.deepEqual(summary.lines.map(l => [l.name, l.spent, l.limit, l.state]), [['Food', 14000, 14000, 'paid'], ['Transportation', 10000, 5000, 'over']]);
  assert.equal(summary.planned, 19000);
  assert.equal(summary.spent, 14000);
  assert.equal(summary.left, 5000);
  assert.deepEqual(summary.outside, { total: 4250, count: 3, untaggedTotal: 1700, untaggedCount: 2 });
});

test('daily allowance divides what is left by the days left including today, rounded down to whole pesos', () => {
  // ₱16,815 left on Dec 8 → 24 days → ₱700.625 → ₱700
  assert.deepEqual(dailyAllowance({ planned: 3200000, spent: 1518500, today: '2026-12-08' }), { left: 1681500, daysLeft: 24, perDay: 70000 });
  assert.deepEqual(dailyAllowance({ planned: 100000, spent: 100050, today: '2026-02-28' }), { left: -50, daysLeft: 1, perDay: 0 });
  assert.equal(dailyAllowance({ planned: 99, spent: 0, today: '2026-12-31' }).perDay, 0);
});

test('rounding up to ₱100 has a ₱100 floor', () => {
  assert.equal(roundUpToHundred(0), 10000);
  assert.equal(roundUpToHundred(127000), 130000);
  assert.equal(roundUpToHundred(130000), 130000);
  assert.equal(roundUpToHundred(130001), 140000);
});

test('ideas suggest budgets from three-month averages and raises for budgets that keep going over', () => {
  const months = ['2026-11', '2026-10', '2026-09'];
  const h = (report_month: string, tag_ids: string[] | null, amount: string) => ({ report_month, tag_ids, amount });
  const { ideas, raises } = budgetIdeas({
    entries: [tagged('5000', ['gift']), tagged('10', ['food'])] as never,
    month: '2026-12',
    history: [
      h('2026-11', ['ride'], '300'), h('2026-10', ['ride'], '0.01'),
      h('2026-11', ['subs'], '1300'), h('2026-10', ['subs'], '1300'), h('2026-09', ['subs'], '1210'),
      h('2026-11', ['food'], '9000'), h('2026-08', ['ride'], '99999'), h('2026-11', null, '50'),
    ],
    historyMonths: months,
    budgets: [{ tag_id: 'food', amount: '8000' }, { tag_id: 'subs', amount: '1200' }],
    tags,
  });
  // Gift: no history, so this month's ₱5,000. Transportation: (300.01)/3 = 100.0033 → ₱200.
  assert.deepEqual(ideas.map(i => [i.name, i.suggested, i.thisMonth, i.average]), [['Gift', 500000, 500000, 0], ['Transportation', 20000, 0, 10000]]);
  // Subscriptions over in 3 of 3 months: average ₱1,270 → raise to ₱1,300. Food over once only.
  assert.deepEqual(raises.map(r => [r.name, r.suggested, r.average, r.overMonths]), [['Subscriptions', 130000, 127000, 3]]);
  assert.equal(budgetIdeas({ entries: [], month: '2026-12', history: [], historyMonths: months, budgets: [], tags, max: 3 }).ideas.length, 0);
});

test('typed amounts become exact decimal strings', () => {
  assert.equal(pesoInput('₱8,000'), '8000');
  assert.equal(pesoInput(' 1250.5 '), '1250.5');
  for (const bad of ['0', '-5', '12.345', 'abc', '', '01']) assert.equal(pesoInput(bad), null, bad);
});
