import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { budgetChangeExample, statsExample, walletExample, widgetExample } from "../lib/finance/docs-examples";
import { docsIndex, plainMarkdown } from "../lib/docs-markdown";

const root = join(import.meta.dirname, "../content/docs");
const pages = new Map(readdirSync(root, { recursive: true, encoding: "utf8" }).filter(f => f.endsWith(".mdx")).map(file => {
  const slug = file.replace(/\.mdx$/, "").replace(/(^|\/)index$/, "");
  return [`/docs${slug ? `/${slug}` : ""}`, readFileSync(join(root, file), "utf8")];
}));
const anchor = (heading: string) => heading.toLowerCase().replace(/[^\w\s-]/g, "").trim().replace(/\s/g, "-");

test("the JSON on the docs pages is what the code really sends and accepts", () => {
  for (const [page, example] of [["/docs/widgets/stats", statsExample], ["/docs/widgets/budgets", widgetExample], ["/docs/api/budgets", budgetChangeExample], ["/docs/api/budgets", walletExample]] as const)
    assert.ok(pages.get(page)!.includes("```json\n" + JSON.stringify(example, null, 2) + "\n```"), `${page} needs the current example from lib/finance/docs-examples.ts`);
  for (const [page, text] of pages) for (const [, block] of text.matchAll(/```json\n([\s\S]*?)```/g)) assert.doesNotThrow(() => JSON.parse(block), page);
});

test("every docs link and #section exists, here and in the app", () => {
  const check = (from: string, link: string) => {
    const [path, hash] = link.split("#");
    assert.ok(pages.has(path), `${from} links to ${link}`);
    if (hash) assert.ok([...pages.get(path)!.matchAll(/^#{2,} (.+)$/gm)].some(m => anchor(m[1]) === hash), `${from}: no section ${link}`);
  };
  for (const [page, text] of pages) for (const match of text.matchAll(/(?:\]\(|href=")(\/docs[^)"]*)/g)) check(page, match[1]);
  const app = join(import.meta.dirname, "..");
  for (const dir of ["app", "components"]) for (const file of readdirSync(join(app, dir), { recursive: true, encoding: "utf8" })) {
    if (!file.endsWith(".tsx")) continue;
    for (const match of readFileSync(join(app, dir, file), "utf8").matchAll(/['"](\/docs(?:\/[\w/-]*)?(?:#[\w-]+)?)['"]/g)) check(relative(app, join(app, dir, file)), match[1]);
  }
});

test("every page is in its folder's menu, with a title and description", () => {
  for (const [page, text] of pages) assert.match(text, /^---\ntitle: .+\ndescription: .+\n---\n/, page);
  for (const folder of ["app", "assistants", "api", "widgets"]) {
    const listed = JSON.parse(readFileSync(join(root, folder, "meta.json"), "utf8")).pages as string[];
    assert.deepEqual([...listed].sort(), readdirSync(join(root, folder)).filter(f => f.endsWith(".mdx")).map(f => f.replace(".mdx", "")).sort());
    for (const name of listed) assert.ok(existsSync(join(root, folder, `${name}.mdx`)));
  }
});

test("agents get plain Markdown with full links", () => {
  assert.equal(plainMarkdown('# A\n\nSource: /docs\n\n<Cards>\n<Card title="Log" href="/docs/app/log-entries">\nType it.\n</Card>\n</Cards>\n\n## Limits [#limits]\n'),
    "# A\n\nSource: https://finance.andrewoplas.com/docs\n\n- [Log](https://finance.andrewoplas.com/docs/app/log-entries): Type it.\n\n## Limits\n");
  const index = docsIndex("# Finance Tracker\n\n- **Use the app**\n- [Stats](/docs/app/stats.md): Where it went.");
  assert.match(index, /## Use the app\n\n- \[Stats\]\(https:\/\/finance\.andrewoplas\.com\/docs\/app\/stats\.md\)/);
});
