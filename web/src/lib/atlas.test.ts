import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseEdition, type EditionDTO } from '../../../shared/edition.ts';
import { cluster, fit, gather, homePoints } from './atlas.ts';

const story = (id: string, places?: object[]) => ({
  id, headline: `خبر ${id} في القاهرة وسيدني`, summary: 'ملخص', sourceUrl: `https://example.com/${id}`, publisher: 'ناشر',
  ...(places ? { places } : {}),
});
const cairo = { id: 'cairo', name: 'القاهرة', kind: 'city', lat: 30.04, lon: 31.24, mention: 'القاهرة' };
const sydney = { id: 'sydney', name: 'سيدني', kind: 'city', lat: -33.87, lon: 151.21, mention: 'سيدني' };

function edition(): EditionDTO {
  const r = parseEdition({
    id: 'e', date: '2026-12-01', timezone: 'Africa/Cairo', status: 'complete',
    sections: [{ id: 's', title: 'قسم', leadId: 'a', stories: [story('a', [cairo]), story('b', [cairo]), story('c'), story('d', [sydney])] }],
  });
  assert.ok(r.ok);
  return r.edition;
}

test('stories gather under their place; the rest say honestly why they are not on the map', () => {
  const g = gather(edition());
  assert.deepEqual(g.places.map(p => [p.place.id, p.stories.map(s => s.story.id)]), [['cairo', ['a', 'b']]]);
  assert.deepEqual(g.unplaced.map(u => [u.story.id, u.why]), [
    ['c', 'مفيش مكان مؤكد نقدر نحطه على الخريطة'],
    ['d', 'المكان برا حدود الخريطة دي'],
  ]);
});

test('the archive edition: 16 placed stories and 8 without a confirmed place', () => {
  // Same links the seed uses, so the map and the database never disagree.
  const fixture = JSON.parse(readFileSync(new URL('../../../fixtures/archive-edition.json', import.meta.url), 'utf8'));
  const { places } = JSON.parse(readFileSync(new URL('../../../fixtures/places.json', import.meta.url), 'utf8'));
  const { links } = JSON.parse(readFileSync(new URL('../../../fixtures/archive-places.json', import.meta.url), 'utf8'));
  const byId = new Map(places.map((p: any) => [p.id, p]));
  const r = parseEdition({
    id: 'x', date: fixture.editionDate, timezone: 'Africa/Cairo', status: 'archive',
    sections: fixture.sections.map((s: any) => ({
      ...s,
      stories: s.stories.map((t: any) => ({
        ...t,
        places: (links[t.id] ?? []).map((l: any) => {
          const p: any = byId.get(l.place);
          return { id: p.id, name: p.name, kind: p.kind, lat: p.lat, lon: p.lon, mention: l.mention };
        }),
      })),
    })),
  });
  assert.ok(r.ok, r.ok ? '' : r.problems.join('\n'));
  const g = gather(r.edition);
  assert.equal(g.unplaced.length, 8);
  assert.equal(new Set(g.places.flatMap(p => p.stories.map(s => s.story.id))).size, 16);
  assert.deepEqual(g.places.find(p => p.place.id === 'london')!.stories.map(s => s.story.id), ['politics-1', 'politics-2', 'politics-3', 'sport-3']);
  assert.ok(!homePoints(g.places).some(([x]) => x < 300), 'home view leaves Washington and the Americas for the side rail');
});

test('fit keeps the whole box inside the free part of the screen', () => {
  const v = fit([100, 100, 300, 200], 390, 800, { t: 190, b: 90, l: 30, r: 30 });
  const toScreen = (x: number, y: number) => [(x - v.cx) / v.s + 195, (y - v.cy) / v.s + 400];
  for (const [x, y] of [[100, 100], [300, 200]] as const) {
    const [sx, sy] = toScreen(x, y);
    assert.ok(sx! >= 29.9 && sx! <= 360.1 && sy! >= 189.9 && sy! <= 710.1, `${sx},${sy}`);
  }
});

test('pins whose labels would overlap merge; the busiest place leads the group', () => {
  const w = (members: unknown[]) => 60 + members.length * 10;
  const groups = cluster(
    [
      { x: 300, y: 100, weight: 1, width: 60, id: 'a' },
      { x: 250, y: 110, weight: 3, width: 60, id: 'b' }, // its label reaches into a's
      { x: 300, y: 200, weight: 1, width: 60, id: 'c' }, // same column, far below
      { x: 150, y: 100, weight: 1, width: 40, id: 'd' }, // clear of the group's label
    ],
    w,
  );
  assert.deepEqual(groups.map(g => g.members.map(m => m.id)), [['b', 'a'], ['c'], ['d']]);
});
