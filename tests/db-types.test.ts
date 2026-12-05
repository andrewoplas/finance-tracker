import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { generate } from '../scripts/gen-db-types';

test('types/supabase.ts matches supabase/migrations (run npm run db:types)', async () => {
  assert.equal(await readFile('types/supabase.ts', 'utf8'), await generate());
});
