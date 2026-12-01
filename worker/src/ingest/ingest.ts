// One fetch run: sync the registry, then for each permitted source list, enrich and store articles.
// Same address twice = one article. Changed text under the same address = an update, never a duplicate.
import type { SqlDb } from '../editions.ts';
import { ADAPTERS, type Candidate } from './adapters.ts';
import { REGISTRY, validateSource, type SourceConfig } from './registry.ts';
import { DEFAULT_LIMITS, FetchError, safeFetch, type FetchLike, type FetchLimits } from './safe-fetch.ts';
import { sha256Hex } from './text.ts';
import { TOPIC_IDS } from '../../../shared/taxonomy.ts';

export interface IngestOptions {
  db: SqlDb;
  fetch: FetchLike;
  now?: Date;
  sources?: readonly SourceConfig[];
  limits?: FetchLimits;
  /** Items read from each listing. */
  maxItemsPerSource?: number;
  /** Full-text requests per run, across all sources (PROJECT.md: about 12 new articles a day to start). */
  maxEnrichPerRun?: number;
}

export interface SourceResult {
  sourceId: string;
  status: 'ok' | 'failed' | 'skipped';
  seen: number;
  created: number;
  updated: number;
  unchanged: number;
  rejected: number;
  error?: string;
  httpStatus?: number;
}

export interface RunResult {
  runId: string;
  status: 'ok' | 'partial' | 'failed';
  sources: SourceResult[];
  purgedRawTexts: number;
}

/** 15 min, 30 min, 1 h … up to a day between tries for a failing source. */
export function backoffMs(failures: number): number {
  return Math.min(15 * 60_000 * 2 ** Math.max(0, failures - 1), 24 * 3_600_000);
}

export async function articleId(sourceId: string, canonical: string): Promise<string> {
  return `${sourceId}-${(await sha256Hex(canonical)).slice(0, 16)}`;
}

