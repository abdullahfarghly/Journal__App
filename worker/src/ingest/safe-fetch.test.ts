import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FetchError, safeFetch, type FetchLike } from './safe-fetch.ts';

const limits = { timeoutMs: 50, maxBytes: 100, maxRedirects: 2 };
const hosts = ['feeds.example'];
const code = async (p: Promise<unknown>) => {
  try {
    await p;
    return 'ok';
  } catch (e) {
    return e instanceof FetchError ? e.code : `other: ${e}`;
  }
};

test('a redirect to another host is refused, a redirect on the same host is followed', async () => {
  const f: FetchLike = async url =>
    url.endsWith('/start')
      ? new Response(null, { status: 301, headers: { location: url.includes('away') ? 'https://evil.example/x' : '/next' } })
      : new Response('fine');
  assert.equal((await safeFetch(f, 'https://feeds.example/start', hosts, limits)).body, 'fine');
  assert.equal(await code(safeFetch(f, 'https://feeds.example/away/start', hosts, limits)), 'host_not_allowed');
  assert.equal(await code(safeFetch(f, 'http://feeds.example/x', hosts, limits)), 'not_https');
});

test('size, time, status and redirect loops all have limits', async () => {
  const big: FetchLike = async () => new Response('x'.repeat(500));
  const slow: FetchLike = (_url, init) =>
    new Promise((_, reject) => init?.signal?.addEventListener('abort', () => reject(new Error('aborted'))));
  const down: FetchLike = async () => new Response('no', { status: 503 });
  const loop: FetchLike = async () => new Response(null, { status: 302, headers: { location: '/again' } });
  const offline: FetchLike = async () => {
    throw new TypeError('fetch failed');
  };
  assert.equal(await code(safeFetch(big, 'https://feeds.example/', hosts, limits)), 'too_large');
  assert.equal(await code(safeFetch(slow, 'https://feeds.example/', hosts, limits)), 'timeout');
  assert.equal(await code(safeFetch(down, 'https://feeds.example/', hosts, limits)), 'http');
  assert.equal(await code(safeFetch(loop, 'https://feeds.example/', hosts, limits)), 'too_many_redirects');
  assert.equal(await code(safeFetch(offline, 'https://feeds.example/', hosts, limits)), 'network');
});
