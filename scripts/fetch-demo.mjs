// Shows the whole path on your machine: source → fetcher → database → reader.
//
//   node scripts/fetch-demo.mjs            offline, from fixtures/feeds (made-up stories), no network
//   node scripts/fetch-demo.mjs --live     asks the real GOV.UK once, and writes the result to docs/live-source-checks.md
//   add --apply                            also loads a "partial" demo edition into the LOCAL database
//
// The demo edition uses each story's own standfirst as its text (GOV.UK allows reuse under OGL v3 with
// attribution). Real Arabic summaries come in stage 4. `npm run db:reset` brings back the archive edition.
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { memoryDb } from '../worker/test/sqlite.ts';
import { runIngest } from '../worker/src/ingest/ingest.ts';

const live = process.argv.includes('--live');
const apply = process.argv.includes('--apply');
const root = new URL('../', import.meta.url);

function fixtureFetch() {
  const search = JSON.parse(readFileSync(new URL('fixtures/feeds/govuk-search.json', root), 'utf8'));
  const content = JSON.parse(readFileSync(new URL('fixtures/feeds/govuk-content.json', root), 'utf8'));
  return async url => {
    const u = new URL(url);
    if (u.hostname !== 'www.gov.uk') return new Response('not in fixtures', { status: 404 });
    if (u.pathname === '/api/search.json') return Response.json(search);
    const page = content[u.pathname.replace('/api/content', '')];
    return page ? Response.json(page) : new Response('not found', { status: 404 });
  };
}

const db = memoryDb();
const now = new Date();
const result = await runIngest({ db, fetch: live ? (url, init) => fetch(url, init) : fixtureFetch(), now });

console.log(`\n${live ? 'LIVE' : 'OFFLINE (fixtures)'} run ${result.runId}: ${result.status}`);
console.table(result.sources.map(s => ({ source: s.sourceId, status: s.status, http: s.httpStatus ?? '', seen: s.seen, new: s.created, updated: s.updated, same: s.unchanged, refused: s.rejected, note: (s.error ?? '').slice(0, 60) })));

if (live) {
  const file = new URL('docs/live-source-checks.md', root);
  if (!existsSync(file)) {
    writeFileSync(file, '# Live source checks\n\nEach line is one real run of `npm run fetch:live`, written by the script itself.\n\n| When (UTC) | Source | Result | HTTP | Seen | New | Note |\n| --- | --- | --- | --- | --- | --- | --- |\n');
  }
  for (const s of result.sources.filter(x => x.status !== 'skipped')) {
    appendFileSync(file, `| ${now.toISOString()} | ${s.sourceId} | ${s.status} | ${s.httpStatus ?? ''} | ${s.seen} | ${s.created} | ${(s.error ?? '').replaceAll('|', '/').slice(0, 120)} |\n`);
  }
  console.log('Result written to docs/live-source-checks.md');
}

// Build a local demo edition from what was fetched, only from sources that allow publishing.
const rows = db.raw
  .prepare(
    `SELECT a.*, s.attribution FROM articles a JOIN sources s ON s.id = a.source_id
     WHERE s.allowed_to_publish_summary = 1 AND a.description IS NOT NULL
     ORDER BY a.published_at DESC NULLS LAST LIMIT 12`,
  )
  .all();
if (!rows.length) {
  console.log('Nothing publishable was fetched, so no demo edition was built.');
  process.exit(result.status === 'failed' ? 1 : 0);
}

const q = v => (v === undefined || v === null ? 'NULL' : typeof v === 'number' ? String(v) : `'${String(v).replaceAll("'", "''")}'`);
const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(now);
const editionId = `eg-${date}-local-demo`;
const lines = ['PRAGMA defer_foreign_keys = true;', `DELETE FROM edition_items WHERE edition_id = ${q(editionId)};`, `DELETE FROM editions WHERE id = ${q(editionId)};`];
const sources = db.raw.prepare(`SELECT * FROM sources WHERE id IN (${[...new Set(rows.map(r => r.source_id))].map(q).join(', ')})`).all();
for (const s of sources) {
  const cols = Object.keys(s);
  lines.push(`INSERT OR REPLACE INTO sources (${cols.join(', ')}) VALUES (${cols.map(c => q(s[c])).join(', ')});`);
}
lines.push(`INSERT INTO editions (id, market, local_date, timezone, status, revision, published_at) VALUES (${q(editionId)}, 'eg', ${q(date)}, 'Africa/Cairo', 'partial', 1, ${q(now.toISOString())});`);
rows.forEach((a, i) => {
  const { attribution, raw_text, raw_expires_at, ...article } = a;
  const cols = Object.keys(article);
  lines.push(`INSERT OR REPLACE INTO articles (${cols.join(', ')}) VALUES (${cols.map(c => q(article[c])).join(', ')});`);
  const briefId = `demo-${a.id}`;
  lines.push(
    `INSERT OR REPLACE INTO briefs (id, article_id, content_hash, prompt_version, model, status, headline, summary, created_at) VALUES (${q(briefId)}, ${q(a.id)}, ${q(a.content_hash)}, 'none', 'source-standfirst', 'ok', ${q(a.title)}, ${q(a.description)}, ${q(now.toISOString())});`,
    `INSERT INTO edition_items (edition_id, topic_id, position, brief_id, is_lead) VALUES (${q(editionId)}, ${q(a.topic_id)}, ${i}, ${q(briefId)}, ${i === 0 ? 1 : 0});`,
  );
});
mkdirSync(new URL('db/seed/', root), { recursive: true });
const out = new URL('db/seed/demo-edition.sql', root);
writeFileSync(out, lines.join('\n') + '\n');
console.log(`Demo edition ${editionId}: ${rows.length} stories -> db/seed/demo-edition.sql`);

if (apply) {
  const r = spawnSync('npx', ['wrangler', 'd1', 'execute', 'DB', '--local', '--file', 'db/seed/demo-edition.sql'], { stdio: 'inherit', shell: process.platform === 'win32' });
  if (r.status !== 0) process.exit(r.status ?? 1);
  console.log('Loaded into the LOCAL database. Open the reader: it now shows this edition as the latest.');
}
