import { test } from 'node:test';
import assert from 'node:assert/strict';
import { memoryDb } from '../../test/sqlite.ts';
import { d1EditionRepo, rowsToEdition } from '../editions.ts';
import { PROMPT_VERSION } from '../summarize/contract.ts';
import { localMidnightUtc, localTime } from './clock.ts';
import { dailyTick } from './daily.ts';
import { publishCorrections, publishEdition } from './publish.ts';

const NOW = new Date('2026-12-01T07:35:00Z'); // 09:35 in Cairo (UTC+2 in December)

function seeded(stories: [string, string][] = [['a1', 'ai'], ['a2', 'ai'], ['a3', 'gym']]) {
  const db = memoryDb();
  db.raw.exec(`INSERT INTO sources (id, name, publisher_ar, adapter, allowed_hosts, active_for_fetch, allowed_to_process, allowed_to_publish_summary, reviewed_at, last_success_at)
               VALUES ('src', 'Src', 'مصدر', 'rss', '["a.example"]', 1, 1, 1, '2026-11-30', '2026-12-01T03:30:00Z')`);
  stories.forEach(([id, topic], i) => addStory(db, id, topic, `2026-12-01T0${3 + i}:00:00Z`));
  return db;
}

function addStory(db: ReturnType<typeof memoryDb>, id: string, topic: string, seen: string, hash = `h-${id}`) {
  db.raw.prepare(`INSERT INTO articles (id, source_id, canonical_url, title, publisher, fetched_at, topic_id, content_hash, first_seen_at, published_at)
                  VALUES (?, 'src', ?, ?, 'مصدر', ?, ?, ?, ?, ?)`).run(id, `https://a.example/${id}`, `Title ${id}`, seen, topic, hash, seen, seen);
  addBrief(db, id, hash, `ملخص الخبر ${id}`, seen);
}

function addBrief(db: ReturnType<typeof memoryDb>, article: string, hash: string, summary: string, at: string, mock = 0) {
  db.raw.prepare(`INSERT INTO briefs (id, article_id, content_hash, prompt_version, model, status, headline, summary, evidence_json, created_at, adapter, is_mock)
                  VALUES (?, ?, ?, ?, 'test', 'ok', ?, ?, '[]', ?, 'gemini', ?)`).run(`b-${article}-${hash}`, article, hash, PROMPT_VERSION, `عنوان ${article}`, summary, at, mock);
}

const editions = (db: ReturnType<typeof memoryDb>) => db.raw.prepare(`SELECT id, status, revision, published_at IS NOT NULL AS pub FROM editions ORDER BY id`).all().map(r => ({ ...r }));

test('Cairo time, summer and winter', () => {
  assert.deepEqual(localTime(new Date('2026-12-01T07:35:00Z')), { date: '2026-12-01', minutes: 9 * 60 + 35 });
  assert.deepEqual(localTime(new Date('2026-07-01T06:35:00Z')), { date: '2026-07-01', minutes: 9 * 60 + 35 }, 'UTC+3 in summer');
  assert.equal(localMidnightUtc('2026-12-01').toISOString(), '2026-11-30T22:00:00.000Z');
  assert.equal(localMidnightUtc('2026-07-01').toISOString(), '2026-06-30T21:00:00.000Z');
});

test('publishing twice, or twice at the same moment, gives exactly one edition', async () => {
  const db = seeded();
  const first = await publishEdition({ db, now: NOW, date: '2026-12-01' });
  assert.deepEqual(first, { outcome: 'published', editionId: 'eg-2026-12-01-r1', status: 'complete', stories: 3, sections: 2 });
  assert.equal((await publishEdition({ db, now: NOW, date: '2026-12-01' })).outcome, 'already_published');

  const db2 = seeded();
  const both = await Promise.all([publishEdition({ db: db2, now: NOW, date: '2026-12-01' }), publishEdition({ db: db2, now: NOW, date: '2026-12-01' })]);
  assert.deepEqual(both.map(b => b.outcome).sort(), ['already_published', 'published']);
  assert.equal(db2.raw.prepare(`SELECT COUNT(*) AS n FROM edition_items`).get()!.n, 3);
});

test('a failure in the middle of writing leaves nothing half-published', async () => {
  const db = seeded();
  db.failOn.pattern = /INSERT INTO edition_items/;
  await assert.rejects(publishEdition({ db, now: NOW, date: '2026-12-01' }));
  assert.deepEqual(editions(db), []);
  assert.equal(db.raw.prepare(`SELECT COUNT(*) AS n FROM edition_items`).get()!.n, 0);
  db.failOn.pattern = null;
  assert.equal((await publishEdition({ db, now: NOW, date: '2026-12-01' })).outcome, 'published');
});

