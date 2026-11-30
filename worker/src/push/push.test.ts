import { test } from 'node:test';
import assert from 'node:assert/strict';
import { memoryDb } from '../../test/sqlite.ts';
import { PROMPT_VERSION } from '../summarize/contract.ts';
import { publishEdition } from '../publish/publish.ts';
import { handleApi } from '../router.ts';
import { b64url } from './b64.ts';
import { deliverDue, HOLD_MS } from './deliver.ts';
import { localAt, nextDueUtc } from './schedule.ts';
import { checkEndpoint } from './send.ts';
import { generateVapidKeys } from './vapid.ts';

type Db = ReturnType<typeof memoryDb>;
const vapid = { ...(await generateVapidKeys()), subject: 'mailto:test@example.com' };
const repo = { latestId: async () => null, load: async () => null };

async function browserKeys() {
  const pair = (await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])) as CryptoKeyPair;
  return { p256dh: b64url(await crypto.subtle.exportKey('raw', pair.publicKey)), auth: b64url(crypto.getRandomValues(new Uint8Array(16))) };
}

function seeded(): Db {
  const db = memoryDb();
  db.raw.exec(`INSERT INTO sources (id, name, publisher_ar, adapter, allowed_hosts, active_for_fetch, allowed_to_process, allowed_to_publish_summary, reviewed_at, last_success_at)
               VALUES ('src', 'Src', 'مصدر', 'rss', '["a.example"]', 1, 1, 1, '2026-11-30', '2026-12-01T03:30:00Z')`);
  [['a1', 'ai'], ['a2', 'ai'], ['a3', 'gym']].forEach(([id, topic], i) => {
    const seen = `2026-12-01T0${3 + i}:00:00Z`;
    db.raw.prepare(`INSERT INTO articles (id, source_id, canonical_url, title, publisher, fetched_at, topic_id, content_hash, first_seen_at, published_at) VALUES (?, 'src', ?, ?, 'مصدر', ?, ?, ?, ?, ?)`)
      .run(id!, `https://a.example/${id}`, `T ${id}`, seen, topic!, `h-${id}`, seen, seen);
    db.raw.prepare(`INSERT INTO briefs (id, article_id, content_hash, prompt_version, model, status, headline, summary, evidence_json, created_at, adapter, is_mock) VALUES (?, ?, ?, ?, 'test', 'ok', ?, 'ملخص', '[]', ?, 'gemini', 0)`)
      .run(`b-${id}`, id!, `h-${id}`, PROMPT_VERSION, `عنوان الخبر ${id}`, seen);
  });
  return db;
}

const api = (db: Db, now: Date, path: string, init: RequestInit & { json?: unknown; key?: string } = {}) =>
  handleApi(
    new Request(`https://journal.example${path}`, {
      method: init.method ?? 'GET',
      headers: { ...(init.json !== undefined ? { 'content-type': 'application/json' } : {}), ...(init.key ? { authorization: `Bearer ${init.key}` } : {}), ...(init.headers as Record<string, string>) },
      body: init.json !== undefined ? JSON.stringify(init.json) : undefined,
    }),
    repo,
    { db, now, publicKey: vapid.publicKey },
  );

async function subscribe(db: Db, now: Date, n = 1, time = '10:00') {
  const out: { id: string; manageKey: string; nextDue: string }[] = [];
  for (let i = 0; i < n; i++) {
    const res = await api(db, now, '/api/push/subscriptions', { method: 'POST', json: { endpoint: `https://fcm.googleapis.com/fcm/send/dev-${i}-${Math.random()}`, keys: await browserKeys(), timezone: 'Africa/Cairo', time } });
    assert.equal(res.status, 201);
    out.push((await res.json()) as { id: string; manageKey: string; nextDue: string });
  }
  return out;
}

