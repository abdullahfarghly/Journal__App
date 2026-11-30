// Sends the morning notification. Called by the cron every 15 minutes; safe to run twice at once.
//
// 1. Due readers get one delivery row for their day (UNIQUE subscription+day), only once that day's edition
//    is published. A delayed edition holds them for up to HOLD_MS, then the day is skipped without a notification.
// 2. Rows are claimed with a short lease (UPDATE … RETURNING), so two runs never send the same row together.
// 3. 201 = accepted by the push service. 404/410 = the browser unsubscribed: stop. 429/5xx = limited retries
//    with backoff until the row expires. If we crash after the service accepted but before we saved it, the lease
//    runs out and it is sent again with the same Topic and tag, so the phone replaces it instead of showing two.
import type { SqlDb } from '../editions.ts';
import type { FetchLike } from '../ingest/safe-fetch.ts';
import { localTime } from '../publish/clock.ts';
import { b64url } from './b64.ts';
import { nextDueUtc } from './schedule.ts';
import { sendPush } from './send.ts';
import type { VapidKeys } from './vapid.ts';

export const HOLD_MS = 3 * 3_600_000;
export const TTL_S = 4 * 3600;
export const LEASE_MS = 2 * 60_000;
export const MAX_ATTEMPTS = 4;
/** Per cron run. Each send is one subrequest (Free plan: 50 per run) and a few ms of CPU. */
export const DEFAULT_BATCH = 25;

export interface DeliverOptions {
  db: SqlDb;
  now: Date;
  fetch: FetchLike;
  vapid: VapidKeys;
  batch?: number;
  /** Test hook: runs after the push service answered and before the result is saved. */
  afterSend?: (deliveryId: number) => Promise<void>;
}

export interface DeliverResult {
  queued: number;
  skipped: number;
  waiting: number;
  sent: number;
  accepted: number;
  gone: number;
  retry: number;
  failed: number;
  expired: number;
  /** Rows still pending after this run: if this keeps growing, the batch is too small. */
  backlog: number;
}

interface DueSub {
  id: string;
  market: string;
  timezone: string;
  local_time: string;
  next_due_utc: string;
}

