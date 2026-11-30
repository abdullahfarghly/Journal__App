// /api/push/*: a browser subscribes after the reader presses the button, and only that browser can change
// or end its subscription: it holds a random manage key, and we keep only its hash.
import type { SqlDb } from '../editions.ts';
import { sha256Hex } from '../ingest/text.ts';
import { b64url, fromB64url } from './b64.ts';
import { DEFAULT_TIME, TIME_PATTERN, isTimeZone, nextDueUtc } from './schedule.ts';
import { checkEndpoint } from './send.ts';

export interface PushApiEnv {
  db: SqlDb;
  now: Date;
  publicKey: string | null;
}

const HEADERS = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' };
const json = (body: unknown, status = 200) => new Response(body === null ? null : JSON.stringify(body), { status, headers: HEADERS });
const fail = (status: number, code: string, message: string) => json({ error: { code, message } }, status);
const ID = /^[A-Za-z0-9_-]{22}$/;
const TOKEN = /^[A-Za-z0-9_-]{22}$/;

export async function handlePushApi(request: Request, url: URL, env: PushApiEnv): Promise<Response> {
  const { db, now } = env;
  const method = request.method;

  if (url.pathname === '/api/push/config' && method === 'GET') {
    if (!env.publicKey) return fail(404, 'push_off', 'Notifications are not set up on this server yet.');
    return json({ publicKey: env.publicKey, defaultTime: DEFAULT_TIME });
  }

  // Writes only from our own pages. Browsers send Origin on every cross-site POST/PATCH/DELETE.
  const origin = request.headers.get('origin');
  if (origin && origin !== url.origin) return fail(403, 'bad_origin', 'Not allowed from another site.');

  if (url.pathname === '/api/push/seen' && method === 'POST') {
    const body = await readJson(request);
    const event = body?.event;
    if (!body || typeof body.token !== 'string' || !TOKEN.test(body.token) || (event !== 'shown' && event !== 'opened')) return fail(400, 'bad_request', 'token and event are required.');
    const column = event === 'shown' ? 'shown_at' : 'opened_at';
    await db.prepare(`UPDATE deliveries SET ${column} = COALESCE(${column}, ?1) WHERE seen_token = ?2`).bind(now.toISOString(), body.token).run();
    return json(null, 204);
  }

  if (url.pathname === '/api/push/subscriptions' && method === 'POST') {
    if (!env.publicKey) return fail(404, 'push_off', 'Notifications are not set up on this server yet.');
    const body = await readJson(request);
    const parsed = parseSubscription(body, true);
    if ('error' in parsed) return fail(400, 'bad_subscription', parsed.error);
    const { endpoint, p256dh, auth, timezone, time } = parsed as Required<ParsedSub>;
    const id = b64url(crypto.getRandomValues(new Uint8Array(16)));
    const manageKey = b64url(crypto.getRandomValues(new Uint8Array(32)));
    const iso = now.toISOString();
    const due = nextDueUtc(timezone, time, now).toISOString();
    // The same browser subscribing again (it lost its key) takes over its old row with a new key: knowing the
    // endpoint is already the browser's own secret. The row keeps its id, so its delivery history stays attached.
    const row = await db
      .prepare(
        `INSERT INTO subscriptions (id, manage_hash, endpoint, p256dh, auth, market, timezone, local_time, next_due_utc, active, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, 'eg', ?6, ?7, ?8, 1, ?9, ?9)
         ON CONFLICT (endpoint) DO UPDATE SET manage_hash = excluded.manage_hash, p256dh = excluded.p256dh, auth = excluded.auth,
           timezone = excluded.timezone, local_time = excluded.local_time, next_due_utc = excluded.next_due_utc, active = 1,
           updated_at = excluded.updated_at, ended_at = NULL, end_reason = NULL
         RETURNING id`,
      )
      .bind(id, await sha256Hex(manageKey), endpoint, p256dh, auth, timezone, time, due, iso)
      .first<{ id: string }>();
    return json({ id: row?.id ?? id, manageKey, time, timezone, nextDue: due }, 201);
  }

  const m = url.pathname.match(/^\/api\/push\/subscriptions\/([^/]+)$/);
  if (m && (method === 'PATCH' || method === 'DELETE')) {
    const id = m[1]!;
    const key = (request.headers.get('authorization') ?? '').match(/^Bearer ([A-Za-z0-9_-]{43})$/)?.[1];
    if (!ID.test(id) || !key) return fail(401, 'no_key', 'This device key is required.');
    const row = await db.prepare(`SELECT manage_hash, timezone, local_time FROM subscriptions WHERE id = ?1`).bind(id).first<{ manage_hash: string; timezone: string; local_time: string }>();
    // Same answer for "no such id" and "wrong key", so ids cannot be probed.
    if (!row || !(await sameHash(row.manage_hash, await sha256Hex(key)))) return fail(403, 'not_yours', 'This subscription belongs to another device.');

    if (method === 'DELETE') {
      await db.prepare(`DELETE FROM subscriptions WHERE id = ?1`).bind(id).run();
      return json(null, 204);
    }
    const parsed = parseSubscription(await readJson(request), false);
    if ('error' in parsed) return fail(400, 'bad_subscription', parsed.error);
    const timezone = parsed.timezone ?? row.timezone;
    const time = parsed.time ?? row.local_time;
    const iso = now.toISOString();
    await db
      .prepare(
        `UPDATE subscriptions SET timezone = ?1, local_time = ?2, next_due_utc = ?3, updated_at = ?4,
           endpoint = COALESCE(?5, endpoint), p256dh = COALESCE(?6, p256dh), auth = COALESCE(?7, auth), active = 1, ended_at = NULL, end_reason = NULL
         WHERE id = ?8`,
      )
      .bind(timezone, time, nextDueUtc(timezone, time, now).toISOString(), iso, parsed.endpoint ?? null, parsed.p256dh ?? null, parsed.auth ?? null, id)
      .run();
    return json({ id, time, timezone, nextDue: nextDueUtc(timezone, time, now).toISOString() });
  }

  return fail(m || url.pathname.startsWith('/api/push/') ? 405 : 404, 'not_found', 'No such push route.');
}

