import { test } from 'node:test';
import assert from 'node:assert/strict';
import { REGISTRY, validateSource, type SourceConfig } from './registry.ts';

test('every registry entry is valid; only reviewed sources are switched on', () => {
  for (const s of REGISTRY) assert.deepEqual(validateSource(s), [], s.id);
  const on = REGISTRY.filter(s => s.activeForFetch).map(s => s.id);
  assert.deepEqual(on, ['govuk-news']);
  for (const id of ['nasa-news', 'egypt-presidency']) {
    const s = REGISTRY.find(x => x.id === id)!;
    assert.equal(s.activeForFetch || s.allowedToProcess || s.allowedToPublishSummary, false, id);
  }
});

test('rights cannot be granted inconsistently', () => {
  const base = REGISTRY[0]!;
  const bad = (over: Partial<SourceConfig>) => validateSource({ ...base, ...over }).length > 0;
  assert.ok(bad({ allowedToProcess: false }), 'publish without process');
  assert.ok(bad({ feedUrl: 'https://evil.example/feed' }), 'feed on a foreign host');
  assert.ok(bad({ allowedHosts: ['*.gov.uk'] }), 'wildcard host');
  assert.ok(bad({ reviewedAt: null }), 'active without review');
  assert.ok(bad({ rawTextDays: 30 }), 'keeps text too long');
  assert.ok(bad({ defaultTopicId: 'made-up' }), 'topic outside taxonomy');
  assert.ok(bad({ attribution: null }), 'publishing without attribution');
});
