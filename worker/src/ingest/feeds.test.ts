import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFeed } from './feeds.ts';
import { htmlToText, parseSourceDate } from './text.ts';

const rss = `<?xml version="1.0"?>
<!DOCTYPE rss [<!ENTITY boom "BOOM BOOM BOOM">]>
<rss version="2.0"><channel><title>Test</title>
<item><title><![CDATA[First <b>test</b> item]]></title><link>https://news.example/a?utm_medium=rss</link>
<description>&lt;p&gt;Hello &amp;amp; welcome&lt;/p&gt;&lt;script&gt;steal()&lt;/script&gt; &boom;</description>
<pubDate>Sat, 29 Nov 2026 09:15:00 GMT</pubDate></item>
<item><title>No date</title><link>https://news.example/b</link></item>
</channel></rss>`;

const atom = `<feed xmlns="http://www.w3.org/2005/Atom"><title>T</title>
<entry><title type="html">Atom &amp;amp; entry</title><link rel="self" href="https://news.example/self"/>
<link rel="alternate" href="https://news.example/c"/><published>2026-11-28</published><updated>2026-11-29T10:00:00Z</updated>
<summary>Short summary</summary></entry></feed>`;

test('RSS: CDATA, encoded HTML and scripts become plain text; custom entities are never expanded', () => {
  const [a, b] = parseFeed(rss, 10);
  assert.equal(a!.title, 'First test item');
  assert.equal(a!.description.includes('steal'), false);
  assert.equal(a!.description.includes('BOOM'), false);
  assert.match(a!.description, /^Hello & welcome/);
  assert.equal(a!.publishedField, 'rss:pubDate');
  assert.equal(b!.published, undefined, 'a missing date stays missing');
});

test('Atom: the alternate link and the published date are used', () => {
  const [c] = parseFeed(atom, 10);
  assert.equal(c!.link, 'https://news.example/c');
  assert.equal(c!.title, 'Atom & entry');
  assert.equal(c!.publishedField, 'atom:published');
  assert.equal(parseFeed(atom + atom, 1).length, 1, 'item limit holds');
});

test('dates keep their precision, and the future is not trusted', () => {
  const now = new Date('2026-11-30T12:00:00Z');
  assert.deepEqual(parseSourceDate('2026-11-28', now), { iso: '2026-11-28', precision: 'date' });
  assert.deepEqual(parseSourceDate('Sat, 29 Nov 2026 09:15:00 GMT', now), { iso: '2026-11-29T09:15:00.000Z', precision: 'datetime' });
  assert.equal(parseSourceDate('2027-05-01T00:00:00Z', now), null);
  assert.equal(parseSourceDate('soon', now), null);
  assert.equal(htmlToText('<p>a</p><p>b&nbsp;c</p>'), 'a\nb c');
});
