// Turns the archive fixture into SQL for the local database.
// Output: db/seed/archive-edition.sql (generated, not committed).
import { readFile, writeFile, mkdir } from 'node:fs/promises';

const root = new URL('../', import.meta.url);
const fixture = JSON.parse(await readFile(new URL('fixtures/archive-edition.json', root), 'utf8'));
if (fixture.kind !== 'design-fixture') throw new Error('Unexpected fixture kind');
const { photos } = JSON.parse(await readFile(new URL('fixtures/archive-photos.json', root), 'utf8'));
const { places } = JSON.parse(await readFile(new URL('fixtures/places.json', root), 'utf8'));
const { links } = JSON.parse(await readFile(new URL('fixtures/archive-places.json', root), 'utf8'));
const placeById = new Map(places.map(p => [p.id, p]));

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

for (const p of places) {
  lines.push(
    `INSERT INTO places (id, name_ar, kind, lat, lon, aliases_json) VALUES (${q(p.id)}, ${q(p.name)}, ${q(p.kind)}, ${Number(p.lat)}, ${Number(p.lon)}, ${q(JSON.stringify(p.aliases ?? []))});`,
  );
}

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
      ...(links[story.id] ?? []).map((link, i) => {
        const place = placeById.get(link.place);
        if (!place) throw new Error(`${story.id}: unknown place ${link.place}`);
        if (link.mention !== place.name && !(place.aliases ?? []).includes(link.mention)) {
          throw new Error(`${story.id}: "${link.mention}" is not a name of ${link.place}`);
        }
        if (![story.headline, story.summary, story.place ?? ''].some(t => t.includes(link.mention))) {
          throw new Error(`${story.id}: "${link.mention}" is not in the story text`);
        }
        return `INSERT INTO article_places (article_id, place_id, mention, position) VALUES (${q(story.id)}, ${q(link.place)}, ${q(link.mention)}, ${i});`;
      }),
      `INSERT INTO edition_items (edition_id, topic_id, position, brief_id, is_lead) VALUES (${q(editionId)}, ${q(section.id)}, ${position}, ${q(`brief-${story.id}`)}, ${story.id === section.leadId ? 1 : 0});`,
    );
  });
}

await mkdir(new URL('db/seed/', root), { recursive: true });
await writeFile(new URL('db/seed/archive-edition.sql', root), lines.join('\n') + '\n');
const count = fixture.sections.reduce((n, s) => n + s.stories.length, 0);
console.log(`Seed written: ${fixture.sections.length} sections, ${count} stories, ${sources.size} sources, ${Object.keys(links).length} placed stories -> db/seed/archive-edition.sql`);
