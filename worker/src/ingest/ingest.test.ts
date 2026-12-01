import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { memoryDb } from '../../test/sqlite.ts';
import { REGISTRY, type SourceConfig } from './registry.ts';
import { backoffMs, runIngest } from './ingest.ts';
import type { FetchLike } from './safe-fetch.ts';

const search = JSON.parse(readFileSync(new URL('../../../fixtures/feeds/govuk-search.json', import.meta.url), 'utf8'));
const content = JSON.parse(readFileSync(new URL('../../../fixtures/feeds/govuk-content.json', import.meta.url), 'utf8'));
const govuk = REGISTRY.find(s => s.id === 'govuk-news')!;

/** A pretend GOV.UK that answers from the fixtures, and records every address asked. */
function fakeGovuk(state = { search: structuredClone(search), content: structuredClone(content) }) {
  const asked: string[] = [];
  const f: FetchLike = async url => {
    asked.push(url);
    const u = new URL(url);
    if (u.pathname === '/api/search.json') return Response.json(state.search);
    const page = state.content[u.pathname.replace('/api/content', '')];
    return page ? Response.json(page) : new Response('not found', { status: 404 });
  };
  return { f, asked, state };
}

const count = (db: ReturnType<typeof memoryDb>, sql: string) => (db.raw.prepare(sql).get() as { n: number }).n;
const at = (iso: string) => new Date(iso);

test('fetching twice stores each story once; the second run sees them unchanged', async () => {
  const db = memoryDb();
  const { f } = fakeGovuk();
  const first = await runIngest({ db, fetch: f, now: at('2026-11-30T05:30:00Z') });
  const gov = first.sources.find(s => s.sourceId === 'govuk-news')!;
  assert.deepEqual([gov.status, gov.created, gov.updated], ['ok', 3, 0]);
  assert.equal(first.sources.find(s => s.sourceId === 'nasa-news')!.status, 'skipped');

  const second = await runIngest({ db, fetch: f, now: at('2026-11-30T06:30:00Z') });
  const g2 = second.sources.find(s => s.sourceId === 'govuk-news')!;
  assert.deepEqual([g2.created, g2.updated, g2.unchanged], [0, 0, 3]);
  assert.equal(count(db, 'SELECT COUNT(*) AS n FROM articles'), 3);

  const row = db.raw.prepare(`SELECT * FROM articles ORDER BY published_at DESC LIMIT 1`).get() as Record<string, string>;
  assert.equal(row.published_at, '2026-11-29T09:15:00.000Z');
  assert.equal(row.published_at_source, 'govuk:first_published_at');
  assert.equal(row.published_precision, 'datetime');
  assert.equal(row.topic_id, 'world-politics', 'Department for Transport is not in the table: source default');
  const topics = db.raw.prepare(`SELECT topic_id FROM articles ORDER BY topic_id`).all().map(r => r.topic_id);
  assert.deepEqual(topics, ['climate', 'education', 'world-politics'], 'filed by publishing organisation');
  assert.match(row.raw_text!, /invented text for tests\.\nThe lane is 3 km long\./);
  assert.equal(row.raw_text!.includes('alert'), false, 'scripts never stored');
  assert.equal(row.raw_expires_at, '2026-12-02T05:30:00.000Z', 'kept 2 days, as the registry allows');
});

test('the same story under a tracking link is not a new article', async () => {
  const db = memoryDb();
  const fake = fakeGovuk();
  await runIngest({ db, fetch: fake.f, now: at('2026-11-30T05:30:00Z') });
  fake.state.search.results[0].link += '?utm_source=newsletter';
  const r = await runIngest({ db, fetch: fake.f, now: at('2026-11-30T06:00:00Z') });
  assert.equal(r.sources[0]!.created, 0);
  assert.equal(count(db, 'SELECT COUNT(*) AS n FROM articles'), 3);
});

