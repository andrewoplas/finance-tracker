import assert from 'node:assert/strict';
import test from 'node:test';
import { billTimeline, billsLeftThisMonth, installmentPlans, monthlyEquivalent, monthlyTotals, nextOccurrence, whenLabel, type BillItem } from '../lib/finance/bills';

const bill = (id: string, over: Partial<BillItem> = {}): BillItem => ({
  id, description: id, amount: '1000', type: 'expense', frequency: 'monthly', next_date: '2026-12-20', is_active: true, ...over,
});

test('payments are normalised to a month in whole centavos', () => {
  assert.equal(monthlyEquivalent(100000, 'monthly'), 100000);
  assert.equal(monthlyEquivalent(100000, 'weekly'), 433333); // ×52/12
  assert.equal(monthlyEquivalent(100000, 'semimonthly'), 200000);
  assert.equal(monthlyEquivalent(100, 'daily'), 3042); // ×365/12 = 3041.67
  assert.equal(monthlyEquivalent(1200000, 'yearly'), 100000);
  const totals = monthlyTotals([
    bill('pay', { type: 'income', amount: '52000', frequency: 'semimonthly' }),
    bill('rent', { amount: '4000.50' }),
    bill('gym', { amount: '300', frequency: 'weekly' }),
    bill('old', { amount: '999', is_active: false }),
    bill('move', { type: 'transfer', amount: '999' }),
  ]);
  assert.deepEqual(totals, { income: 10400000, bills: 400050 + 130000, incomeCount: 1, billCount: 2 });
});

test('next occurrence mirrors the database schedule, keeping the anchor day', () => {
  assert.equal(nextOccurrence('2026-12-31', 'daily'), '2027-01-01');
  assert.equal(nextOccurrence('2026-12-28', 'weekly'), '2027-01-04');
  assert.equal(nextOccurrence('2026-12-01', 'semimonthly'), '2026-12-15');
  assert.equal(nextOccurrence('2026-12-15', 'semimonthly'), '2027-01-01');
  assert.equal(nextOccurrence('2027-01-31', 'monthly'), '2027-02-28');
  assert.equal(nextOccurrence('2027-02-28', 'monthly', 31), '2027-03-31');
  assert.equal(nextOccurrence('2028-02-29', 'yearly'), '2029-02-28');
});

test('bills still to come count every occurrence left this month, including overdue ones this month', () => {
  const today = '2026-12-08';
  assert.equal(billsLeftThisMonth([
    bill('rent', { next_date: '2026-12-25', amount: '4000' }),
    bill('gym', { next_date: '2026-12-10', amount: '100', frequency: 'weekly' }), // 10, 17, 24, 31
    bill('late', { next_date: '2026-12-05', amount: '1' }), // overdue this month, not logged yet
    bill('stale', { next_date: '2026-11-28', amount: '10', frequency: 'weekly' }), // only Dec 5, 12, 19, 26 count
    bill('next', { next_date: '2027-01-02', amount: '999' }),
    bill('pay', { type: 'income', next_date: '2026-12-15', amount: '999' }),
    bill('paused', { is_active: false, next_date: '2026-12-15', amount: '999' }),
  ], today), 400000 + 40000 + 100 + 4000);
});

test('timeline groups by next date: overdue, this week, later this month, first few next month, then later', () => {
  const today = '2026-12-08';
  const groups = billTimeline([
    bill('late', { next_date: '2026-12-01' }),
    bill('soon', { next_date: '2026-12-14' }), // today + 6
    bill('pay', { next_date: '2026-12-10', type: 'income', amount: '52000' }),
    bill('later', { next_date: '2026-12-15' }),
    ...['01', '02', '03'].map(d => bill(`jan${d}`, { next_date: `2027-01-${d}` })),
    bill('feb', { next_date: '2027-02-01' }),
    bill('paused', { next_date: '2026-12-09', is_active: false }),
  ], today, 2);
  assert.deepEqual(groups.map(g => [g.title, g.items.map(i => i.id), g.out, g.in]), [
    ['Overdue', ['late'], 100000, 0],
    ['This week', ['pay', 'soon'], 100000, 5200000],
    ['Later in December', ['later'], 100000, 0],
    ['Next month', ['jan01', 'jan02'], 200000, 0],
    ['Later', ['jan03', 'feb'], 200000, 0],
  ]);
  assert.deepEqual([whenLabel(today, today), whenLabel(today, '2026-12-09'), whenLabel(today, '2026-12-11'), whenLabel(today, '2026-12-07'), whenLabel(today, '2026-12-05')],
    ['today', 'tomorrow', 'in 3 days', '1 day late', '3 days late']);
});

test('installment plans sum what is left per plan and drop finished ones', () => {
  const plans = installmentPlans([
    { plan_id: 'eco', due_date: '2026-10-11', amount: 7823.33, remaining: 0 },
    { plan_id: 'eco', due_date: '2026-12-11', amount: 7823.33, remaining: 7823.33 },
    { plan_id: 'eco', due_date: '2027-08-11', amount: '7823.34', remaining: '7823.34' },
    { plan_id: 'done', due_date: '2026-11-01', amount: 500, remaining: 0 },
    { plan_id: null, due_date: '2026-11-01', amount: 500, remaining: 500 },
  ], new Map([['eco', 'Ecoflow']]));
  assert.deepEqual(plans, [{ id: 'eco', name: 'Ecoflow', total: 2347000, left: 1564667, endsOn: '2027-08-11', nextDue: '2026-12-11' }]);
});
