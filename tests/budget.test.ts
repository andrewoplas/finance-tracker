import assert from 'node:assert/strict';
import test from 'node:test';
import { budgetIdeas, budgetState, median, budgetSummary, dailyAllowance, monthlyLimits, pesoInput, roundUpToHundred, spentByCategory, spentByTag } from '../lib/finance/budget';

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

const months = ['2026-11', '2026-10', '2026-09'];
const h = (report_month: string, tag_ids: string[] | null, amount: string) => ({ report_month, tag_ids, amount });
const ideasFor = (entries: unknown[], history: ReturnType<typeof h>[], budgets: { tag_id: string; amount: string }[] = []) =>
  budgetIdeas({ entries: entries as never, month: '2026-12', history, historyMonths: months, budgets, tags });

test('median ignores one big month; an even count takes the midpoint rounded up', () => {
  assert.equal(median([0, 0, 5910000]), 0);
  assert.equal(median([1300, 120000, 900]), 1300);
  assert.equal(median([100, 201]), 151);
  assert.equal(median([]), 0);
});

test('a one-off purchase does not set the budget: the typical (median) month does', () => {
  const { ideas } = ideasFor([tagged('1090', ['ride'])], [h('2026-10', ['ride'], '59000'), h('2026-11', ['ride'], '1200'), h('2026-09', ['ride'], '1500')]);
  assert.deepEqual(ideas.map(i => [i.name, i.suggested, i.typical, i.basis]), [['Transportation', 150000, 150000, 'typical']]);
  // Spike in one month, nothing in the other two: median 0, so this month so far decides.
  const spike = ideasFor([tagged('1090', ['ride'])], [h('2026-10', ['ride'], '59000')]);
  assert.deepEqual(spike.ideas.map(i => [i.suggested, i.typical, i.basis]), [[110000, 0, 'thisMonth']]);
});

test('all-zero history falls back to this month rounded up, and nothing at all gives no idea', () => {
  const { ideas } = ideasFor([tagged('5000', ['gift']), tagged('0.50', ['food'])], [h('2026-11', null, '50')]);
  assert.deepEqual(ideas.map(i => [i.name, i.suggested, i.basis]), [['Gift', 500000, 'thisMonth'], ['Food', 10000, 'thisMonth']]);
  // A single past spike with nothing this month: median 0 and nothing spent, so no idea.
  assert.equal(ideasFor([], [h('2026-09', ['gift'], '34000')]).ideas.length, 0);
});

test('two equal months set the typical month; ideas are ordered by this month, highest first', () => {
  const { ideas } = ideasFor([tagged('300', ['food']), tagged('900', ['gift'])], [
    h('2026-11', ['food'], '16350'), h('2026-10', ['food'], '16350'), h('2026-09', ['food'], '40000'),
    h('2026-11', ['ride'], '2000'), h('2026-10', ['ride'], '2000'),
  ]);
  assert.deepEqual(ideas.map(i => [i.name, i.thisMonth, i.suggested, i.typical]), [
    ['Gift', 90000, 90000, 0], ['Food', 30000, 1640000, 1635000], ['Transportation', 0, 200000, 200000],
  ]);
});

test('raises use the typical month and need at least 2 of 3 months over', () => {
  const { raises } = ideasFor([], [
    h('2026-11', ['subs'], '1300'), h('2026-10', ['subs'], '1250'), h('2026-09', ['subs'], '9000'), // over 3×, median 1,300
    h('2026-11', ['food'], '9000'), h('2026-10', ['food'], '100'), // over once only
    h('2026-11', ['ride'], '600'), h('2026-10', ['ride'], '600'), // over twice, but typical rounds to the limit
  ], [{ tag_id: 'subs', amount: '1200' }, { tag_id: 'food', amount: '8000' }, { tag_id: 'ride', amount: '599' }]);
  assert.deepEqual(raises.map(r => [r.name, r.suggested, r.typical, r.overMonths]), [['Subscriptions', 130000, 130000, 3], ['Transportation', 60000, 60000, 2]]);
});

test('typed amounts become exact decimal strings', () => {
  assert.equal(pesoInput('₱8,000'), '8000');
  assert.equal(pesoInput(' 1250.5 '), '1250.5');
  for (const bad of ['0', '-5', '12.345', 'abc', '', '01']) assert.equal(pesoInput(bad), null, bad);
});
