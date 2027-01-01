# Budgets

Named monthly or yearly budgets, on the Budget page, Today, the REST API, MCP and widget links. All of them read one calculation: `public.budget_month_status(owner, month, entries)` in `supabase/migrations/20261229000000_spending_budgets.sql`. `lib/finance/budget-status.ts` only turns its result into states and API shapes.

## What counts where

- A budget's rule is any of its tags **and** any of its words in the entry's name. Leaving one side empty means it always fits.
- An entry counts in at most one budget: the first that fits, in list order (`position`). New budgets go last.
- Moving an entry by hand stores `budget_mode` and `budget_id` on it, which beats the rules. `auto` goes back to the rules, `none` keeps it out of every budget. A hand-picked budget that isn't running that month counts as no budget.
- Matching happens on read, so quick log, card texts, recurring bills and imports need no changes, and fixing a tag moves the entry.
- Same basis as the monthly report's personal total: report month, own share, collections and deleted entries left out, billing installments in each bill's month. Entries still to check count, and `to_check` says how much that is.
- A yearly budget adds up January to the month viewed. Nothing rolls over.

## Yearly wallets

A wallet is a budget row with `kind: "wallet"`: a yearly amount for several kinds of spending, full on 1 January. It is only a number. It isn't an account, holds no balance, and has nothing to do with the old, empty `wallets` table or `transactions.wallet_id`.

- An entry counts in one place: a pick by hand, then a monthly budget, then a wallet, whatever their order in the list.
- `category_ids` limits a wallet to those categories, so bills logged under Fixed Expenses stay out. `more_rules` adds other ways in, such as Gift with "langga" in the name.
- A wallet with no tags, words or rules (a buffer) only holds what is picked by hand. When one exists, the Budget page suggests it for buys of ₱5,000 or more that a rule put in another wallet, except wallets for trips.
- The API and widget list them in `yearly_wallets`, with `left_if_even`: what would be left if spending were even through the year. `save_budget` needs `kind: "wallet"` each time.

## Changes over time

`spending_budget_versions` holds amount, period, rule and order per start month. A month uses the latest version that had started by then, so a change never rewrites an earlier month. Changes already set for a later month stay too. `save_spending_budget` and `archive_spending_budget` are the only writes; the Budget page calls them directly, the API and MCP through `commit_financial_operation`. Neither changes an existing budget in a month already past. A new budget may start in a past month, for one entered late; it goes last, so it only takes spending no other budget had. Once wallets have counted a past month, a new monthly budget can't start there, because it would take that spending from them. Renaming applies everywhere.

## API

- Read: `GET /api/v1/app/budgets?month=YYYY-MM[&budget=<id>|none]`, MCP `finance_budgets`. See [API.md](API.md).
- Move an entry: `create` or `amend` with `"budget": "<id>" | "none" | "auto"` through preview then commit. Leaving it out of an amend keeps the current choice.
- Add or change a budget (preview then commit, write key). Without `id` it is a new budget. Every field is set from `from_month` on, so copy the ones that stay from the read reply:

  ```json
  { "action": "save_budget", "id": "<budget id>", "name": "Eating out", "amount": "12000", "period": "monthly",
    "from_month": "2027-02", "tag_ids": ["<tag id>"], "words": [] }
  ```

  A change lasts until the next one already saved for a later month. For one month only, read the next month first: if its `from_month` is that same month, it already has its own change, so save only the one month; otherwise save the new amount for the month, then the old one from the next. `"move_start": true` moves the first month of a budget that hasn't begun.
- A wallet uses the same action with `kind: "wallet"` and `period: "yearly"`. In a change, `category_ids` and `more_rules` stay as they are when left out, and clear when sent empty:

  ```json
  { "action": "save_budget", "kind": "wallet", "name": "Travel", "amount": "60000", "period": "yearly", "from_month": "2027-01",
    "tag_ids": ["<tag id>"], "words": [], "category_ids": ["<category id>"], "more_rules": [{ "tag_ids": [], "words": ["airfare"] }] }
  ```
- Stop a budget or wallet from this month: `{ "action": "archive_budget", "id": "<budget id>" }`. It can't be undone.

## Widget link

Create one in Settings → Connections → Widget links. The same token opens `GET /api/v1/budgets/<link>` (budgets and wallets), `GET /api/v1/spending/<link>` (the month's expenses and income) and `GET /api/v1/stats/<link>` (the Stats page's split for `?month=` or `?year=`, see [STATS.md](STATS.md#widget-link)). None needs a header:

```json
{ "month": "2027-01", "through": "2027-01-15", "currency": "PHP",
  "budgets": [{ "name": "Eating out", "period": "monthly", "amount": "10000.00", "spent": "4200.00", "left": "5800.00", "to_check": "0.00",
    "percent_used": 42, "percent_elapsed": 48, "state": "on_track",
    "formatted": { "amount": "₱10,000.00", "spent": "₱4,200.00", "left": "₱5,800.00" } }],
  "yearly_wallets": [{ "name": "You", "period": "yearly", "amount": "150000.00", "spent": "3000.00", "left": "147000.00", "left_if_even": "143835.62", "…": "the same other fields" }] }
```

`state` is `on_track`, `close` (80% or more) or `over`; `left` is negative when over. `?format=text` returns one line per budget, then one per wallet. The link shows names and totals only, including the month's income at the spending address and tag and income category names with amounts for any period at the stats address, never entries, and allows 60 requests a minute and 2,000 a day across all three addresses (429 past that). Revoking it turns off all three; a wrong or revoked link gets 404. The examples on `/docs` come from `lib/finance/docs-examples.ts`, which uses the same code as this route.

## Release

`20270102000000_widget_link_stats.sql` (the stats address) was applied to the live project on 2 January 2027. On another database, apply it before deploying; until then that address returns 503 and the other two keep working. Apply `20261230010000_yearly_wallets.sql` before deploying wallets. The app before it keeps working on the new schema, and the new app without it still shows budgets, but wallets can't be saved. Apply `20261230000000_budget_operations.sql` for budget changes over the API and MCP; until then committing one is refused with "Unsupported operation" and nothing is written. For `20261229000000_spending_budgets.sql`: apply the migration before deploying; until then the Budget page says it needs a database update. The live app keeps working on the new schema. `tag_budgets` is no longer read by the app.