interface ParsedSub {
  endpoint?: string;
  p256dh?: string;
  auth?: string;
  timezone?: string;
  time?: string;
}

function parseSubscription(body: Record<string, unknown> | null, create: boolean): ParsedSub | { error: string } {
  if (!body) return { error: 'JSON body required' };
  const out: ParsedSub = {};
  const keys = body.keys as Record<string, unknown> | undefined;
  if (create || body.endpoint !== undefined) {
    const problem = checkEndpoint(body.endpoint);
    if (problem) return { error: problem };
    if (!keys || !validKey(keys.p256dh, 65) || !validKey(keys.auth, 16)) return { error: 'keys.p256dh and keys.auth are required' };
    out.endpoint = body.endpoint as string;
    out.p256dh = keys.p256dh as string;
    out.auth = keys.auth as string;
  }
  if (body.timezone !== undefined || create) {
    const tz = body.timezone ?? 'Africa/Cairo';
    if (!isTimeZone(tz)) return { error: 'unknown time zone' };
    out.timezone = tz;
  }
  if (body.time !== undefined || create) {
    const time = body.time ?? DEFAULT_TIME;
    if (typeof time !== 'string' || !TIME_PATTERN.test(time)) return { error: 'time must be HH:MM, a quarter hour between 06:00 and 22:45' };
    out.time = time;
  }
  return out;
}

function validKey(v: unknown, bytes: number): boolean {
  if (typeof v !== 'string' || v.length > 100) return false;
  try {
    const raw = fromB64url(v);
    return raw.length === bytes && (bytes !== 65 || raw[0] === 4);
  } catch {
    return false;
  }
}

async function readJson(request: Request): Promise<Record<string, unknown> | null> {
  if (!(request.headers.get('content-type') ?? '').startsWith('application/json')) return null;
  const text = await request.text();
  if (text.length > 4096) return null;
  try {
    const v = JSON.parse(text);
    return v && typeof v === 'object' && !Array.isArray(v) ? v : null;
  } catch {
    return null;
  }
}

async function sameHash(a: string, b: string): Promise<boolean> {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
