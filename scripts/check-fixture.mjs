import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const file = new URL('../fixtures/archive-edition.json', import.meta.url);
const edition = JSON.parse(await readFile(file, 'utf8'));
assert.equal(edition.kind, 'design-fixture');
assert.equal(edition.editionDate, '2024-07-15');
assert.equal(edition.sections.length, 6);
const stories = edition.sections.flatMap(section => section.stories);
assert.equal(stories.length, 24);
assert.equal(new Set(stories.map(story => story.id)).size, stories.length);
for (const section of edition.sections) {
  assert(section.stories.some(story => story.id === section.leadId));
  for (const story of section.stories) {
    for (const field of ['headline', 'summary', 'publisher', 'place']) {
      assert(story[field]?.trim(), `${story.id}: missing ${field}`);
    }
    assert.equal(new URL(story.sourceUrl).protocol, 'https:');
    assert(/[\u0600-\u06FF]/u.test(story.summary));
  }
}
console.log('OK: archive 2024-07-15 | 6 sections | 24 stories | 24 unique IDs | HTTPS source fields');
