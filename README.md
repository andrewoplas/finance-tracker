# Finance Tracker

Drew's personal PHP finance tracker: log expenses fast, review the month, and
keep budgets, installments, recurring payments and balances in one ledger.

Live: <https://finance.andrewoplas.com> · Synthetic demo (no login): `/demo`

## Stack

- Next.js 16 (App Router) with React 19. This Next version has breaking
  changes; read `node_modules/next/dist/docs/` before changing framework code.
- Supabase (Postgres, Auth, row-level security). Money is `numeric(12,2)` and
  calculated in whole centavos (`lib/finance/core.ts`). Dates use Asia/Manila.
- Tailwind CSS with shadcn/ui primitives, Chart.js for charts.
- Icons: [Rune Icons](https://www.runeicons.com/) (`runeicons-react`, outline style), through
  `components/ui/icon.tsx`. It replaced lucide-react; `tests/icons.test.ts` keeps lucide
  and emoji out. Licence notice in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## Ways in

- **App** at `/dashboard`.
- **API keys** (Settings → Connections → API keys, read or write scope) for
  assistants and scripts: [docs/API.md](docs/API.md). One key works for
  - **remote MCP** (Claude, Grok) at `/api/mcp/remote` ([docs/MCP.md](docs/MCP.md)),
  - the **REST API** at `/api/v1/app` (OpenAPI: `/finance-api.json`),
  - **ChatGPT/Dot expense logging** at `/api/v1/chatgpt`
    ([docs/CHATGPT.md](docs/CHATGPT.md), [docs/DOT-ENDPOINT-SPEC.md](docs/DOT-ENDPOINT-SPEC.md)).
- **Quick entry** in the app's "+" sheet uses the same SQL shorthand parser
  (needs migration `20261206000000_session_quick_log_preview.sql`).
- **Local agent skill** `finance-quick-log` (`.agents/skills/finance-quick-log/`),
  using `FINANCE_API_KEY` or `~/.config/finance-tracker/api-key`.
- **Card SMS ingestion**: [docs/INGESTION.md](docs/INGESTION.md) and
  [docs/AI-SMS-ENDPOINT.md](docs/AI-SMS-ENDPOINT.md).
- **Budgets**, their API and widget links: [docs/BUDGETS.md](docs/BUDGETS.md).
- **Stats** by month or year, in the app and on widget links: [docs/STATS.md](docs/STATS.md).
- **Monthly reflections** endpoint: [docs/REFLECTION-ENDPOINT-SPEC.md](docs/REFLECTION-ENDPOINT-SPEC.md).

## Develop

```bash
npm install
cp .env.example .env.local   # fill in Supabase URL and anon key at minimum
npm run dev
```

Before every push: `npm run typecheck && npm run lint && npm test && npm run build`.
Database tests run on PGlite against `supabase/migrations/`, so no live
database is needed.

## Database

Migrations live in `supabase/migrations/` and are applied to the live
project by hand, after review. Never edit an applied migration; add a new one.
After adding one, run `npm run db:types` to regenerate `types/supabase.ts`
(a test fails while it is stale).

## Docs and history

The public docs at [/docs](https://finance.andrewoplas.com/docs) are MDX pages in `content/docs/`,
ordered by each folder's `meta.json` and built with [Fumadocs](https://fumadocs.dev) (MIT). Agents get the
same pages as Markdown: `/llms.txt`, `/llms-full.txt` and `/docs/<page>.md`. `tests/docs-site.test.ts`
checks links and examples. Update them with any change people or assistants will notice.

Internal setup guides are in `docs/`. Older plans, handoffs and the one-off
October 2026 SQL are in `archive/` for reference only.
