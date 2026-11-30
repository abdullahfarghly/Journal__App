import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handleApi } from './router.ts';
import type { EditionRepo, ItemRow, PlaceRow } from './editions.ts';

const item = (over: Partial<ItemRow>): ItemRow => ({
  topic_id: 'ai', topic_title: 'الذكاء الاصطناعي', topic_position: 0, position: 0, is_lead: 0,
  brief_id: 'b1', article_id: 'a1', headline: 'عنوان', summary: 'ملخص قصير', canonical_url: 'https://example.com/a1',
  publisher: 'ناشر', place: null, region: null, published_at: null,
  image_src: null, image_alt: null, image_caption: null, image_width: null, image_height: null, image_credits_json: null, ...over,
});

const repo = (items: ItemRow[], places: PlaceRow[] = []): EditionRepo => ({
  latestId: async market => (market === 'eg' ? 'eg-2026-12-01' : null),
  load: async id =>
    id === 'eg-2026-12-01'
      ? { edition: { id, local_date: '2026-12-01', timezone: 'Africa/Cairo', status: 'complete' }, items, places }
      : null,
});

const get = (path: string, r: EditionRepo, method = 'GET') => handleApi(new Request(`http://local${path}`, { method }), r);

test('latest edition is grouped by topic, ordered, with the lead marked', async () => {
  const r = repo([
    item({ topic_id: 'gym', topic_title: 'جيم', topic_position: 1, brief_id: 'b3', article_id: 'a3', canonical_url: 'https://example.com/a3' }),
    item({ position: 1, brief_id: 'b2', article_id: 'a2', canonical_url: 'https://example.com/a2', is_lead: 1 }),
    item({}),
  ]);
  const res = await get('/api/editions/latest', r);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  const body: any = await res.json();
  assert.deepEqual(body.sections.map((s: any) => s.id), ['ai', 'gym']);
  assert.deepEqual(body.sections[0].stories.map((s: any) => s.id), ['a1', 'a2']);
  assert.equal(body.sections[0].leadId, 'a2');
  assert.equal(body.sections[1].leadId, 'a3');
});

test('an edition with a bad link is never sent', async () => {
  const res = await get('/api/editions/latest', repo([item({ canonical_url: 'javascript:alert(1)' })])).catch(e => e);
  assert.ok(res instanceof Error);
  assert.match(res.message, /failed validation/);
});

test('clear errors for missing data and bad input', async () => {
  const empty: EditionRepo = { latestId: async () => null, load: async () => null };
  assert.equal((await get('/api/editions/latest', empty)).status, 404);
  assert.equal((await get('/api/editions/latest?market=xx', empty)).status, 400);
  assert.equal((await get('/api/editions/..%2F..%2Fetc', empty)).status, 400);
  assert.equal((await get('/api/editions/nope', empty)).status, 404);
  assert.equal((await get('/api/editions/latest', empty, 'POST')).status, 405);
  assert.equal((await get('/api/whatever', empty)).status, 404);
  assert.deepEqual(await (await get('/api/health', empty)).json(), { ok: true });
});

test('a story image is sent only with its credits', async () => {
  const withImage = item({
    image_src: '/photos/a1.jpg', image_alt: 'وصف', image_width: 1200, image_height: 800,
    image_credits_json: JSON.stringify([{ text: 'مصور', href: 'https://example.com/p' }]),
  });
  const body: any = await (await get('/api/editions/latest', repo([withImage]))).json();
  assert.equal(body.sections[0].stories[0].image.src, '/photos/a1.jpg');

  const broken = item({ image_src: '/photos/a1.jpg', image_alt: 'وصف', image_width: 1, image_height: 1, image_credits_json: '{oops' });
  const body2: any = await (await get('/api/editions/latest', repo([broken]))).json();
  assert.equal(body2.sections[0].stories[0].image, undefined);
});

test('a place pin is sent only when the story text names it', async () => {
  const story = item({ headline: 'اجتماع في القاهرة', summary: 'ملخص قصير' });
  const cairo: PlaceRow = { article_id: 'a1', place_id: 'cairo', name_ar: 'القاهرة', kind: 'city', lat: 30.04, lon: 31.24, mention: 'القاهرة', position: 0 };
  const paris: PlaceRow = { ...cairo, place_id: 'paris', name_ar: 'باريس', lat: 48.86, lon: 2.35, mention: 'باريس', position: 1 };
  const body: any = await (await get('/api/editions/latest', repo([story], [paris, cairo]))).json();
  assert.deepEqual(body.sections[0].stories[0].places, [
    { id: 'cairo', name: 'القاهرة', kind: 'city', lat: 30.04, lon: 31.24, mention: 'القاهرة' },
  ]);
  const none: any = await (await get('/api/editions/latest', repo([story], [paris]))).json();
  assert.equal(none.sections[0].stories[0].places, undefined);
});
