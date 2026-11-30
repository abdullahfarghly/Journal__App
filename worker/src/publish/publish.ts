// Builds today's edition from checked briefs and publishes it in one atomic write.
// Running it again, or twice at once, never publishes a second copy.
import type { SqlDb } from '../editions.ts';
import { PROMPT_VERSION } from '../summarize/contract.ts';
import { localMidnightUtc } from './clock.ts';

export interface PublishOptions {
  db: SqlDb;
  now: Date;
  /** Local calendar date of the edition (Cairo). */
  date: string;
  market?: string;
  timezone?: string;
  /** Only on a developer machine: mock summaries may fill a local edition. */
  allowMock?: boolean;
  /** Pilot coverage rule: at least this many stories from at least this many sections. */
  minStories?: number;
  minSections?: number;
  maxPerTopic?: number;
  maxStories?: number;
}

export type PublishOutcome =
  | { outcome: 'published'; editionId: string; status: 'complete' | 'partial'; stories: number; sections: number }
  | { outcome: 'already_published'; editionId: string }
  | { outcome: 'delayed'; reason: string; stories: number; sections: number };

interface Candidate {
  article_id: string;
  brief_id: string;
  topic_id: string;
  section_id: string;
  published_at: string | null;
  first_seen_at: string | null;
}

export const editionIdFor = (market: string, date: string, revision: number) => `${market}-${date}-r${revision}`;

export async function publishEdition(opts: PublishOptions): Promise<PublishOutcome> {
  const { db, now, date } = opts;
  const market = opts.market ?? 'eg';
  const timezone = opts.timezone ?? 'Africa/Cairo';

  const existing = await publishedFor(db, market, date);
  if (existing) return { outcome: 'already_published', editionId: existing };

  // Stories first seen in the last 36 hours, with a checked brief for their current text,
  // never repeated from an earlier edition.
  const since = new Date(now.getTime() - 36 * 3_600_000).toISOString();
  const { results } = await db
    .prepare(
      `SELECT a.id AS article_id, b.id AS brief_id, a.topic_id, t.section_id, a.published_at, a.first_seen_at
       FROM articles a
       JOIN sources s ON s.id = a.source_id AND s.allowed_to_publish_summary = 1
       JOIN topics t ON t.id = a.topic_id AND t.active = 1
       JOIN briefs b ON b.id = (
         SELECT b2.id FROM briefs b2
         WHERE b2.article_id = a.id AND b2.content_hash = a.content_hash AND b2.prompt_version = ?1
           AND b2.status = 'ok' AND (b2.is_mock = 0 OR ?2 = 1)
           AND (b2.review_verdict IS NULL OR b2.review_verdict = 'publishable')
         ORDER BY b2.created_at DESC LIMIT 1)
       WHERE a.first_seen_at >= ?3 AND a.first_seen_at <= ?4
         AND NOT EXISTS (
           SELECT 1 FROM edition_items ei JOIN editions e ON e.id = ei.edition_id JOIN briefs ob ON ob.id = ei.brief_id
           WHERE ob.article_id = a.id AND e.published_at IS NOT NULL AND e.local_date < ?5)
       ORDER BY a.published_at IS NULL, a.published_at DESC, a.first_seen_at DESC`,
    )
    .bind(PROMPT_VERSION, opts.allowMock ? 1 : 0, since, now.toISOString(), date)
    .all<Candidate>();

  // Newest first inside each topic: an order we can explain. A topic keeps at most maxPerTopic.
  const perTopic = new Map<string, Candidate[]>();
  const seen = new Set<string>();
  let total = 0;
  for (const c of results) {
    if (seen.has(c.article_id) || total >= (opts.maxStories ?? 60)) continue;
    const list = perTopic.get(c.topic_id) ?? [];
    if (list.length >= (opts.maxPerTopic ?? 8)) continue;
    list.push(c);
    perTopic.set(c.topic_id, list);
    seen.add(c.article_id);
    total++;
  }
  const sections = new Set([...perTopic.values()].flat().map(c => c.section_id));
  const coverage = { stories: total, sections: sections.size, topics: perTopic.size };

  if (total < (opts.minStories ?? 3) || sections.size < (opts.minSections ?? 2)) {
    const reason = `coverage below the pilot rule: ${total} stories in ${sections.size} sections`;
    await db
      .prepare(
        `INSERT INTO editions (id, market, local_date, timezone, status, revision, published_at, built_at, coverage_json)
         VALUES (?1, ?2, ?3, ?4, 'delayed', 0, NULL, ?5, ?6)
         ON CONFLICT (id) DO UPDATE SET built_at = excluded.built_at, coverage_json = excluded.coverage_json`,
      )
      .bind(`${market}-${date}-delayed`, market, date, timezone, now.toISOString(), JSON.stringify({ ...coverage, reason }))
      .run();
    return { outcome: 'delayed', reason, stories: total, sections: sections.size };
  }

  // Partial when an active source did not succeed today: readers see "عدد ناقص أقسام".
  const failing = await db
    .prepare(`SELECT COUNT(*) AS n FROM sources WHERE active_for_fetch = 1 AND (last_success_at IS NULL OR last_success_at < ?1)`)
    .bind(localMidnightUtc(date, timezone).toISOString())
    .first<{ n: number }>();
  const status = (failing?.n ?? 0) > 0 ? 'partial' : 'complete';
  const editionId = editionIdFor(market, date, 1);

  const statements = [
    db
      .prepare(
        `INSERT INTO editions (id, market, local_date, timezone, status, revision, published_at, built_at, coverage_json)
         VALUES (?1, ?2, ?3, ?4, ?5, 1, ?6, ?6, ?7)`,
      )
      .bind(editionId, market, date, timezone, status, now.toISOString(), JSON.stringify(coverage)),
  ];
  for (const [topicId, list] of perTopic) {
    list.forEach((c, position) =>
      statements.push(
        db
          .prepare(`INSERT INTO edition_items (edition_id, topic_id, position, brief_id, is_lead) VALUES (?1, ?2, ?3, ?4, ?5)`)
          .bind(editionId, topicId, position, c.brief_id, position === 0 ? 1 : 0),
      ),
    );
  }
  try {
    await db.batch(statements);
  } catch (error) {
    // Another run got there first (same id or same market/date/revision): that is success, not a duplicate.
    const winner = await publishedFor(db, market, date);
    if (winner) return { outcome: 'already_published', editionId: winner };
    throw error;
  }
  return { outcome: 'published', editionId, status, stories: total, sections: sections.size };
}

