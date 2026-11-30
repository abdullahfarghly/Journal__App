// Turns the archive fixture into SQL for the local database.
// Output: db/seed/archive-edition.sql (generated, not committed).
import { readFile, writeFile, mkdir } from 'node:fs/promises';

const root = new URL('../', import.meta.url);
const fixture = JSON.parse(await readFile(new URL('fixtures/archive-edition.json', root), 'utf8'));
if (fixture.kind !== 'design-fixture') throw new Error('Unexpected fixture kind');
const { photos } = JSON.parse(await readFile(new URL('fixtures/archive-photos.json', root), 'utf8'));

const q = value => (value === undefined || value === null ? 'NULL' : `'${String(value).replaceAll("'", "''")}'`);
const now = new Date().toISOString();
const editionId = `eg-${fixture.editionDate}-archive`;
const lines = ['PRAGMA foreign_keys = ON;'];
const sources = new Map();

fixture.sections.forEach((section, si) => {
  lines.push(`INSERT INTO sections (id, title_ar, position) VALUES (${q(section.id)}, ${q(section.title)}, ${si});`);
  lines.push(`INSERT INTO topics (id, section_id, title_ar, position) VALUES (${q(section.id)}, ${q(section.id)}, ${q(section.title)}, 0);`);
  for (const story of section.stories) {
    const url = new URL(story.sourceUrl);
    if (url.protocol !== 'https:') throw new Error(`${story.id}: source must be https`);
    const sourceId = `archive-${url.hostname}`;
    if (!sources.has(sourceId)) sources.set(sourceId, url.hostname);
  }
});

for (const [id, host] of sources) {
  lines.push(
    `INSERT INTO sources (id, name, kind, allowed_hosts, summary_rights, image_rights) VALUES (${q(id)}, ${q(host)}, 'archive', ${q(JSON.stringify([host]))}, 'unknown', 'unknown');`,
  );
}

lines.push(
  `INSERT INTO editions (id, market, local_date, timezone, status, revision, published_at) VALUES (${q(editionId)}, 'eg', ${q(fixture.editionDate)}, 'Africa/Cairo', 'archive', 1, ${q(now)});`,
);

for (const section of fixture.sections) {
  section.stories.forEach((story, position) => {
    const sourceId = `archive-${new URL(story.sourceUrl).hostname}`;
    lines.push(
      `INSERT INTO articles (id, source_id, canonical_url, title, publisher, place, region, published_at, fetched_at, topic_id) VALUES (${q(story.id)}, ${q(sourceId)}, ${q(story.sourceUrl)}, ${q(story.headline)}, ${q(story.publisher)}, ${q(story.place)}, ${q(story.region)}, NULL, ${q(now)}, ${q(section.id)});`,
      `INSERT INTO briefs (id, article_id, prompt_version, model, status, headline, summary, created_at) VALUES (${q(`brief-${story.id}`)}, ${q(story.id)}, 'archive', 'archive-fixture', 'ok', ${q(story.headline)}, ${q(story.summary)}, ${q(now)});`,
      ...(photos[story.id]
        ? [
            `INSERT INTO article_images (article_id, src, alt, caption, width, height, credits_json, rights) VALUES (${q(story.id)}, ${q(photos[story.id].src)}, ${q(photos[story.id].alt)}, ${q(photos[story.id].caption)}, ${photos[story.id].width}, ${photos[story.id].height}, ${q(JSON.stringify(photos[story.id].credits))}, 'allowed');`,
          ]
        : []),
      `INSERT INTO edition_items (edition_id, topic_id, position, brief_id, is_lead) VALUES (${q(editionId)}, ${q(section.id)}, ${position}, ${q(`brief-${story.id}`)}, ${story.id === section.leadId ? 1 : 0});`,
    );
  });
}

await mkdir(new URL('db/seed/', root), { recursive: true });
await writeFile(new URL('db/seed/archive-edition.sql', root), lines.join('\n') + '\n');
const count = fixture.sections.reduce((n, s) => n + s.stories.length, 0);
console.log(`Seed written: ${fixture.sections.length} sections, ${count} stories, ${sources.size} sources -> db/seed/archive-edition.sql`);
