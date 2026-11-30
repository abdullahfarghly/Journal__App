// Morning Journal service worker: the reader opens offline on the last edition it read.
// Caches: the app shell and its files, and recent editions. Never device subscriptions or any other API.
const VERSION = 'v1';
const SHELL = `mj-shell-${VERSION}`;
const FILES = `mj-files-${VERSION}`;
const EDITIONS = 'mj-editions';
const KEEP_EDITIONS = 3;

self.addEventListener('install', event => {
  event.waitUntil(precache().then(() => self.skipWaiting()));
});

// The first visit loads the page before this worker controls it, so the built files it uses are stored now:
// otherwise the very next offline open would find the page but not its script.
async function precache() {
  const shell = await caches.open(SHELL);
  await shell.addAll(['/', '/manifest.webmanifest', '/icons/icon-192.png']);
  const page = await (await shell.match('/')).text();
  const built = [...page.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map(m => m[1]);
  if (built.length) await (await caches.open(FILES)).addAll([...new Set(built)]);
}

self.addEventListener('activate', event => {
  event.waitUntil(
    caches
      .keys()
      .then(keys => Promise.all(keys.filter(k => k.startsWith('mj-') && ![SHELL, FILES, EDITIONS].includes(k)).map(k => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', event => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;

  if (url.pathname.startsWith('/api/')) {
    // Only editions are kept. Subscriptions and anything else always go to the network.
    if (/^\/api\/editions\/(latest|[a-z0-9-]{1,64})$/.test(url.pathname)) event.respondWith(editionFirstNetwork(req));
    return;
  }
  if (req.mode === 'navigate') {
    event.respondWith(fetch(req).then(res => (res.ok && put(SHELL, '/', res.clone()), res)).catch(() => caches.match('/', { cacheName: SHELL })));
    return;
  }
  if (/^\/(assets|fonts|photos|map|icons)\//.test(url.pathname)) {
    // Built files have hashed names, so a stored copy is always the right one.
    event.respondWith(caches.match(req, { cacheName: FILES }).then(hit => hit || fetch(req).then(res => (res.ok && put(FILES, req, res.clone()), res))));
  }
});

async function editionFirstNetwork(req) {
  try {
    const res = await fetchWithin(req, 6000);
    if (res.ok) {
      const copy = new Response(await res.clone().blob(), { status: 200, headers: withHeader(res.headers, 'x-mj-saved-at', new Date().toISOString()) });
      await put(EDITIONS, req, copy);
      await trim(EDITIONS, KEEP_EDITIONS);
    }
    return res;
  } catch {
    const hit = await caches.match(req, { cacheName: EDITIONS });
    if (!hit) return new Response(JSON.stringify({ error: { code: 'offline' } }), { status: 503, headers: { 'content-type': 'application/json', 'x-mj-offline': '1' } });
    return new Response(await hit.blob(), { status: 200, headers: withHeader(hit.headers, 'x-mj-offline', '1') });
  }
}

function fetchWithin(req, ms) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  // no-cache: ask the server every time (the worker keeps its own copy), so offline is noticed and said plainly.
  return fetch(req, { signal: controller.signal, cache: 'no-cache' }).finally(() => clearTimeout(timer));
}

function withHeader(headers, name, value) {
  const h = new Headers(headers);
  h.set(name, value);
  return h;
}

async function put(cacheName, key, res) {
  try {
    await (await caches.open(cacheName)).put(key, res);
  } catch {
    // Storage full or blocked: reading still works online.
  }
}

async function trim(cacheName, keep) {
  const cache = await caches.open(cacheName);
  const keys = await cache.keys();
  // "latest" is always kept; older edition ids beyond `keep` are dropped, oldest first.
  const ids = keys.filter(k => !new URL(k.url).pathname.endsWith('/latest'));
  for (const k of ids.slice(0, Math.max(0, ids.length - keep))) await cache.delete(k);
}