export async function runIngest(opts: IngestOptions): Promise<RunResult> {
  const { db } = opts;
  const now = opts.now ?? new Date();
  const iso = now.toISOString();
  const sources = opts.sources ?? REGISTRY;
  const runId = `fetch-${iso}`;
  let enrichBudget = opts.maxEnrichPerRun ?? 12;

  await db.prepare(`INSERT INTO runs (id, kind, started_at, status) VALUES (?1, 'fetch', ?2, 'running')`).bind(runId, iso).run();
  await syncSources(db, sources);
  const purged = await purgeRawText(db, iso);

  const results: SourceResult[] = [];
  for (const source of sources) {
    const result: SourceResult = { sourceId: source.id, status: 'skipped', seen: 0, created: 0, updated: 0, unchanged: 0, rejected: 0 };
    results.push(result);
    const problems = validateSource(source);
    if (!source.activeForFetch || problems.length) {
      if (problems.length) result.error = problems.join('; ');
      continue;
    }
    const state = await db.prepare(`SELECT failure_count, next_attempt_at FROM sources WHERE id = ?1`).bind(source.id).first<{ failure_count: number; next_attempt_at: string | null }>();
    if (state?.next_attempt_at && state.next_attempt_at > iso) {
      result.error = `waiting until ${state.next_attempt_at}`;
      await logFetch(db, runId, iso, result);
      continue;
    }

    const adapter = ADAPTERS[source.adapter];
    const ctx = {
      source,
      now,
      maxItems: opts.maxItemsPerSource ?? 20,
      get: (url: string, accept?: string) => safeFetch(opts.fetch, url, source.allowedHosts, opts.limits ?? DEFAULT_LIMITS, accept),
    };
    try {
      const listing = await adapter.list(ctx);
      result.seen = listing.candidates.length + listing.rejected;
      result.rejected = listing.rejected;
      for (let c of listing.candidates) {
        const existing = await db
          .prepare(`SELECT id, title, description, source_updated_at FROM articles WHERE source_id = ?1 AND canonical_url = ?2`)
          .bind(source.id, c.url)
          .first<{ id: string; title: string; description: string | null; source_updated_at: string | null }>();
        const looksChanged = !existing || existing.title !== c.title || (source.allowedToProcess && (existing.description ?? '') !== c.description) || (c.updated !== null && c.updated !== existing.source_updated_at);
        if (!looksChanged) {
          await db.prepare(`UPDATE articles SET last_seen_at = ?1 WHERE id = ?2`).bind(iso, existing!.id).run();
          result.unchanged++;
          continue;
        }
        if (adapter.enrich && source.allowedToProcess && enrichBudget > 0) {
          enrichBudget--;
          try {
            c = await adapter.enrich(ctx, c);
          } catch (error) {
            // Keep the listing data; the full text can come on the next run.
            console.warn('enrich_failed', source.id, error instanceof Error ? error.message : error);
          }
        }
        const outcome = await upsertArticle(db, source, c, iso);
        result[outcome]++;
      }
      result.status = 'ok';
      await db
        .prepare(`UPDATE sources SET failure_count = 0, next_attempt_at = NULL, last_success_at = ?1, last_error = NULL WHERE id = ?2`)
        .bind(iso, source.id)
        .run();
    } catch (error) {
      const failures = (state?.failure_count ?? 0) + 1;
      result.status = 'failed';
      result.error = error instanceof Error ? error.message : String(error);
      if (error instanceof FetchError && error.status) result.httpStatus = error.status;
      await db
        .prepare(`UPDATE sources SET failure_count = ?1, next_attempt_at = ?2, last_error = ?3 WHERE id = ?4`)
        .bind(failures, new Date(now.getTime() + backoffMs(failures)).toISOString(), result.error.slice(0, 500), source.id)
        .run();
    }
    await logFetch(db, runId, iso, result);
  }

  const tried = results.filter(r => r.status !== 'skipped' || r.error?.startsWith('waiting'));
  const failed = tried.filter(r => r.status === 'failed').length;
  const status = failed === 0 ? 'ok' : failed === tried.length ? 'failed' : 'partial';
  await db
    .prepare(`UPDATE runs SET finished_at = ?1, status = ?2, stats_json = ?3 WHERE id = ?4`)
    .bind(new Date().toISOString(), status, JSON.stringify({ sources: results, purgedRawTexts: purged }), runId)
    .run();
  return { runId, status, sources: results, purgedRawTexts: purged };
}

async function upsertArticle(db: SqlDb, source: SourceConfig, c: Candidate, iso: string): Promise<'created' | 'updated' | 'unchanged'> {
  // What we may keep depends on the source's permissions, checked here and not only in the registry.
  const description = source.allowedToProcess ? c.description || null : null;
  const raw = source.allowedToProcess && source.rawTextDays > 0 && c.body ? c.body : null;
  const rawExpires = raw ? new Date(Date.parse(iso) + source.rawTextDays * 86_400_000).toISOString() : null;
  const hash = await sha256Hex([c.title, description ?? '', raw ?? ''].join('\n'));
  const id = await articleId(source.id, c.url);

  const existing = await db.prepare(`SELECT id, content_hash, published_at FROM articles WHERE id = ?1`).bind(id).first<{ id: string; content_hash: string | null; published_at: string | null }>();
  if (!existing) {
    await db
      .prepare(
        `INSERT INTO articles (id, source_id, canonical_url, title, publisher, region, published_at, published_at_source, published_precision,
           source_updated_at, fetched_at, topic_id, content_hash, description, raw_text, raw_expires_at, language, first_seen_at, last_seen_at, content_changed_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?11, ?11, ?11)`,
      )
      .bind(
        id, source.id, c.url, c.title, source.publisherAr, source.region,
        c.published?.iso ?? null, c.publishedField, c.published?.precision ?? null,
        c.updated, iso, c.topicId && TOPIC_IDS.has(c.topicId) ? c.topicId : source.defaultTopicId, hash, description, raw, rawExpires, c.language ?? null,
      )
      .run();
    return 'created';
  }
  if (existing.content_hash === hash) {
    await db.prepare(`UPDATE articles SET last_seen_at = ?1, source_updated_at = COALESCE(?2, source_updated_at) WHERE id = ?3`).bind(iso, c.updated, id).run();
    return 'unchanged';
  }
  // Same address, new text: update in place. The first known publish date is kept.
  await db
    .prepare(
      `UPDATE articles SET title = ?1, description = ?2, raw_text = ?3, raw_expires_at = ?4, content_hash = ?5,
         source_updated_at = COALESCE(?6, source_updated_at), fetched_at = ?7, last_seen_at = ?7, content_changed_at = ?7,
         published_at = COALESCE(published_at, ?8), published_at_source = COALESCE(published_at_source, ?9),
         published_precision = COALESCE(published_precision, ?10), language = COALESCE(?11, language)
       WHERE id = ?12`,
    )
    .bind(c.title, description, raw, rawExpires, hash, c.updated, iso, c.published?.iso ?? null, c.publishedField, c.published?.precision ?? null, c.language ?? null, id)
    .run();
  return 'updated';
}