export async function deliverDue(opts: DeliverOptions): Promise<DeliverResult> {
  const { db, now } = opts;
  const iso = now.toISOString();
  const batch = opts.batch ?? DEFAULT_BATCH;
  const r: DeliverResult = { queued: 0, skipped: 0, waiting: 0, sent: 0, accepted: 0, gone: 0, retry: 0, failed: 0, expired: 0, backlog: 0 };

  // 1. Queue due readers.
  const { results: due } = await db
    .prepare(`SELECT id, market, timezone, local_time, next_due_utc FROM subscriptions WHERE active = 1 AND next_due_utc <= ?1 ORDER BY next_due_utc LIMIT ?2`)
    .bind(iso, batch * 4)
    .all<DueSub>();
  for (const s of due) {
    const day = localTime(new Date(s.next_due_utc), s.timezone).date;
    const next = nextDueUtc(s.timezone, s.local_time, now).toISOString();
    const edition = await db
      .prepare(`SELECT id FROM editions WHERE market = ?1 AND local_date = ?2 AND published_at IS NOT NULL AND status IN ('complete', 'partial') ORDER BY revision DESC LIMIT 1`)
      .bind(s.market, day)
      .first<{ id: string }>();
    if (!edition) {
      if (now.getTime() - Date.parse(s.next_due_utc) > HOLD_MS) {
        // No edition today: no notification. The reader still opens the last one with a clear note.
        await db.prepare(`UPDATE subscriptions SET next_due_utc = ?1 WHERE id = ?2 AND next_due_utc = ?3`).bind(next, s.id, s.next_due_utc).run();
        r.skipped++;
      } else r.waiting++;
      continue;
    }
    const expires = new Date(Date.parse(s.next_due_utc) + TTL_S * 1000).toISOString();
    const token = b64url(crypto.getRandomValues(new Uint8Array(16)));
    // Both writes together: the row exists exactly when the reader's next time has moved on.
    await db.batch([
      db
        .prepare(
          `INSERT INTO deliveries (subscription_id, local_date, edition_id, status, next_attempt_at, expires_at, seen_token, created_at)
           VALUES (?1, ?2, ?3, 'pending', ?4, ?5, ?6, ?4) ON CONFLICT (subscription_id, local_date) DO NOTHING`,
        )
        .bind(s.id, day, edition.id, iso, expires, token),
      db.prepare(`UPDATE subscriptions SET next_due_utc = ?1 WHERE id = ?2`).bind(next, s.id),
    ]);
    r.queued++;
  }

  // Rows that are too late to be useful stop here.
  const expired = await db
    .prepare(`UPDATE deliveries SET status = 'expired', lease_until = NULL WHERE status IN ('pending', 'sending') AND expires_at <= ?1 AND (lease_until IS NULL OR lease_until <= ?1) RETURNING id`)
    .bind(iso)
    .all<{ id: number }>();
  r.expired = expired.results.length;

  // 2. Claim and send.
  const { results: work } = await db
    .prepare(
      `SELECT id FROM deliveries WHERE status IN ('pending', 'sending') AND next_attempt_at <= ?1 AND (lease_until IS NULL OR lease_until <= ?1)
       ORDER BY next_attempt_at LIMIT ?2`,
    )
    .bind(iso, batch)
    .all<{ id: number }>();
  const headlines = new Map<string, string | null>();
  for (const w of work) {
    const claimed = await db
      .prepare(
        `UPDATE deliveries SET status = 'sending', lease_until = ?1, attempts = attempts + 1
         WHERE id = ?2 AND status IN ('pending', 'sending') AND (lease_until IS NULL OR lease_until <= ?3) AND attempts < ?4
         RETURNING id, subscription_id, local_date, edition_id, attempts, seen_token, expires_at`,
      )
      .bind(new Date(now.getTime() + LEASE_MS).toISOString(), w.id, iso, MAX_ATTEMPTS)
      .first<{ id: number; subscription_id: string; local_date: string; edition_id: string; attempts: number; seen_token: string; expires_at: string }>();
    if (!claimed) {
      // Another run has it, or it used every attempt while crashing: close those.
      await db.prepare(`UPDATE deliveries SET status = 'failed', lease_until = NULL WHERE id = ?1 AND attempts >= ?2 AND status IN ('pending', 'sending') AND (lease_until IS NULL OR lease_until <= ?3)`).bind(w.id, MAX_ATTEMPTS, iso).run();
      continue;
    }
    const sub = await db
      .prepare(`SELECT endpoint, p256dh, auth, active FROM subscriptions WHERE id = ?1`)
      .bind(claimed.subscription_id)
      .first<{ endpoint: string; p256dh: string; auth: string; active: number }>();
    if (!sub || !sub.active) {
      await finish(db, claimed.id, 'gone', null, iso);
      r.gone++;
      continue;
    }
    if (!headlines.has(claimed.edition_id)) headlines.set(claimed.edition_id, await leadHeadline(db, claimed.edition_id));
    const headline = headlines.get(claimed.edition_id);
    const payload = JSON.stringify({
      v: 1,
      title: 'جورنال الصبح',
      body: headline ? clip(headline, 120) : 'عدد النهارده جاهز.',
      url: `/edition/${claimed.edition_id}`,
      tag: `mj-${claimed.local_date}`,
      seen: claimed.seen_token,
    });
    const ttl = Math.max(60, Math.floor((Date.parse(claimed.expires_at) - now.getTime()) / 1000));
    let status: number;
    let retryAfter: number | undefined;
    try {
      ({ status, retryAfter } = await sendPush(opts.fetch, sub, { payload, ttl, topic: `mj${claimed.local_date.replaceAll('-', '')}` }, opts.vapid, now));
    } catch (error) {
      status = 0; // network problem, or a refused endpoint
      console.warn('push_send_error', claimed.id, error instanceof Error ? error.message.slice(0, 100) : 'error');
    }
    r.sent++;
    await opts.afterSend?.(claimed.id);

    if (status >= 200 && status < 300) {
      await finish(db, claimed.id, 'accepted', status, iso);
      r.accepted++;
    } else if (status === 404 || status === 410) {
      await db.batch([
        db.prepare(`UPDATE deliveries SET status = 'gone', lease_until = NULL, last_http = ?1 WHERE id = ?2`).bind(status, claimed.id),
        db.prepare(`UPDATE subscriptions SET active = 0, ended_at = ?1, end_reason = 'gone' WHERE id = ?2`).bind(iso, claimed.subscription_id),
      ]);
      r.gone++;
    } else if ((status === 0 || status === 429 || status >= 500) && claimed.attempts < MAX_ATTEMPTS) {
      const wait = Math.max((retryAfter ?? 0) * 1000, 60_000 * 2 ** claimed.attempts);
      await db
        .prepare(`UPDATE deliveries SET status = 'pending', lease_until = NULL, last_http = ?1, next_attempt_at = ?2 WHERE id = ?3`)
        .bind(status || null, new Date(now.getTime() + wait).toISOString(), claimed.id)
        .run();
      r.retry++;
    } else {
      await finish(db, claimed.id, 'failed', status || null, iso);
      r.failed++;
    }
    // Short log: ids and codes only, never the endpoint or keys.
    console.log('push_result', JSON.stringify({ delivery: claimed.id, attempt: claimed.attempts, http: status }));
  }

  const backlog = await db.prepare(`SELECT COUNT(*) AS n FROM deliveries WHERE status IN ('pending', 'sending')`).bind().first<{ n: number }>();
  r.backlog = backlog?.n ?? 0;
  return r;
}

async function finish(db: SqlDb, id: number, status: string, http: number | null, iso: string) {
  await db
    .prepare(`UPDATE deliveries SET status = ?1, lease_until = NULL, last_http = ?2, accepted_at = CASE WHEN ?1 = 'accepted' THEN ?3 ELSE accepted_at END WHERE id = ?4`)
    .bind(status, http, iso, id)
    .run();
}

async function leadHeadline(db: SqlDb, editionId: string): Promise<string | null> {
  const row = await db
    .prepare(
      `SELECT b.headline FROM edition_items ei JOIN briefs b ON b.id = ei.brief_id JOIN topics t ON t.id = ei.topic_id JOIN sections s ON s.id = t.section_id
       WHERE ei.edition_id = ?1 ORDER BY ei.is_lead DESC, s.position, t.position, ei.position LIMIT 1`,
    )
    .bind(editionId)
    .first<{ headline: string }>();
  return row?.headline ?? null;
}

const clip = (s: string, n: number) => (s.length <= n ? s : `${s.slice(0, n - 1)}…`);
