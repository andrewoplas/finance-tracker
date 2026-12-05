import assert from 'node:assert/strict';
import test from 'node:test';
import { safeNextPath } from '../lib/auth/safe-next';

test('login redirect keeps same-site paths', () => {
  assert.equal(safeNextPath('/dashboard'), '/dashboard');
  assert.equal(safeNextPath('/dashboard?view=transactions#top'), '/dashboard?view=transactions#top');
  assert.equal(safeNextPath(null), '/');
  assert.equal(safeNextPath(''), '/');
});

test('login redirect rejects other sites', () => {
  for (const next of ['@evil.com', 'https://evil.com', '//evil.com', '/\\evil.com', '\\\\evil.com', '/\tevil', 'evil.com', 'javascript:alert(1)', '/.//evil.com', '/..//evil.com', '/%0a//evil.com'.replace('%0a', '\n')]) {
    assert.equal(safeNextPath(next), '/', next);
  }
});