/** The registry is the source of truth for configuration; the table keeps runtime state too. */
async function syncSources(db: SqlDb, sources: readonly SourceConfig[]): Promise<void> {
  for (const s of sources) {
    const ok = validateSource(s).length === 0;
    await db
      .prepare(
        `INSERT INTO sources (id, name, publisher_ar, adapter, feed_url, allowed_hosts, active_for_fetch, allowed_to_process,
           allowed_to_publish_summary, image_rights, raw_text_days, default_topic_id, region, attribution, license_url, policy_url, reviewed_at, review_note)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18)
         ON CONFLICT (id) DO UPDATE SET name = excluded.name, publisher_ar = excluded.publisher_ar, adapter = excluded.adapter,
           feed_url = excluded.feed_url, allowed_hosts = excluded.allowed_hosts, active_for_fetch = excluded.active_for_fetch,
           allowed_to_process = excluded.allowed_to_process, allowed_to_publish_summary = excluded.allowed_to_publish_summary,
           image_rights = excluded.image_rights, raw_text_days = excluded.raw_text_days, default_topic_id = excluded.default_topic_id,
           region = excluded.region, attribution = excluded.attribution, license_url = excluded.license_url,
           policy_url = excluded.policy_url, reviewed_at = excluded.reviewed_at, review_note = excluded.review_note`,
      )
      .bind(
        s.id, s.name, s.publisherAr, s.adapter, s.feedUrl, JSON.stringify(s.allowedHosts),
        // An invalid entry is stored switched off, so nothing downstream can use it.
        ok && s.activeForFetch ? 1 : 0, ok && s.allowedToProcess ? 1 : 0, ok && s.allowedToPublishSummary ? 1 : 0,
        s.imageRights, ok ? s.rawTextDays : 0, s.defaultTopicId, s.region, s.attribution, s.licenseUrl, s.policyUrl, s.reviewedAt, s.reviewNote,
      )
      .run();
  }
}

/** Source text is kept only as long as the source allows. */
async function purgeRawText(db: SqlDb, iso: string): Promise<number> {
  const row = await db.prepare(`SELECT COUNT(*) AS n FROM articles WHERE raw_expires_at IS NOT NULL AND raw_expires_at <= ?1`).bind(iso).first<{ n: number }>();
  await db.prepare(`UPDATE articles SET raw_text = NULL, raw_expires_at = NULL WHERE raw_expires_at IS NOT NULL AND raw_expires_at <= ?1`).bind(iso).run();
  return row?.n ?? 0;
}

async function logFetch(db: SqlDb, runId: string, iso: string, r: SourceResult): Promise<void> {
  await db
    .prepare(
      `INSERT INTO source_fetches (run_id, source_id, started_at, finished_at, status, http_status, seen, created, updated, unchanged, rejected, error)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)`,
    )
    .bind(runId, r.sourceId, iso, new Date().toISOString(), r.status, r.httpStatus ?? null, r.seen, r.created, r.updated, r.unchanged, r.rejected, r.error?.slice(0, 500) ?? null)
    .run();
}
