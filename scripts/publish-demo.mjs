// Plays one morning of the daily cycle on your machine, offline: 05:30 fetch, summaries, 09:30 publish.
// Uses fixtures/feeds and the developer mock (marked [وهمي]); no network,
// no real database. Run: npm run publish:demo
import { readFileSync } from 'node:fs';
import { memoryDb } from '../worker/test/sqlite.ts';
import { dailyTick } from '../worker/src/publish/daily.ts';
import { localMidnightUtc, localTime } from '../worker/src/publish/clock.ts';
import { mockSummarizer } from '../worker/src/summarize/mock.ts';

const root = new URL('../', import.meta.url);
const search = JSON.parse(readFileSync(new URL('fixtures/feeds/govuk-search.json', root), 'utf8'));
const content = JSON.parse(readFileSync(new URL('fixtures/feeds/govuk-content.json', root), 'utf8'));
const fixtureFetch = async url => {
  const u = new URL(url);
  if (u.hostname !== 'www.gov.uk') return new Response('not in fixtures', { status: 404 });
  if (u.pathname === '/api/search.json') return Response.json(search);
  const page = content[u.pathname.replace('/api/content', '')];
  return page ? Response.json(page) : new Response('not found', { status: 404 });
};

const db = memoryDb();
const today = localTime(new Date()).date;
const at = (h, m) => new Date(localMidnightUtc(today).getTime() + (h * 60 + m) * 60_000);
const chain = [mockSummarizer()];
const tick = async (h, m) => {
  const r = await dailyTick({ db, now: at(h, m), fetch: fixtureFetch, chain, allowMock: true });
  console.log(`${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')} Cairo →`, JSON.stringify({ fetched: r.fetched, summarized: r.summarized, published: r.published, correction: r.correction }));
  return r;
};

console.log(`Day ${today}, offline, mock summaries (local only).`);
await tick(4, 0); // too early: nothing happens
await tick(5, 30); // fetch + summaries
await tick(9, 30); // publish
await tick(9, 45); // again: already published, nothing new
console.table(db.raw.prepare(`SELECT id, status, revision, published_at IS NOT NULL AS published, coverage_json FROM editions ORDER BY id`).all());
console.log('GOV.UK stories are filed by the organisation that published them, so one source can fill several sections (pilot rule: 3 stories from 2 sections).');
console.log('Publishing, corrections and repeat runs are checked in worker/src/publish/publish.test.ts (npm test).');