/** A pretend push service: answers from a script and records what it received. */
function pushService(answer: (n: number) => number | Error = () => 201) {
  const calls: { url: string; headers: Headers; size: number }[] = [];
  const fetch = async (url: string, init?: RequestInit) => {
    const n = calls.length;
    calls.push({ url, headers: new Headers(init?.headers), size: (init?.body as Uint8Array).length });
    const a = answer(n);
    if (a instanceof Error) throw a;
    return new Response(null, { status: a, headers: a === 429 ? { 'retry-after': '120' } : {} });
  };
  return { calls, fetch };
}

const at = (iso: string) => new Date(iso);
const WINTER_10 = at('2026-12-01T08:00:00Z'); // 10:00 Cairo, UTC+2
const deliveries = (db: Db) => db.raw.prepare(`SELECT status, attempts, local_date, edition_id FROM deliveries ORDER BY id`).all().map(r => ({ ...r }));

test('10:00 in Cairo is 08:00 UTC in winter and 07:00 UTC in summer', () => {
  assert.equal(localAt('2026-12-01', '10:00', 'Africa/Cairo').toISOString(), '2026-12-01T08:00:00.000Z');
  assert.equal(localAt('2026-07-01', '10:00', 'Africa/Cairo').toISOString(), '2026-07-01T07:00:00.000Z');
  assert.equal(nextDueUtc('Africa/Cairo', '10:00', at('2026-12-01T07:59:00Z')).toISOString(), '2026-12-01T08:00:00.000Z');
  assert.equal(nextDueUtc('Africa/Cairo', '10:00', at('2026-12-01T08:00:00Z')).toISOString(), '2026-12-02T08:00:00.000Z');
  // Egypt moves to summer time on the last Friday of April (2026-04-24): the next morning is an hour earlier in UTC.
  assert.equal(nextDueUtc('Africa/Cairo', '10:00', at('2026-04-23T09:00:00Z')).toISOString(), '2026-04-24T07:00:00.000Z');
  assert.equal(nextDueUtc('Africa/Cairo', '10:00', at('2026-10-29T08:00:00Z')).toISOString(), '2026-10-30T08:00:00.000Z');
});

test('only known push services over https are accepted as notification targets', () => {
  assert.equal(checkEndpoint('https://fcm.googleapis.com/fcm/send/x'), null);
  assert.equal(checkEndpoint('https://web.push.apple.com/abc'), null);
  assert.equal(checkEndpoint('https://updates.push.services.mozilla.com/wpush/v2/x'), null);
  assert.match(checkEndpoint('http://fcm.googleapis.com/x')!, /https/);
  assert.match(checkEndpoint('https://evil.example/x')!, /push service/);
  assert.match(checkEndpoint('https://fcm.googleapis.com.evil.example/x')!, /push service/);
  assert.match(checkEndpoint('https://169.254.169.254/latest')!, /push service/);
});

test('subscribe, change the time, unsubscribe: only with this device\'s key', async () => {
  const db = seeded();
  const now = at('2026-12-01T06:00:00Z');
  const [mine] = await subscribe(db, now);
  const [other] = await subscribe(db, now);
  assert.equal(mine!.nextDue, '2026-12-01T08:00:00.000Z');
  assert.equal(db.raw.prepare(`SELECT COUNT(*) AS n FROM subscriptions WHERE manage_hash = ?`).get(mine!.manageKey)!.n, 0, 'the key itself is not stored');

  assert.equal((await api(db, now, `/api/push/subscriptions/${mine!.id}`, { method: 'PATCH', json: { time: '09:30' } })).status, 401);
  assert.equal((await api(db, now, `/api/push/subscriptions/${mine!.id}`, { method: 'PATCH', json: { time: '09:30' }, key: other!.manageKey })).status, 403);
  assert.equal((await api(db, now, `/api/push/subscriptions/${mine!.id}`, { method: 'DELETE', key: other!.manageKey })).status, 403);
  const changed = await api(db, now, `/api/push/subscriptions/${mine!.id}`, { method: 'PATCH', json: { time: '09:30' }, key: mine!.manageKey });
  assert.equal(changed.status, 200);
  assert.equal(((await changed.json()) as { nextDue: string }).nextDue, '2026-12-01T07:30:00.000Z');
  assert.equal((await api(db, now, `/api/push/subscriptions/${mine!.id}`, { method: 'PATCH', json: { time: '03:00' }, key: mine!.manageKey })).status, 400);
  assert.equal((await api(db, now, `/api/push/subscriptions/${mine!.id}`, { method: 'DELETE', key: mine!.manageKey })).status, 204);
  assert.equal(db.raw.prepare(`SELECT COUNT(*) AS n FROM subscriptions`).get()!.n, 1);

  const bad = await api(db, now, '/api/push/subscriptions', { method: 'POST', json: { endpoint: 'https://evil.example/x', keys: await browserKeys() } });
  assert.equal(bad.status, 400);
  const crossSite = await api(db, now, '/api/push/subscriptions', { method: 'POST', json: {}, headers: { origin: 'https://other.example' } });
  assert.equal(crossSite.status, 403);
  const off = await handleApi(new Request('https://journal.example/api/push/config'), repo, { db, now, publicKey: null });
  assert.equal(off.status, 404);
});

