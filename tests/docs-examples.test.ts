import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { requestSchema } from "../lib/finance/contracts";
import { budgetChangeExample, walletExample, widgetExample } from "../lib/finance/docs-examples";

test("the request examples on /docs are accepted once their placeholders are filled", () => {
  for (const example of [budgetChangeExample, walletExample]) {
    const filled = JSON.parse(JSON.stringify(example).replace(/<[a-z-]+>/g, () => randomUUID()));
    const parsed = requestSchema.safeParse(filled);
    assert.equal(parsed.success, true, JSON.stringify(parsed.error?.issues));
  }
});

test("the widget example shows a budget and a wallet", () => {
  assert.deepEqual([widgetExample.budgets[0].left, widgetExample.budgets[0].state], ["5800.00", "on_track"]);
  assert.deepEqual([widgetExample.yearly_wallets[0].left, typeof widgetExample.yearly_wallets[0].left_if_even], ["47500.00", "string"]);
});