test('below the coverage rule nothing is published, and readers keep the last edition', async () => {
  const db = seeded([['a1', 'ai'], ['a2', 'ai'], ['a3', 'software']]); // 3 stories but one section
  const r = await publishEdition({ db, now: NOW, date: '2026-12-01' });
  assert.equal(r.outcome, 'delayed');
  assert.deepEqual(editions(db), [{ id: 'eg-2026-12-01-delayed', status: 'delayed', revision: 0, pub: 0 }]);
  assert.equal(await d1EditionRepo(db).latestId('eg'), null);
});

test('mock summaries and stories from earlier editions never reach a real edition', async () => {
  const db = seeded([['a1', 'ai'], ['a2', 'gym']]);
  addStory(db, 'm1', 'football', '2026-12-01T05:00:00Z', 'h-m1');
  db.raw.exec(`UPDATE briefs SET is_mock = 1 WHERE article_id = 'm1'`);
  assert.equal((await publishEdition({ db, now: NOW, date: '2026-12-01' })).outcome, 'delayed', 'only 2 real stories');
  assert.equal((await publishEdition({ db, now: NOW, date: '2026-12-01', allowMock: true })).outcome, 'published');
  // Next day: yesterday's stories are not repeated.
  const tomorrow = new Date('2026-12-02T07:35:00Z');
  addStory(db, 'n1', 'ai', '2026-12-02T03:00:00Z');
  const next = await publishEdition({ db, now: tomorrow, date: '2026-12-02', allowMock: true });
  assert.equal(next.outcome, 'delayed');
  assert.equal(next.outcome === 'delayed' && next.stories, 1);
});

test('a missing source today marks the edition partial', async () => {
  const db = seeded();
  db.raw.exec(`UPDATE sources SET last_success_at = '2026-11-29T03:30:00Z'`);
  const r = await publishEdition({ db, now: NOW, date: '2026-12-01' });
  assert.equal(r.outcome === 'published' && r.status, 'partial');
});

test('a summary that changes after publishing gets a dated, visible correction; the first version stays', async () => {
  const db = seeded();
  await publishEdition({ db, now: NOW, date: '2026-12-01' });
  assert.equal(await publishCorrections(db, NOW), null, 'nothing changed yet');
  db.raw.exec(`UPDATE articles SET content_hash = 'h-a1-v2' WHERE id = 'a1'`);
  addBrief(db, 'a1', 'h-a1-v2', 'ملخص مصحح للخبر', '2026-12-01T08:00:00Z');
  const later = new Date('2026-12-01T08:05:00Z');
  assert.equal(await publishCorrections(db, later), 'eg-2026-12-01-r2');
  assert.equal(await publishCorrections(db, later), null, 'not twice');

  const repo = d1EditionRepo(db);
  assert.equal(await repo.latestId('eg'), 'eg-2026-12-01-r2');
  const r2 = await repo.load('eg-2026-12-01-r2');
  const story = rowsToEdition(r2!.edition, r2!.items).sections.flatMap(s => s.stories).find(s => s.id === 'a1')!;
  assert.equal(story.summary, 'ملخص مصحح للخبر');
  assert.deepEqual(story.correction, { at: '2026-12-01T08:05:00.000Z', note: 'المصدر عدّل الخبر بعد النشر، فحدّثنا الملخص.' });
  const r1 = await repo.load('eg-2026-12-01-r1');
  assert.equal(rowsToEdition(r1!.edition, r1!.items).sections.flatMap(s => s.stories).find(s => s.id === 'a1')!.summary, 'ملخص الخبر a1');
});

test('the daily tick does each step once, at the right Cairo time', async () => {
  const db = seeded();
  let fetches = 0;
  const fetch = async () => (fetches++, new Response('down', { status: 503 }));
  const early = await dailyTick({ db, now: new Date('2026-12-01T02:00:00Z'), fetch, chain: [] }); // 04:00 Cairo
  assert.deepEqual([early.fetched, early.published], [false, null]);
  await dailyTick({ db, now: new Date('2026-12-01T03:31:00Z'), fetch, chain: [] }); // 05:31
  await dailyTick({ db, now: new Date('2026-12-01T03:46:00Z'), fetch, chain: [] });
  assert.equal(fetches, 1, 'fetched once');
  const pub = await dailyTick({ db, now: NOW, fetch, chain: [] });
  assert.equal(pub.published?.outcome, 'published');
  const again = await dailyTick({ db, now: new Date('2026-12-01T07:50:00Z'), fetch, chain: [] });
  assert.equal(again.published?.outcome, 'already_published');
});