test('the same browser subscribing again keeps one row and gets a new key; the old key stops working', async () => {
  const db = seeded();
  const now = at('2026-12-01T06:00:00Z');
  const body = { endpoint: 'https://fcm.googleapis.com/fcm/send/same', keys: await browserKeys() };
  const first = (await (await api(db, now, '/api/push/subscriptions', { method: 'POST', json: body })).json()) as { id: string; manageKey: string };
  await publishEdition({ db, now: at('2026-12-01T07:30:00Z'), date: '2026-12-01' });
  await deliverDue({ db, now: WINTER_10, fetch: pushService().fetch, vapid });
  const again = (await (await api(db, now, '/api/push/subscriptions', { method: 'POST', json: { ...body, time: '11:00' } })).json()) as { id: string; manageKey: string };
  assert.equal(again.id, first.id);
  assert.equal(db.raw.prepare(`SELECT COUNT(*) AS n FROM subscriptions`).get()!.n, 1);
  assert.equal(db.raw.prepare(`SELECT COUNT(*) AS n FROM deliveries`).get()!.n, 1);
  assert.equal((await api(db, now, `/api/push/subscriptions/${first.id}`, { method: 'DELETE', key: first.manageKey })).status, 403);
  assert.equal((await api(db, now, `/api/push/subscriptions/${first.id}`, { method: 'DELETE', key: again.manageKey })).status, 204);
  assert.equal(db.raw.prepare(`SELECT COUNT(*) AS n FROM deliveries`).get()!.n, 0, 'unsubscribing removes its delivery records too');
});

test('at 10:00 each reader gets one notification for today\'s edition, with its headline and link', async () => {
  const db = seeded();
  await subscribe(db, at('2026-12-01T06:00:00Z'), 3);
  assert.equal((await publishEdition({ db, now: at('2026-12-01T07:30:00Z'), date: '2026-12-01' })).outcome, 'published');
  const early = pushService();
  assert.equal((await deliverDue({ db, now: at('2026-12-01T07:45:00Z'), fetch: early.fetch, vapid })).sent, 0, 'nothing before 10:00');

  const svc = pushService();
  const r = await deliverDue({ db, now: WINTER_10, fetch: svc.fetch, vapid });
  assert.equal(r.accepted, 3);
  assert.equal(svc.calls.length, 3);
  const h = svc.calls[0]!.headers;
  assert.equal(h.get('content-encoding'), 'aes128gcm');
  assert.equal(h.get('topic'), 'mj20261201');
  assert.ok(Number(h.get('ttl')) > 0 && Number(h.get('ttl')) <= 4 * 3600);
  assert.match(h.get('authorization')!, /^vapid t=.+, k=/);
  assert.deepEqual(deliveries(db).map(d => d.status), ['accepted', 'accepted', 'accepted']);
  // Again, and later in the day: nothing more. A correction (r2) does not notify again.
  db.raw.exec(`INSERT INTO editions (id, market, local_date, timezone, status, revision, published_at) VALUES ('eg-2026-12-01-r2', 'eg', '2026-12-01', 'Africa/Cairo', 'complete', 2, '2026-12-01T08:10:00Z')`);
  const again = pushService();
  await deliverDue({ db, now: at('2026-12-01T08:15:00Z'), fetch: again.fetch, vapid });
  assert.equal(again.calls.length, 0);
  // Tomorrow is queued for tomorrow.
  assert.equal(db.raw.prepare(`SELECT DISTINCT next_due_utc AS d FROM subscriptions`).get()!.d, '2026-12-02T08:00:00.000Z');
});

