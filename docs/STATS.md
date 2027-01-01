# Stats

Income and spending for one month or one year, as a labelled pie and a ranked list. The app shows it at `/dashboard/stats` (demo: `/demo/stats`), and widget links return the same split at `/api/v1/stats/<link>`.

## The page

- `?month=YYYY-MM` or `?year=YYYY` picks the period; without either it is this month. `&tab=income` opens the Income tab.
- Linked from the sidebar, the phone menu, Today and the month wrap-up.
- In the month view a row opens Activity with that tag or category. Year rows don't link, because Activity shows one month at a time.
- Slices under 2% have no label on the pie. The list always has every group.

## How it counts

- Same rows as the monthly report: transfers, reversed entries and money people paid you back are left out. Billing installments count in the month they are billed.
- Every entry in the period counts, including ones dated after today.
- An expense counts once, under its first tag that still exists, or `No tag`. Income is split by category, or `No category`. The groups always add up to the total.
- Activity and the wrap-up's "Where it went" count an expense under each of its tags, so a tag can show more there. Activity lists an installment purchase once, in the month of the purchase.
- If entries or names can't load completely, the page shows an error instead of partial totals. It stops at 20,000 entries.

The same rules exist twice, so change them together: `statsBreakdown` in `lib/finance/stats.ts` (page) and `stats_link_totals` in `supabase/migrations/20270102000000_widget_link_stats.sql` (link). `tests/stats-link.test.ts` compares the two.

## Widget link

`GET /api/v1/stats/<link>` uses the same token as the [budgets and spending addresses](BUDGETS.md#widget-link), with the same shared limit, and needs no header. It takes one `?month=` or `?year=`; both, a repeat or any other parameter gets 400.

```json
{ "period": "2026-12", "currency": "PHP",
  "income": { "total": "45000.00", "formatted": "₱45,000.00",
    "groups": [{ "name": "Salary", "amount": "45000.00", "percent": 100, "formatted": "₱45,000.00" }] },
  "spent": { "total": "12400.00", "formatted": "₱12,400.00",
    "groups": [{ "name": "Food", "amount": "6200.00", "percent": 50, "formatted": "₱6,200.00" }, { "…": "the other tags" }] } }
```

`?format=text` lists spending only: `Spent ₱12,400.00`, then a line per tag such as `Food: ₱6,200.00 (50%)`.

Anyone with a link can read tag and income category names with their totals for any month or year, never entries. Revoke the link in Settings to turn off all its addresses.
