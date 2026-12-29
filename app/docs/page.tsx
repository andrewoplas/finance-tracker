import type { Metadata } from 'next'
import Link from 'next/link'
import { BrandLogo } from '@/components/layout/brand-logo'

export const metadata: Metadata = {
  title: 'Documentation · Finance Tracker',
  description: 'Connect Grok Bot to Finance Tracker through MCP or REST and preview your first transaction.',
}

const topics = [
  ['connect', 'Connect Grok Bot'],
  ['tools', 'Use the finance tools'],
  ['rest', 'Call the REST API'],
  ['spending', 'Share this month’s spending'],
  ['workspace', 'Use the app'],
] as const

const tools = [
  ['finance_context', 'Find account and category IDs for an entry.'],
  ['finance_search', 'List activity for a month such as 2026-12.'],
  ['finance_report', 'Get monthly totals for income and spending.'],
  ['finance_budgets', 'See what is spent and left in each budget for a month.'],
  ['finance_audit', 'Look up the history of a transaction by ID.'],
  ['finance_preview', 'Check a proposed change before saving it.'],
  ['finance_commit', 'Save the change that was previewed. Requires write access.'],
]

const mcpProbe = String.raw`curl --fail-with-body https://finance.andrewoplas.com/api/mcp/remote \
  -H "Authorization: Bearer $FINANCE_API_KEY" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}'`

const incomeExample = JSON.stringify({
  request_id: '<new-uuid>',
  operation: {
    action: 'create',
    entries: [{
      type: 'income', account_id: '<account-uuid>', amount: '350.50',
      description: 'Freelance payment', date: '2026-12-07', report_month: '2026-12',
    }],
  },
}, null, 2)

const spendingExample = String.raw`GET https://finance.andrewoplas.com/api/v1/spending/<your-link-token>

{
  "month": "2026-12",
  "through": "2026-12-18",
  "expenses": "12345.60",
  "count": 42,
  "currency": "PHP",
  "formatted": "₱12,345.60"
}`

