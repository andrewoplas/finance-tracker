import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { generate } from '../scripts/gen-finance-api';

test('public/finance-api.json matches the Zod contracts (run npm run api:schema)', async () => {
  assert.equal(await readFile('public/finance-api.json', 'utf8'), generate());
});

test('published API schemas require bearer API keys', async () => {
  const api = JSON.parse(await readFile('public/finance-api.json', 'utf8'));
  assert.equal(api.openapi, '3.1.0');
  assert.deepEqual(api.security, [{ bearerAuth: [] }]);
  assert.equal(api.components.securitySchemes.bearerAuth.scheme, 'bearer');
  assert.deepEqual(Object.keys(api.paths).sort(), ['context', 'search', 'report', 'budgets', 'audit', 'preview', 'commit'].map(a => `/api/v1/app/${a}`).sort());
  assert.equal(api.components.schemas.Request.additionalProperties, false);
  const actions = JSON.parse(await readFile('public/chatgpt-actions.json', 'utf8'));
  assert.deepEqual(actions.security, [{ bearerAuth: [] }]);
  assert.equal(actions.components.securitySchemes.bearerAuth.scheme, 'bearer');
});
