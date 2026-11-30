import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canonicalUrl } from './url.ts';

const hosts = ['www.gov.uk'];

test('tracking is dropped, meaningful parameters kept and ordered, so one story has one address', () => {
  const a = canonicalUrl('https://www.gov.uk/news/a?utm_source=x&page=2&id=7#top', hosts);
  const b = canonicalUrl('http://WWW.GOV.UK:443/news/a?id=7&fbclid=abc&page=2', hosts);
  assert.equal(a, 'https://www.gov.uk/news/a?id=7&page=2');
  assert.equal(b, a);
  assert.notEqual(canonicalUrl('https://www.gov.uk/news/a?id=8', hosts), a, 'a different id is a different page');
});

test('unsafe or foreign links are refused', () => {
  for (const bad of ['javascript:alert(1)', 'data:text/html,hi', 'https://evil.example/news', 'https://user:pw@www.gov.uk/x', 'ftp://www.gov.uk/x', '//', '']) {
    assert.equal(canonicalUrl(bad, hosts), null, bad);
  }
  assert.equal(canonicalUrl('/news/b', hosts, 'https://www.gov.uk/feed'), 'https://www.gov.uk/news/b');
});
