import assert from 'node:assert/strict';
import test from 'node:test';
import { describeError, logServerError, redactErrorMessage } from '../lib/server/log-error';

test('error logs keep the cause but drop financial details', () => {
  const message = redactErrorMessage("duplicate key (description, amount)=(Chosun, 1100.00) for 'Chosun lunch' by drew@example.com with ft_quick_abc123 on card 4321");
  assert.ok(!/1100|4321|Chosun|drew@|abc123/.test(message), message);
  assert.match(message, /duplicate key/);
  assert.deepEqual(describeError({ name: 'PostgrestError', code: '23505', message: 'x', details: 'amount=1100' }), { name: 'PostgrestError', code: '23505', message: 'x' });
  assert.equal(describeError(null).name, 'none');
  assert.equal(redactErrorMessage('invalid input syntax for type uuid: "Chosun lunch"'), 'invalid input syntax for type uuid: "…"');
  assert.equal(redactErrorMessage('sms "BPI: You spent PHP 1,100.00 at CHOSUN"'), 'sms "…"');
  assert.ok(!/Drew|coffee/.test(redactErrorMessage(`value "Drew's coffee" and 'x'`)));
  let parseError: unknown;
  try { JSON.parse('Sure! Here is Chosun 1100'); } catch (error) { parseError = error; }
  const parsed = describeError(parseError);
  assert.equal(parsed.name, 'SyntaxError');
  assert.ok(!/Sure|Chosun|1100/.test(parsed.message ?? ''), parsed.message);
});

test('logServerError writes one JSON line', () => {
  const lines: string[] = [];
  const original = console.error;
  console.error = (line: string) => { lines.push(line); };
  try { logServerError('quick-log', new Error('rpc failed for 250.00')); } finally { console.error = original; }
  assert.equal(lines.length, 1);
  assert.deepEqual(JSON.parse(lines[0]), { level: 'error', scope: 'quick-log', name: 'Error', message: 'rpc failed for #' });
});
