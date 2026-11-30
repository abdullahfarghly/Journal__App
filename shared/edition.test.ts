import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseEdition, isSafeHttpsUrl } from './edition.ts';

const fixture = JSON.parse(readFileSync(new URL('../fixtures/archive-edition.json', import.meta.url), 'utf8'));

/** The archive fixture converted to the contract shape, the way the server sends it. */
function archiveEdition() {
  return {
    id: 'eg-2024-07-15-archive',
    date: fixture.editionDate,
    timezone: 'Africa/Cairo',
    status: 'archive',
    sections: fixture.sections.map((s: any) => ({
      id: s.id,
      title: s.title,
      leadId: s.leadId,
      stories: s.stories.map((t: any) => ({
        id: t.id, headline: t.headline, summary: t.summary, sourceUrl: t.sourceUrl,
        publisher: t.publisher, place: t.place, region: t.region,
      })),
    })),
  };
}

test('the archive edition passes the contract with all 24 stories', () => {
  const result = parseEdition(archiveEdition());
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.edition.sections.length, 6);
  assert.equal(result.edition.sections.flatMap(s => s.stories).length, 24);
  assert.equal(result.edition.status, 'archive');
});

test('no story gets a made-up publish time', () => {
  const result = parseEdition(archiveEdition());
  assert.ok(result.ok);
  for (const story of result.edition.sections.flatMap(s => s.stories)) assert.equal(story.publishedAt, undefined);
});

test('unsafe links are refused', () => {
  for (const bad of ['javascript:alert(1)', 'http://example.com', 'data:text/html,x', 'not a url', 42]) {
    assert.equal(isSafeHttpsUrl(bad), false, String(bad));
  }
  const edition = archiveEdition();
  edition.sections[0].stories[0].sourceUrl = 'javascript:alert(1)';
  const result = parseEdition(edition);
  assert.equal(result.ok, false);
  if (!result.ok) assert.match(result.problems.join('\n'), /sourceUrl/);
});

test('unknown fields are dropped and every problem is listed', () => {
  const edition: any = archiveEdition();
  edition.sections[0].stories[0].html = '<script>';
  const ok = parseEdition(edition);
  assert.ok(ok.ok);
  assert.equal('html' in ok.edition.sections[0]!.stories[0]!, false);

  const broken: any = archiveEdition();
  broken.status = 'live';
  broken.date = '15/07/2024';
  broken.sections[1].leadId = 'missing';
  const result = parseEdition(broken);
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.problems.length, 3);
});
