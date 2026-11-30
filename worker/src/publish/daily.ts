// One tick of the daily cycle. The cron calls it every 15 minutes (UTC); it decides by Cairo time
// what is due and does each step at most once a day. Every step is safe to repeat.
import type { SqlDb } from '../editions.ts';
import { runIngest, type IngestOptions } from '../ingest/ingest.ts';
import type { Summarizer } from '../summarize/contract.ts';
import { runSummaries } from '../summarize/run.ts';
import { FETCH_AT, PUBLISH_AT, PUBLISH_UNTIL, localMidnightUtc, localTime } from './clock.ts';
import { publishCorrections, publishEdition, type PublishOutcome } from './publish.ts';

export interface TickOptions {
  db: SqlDb;
  now: Date;
  fetch: IngestOptions['fetch'];
  chain: Summarizer[];
  allowMock?: boolean;
}

export interface TickResult {
  local: string;
  fetched: boolean;
  summarized: boolean;
  published: PublishOutcome | null;
  correction: string | null;
}

export async function dailyTick(opts: TickOptions): Promise<TickResult> {
  const { db, now } = opts;
  const local = localTime(now);
  const dayStart = localMidnightUtc(local.date).toISOString();
  const result: TickResult = { local: `${local.date} ${Math.floor(local.minutes / 60)}:${String(local.minutes % 60).padStart(2, '0')}`, fetched: false, summarized: false, published: null, correction: null };

  if (local.minutes >= FETCH_AT && local.minutes < PUBLISH_AT) {
    const ran = await db.prepare(`SELECT 1 AS x FROM runs WHERE kind = 'fetch' AND started_at >= ?1 LIMIT 1`).bind(dayStart).first();
    if (!ran) {
      await runIngest({ db, fetch: opts.fetch, now });
      result.fetched = true;
    }
  }
  const publishedToday = await db.prepare(`SELECT 1 AS x FROM editions WHERE local_date = ?1 AND published_at IS NOT NULL LIMIT 1`).bind(local.date).first();
  // Summaries retry on every tick until the edition is out; cached briefs cost nothing.
  if (local.minutes >= FETCH_AT && local.minutes < PUBLISH_UNTIL && !publishedToday && opts.chain.length) {
    await runSummaries({ db, chain: opts.chain, now });
    result.summarized = true;
  }
  if (local.minutes >= PUBLISH_AT && local.minutes < PUBLISH_UNTIL) {
    result.published = await publishEdition({ db, now, date: local.date, allowMock: opts.allowMock ?? false });
    if (result.published.outcome === 'already_published') result.correction = await publishCorrections(db, now, 'eg', local.date);
  }
  return result;
}