test('two runs at the same moment still send each reader exactly one', async () => {
  const db = seeded();
  await subscribe(db, at('2026-12-01T06:00:00Z'), 5);
  await publishEdition({ db, now: at('2026-12-01T07:30:00Z'), date: '2026-12-01' });
  const svc = pushService();
  const [a, b] = await Promise.all([deliverDue({ db, now: WINTER_10, fetch: svc.fetch, vapid }), deliverDue({ db, now: WINTER_10, fetch: svc.fetch, vapid })]);
  assert.equal(svc.calls.length, 5);
  assert.equal(new Set(svc.calls.map(c => c.url)).size, 5);
  assert.equal(a.accepted + b.accepted, 5);
  assert.equal(db.raw.prepare(`SELECT COUNT(*) AS n FROM deliveries`).get()!.n, 5);
});

test('a crash after the push service accepted, before saving: resent once with the same topic, so the phone shows one', async () => {
  const db = seeded();
  await subscribe(db, at('2026-12-01T06:00:00Z'), 1);
  await publishEdition({ db, now: at('2026-12-01T07:30:00Z'), date: '2026-12-01' });
  const svc = pushService();
  await assert.rejects(deliverDue({ db, now: WINTER_10, fetch: svc.fetch, vapid, afterSend: async () => { throw new Error('worker stopped'); } }));
  assert.deepEqual(deliveries(db).map(d => d.status), ['sending']);
  // Inside the lease nobody touches it; after it, the next run finishes the job.
  await deliverDue({ db, now: at('2026-12-01T08:01:00Z'), fetch: svc.fetch, vapid });
  assert.equal(svc.calls.length, 1);
  await deliverDue({ db, now: at('2026-12-01T08:15:00Z'), fetch: svc.fetch, vapid });
  assert.equal(svc.calls.length, 2);
  assert.equal(svc.calls[0]!.headers.get('topic'), svc.calls[1]!.headers.get('topic'));
  assert.deepEqual(deliveries(db).map(d => [d.status, d.attempts]), [['accepted', 2]]);
});

test('410 ends the subscription; 429 and 5xx retry a few times with backoff, then stop', async () => {
  const db = seeded();
  await subscribe(db, at('2026-12-01T06:00:00Z'), 2);
  await publishEdition({ db, now: at('2026-12-01T07:30:00Z'), date: '2026-12-01' });
  const svc = pushService(n => (n === 0 ? 410 : n === 1 ? 429 : 503));
  const r1 = await deliverDue({ db, now: WINTER_10, fetch: svc.fetch, vapid });
  assert.deepEqual([r1.gone, r1.retry], [1, 1]);
  assert.equal(db.raw.prepare(`SELECT COUNT(*) AS n FROM subscriptions WHERE active = 1`).get()!.n, 1);
  // Retry-After 120 s is respected: nothing a minute later.
  await deliverDue({ db, now: at('2026-12-01T08:01:00Z'), fetch: svc.fetch, vapid });
  assert.equal(svc.calls.length, 2);
  for (const t of ['08:05', '08:15', '08:35', '09:15', '10:30']) await deliverDue({ db, now: at(`2026-12-01T${t}:00Z`), fetch: svc.fetch, vapid });
  assert.equal(svc.calls.length, 5, 'four attempts in all for the retried one');
  assert.deepEqual(deliveries(db).map(d => d.status), ['gone', 'failed']);
});

