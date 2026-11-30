import { test } from 'node:test';
import assert from 'node:assert/strict';
import { memoryDb } from '../../test/sqlite.ts';
import type { Summarizer } from './contract.ts';
import { mockSummarizer } from './mock.ts';
import { runSummaries } from './run.ts';

function seeded() {
  const db = memoryDb();
  db.raw.exec(`
    INSERT INTO sources (id, name, publisher_ar, adapter, allowed_hosts, allowed_to_process, allowed_to_publish_summary)
      VALUES ('open', 'Open', 'مفتوح', 'rss', '["a.example"]', 1, 1), ('closed', 'Closed', 'مقفول', 'rss', '["b.example"]', 0, 0);
    INSERT INTO articles (id, source_id, canonical_url, title, publisher, fetched_at, content_hash, raw_text, published_at)
      VALUES ('a1', 'open', 'https://a.example/1', 'Council vote', 'مفتوح', '2026-11-30', 'h1', 'The council voted on 14 May to open the library in June. The decision passed by 7 votes to 2.', '2026-11-30T05:00:00Z'),
             ('a2', 'open', 'https://a.example/2', 'Teaser', 'مفتوح', '2026-11-30', 'h2', 'Soon.', '2026-11-30T04:00:00Z'),
             ('b1', 'closed', 'https://b.example/1', 'Closed story', 'مقفول', '2026-11-30', 'h3', 'Text we may not process at all, even though it is long enough.', '2026-11-30T03:00:00Z');
  `);
  return db;
}
const briefs = (db: ReturnType<typeof memoryDb>) => db.raw.prepare(`SELECT article_id, adapter, status, is_mock FROM briefs ORDER BY created_at, article_id, adapter`).all().map(r => ({ ...r }));

test('each article is summarised once for everyone; closed sources are never sent to a model', async () => {
  const db = seeded();
  const r1 = await runSummaries({ db, chain: [mockSummarizer()], now: new Date('2026-11-30T09:00:00Z') });
  assert.deepEqual([r1.ok, r1.abstained, r1.calls], [1, 1, 2]);
  assert.deepEqual(briefs(db), [
    { article_id: 'a1', adapter: 'mock', status: 'ok', is_mock: 1 },
    { article_id: 'a2', adapter: 'mock', status: 'abstain', is_mock: 1 },
  ]);
  const r2 = await runSummaries({ db, chain: [mockSummarizer()], now: new Date('2026-11-30T09:30:00Z') });
  assert.equal(r2.calls, 0, 'cached: nothing to do');
  db.raw.exec(`UPDATE articles SET content_hash = 'h1-new' WHERE id = 'a1'`);
  const r3 = await runSummaries({ db, chain: [mockSummarizer()], now: new Date('2026-11-30T10:00:00Z') });
  assert.equal(r3.calls, 1, 'changed text gets a new summary');
});

test('a bad reply from the first model falls back to the second; if both fail the story waits', async () => {
  const db = seeded();
  const broken: Summarizer = { name: 'gemini', model: 'g', isMock: false, complete: async () => ({ raw: 'not json', model: 'g', costMicros: 5 }) };
  const r = await runSummaries({ db, chain: [broken, mockSummarizer()], now: new Date('2026-11-30T09:00:00Z') });
  assert.equal(r.ok, 1);
  const a1 = briefs(db).filter(b => b.article_id === 'a1');
  assert.deepEqual(a1.map(b => [b.adapter, b.status]), [['gemini', 'rejected'], ['mock', 'ok']]);

  const db2 = seeded();
  const r2 = await runSummaries({ db: db2, chain: [broken], now: new Date('2026-11-30T09:00:00Z') });
  assert.equal(r2.failed, 2);
  assert.equal(db2.raw.prepare(`SELECT COUNT(*) AS n FROM briefs WHERE status IN ('ok','abstain')`).get()!.n, 0);
});

test('the internal daily stop holds, with no paid fallback', async () => {
  const db = seeded();
  let calls = 0;
  const real: Summarizer = { name: 'gemini', model: 'g', isMock: false, complete: async () => (calls++, { raw: '{"status":"abstain","reason":"x"}', model: 'g', costMicros: 0 }) };
  const r = await runSummaries({ db, chain: [real], now: new Date('2026-11-30T09:00:00Z'), maxCallsPerDay: 1 });
  assert.equal(calls, 1);
  assert.equal(r.skippedForBudget, 1);
});
