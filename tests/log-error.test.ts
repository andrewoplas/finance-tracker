import assert from 'node:assert/strict';
import test from 'node:test';
import { describeError, logServerError, redactErrorMessage } from '../lib/server/log-error';

test('error logs keep the cause but drop financial details', () => {
  const message = redactErrorMessage("duplicate key (description, amount)=(Chosun, 1100.00) for 'Chosun lunch' by drew@example.com with ft_quick_abc123 on card 4321");
  assert.ok(!/1100|4321|Chosun|drew@|abc123/.test(message), message);
  assert.match(message, /duplicate key/);
  assert.deepEqual(describeError({ name: 'PostgrestError', code: '23505', message: 'x', details: 'amount=1100' }), { name: 'PostgrestError', code: '23505', message: 'x' });
  assert.equal(describeError(null).name, 'none');
});

test('logServerError writes one JSON line', () => {
  const lines: string[] = [];
  const original = console.error;
  console.error = (line: string) => { lines.push(line); };
  try { logServerError('quick-log', new Error('rpc failed for 250.00')); } finally { console.error = original; }
  assert.equal(lines.length, 1);
  assert.deepEqual(JSON.parse(lines[0]), { level: 'error', scope: 'quick-log', name: 'Error', message: 'rpc failed for #' });
});
