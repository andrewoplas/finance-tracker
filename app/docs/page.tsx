import type { Metadata } from 'next'
import Link from 'next/link'
import { BrandLogo } from '@/components/layout/brand-logo'
import { budgetChangeExample, statsExample, walletExample, widgetExample } from '@/lib/finance/docs-examples'

export const metadata: Metadata = {
  title: 'Documentation · Finance Tracker',
  description: 'Connect Claude or Grok Bot to Finance Tracker through MCP or REST and preview your first transaction.',
}

const topics = [
  ['connect', 'Connect your assistant'],
  ['tools', 'Use the finance tools'],
  ['budgets', 'Set budgets by asking'],
  ['rest', 'Call the REST API'],
  ['spending', 'Set up a widget link'],
  ['workspace', 'Use the app'],
] as const

const tools = [
  ['finance_context', 'Find account and category IDs for an entry.'],
  ['finance_search', 'List activity for a month such as 2026-12.'],
  ['finance_report', 'Get monthly totals for income and spending.'],
  ['finance_budgets', 'See what is spent and left in each budget and yearly wallet.'],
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
  "income": "45000.00",
  "currency": "PHP",
  "formatted": "₱12,345.60"
}`

const budgetsRequest = String.raw`curl --fail-with-body \
  -H "Authorization: Bearer $FINANCE_API_KEY" \
  "https://finance.andrewoplas.com/api/v1/app/budgets?month=2027-01"`

const budgetsWidget = `GET https://finance.andrewoplas.com/api/v1/budgets/<your-link-token>

${JSON.stringify(widgetExample, null, 2)}`

const statsWidget = `GET https://finance.andrewoplas.com/api/v1/stats/<your-link-token>?month=2026-12