async function publishedFor(db: SqlDb, market: string, date: string): Promise<string | null> {
  const row = await db
    .prepare(`SELECT id FROM editions WHERE market = ?1 AND local_date = ?2 AND published_at IS NOT NULL ORDER BY revision DESC LIMIT 1`)
    .bind(market, date)
    .first<{ id: string }>();
  return row?.id ?? null;
}

/**
 * When a published story's text changed and got a new checked brief, publish a dated revision of the
 * edition that swaps in the new brief and shows a correction note. The old revision stays as it was.
 */
export async function publishCorrections(db: SqlDb, now: Date, market = 'eg', date?: string): Promise<string | null> {
  const latest = await db
    .prepare(
      `SELECT id, local_date, timezone, status, revision FROM editions
       WHERE market = ?1 AND published_at IS NOT NULL AND status IN ('complete', 'partial') ${date ? 'AND local_date = ?2' : ''}
       ORDER BY local_date DESC, revision DESC LIMIT 1`,
    )
    .bind(...(date ? [market, date] : [market]))
    .first<{ id: string; local_date: string; timezone: string; status: string; revision: number }>();
  if (!latest) return null;

  const { results: items } = await db
    .prepare(
      `SELECT ei.topic_id, ei.position, ei.is_lead, ei.brief_id AS old_brief, ob.article_id,
              (SELECT nb.id FROM briefs nb JOIN articles a ON a.id = nb.article_id
               WHERE nb.article_id = ob.article_id AND nb.status = 'ok' AND nb.is_mock = ob.is_mock
                 AND nb.content_hash = a.content_hash AND nb.prompt_version = ?2 AND nb.id <> ob.id
                 AND (nb.review_verdict IS NULL OR nb.review_verdict = 'publishable')
                 AND (ob.content_hash IS NULL OR nb.content_hash <> ob.content_hash)
               ORDER BY nb.created_at DESC LIMIT 1) AS new_brief
       FROM edition_items ei JOIN briefs ob ON ob.id = ei.brief_id
       WHERE ei.edition_id = ?1`,
    )
    .bind(latest.id, PROMPT_VERSION)
    .all<{ topic_id: string; position: number; is_lead: number; old_brief: string; article_id: string; new_brief: string | null }>();
  const changed = items.filter(i => i.new_brief);
  if (!changed.length) return null;

  const revision = latest.revision + 1;
  const id = editionIdFor(market, latest.local_date, revision);
  const iso = now.toISOString();
  const statements = [
    db
      .prepare(
        `INSERT INTO editions (id, market, local_date, timezone, status, revision, published_at, built_at, replaces_id, coverage_json)
         SELECT ?1, market, local_date, timezone, status, ?2, ?3, ?3, id, coverage_json FROM editions WHERE id = ?4`,
      )
      .bind(id, revision, iso, latest.id),
    ...items.map(i =>
      db
        .prepare(`INSERT INTO edition_items (edition_id, topic_id, position, brief_id, is_lead) VALUES (?1, ?2, ?3, ?4, ?5)`)
        .bind(id, i.topic_id, i.position, i.new_brief ?? i.old_brief, i.is_lead),
    ),
    // Notes carried over from the earlier revision, then the new ones.
    db
      .prepare(`INSERT INTO corrections (edition_id, article_id, old_brief_id, new_brief_id, note_ar, corrected_at) SELECT ?1, article_id, old_brief_id, new_brief_id, note_ar, corrected_at FROM corrections WHERE edition_id = ?2`)
      .bind(id, latest.id),
    ...changed.map(i =>
      db
        .prepare(`INSERT OR REPLACE INTO corrections (edition_id, article_id, old_brief_id, new_brief_id, note_ar, corrected_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)`)
        .bind(id, i.article_id, i.old_brief, i.new_brief, 'المصدر عدّل الخبر بعد النشر، فحدّثنا الملخص.', iso),
    ),
  ];
  try {
    await db.batch(statements);
  } catch {
    return null; // a parallel run already wrote this revision
  }
  return id;
}
