import assert from 'node:assert/strict';
import test from 'node:test';
import { monthlyLimits, spentByCategory } from '../lib/finance/budget';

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
