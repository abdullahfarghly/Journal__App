import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_PREFS, LEGACY_KEY, PREFS_KEY, loadPrefs, savePrefs, sanitizePrefs, type KeyValueStore } from './prefs.ts';

const memory = (init: Record<string, string> = {}): KeyValueStore & { data: Record<string, string> } => {
  const data = { ...init };
  return { data, getItem: k => data[k] ?? null, setItem: (k, v) => void (data[k] = v) };
};

test('first visit has no prefs, so the welcome screen shows', () => {
  assert.equal(loadPrefs(memory()), null);
  assert.equal(loadPrefs(null), null);
});

test('saved prefs come back the same', () => {
  const store = memory();
  savePrefs(store, { version: 1, template: 'focus', topics: ['sport', 'tech'], minutes: 10 });
  assert.deepEqual(loadPrefs(store), { version: 1, template: 'focus', topics: ['sport', 'tech'], minutes: 10 });
});

test('choices from the old reference page are carried over once, and the old key is kept', () => {
  const old = JSON.stringify({ selected: ['politics', 'space'], layout: 'bands', view: 'sheet' });
  const store = memory({ [LEGACY_KEY]: old });
  assert.deepEqual(loadPrefs(store), { version: 1, template: 'files', topics: ['politics', 'space'], minutes: 20 });
  assert.ok(store.data[PREFS_KEY]);
  assert.equal(store.data[LEGACY_KEY], old);
});

test('broken or tampered storage falls back to safe defaults', () => {
  assert.equal(loadPrefs(memory({ [PREFS_KEY]: '{not json' })), null);
  assert.deepEqual(sanitizePrefs({ template: 'evil', minutes: 999, topics: ['<script>', 'ok'] }), DEFAULT_PREFS);
  assert.equal(sanitizePrefs({ template: 'radio' }).template, 'radio');
  assert.equal(sanitizePrefs({ template: 'atlas' }).template, 'atlas');
  assert.deepEqual(sanitizePrefs({ topics: ['a', 'a', 'b'] }).topics, ['a', 'b']);
});

test('a storage that throws never breaks the reader', () => {
  const broken: KeyValueStore = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('full'); } };
  assert.equal(loadPrefs(broken), null);
  assert.doesNotThrow(() => savePrefs(broken, DEFAULT_PREFS));
});
