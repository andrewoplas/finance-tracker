import assert from 'node:assert/strict';
import test from 'node:test';
import { parseSettingsTab, settingsTabForHash } from '../lib/finance/settings-tabs';

test('settings tab comes from ?tab, defaulting to Profile', () => {
  assert.equal(parseSettingsTab(undefined), 'profile');
  assert.equal(parseSettingsTab('connections'), 'connections');
  assert.equal(parseSettingsTab(['data', 'tags']), 'data');
  assert.equal(parseSettingsTab('nope'), 'profile');
});

test('old one-page anchors open the tab that holds them', () => {
  assert.equal(settingsTabForHash('#connections'), 'connections');
  assert.equal(settingsTabForHash('#transaction-api'), 'connections');
  assert.equal(settingsTabForHash('#assistant-quick-log'), 'connections');
  assert.equal(settingsTabForHash('#api-keys'), 'connections');
  assert.equal(settingsTabForHash('#data'), 'data');
  assert.equal(settingsTabForHash('#organization'), 'tags');
  assert.equal(settingsTabForHash('#preferences'), 'profile');
  assert.equal(settingsTabForHash('#elsewhere'), null);
});