test('network errors retry; a notification is not sent after it stops being useful', async () => {
  const db = seeded();
  await subscribe(db, at('2026-12-01T06:00:00Z'), 1);
  await publishEdition({ db, now: at('2026-12-01T07:30:00Z'), date: '2026-12-01' });
  const svc = pushService(() => new Error('connection reset'));
  await deliverDue({ db, now: WINTER_10, fetch: svc.fetch, vapid });
  assert.deepEqual(deliveries(db).map(d => d.status), ['pending']);
  const r = await deliverDue({ db, now: at('2026-12-01T12:30:00Z'), fetch: svc.fetch, vapid });
  assert.equal(r.expired, 1);
  assert.equal(svc.calls.length, 1);
});

test('a delayed edition holds the notification; if it never comes, no notification that day', async () => {
  const db = seeded();
  await subscribe(db, at('2026-12-01T06:00:00Z'), 1);
  const svc = pushService();
  assert.equal((await deliverDue({ db, now: WINTER_10, fetch: svc.fetch, vapid })).waiting, 1);
  // Published 20 minutes late: the notification follows it.
  await publishEdition({ db, now: at('2026-12-01T08:20:00Z'), date: '2026-12-01' });
  assert.equal((await deliverDue({ db, now: at('2026-12-01T08:30:00Z'), fetch: svc.fetch, vapid })).accepted, 1);

  const db2 = seeded();
  await subscribe(db2, at('2026-12-01T06:00:00Z'), 1);
  const late = new Date(WINTER_10.getTime() + HOLD_MS + 60_000);
  assert.equal((await deliverDue({ db: db2, now: late, fetch: svc.fetch, vapid })).skipped, 1);
  assert.equal(db2.raw.prepare(`SELECT next_due_utc AS d FROM subscriptions`).get()!.d, '2026-12-02T08:00:00.000Z');
});

test('the phone can report "shown" and "opened" with the token only; nothing identifies the reader', async () => {
  const db = seeded();
  await subscribe(db, at('2026-12-01T06:00:00Z'), 1);
  await publishEdition({ db, now: at('2026-12-01T07:30:00Z'), date: '2026-12-01' });
  await deliverDue({ db, now: WINTER_10, fetch: pushService().fetch, vapid });
  const token = db.raw.prepare(`SELECT seen_token AS t FROM deliveries`).get()!.t as string;
  assert.equal((await api(db, WINTER_10, '/api/push/seen', { method: 'POST', json: { token, event: 'shown' } })).status, 204);
  assert.equal((await api(db, WINTER_10, '/api/push/seen', { method: 'POST', json: { token, event: 'opened' } })).status, 204);
  assert.equal((await api(db, WINTER_10, '/api/push/seen', { method: 'POST', json: { token, event: 'deleted' } })).status, 400);
  const row = db.raw.prepare(`SELECT accepted_at, shown_at, opened_at FROM deliveries`).get()!;
  assert.ok(row.accepted_at && row.shown_at && row.opened_at);
});

test('measured cost of one notification (encryption + signature)', async () => {
  const { encryptPayload } = await import('./crypto.ts');
  const { vapidHeader } = await import('./vapid.ts');
  const keys = await browserKeys();
  const n = 50;
  const t0 = performance.now();
  for (let i = 0; i < n; i++) {
    await encryptPayload(keys, JSON.stringify({ title: 'جورنال الصبح', body: 'عنوان '.repeat(20) }));
    await vapidHeader('https://fcm.googleapis.com/x', vapid, WINTER_10);
  }
  const each = (performance.now() - t0) / n;
  console.log(`# one notification: ${each.toFixed(2)} ms on this machine`);
  assert.ok(each < 50);
});
