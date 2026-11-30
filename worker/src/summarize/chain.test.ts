import { test } from 'node:test';
import assert from 'node:assert/strict';
import { summarizerChain } from './chain.ts';

test('the chain follows what the server was given; the mock only when explicitly allowed', () => {
  assert.deepEqual(summarizerChain({}).map(s => s.name), []);
  assert.deepEqual(summarizerChain({ ALLOW_MOCK_SUMMARIES: '1' }).map(s => s.name), ['mock']);
  assert.deepEqual(summarizerChain({ GEMINI_API_KEY: 'k', AI: { run: async () => ({}) }, ALLOW_MOCK_SUMMARIES: '1' }).map(s => s.name), ['gemini', 'workers-ai']);
});