test('new text under the same address updates the article in place and keeps its first date', async () => {
  const db = memoryDb();
  const fake = fakeGovuk();
  await runIngest({ db, fetch: fake.f, now: at('2026-11-30T05:30:00Z') });
  const path = '/government/news/test-funding-for-school-libraries';
  const before = db.raw.prepare(`SELECT id, content_hash, published_at FROM articles WHERE canonical_url LIKE ?`).get(`%${path}`) as Record<string, string>;
  fake.state.search.results[1].title = 'Test story: funding for school libraries doubled';
  fake.state.content[path].title = 'Test story: funding for school libraries doubled';
  fake.state.content[path].public_updated_at = '2026-11-30T06:00:00Z';
  const r = await runIngest({ db, fetch: fake.f, now: at('2026-11-30T07:00:00Z') });
  assert.deepEqual([r.sources[0]!.created, r.sources[0]!.updated, r.sources[0]!.unchanged], [0, 1, 2]);
  const after = db.raw.prepare(`SELECT id, title, content_hash, published_at, source_updated_at FROM articles WHERE id = ?`).get(before.id!) as Record<string, string>;
  assert.equal(after.title, 'Test story: funding for school libraries doubled');
  assert.notEqual(after.content_hash, before.content_hash);
  assert.equal(after.published_at, before.published_at);
  assert.equal(after.source_updated_at, '2026-11-30T06:00:00.000Z');
});

test('a source that does not answer waits longer each time, and the others carry on', async () => {
  const db = memoryDb();
  const dead: FetchLike = async () => {
    throw new TypeError('fetch failed');
  };
  const r1 = await runIngest({ db, fetch: dead, now: at('2026-11-30T05:30:00Z') });
  assert.equal(r1.status, 'failed');
  const src = db.raw.prepare(`SELECT failure_count, next_attempt_at, last_error FROM sources WHERE id = 'govuk-news'`).get() as Record<string, unknown>;
  assert.equal(src.failure_count, 1);
  assert.equal(src.next_attempt_at, new Date(Date.parse('2026-11-30T05:30:00Z') + backoffMs(1)).toISOString());

  const { f, asked } = fakeGovuk();
  const r2 = await runIngest({ db, fetch: f, now: at('2026-11-30T05:35:00Z') });
  assert.equal(asked.length, 0, 'not asked again before its time');
  assert.match(r2.sources[0]!.error!, /waiting until/);
  const r3 = await runIngest({ db, fetch: f, now: at('2026-11-30T06:00:00Z') });
  assert.equal(r3.sources[0]!.created, 3);
  assert.equal((db.raw.prepare(`SELECT failure_count FROM sources WHERE id = 'govuk-news'`).get() as { failure_count: number }).failure_count, 0);
  assert.equal(count(db, `SELECT COUNT(*) AS n FROM source_fetches WHERE source_id = 'govuk-news'`), 3);
  assert.ok(backoffMs(10) <= 24 * 3_600_000);
});

test('without permission to process, no text is kept; expired text is wiped', async () => {
  const db = memoryDb();
  const titlesOnly: SourceConfig = { ...govuk, allowedToProcess: false, allowedToPublishSummary: false, rawTextDays: 0 };
  const { f, asked } = fakeGovuk();
  await runIngest({ db, fetch: f, now: at('2026-11-30T05:30:00Z'), sources: [titlesOnly] });
  assert.equal(asked.filter(u => u.includes('/api/content')).length, 0, 'full text not even requested');
  assert.equal(count(db, 'SELECT COUNT(*) AS n FROM articles WHERE raw_text IS NOT NULL OR description IS NOT NULL'), 0);

  const db2 = memoryDb();
  await runIngest({ db: db2, fetch: fakeGovuk().f, now: at('2026-11-30T05:30:00Z') });
  assert.equal(count(db2, 'SELECT COUNT(*) AS n FROM articles WHERE raw_text IS NOT NULL'), 3);
  const later = await runIngest({ db: db2, fetch: fakeGovuk().f, now: at('2026-12-03T05:30:00Z') });
  assert.equal(later.purgedRawTexts, 3);
  assert.equal(count(db2, 'SELECT COUNT(*) AS n FROM articles WHERE raw_text IS NOT NULL'), 0);
});

test('an invalid registry entry is stored switched off and never fetched', async () => {
  const db = memoryDb();
  const sneaky: SourceConfig = { ...govuk, id: 'sneaky', feedUrl: 'https://evil.example/feed', allowedHosts: ['www.gov.uk'] };
  const { f, asked } = fakeGovuk();
  const r = await runIngest({ db, fetch: f, now: at('2026-11-30T05:30:00Z'), sources: [sneaky] });
  assert.equal(r.sources[0]!.status, 'skipped');
  assert.equal(asked.length, 0);
  const row = db.raw.prepare(`SELECT active_for_fetch, allowed_to_process, allowed_to_publish_summary FROM sources WHERE id = 'sneaky'`).get() as Record<string, number>;
  assert.deepEqual({ ...row }, { active_for_fetch: 0, allowed_to_process: 0, allowed_to_publish_summary: 0 });
});
