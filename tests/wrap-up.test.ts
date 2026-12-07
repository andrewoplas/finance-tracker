import assert from 'node:assert/strict';
import test from 'node:test';
import { looseEnds, sixMonths, whereItWent, wrapUpHeadline, type MonthTotals } from '../lib/finance/wrap-up';

const totals = (over: Partial<MonthTotals>): MonthTotals => ({ income: 0, collected: 0, spending: 0, net: 0, count: 1, ...over });
const text = (h: ReturnType<typeof wrapUpHeadline>) => `${h.lead}${h.amount ?? ''}${h.tail}`;
const nov = (over: Partial<MonthTotals>) => totals({ ...over, net: (over.income ?? 0) + (over.collected ?? 0) - (over.spending ?? 0) });

test('a past month where income covers spending reads "You kept"', () => {
  const h = wrapUpHeadline({ month: '2026-11', today: '2026-12-08', current: nov({ income: 26400000, spending: 17185300 }), previous: nov({ income: 26400000, spending: 24785300 }) });
  assert.equal(text(h), 'You kept ₱92,147 in November.');
  assert.equal(h.amount, '₱92,147');
  assert.equal(h.sub, 'You earned ₱264,000 and spent ₱171,853. That’s ₱76,000 less than you spent in October.');
  assert.equal(h.celebrate, true);
});

test('spending more than income reads "spent more than you earned", and more than last month', () => {
  const h = wrapUpHeadline({ month: '2026-11', today: '2026-12-08', current: nov({ income: 5000000, spending: 6250050 }), previous: nov({ spending: 6000000 }) });
  assert.equal(text(h), 'You spent ₱12,501 more than you earned in November.');
  assert.match(h.sub, /^You earned ₱50,000 and spent ₱62,500\.50\. That’s ₱2,501 more than you spent in October\.$/);
  assert.equal(h.celebrate, false);
});

test('the current month reads in the present tense, "so far"', () => {
  const kept = wrapUpHeadline({ month: '2026-12', today: '2026-12-08', current: nov({ income: 5500000, spending: 1000000 }), previous: nov({ spending: 4000000 }) });
  assert.equal(text(kept), 'You’ve kept ₱45,000 so far in December.');
  assert.equal(kept.sub, 'You’ve earned ₱55,000 and spent ₱10,000 so far. That’s ₱30,000 less than you spent in all of November.');
  assert.equal(kept.celebrate, false);
  const over = wrapUpHeadline({ month: '2026-12', today: '2026-12-08', current: nov({ spending: 1000000 }), previous: null });
  assert.equal(text(over), 'So far you’ve spent ₱10,000 more than you earned in December.');
  assert.equal(over.sub, 'You’ve earned ₱0 and spent ₱10,000 so far.');
});

test('money paid back counts toward what you kept and is named', () => {
  const h = wrapUpHeadline({ month: '2026-11', today: '2026-12-08', current: nov({ income: 1000000, collected: 50000, spending: 1000000 }), previous: null });
  assert.equal(text(h), 'You kept ₱500 in November.');
  assert.equal(h.sub, 'You earned ₱10,000, got ₱500 paid back and spent ₱10,000.');
});

test('no comparison without entries last month; near-equal spending reads "about the same"; empty month', () => {
  assert.equal(wrapUpHeadline({ month: '2026-11', today: '2026-12-08', current: nov({ income: 100, spending: 100 }), previous: totals({ count: 0 }) }).sub, 'You earned ₱1 and spent ₱1.');
  assert.match(wrapUpHeadline({ month: '2026-11', today: '2026-12-08', current: nov({ spending: 10050 }), previous: nov({ spending: 10000 }) }).sub, /About the same as you spent in October\.$/);
  const empty = wrapUpHeadline({ month: '2026-10', today: '2026-12-08', current: totals({ count: 0 }), previous: null });
  assert.equal(text(empty), 'Nothing logged for October.');
  assert.equal(empty.amount, null);
});

test('six months end with the chosen month, across a year', () => {
  assert.deepEqual(sixMonths('2026-02'), ['2025-09', '2025-10', '2025-11', '2025-12', '2026-01', '2026-02']);
});

test('where it went: top tags by spend, several-tag entries count toward each, untagged as "No tag"', () => {
  const tags = [{ id: 'food', name: 'Food' }, { id: 'home', name: 'Apartment' }, { id: 'fun', name: 'Fun' }];
  const row = (amount: string, tag_ids: string[], over: Record<string, unknown> = {}) => ({ type: 'expense' as const, amount, tag_ids, report_month: '2026-11', reversed_at: null, report_kind: 'transaction' as const, ...over });
  const result = whereItWent([
    row('100', ['food']), row('250.50', ['food', 'home']), row('300', []), row('50', ['gone']),
    row('999', ['fun'], { report_month: '2026-10' }), row('999', ['fun'], { type: 'income' }),
    row('999', ['fun'], { report_kind: 'collection' }), row('20', ['fun']),
  ] as never, '2026-11', tags);
  assert.deepEqual(result, [
    { id: null, name: 'No tag', amount: 35000, count: 2 },
    { id: 'food', name: 'Food', amount: 35050, count: 2 },
    { id: 'home', name: 'Apartment', amount: 25050, count: 1 },
  ].sort((a, b) => b.amount - a.amount));
  assert.equal(whereItWent([], '2026-11', tags).length, 0);
});

test('loose ends list only open items, link where each is fixed, and never call a failed check done', () => {
  const none = looseEnds({ month: '2026-11', today: '2026-12-08', pendingInMonth: 0, waitingTexts: 0, unsetBalances: 0, overdueBills: 0 });
  assert.deepEqual(none, { items: [], unchecked: [] });
  const open = looseEnds({ month: '2026-11', today: '2026-12-08', pendingInMonth: 5, waitingTexts: 1, unsetBalances: 3, overdueBills: 2 });
  assert.deepEqual(open.items.map(i => [i.title, i.href]), [
    ['5 entries need a quick look', '/dashboard/inbox'],
    ['1 card text or quick log is waiting', '/dashboard/inbox'],
    ['3 account balances aren’t set', '/dashboard/accounts?setup=1'],
    ['2 bills are overdue', '/dashboard/recurring'],
  ]);
  // Quick look covers this month and last month; older months go to Activity's "needs a look" filter.
  assert.equal(looseEnds({ month: '2026-09', today: '2026-12-08', pendingInMonth: 1, waitingTexts: 0, unsetBalances: 0, overdueBills: 0 }).items[0].href,
    '/dashboard?month=2026-09&view=transactions&filter=pending');
  const failed = looseEnds({ month: '2026-11', today: '2026-12-08', pendingInMonth: null, waitingTexts: 0, unsetBalances: null, overdueBills: 0 });
  assert.deepEqual(failed, { items: [], unchecked: ['entries that need a look', 'account balances'] });
});
