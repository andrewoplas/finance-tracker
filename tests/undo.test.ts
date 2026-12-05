import assert from 'node:assert/strict';
import test from 'node:test';
import { createdRows } from '../lib/finance/undo';

test('only well-formed created rows are offered for undo', () => {
  assert.deepEqual(createdRows([{ id: 'a', revision: 1, amount: 5 }, { id: 2, revision: 1 }, null, { id: 'b' }]), [{ id: 'a', revision: 1 }]);
  assert.deepEqual(createdRows({ id: 'a', revision: 1 }), []);
  assert.deepEqual(createdRows(undefined), []);
});
