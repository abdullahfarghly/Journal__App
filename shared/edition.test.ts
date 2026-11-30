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

test('images need a safe source and a credit', () => {
  const photo = { src: '/photos/politics-1.jpg', alt: 'وصف', width: 1200, height: 800, credits: [{ text: 'مصور', href: 'https://example.com' }] };
  const ok: any = archiveEdition();
  ok.sections[0].stories[0].image = photo;
  const good = parseEdition(ok);
  assert.ok(good.ok);
  assert.equal(good.edition.sections[0]!.stories[0]!.image?.src, '/photos/politics-1.jpg');

  for (const bad of [
    { ...photo, src: '/photos/../secret.jpg' },
    { ...photo, src: 'javascript:alert(1)' },
    { ...photo, credits: [] },
    { ...photo, credits: [{ text: 'x', href: 'http://insecure' }] },
    { ...photo, alt: '' },
  ]) {
    const e: any = archiveEdition();
    e.sections[0].stories[0].image = bad;
    assert.equal(parseEdition(e).ok, false, JSON.stringify(bad));
  }
});

test('places need real coordinates and words from the story', () => {
  const base = {
    id: 'e', date: '2026-12-01', timezone: 'Africa/Cairo', status: 'complete',
    sections: [{ id: 's', title: 'قسم', leadId: 'a', stories: [{
      id: 'a', headline: 'قمة في باريس', summary: 'ملخص', sourceUrl: 'https://example.com/a', publisher: 'ناشر', places: [] as unknown[],
    }] }],
  };
  const withPlaces = (places: unknown[]) => {
    const copy = structuredClone(base);
    copy.sections[0]!.stories[0]!.places = places;
    return parseEdition(copy);
  };
  const paris = { id: 'paris', name: 'باريس', kind: 'city', lat: 48.86, lon: 2.35, mention: 'باريس' };
  const ok = withPlaces([paris]);
  assert.ok(ok.ok);
  assert.deepEqual(ok.ok && ok.edition.sections[0]!.stories[0]!.places, [paris]);
  assert.ok(withPlaces([]).ok, 'no places is fine');

  for (const bad of [
    { ...paris, mention: 'لندن' },
    { ...paris, lat: 200 },
    { ...paris, lon: Number.NaN },
    { ...paris, kind: 'planet' },
    { ...paris, id: 'Paris!' },
  ]) assert.equal(withPlaces([bad]).ok, false, JSON.stringify(bad));
  assert.equal(withPlaces([paris, paris]).ok, false, 'duplicates refused');
});