${JSON.stringify(statsExample, null, 2)}`

const widgetFields = [
  ['left', 'What remains. It is negative when you are over.'],
  ['state', 'on_track, close (80% or more used) or over.'],
  ['percent_used', 'How much of the amount is spent. It can pass 100.'],
  ['percent_elapsed', 'How much of the month has passed, or of the year for a wallet.'],
  ['left_if_even', 'Wallets only: what would remain if you spent evenly through the year.'],
  ['to_check', 'The part of spent that comes from entries you have not checked yet.'],
  ['formatted', 'The same amounts, ready to show.'],
]

export default function DocsPage() {
  return (
    <main className="mx-auto max-w-5xl px-5 pb-20 sm:px-10">
      <header className="flex items-center justify-between border-b py-5">
        <Link href="/" aria-label="Finance home"><BrandLogo /></Link>
        <Link href="/dashboard" prefetch={false} className="font-semibold underline underline-offset-4">Open workspace</Link>
      </header>
      <div className="my-10">
        <h1 className="text-4xl font-bold tracking-tight sm:text-5xl">Finance documentation</h1>
        <p className="mt-3 text-muted-foreground">Connect your assistant, look up spending, set budgets, and review every change before it saves.</p>
      </div>
      <div className="grid gap-10 md:grid-cols-[12rem_minmax(0,1fr)]">
        <nav aria-label="On this page" className="flex flex-wrap content-start gap-x-5 gap-y-3 border-b pb-5 md:flex-col md:border-0">
          {topics.map(([id, label]) => <a key={id} href={'#' + id} className="text-sm font-semibold hover:underline">{label}</a>)}
        </nav>
        <article className="min-w-0 space-y-10 leading-relaxed [&_a]:underline [&_a]:underline-offset-4 [&_code]:break-words [&_h2]:text-2xl [&_h2]:font-bold [&_h2]:tracking-tight [&_section]:scroll-mt-6 [&_section]:space-y-4">
          <section id="connect">
            <h2>Connect your assistant</h2>
            <p>A remote MCP connection gives Claude or Grok Bot a set of named finance tools. For a bot that makes HTTP requests directly, follow the <a href="#rest">REST setup</a>.</p>
            <ol className="list-decimal space-y-3 pl-5 marker:font-semibold">
              <li><strong>Create a key.</strong> Open <Link href="/dashboard/settings?tab=connections#api-keys" prefetch={false}>Settings → Connections → API keys</Link>. Choose <strong>Create an API key</strong>, label it with your assistant’s name, and start with <strong>Read only</strong> for reports and previews. Choose <strong>Read and write</strong> only when the assistant should be able to change your entries and budgets. Copy the key when it appears. It expires after 90 days and you can revoke it in Settings.</li>
              <li><strong>In Claude:</strong> open the <a href="https://claude.ai/customize/connectors">connectors page</a> and choose <strong>Add → Add custom connector</strong>. Enter the server URL below. For <strong>Sign-in method</strong>, choose <strong>API key</strong>, paste your key, and send it as <strong>Authorization: Bearer</strong>, which adds “Bearer” for you.</li>
              <li><strong>In Grok Bot, instead:</strong> in the desktop app, open <strong>Connect apps → Add a custom connector</strong>. Enter “Finance Tracker” as the name, select <strong>Remote HTTPS</strong>, and use the values below. Replace the placeholder with your Finance key in the connector’s header settings, then choose <strong>Add plugin</strong>.</li>
            </ol>
            <dl className="space-y-3 rounded-xl border bg-muted p-4">
              <div><dt className="text-sm text-muted-foreground">Server URL</dt><dd><code>https://finance.andrewoplas.com/api/mcp/remote</code></dd></div>
              <div><dt className="text-sm text-muted-foreground">HTTP header</dt><dd><code>Authorization: Bearer &lt;your-finance-key&gt;</code></dd></div>
            </dl>
            <p><strong>Test the connection.</strong> Ask, “Use Finance Tracker to show my spending totals for this month.” A successful call to <code>finance_report</code> returns your totals and leaves the ledger untouched. <a href="https://docs.grok.com/grok-bot/mcp">Grok Bot MCP reference</a></p>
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
          <section id="budgets">
            <h2>Set budgets by asking</h2>
            <p>With a <strong>Read and write</strong> key, your assistant can add, change and archive budgets and yearly wallets. You see a preview first, and nothing changes until you approve it. Try:</p>
            <ul className="list-disc space-y-2 pl-5">
              <li>“How much is left in each budget this month?”</li>
              <li>“Add a ₱1,500 monthly Coffee budget for anything with Starbucks in the name.”</li>
              <li>“Raise Eating out to ₱12,000 from March.”</li>
              <li>“Make Eating out ₱15,000 for December only.”</li>
            </ul>
            <p>A change lasts until the next one you have already saved, and an existing budget’s past months stay as they were. Archiving stops a budget from this month and can’t be undone, but you can create a new one with the same name.</p>
            <p>You can do the same by hand on the <Link href="/dashboard?view=analysis" prefetch={false}>Budget page</Link>: choose <strong>New budget</strong>, or open a budget’s <strong>⋯</strong> menu and choose <strong>Change</strong>.</p>
          </section>
          <section id="rest">
            <h2>Call the REST API</h2>
            <p>Store the Finance key in your bot’s secrets as <code>FINANCE_API_KEY</code>. With that variable set in your shell, this request reads one month’s report:</p>
            <pre className="overflow-x-auto rounded-xl border bg-muted p-4 text-sm" tabIndex={0} aria-label="Example REST request"><code>{'curl --fail-with-body \\\n  -H "Authorization: Bearer $FINANCE_API_KEY" \\\n  "https://finance.andrewoplas.com/api/v1/app/report?month=2026-12"'}</code></pre>
            <h3 className="text-lg font-semibold">Record income or an expense</h3>
            <p>Get your account and category IDs from <code>GET /api/v1/app/context</code>. To preview income, send the example below to <code>POST /api/v1/app/preview</code> with the Bearer header and <code>Content-Type: application/json</code>. Replace the placeholders with a new UUID and the receiving account’s ID.</p>
            <pre className="overflow-x-auto rounded-xl border bg-muted p-4 text-sm" tabIndex={0} aria-label="Example income preview body"><code>{incomeExample}</code></pre>
            <p>For an expense, set <code>type</code> to <code>expense</code>, the paying account, and an expense <code>category_id</code>. Use a positive amount for either type. After checking the preview, send its <code>request_id</code>, <code>operation</code> and <code>digest</code> to <code>POST /api/v1/app/commit</code> with a write key. A successful save returns <code>persisted: true</code>.</p>
            <h3 className="text-lg font-semibold">Read budgets and wallets</h3>
            <p>This returns what is spent and left in each of your <code>budgets</code> and <code>yearly_wallets</code>, with its ID and the rule that sorts entries into it. A read key is enough.</p>
            <pre className="overflow-x-auto rounded-xl border bg-muted p-4 text-sm" tabIndex={0} aria-label="Example budgets request"><code>{budgetsRequest}</code></pre>
            <p>Add <code>&amp;budget=&lt;id&gt;</code> to list the entries counted in one, or <code>&amp;budget=none</code> for spending outside all of them. The amounts and states are the same as in the <a href="#budgets-widget">widget response</a>.</p>
            <h3 className="text-lg font-semibold">Change a budget or wallet</h3>
            <p>Send this to <code>POST /api/v1/app/preview</code>, then commit it with a write key. Send every field: copy the ones that stay from the read above. Leave out <code>id</code> to add a new budget.</p>
            <pre className="overflow-x-auto rounded-xl border bg-muted p-4 text-sm" tabIndex={0} aria-label="Example budget change body"><code>{JSON.stringify(budgetChangeExample, null, 2)}</code></pre>
            <details className="rounded-xl border p-4">
              <summary className="cursor-pointer font-semibold">Add a yearly wallet</summary>
              <p className="my-3">Send <code>kind: wallet</code> each time you add or change one. <code>category_ids</code> limits it to those categories, and an entry that fits any of <code>more_rules</code> also counts. With no tags, words or rules, a wallet only holds entries you pick.</p>
              <pre className="overflow-x-auto rounded-lg bg-muted p-3 text-sm" tabIndex={0} aria-label="Example wallet body"><code>{JSON.stringify(walletExample, null, 2)}</code></pre>
            </details>
            <p>To archive one, send <code>{'{ "action": "archive_budget", "id": "<budget-uuid>" }'}</code> as the operation.</p>
            <h3 className="text-lg font-semibold">Choose where an entry counts</h3>
            <p>An entry counts in one place: the one you pick, or else the first matching monthly budget, then the first matching wallet. To pick, add <code>budget</code> to the entry when you create or amend it: a budget or wallet ID, <code>none</code>, or <code>auto</code> to go back to the rules.</p>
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
            <h2>Set up a widget link</h2>
            <p>A widget link shows your totals without an API key, for a Home Screen widget, a shortcut or a dashboard. One link opens three addresses: this month’s spending and income at <code>/api/v1/spending</code>, what is left in each budget and wallet at <code>/api/v1/budgets</code>, and the split from the Stats page at <code>/api/v1/stats</code>. Anyone with the link sees those totals, any month or year through Stats, and the names of your budgets, tags and income categories, never your entries, so keep it private.</p>
            <ol className="list-decimal space-y-3 pl-5 marker:font-semibold">
              <li>Open <Link href="/dashboard/settings?tab=connections#spending-link" prefetch={false}>Settings → Connections → Widget links</Link>, name the link and choose <strong>Create link</strong>.</li>
              <li>Copy the address your widget needs when it appears. It is shown only once. If the link may have leaked, revoke it in Settings and create a new one.</li>
            </ol>
            <h3 className="text-lg font-semibold">This month’s spending and income</h3>
            <pre className="overflow-x-auto rounded-xl border bg-muted p-4 text-sm" tabIndex={0} aria-label="Example spending link response"><code>{spendingExample}</code></pre>
            <p><code>expenses</code> counts this month’s expenses up to today in Manila time, the same way the monthly report counts spending: reversed entries and collections are left out, and installments billed this month count by their bill. <code>income</code> counts income up to today the same way: transfers between your accounts and money people paid you back are left out, and it is <code>0.00</code> when there is none. <code>count</code> and <code>formatted</code> cover expenses only.</p>
            <h3 id="budgets-widget" className="scroll-mt-6 text-lg font-semibold">Budgets and wallets</h3>
            <p>Use the same link token and change <code>spending</code> to <code>budgets</code> in the address.</p>
            <pre className="overflow-x-auto rounded-xl border bg-muted p-4 text-sm" tabIndex={0} aria-label="Example budgets link response"><code>{budgetsWidget}</code></pre>
            <dl className="divide-y border-y">
              {widgetFields.map(([name, description]) => <div key={name} className="grid gap-1 py-3 sm:grid-cols-[10rem_1fr]"><dt><code>{name}</code></dt><dd>{description}</dd></div>)}
            </dl>
            <p>It always shows the current month, so a budget appears once its first month begins. Until then the lists are empty.</p>
            <h3 id="stats-widget" className="scroll-mt-6 text-lg font-semibold">Stats</h3>
            <p>Use the same link token with <code>stats</code> in the address. It shows this month, or the period you add: <code>?month=2026-12</code> or <code>?year=2026</code>.</p>
            <pre className="overflow-x-auto rounded-xl border bg-muted p-4 text-sm" tabIndex={0} aria-label="Example stats link response"><code>{statsWidget}</code></pre>
            <p><code>spent</code> is split by tag and <code>income</code> by category, biggest first, with the same numbers as the Stats page. An expense with several tags counts once, under its first one, so the groups add up to the total. Unlike the spending address, entries dated later in the period are included.</p>
            <h3 className="text-lg font-semibold">Plain text and limits</h3>
            <p>Add <code>?format=text</code> to any address. Spending returns only the expense total, such as <code>₱12,345.60</code>. Budgets returns one line each, such as <code>Eating out: ₱5,800.00 left</code>. Stats returns what you spent, then one line per tag, such as <code>Food: ₱6,200.00 (50%)</code>. The three addresses share a limit of 60 requests a minute and 2,000 a day. Past it you get a 429, and a wrong or revoked link gets a 404.</p>
          </section>
          <section id="workspace">
            <h2>Use the app</h2>
            <p>Type an expense such as <code>lunch 250 Cash</code> in the <strong>What did you spend?</strong> bar, check what it read, then choose <strong>Log it</strong>. For income, or to enter the fields yourself, choose <strong>Add income or fill a form</strong>.</p>
            <p>Find saved entries in <strong>Activity</strong>, and use its <strong>Needs a look</strong> filter for entries to check. <strong>Budget</strong> holds your budgets and yearly wallets, <strong>Bills</strong> your recurring payments and installments, and <strong>Month wrap-up</strong> your monthly report. <Link href="/demo">Explore the demo</Link>.</p>
            <p>Open <strong>Stats</strong> from the sidebar, or the menu on a phone, to see where your money went and came from in a month or a whole year. Spending is split by tag and income by category. An expense with several tags counts once, under its first one, so the list adds up to the total. In the month view, choose a row to see its entries in Activity. <Link href="/demo/stats">Try Stats in the demo</Link>.</p>
          </section>
        </article>
      </div>
    </main>
  )
}
