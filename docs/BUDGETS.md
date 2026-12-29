# Budgets

Named monthly or yearly budgets, on the Budget page, Today, the REST API, MCP and widget links. All of them read one calculation: `public.budget_month_status(owner, month, entries)` in `supabase/migrations/20261229000000_spending_budgets.sql`. `lib/finance/budget-status.ts` only turns its result into states and API shapes.

## What counts where

- A budget's rule is any of its tags **and** any of its words in the entry's name. Leaving one side empty means it always fits.
- An entry counts in at most one budget: the first that fits, in list order (`position`). New budgets go last.
- Moving an entry by hand stores `budget_mode` and `budget_id` on it, which beats the rules. `auto` goes back to the rules, `none` keeps it out of every budget. A hand-picked budget that isn't running that month counts as no budget.
- Matching happens on read, so quick log, card texts, recurring bills and imports need no changes, and fixing a tag moves the entry.
- Same basis as the monthly report's personal total: report month, own share, collections and deleted entries left out, billing installments in each bill's month. Entries still to check count, and `to_check` says how much that is.
- A yearly budget adds up January to the month viewed. Nothing rolls over.

## Changes over time

`spending_budget_versions` holds amount, period, rule and order per start month. A month uses the latest version that had started by then, so a change never rewrites an earlier month. Changes already set for a later month stay too. `save_spending_budget` and `archive_spending_budget` are the only writes. Neither changes an existing budget in a month already past. A new budget may start in a past month, for one entered late; it goes last, so it only takes spending no other budget had. Renaming applies everywhere.

## API

- Read: `GET /api/v1/app/budgets?month=YYYY-MM[&budget=<id>|none]`, MCP `finance_budgets`. See [API.md](API.md).
- Move an entry: `create` or `amend` with `"budget": "<id>" | "none" | "auto"` through preview then commit. Leaving it out of an amend keeps the current choice.

## Widget link

Settings → Connections → Widget links, choose "Budgets: spent and left". `GET /api/v1/budgets/<link>` needs no header:

```json
{ "month": "2027-01", "through": "2027-01-15", "currency": "PHP",
  "budgets": [{ "name": "Eating out", "period": "monthly", "amount": "10000.00", "spent": "4200.00", "left": "5800.00", "to_check": "0.00",
    "percent_used": 42, "percent_elapsed": 48, "state": "on_track",
    "formatted": { "amount": "₱10,000.00", "spent": "₱4,200.00", "left": "₱5,800.00" } }] }
```

`state` is `on_track`, `close` (80% or more) or `over`; `left` is negative when over. `?format=text` returns one line per budget. The link shows names and totals only, never entries, allows 60 requests a minute, and each link opens only the kind it was made for.

## Release

Apply the migration before deploying; until then the Budget page says it needs a database update. The live app keeps working on the new schema. `tag_budgets` is no longer read by the app.
