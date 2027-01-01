/* Turns the docs' MDX output into plain Markdown that reads well on its own. */

export const DOCS_ORIGIN = 'https://finance.andrewoplas.com';

/** Agents often read one file without its address, so site links become full ones. */
const fullLinks = (text: string) => text.replace(/\]\(\//g, `](${DOCS_ORIGIN}/`).replace(/^Source: \//m, `Source: ${DOCS_ORIGIN}/`);

/** Cards become list items, and heading ids like `[#limits]` are dropped. */
export const plainMarkdown = (text: string) => fullLinks(text
  .replace(/<Card title="([^"]+)" href="([^"]+)">\s*([\s\S]*?)\s*<\/Card>\n*/g, '- [$1]($2): $3\n')
  .replace(/^<\/?Cards>\n?/gm, '')
  .replace(/^(#{1,6} .*?) \[#[\w-]+\]$/gm, '$1'));

export const docsIndex = (index: string) => fullLinks(index
  .replace(/^# .*\n/, `# Finance Tracker

> A personal finance tracker in Philippine pesos (PHP), with dates in Asia/Manila. Assistants connect over MCP or REST with an API key the user creates.

- MCP server: ${DOCS_ORIGIN}/api/mcp/remote
- REST base URL: ${DOCS_ORIGIN}/api/v1/app
- OpenAPI schema: ${DOCS_ORIGIN}/finance-api.json
- All docs in one file: ${DOCS_ORIGIN}/llms-full.txt

Read [For AI agents](/docs/agents.md) before changing anything: preview every change and get the user's approval before you commit it.
`)
  .replace(/^- \*\*(.+)\*\*$/gm, '## $1\n'));