export default function DocsPage() {
  return (
    <main className="mx-auto max-w-5xl px-5 pb-20 sm:px-10">
      <header className="flex items-center justify-between border-b py-5">
        <Link href="/" aria-label="Finance home"><BrandLogo /></Link>
        <Link href="/dashboard" prefetch={false} className="font-semibold underline underline-offset-4">Open workspace</Link>
      </header>
      <div className="my-10">
        <h1 className="text-4xl font-bold tracking-tight sm:text-5xl">Finance documentation</h1>
        <p className="mt-3 text-muted-foreground">Connect your bot, look up spending, and review an entry before saving it.</p>
      </div>
      <div className="grid gap-10 md:grid-cols-[12rem_minmax(0,1fr)]">
        <nav aria-label="On this page" className="flex flex-wrap content-start gap-x-5 gap-y-3 border-b pb-5 md:flex-col md:border-0">
          {topics.map(([id, label]) => <a key={id} href={'#' + id} className="text-sm font-semibold hover:underline">{label}</a>)}
        </nav>
        <article className="min-w-0 space-y-10 leading-relaxed [&_a]:underline [&_a]:underline-offset-4 [&_code]:break-words [&_h2]:text-2xl [&_h2]:font-bold [&_h2]:tracking-tight [&_section]:scroll-mt-6 [&_section]:space-y-4">
          <section id="connect">
            <h2>Connect Grok Bot</h2>
            <p>Use a remote MCP connection to give Grok Bot a set of named finance tools. For a bot that makes HTTP requests directly, follow the <a href="#rest">REST setup</a>.</p>
            <ol className="list-decimal space-y-3 pl-5 marker:font-semibold">
              <li><strong>Create a key for the bot.</strong> Open <Link href="/dashboard/settings?tab=connections#api-keys" prefetch={false}>Settings → Connections → API keys</Link>. Choose <strong>Create an API key</strong>, label it “Grok Bot”, and start with <strong>Read only</strong> for reports and previews. Choose <strong>Read and write</strong> only when the bot should be able to change your ledger. Copy the key when it appears. It expires after 90 days and you can revoke it in Settings.</li>
              <li><strong>Add the connector.</strong> In the Grok Bot desktop app, open <strong>Connect apps → Add a custom connector</strong>. Enter “Finance Tracker” as the name, select <strong>Remote HTTPS</strong>, and use the values below. Replace the placeholder with your Finance key in the connector’s header settings, then choose <strong>Add plugin</strong>.</li>
            </ol>
            <dl className="space-y-3 rounded-xl border bg-muted p-4">
              <div><dt className="text-sm text-muted-foreground">Server URL</dt><dd><code>https://finance.andrewoplas.com/api/mcp/remote</code></dd></div>
              <div><dt className="text-sm text-muted-foreground">HTTP header</dt><dd><code>Authorization: Bearer &lt;your-finance-key&gt;</code></dd></div>
            </dl>
            <p><strong>Test the connection.</strong> Ask Grok Bot, “Use Finance Tracker to show my spending totals for this month.” A successful call to <code>finance_report</code> returns your totals and leaves the ledger untouched. <a href="https://docs.grok.com/grok-bot/mcp">Grok Bot MCP reference</a></p>
            <details className="rounded-xl border p-4">
              <summary className="cursor-pointer font-semibold">Test MCP from a terminal</summary>
              <p className="my-3">Set <code>FINANCE_API_KEY</code> in your shell, then list the available tools. Look for <code>finance_report</code> in the response.</p>
              <pre className="overflow-x-auto rounded-lg bg-muted p-3 text-sm" tabIndex={0} aria-label="List MCP tools"><code>{mcpProbe}</code></pre>
            </details>
          </section>
          <section id="tools">
            <h2>Use the finance tools</h2>
            <dl className="divide-y border-y">
              {tools.map(([name, description]) => <div key={name} className="grid gap-1 py-3 sm:grid-cols-[10rem_1fr]"><dt><code>{name}</code></dt><dd>{description}</dd></div>)}
            </dl>
            <p>For a practice run, ask “Preview a ₱250 lunch expense and show me the account and category. Stop before saving.” For a real purchase, have the bot show you the preview and wait for your approval. To save, send the same request ID and operation with the preview’s digest. If a save times out, retry that exact commit to avoid a duplicate.</p>
          </section>
          <section id="rest">
            <h2>Call the REST API</h2>
            <p>Store the Finance key in your bot’s secrets as <code>FINANCE_API_KEY</code>. With that variable set in your shell, this request reads one month’s report:</p>
            <pre className="overflow-x-auto rounded-xl border bg-muted p-4 text-sm" tabIndex={0} aria-label="Example REST request"><code>{'curl --fail-with-body \\\n  -H "Authorization: Bearer $FINANCE_API_KEY" \\\n  "https://finance.andrewoplas.com/api/v1/app/report?month=2026-12"'}</code></pre>
            <h3 className="text-lg font-semibold">Record income or an expense</h3>
            <p>Get your account and category IDs from <code>GET /api/v1/app/context</code>. To preview income, send the example below to <code>POST /api/v1/app/preview</code> with the Bearer header and <code>Content-Type: application/json</code>. Replace the placeholders with a new UUID and the receiving account’s ID.</p>
            <pre className="overflow-x-auto rounded-xl border bg-muted p-4 text-sm" tabIndex={0} aria-label="Example income preview body"><code>{incomeExample}</code></pre>
            <p>For an expense, set <code>type</code> to <code>expense</code>, the paying account, and an expense <code>category_id</code>. Use a positive amount for either type. After checking the preview, send its <code>request_id</code>, <code>operation</code> and <code>digest</code> to <code>POST /api/v1/app/commit</code> with a write key. A successful save returns <code>persisted: true</code>.</p>
            <p>Use the <a href="/finance-api.json">Finance OpenAPI schema</a> for the request fields and response formats. A dedicated expense GPT uses the narrower <a href="/chatgpt-actions.json">expense Actions schema</a>.</p>
            <details className="rounded-xl border p-4">
              <summary className="cursor-pointer font-semibold">Connection errors</summary>
              <ul className="mt-3 list-disc space-y-2 pl-5">
                <li><strong>404 · Unknown route.</strong> Check the URL against the schema.</li>
                <li><strong>401 · Unauthorized.</strong> Check the Bearer header and confirm the key is active in Settings.</li>
                <li><strong>403 · Write access required.</strong> A read key can preview. To save an approved change, use a write key.</li>
                <li><strong>429 · Rate limit.</strong> Wait for the interval in the Retry-After header before trying again.</li>
              </ul>
            </details>
          </section>
          <section id="spending">
            <h2>Share this month’s spending</h2>
            <p>A spending link returns how much you have spent this month so far, with no API key. Use it in a Home Screen widget, a shortcut or a dashboard. Anyone with the link sees this month’s total and how many expenses make it up, nothing else, so keep it private.</p>
            <ol className="list-decimal space-y-3 pl-5 marker:font-semibold">
              <li>Open <Link href="/dashboard/settings?tab=connections#spending-link" prefetch={false}>Settings → Connections → Spending link</Link>, name the link and choose <strong>Create link</strong>.</li>
              <li>Copy the link when it appears. It is shown only once. If the link may have leaked, revoke it in Settings and create a new one.</li>
            </ol>
            <pre className="overflow-x-auto rounded-xl border bg-muted p-4 text-sm" tabIndex={0} aria-label="Example spending link response"><code>{spendingExample}</code></pre>
            <p>The total counts this month’s expenses up to today in Manila time, the same way the monthly report counts spending: reversed entries and collections are left out, and installments billed this month count by their bill. Add <code>?format=text</code> to get only the amount, such as <code>₱12,345.60</code>. A link allows 60 requests a minute and 2,000 a day.</p>
          </section>
          <section id="workspace">
            <h2>Use the app</h2>
            <p>In your workspace, open the add transaction form and type an expense such as <code>lunch 250 Cash</code> under <strong>Quick entry</strong>. Choose <strong>Fill</strong>, check the account, category and date, then save. You can also enter the fields yourself.</p>
            <p>Find saved entries in <strong>Activity → Transactions</strong>. Open <strong>Activity → To review</strong> for items that need a decision, <strong>Plan</strong> for budgets and recurring payments, or <strong>Review</strong> for monthly reports. <Link href="/demo">Explore the demo</Link>.</p>
          </section>
        </article>
      </div>
    </main>
  )
}
